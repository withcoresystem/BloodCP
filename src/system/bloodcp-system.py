#!/usr/bin/env python3
"""BloodCP system helper: local users/groups, PAM policy/TOTP and operations.

Runs as root after the bloodcp_helper_exec_t -> unconfined_service_t SELinux
transition. Password policy is applied through libpwquality's drop-in config
(pwquality.conf.d/99-bloodcp.conf) and /etc/login.defs; TOTP secrets live in
/var/lib/bloodcp/pam.json (0600 root) and are verified locally with RFC 6238.
"""
from __future__ import annotations

import base64
import grp
import hashlib
import hmac
import json
import os
import pwd
import re
import secrets
import shutil
import stat
import struct
import subprocess
import sys
import tempfile
import time
import urllib.parse
from pathlib import Path

PAM_STATE_FILE = "/var/lib/bloodcp/pam.json"
PWQUALITY_DROPIN = "/etc/security/pwquality.conf.d/99-bloodcp.conf"
LOGIN_DEFS = "/etc/login.defs"
SHADOW_FILE = "/etc/shadow"

SYSTEMCTL = shutil.which("systemctl") or "/usr/bin/systemctl"
RESTORECON = shutil.which("restorecon") or "/usr/sbin/restorecon"
USERADD = shutil.which("useradd") or "/usr/sbin/useradd"
USERMOD = shutil.which("usermod") or "/usr/sbin/usermod"
USERDEL = shutil.which("userdel") or "/usr/sbin/userdel"
CHPASSWD = shutil.which("chpasswd") or "/usr/sbin/chpasswd"
GROUPADD = shutil.which("groupadd") or "/usr/sbin/groupadd"
CHAGE = shutil.which("chage") or "/usr/bin/chage"
PWSCORE = shutil.which("pwscore") or "/usr/bin/pwscore"
SMBPASSWD = shutil.which("smbpasswd") or "/usr/bin/smbpasswd"
PDBEDIT = shutil.which("pdbedit") or "/usr/bin/pdbedit"
DNF = shutil.which("dnf") or "/usr/bin/dnf"

USER_RE = re.compile(r"^[a-z_][a-z0-9_-]{0,31}$")
GROUP_RE = re.compile(r"^[a-z_][a-z0-9_-]{0,31}$")
TOTP_RE = re.compile(r"^[0-9]{6}$")
DEFAULT_POLICY = {
    "minlen": 8, "minclass": 0, "maxrepeat": 0, "maxsequence": 0, "retry": 3,
    "pass_max_days": 99999, "pass_min_days": 0, "pass_warn_age": 7,
}
POLICY_BOUNDS = {
    "minlen": (8, 64), "minclass": (0, 4), "maxrepeat": (0, 10),
    "maxsequence": (0, 10), "retry": (1, 5), "pass_max_days": (0, 99999),
    "pass_min_days": (0, 30), "pass_warn_age": (0, 60),
}
BRUTE_FORCE = {"max_attempts": 5, "window_secs": 300, "lockout_secs": 300}
BLOCKED_SHELLS = {"/sbin/nologin", "/usr/sbin/nologin", "/bin/false", "/usr/bin/false"}


class HelperError(Exception):
    pass


def fail(message: str) -> None:
    raise HelperError(message)


def last_line(text: str) -> str:
    lines = [line.strip() for line in (text or "").splitlines() if line.strip()]
    return lines[-1] if lines else ""


def run(argv: list[str], *, input_data: str | bytes | None = None, timeout: int = 60) -> subprocess.CompletedProcess:
    payload = input_data.encode("utf-8") if isinstance(input_data, str) else input_data
    try:
        return subprocess.run(
            argv, input=payload, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            timeout=timeout, check=False,
        )
    except FileNotFoundError:
        fail(f"{argv[0]} is not installed")
    except subprocess.TimeoutExpired:
        fail(f"{os.path.basename(argv[0])} timed out")


def decoded(data: bytes | str | None) -> str:
    if data is None:
        return ""
    if isinstance(data, bytes):
        return data.decode("utf-8", errors="replace")
    return data


def run_checked(argv: list[str], *, input_data: str | bytes | None = None, timeout: int = 60,
                error_prefix: str = "") -> subprocess.CompletedProcess:
    proc = run(argv, input_data=input_data, timeout=timeout)
    if proc.returncode != 0:
        detail = last_line(decoded(proc.stderr)) or last_line(decoded(proc.stdout)) or f"exit status {proc.returncode}"
        fail(f"{error_prefix}{detail}" if error_prefix else detail)
    return proc


