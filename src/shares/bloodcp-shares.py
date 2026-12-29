#!/usr/bin/env python3
"""BloodCP Files & Shares helper (Samba, NFS and LIO iSCSI target).

Runs as root after the bloodcp_helper_exec_t -> unconfined_service_t SELinux
transition. Manages BloodCP-owned share definitions, validates and reloads
service configuration, and automatically enables the required SELinux
booleans and firewalld services. Services are gated: a protocol is only
usable when its server package and systemd unit are installed and active.
"""
from __future__ import annotations

import grp
import json
import os
import pwd
import re
import shutil
import stat
import subprocess
import sys
import tempfile
from pathlib import Path

STATE_DIR = "/var/lib/bloodcp/shares"
STATE_FILE = os.path.join(STATE_DIR, "state.json")
ISCSI_DIR = os.path.join(STATE_DIR, "iscsi")
SMB_CONF = "/etc/samba/smb.conf"
NFS_EXPORTS = "/etc/exports"
BEGIN = "# BEGIN BLOODCP SHARES"
END = "# END BLOODCP SHARES"

SYSTEMCTL = shutil.which("systemctl") or "/usr/bin/systemctl"
FIREWALL_CMD = shutil.which("firewall-cmd") or "/usr/bin/firewall-cmd"
SETSEBOOL = shutil.which("setsebool") or "/usr/sbin/setsebool"
RESTORECON = shutil.which("restorecon") or "/usr/sbin/restorecon"
EXPORTFS = shutil.which("exportfs") or "/usr/sbin/exportfs"
SMBPASSWD = shutil.which("smbpasswd") or "/usr/bin/smbpasswd"
PDBEDIT = shutil.which("pdbedit") or "/usr/bin/pdbedit"
TESTPARM = shutil.which("testparm") or "/usr/bin/testparm"
TARGETCLI = shutil.which("targetcli") or "/usr/bin/targetcli"

SHARE_NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$")
BACKSTORE_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$")
USER_RE = re.compile(r"^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$")
CLIENTS_RE = re.compile(r"^[A-Za-z0-9*_.:\[\]/@+-]{1,128}$")
IQN_RE = re.compile(r"^iqn\.[0-9]{4}-[0-9]{2}\.[A-Za-z0-9.-]+:[A-Za-z0-9._:-]+$")
RESERVED_SMB = {"global", "homes", "printers", "print$"}
FORBIDDEN_SHARE_PREFIXES = (
    "/proc", "/sys", "/dev", "/etc", "/boot", "/run", "/usr",
    "/bin", "/sbin", "/lib", "/lib64", "/var/lib/bloodcp", "/var/lib/bloodcp-vm",
)

SERVICE_DEFS = {
    "smb": {
        "label": "Samba", "unit": "smb.service",
        "bins": ("/usr/sbin/smbd", "/usr/bin/smbd"),
    },
    "nfs": {
        "label": "NFS", "unit": "nfs-server.service",
        "bins": ("/usr/sbin/exportfs", "/usr/bin/exportfs"),
    },
    "iscsi": {
        "label": "iSCSI target", "unit": "target.service",
        "bins": ("/usr/bin/targetcli", "/usr/sbin/targetcli"),
    },
}


class HelperError(Exception):
    pass


def fail(message: str) -> None:
    raise HelperError(message)


def last_line(text: str) -> str:
    lines = [line.strip() for line in (text or "").splitlines() if line.strip()]
    return lines[-1] if lines else ""