def restore_label(path: str) -> None:
    if os.path.exists(RESTORECON):
        subprocess.run([RESTORECON, path], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False)


def read_text(path: str) -> str:
    try:
        with open(path, "r", encoding="utf-8") as fh:
            return fh.read()
    except FileNotFoundError:
        return ""


def write_text_atomic(path: str, content: str, mode: int = 0o644) -> None:
    parent = os.path.dirname(path)
    os.makedirs(parent, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=".bloodcp-system-", dir=parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(content)
            fh.flush()
            os.fsync(fh.fileno())
        os.chmod(tmp, mode)
        os.replace(tmp, path)
    except Exception:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise
    restore_label(path)


def load_pam_state() -> dict:
    try:
        with open(PAM_STATE_FILE, "r", encoding="utf-8") as fh:
            raw = json.load(fh)
    except FileNotFoundError:
        return {"totp": {}}
    except Exception as exc:
        fail(f"cannot read PAM state: {exc}")
    if not isinstance(raw, dict):
        return {"totp": {}}
    totp = raw.get("totp")
    if not isinstance(totp, dict):
        totp = {}
    return {"totp": totp}


def save_pam_state(state: dict) -> None:
    os.makedirs(os.path.dirname(PAM_STATE_FILE), mode=0o750, exist_ok=True)
    payload = json.dumps(state, indent=2, sort_keys=True) + "\n"
    write_text_atomic(PAM_STATE_FILE, payload, 0o600)


def user_exists(name: str) -> pwd.struct_passwd | None:
    try:
        return pwd.getpwnam(name)
    except KeyError:
        return None


def is_standard_user(entry: pwd.struct_passwd) -> bool:
    if entry.pw_uid < 1000 or entry.pw_uid >= 65534:
        return False
    if entry.pw_name.startswith("nobody"):
        return False
    if entry.pw_shell in BLOCKED_SHELLS:
        return False
    return True


def standard_users() -> list[pwd.struct_passwd]:
    return sorted([entry for entry in pwd.getpwall() if is_standard_user(entry)], key=lambda e: e.pw_uid)


def samba_users() -> list[str]:
    if not os.path.isfile(PDBEDIT) or not os.access(PDBEDIT, os.X_OK):
        return []
    proc = run([PDBEDIT, "-L"])
    if proc.returncode != 0:
        return []
    out: set[str] = set()
    for line in decoded(proc.stdout).splitlines():
        name = line.split(":", 1)[0].strip()
        if name:
            out.add(name)
    return sorted(out)


def samba_available() -> bool:
    return any(os.path.isfile(path) and os.access(path, os.X_OK) for path in (SMBPASSWD, "/usr/bin/smbpasswd"))


def shadow_locked_map() -> dict[str, bool]:
    locked: dict[str, bool] = {}
    try:
        with open(SHADOW_FILE, "r", encoding="utf-8") as fh:
            for line in fh:
                fields = line.rstrip("\n").split(":")
                if len(fields) < 2:
                    continue
                name, pwd = fields[0], fields[1]
                locked[name] = (not pwd) or pwd.startswith("!") or pwd.startswith("*")
    except OSError:
        pass
    return locked


def group_membership(name: str, primary_gid: int) -> list[str]:
    try:
        gids = os.getgrouplist(name, primary_gid)
    except OSError:
        return []
    by_gid = {g.gr_gid: g.gr_name for g in grp.getgrall()}
    return sorted({by_gid[gid] for gid in gids if gid in by_gid})


def all_groups_payload() -> list[dict]:
    groups = []
    for entry in grp.getgrall():
        if entry.gr_gid == 65534 or (60000 <= entry.gr_gid < 65534):
            continue
        groups.append({
            "name": entry.gr_name,
            "gid": entry.gr_gid,
            "system": entry.gr_gid < 1000 and entry.gr_name not in ("wheel", "users"),
            "members": list(entry.gr_mem),
        })
    return sorted(groups, key=lambda g: (g["gid"] < 1000, g["name"]))


def totp_enabled_names(state: dict) -> set[str]:
    return {name for name, entry in state.get("totp", {}).items() if isinstance(entry, dict) and entry.get("enabled")}


def users_overview() -> dict:
    state = load_pam_state()
    totp_map = state.get("totp", {})
    samba_set = set(samba_users())
    locked_map = shadow_locked_map()
    users = []
    for entry in standard_users():
        groups = group_membership(entry.pw_name, entry.pw_gid)
        totp_entry = totp_map.get(entry.pw_name) if isinstance(totp_map.get(entry.pw_name), dict) else {}
        users.append({
            "name": entry.pw_name,
            "uid": entry.pw_uid,
            "gid": entry.pw_gid,
            "real": entry.pw_gecos.split(",", 1)[0] if entry.pw_gecos else "",
            "home": entry.pw_dir,
            "shell": entry.pw_shell,
            "groups": groups,
            "primary_group_gid": entry.pw_gid,
            "locked": bool(locked_map.get(entry.pw_name, False)),
            "samba": entry.pw_name in samba_set,
            "totp": bool(totp_entry.get("enabled")),
            "pending_totp": bool(totp_entry.get("pending")),
        })
    users.sort(key=lambda u: u["uid"])
    return {
        "users": users,
        "groups": all_groups_payload(),
        "samba_available": samba_available(),
    }


def parse_groups_csv(raw: str) -> list[str]:
    value = (raw or "").strip()
    if value in ("", "-"):
        return []
    out: list[str] = []
    for part in value.split(","):
        name = part.strip()
        if not name:
            fail("group list contains an empty entry")
        if not GROUP_RE.fullmatch(name):
            fail(f"invalid group name: {name}")
        if name not in out:
            out.append(name)
    if len(out) > 32:
        fail("too many groups selected")
    known = {g.gr_name for g in grp.getgrall()}
    for name in out:
        if name not in known:
            fail(f"Linux group does not exist: {name}")
    return out


def validate_password(password: str, username: str, fullname: str = "") -> None:
    if password is None or len(password) < 1 or len(password) > 256:
        fail("password must be 1-256 characters")
    if any(ord(ch) < 32 or ord(ch) == 127 for ch in password):
        fail("password cannot contain control characters")
    # libpwquality enforces the active /etc/security/pwquality.conf.d drop-in.
    proc = run([PWSCORE, username or ""], input_data=password + "\n")
    if proc.returncode != 0:
        detail = last_line(decoded(proc.stderr)) or last_line(decoded(proc.stdout)) or "password does not meet quality policy"
        fail(detail)


def read_policy() -> dict:
    policy = dict(DEFAULT_POLICY)
    if os.path.isfile(PWQUALITY_DROPIN):
        for line in read_text(PWQUALITY_DROPIN).splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, raw = line.split("=", 1)
            key = key.strip()
            if key in ("minlen", "minclass", "maxrepeat", "maxsequence", "retry"):
                try:
                    policy[key] = int(raw.strip())
                except ValueError:
                    pass
    login_defs = read_text(LOGIN_DEFS)
    for key, login_key in (("pass_max_days", "PASS_MAX_DAYS"), ("pass_min_days", "PASS_MIN_DAYS"), ("pass_warn_age", "PASS_WARN_AGE")):
        match = re.search(rf"^\s*{login_key}\s+(\d+)", login_defs, re.MULTILINE)
        if match:
            policy[key] = int(match.group(1))
    return policy


def update_login_defs(values: dict[str, int]) -> None:
    text = read_text(LOGIN_DEFS)
    lines = text.splitlines()
    wanted = [
        ("PASS_MAX_DAYS", values["pass_max_days"]),
        ("PASS_MIN_DAYS", values["pass_min_days"]),
        ("PASS_WARN_AGE", values["pass_warn_age"]),
    ]
    seen: set[str] = set()
    out: list[str] = []
    for line in lines:
        replaced = False
        for key, val in wanted:
            if re.match(rf"^\s*{key}\s+", line):
                out.append(f"{key}\t{val}")
                seen.add(key)
                replaced = True
                break
        if not replaced:
            out.append(line)
    for key, val in wanted:
        if key not in seen:
            out.append(f"{key}\t{val}")
    write_text_atomic(LOGIN_DEFS, "\n".join(out) + "\n", 0o644)


def cmd_pam_overview() -> dict:
    state = load_pam_state()
    totp_rows = []
    for entry in standard_users():
        info = state.get("totp", {}).get(entry.pw_name)
        info = info if isinstance(info, dict) else {}
        totp_rows.append({
            "user": entry.pw_name,
            "enabled": bool(info.get("enabled")),
            "pending": bool(info.get("pending")),
        })
    totp_rows.sort(key=lambda row: row["user"])
    return {
        "password_policy": read_policy(),
        "totp": totp_rows,
        "brute_force": BRUTE_FORCE,
        "pwquality_dir": os.path.dirname(PWQUALITY_DROPIN),
    }


def cmd_pam_save_policy(argv: list[str]) -> None:
    if len(argv) != 9:
        fail("usage: pam-save-policy <minlen> <minclass> <maxrepeat> <maxsequence> <retry> <max_days> <min_days> <warn_age>")
    keys = ["minlen", "minclass", "maxrepeat", "maxsequence", "retry", "pass_max_days", "pass_min_days", "pass_warn_age"]
    values: dict[str, int] = {}
    for i, key in enumerate(keys):
        raw = (argv[i + 1] or "").strip()
        if not re.fullmatch(r"[0-9]{1,5}", raw):
            fail(f"invalid value for {key}")
        val = int(raw)
        lo, hi = POLICY_BOUNDS[key]
        if val < lo or val > hi:
            fail(f"{key} must be between {lo} and {hi}")
        values[key] = val
    content = (
        "# Managed by BloodCP Advanced PAM settings (pwquality drop-in)\n"
        f"minlen = {values['minlen']}\n"
        f"minclass = {values['minclass']}\n"
        f"maxrepeat = {values['maxrepeat']}\n"
        f"maxsequence = {values['maxsequence']}\n"
        f"retry = {values['retry']}\n"
    )
    write_text_atomic(PWQUALITY_DROPIN, content, 0o644)
    update_login_defs(values)
    # Apply aging defaults to existing standard accounts as well.
    for entry in standard_users():
        proc = run([CHAGE, "-M", str(values["pass_max_days"]), "-m", str(values["pass_min_days"]), "-W", str(values["pass_warn_age"]), entry.pw_name])
        if proc.returncode != 0:
            detail = last_line(decoded(proc.stderr)) or f"chage failed for {entry.pw_name}"
            fail(detail)


def totp_code(secret: str, step: int) -> str:
    key = base64.b32decode(secret.upper() + "=" * ((8 - len(secret) % 8) % 8))
    msg = struct.pack(">Q", step)
    digest = hmac.new(key, msg, hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    value = struct.unpack(">I", digest[offset:offset + 4])[0] & 0x7FFFFFFF
    return f"{value % 1000000:06d}"


def verify_totp(secret: str, code: str) -> int | None:
    if not TOTP_RE.fullmatch(code or ""):
        return None
    now_step = int(time.time() // 30)
    for step in (now_step, now_step - 1, now_step + 1):
        if hmac.compare_digest(totp_code(secret, step), code):
            return step
    return None


def cmd_totp_setup(argv: list[str]) -> None:
    if len(argv) != 2:
        fail("usage: totp-setup <user>")
    user = argv[1].strip()
    if not USER_RE.fullmatch(user):
        fail("invalid user name")
    if user_exists(user) is None:
        fail(f"Linux user does not exist: {user}")
    state = load_pam_state()
    existing = state.get("totp", {}).get(user)
    if isinstance(existing, dict) and existing.get("enabled"):
        fail("TOTP is already enabled for this account; disable it first")
    secret = base64.b32encode(secrets.token_bytes(20)).decode("ascii").rstrip("=")
    state.setdefault("totp", {})[user] = {"secret": secret, "enabled": False, "pending": True, "last_step": 0}
    save_pam_state(state)
    label = urllib.parse.quote(f"BloodCP:{user}")
    issuer = urllib.parse.quote("BloodCP")
    uri = f"otpauth://totp/{label}?secret={secret}&issuer={issuer}&algorithm=SHA1&digits=6&period=30"
    json.dump({"user": user, "secret": secret, "uri": uri}, sys.stdout, separators=(",", ":"))
    sys.stdout.write("\n")


def cmd_totp_activate(argv: list[str]) -> None:
    if len(argv) != 3:
        fail("usage: totp-activate <user> <code>")
    user, code = argv[1].strip(), argv[2].strip()
    if not USER_RE.fullmatch(user):
        fail("invalid user name")
    if not TOTP_RE.fullmatch(code):
        fail("authenticator code must be 6 digits")
    state = load_pam_state()
    entry = state.get("totp", {}).get(user)
    if not isinstance(entry, dict) or not entry.get("secret") or not entry.get("pending"):
        fail("no pending TOTP setup for this account")
    step = verify_totp(entry["secret"], code)
    if step is None:
        fail("invalid authenticator code")
    entry["enabled"] = True
    entry["pending"] = False
    entry["last_step"] = 0
    entry["updated"] = int(time.time())
    state["totp"][user] = entry
    save_pam_state(state)


def cmd_totp_disable(argv: list[str]) -> None:
    if len(argv) != 2:
        fail("usage: totp-disable <user>")
    user = argv[1].strip()
    if not USER_RE.fullmatch(user):
        fail("invalid user name")
    state = load_pam_state()
    if user not in state.get("totp", {}):
        fail("TOTP is not configured for this account")
    del state["totp"][user]
    save_pam_state(state)


def cmd_totp_cancel(argv: list[str]) -> None:
    if len(argv) != 2:
        fail("usage: totp-cancel <user>")
    user = argv[1].strip()
    if not USER_RE.fullmatch(user):
        fail("invalid user name")
    state = load_pam_state()
    entry = state.get("totp", {}).get(user)
    if not isinstance(entry, dict) or not entry.get("pending"):
        fail("no pending TOTP setup for this account")
    if entry.get("enabled"):
        fail("TOTP is already enabled for this account; disable it instead")
    del state["totp"][user]
    save_pam_state(state)


def cmd_totp_required(argv: list[str]) -> None:
    if len(argv) != 2:
        fail("usage: totp-required <user>")
    user = argv[1].strip()
    state = load_pam_state()
    entry = state.get("totp", {}).get(user)
    enabled = isinstance(entry, dict) and bool(entry.get("enabled"))
    sys.stdout.write("1\n" if enabled else "0\n")


def cmd_totp_stamp(argv: list[str]) -> None:
    if len(argv) != 2:
        fail("usage: totp-stamp <user>")
    user = argv[1].strip()
    state = load_pam_state()
    entry = state.get("totp", {}).get(user)
    if isinstance(entry, dict) and entry.get("enabled") and entry.get("secret"):
        stamp = hashlib.sha256(str(entry["secret"]).encode("utf-8")).hexdigest()[:16]
        sys.stdout.write(stamp + "\n")
    else:
        sys.stdout.write("\n")


def cmd_totp_verify(argv: list[str]) -> None:
    if len(argv) != 3:
        fail("usage: totp-verify <user> <code>")
    user, code = argv[1].strip(), argv[2].strip()
    state = load_pam_state()
    entry = state.get("totp", {}).get(user)
    if not (isinstance(entry, dict) and entry.get("enabled")):
        return
    step = verify_totp(entry["secret"], code)
    if step is None:
        fail("invalid authenticator code")
    entry["last_step"] = step
    state["totp"][user] = entry
    save_pam_state(state)


def cmd_user_create(argv: list[str]) -> None:
    if len(argv) != 5:
        fail("usage: user-create <name> <real_name> <groups_csv|-> <samba:0|1>")
    name, real, groups_csv, samba_flag = argv[1:5]
    name = name.strip()
    real = (real or "").strip()
    if not USER_RE.fullmatch(name):
        fail("user name must start with a lowercase letter or underscore and use lowercase letters, digits, underscores or dashes (max 32)")
    if user_exists(name) is not None:
        fail(f"user already exists: {name}")
    if len(real) > 128 or any(ord(ch) < 32 or ord(ch) == 127 or ch == ":" for ch in real):
        fail("full name must be at most 128 printable characters without colons")
    if samba_flag not in ("0", "1"):
        fail("samba flag must be 0 or 1")
    groups = parse_groups_csv(groups_csv)
    if samba_flag == "1" and not samba_available():
        fail("Samba is not installed on this node")
    password = sys.stdin.read()
    validate_password(password, name, real)
    args = [USERADD, "-m", "-s", "/bin/bash"]
    if real:
        args.extend(["-c", real])
    if groups:
        args.extend(["-G", ",".join(groups)])
    args.append(name)
    created = False
    try:
        run_checked(args)
        created = True
        proc = run([CHPASSWD], input_data=f"{name}:{password}\n")
        if proc.returncode != 0:
            detail = last_line(decoded(proc.stderr)) or last_line(decoded(proc.stdout)) or "chpasswd failed"
            fail(detail)
        if samba_flag == "1":
            enc = f"{password}\n{password}\n".encode("utf-8")
            proc = run([SMBPASSWD, "-a", "-s", name], input_data=enc)
            if proc.returncode != 0:
                detail = last_line(decoded(proc.stderr)) or last_line(decoded(proc.stdout)) or "smbpasswd failed"
                fail(detail)
        policy = read_policy()
        run([CHAGE, "-M", str(policy["pass_max_days"]), "-m", str(policy["pass_min_days"]), "-W", str(policy["pass_warn_age"]), name])
    except HelperError:
        if created:
            run([USERDEL, "-r", "-f", name])
            run([SMBPASSWD, "-x", name])
        raise


def cmd_user_delete(argv: list[str]) -> None:
    if len(argv) != 2:
        fail("usage: user-delete <user>")
    name = argv[1].strip()
    if not USER_RE.fullmatch(name):
        fail("invalid user name")
    entry = user_exists(name)
    if entry is None:
        fail(f"user does not exist: {name}")
    if entry.pw_uid == 0 or not is_standard_user(entry):
        fail("system accounts cannot be deleted from BloodCP")
    if samba_available():
        if name in samba_users():
            run([SMBPASSWD, "-x", name])
    proc = run([USERDEL, "-r", name])
    if proc.returncode != 0:
        detail = last_line(decoded(proc.stderr)) or last_line(decoded(proc.stdout)) or "userdel failed"
        fail(detail)
    state = load_pam_state()
    if name in state.get("totp", {}):
        del state["totp"][name]
        save_pam_state(state)


def cmd_user_lock(argv: list[str], lock: bool) -> None:
    if len(argv) != 2:
        fail("usage: user-lock|user-unlock <user>")
    name = argv[1].strip()
    if not USER_RE.fullmatch(name):
        fail("invalid user name")
    entry = user_exists(name)
    if entry is None:
        fail(f"user does not exist: {name}")
    if entry.pw_uid == 0 or not is_standard_user(entry):
        fail("system accounts cannot be locked or unlocked from BloodCP")
    flag = "-L" if lock else "-U"
    proc = run([USERMOD, flag, name])
    if proc.returncode != 0:
        detail = last_line(decoded(proc.stderr)) or last_line(decoded(proc.stdout)) or "usermod failed"
        fail(detail)


def cmd_user_set_password(argv: list[str]) -> None:
    if len(argv) != 3:
        fail("usage: user-set-password <user> <samba:0|1>")
    name, samba_flag = argv[1].strip(), argv[2].strip()
    if not USER_RE.fullmatch(name):
        fail("invalid user name")
    entry = user_exists(name)
    if entry is None:
        fail(f"user does not exist: {name}")
    if samba_flag not in ("0", "1"):
        fail("samba flag must be 0 or 1")
    if samba_flag == "1" and not samba_available():
        fail("Samba is not installed on this node")
    password = sys.stdin.read()
    validate_password(password, name)
    proc = run([CHPASSWD], input_data=f"{name}:{password}\n")
    if proc.returncode != 0:
        detail = last_line(decoded(proc.stderr)) or last_line(decoded(proc.stdout)) or "chpasswd failed"
        fail(detail)
    if samba_flag == "1":
        enc = f"{password}\n{password}\n".encode("utf-8")
        proc = run([SMBPASSWD, "-a", "-s", name], input_data=enc)
        if proc.returncode != 0:
            detail = last_line(decoded(proc.stderr)) or last_line(decoded(proc.stdout)) or "smbpasswd failed"
            fail(detail)


def cmd_user_set_groups(argv: list[str]) -> None:
    if len(argv) != 3:
        fail("usage: user-set-groups <user> <groups_csv|->")
    name, groups_csv = argv[1].strip(), argv[2]
    if not USER_RE.fullmatch(name):
        fail("invalid user name")
    entry = user_exists(name)
    if entry is None:
        fail(f"user does not exist: {name}")
    groups = parse_groups_csv(groups_csv)
    primary_name = ""
    try:
        primary_name = grp.getgrgid(entry.pw_gid).gr_name
    except KeyError:
        primary_name = ""
    filtered = [g for g in groups if g != primary_name]
    if filtered:
        run_checked([USERMOD, "-G", ",".join(filtered), name])
    else:
        run_checked([USERMOD, "-G", "", name])


def cmd_group_create(argv: list[str]) -> None:
    if len(argv) != 2:
        fail("usage: group-create <name>")
    name = argv[1].strip()
    if not GROUP_RE.fullmatch(name):
        fail("group name must start with a lowercase letter or underscore and use lowercase letters, digits, underscores or dashes (max 32)")
    for entry in grp.getgrall():
        if entry.gr_name == name:
            fail(f"group already exists: {name}")
    run_checked([GROUPADD, name])


def cmd_check_updates() -> None:
    proc = run([DNF, "-q", "check-update"], timeout=120)
    if proc.returncode not in (0, 100):
        detail = last_line(decoded(proc.stderr)) or last_line(decoded(proc.stdout)) or "dnf check-update failed"
        fail(detail)
    updates = []
    for raw in decoded(proc.stdout).splitlines():
        line = raw.strip()
        if not line or line.startswith("Obsoleting") or line.startswith("Security:") or line.startswith("Last metadata"):
            continue
        parts = line.split()
        if len(parts) < 3:
            continue
        pkg, version, repo = parts[0], parts[1], parts[2]
        if not any(ch.isalpha() for ch in pkg):
            continue
        updates.append({"package": pkg, "version": version, "repo": repo})
    result = {
        "up_to_date": len(updates) == 0,
        "count": len(updates),
        "updates": updates[:200],
        "checked_at": int(time.time()),
    }
    json.dump(result, sys.stdout, separators=(",", ":"))
    sys.stdout.write("\n")


def cmd_power(argv: list[str]) -> None:
    if len(argv) != 2:
        fail("usage: power <shutdown|reboot>")
    mode = argv[1].strip().lower()
    if mode not in ("shutdown", "reboot"):
        fail("power mode must be shutdown or reboot")
    action = "poweroff" if mode == "shutdown" else "reboot"
    run_checked([SYSTEMCTL, "--no-wall", "--no-block", action])


def main(argv: list[str]) -> int:
    if len(argv) < 2:
        fail("usage: bloodcp-system users-overview|user-create|user-delete|user-set-password|user-set-groups|group-create|pam-overview|pam-save-policy|totp-setup|totp-activate|totp-cancel|totp-disable|totp-required|totp-stamp|totp-verify|check-updates|power ...")
    cmd = argv[1]
    args = argv[1:]
    if cmd == "users-overview" and len(args) == 1:
        json.dump(users_overview(), sys.stdout, separators=(",", ":"))
        sys.stdout.write("\n")
    elif cmd == "user-create":
        cmd_user_create(args)
    elif cmd == "user-delete":
        cmd_user_delete(args)
    elif cmd == "user-lock":
        cmd_user_lock(args, True)
    elif cmd == "user-unlock":
        cmd_user_lock(args, False)
    elif cmd == "user-set-password":
        cmd_user_set_password(args)
    elif cmd == "user-set-groups":
        cmd_user_set_groups(args)
    elif cmd == "group-create":
        cmd_group_create(args)
    elif cmd == "pam-overview" and len(args) == 1:
        json.dump(cmd_pam_overview(), sys.stdout, separators=(",", ":"))
        sys.stdout.write("\n")
    elif cmd == "pam-save-policy":
        cmd_pam_save_policy(args)
    elif cmd == "totp-setup":
        cmd_totp_setup(args)
    elif cmd == "totp-activate":
        cmd_totp_activate(args)
    elif cmd == "totp-cancel":
        cmd_totp_cancel(args)
    elif cmd == "totp-disable":
        cmd_totp_disable(args)
    elif cmd == "totp-required":
        cmd_totp_required(args)
    elif cmd == "totp-stamp":
        cmd_totp_stamp(args)
    elif cmd == "totp-verify":
        cmd_totp_verify(args)
    elif cmd == "check-updates" and len(args) == 1:
        cmd_check_updates()
    elif cmd == "power":
        cmd_power(args)
    else:
        fail("invalid system helper command or arguments")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv))
    except HelperError as exc:
        print(str(exc), file=sys.stderr)
        sys.exit(1)
    except BrokenPipeError:
        sys.exit(0)
    except Exception as exc:
        print(f"system helper error: {exc}", file=sys.stderr)
        sys.exit(1)