def run(argv: list[str], *, input_data: str | bytes | None = None, timeout: int = 60) -> subprocess.CompletedProcess:
    try:
        return subprocess.run(
            argv, input=input_data, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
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


def binary_present(paths: tuple[str, ...]) -> bool:
    for item in paths:
        if os.path.isfile(item) and os.access(item, os.X_OK):
            return True
    return False


def service_info(proto: str) -> dict:
    spec = SERVICE_DEFS[proto]
    unit = spec["unit"]
    load_proc = run([SYSTEMCTL, "show", "--property", "LoadState", "--value", unit])
    active_proc = run([SYSTEMCTL, "show", "--property", "ActiveState", "--value", unit])
    load = decoded(load_proc.stdout).strip() if load_proc.returncode == 0 else ""
    active = decoded(active_proc.stdout).strip() if active_proc.returncode == 0 else "inactive"
    enabled_proc = run([SYSTEMCTL, "is-enabled", unit])
    enabled_text = decoded(enabled_proc.stdout).strip() if enabled_proc.returncode == 0 else "disabled"
    installed = binary_present(spec["bins"]) and load not in ("", "not-found")
    is_active = active == "active"
    if not installed:
        reason = "service not installed"
    elif not is_active:
        reason = f"service {unit} is not running"
    else:
        reason = ""
    return {
        "label": spec["label"], "unit": unit, "installed": bool(installed),
        "active": bool(is_active), "enabled": enabled_text,
        "available": bool(installed and is_active), "reason": reason,
    }


def require_service(proto: str) -> dict:
    info = service_info(proto)
    if not info["available"]:
        fail(f"{info['label']} is disabled: {info['reason']}")
    return info


def load_state() -> dict:
    state = {"smb": [], "nfs": [], "iscsi": []}
    try:
        with open(STATE_FILE, "r", encoding="utf-8") as fh:
            raw = json.load(fh)
    except FileNotFoundError:
        return state
    except Exception as exc:
        fail(f"cannot read share state: {exc}")
    if isinstance(raw, dict):
        for key in state:
            value = raw.get(key)
            if isinstance(value, list):
                state[key] = value
    return state


def save_state(state: dict) -> None:
    os.makedirs(STATE_DIR, mode=0o700, exist_ok=True)
    payload = json.dumps(state, indent=2, sort_keys=True) + "\n"
    fd, tmp = tempfile.mkstemp(prefix=".state-", dir=STATE_DIR)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(payload)
            fh.flush()
            os.fsync(fh.fileno())
        os.chmod(tmp, 0o600)
        os.replace(tmp, STATE_FILE)
    except Exception:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def restore_label(path: str) -> None:
    if os.path.exists(RESTORECON):
        subprocess.run([RESTORECON, path], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False)


def read_text(path: str) -> str:
    try:
        with open(path, "r", encoding="utf-8") as fh:
            return fh.read()
    except FileNotFoundError:
        return ""


def write_text_atomic(path: str, content: str) -> None:
    parent = os.path.dirname(path)
    old_mode = 0o644
    try:
        st = os.stat(path)
        old_mode = stat.S_IMODE(st.st_mode)
    except FileNotFoundError:
        st = None
    fd, tmp = tempfile.mkstemp(prefix=".bloodcp-shares-", dir=parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(content)
            fh.flush()
            os.fsync(fh.fileno())
        os.chmod(tmp, old_mode)
        if st is not None:
            os.chown(tmp, st.st_uid, st.st_gid)
        os.replace(tmp, path)
    except Exception:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise
    restore_label(path)


def strip_managed_block(text: str) -> str:
    out: list[str] = []
    skipping = False
    for line in text.splitlines(keepends=True):
        marker = line.strip()
        if marker == BEGIN:
            skipping = True
            continue
        if marker == END and skipping:
            skipping = False
            continue
        if not skipping:
            out.append(line)
    return "".join(out)


def render_with_block(base_text: str, lines: list[str]) -> str:
    base = strip_managed_block(base_text).rstrip("\n")
    if not lines:
        return (base + "\n") if base else ""
    out = (base + "\n\n") if base else ""
    out += BEGIN + "\n"
    out += "# Managed by BloodCP Files & Shares; edits in this block are overwritten.\n"
    out += "\n".join(lines) + "\n"
    out += END + "\n"
    return out


def boolean_on(name: str) -> None:
    path = f"/sys/fs/selinux/booleans/{name}"
    if not os.path.exists(path):
        return
    try:
        if Path(path).read_text(encoding="ascii").strip() == "1":
            return
    except OSError:
        pass
    run_checked([SETSEBOOL, "-P", name, "on"], error_prefix=f"could not enable SELinux boolean {name}: ")


def firewall_ensure(services: list[str]) -> None:
    if not services:
        return
    state = run([FIREWALL_CMD, "--state"])
    if state.returncode != 0 or decoded(state.stdout).strip() != "running":
        fail("firewalld is not running; start firewalld before creating shares")
    for service in services:
        for args in (["--permanent", f"--add-service={service}"], [f"--add-service={service}"]):
            proc = run([FIREWALL_CMD, *args])
            text = decoded(proc.stdout) + "\n" + decoded(proc.stderr)
            if proc.returncode != 0 and "ALREADY_ENABLED" not in text:
                detail = last_line(text) or f"exit status {proc.returncode}"
                fail(f"could not open firewalld service {service}: {detail}")


def ensure_samba_network() -> None:
    firewall_ensure(["samba"])
    boolean_on("samba_export_all_ro")
    boolean_on("samba_export_all_rw")


def ensure_nfs_network() -> None:
    firewall_ensure(["nfs", "nfs3", "mountd", "rpc-bind"])
    boolean_on("nfs_export_all_ro")
    boolean_on("nfs_export_all_rw")


def validate_share_dir(raw_path: str, *, for_nfs: bool = False) -> str:
    path = (raw_path or "").strip()
    if not path.startswith("/") or len(path) > 4096:
        fail("path must be an absolute directory path")
    if any(ord(ch) < 32 or ord(ch) == 127 for ch in path):
        fail("path contains control characters")
    real = os.path.realpath(path)
    if real == "/":
        fail("the root directory cannot be shared")
    if not os.path.isdir(real):
        fail(f"directory does not exist: {path}")
    for prefix in FORBIDDEN_SHARE_PREFIXES:
        if real == prefix or real.startswith(prefix + "/"):
            fail(f"directory is protected from sharing: {real}")
    if for_nfs:
        if any(ch.isspace() for ch in real) or any(ch in real for ch in ('"', "'", "#", "(", ")", ",")):
            fail("NFS path cannot contain whitespace, quotes, #, commas or parentheses")
    return real


def validate_mode(mode: str) -> str:
    value = (mode or "").strip().lower()
    if value not in ("ro", "rw"):
        fail("access mode must be ro or rw")
    return value


def validate_comment(comment: str) -> str:
    value = (comment or "").strip()
    if len(value) > 128 or any(ord(ch) < 32 or ord(ch) == 127 for ch in value):
        fail("description must be at most 128 printable characters")
    return value


def smb_users() -> list[str]:
    if not os.path.isfile(PDBEDIT) or not os.access(PDBEDIT, os.X_OK):
        return []
    proc = run([PDBEDIT, "-L"])
    if proc.returncode != 0:
        return []
    users: set[str] = set()
    for line in decoded(proc.stdout).splitlines():
        name = line.split(":", 1)[0].strip()
        if name:
            users.add(name)
    return sorted(users)


def all_groups() -> list[str]:
    names: set[str] = set()
    try:
        for entry in grp.getgrall():
            if entry.gr_gid == 65534 or (60000 <= entry.gr_gid < 65534):
                continue
            if entry.gr_name:
                names.add(entry.gr_name)
    except Exception:
        pass
    return sorted(names)


def normalize_smb_entry(entry: dict) -> dict:
    users = entry.get("users")
    if not isinstance(users, list):
        single = entry.get("user")
        users = [single] if isinstance(single, str) and single else []
    users = [str(u) for u in users if str(u)]
    groups = entry.get("groups")
    if not isinstance(groups, list):
        groups = []
    groups = [str(g) for g in groups if str(g)]
    mode = entry.get("mode") or ("ro" if entry.get("read_only") else "rw")
    return {
        "name": str(entry.get("name", "")),
        "path": str(entry.get("path", "")),
        "mode": mode,
        "read_only": mode == "ro",
        "users": users,
        "groups": groups,
        "comment": str(entry.get("comment", "") or ""),
    }


def unix_users() -> list[str]:
    users: list[str] = []
    blocked_shells = {"/sbin/nologin", "/usr/sbin/nologin", "/bin/false", "/usr/bin/false"}
    for entry in pwd.getpwall():
        if entry.pw_name.startswith("nobody"):
            continue
        if entry.pw_uid != 0 and not (1000 <= entry.pw_uid < 65534):
            continue
        if entry.pw_shell in blocked_shells and entry.pw_uid != 0:
            continue
        users.append(entry.pw_name)
    return sorted(set(users))


def require_smb_user(user: str) -> None:
    if user not in smb_users():
        fail(f"Samba user does not exist: {user}; add the Samba user first")


def foreign_smb_sections(text: str) -> set[str]:
    sections: set[str] = set()
    for line in strip_managed_block(text).splitlines():
        stripped = line.strip()
        if stripped.startswith("[") and stripped.endswith("]"):
            sections.add(stripped[1:-1].strip().lower())
    return sections


def render_smb_config(base_text: str, shares: list[dict]) -> str:
    lines: list[str] = []
    for raw in sorted(shares, key=lambda item: item["name"].lower()):
        share = normalize_smb_entry(raw)
        name = share["name"]
        desc = share.get("comment") or f"BloodCP share {name}"
        valid = share["users"] + [f"@{group}" for group in share["groups"]]
        lines.extend([
            f"[{name}]",
            f"\tcomment = {desc}",
            f"\tpath = {share['path']}",
            "\tbrowseable = yes",
            f"\tread only = {'yes' if share.get('read_only') else 'no'}",
        ])
        if valid:
            lines.append(f"\tvalid users = {', '.join(valid)}")
        lines.extend([
            "\tcreate mask = 0664",
            "\tdirectory mask = 0775",
            "\tforce create mode = 0664",
            "\tforce directory mode = 0775",
            "",
        ])
    if lines and lines[-1] == "":
        lines.pop()
    return render_with_block(base_text, lines)


def apply_smb_config(new_text: str, old_text: str) -> None:
    write_text_atomic(SMB_CONF, new_text)
    check = run([TESTPARM, "-s"])
    if check.returncode != 0:
        write_text_atomic(SMB_CONF, old_text)
        detail = last_line(decoded(check.stderr)) or last_line(decoded(check.stdout)) or "testparm rejected smb.conf"
        fail(f"Samba configuration validation failed: {detail}")
    reload_proc = run([SYSTEMCTL, "reload", "smb.service"])
    if reload_proc.returncode != 0:
        write_text_atomic(SMB_CONF, old_text)
        run([SYSTEMCTL, "reload", "smb.service"])
        detail = last_line(decoded(reload_proc.stderr)) or last_line(decoded(reload_proc.stdout)) or "reload failed"
        fail(f"could not reload Samba: {detail}")


def parse_csv_arg(raw: str) -> list[str]:
    value = (raw or "").strip()
    if value in ("", "-"):
        return []
    items: list[str] = []
    for part in value.split(","):
        item = part.strip()
        if not item:
            fail("list contains an empty entry")
        if item not in items:
            items.append(item)
    return items


def cmd_smb_share_set(argv: list[str]) -> None:
    if len(argv) != 7:
        fail("usage: smb-share-set <name> <path> <ro|rw> <users_csv|-> <groups_csv|-> <comment>")
    name, raw_path, mode, users_csv, groups_csv, comment = argv[1:7]
    name = name.strip()
    if not SHARE_NAME_RE.fullmatch(name) or name.lower() in RESERVED_SMB:
        fail("invalid or reserved SMB share name")
    require_service("smb")
    path = validate_share_dir(raw_path)
    mode = validate_mode(mode)
    users = parse_csv_arg(users_csv)
    groups = parse_csv_arg(groups_csv)
    if len(users) > 32 or len(groups) > 32:
        fail("too many users or groups selected")
    for user in users:
        if not USER_RE.fullmatch(user):
            fail(f"invalid Samba user name: {user}")
        require_smb_user(user)
    known_groups = set(all_groups())
    for group in groups:
        if not SHARE_NAME_RE.fullmatch(group) and not USER_RE.fullmatch(group):
            fail(f"invalid group name: {group}")
        if group not in known_groups:
            fail(f"Linux group does not exist: {group}")
    desc = validate_comment(comment)
    state = load_state()
    base = read_text(SMB_CONF)
    conflict = foreign_smb_sections(base)
    others = [item for item in state["smb"] if item.get("name", "").lower() != name.lower()]
    if name.lower() in conflict:
        fail(f"SMB share name conflicts with an existing smb.conf section: {name}")
    entry = {
        "name": name, "path": path, "mode": mode, "read_only": mode == "ro",
        "users": users, "groups": groups, "comment": desc,
    }
    new_shares = sorted(others + [entry], key=lambda item: item["name"].lower())
    ensure_samba_network()
    new_conf = render_smb_config(base, new_shares)
    apply_smb_config(new_conf, base)
    state["smb"] = new_shares
    save_state(state)


def cmd_smb_share_delete(argv: list[str]) -> None:
    if len(argv) != 2:
        fail("usage: smb-share-delete <name>")
    name = argv[1].strip()
    if not SHARE_NAME_RE.fullmatch(name):
        fail("invalid SMB share name")
    require_service("smb")
    state = load_state()
    found = [item for item in state["smb"] if item.get("name", "").lower() == name.lower()]
    if not found:
        fail(f"SMB share not found: {name}")
    new_shares = [item for item in state["smb"] if item.get("name", "").lower() != name.lower()]
    base = read_text(SMB_CONF)
    new_conf = render_smb_config(base, new_shares)
    apply_smb_config(new_conf, base)
    state["smb"] = new_shares
    save_state(state)


def cmd_smb_user_add(argv: list[str]) -> None:
    if len(argv) != 2:
        fail("usage: smb-user-add <user>")
    user = argv[1].strip()
    if not USER_RE.fullmatch(user):
        fail("invalid Samba user name")
    require_service("smb")
    try:
        pwd.getpwnam(user)
    except KeyError:
        fail(f"Linux user does not exist: {user}")
    password = sys.stdin.read()
    if len(password) < 4 or len(password) > 256:
        fail("Samba password must be 4-256 characters")
    if any(ord(ch) < 32 or ord(ch) == 127 for ch in password):
        fail("Samba password cannot contain control characters")
    payload = f"{password}\n{password}\n".encode("utf-8")
    proc = run([SMBPASSWD, "-a", "-s", user], input_data=payload)
    if proc.returncode != 0:
        detail = last_line(decoded(proc.stderr)) or last_line(decoded(proc.stdout)) or "smbpasswd failed"
        fail(detail)


def cmd_smb_user_delete(argv: list[str]) -> None:
    if len(argv) != 2:
        fail("usage: smb-user-delete <user>")
    user = argv[1].strip()
    if not USER_RE.fullmatch(user):
        fail("invalid Samba user name")
    require_service("smb")
    state = load_state()
    for share in state["smb"]:
        if user in normalize_smb_entry(share).get("users", []):
            fail(f"Samba user {user} is used by share {share.get('name', '')}")
    if user not in smb_users():
        fail(f"Samba user not found: {user}")
    proc = run([SMBPASSWD, "-x", user])
    if proc.returncode != 0:
        detail = last_line(decoded(proc.stderr)) or last_line(decoded(proc.stdout)) or "smbpasswd failed"
        fail(detail)


def render_nfs_exports(base_text: str, shares: list[dict]) -> str:
    lines: list[str] = []
    for share in sorted(shares, key=lambda item: item["path"]):
        mode = share.get("mode", "rw")
        options = f"{mode},sync,no_subtree_check"
        lines.append(f"{share['path']} {share['clients']}({options})")
    return render_with_block(base_text, lines)


def cmd_nfs_share_set(argv: list[str]) -> None:
    if len(argv) != 4:
        fail("usage: nfs-share-set <path> <clients> <ro|rw>")
    raw_path, clients, mode = argv[1:4]
    require_service("nfs")
    path = validate_share_dir(raw_path, for_nfs=True)
    clients = (clients or "").strip()
    if not CLIENTS_RE.fullmatch(clients):
        fail("NFS clients must be a single host, subnet/CIDR, wildcard or * without spaces")
    mode = validate_mode(mode)
    state = load_state()
    others = [item for item in state["nfs"] if item.get("path") != path]
    entry = {"path": path, "clients": clients, "mode": mode}
    new_shares = sorted(others + [entry], key=lambda item: item["path"])
    ensure_nfs_network()
    base = read_text(NFS_EXPORTS)
    new_conf = render_nfs_exports(base, new_shares)
    write_text_atomic(NFS_EXPORTS, new_conf)
    proc = run([EXPORTFS, "-ra"])
    if proc.returncode != 0:
        write_text_atomic(NFS_EXPORTS, base)
        run([EXPORTFS, "-ra"])
        detail = last_line(decoded(proc.stderr)) or last_line(decoded(proc.stdout)) or "exportfs failed"
        fail(f"could not reload NFS exports: {detail}")
    state["nfs"] = new_shares
    save_state(state)


def cmd_nfs_share_delete(argv: list[str]) -> None:
    if len(argv) != 2:
        fail("usage: nfs-share-delete <path>")
    path = argv[1].strip()
    require_service("nfs")
    state = load_state()
    found = [item for item in state["nfs"] if item.get("path") == path]
    if not found:
        fail(f"NFS export not found: {path}")
    new_shares = [item for item in state["nfs"] if item.get("path") != path]
    base = read_text(NFS_EXPORTS)
    new_conf = render_nfs_exports(base, new_shares)
    write_text_atomic(NFS_EXPORTS, new_conf)
    proc = run([EXPORTFS, "-ra"])
    if proc.returncode != 0:
        write_text_atomic(NFS_EXPORTS, base)
        run([EXPORTFS, "-ra"])
        detail = last_line(decoded(proc.stderr)) or last_line(decoded(proc.stdout)) or "exportfs failed"
        fail(f"could not reload NFS exports: {detail}")
    state["nfs"] = new_shares
    save_state(state)


def validate_iqn(raw: str, label: str) -> str:
    value = (raw or "").strip()
    if len(value) > 223 or not IQN_RE.fullmatch(value):
        fail(f"{label} must be an IQN such as iqn.2026-12.local.bloodcp:disk1")
    return value


def target_exists(iqn: str) -> bool:
    return os.path.isdir(f"/sys/kernel/config/target/iscsi/{iqn}")


def targetcli_append(*args: str, allow_missing: bool = False) -> None:
    proc = run([TARGETCLI, *args], timeout=60)
    if proc.returncode != 0:
        text = decoded(proc.stdout) + "\n" + decoded(proc.stderr)
        if allow_missing and ("No such path" in text or "No such" in text or "not found" in text.lower()):
            return
        detail = last_line(decoded(proc.stderr)) or last_line(decoded(proc.stdout)) or f"targetcli failed: {args}"
        fail(detail)


def cmd_iscsi_target_set(argv: list[str]) -> None:
    if len(argv) != 7:
        fail("usage: iscsi-target-set <iqn> <backstore> <file|block> <size_mib|device> <initiator|-> <description>")
    raw_iqn, backstore, btype, size_or_dev, raw_initiator, comment = argv[1:7]
    require_service("iscsi")
    iqn = validate_iqn(raw_iqn, "target IQN")
    if not BACKSTORE_RE.fullmatch(backstore):
        fail("backstore name must be 1-64 letters, digits, dots, dashes or underscores")
    btype = (btype or "").strip().lower()
    if btype not in ("file", "block"):
        fail("backstore type must be file or block")
    initiator = ""
    if raw_initiator and raw_initiator != "-":
        initiator = validate_iqn(raw_initiator, "initiator IQN")
    desc = validate_comment(comment)
    state = load_state()
    for item in state["iscsi"]:
        if item.get("iqn", "").lower() == iqn.lower():
            fail(f"iSCSI target already exists: {iqn}")
        if item.get("backstore", "").lower() == backstore.lower():
            fail(f"iSCSI backstore name already exists: {backstore}")
    if target_exists(iqn):
        fail(f"iSCSI target already exists in targetcli: {iqn}")

    block_dev = ""
    size_mib = 0
    backing_path = ""
    if btype == "file":
        if not re.fullmatch(r"[0-9]{1,7}", size_or_dev or ""):
            fail("fileio size must be an integer number of MiB (1-102400)")
        size_mib = int(size_or_dev)
        if size_mib < 1 or size_mib > 102400:
            fail("fileio size must be 1-102400 MiB")
        os.makedirs(ISCSI_DIR, mode=0o700, exist_ok=True)
        restore_label(ISCSI_DIR)
        backing_path = os.path.join(ISCSI_DIR, f"{backstore}.img")
        if os.path.exists(backing_path):
            fail(f"backing file already exists: {backing_path}")
    else:
        block_dev = os.path.realpath((size_or_dev or "").strip())
        if not block_dev.startswith("/dev/"):
            fail("block backstore must reference a /dev block device")
        try:
            st = os.stat(block_dev)
        except OSError as exc:
            fail(f"cannot stat block device {block_dev}: {exc}")
        if not stat.S_ISBLK(st.st_mode):
            fail(f"not a block device: {block_dev}")

    firewall_ensure(["iscsi-target"])
    created_backstore = False
    created_target = False
    try:
        if btype == "file":
            targetcli_append("/backstores/fileio", "create", f"name={backstore}",
                             f"file_or_dev={backing_path}", f"size={size_mib}M")
            created_backstore = True
            size_bytes = size_mib * 1024 * 1024
        else:
            targetcli_append("/backstores/block", "create", f"name={backstore}", f"dev={block_dev}")
            created_backstore = True
            size_bytes = int(st.st_size)
        targetcli_append("/iscsi", "create", iqn)
        created_target = True
        store_name = "fileio" if btype == "file" else "block"
        targetcli_append(f"/iscsi/{iqn}/tpg1/luns", "create", f"/backstores/{store_name}/{backstore}")
        if initiator:
            targetcli_append(f"/iscsi/{iqn}/tpg1/acls", "create", initiator)
            targetcli_append(f"/iscsi/{iqn}/tpg1", "set", "attribute",
                             "generate_node_acls=0", "authentication=0", "demo_mode_write_protect=0")
        else:
            targetcli_append(f"/iscsi/{iqn}/tpg1", "set", "attribute",
                             "generate_node_acls=1", "authentication=0", "demo_mode_write_protect=0")
        targetcli_append("saveconfig")
    except HelperError:
        if created_target or target_exists(iqn):
            run([TARGETCLI, "/iscsi", "delete", iqn])
        if created_backstore:
            run([TARGETCLI, f"/backstores/{'fileio' if btype == 'file' else 'block'}", "delete", backstore])
        if btype == "file" and backing_path:
            try:
                os.unlink(backing_path)
            except OSError:
                pass
        run([TARGETCLI, "saveconfig"])
        raise

    entry = {
        "iqn": iqn, "backstore": backstore, "type": btype,
        "path": backing_path if btype == "file" else block_dev,
        "size_bytes": size_bytes, "initiator": initiator,
        "portal": "0.0.0.0:3260", "comment": desc,
    }
    state["iscsi"] = sorted(state["iscsi"] + [entry], key=lambda item: item["iqn"].lower())
    save_state(state)


def cmd_iscsi_target_delete(argv: list[str]) -> None:
    if len(argv) != 2:
        fail("usage: iscsi-target-delete <iqn>")
    iqn = validate_iqn(argv[1], "target IQN")
    require_service("iscsi")
    state = load_state()
    found = [item for item in state["iscsi"] if item.get("iqn", "").lower() == iqn.lower()]
    if not found:
        fail(f"iSCSI target not found: {iqn}")
    entry = found[0]
    iqn = entry["iqn"]
    backstore = entry["backstore"]
    btype = entry.get("type", "file")
    if target_exists(iqn):
        targetcli_append("/iscsi", "delete", iqn)
    store_name = "fileio" if btype == "file" else "block"
    targetcli_append(f"/backstores/{store_name}", "delete", backstore, allow_missing=True)
    targetcli_append("saveconfig")
    if btype == "file":
        backing = entry.get("path", "")
        if backing.startswith(ISCSI_DIR + os.sep):
            try:
                os.unlink(backing)
            except FileNotFoundError:
                pass
    state["iscsi"] = [item for item in state["iscsi"] if item.get("iqn", "").lower() != iqn.lower()]
    save_state(state)


def cmd_overview() -> dict:
    services = {proto: service_info(proto) for proto in ("smb", "nfs", "iscsi")}
    state = load_state()
    smb_shares = []
    for raw_share in sorted(state["smb"], key=lambda item: item.get("name", "").lower()):
        smb_shares.append(normalize_smb_entry(raw_share))
    nfs_shares = []
    for share in sorted(state["nfs"], key=lambda item: item.get("path", "")):
        mode = share.get("mode") or "rw"
        nfs_shares.append({
            "path": share.get("path", ""), "clients": share.get("clients", ""),
            "mode": mode, "read_only": mode == "ro",
            "options": f"{mode},sync,no_subtree_check",
        })
    iscsi_targets = []
    for target in sorted(state["iscsi"], key=lambda item: item.get("iqn", "").lower()):
        iscsi_targets.append({
            "iqn": target.get("iqn", ""), "backstore": target.get("backstore", ""),
            "type": target.get("type", "file"), "path": target.get("path", ""),
            "size_bytes": int(target.get("size_bytes", 0)),
            "initiator": target.get("initiator", ""),
            "portal": target.get("portal", "0.0.0.0:3260"),
            "present": target_exists(target.get("iqn", "")),
        })
    return {
        "services": services,
        "smb": {"shares": smb_shares, "users": smb_users(), "unix_users": unix_users(), "groups": all_groups()},
        "nfs": {"shares": nfs_shares},
        "iscsi": {"targets": iscsi_targets},
    }


def cmd_summary() -> dict:
    services = {proto: service_info(proto) for proto in ("smb", "nfs", "iscsi")}
    state = load_state()
    return {
        "services": services,
        "counts": {
            "smb": len(state["smb"]),
            "nfs": len(state["nfs"]),
            "iscsi": len(state["iscsi"]),
        },
    }


def main(argv: list[str]) -> int:
    if len(argv) < 2:
        fail("usage: bloodcp-shares overview|summary|smb-share-set|smb-share-delete|smb-user-add|smb-user-delete|nfs-share-set|nfs-share-delete|iscsi-target-set|iscsi-target-delete ...")
    cmd = argv[1]
    args = argv[1:]
    if cmd == "overview" and len(args) == 1:
        json.dump(cmd_overview(), sys.stdout, separators=(",", ":"))
        sys.stdout.write("\n")
    elif cmd == "summary" and len(args) == 1:
        json.dump(cmd_summary(), sys.stdout, separators=(",", ":"))
        sys.stdout.write("\n")
    elif cmd == "smb-share-set":
        cmd_smb_share_set(args)
    elif cmd == "smb-share-delete":
        cmd_smb_share_delete(args)
    elif cmd == "smb-user-add":
        cmd_smb_user_add(args)
    elif cmd == "smb-user-delete":
        cmd_smb_user_delete(args)
    elif cmd == "nfs-share-set":
        cmd_nfs_share_set(args)
    elif cmd == "nfs-share-delete":
        cmd_nfs_share_delete(args)
    elif cmd == "iscsi-target-set":
        cmd_iscsi_target_set(args)
    elif cmd == "iscsi-target-delete":
        cmd_iscsi_target_delete(args)
    else:
        fail("invalid shares helper command or arguments")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv))
    except HelperError as exc:
        print(str(exc), file=sys.stderr)
        sys.exit(1)
    except BrokenPipeError:
        sys.exit(0)
    except Exception as exc:  # keep helper errors concise for the API
        print(f"shares helper error: {exc}", file=sys.stderr)
        sys.exit(1)
