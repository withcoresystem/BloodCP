#!/usr/bin/env python3
"""BloodCP Virtual Machines helper (KVM/QEMU + libvirt).

Runs as root after the bloodcp_helper_exec_t -> unconfined_service_t SELinux
transition. Storage model and qcow2 snapshot/clone chain metadata are adapted
from v-EMU's storage/chain design (ordinary directories, chain.json v2 with
immutable bases and qcow2 overlay layers) so BloodCP owns where VMs live and
can take offline snapshots and clones without copying whole disks. The SMBIOS
identity is BloodCP's own (not v-EMU's): manufacturer "BloodCP", product
"BloodCP Virtual Machine", serial "BCP-<uuid8>", OEM strings "BloodCP=1.0" and
"ManagedBy=BloodCP".
"""
from __future__ import annotations

import base64
import ipaddress
import json
import os
import pwd
import grp
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
import uuid as uuidlib
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse

try:
    import libvirt  # type: ignore
except Exception as exc:  # pragma: no cover - reported at runtime
    print(f"python3-libvirt is not available: {exc}", file=sys.stderr)
    sys.exit(127)

# libvirt logs expected lookup misses to stderr by default; keep helper output
# clean for the BloodCP API (errors are returned explicitly).
libvirt.registerErrorHandler(lambda _ctx, _err: None, None)

REGISTRY_PATH = os.environ.get("BLOODCP_STORAGE_CONFIG", "/etc/bloodcp/storage.json")
SETTINGS_PATH = os.environ.get("BLOODCP_SETTINGS", "/var/lib/bloodcp/settings.json")
DEFAULT_ROOT = "/var/lib/bloodcp-vm"
DEFAULT_LOCATIONS = [
    (f"{DEFAULT_ROOT}/vms", "vms"),
    (f"{DEFAULT_ROOT}/isos", "isos"),
]
ROLES = ("vms", "isos")
ROLE_LABELS = {"vms": "virt_image_t", "isos": "virt_content_t"}
ROLE_MODES = {"vms": 0o750, "isos": 0o755}
LEGACY_ROLE_MAP = {"labs": "vms", "templates": "vms"}
USB_ID_RE = re.compile(r"^0x[0-9a-f]{4}$")
CHAIN_FILE = "chain.json"
COMMIT_JOURNAL = "commit.json"
CHAIN_VERSION = 2
METADATA_NS = "https://bloodcp.local/vm"
ET.register_namespace("bcp", METADATA_NS)

PLATFORM_VERSION = "1.0"
MANUFACTURER = "BloodCP"
PRODUCT = "BloodCP Virtual Machine"
BOARD_PRODUCT = "BloodCP Virtual Board"
SKU = "BLOODCP-VM"
FAMILY = "Virtual Machine"

QEMU_IMG = shutil.which("qemu-img") or "/usr/bin/qemu-img"
QEMU_BIN = shutil.which("qemu-kvm") or "/usr/libexec/qemu-kvm"
VIRSH = shutil.which("virsh") or "/usr/bin/virsh"
EDK2_CODE = "/usr/share/edk2/ovmf/OVMF_CODE.fd"
EDK2_VARS = "/usr/share/edk2/ovmf/OVMF_VARS.fd"
RESTORECON = shutil.which("restorecon") or "/usr/sbin/restorecon"
SEMANAGE = shutil.which("semanage") or "/usr/sbin/semanage"
RUNUSER = shutil.which("runuser") or "/usr/sbin/runuser"
SETFACL = shutil.which("setfacl") or "/usr/bin/setfacl"
STAT = shutil.which("stat") or "/usr/bin/stat"
LSATTR = shutil.which("lsattr") or "/usr/bin/lsattr"
TEST_BIN = "/usr/bin/test"

NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,47}$")
TARGET_RE = re.compile(r"^[A-Za-z0-9_-]{1,16}$")
SAFE_ISO = {}
FORBIDDEN_PREFIXES = (
    "/etc", "/usr", "/boot", "/proc", "/sys", "/dev", "/bin", "/sbin",
    "/lib", "/lib64", "/run", "/var/lib/libvirt", "/var/lib/bloodcp",
    "/var/log", "/root",
)
STATE_NAMES = {
    1: "running", 2: "blocked", 3: "paused", 4: "shutting-down",
    5: "stopped", 6: "crashed", 7: "pmsuspended",
}


class VmError(Exception):
    pass


def now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def first_line(text: str) -> str:
    for line in (text or "").splitlines():
        line = line.strip()
        if line:
            return line[:400]
    return ""


def run_cmd(argv, *, check: bool = True, timeout: int = 300, input_text=None):
    cmd = [str(item) for item in argv]
    try:
        proc = subprocess.run(
            cmd, input=input_text, capture_output=True, text=True,
            timeout=timeout, check=False,
        )
    except FileNotFoundError as exc:
        raise VmError(f"required command was not found: {cmd[0]}") from exc
    except subprocess.TimeoutExpired as exc:
        raise VmError(f"command timed out: {os.path.basename(cmd[0])}") from exc
    except OSError as exc:
        raise VmError(f"could not run {os.path.basename(cmd[0])}: {exc}") from exc
    if check and proc.returncode != 0:
        detail = first_line(proc.stderr) or first_line(proc.stdout) or f"exit {proc.returncode}"
        raise VmError(f"{os.path.basename(cmd[0])} failed: {detail}")
    return proc


def qemu_info(path: str):
    try:
        proc = run_cmd([QEMU_IMG, "info", "--output=json", "-U", path], check=False, timeout=30)
        if proc.returncode != 0:
            return None
        data = json.loads(proc.stdout)
        return data if isinstance(data, dict) else None
    except Exception:
        return None


def file_size(path: str) -> int:
    try:
        return os.path.getsize(path)
    except OSError:
        return 0


def dir_size(path: str) -> int:
    total = 0
    try:
        for entry in os.scandir(path):
            if entry.is_symlink():
                continue
            if entry.is_file(follow_symlinks=False):
                total += file_size(entry.path)
            elif entry.is_dir(follow_symlinks=False):
                total += dir_size(entry.path)
    except OSError:
        pass
    return total


# ------------------------------------------------------------------ storage --

def selinux_state() -> str:
    try:
        with open("/sys/fs/selinux/enforce", "r", encoding="ascii") as handle:
            return "Enforcing" if handle.read().strip() == "1" else "Permissive"
    except OSError:
        return "Disabled"


def path_selinux_type(path: str) -> str:
    try:
        proc = run_cmd([STAT, "-c", "%C", path], check=False, timeout=10)
        if proc.returncode != 0:
            return ""
        parts = proc.stdout.strip().split(":")
        if len(parts) >= 3:
            return parts[2]
        return proc.stdout.strip()
    except Exception:
        return ""


def qemu_identity():
    user, group = "qemu", "qemu"
    try:
        with open("/etc/libvirt/qemu.conf", "r", encoding="utf-8") as handle:
            for line in handle:
                m = re.match(r"^\s*(user|group)\s*=\s*\"([^\"]+)\"", line)
                if m:
                    if m.group(1) == "user":
                        user = m.group(2)
                    else:
                        group = m.group(2)
    except OSError:
        pass
    try:
        pw = pwd.getpwnam(user)
        uid = pw.pw_uid
        fallback_group = pw.pw_gid
    except KeyError as exc:
        raise VmError(f"libvirt QEMU user '{user}' does not exist") from exc
    try:
        gr = grp.getgrnam(group)
        gid = gr.gr_gid
    except KeyError:
        gid = fallback_group
    return user, group, uid, gid


def validate_role(role: str) -> str:
    role = (role or "").strip()
    if role not in ROLES:
        raise VmError("storage role must be vms or isos")
    return role


def validate_location_path(path: str) -> str:
    if not isinstance(path, str) or not path.strip():
        raise VmError("storage path is required")
    raw = path.strip()
    if not raw.startswith("/"):
        raise VmError("storage path must be absolute")
    if raw != "/" and raw.endswith("/"):
        raw = raw.rstrip("/")
    norm = os.path.normpath(raw)
    if norm == "/":
        raise VmError("refusing to use the filesystem root as a storage location")
    for prefix in FORBIDDEN_PREFIXES:
        if norm == prefix or norm.startswith(prefix + "/"):
            raise VmError(f"refusing a system path for storage: {prefix}")
    if os.path.islink(norm):
        raise VmError("refusing a symbolic link as a storage location")
    real = os.path.realpath(norm)
    if real != norm:
        raise VmError("refusing a symbolic link in the storage path")
    if len(norm) > 512:
        raise VmError("storage path is too long")
    for i in range(len(norm)):
        ch = ord(norm[i])
        if ch < 32 or ch == 127:
            raise VmError("storage path contains control characters")
    return norm


def default_registry():
    return {"version": 1, "locations": [{"path": p, "role": r} for p, r in DEFAULT_LOCATIONS]}


def load_registry():
    if not os.path.isfile(REGISTRY_PATH):
        return default_registry()
    try:
        with open(REGISTRY_PATH, "r", encoding="utf-8") as handle:
            data = json.load(handle)
    except (OSError, json.JSONDecodeError) as exc:
        raise VmError(f"cannot read storage registry: {exc}") from exc
    locs = []
    for item in data.get("locations") or []:
        if not isinstance(item, dict):
            continue
        try:
            p = validate_location_path(str(item.get("path", "")))
            raw_role = str(item.get("role", ""))
            r = validate_role(LEGACY_ROLE_MAP.get(raw_role, raw_role))
        except VmError:
            continue
        locs.append({"path": p, "role": r})
    return {"version": 1, "locations": locs}


def save_registry(data) -> None:
    parent = os.path.dirname(REGISTRY_PATH)
    os.makedirs(parent, exist_ok=True)
    tmp = REGISTRY_PATH + ".tmp"
    with open(tmp, "w", encoding="utf-8") as handle:
        json.dump(data, handle, indent=2)
        handle.write("\n")
    os.chmod(tmp, 0o640)
    os.replace(tmp, REGISTRY_PATH)


def locations_for(role: str = ""):
    locs = load_registry()["locations"]
    if role:
        return [item for item in locs if item["role"] == role]
    return locs


def qemu_access(path: str, quser: str):
    result = {}
    for flag, name in (("r", "read"), ("w", "write"), ("x", "traverse")):
        try:
            proc = subprocess.run(
                [RUNUSER, "-u", quser, "--", TEST_BIN, f"-{flag}", path],
                capture_output=True, text=True, timeout=10, check=False,
            )
            result[name] = proc.returncode == 0
        except Exception:
            result[name] = False
    return result


def inspect_location(path: str, role: str):
    role = validate_role(role)
    path = validate_location_path(path)
    quser, qgroup, uid, gid = qemu_identity()
    expected = ROLE_LABELS[role]
    want_mode = ROLE_MODES[role]
    want_write = role == "vms"
    result = {
        "path": path, "role": role, "exists": os.path.isdir(path) and not os.path.islink(path),
        "filesystem": "", "total_bytes": 0, "free_bytes": 0,
        "selinux": {"mode": selinux_state(), "label": "", "expected": expected},
        "owner": "", "group": "", "mode": "", "qemu_access": {"read": False, "write": False, "traverse": False},
        "issues": [], "warnings": [], "healthy": False,
    }
    issues = result["issues"]
    warnings = result["warnings"]
    if not result["exists"]:
        issues.append("Directory does not exist")
        return result
    try:
        st = os.stat(path)
        result["mode"] = oct(st.st_mode & 0o777)[2:]
        try:
            result["owner"] = pwd.getpwuid(st.st_uid).pw_name
        except KeyError:
            result["owner"] = str(st.st_uid)
        try:
            result["group"] = grp.getgrgid(st.st_gid).gr_name
        except KeyError:
            result["group"] = str(st.st_gid)
    except OSError as exc:
        issues.append(f"Cannot stat directory: {exc}")
        return result
    try:
        proc = run_cmd([STAT, "-f", "-c", "%T", path], check=False, timeout=10)
        result["filesystem"] = proc.stdout.strip() if proc.returncode == 0 else ""
    except Exception:
        pass
    try:
        usage = shutil.disk_usage(path)
        result["total_bytes"] = usage.total
        result["free_bytes"] = usage.free
        if usage.free < 20 * 1024 ** 3:
            warnings.append("Free space is below 20 GiB")
    except OSError:
        pass
    result["selinux"]["label"] = path_selinux_type(path)
    result["qemu_access"] = qemu_access(path, quser)
    if result["selinux"]["mode"] in ("Enforcing", "Permissive"):
        if result["selinux"]["label"] != expected:
            issues.append(
                f"SELinux label is {result['selinux']['label'] or 'unlabeled'}, expected {expected}"
            )
    if result["owner"] != quser or result["group"] != qgroup:
        issues.append(f"Owner is {result['owner']}:{result['group']}, expected {quser}:{qgroup}")
    acc = result["qemu_access"]
    if not (acc["traverse"] and acc["read"]) or (want_write and not acc["write"]):
        issues.append(f"{quser} lacks required access (read/write/traverse)")
    if (st.st_mode & 0o777) != want_mode:
        warnings.append(f"Mode is {result['mode']}, expected {oct(want_mode)[2:]}")
    if result["filesystem"] == "btrfs":
        try:
            proc = run_cmd([LSATTR, "-d", path], check=False, timeout=10)
            if proc.returncode == 0 and "C" not in proc.stdout.split()[0]:
                warnings.append("btrfs directory does not have nodatacow (chattr +C)")
        except Exception:
            pass
    result["healthy"] = len(issues) == 0
    return result


def repair_location(path: str, role: str):
    role = validate_role(role)
    path = validate_location_path(path)
    quser, qgroup, uid, gid = qemu_identity()
    try:
        os.makedirs(path, mode=ROLE_MODES[role], exist_ok=True)
        if os.path.islink(path):
            raise VmError("storage path is a symbolic link")
    except OSError as exc:
        raise VmError(f"cannot create storage directory {path}: {exc}") from exc
    try:
        os.chown(path, uid, gid)
        os.chmod(path, ROLE_MODES[role])
    except OSError as exc:
        raise VmError(f"cannot set ownership/mode on {path}: {exc}") from exc
    # Make sure the qemu identity can traverse every parent directory.
    parent = os.path.dirname(path)
    while parent and parent != "/":
        try:
            proc = subprocess.run(
                [RUNUSER, "-u", quser, "--", TEST_BIN, "-x", parent],
                capture_output=True, text=True, timeout=10, check=False,
            )
            ok = proc.returncode == 0
        except Exception:
            ok = False
        if not ok and os.path.exists(SETFACL):
            run_cmd([SETFACL, "-m", f"u:{quser}:x", parent], check=False, timeout=15)
        parent = os.path.dirname(parent)
    label = ROLE_LABELS[role]
    mode = selinux_state()
    if mode in ("Enforcing", "Permissive") and os.path.exists(SEMANAGE) and os.path.exists(RESTORECON):
        source = f"{path}(/.*)?"
        proc = run_cmd([SEMANAGE, "fcontext", "-a", "-t", label, source], check=False, timeout=30)
        if proc.returncode != 0:
            proc2 = run_cmd([SEMANAGE, "fcontext", "-m", "-t", label, source], check=False, timeout=30)
            if proc2.returncode != 0:
                # Fall back to chcon only when the policy rule cannot be added.
                raise VmError(
                    "semanage fcontext failed: "
                    + (first_line(proc2.stderr) or first_line(proc.stderr) or "unknown error")
                )
        run_cmd([RESTORECON, "-R", path], check=False, timeout=120)
    return inspect_location(path, role)


def storage_init():
    if not os.path.isfile(REGISTRY_PATH):
        save_registry(default_registry())
    seen = set()
    for item in load_registry()["locations"]:
        key = (item["path"], item["role"])
        if key in seen:
            continue
        seen.add(key)
        if not os.path.isdir(item["path"]):
            repair_location(item["path"], item["role"])
    return {"ok": True, "locations": [inspect_location(i["path"], i["role"]) for i in load_registry()["locations"]]}


def storage_add(path: str, role: str):
    role = validate_role(role)
    path = validate_location_path(path)
    data = load_registry()
    for item in data["locations"]:
        if item["path"] == path:
            raise VmError(f"storage path is already registered: {path}")
    repaired = repair_location(path, role)
    data["locations"].append({"path": path, "role": role})
    save_registry(data)
    return repaired


def storage_repair(path: str, role: str):
    return repair_location(path, role)


def storage_remove(path: str, role: str = ""):
    path = validate_location_path(path)
    data = load_registry()
    kept = []
    removed = None
    for item in data["locations"]:
        if item["path"] == path and (not role or item["role"] == role):
            removed = item
        else:
            kept.append(item)
    if removed is None:
        raise VmError(f"storage path is not registered: {path}")
    data["locations"] = kept
    save_registry(data)
    return {"ok": True, "removed": removed}


def iso_list():
    files = []
    for loc in locations_for("isos"):
        root = loc["path"]
        if not os.path.isdir(root):
            continue
        for base, dirs, names in os.walk(root, followlinks=False):
            dirs[:] = [d for d in dirs if not os.path.islink(os.path.join(base, d))]
            for name in names:
                if not name.lower().endswith(".iso"):
                    continue
                path = os.path.join(base, name)
                if os.path.islink(path) or not os.path.isfile(path):
                    continue
                rel = os.path.relpath(path, root)
                try:
                    mtime = int(os.path.getmtime(path))
                except OSError:
                    mtime = 0
                files.append({
                    "name": rel, "path": path, "size_bytes": file_size(path),
                    "modified": mtime,
                })
    files.sort(key=lambda item: item["name"].lower())
    return files


def resolve_iso(path: str) -> str:
    if not isinstance(path, str) or not path.strip():
        raise VmError("ISO path is required")
    raw = path.strip()
    if not raw.startswith("/"):
        raise VmError("ISO path must be absolute")
    norm = os.path.normpath(raw)
    if os.path.islink(norm) or os.path.realpath(norm) != norm:
        raise VmError("refusing a symbolic link in the ISO path")
    if not norm.lower().endswith(".iso"):
        raise VmError("CD/DVD image must be an .iso file")
    if not os.path.isfile(norm):
        raise VmError(f"ISO was not found: {norm}")
    inside = False
    for loc in locations_for("isos") + locations_for("vms"):
        root = loc["path"]
        try:
            if os.path.commonpath([norm, root]) == root:
                inside = True
                break
        except ValueError:
            continue
    if not inside:
        raise VmError("ISO must be inside a registered isos or vms storage location")
    return norm


# ------------------------------------------------------------------- chains --

def chain_file(chain_dir: str) -> str:
    return os.path.join(chain_dir, CHAIN_FILE)


def load_chain(chain_dir: str):
    path = chain_file(chain_dir)
    if not os.path.isfile(path):
        raise VmError(f"no chain found at {path}")
    try:
        with open(path, "r", encoding="utf-8") as handle:
            data = json.load(handle)
    except (OSError, json.JSONDecodeError) as exc:
        raise VmError(f"cannot read {path}: {exc}") from exc
    validate_chain(data)
    return data


def _validate_disk(target, disk):
    if not isinstance(disk, dict):
        raise VmError(f"chain disk '{target}' is invalid")
    if not isinstance(disk.get("base"), str) or not disk["base"].startswith("/"):
        raise VmError(f"chain disk '{target}' has an invalid base")
    layers = disk.get("layers")
    if not isinstance(layers, list):
        raise VmError(f"chain disk '{target}' has no layers")
    by_id = {}
    for layer in layers:
        if not isinstance(layer, dict):
            raise VmError(f"chain disk '{target}' has an invalid layer")
        lid = str(layer.get("id", ""))
        if not re.match(r"^[0-9]{4,8}$", lid):
            raise VmError(f"chain disk '{target}' has an invalid layer id")
        if lid in by_id:
            raise VmError(f"chain disk '{target}' has duplicate layer id {lid}")
        lpath = layer.get("path")
        if not isinstance(lpath, str) or not lpath.startswith("/"):
            raise VmError(f"layer {lid} has an invalid path")
        parent = str(layer.get("parent", ""))
        if parent != "base" and parent not in by_id:
            # Parent can appear later in a malformed hand-edited file; resolve after.
            pass
        by_id[lid] = layer
    for layer in layers:
        parent = str(layer.get("parent", ""))
        if parent != "base" and parent not in by_id:
            raise VmError(f"layer {layer.get('id')} references unknown parent {parent}")
    active = disk.get("active")
    if active is None or str(active) not in by_id:
        raise VmError(f"chain disk '{target}' active layer is missing")
    # Cycle check
    seen = set()
    cur = str(active)
    while cur != "base":
        if cur in seen:
            raise VmError(f"chain disk '{target}' has a parent cycle")
        seen.add(cur)
        cur = str(by_id[cur].get("parent", "base"))


def validate_chain(data):
    if not isinstance(data, dict):
        raise VmError("chain metadata is not an object")
    if int(data.get("version", 0)) != CHAIN_VERSION:
        raise VmError(f"unsupported chain version {data.get('version')}; expected 2")
    if int(data.get("snapshot_model", 2)) != 2:
        raise VmError("only snapshot model 2 chains are supported")
    disks = data.get("disks")
    if not isinstance(disks, dict) or not disks:
        raise VmError("chain has no disks")
    for target, disk in disks.items():
        if not TARGET_RE.match(str(target)):
            raise VmError(f"unsafe disk target name: {target}")
        _validate_disk(target, disk)


def save_chain(chain_dir: str, chain):
    validate_chain(chain)
    os.makedirs(chain_dir, mode=0o750, exist_ok=True)
    quser, qgroup, uid, gid = qemu_identity()
    try:
        os.chown(chain_dir, uid, gid)
        os.chmod(chain_dir, 0o750)
    except OSError:
        pass
    path = chain_file(chain_dir)
    if os.path.isfile(path):
        try:
            shutil.copy2(path, path + ".bak")
        except OSError:
            pass
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as handle:
        json.dump(chain, handle, indent=2)
        handle.write("\n")
    os.chmod(tmp, 0o640)
    os.replace(tmp, path)


def fix_chain_file(path: str, mode: int = 0o640) -> None:
    _, _, uid, gid = qemu_identity()
    try:
        os.chown(path, uid, gid)
        os.chmod(path, mode)
    except OSError:
        pass


def relabel_dir(path: str) -> None:
    if selinux_state() in ("Enforcing", "Permissive") and os.path.exists(RESTORECON):
        proc = run_cmd([RESTORECON, "-R", path], check=False, timeout=120)
        if proc.returncode != 0:
            raise VmError("restorecon failed: " + (first_line(proc.stderr) or "unknown error"))
    # Make sure files remain readable/writable by qemu after qemu-img operations.
    try:
        for base, dirs, names in os.walk(path):
            for name in names:
                full = os.path.join(base, name)
                if os.path.islink(full):
                    continue
                if name == "base.qcow2" or name.startswith("base-"):
                    os.chmod(full, 0o444)
                elif name.endswith(".qcow2"):
                    os.chmod(full, 0o640)
                elif name == "chain.json" or name.endswith(".json"):
                    os.chmod(full, 0o640)
    except OSError:
        pass


def next_layer_id(chain) -> str:
    highest = 0
    for disk in chain["disks"].values():
        for layer in disk.get("layers") or []:
            try:
                highest = max(highest, int(layer.get("id", "0")))
            except ValueError:
                pass
    return f"{highest + 1:04d}"


def active_disk_path(disk) -> str:
    active = disk.get("active")
    for layer in disk.get("layers") or []:
        if str(layer.get("id")) == str(active):
            return str(layer["path"])
    return str(disk["base"])


def find_layer(disk, layer_id: str):
    for layer in disk.get("layers") or []:
        if str(layer.get("id")) == str(layer_id):
            return layer
    return None


def create_overlay(parent: str, dest: str) -> None:
    if not os.path.isfile(parent):
        raise VmError(f"backing file was not found: {parent}")
    os.makedirs(os.path.dirname(dest), mode=0o750, exist_ok=True)
    run_cmd([QEMU_IMG, "create", "-f", "qcow2", "-b", parent, "-F", "qcow2", dest], timeout=60)
    fix_chain_file(dest)


def layer_chain_info(chain_dir: str, chain):
    disks_out = []
    snapshots = {}
    for target in sorted(chain["disks"]):
        disk = chain["disks"][target]
        by_id = {str(l["id"]): l for l in disk["layers"]}

        def depth_of(lid):
            depth = 1
            cur = by_id.get(str(lid))
            seen = set()
            while cur is not None and str(cur.get("parent")) != "base":
                if str(cur.get("id")) in seen:
                    break
                seen.add(str(cur.get("id")))
                parent = by_id.get(str(cur.get("parent")))
                if parent is None:
                    break
                cur = parent
                depth += 1
            return depth

        layers = []
        for layer in disk["layers"]:
            layers.append({
                "id": str(layer["id"]),
                "path": str(layer["path"]),
                "parent": str(layer.get("parent", "base")),
                "label": str(layer.get("label", "")),
                "description": str(layer.get("description", "")),
                "created_at": str(layer.get("created_at", "")),
                "size_bytes": file_size(str(layer["path"])),
                "depth": depth_of(layer["id"]),
                "current": str(layer["id"]) == str(disk["active"]),
                "exists": os.path.isfile(str(layer["path"])),
            })
        active_path = active_disk_path(disk)
        info = qemu_info(active_path) or {}
        virtual_size = int(info.get("virtual-size") or 0)
        base_exists = os.path.isfile(str(disk["base"]))
        disks_out.append({
            "target": target,
            "bus": str(disk.get("bus", "")),
            "base": str(disk["base"]),
            "base_exists": base_exists,
            "active": str(disk["active"]),
            "active_path": active_path,
            "active_disk_format": str(info.get("format", "")),
            "virtual_size_bytes": virtual_size,
            "size_bytes": sum(item["size_bytes"] for item in layers),
            "layers": layers,
        })
        for layer in disk["layers"]:
            label = str(layer.get("label", "")).strip()
            if not label:
                continue
            sid = str(layer["id"])
            entry = snapshots.setdefault(sid, {
                "id": sid, "label": label,
                "description": str(layer.get("description", "")),
                "created_at": str(layer.get("created_at", "")),
                "parent": str(layer.get("parent", "base")),
                "depth": depth_of(sid), "size_bytes": 0,
                "disks": {}, "children": 0,
            })
            entry["size_bytes"] += file_size(str(layer["path"]))
            entry["disks"][target] = str(layer["path"])
            entry["depth"] = max(entry["depth"], depth_of(sid))
    # children count for each snapshot (aligned layer ids)
    first_disk = next(iter(chain["disks"].values()))
    for sid, entry in snapshots.items():
        children = [l for l in first_disk["layers"] if str(l.get("parent")) == sid]
        entry["children"] = len(children)
    snap_list = sorted(snapshots.values(), key=lambda item: (item["depth"], item["id"]))
    current = None
    if disks_out:
        d0 = disks_out[0]
        cur_layer = next((l for l in d0["layers"] if l["current"]), None)
        current = {"id": d0["active"], "parent": cur_layer["parent"] if cur_layer else "base",
                   "size_bytes": sum(d["layers"][-1]["size_bytes"] if d["layers"] and d["layers"][-1]["current"] else 0 for d in disks_out)}
        if cur_layer:
            current["size_bytes"] = sum(
                next((l["size_bytes"] for l in dd["layers"] if l["current"]), 0)
                for dd in disks_out
            )
    return {
        "managed": True,
        "chain_dir": chain_dir,
        "snapshot_model": int(chain.get("snapshot_model", 2)),
        "disks": disks_out,
        "snapshots": snap_list,
        "current": current,
        "pending_recovery": os.path.isfile(os.path.join(chain_dir, COMMIT_JOURNAL)),
        "total_size_bytes": sum(d["size_bytes"] for d in disks_out),
        "virtual_size_bytes": sum(d["virtual_size_bytes"] for d in disks_out),
    }


def chain_info(chain_dir: str):
    return layer_chain_info(chain_dir, load_chain(chain_dir))


# ------------------------------------------------------------------ libvirt --

def connect():
    try:
        conn = libvirt.open("qemu:///system")
    except libvirt.libvirtError as exc:
        raise VmError(f"cannot connect to libvirt: {exc}") from exc
    if conn is None:
        raise VmError("cannot connect to libvirt qemu:///system")
    return conn


def lookup_domain(conn, name: str):
    if not isinstance(name, str) or not NAME_RE.match(name):
        raise VmError("invalid virtual machine name")
    try:
        return conn.lookupByName(name)
    except libvirt.libvirtError as exc:
        raise VmError(f"virtual machine not found: {name} (libvirt: {exc})") from exc


def config_xml(dom) -> str:
    try:
        xml = dom.XMLDesc(libvirt.VIR_DOMAIN_XML_INACTIVE)
        if xml and xml.strip():
            return xml
    except libvirt.libvirtError:
        pass
    return dom.XMLDesc(0)


def domain_chain_dir(dom):
    try:
        xml = config_xml(dom)
        root = ET.fromstring(xml)
        meta = root.find("metadata")
        if meta is not None:
            vm_meta = meta.find(f"{{{METADATA_NS}}}vm")
            if vm_meta is not None:
                candidate = vm_meta.get("chain_dir") or ""
                if candidate and os.path.isfile(chain_file(candidate)):
                    return candidate
        for disk in root.findall("./devices/disk"):
            if disk.get("device") != "disk":
                continue
            source = disk.find("source")
            if source is None:
                continue
            path = source.get("file") or ""
            if not path:
                continue
            candidate = os.path.dirname(os.path.normpath(path))
            if os.path.isfile(chain_file(candidate)):
                return candidate
    except Exception:
        return None
    return None


def require_chain(dom):
    chain_dir = domain_chain_dir(dom)
    if not chain_dir:
        raise VmError("this domain is not managed by BloodCP (no chain.json)")
    return chain_dir, load_chain(chain_dir)


def require_stopped(dom, what: str = "this operation"):
    if dom.isActive():
        raise VmError(f"shut down the virtual machine before {what}")


def _set_source_paths(root, chain, old_sources=None):
    changed = []
    for disk_el in root.findall("./devices/disk"):
        if disk_el.get("device") != "disk":
            continue
        target = disk_el.find("target")
        if target is None:
            continue
        dev = target.get("dev") or ""
        if dev not in chain["disks"]:
            continue
        source = disk_el.find("source")
        if source is None:
            source = ET.SubElement(disk_el, "source")
        wanted = active_disk_path(chain["disks"][dev])
        old = source.get("file")
        if old != wanted:
            changed.append((old, wanted))
            source.set("file", wanted)
    return changed


def apply_chain_to_domain(conn, dom, chain, old_xml=None):
    xml = dom.XMLDesc(libvirt.VIR_DOMAIN_XML_INACTIVE)
    root = ET.fromstring(xml)
    _set_source_paths(root, chain)
    new_xml = ET.tostring(root, encoding="unicode")
    try:
        return conn.defineXML(new_xml)
    except libvirt.libvirtError as exc:
        raise VmError(f"could not update domain XML: {exc}") from exc


def write_tokens(conn) -> None:
    runtime = "/run/bloodcp-vm"
    try:
        os.makedirs(runtime, mode=0o750, exist_ok=True)
    except OSError:
        return
    lines = []
    try:
        domains = conn.listAllDomains(0)
    except libvirt.libvirtError:
        domains = []
    for dom in domains:
        try:
            if not dom.isActive():
                continue
            name = dom.name()
            if not NAME_RE.match(name):
                continue
            xml = dom.XMLDesc(0)
            root = ET.fromstring(xml)
            graphics = root.find("./devices/graphics[@type='vnc']")
            if graphics is None:
                continue
            port = graphics.get("port") or ""
            if not port.isdigit() or int(port) <= 0:
                continue
            listen = graphics.get("listen") or ""
            if not listen:
                child = graphics.find("listen")
                if child is not None:
                    listen = child.get("address") or ""
            lines.append(f"{name}: {vnc_connect_host(listen)}:{int(port)}\n")
        except Exception:
            continue
    path = os.path.join(runtime, "tokens")
    tmp = path + ".tmp"
    try:
        with open(tmp, "w", encoding="utf-8") as handle:
            handle.writelines(sorted(lines))
        os.chmod(tmp, 0o640)
        os.replace(tmp, path)
    except OSError:
        pass


def parse_bool(value) -> bool:
    if isinstance(value, bool):
        return value
    return str(value or "").strip().lower() in ("1", "true", "yes", "on")


def valid_ipv4(text: str) -> bool:
    try:
        ipaddress.IPv4Address((text or "").strip())
        return True
    except Exception:
        return False


def settings_vnc_bind_ip() -> str:
    try:
        with open(SETTINGS_PATH, "r", encoding="utf-8") as handle:
            data = json.load(handle)
        value = str(data.get("vnc_bind_ip") or "").strip()
        if valid_ipv4(value):
            return value
    except (OSError, json.JSONDecodeError, AttributeError):
        pass
    return "127.0.0.1"


def vnc_connect_host(listen: str) -> str:
    host = (listen or "").strip()
    if not host or host in ("0.0.0.0", "::", "[::]"):
        return "127.0.0.1"
    return host


def apply_vnc_listen(root, listen: str) -> bool:
    changed = False
    for graphics in root.findall("./devices/graphics[@type='vnc']"):
        if graphics.get("listen") != listen:
            graphics.set("listen", listen)
            changed = True
        children = graphics.findall("listen")
        for child in children:
            if child.get("address") != listen:
                child.set("address", listen)
                changed = True
    return changed


def vnc_rebind(conn, listen: str):
    listen = (listen or "").strip()
    if not valid_ipv4(listen):
        raise VmError("VNC bind address must be a valid IPv4 address")
    updated = 0
    running = 0
    try:
        domains = conn.listAllDomains(0)
    except libvirt.libvirtError as exc:
        raise VmError(f"cannot list libvirt domains: {exc}") from exc
    for dom in domains:
        try:
            xml = dom.XMLDesc(libvirt.VIR_DOMAIN_XML_INACTIVE)
            root = ET.fromstring(xml)
            if not apply_vnc_listen(root, listen):
                continue
            conn.defineXML(ET.tostring(root, encoding="unicode"))
            updated += 1
            if dom.isActive():
                running += 1
        except Exception as exc:
            raise VmError(f"could not update VNC listen address for {dom.name()}: {exc}") from exc
    return {"ok": True, "vnc_bind_ip": listen, "updated": updated, "running": running,
            "message": f"VNC bind address updated on {updated} domain(s)"}


def unique_mac(conn) -> str:
    used = set()
    try:
        for dom in conn.listAllDomains(0):
            try:
                xml = dom.XMLDesc(0)
            except libvirt.libvirtError:
                continue
            for match in re.finditer(r"<mac address='([^']+)'", xml):
                used.add(match.group(1).lower())
    except Exception:
        pass
    for _ in range(100):
        raw = [0x52, 0x54, 0x00] + [int.from_bytes(os.urandom(1), "big") for _ in range(3)]
        mac = ":".join(f"{b:02x}" for b in raw)
        if mac not in used:
            return mac
    return "52:54:00:" + ":".join(f"{int.from_bytes(os.urandom(1), 'big'):02x}" for _ in range(3))


def _net_prefix(ip_el):
    prefix = ip_el.get("prefix")
    if prefix and str(prefix).isdigit():
        return int(prefix)
    netmask = ip_el.get("netmask")
    if netmask:
        try:
            return ipaddress.IPv4Network(f"0.0.0.0/{netmask}").prefixlen
        except Exception:
            pass
    return 0


def network_details(net):
    try:
        xml = net.XMLDesc(0)
        root = ET.fromstring(xml)
        forward = root.find("forward")
        mode = "isolated"
        forward_mode = ""
        if forward is not None:
            forward_mode = forward.get("mode") or "nat"
            mode = {"nat": "nat", "route": "routed", "bridge": "bridge", "open": "open",
                    "macvtap": "macvtap", "passthrough": "passthrough", "private": "private",
                    "vepa": "vepa"}.get(forward_mode, forward_mode)
        bridge_el = root.find("bridge")
        bridge = bridge_el.get("name") if bridge_el is not None else ""
        ip_el = root.find("ip")
        gateway, prefix, cidr = "", 0, ""
        dhcp_start = dhcp_end = ""
        if ip_el is not None:
            gateway = ip_el.get("address") or ""
            prefix = _net_prefix(ip_el)
            if gateway:
                cidr = f"{gateway}/{prefix}" if prefix else gateway
            dhcp = ip_el.find("dhcp")
            if dhcp is not None:
                rng = dhcp.find("range")
                if rng is not None:
                    dhcp_start = rng.get("start") or ""
                    dhcp_end = rng.get("end") or ""
        domain_el = root.find("domain")
        domain = domain_el.get("name") if domain_el is not None else ""
        active = bool(net.isActive())
        try:
            autostart = bool(net.autostart())
        except libvirt.libvirtError:
            autostart = False
        return {
            "name": net.name(), "uuid": net.UUIDString(), "active": active,
            "autostart": autostart, "mode": mode, "forward_mode": forward_mode,
            "bridge": bridge or "", "gateway": gateway, "prefix": prefix,
            "cidr": cidr, "dhcp_start": dhcp_start, "dhcp_end": dhcp_end,
            "domain": domain,
        }
    except Exception:
        return {
            "name": net.name(), "uuid": "", "active": bool(net.isActive()),
            "autostart": False, "mode": "unknown", "forward_mode": "", "bridge": "",
            "gateway": "", "prefix": 0, "cidr": "", "dhcp_start": "", "dhcp_end": "",
            "domain": "",
        }


def list_networks(conn):
    out = []
    try:
        nets = conn.listAllNetworks(0)
    except libvirt.libvirtError:
        nets = []
    for net in nets:
        try:
            out.append(network_details(net))
        except Exception:
            continue
    out.sort(key=lambda item: (item["name"] != "default", item["name"].lower()))
    return out


def host_bridges():
    bridges = []
    base = "/sys/class/net"
    try:
        for name in os.listdir(base):
            if os.path.isdir(os.path.join(base, name, "bridge")):
                bridges.append(name)
    except OSError:
        pass
    return sorted(bridges)


def lookup_network(conn, name: str):
    name = (name or "").strip()
    if not NAME_RE.match(name):
        raise VmError("invalid virtual network name")
    try:
        return conn.networkLookupByName(name)
    except libvirt.libvirtError as exc:
        raise VmError(f"virtual network not found: {name} ({exc})") from exc


def network_create(conn, spec):
    name = _validate_vm_name(spec.get("name", ""))
    mode = str(spec.get("mode") or "nat").strip().lower()
    if mode not in ("nat", "isolated", "routed", "bridge"):
        raise VmError("network mode must be nat, isolated, routed or bridge")
    try:
        conn.networkLookupByName(name)
        raise VmError(f"a virtual network named '{name}' already exists")
    except libvirt.libvirtError:
        pass
    root = ET.Element("network")
    ET.SubElement(root, "name").text = name
    if mode == "bridge":
        bridge = str(spec.get("bridge") or "").strip()
        if not bridge or not NAME_RE.match(bridge):
            raise VmError("bridge mode requires an existing host bridge interface name")
        if bridge not in host_bridges():
            raise VmError(f"host bridge was not found: {bridge}")
        ET.SubElement(root, "forward", mode="bridge")
        ET.SubElement(root, "bridge", name=bridge)
    else:
        if mode == "nat":
            fwd = ET.SubElement(root, "forward", mode="nat")
            nat = ET.SubElement(fwd, "nat")
            ET.SubElement(nat, "port", start="1024", end="65535")
        elif mode == "routed":
            ET.SubElement(root, "forward", mode="route")
        subnet = str(spec.get("subnet") or "").strip()
        try:
            net4 = ipaddress.ip_network(subnet, strict=False)
        except Exception as exc:
            raise VmError(f"invalid IPv4 subnet: {subnet or '(empty)'}") from exc
        if net4.version != 4 or net4.prefixlen < 8 or net4.prefixlen > 29:
            raise VmError("IPv4 subnet must be between /8 and /29")
        if net4.is_loopback or net4.is_multicast or net4.is_unspecified:
            raise VmError("IPv4 subnet cannot be loopback, multicast or unspecified")
        hosts = list(net4.hosts())
        if len(hosts) < 2:
            raise VmError("IPv4 subnet is too small")
        gateway = str(hosts[0])
        dhcp_on = parse_bool(spec.get("dhcp", True))
        ip_el = ET.SubElement(root, "ip", address=gateway, prefix=str(net4.prefixlen))
        if dhcp_on and len(hosts) >= 3:
            dhcp = ET.SubElement(ip_el, "dhcp")
            ET.SubElement(dhcp, "range", start=str(hosts[1]), end=str(hosts[-1]))
        if mode == "isolated":
            ET.SubElement(root, "domain", name=name.lower(), localOnly="yes")
    domain = str(spec.get("domain") or "").strip()
    if domain and mode != "isolated":
        if not re.match(r"^[A-Za-z0-9][A-Za-z0-9.-]{0,62}$", domain):
            raise VmError("invalid DNS domain name")
        ET.SubElement(root, "domain", name=domain, localOnly="yes")
    ET.indent(root, space="  ")
    xml = '<?xml version="1.0" encoding="UTF-8"?>\n' + ET.tostring(root, encoding="unicode")
    try:
        net = conn.networkDefineXML(xml)
    except libvirt.libvirtError as exc:
        raise VmError(f"libvirt rejected the network XML: {exc}") from exc
    try:
        if parse_bool(spec.get("autostart", False)):
            net.setAutostart(1)
        if parse_bool(spec.get("start", True)):
            net.create()
    except libvirt.libvirtError as exc:
        try:
            net.undefine()
        except Exception:
            pass
        raise VmError(f"libvirt could not start network '{name}': {exc}") from exc
    return {"ok": True, "message": f"virtual network {name} created", "network": network_details(net)}


def network_delete(conn, name: str):
    net = lookup_network(conn, name)
    if net.isActive():
        raise VmError(f"stop virtual network '{name}' before deleting it")
    try:
        net.undefine()
    except libvirt.libvirtError as exc:
        raise VmError(f"libvirt could not delete network '{name}': {exc}") from exc
    return {"ok": True, "message": f"virtual network {name} deleted"}


def network_action(conn, name: str, action: str, value: str = ""):
    net = lookup_network(conn, name)
    try:
        if action == "start":
            if net.isActive():
                raise VmError(f"network '{name}' is already active")
            net.create()
            msg = f"network {name} started"
        elif action == "stop":
            if not net.isActive():
                raise VmError(f"network '{name}' is not active")
            net.destroy()
            msg = f"network {name} stopped"
        elif action == "autostart":
            on = parse_bool(value)
            net.setAutostart(1 if on else 0)
            msg = f"autostart {'enabled' if on else 'disabled'} for network {name}"
        else:
            raise VmError(f"unsupported network action: {action}")
    except libvirt.libvirtError as exc:
        raise VmError(f"libvirt rejected {action} for network {name}: {exc}") from exc
    return {"ok": True, "message": msg, "network": network_details(net)}


def download_url(url: str, dest: str, max_bytes: int) -> int:
    url = (url or "").strip()
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise VmError("download URL must be an http:// or https:// URL")
    if parsed.username or parsed.password:
        raise VmError("download URL must not contain embedded credentials")
    os.makedirs(os.path.dirname(dest), mode=0o750, exist_ok=True)
    total = 0
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "BloodCP-VirtualMachines/1.0"})
        with urllib.request.urlopen(req, timeout=60) as resp:
            length = resp.headers.get("Content-Length")
            if length and str(length).isdigit():
                expected = int(length)
                if expected <= 0:
                    raise VmError("download URL returned an empty response")
                if expected > max_bytes:
                    raise VmError(f"download is too large ({expected // (1024 ** 2)} MiB; limit {max_bytes // (1024 ** 2)} MiB)")
                free = shutil.disk_usage(os.path.dirname(dest)).free
                if free < expected + 256 * 1024 ** 2:
                    raise VmError("not enough free space to download the file")
            with open(dest, "wb") as out:
                while True:
                    chunk = resp.read(1024 * 1024)
                    if not chunk:
                        break
                    total += len(chunk)
                    if total > max_bytes:
                        raise VmError("download exceeded the maximum allowed size")
                    out.write(chunk)
        if total == 0:
            raise VmError("download returned an empty file")
    except VmError:
        try:
            os.unlink(dest)
        except OSError:
            pass
        raise
    except urllib.error.HTTPError as exc:
        try:
            os.unlink(dest)
        except OSError:
            pass
        raise VmError(f"download failed: HTTP {exc.code} {exc.reason}") from exc
    except urllib.error.URLError as exc:
        try:
            os.unlink(dest)
        except OSError:
            pass
        raise VmError(f"download failed: {exc.reason}") from exc
    except OSError as exc:
        try:
            os.unlink(dest)
        except OSError:
            pass
        raise VmError(f"download failed: {exc}") from exc
    return total


def _mem_mib(element, default=0):
    if element is None or not (element.text or "").strip():
        return default
    try:
        value = int(element.text.strip())
    except ValueError:
        return default
    unit = (element.get("unit") or "KiB").strip().lower()
    if unit in ("kib", "k", "kb"):
        return max(1, value // 1024)
    if unit in ("mib", "m", "mb"):
        return value
    if unit in ("gib", "g", "gb"):
        return value * 1024
    if unit in ("bytes", "b"):
        return max(1, value // (1024 * 1024))
    return value


def _graphics_info(xml_text: str):
    try:
        root = ET.fromstring(xml_text)
        graphics = root.find("./devices/graphics[@type='vnc']")
        if graphics is None:
            return {"type": "none", "port": -1, "websocket": -1, "listen": ""}
        listen = graphics.get("listen") or ""
        if not listen:
            listen_el = graphics.find("listen")
            if listen_el is not None:
                listen = listen_el.get("address") or ""
        def as_int(value):
            try:
                return int(value) if value is not None and str(value).lstrip("-").isdigit() else -1
            except Exception:
                return -1
        return {
            "type": "vnc",
            "port": as_int(graphics.get("port")),
            "websocket": as_int(graphics.get("websocket")),
            "listen": listen,
        }
    except Exception:
        return {"type": "none", "port": -1, "websocket": -1, "listen": ""}


def inspect_domain(conn, dom):
    config_text = config_xml(dom)
    root = ET.fromstring(config_text)
    name = root.findtext("name") or dom.name()
    uid = root.findtext("uuid") or ""
    state_num = 5
    state_reason = 0
    try:
        st = dom.state(0)
        state_num, state_reason = int(st[0]), int(st[1])
    except libvirt.libvirtError:
        pass
    active = state_num in (1, 2, 3, 7)
    state = STATE_NAMES.get(state_num, "unknown")
    if state in ("shutting-down",):
        active = True
    meta = root.find("metadata")
    vm_meta = meta.find(f"{{{METADATA_NS}}}vm") if meta is not None else None
    meta_attrs = dict(vm_meta.attrib) if vm_meta is not None else {}
    os_type = meta_attrs.get("os_type") or "other"
    description = meta_attrs.get("description") or ""
    created_at = meta_attrs.get("created_at") or ""
    memory = root.find("memory")
    current_memory = root.find("currentMemory")
    memory_mib = _mem_mib(memory, 0) or _mem_mib(current_memory, 0)
    current_mib = _mem_mib(current_memory, memory_mib)
    vcpu_el = root.find("vcpu")
    try:
        vcpus = int((vcpu_el.text or "1").strip()) if vcpu_el is not None else 1
    except ValueError:
        vcpus = 1
    max_mem_mib = _mem_mib(root.find("maxMemory"), memory_mib)
    firmware = "efi" if ((root.find("os") is not None and root.find("os").get("firmware") == "efi")
                         or root.find("./os/loader") is not None) else "bios"
    disks = []
    iso_path = ""
    disk_actual = 0
    for disk in root.findall("./devices/disk"):
        device = disk.get("device") or "disk"
        target = disk.find("target")
        source = disk.find("source")
        driver = disk.find("driver")
        boot = disk.find("boot")
        dev = target.get("dev") if target is not None else ""
        bus = target.get("bus") if target is not None else ""
        if device == "cdrom":
            iso_path = (source.get("file") if source is not None else "") or ""
            continue
        path = (source.get("file") if source is not None else "") or ""
        info = qemu_info(path) if path and os.path.isfile(path) else None
        vbytes = int((info or {}).get("virtual-size") or 0)
        abytes = file_size(path)
        disk_actual += abytes
        disks.append({
            "target": dev, "bus": bus, "format": (driver.get("type") if driver is not None else "qcow2"),
            "path": path, "size_bytes": vbytes, "actual_bytes": abytes,
            "exists": bool(path and os.path.isfile(path)),
            "boot_order": int(boot.get("order")) if boot is not None and (boot.get("order") or "").isdigit() else 0,
        })
    nics = []
    for iface in root.findall("./devices/interface"):
        source = iface.find("source")
        mac_el = iface.find("mac")
        model = iface.find("model")
        link = iface.find("link")
        nics.append({
            "type": iface.get("type") or "", "network": source.get("network") if source is not None else "",
            "bridge": source.get("bridge") if source is not None else "",
            "mac": mac_el.get("address") if mac_el is not None else "",
            "model": model.get("type") if model is not None else "",
            "link": (link.get("state") or "up") if link is not None else "up",
        })
    graphics = {"type": "none", "port": -1, "websocket": -1, "listen": ""}
    if dom.isActive():
        try:
            graphics = _graphics_info(dom.XMLDesc(0))
        except libvirt.libvirtError:
            pass
    else:
        graphics = _graphics_info(config_text)
    autostart = False
    try:
        autostart = bool(dom.autostart())
    except libvirt.libvirtError:
        pass
    chain_dir = domain_chain_dir(dom)
    chain = None
    chain_error = ""
    if chain_dir:
        try:
            chain = layer_chain_info(chain_dir, load_chain(chain_dir))
        except VmError as exc:
            chain_error = str(exc)
    snapshots = list(chain["snapshots"]) if chain else []
    managed = bool(chain_dir)
    usb = [{"vendor": vendor, "product": product} for vendor, product in sorted(_usb_attached_set(config_text))]
    return {
        "name": name, "uuid": uid, "state": state, "state_reason": state_reason,
        "active": bool(active), "persistent": bool(root.get("type") == "kvm"),
        "os_type": os_type, "description": description, "created_at": created_at,
        "vcpus": vcpus, "memory_mib": memory_mib, "current_memory_mib": current_mib,
        "max_memory_mib": max_mem_mib, "firmware": firmware,
        "machine": (root.find("os/type").get("machine") if root.find("os/type") is not None else ""),
        "arch": (root.find("os/type").get("arch") if root.find("os/type") is not None else "x86_64"),
        "disks": disks, "disk_actual_bytes": disk_actual,
        "iso": iso_path, "has_iso": bool(iso_path), "nics": nics,
        "usb": usb, "graphics": graphics, "autostart": autostart,
        "managed": managed, "chain": chain, "chain_error": chain_error,
        "snapshots": snapshots, "snapshot_count": len(snapshots),
        "chain_dir": chain_dir or "", "total_size_bytes": chain["total_size_bytes"] if chain else disk_actual,
    }


def build_domain_xml(spec):
    name = spec["name"]
    uid = spec.get("uuid") or str(uuidlib.uuid4())
    vcpus = int(spec["vcpus"])
    memory_mib = int(spec["memory_mib"])
    os_type = spec.get("os_type") or "other"
    firmware = spec.get("firmware") or "bios"
    description = spec.get("description") or ""
    created_at = spec.get("created_at") or now_iso()
    chain_dir = spec.get("chain_dir") or ""
    disks = spec.get("disks") or []
    networks = spec.get("networks") or []
    iso = spec.get("iso") or ""
    is_windows = os_type == "windows"

    domain = ET.Element("domain", type="kvm")
    ET.SubElement(domain, "name").text = name
    ET.SubElement(domain, "uuid").text = uid
    metadata = ET.SubElement(domain, "metadata")
    ET.SubElement(metadata, f"{{{METADATA_NS}}}vm", {
        "os_type": os_type, "description": description, "created_at": created_at,
        "chain_dir": chain_dir, "firmware": firmware,
    })
    ET.SubElement(domain, "memory", unit="MiB").text = str(memory_mib)
    ET.SubElement(domain, "currentMemory", unit="MiB").text = str(memory_mib)
    ET.SubElement(domain, "vcpu", placement="static").text = str(vcpus)

    # BloodCP SMBIOS identity (product-owned, applied to every new VM).
    sysinfo = ET.SubElement(domain, "sysinfo", type="smbios")
    bios = ET.SubElement(sysinfo, "bios")
    ET.SubElement(bios, "entry", name="vendor").text = MANUFACTURER
    ET.SubElement(bios, "entry", name="version").text = f"BloodCP {PLATFORM_VERSION}"
    ET.SubElement(bios, "entry", name="date").text = datetime.now(timezone.utc).strftime("%m/%d/%Y")
    system = ET.SubElement(sysinfo, "system")
    ET.SubElement(system, "entry", name="manufacturer").text = MANUFACTURER
    ET.SubElement(system, "entry", name="product").text = PRODUCT
    ET.SubElement(system, "entry", name="version").text = PLATFORM_VERSION
    compact = uid.replace("-", "").upper()
    ET.SubElement(system, "entry", name="serial").text = f"BCP-{compact[:8]}"
    ET.SubElement(system, "entry", name="sku").text = SKU
    ET.SubElement(system, "entry", name="family").text = FAMILY
    board = ET.SubElement(sysinfo, "baseBoard")
    ET.SubElement(board, "entry", name="manufacturer").text = MANUFACTURER
    ET.SubElement(board, "entry", name="product").text = BOARD_PRODUCT
    ET.SubElement(board, "entry", name="version").text = PLATFORM_VERSION
    chassis = ET.SubElement(sysinfo, "chassis")
    ET.SubElement(chassis, "entry", name="manufacturer").text = MANUFACTURER
    ET.SubElement(chassis, "entry", name="version").text = f"BloodCP {PLATFORM_VERSION}"
    oem = ET.SubElement(sysinfo, "oemStrings")
    ET.SubElement(oem, "entry").text = f"BloodCP={PLATFORM_VERSION}"
    ET.SubElement(oem, "entry").text = "ManagedBy=BloodCP"

    os_el = ET.SubElement(domain, "os")
    if firmware == "efi":
        if os.path.isfile(EDK2_CODE) and os.path.isfile(EDK2_VARS):
            ET.SubElement(
                os_el, "loader", readonly="yes", type="pflash", format="raw"
            ).text = EDK2_CODE
            ET.SubElement(
                os_el, "nvram", template=EDK2_VARS, templateFormat="raw", format="raw"
            )
        else:
            os_el.set("firmware", "efi")
    ET.SubElement(os_el, "type", arch="x86_64", machine="q35").text = "hvm"
    ET.SubElement(os_el, "smbios", mode="sysinfo")

    features = ET.SubElement(domain, "features")
    ET.SubElement(features, "acpi")
    ET.SubElement(features, "apic")
    if is_windows:
        hyperv = ET.SubElement(features, "hyperv", mode="custom")
        for tag in ("relaxed", "vapic", "vpindex", "runtime", "synic", "stimer", "frequencies", "tlbflush", "ipi"):
            ET.SubElement(hyperv, tag, state="on")
        ET.SubElement(hyperv, "spinlocks", state="on", retries="8191")

    cpu = ET.SubElement(domain, "cpu", mode="host-passthrough", check="none")
    ET.SubElement(cpu, "topology", sockets="1", cores=str(vcpus), threads="1")
    clock = ET.SubElement(domain, "clock", offset="localtime" if is_windows else "utc")
    ET.SubElement(clock, "timer", name="rtc", tickpolicy="catchup")
    ET.SubElement(clock, "timer", name="pit", tickpolicy="delay")
    ET.SubElement(clock, "timer", name="hpet", present="no")
    if is_windows:
        ET.SubElement(clock, "timer", name="hypervclock", present="yes")
    ET.SubElement(domain, "on_poweroff").text = "destroy"
    ET.SubElement(domain, "on_reboot").text = "restart"
    ET.SubElement(domain, "on_crash").text = "restart"
    pm = ET.SubElement(domain, "pm")
    ET.SubElement(pm, "suspend-to-mem", enabled="no")
    ET.SubElement(pm, "suspend-to-disk", enabled="yes")

    devices = ET.SubElement(domain, "devices")
    sata_needed = iso or any(d.get("bus") == "sata" for d in disks)
    if sata_needed:
        ET.SubElement(devices, "controller", type="sata", index="0")
    if any(d.get("bus") == "scsi" for d in disks):
        ET.SubElement(devices, "controller", type="scsi", index="0", model="virtio-scsi")
    ET.SubElement(devices, "controller", type="usb", index="0", model="qemu-xhci")

    boot_disk_order = "2" if iso else "1"
    for disk in disks:
        disk_el = ET.SubElement(devices, "disk", type="file", device="disk")
        ET.SubElement(disk_el, "driver", name="qemu", type="qcow2", discard="unmap")
        ET.SubElement(disk_el, "source", file=str(disk["path"]))
        ET.SubElement(disk_el, "target", dev=str(disk["target"]), bus=str(disk["bus"]))
        ET.SubElement(disk_el, "boot", order=boot_disk_order)
    if iso:
        cdrom = ET.SubElement(devices, "disk", type="file", device="cdrom")
        ET.SubElement(cdrom, "driver", name="qemu", type="raw")
        ET.SubElement(cdrom, "source", file=iso)
        cd_dev = "sdb" if any(d.get("bus") in ("sata", "scsi") for d in disks) else "sda"
        ET.SubElement(cdrom, "target", dev=cd_dev, bus="sata")
        ET.SubElement(cdrom, "readonly")
        ET.SubElement(cdrom, "boot", order="1")

    for nic in networks:
        iface = ET.SubElement(devices, "interface", type="network")
        ET.SubElement(iface, "source", network=str(nic["network"]))
        ET.SubElement(iface, "mac", address=str(nic["mac"]))
        ET.SubElement(iface, "model", type=str(nic.get("model") or "virtio"))

    vnc_listen = settings_vnc_bind_ip()
    ET.SubElement(devices, "graphics", type="vnc", port="-1", autoport="yes", listen=vnc_listen)
    serial = ET.SubElement(devices, "serial", type="pty")
    ET.SubElement(serial, "target", port="0", type="isa-serial")
    console = ET.SubElement(devices, "console", type="pty")
    ET.SubElement(console, "target", type="serial", port="0")
    video = ET.SubElement(devices, "video")
    ET.SubElement(video, "model", type="vga", vram="16384", heads="1", primary="yes")
    ET.SubElement(devices, "input", type="tablet", bus="usb")
    ET.SubElement(devices, "input", type="keyboard", bus="usb")
    ET.SubElement(devices, "memballoon", model="virtio")
    rng = ET.SubElement(devices, "rng", model="virtio")
    ET.SubElement(rng, "backend", model="random").text = "/dev/urandom"
    channel = ET.SubElement(devices, "channel", type="unix")
    ET.SubElement(channel, "target", type="virtio", name="org.qemu.guest_agent.0")

    ET.indent(domain, space="  ")
    return '<?xml version="1.0" encoding="UTF-8"?>\n' + ET.tostring(domain, encoding="unicode")


def _validate_vm_name(name: str) -> str:
    if not isinstance(name, str):
        raise VmError("virtual machine name is required")
    name = name.strip()
    if not NAME_RE.match(name):
        raise VmError("VM name must be 1-48 characters (letters, digits, dot, underscore or dash) and start with a letter or digit")
    return name


def _parse_int(value, label: str, lo: int, hi: int) -> int:
    try:
        num = int(str(value).strip())
    except Exception as exc:
        raise VmError(f"{label} must be an integer") from exc
    if num < lo or num > hi:
        raise VmError(f"{label} must be between {lo} and {hi}")
    return num


def _validate_description(text: str) -> str:
    text = str(text or "").strip()
    if len(text) > 512:
        raise VmError("description must be at most 512 characters")
    for ch in text:
        if ord(ch) < 32 and ch not in "\t\n":
            raise VmError("description contains control characters")
    return text.replace("\r", " ").replace("\n", " ")


def _first_location(role: str):
    locs = [item for item in locations_for(role) if os.path.isdir(item["path"])]
    if not locs:
        raise VmError(f"no storage location with role '{role}' is registered; add one in Storage")
    return locs[0]["path"]


def _check_free_space(path: str, need_bytes: int = 1024 ** 3, *, extra_warn: bool = False):
    try:
        free = shutil.disk_usage(path).free
    except OSError as exc:
        raise VmError(f"cannot check free space for {path}: {exc}") from exc
    if free < need_bytes:
        raise VmError(
            f"not enough free space at {path}: need {need_bytes // (1024 ** 2)} MiB, have {free // (1024 ** 2)} MiB"
        )


def _vms_root_for_dir(path: str):
    real = os.path.realpath(path)
    for loc in locations_for("vms"):
        try:
            if os.path.commonpath([real, loc["path"]]) == loc["path"]:
                return loc["path"]
        except ValueError:
            continue
    return None


def download_iso_from_url(url: str, filename_hint: str = "") -> str:
    isos_dir = _first_location("isos")
    parsed = urlparse((url or "").strip())
    base = filename_hint.strip() if filename_hint else os.path.basename(parsed.path)
    base = os.path.basename(base or "")
    if not base or not re.match(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$", base):
        raise VmError("ISO filename could not be derived from the URL; use a URL ending in .iso")
    if not base.lower().endswith(".iso"):
        base += ".iso"
    dest = os.path.join(isos_dir, base)
    if os.path.exists(dest):
        raise VmError(f"ISO file already exists: {dest}")
    tmp = os.path.join(isos_dir, f".download-{uuidlib.uuid4().hex[:10]}.tmp")
    try:
        size = download_url(url, tmp, 16 * 1024 ** 3)
        quser, qgroup, uid, gid = qemu_identity()
        os.chown(tmp, uid, gid)
        os.chmod(tmp, 0o644)
        os.replace(tmp, dest)
        if selinux_state() in ("Enforcing", "Permissive") and os.path.exists(RESTORECON):
            run_cmd([RESTORECON, dest], check=False, timeout=30)
        return dest
    except Exception:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def create_vm(conn, spec):
    name = _validate_vm_name(spec.get("name", ""))
    vcpus = _parse_int(spec.get("vcpus", 2), "vCPUs", 1, 16)
    memory_mib = _parse_int(spec.get("memory_mib", 2048), "Memory (MiB)", 256, 65536)
    disk_gib = _parse_int(spec.get("disk_gib", 20), "Disk size (GiB)", 1, 2000)
    os_type = str(spec.get("os_type") or "linux").strip().lower()
    if os_type not in ("linux", "windows", "other"):
        raise VmError("OS type must be linux, windows or other")
    firmware = str(spec.get("firmware") or "bios").strip().lower()
    if firmware not in ("bios", "efi"):
        raise VmError("firmware must be bios or efi")
    description = _validate_description(spec.get("description", ""))
    bus_spec = str(spec.get("disk_bus") or "").strip().lower()
    if bus_spec and bus_spec not in ("virtio", "sata", "scsi"):
        raise VmError("disk bus must be virtio, sata or scsi")
    nic_model = str(spec.get("nic_model") or "").strip().lower()
    if nic_model and nic_model not in ("virtio", "e1000e", "e1000", "rtl8139", "vmxnet3", "pcnet"):
        raise VmError("NIC model must be virtio, e1000e, e1000, rtl8139, vmxnet3 or pcnet")
    network_name = str(spec.get("network") or "default").strip()
    networks = list_networks(conn)
    if network_name and network_name != "none":
        if not any(item["name"] == network_name for item in networks):
            raise VmError(f"libvirt network was not found: {network_name}")
    default_nic = "virtio" if os_type == "linux" else "e1000e"
    network_list = [] if not network_name or network_name == "none" else [{
        "network": network_name,
        "model": nic_model or default_nic,
        "mac": unique_mac(conn),
    }]
    iso = resolve_iso(spec.get("iso", "")) if spec.get("iso") else ""
    iso_url = str(spec.get("iso_url") or "").strip()
    # Reject duplicates before creating any files.
    try:
        conn.lookupByName(name)
        raise VmError(f"a virtual machine named '{name}' already exists")
    except libvirt.libvirtError:
        pass
    vms_root = _first_location("vms")
    _check_free_space(vms_root, 1024 ** 3)
    chain_dir = os.path.join(vms_root, name)
    if os.path.exists(chain_dir):
        raise VmError(f"destination directory already exists: {chain_dir}")
    if not iso and iso_url:
        iso = download_iso_from_url(iso_url, str(spec.get("iso_name") or ""))
    uuid = str(uuidlib.uuid4())
    bus = bus_spec or ("virtio" if os_type == "linux" else "sata")
    target = "vda" if bus == "virtio" else "sda"
    base_path = os.path.join(chain_dir, "base.qcow2")
    layer_path = os.path.join(chain_dir, f"disk-{target}-0001.qcow2")
    created = []
    try:
        os.makedirs(chain_dir, mode=0o750)
        quser, qgroup, uid, gid = qemu_identity()
        os.chown(chain_dir, uid, gid)
        os.chmod(chain_dir, 0o750)
        run_cmd([QEMU_IMG, "create", "-f", "qcow2", base_path, f"{disk_gib}G"], timeout=60)
        created.append(base_path)
        fix_chain_file(base_path, 0o444)
        create_overlay(base_path, layer_path)
        created.append(layer_path)
        created_at = now_iso()
        chain = {
            "version": CHAIN_VERSION,
            "snapshot_model": 2,
            "disks": {
                target: {
                    "base": base_path, "bus": bus, "target": target, "active": "0001",
                    "layers": [{
                        "id": "0001", "path": layer_path, "parent": "base",
                        "label": "", "description": "", "created_at": created_at,
                    }],
                }
            },
        }
        save_chain(chain_dir, chain)
        xml = build_domain_xml({
            "name": name, "uuid": uuid, "vcpus": vcpus, "memory_mib": memory_mib,
            "os_type": os_type, "firmware": firmware, "description": description,
            "created_at": created_at, "chain_dir": chain_dir,
            "disks": [{"target": target, "bus": bus, "path": layer_path}],
            "networks": network_list, "iso": iso,
        })
        relabel_dir(chain_dir)
        try:
            dom = conn.defineXML(xml)
        except libvirt.libvirtError as exc:
            raise VmError(f"libvirt rejected the domain XML: {exc}") from exc
        try:
            if parse_bool(spec.get("autostart", False)):
                dom.setAutostart(1)
        except libvirt.libvirtError:
            pass
        return {"ok": True, "message": f"virtual machine {name} created", "name": name}
    except Exception:
        # Undefine if define succeeded but a later step failed.
        try:
            dom = conn.lookupByName(name)
            dom.undefine()
        except Exception:
            pass
        shutil.rmtree(chain_dir, ignore_errors=True)
        raise


def modify_vm(conn, name: str, spec):
    dom = lookup_domain(conn, name)
    require_stopped(dom, "changing hardware")
    old_xml = dom.XMLDesc(libvirt.VIR_DOMAIN_XML_INACTIVE)
    root = ET.fromstring(old_xml)
    old_autostart = False
    try:
        old_autostart = bool(dom.autostart())
    except libvirt.libvirtError:
        pass
    metadata = root.find("metadata")
    if metadata is None:
        metadata = ET.SubElement(root, "metadata")
    vm_meta = metadata.find(f"{{{METADATA_NS}}}vm")
    if vm_meta is None:
        vm_meta = ET.SubElement(metadata, f"{{{METADATA_NS}}}vm")
    if "vcpus" in spec and str(spec.get("vcpus", "")).strip() != "":
        vcpus = _parse_int(spec.get("vcpus"), "vCPUs", 1, 16)
        vcpu_el = root.find("vcpu")
        if vcpu_el is None:
            vcpu_el = ET.SubElement(root, "vcpu", placement="static")
        vcpu_el.text = str(vcpus)
        topology = root.find("cpu/topology")
        if topology is not None:
            topology.set("sockets", "1")
            topology.set("cores", str(vcpus))
            topology.set("threads", "1")
    if "memory_mib" in spec and str(spec.get("memory_mib", "")).strip() != "":
        mem = _parse_int(spec.get("memory_mib"), "Memory (MiB)", 256, 65536)
        for tag in ("memory", "currentMemory"):
            el = root.find(tag)
            if el is None:
                el = ET.SubElement(root, tag, unit="MiB")
            el.set("unit", "MiB")
            el.text = str(mem)
    if "description" in spec:
        vm_meta.set("description", _validate_description(spec.get("description", "")))
    if "nics" in spec:
        raw_nics = spec.get("nics")
        if not isinstance(raw_nics, list):
            raise VmError("nics must be a list")
        if len(raw_nics) > 8:
            raise VmError("a VM can have at most 8 network adapters")
        networks = list_networks(conn)
        known_nets = {item["name"] for item in networks}
        devices = root.find("devices")
        if devices is None:
            raise VmError("domain XML has no devices")
        existing_macs = set()
        for mac in re.findall(r"<mac address='([^']+)'", old_xml):
            existing_macs.add(mac.lower())
        new_interfaces = []
        used_macs = set()
        for item in raw_nics:
            if not isinstance(item, dict):
                raise VmError("invalid network adapter entry")
            net_name = str(item.get("network") or "").strip()
            if not net_name or net_name not in known_nets:
                raise VmError(f"libvirt network was not found: {net_name}")
            model = str(item.get("model") or "virtio").strip().lower()
            if model not in ("virtio", "e1000e", "e1000", "rtl8139", "vmxnet3", "pcnet"):
                raise VmError(f"unsupported NIC model: {model}")
            mac = str(item.get("mac") or "").strip().lower()
            if not mac:
                mac = unique_mac(conn).lower()
                while mac in used_macs:
                    mac = unique_mac(conn).lower()
            elif not re.match(r"^([0-9a-f]{2}:){5}[0-9a-f]{2}$", mac):
                raise VmError("invalid NIC MAC address")
            if mac in used_macs:
                raise VmError("duplicate NIC MAC address")
            used_macs.add(mac)
            iface = ET.Element("interface", type="network")
            ET.SubElement(iface, "source", network=net_name)
            ET.SubElement(iface, "mac", address=mac)
            ET.SubElement(iface, "model", type=model)
            new_interfaces.append(iface)
        old_ifaces = devices.findall("interface")
        insert_at = list(devices).index(old_ifaces[0]) if old_ifaces else None
        for iface in old_ifaces:
            devices.remove(iface)
        if insert_at is None:
            graphics = devices.find("graphics")
            insert_at = list(devices).index(graphics) if graphics is not None else len(list(devices))
        for offset, iface in enumerate(new_interfaces):
            devices.insert(insert_at + offset, iface)
    new_xml = ET.tostring(root, encoding="unicode")
    try:
        new_dom = conn.defineXML(new_xml)
    except libvirt.libvirtError as exc:
        raise VmError(f"libvirt rejected the hardware changes: {exc}") from exc
    try:
        if "autostart" in spec:
            new_dom.setAutostart(1 if parse_bool(spec.get("autostart")) else 0)
        if "disk_gib" in spec and str(spec.get("disk_gib", "")).strip() != "":
            wanted_gib = _parse_int(spec.get("disk_gib"), "Disk size (GiB)", 1, 2000)
            wanted_bytes = wanted_gib * 1024 ** 3
            first_disk = new_dom.XMLDesc(libvirt.VIR_DOMAIN_XML_INACTIVE)
            disk_root = ET.fromstring(first_disk)
            disk_src = None
            for disk_el in disk_root.findall("./devices/disk"):
                if disk_el.get("device") == "disk":
                    src_el = disk_el.find("source")
                    if src_el is not None:
                        disk_src = src_el.get("file") or None
                    break
            if not disk_src or not os.path.isfile(disk_src):
                raise VmError("active disk was not found")
            info = qemu_info(disk_src) or {}
            current_bytes = int(info.get("virtual-size") or 0)
            if wanted_bytes < current_bytes:
                raise VmError("disks cannot be shrunk; choose a size at least as large as the current virtual disk")
            if wanted_bytes > current_bytes:
                chain_dir, chain = require_chain(new_dom)
                if len(chain["disks"]) != 1:
                    raise VmError("disk resizing supports single-disk VMs only")
                target_name = next(iter(chain["disks"]))
                disk = chain["disks"][target_name]
                layers = disk.get("layers") or []
                if len(layers) != 1 or str(layers[0].get("label", "")).strip():
                    raise VmError("disk size cannot be changed while snapshots exist; delete snapshots first")
                active_path = active_disk_path(disk)
                run_cmd([QEMU_IMG, "resize", active_path, f"{wanted_gib}G"], timeout=300)
                fix_chain_file(active_path)
                relabel_dir(chain_dir)
    except Exception:
        try:
            conn.defineXML(old_xml)
            if new_dom is not None:
                new_dom.setAutostart(1 if old_autostart else 0)
        except Exception:
            pass
        raise
    return {"ok": True, "message": f"hardware updated for {name}"}


def _validate_import_source(conn, spec):
    source_type = str(spec.get("source_type") or "path").strip().lower()
    source = str(spec.get("source") or "").strip()
    if source_type not in ("url", "path"):
        raise VmError("source type must be url or path")
    if not source:
        raise VmError("import source is required")
    if source_type == "url":
        return "url", source
    if not source.startswith("/"):
        raise VmError("import path must be absolute")
    norm = os.path.normpath(source)
    if os.path.islink(norm) or os.path.realpath(norm) != norm:
        raise VmError("refusing a symbolic link in the import path")
    if not os.path.isfile(norm):
        raise VmError(f"import disk image was not found: {norm}")
    inside = False
    for loc in locations_for("isos") + locations_for("vms"):
        root = loc["path"]
        try:
            if os.path.commonpath([norm, root]) == root:
                inside = True
                break
        except ValueError:
            continue
    if not inside:
        raise VmError("import disk image must be inside a registered isos or vms storage location")
    return "path", norm


def import_vm(conn, spec):
    name = _validate_vm_name(spec.get("name", ""))
    vcpus = _parse_int(spec.get("vcpus", 2), "vCPUs", 1, 16)
    memory_mib = _parse_int(spec.get("memory_mib", 2048), "Memory (MiB)", 256, 65536)
    os_type = str(spec.get("os_type") or "linux").strip().lower()
    if os_type not in ("linux", "windows", "other"):
        raise VmError("OS type must be linux, windows or other")
    firmware = str(spec.get("firmware") or "bios").strip().lower()
    if firmware not in ("bios", "efi"):
        raise VmError("firmware must be bios or efi")
    description = _validate_description(spec.get("description", ""))
    bus_spec = str(spec.get("disk_bus") or "").strip().lower()
    if bus_spec and bus_spec not in ("virtio", "sata", "scsi"):
        raise VmError("disk bus must be virtio, sata or scsi")
    nic_model = str(spec.get("nic_model") or "").strip().lower()
    if nic_model and nic_model not in ("virtio", "e1000e", "e1000", "rtl8139", "vmxnet3", "pcnet"):
        raise VmError("NIC model must be virtio, e1000e, e1000, rtl8139, vmxnet3 or pcnet")
    network_name = str(spec.get("network") or "default").strip()
    networks = list_networks(conn)
    if network_name and network_name != "none" and not any(item["name"] == network_name for item in networks):
        raise VmError(f"libvirt network was not found: {network_name}")
    source_type, source = _validate_import_source(conn, spec)
    try:
        conn.lookupByName(name)
        raise VmError(f"a virtual machine named '{name}' already exists")
    except libvirt.libvirtError:
        pass
    vms_root = _first_location("vms")
    _check_free_space(vms_root, 2 * 1024 ** 3)
    chain_dir = os.path.join(vms_root, name)
    if os.path.exists(chain_dir):
        raise VmError(f"destination directory already exists: {chain_dir}")
    bus = bus_spec or ("virtio" if os_type == "linux" else "sata")
    target = "vda" if bus == "virtio" else "sda"
    default_nic = "virtio" if os_type == "linux" else "e1000e"
    network_list = [] if not network_name or network_name == "none" else [{
        "network": network_name, "model": nic_model or default_nic, "mac": unique_mac(conn),
    }]
    created_at = now_iso()
    temp_download = ""
    try:
        os.makedirs(chain_dir, mode=0o750)
        quser, qgroup, uid, gid = qemu_identity()
        os.chown(chain_dir, uid, gid)
        os.chmod(chain_dir, 0o750)
        if source_type == "url":
            temp_download = os.path.join(chain_dir, ".import-download.img")
            download_url(source, temp_download, 100 * 1024 ** 3)
            src_path = temp_download
        else:
            src_path = source
        info_proc = run_cmd([QEMU_IMG, "info", "--output=json", "-U", src_path], check=False, timeout=60)
        if info_proc.returncode != 0:
            raise VmError("import source is not a readable disk image: " + (first_line(info_proc.stderr) or "qemu-img failed"))
        try:
            info = json.loads(info_proc.stdout)
        except json.JSONDecodeError:
            info = {}
        if int(info.get("virtual-size") or 0) <= 0:
            raise VmError("import source has no disk geometry")
        base_path = os.path.join(chain_dir, "base.qcow2")
        run_cmd([QEMU_IMG, "convert", "-O", "qcow2", src_path, base_path], timeout=1800)
        if temp_download:
            try:
                os.unlink(temp_download)
            except OSError:
                pass
            temp_download = ""
        fix_chain_file(base_path, 0o444)
        layer_path = os.path.join(chain_dir, f"disk-{target}-0001.qcow2")
        create_overlay(base_path, layer_path)
        chain = {
            "version": CHAIN_VERSION, "snapshot_model": 2,
            "disks": {target: {
                "base": base_path, "bus": bus, "target": target, "active": "0001",
                "layers": [{"id": "0001", "path": layer_path, "parent": "base",
                            "label": "", "description": "", "created_at": created_at}],
            }},
        }
        save_chain(chain_dir, chain)
        xml = build_domain_xml({
            "name": name, "uuid": str(uuidlib.uuid4()), "vcpus": vcpus, "memory_mib": memory_mib,
            "os_type": os_type, "firmware": firmware, "description": description,
            "created_at": created_at, "chain_dir": chain_dir,
            "disks": [{"target": target, "bus": bus, "path": layer_path}],
            "networks": network_list, "iso": "",
        })
        relabel_dir(chain_dir)
        try:
            dom = conn.defineXML(xml)
        except libvirt.libvirtError as exc:
            raise VmError(f"libvirt rejected the imported domain XML: {exc}") from exc
        try:
            if parse_bool(spec.get("autostart", False)):
                dom.setAutostart(1)
        except libvirt.libvirtError:
            pass
        return {"ok": True, "message": f"virtual machine {name} imported", "name": name}
    except Exception:
        try:
            dom = conn.lookupByName(name)
            dom.undefine()
        except Exception:
            pass
        if temp_download:
            try:
                os.unlink(temp_download)
            except OSError:
                pass
        shutil.rmtree(chain_dir, ignore_errors=True)
        raise


def clone_vm(conn, source_name: str, spec):
    source = lookup_domain(conn, source_name)
    source_info = inspect_domain(conn, source)
    if source_info["active"]:
        raise VmError(f"shut down '{source_name}' before cloning it")
    src_dir, src_chain = require_chain(source)
    new_name = _validate_vm_name(spec.get("clone_name", ""))
    mode = str(spec.get("clone_mode") or "full").strip().lower()
    if mode not in ("full", "linked"):
        raise VmError("clone mode must be full or linked")
    snap_id = str(spec.get("clone_snapshot") or "").strip()
    if snap_id:
        if not re.match(r"^[0-9]{4,8}$", snap_id):
            raise VmError("invalid snapshot id")
        for disk in src_chain["disks"].values():
            layer = find_layer(disk, snap_id)
            if layer is None or not str(layer.get("label", "")).strip():
                raise VmError(f"snapshot '{snap_id}' was not found")
    try:
        conn.lookupByName(new_name)
        raise VmError(f"a virtual machine named '{new_name}' already exists")
    except libvirt.libvirtError:
        pass
    vms_root = _first_location("vms")
    dest_dir = os.path.join(vms_root, new_name)
    if os.path.exists(dest_dir):
        raise VmError(f"destination directory already exists: {dest_dir}")
    # Snapshot paths used as clone bases.
    base_sources = {}
    actual_total = 0
    for target, disk in src_chain["disks"].items():
        if snap_id:
            layer = find_layer(disk, snap_id)
            if layer is None:
                raise VmError(f"snapshot '{snap_id}' is missing disk {target}")
            path = str(layer["path"])
        else:
            path = active_disk_path(disk)
        if not os.path.isfile(path):
            raise VmError(f"source disk was not found: {path}")
        base_sources[target] = path
        actual_total += file_size(path)
    if mode == "full":
        _check_free_space(vms_root, max(1024 ** 3, int(actual_total * 1.15) + 64 * 1024 ** 2))
    else:
        _check_free_space(vms_root, 1024 ** 3)

    # Linked clone from the current state: freeze the source active layer by
    # switching the source to a new overlay. The old layer becomes read-only
    # base for the clone while the source keeps running on its new layer.
    if mode == "linked" and not snap_id:
        old_src_xml = source.XMLDesc(libvirt.VIR_DOMAIN_XML_INACTIVE)
        new_id = next_layer_id(src_chain)
        created_src = []
        try:
            for target, disk in src_chain["disks"].items():
                active_layer = find_layer(disk, disk["active"])
                if active_layer is None:
                    raise VmError(f"source disk {target} has no active layer")
                if str(active_layer.get("label", "")).strip():
                    raise VmError(f"source active layer {active_layer['id']} is labelled as a snapshot")
                new_path = os.path.join(src_dir, f"disk-{target}-{new_id}.qcow2")
                create_overlay(str(active_layer["path"]), new_path)
                created_src.append(new_path)
                disk["layers"].append({
                    "id": new_id, "path": new_path, "parent": str(active_layer["id"]),
                    "label": "", "description": "", "created_at": now_iso(),
                })
                disk["active"] = new_id
            save_chain(src_dir, src_chain)
            apply_chain_to_domain(conn, source, src_chain)
            relabel_dir(src_dir)
        except Exception:
            for path in created_src:
                try:
                    os.unlink(path)
                except OSError:
                    pass
            try:
                source = conn.lookupByName(source_name)
                conn.defineXML(old_src_xml)
                # Reload original chain from backup.
                bak = chain_file(src_dir) + ".bak"
                if os.path.isfile(bak):
                    shutil.copy2(bak, chain_file(src_dir))
            except Exception:
                pass
            raise
        # The frozen layer is the parent of the new active layer.
        src_chain = load_chain(src_dir)
        for target, disk in src_chain["disks"].items():
            active = find_layer(disk, disk["active"])
            parent = find_layer(disk, str(active.get("parent"))) if active is not None else None
            if parent is None:
                raise VmError("source freeze did not produce a parent layer")
            base_sources[target] = str(parent["path"])

    created_paths = []
    created_dom = None
    try:
        os.makedirs(dest_dir, mode=0o750)
        quser, qgroup, uid, gid = qemu_identity()
        os.chown(dest_dir, uid, gid)
        os.chmod(dest_dir, 0o750)
        created_at = now_iso()
        new_chain = {"version": CHAIN_VERSION, "snapshot_model": 2, "disks": {}}
        disk_entries = []
        for target in sorted(src_chain["disks"]):
            src_disk = src_chain["disks"][target]
            bus = str(src_disk.get("bus") or ("virtio" if source_info["os_type"] == "linux" else "sata"))
            base_dest = os.path.join(dest_dir, "base.qcow2" if len(src_chain["disks"]) == 1 else f"base-{target}.qcow2")
            if mode == "full":
                run_cmd([QEMU_IMG, "convert", "-O", "qcow2", base_sources[target], base_dest], timeout=1800)
                created_paths.append(base_dest)
                fix_chain_file(base_dest, 0o444)
                chain_base = base_dest
            else:
                chain_base = base_sources[target]
                if not os.path.isfile(chain_base):
                    raise VmError(f"linked clone base was not found: {chain_base}")
            layer_path = os.path.join(dest_dir, f"disk-{target}-0001.qcow2")
            create_overlay(chain_base, layer_path)
            created_paths.append(layer_path)
            new_chain["disks"][target] = {
                "base": chain_base, "bus": bus, "target": target, "active": "0001",
                "layers": [{
                    "id": "0001", "path": layer_path, "parent": "base",
                    "label": "", "description": "", "created_at": created_at,
                }],
            }
            disk_entries.append({"target": target, "bus": bus, "path": layer_path})
        save_chain(dest_dir, new_chain)
        # Network config: copy source NIC networks/models, fresh MACs.
        src_nics = source_info.get("nics") or []
        clone_nics = []
        for nic in src_nics:
            if nic.get("network"):
                clone_nics.append({
                    "network": nic["network"], "model": nic.get("model") or ("virtio" if source_info["os_type"] == "linux" else "e1000e"),
                    "mac": unique_mac(conn),
                })
        if not clone_nics and source_info.get("nics") == []:
            clone_nics = []
        vcpus = _parse_int(spec.get("vcpus") or source_info["vcpus"], "vCPUs", 1, 16)
        memory_mib = _parse_int(spec.get("memory_mib") or source_info["memory_mib"], "Memory (MiB)", 256, 65536)
        description = _validate_description(spec.get("description") or f"Clone of {source_name}")
        xml = build_domain_xml({
            "name": new_name, "uuid": str(uuidlib.uuid4()), "vcpus": vcpus,
            "memory_mib": memory_mib, "os_type": source_info["os_type"],
            "firmware": source_info["firmware"], "description": description,
            "created_at": created_at, "chain_dir": dest_dir, "disks": disk_entries,
            "networks": clone_nics, "iso": "",
        })
        relabel_dir(dest_dir)
        try:
            created_dom = conn.defineXML(xml)
        except libvirt.libvirtError as exc:
            raise VmError(f"libvirt rejected clone XML: {exc}") from exc
        return {"ok": True, "message": f"clone {new_name} created from {source_name}", "name": new_name}
    except Exception:
        if created_dom is not None:
            try:
                created_dom.undefine()
            except Exception:
                pass
        shutil.rmtree(dest_dir, ignore_errors=True)
        raise


def create_snapshot(conn, name: str, label: str, description: str):
    dom = lookup_domain(conn, name)
    require_stopped(dom, "taking a snapshot")
    chain_dir, chain = require_chain(dom)
    label = str(label or "").strip()
    if not label:
        raise VmError("snapshot name is required")
    if len(label) > 80 or any(ord(c) < 32 or ord(c) == 127 for c in label):
        raise VmError("snapshot name must be 1-80 printable characters")
    description = str(description or "").strip()
    if len(description) > 512:
        raise VmError("snapshot description must be at most 512 characters")
    for disk in chain["disks"].values():
        for layer in disk.get("layers") or []:
            if str(layer.get("label", "")).strip() == label:
                raise VmError(f"a snapshot named '{label}' already exists")
    active_id = None
    for target, disk in chain["disks"].items():
        active_id = str(disk["active"])
        active_layer = find_layer(disk, active_id)
        if active_layer is None:
            raise VmError(f"disk {target} has no active layer")
        if str(active_layer.get("label", "")).strip():
            raise VmError(f"active layer {active_id} is already labelled; chain is inconsistent")
        if any(str(l.get("parent")) == active_id for l in disk["layers"]):
            raise VmError(f"active layer {active_id} has child layers; chain is inconsistent")
        if not os.path.isfile(str(active_layer["path"])):
            raise VmError(f"active disk not found: {active_layer['path']}")
    old_json = open(chain_file(chain_dir), "r", encoding="utf-8").read()
    old_xml = dom.XMLDesc(libvirt.VIR_DOMAIN_XML_INACTIVE)
    new_id = next_layer_id(chain)
    created_at = now_iso()
    created = []
    try:
        for target, disk in chain["disks"].items():
            old_active = find_layer(disk, disk["active"])
            old_active["label"] = label
            old_active["description"] = description
            old_active["created_at"] = created_at
            new_path = os.path.join(chain_dir, f"disk-{target}-{new_id}.qcow2")
            create_overlay(str(old_active["path"]), new_path)
            created.append(new_path)
            disk["layers"].append({
                "id": new_id, "path": new_path, "parent": str(old_active["id"]),
                "label": "", "description": "", "created_at": now_iso(),
            })
            disk["active"] = new_id
        save_chain(chain_dir, chain)
        apply_chain_to_domain(conn, dom, chain)
        relabel_dir(chain_dir)
    except Exception:
        for path in created:
            try:
                os.unlink(path)
            except OSError:
                pass
        try:
            with open(chain_file(chain_dir), "w", encoding="utf-8") as handle:
                handle.write(old_json)
            dom2 = conn.lookupByName(name)
            conn.defineXML(old_xml)
        except Exception:
            pass
        raise
    return {"ok": True, "message": f"snapshot {label} created", "snapshot_id": active_id, "chain": layer_chain_info(chain_dir, chain)}


def revert_snapshot(conn, name: str, layer_id: str):
    dom = lookup_domain(conn, name)
    require_stopped(dom, "reverting a snapshot")
    chain_dir, chain = require_chain(dom)
    layer_id = str(layer_id or "").strip()
    if not re.match(r"^[0-9]{4,8}$", layer_id):
        raise VmError("invalid snapshot id")
    for target, disk in chain["disks"].items():
        layer = find_layer(disk, layer_id)
        if layer is None or not str(layer.get("label", "")).strip():
            raise VmError(f"snapshot '{layer_id}' was not found")
        active = find_layer(disk, disk["active"])
        if active is None:
            raise VmError(f"disk {target} has no active layer")
        if str(active["id"]) == layer_id:
            raise VmError("cannot revert to the current layer")
        if str(active.get("label", "")).strip():
            raise VmError(f"current layer {active['id']} is labelled; delete or rename it first")
        if any(str(l.get("parent")) == str(active["id"]) for l in disk["layers"]):
            raise VmError(f"current layer {active['id']} has children; chain is inconsistent")
        if not os.path.isfile(str(layer["path"])):
            raise VmError(f"snapshot disk not found: {layer['path']}")
    old_json = open(chain_file(chain_dir), "r", encoding="utf-8").read()
    old_xml = dom.XMLDesc(libvirt.VIR_DOMAIN_XML_INACTIVE)
    new_id = next_layer_id(chain)
    created = []
    discarded = []
    try:
        for target, disk in chain["disks"].items():
            target_layer = find_layer(disk, layer_id)
            active = find_layer(disk, disk["active"])
            discarded.append(str(active["path"]))
            new_path = os.path.join(chain_dir, f"disk-{target}-{new_id}.qcow2")
            create_overlay(str(target_layer["path"]), new_path)
            created.append(new_path)
            disk["layers"] = [l for l in disk["layers"] if str(l["id"]) != str(active["id"])]
            disk["layers"].append({
                "id": new_id, "path": new_path, "parent": layer_id,
                "label": "", "description": "", "created_at": now_iso(),
            })
            disk["active"] = new_id
        save_chain(chain_dir, chain)
        apply_chain_to_domain(conn, dom, chain)
        relabel_dir(chain_dir)
    except Exception:
        for path in created:
            try:
                os.unlink(path)
            except OSError:
                pass
        try:
            with open(chain_file(chain_dir), "w", encoding="utf-8") as handle:
                handle.write(old_json)
            conn.defineXML(old_xml)
        except Exception:
            pass
        raise
    for path in discarded:
        try:
            if path not in created:
                os.unlink(path)
        except OSError:
            pass
    return {"ok": True, "message": f"reverted to snapshot {layer_id}", "chain": layer_chain_info(chain_dir, chain)}


def delete_snapshot(conn, name: str, layer_id: str):
    dom = lookup_domain(conn, name)
    require_stopped(dom, "deleting a snapshot")
    chain_dir, chain = require_chain(dom)
    layer_id = str(layer_id or "").strip()
    if not re.match(r"^[0-9]{4,8}$", layer_id):
        raise VmError("invalid snapshot id")
    plans = {}
    for target, disk in chain["disks"].items():
        layer = find_layer(disk, layer_id)
        if layer is None or not str(layer.get("label", "")).strip():
            raise VmError(f"snapshot '{layer_id}' was not found")
        if str(disk["active"]) == layer_id:
            raise VmError("cannot delete the current layer")
        children = [l for l in disk["layers"] if str(l.get("parent")) == layer_id]
        if len(children) > 1:
            raise VmError(f"snapshot '{layer_id}' has {len(children)} child branches; delete the unwanted branches first")
        child = children[0] if children else None
        if child is not None:
            if not os.path.isfile(str(child["path"])):
                raise VmError(f"child layer file was not found: {child['path']}")
            if not os.path.isfile(str(layer["path"])):
                raise VmError(f"snapshot layer file was not found: {layer['path']}")
        plans[target] = {"layer": layer, "child": child}
    old_json = open(chain_file(chain_dir), "r", encoding="utf-8").read()
    try:
        for target, disk in chain["disks"].items():
            layer = plans[target]["layer"]
            child = plans[target]["child"]
            layer_path = str(layer["path"])
            if child is None:
                try:
                    os.unlink(layer_path)
                except FileNotFoundError:
                    pass
                disk["layers"] = [l for l in disk["layers"] if str(l["id"]) != layer_id]
            else:
                child_path = str(child["path"])
                # Merge the child overlay into this snapshot layer, then keep
                # the child identity with its path while dropping the snapshot.
                run_cmd([QEMU_IMG, "commit", "-f", "qcow2", child_path], timeout=1800)
                try:
                    os.unlink(child_path)
                except FileNotFoundError:
                    pass
                os.replace(layer_path, child_path)
                disk["layers"] = [l for l in disk["layers"] if str(l["id"]) != layer_id]
                child["parent"] = str(layer["parent"])
                if str(disk["active"]) == layer_id:
                    disk["active"] = str(child["id"])
        save_chain(chain_dir, chain)
        relabel_dir(chain_dir)
    except Exception:
        try:
            with open(chain_file(chain_dir), "w", encoding="utf-8") as handle:
                handle.write(old_json)
        except Exception:
            pass
        raise
    return {"ok": True, "message": "snapshot deleted", "chain": layer_chain_info(chain_dir, chain)}


def attach_iso(conn, name: str, iso: str):
    dom = lookup_domain(conn, name)
    require_stopped(dom, "changing CD/DVD media")
    iso = resolve_iso(iso)
    xml = dom.XMLDesc(libvirt.VIR_DOMAIN_XML_INACTIVE)
    root = ET.fromstring(xml)
    devices = root.find("devices")
    if devices is None:
        raise VmError("domain XML has no devices")
    data_disk = None
    for disk in devices.findall("disk"):
        if disk.get("device") == "disk":
            data_disk = disk
            break
    if data_disk is None:
        raise VmError("domain has no data disk")
    data_target = data_disk.find("target")
    data_dev = data_target.get("dev") if data_target is not None else "vda"
    data_bus = data_target.get("bus") if data_target is not None else "virtio"
    for disk in list(devices.findall("disk")):
        if disk.get("device") == "cdrom":
            devices.remove(disk)
    if devices.find("controller[@type='sata']") is None:
        ET.SubElement(devices, "controller", type="sata", index="0")
    cdrom = ET.Element("disk", type="file", device="cdrom")
    ET.SubElement(cdrom, "driver", name="qemu", type="raw")
    ET.SubElement(cdrom, "source", file=iso)
    cd_dev = "sdb" if data_bus == "sata" else "sda"
    ET.SubElement(cdrom, "target", dev=cd_dev, bus="sata")
    ET.SubElement(cdrom, "readonly")
    ET.SubElement(cdrom, "boot", order="1")
    # Insert cdrom before graphics/other devices; order is not strict for libvirt.
    devices.insert(list(devices).index(data_disk) + 1, cdrom)
    boot = data_disk.find("boot")
    if boot is None:
        boot = ET.SubElement(data_disk, "boot")
    boot.set("order", "2")
    def_boot = devices.find("boot")
    try:
        conn.defineXML(ET.tostring(root, encoding="unicode"))
    except libvirt.libvirtError as exc:
        raise VmError(f"libvirt rejected media change: {exc}") from exc
    return {"ok": True, "message": f"ISO attached to {name}"}


def eject_iso(conn, name: str):
    dom = lookup_domain(conn, name)
    require_stopped(dom, "changing CD/DVD media")
    xml = dom.XMLDesc(libvirt.VIR_DOMAIN_XML_INACTIVE)
    root = ET.fromstring(xml)
    devices = root.find("devices")
    if devices is None:
        raise VmError("domain XML has no devices")
    changed = False
    for disk in list(devices.findall("disk")):
        if disk.get("device") == "cdrom":
            devices.remove(disk)
            changed = True
    data_disk = next((d for d in devices.findall("disk") if d.get("device") == "disk"), None)
    if data_disk is not None:
        boot = data_disk.find("boot")
        if boot is None:
            boot = ET.SubElement(data_disk, "boot")
        boot.set("order", "1")
    try:
        conn.defineXML(ET.tostring(root, encoding="unicode"))
    except libvirt.libvirtError as exc:
        raise VmError(f"libvirt rejected media change: {exc}") from exc
    return {"ok": True, "message": f"CD/DVD ejected from {name}" if changed else f"no CD/DVD was attached to {name}"}


def virsh_state(dom) -> str:
    return STATE_NAMES.get(dom.state(0)[0], "unknown")


# -------------------------------------------------------------- USB passthrough --

def _usb_attached_set(xml_text: str):
    attached = set()
    try:
        root = ET.fromstring(xml_text)
    except ET.ParseError:
        return attached
    for hostdev in root.findall("./devices/hostdev[@type='usb']"):
        source = hostdev.find("source")
        if source is None:
            continue
        vendor = source.find("vendor")
        product = source.find("product")
        if vendor is not None and product is not None:
            attached.add((str(vendor.get("id", "")).lower(), str(product.get("id", "")).lower()))
    return attached


def _usb_host_devices(conn):
    try:
        return list(conn.listAllDevices(0))
    except libvirt.libvirtError as exc:
        text = str(exc)
        if "virtnodedevd" in text or "Failed to connect socket" in text:
            raise VmError("libvirt USB device service is unavailable; start virtnodedevd.socket on the host") from exc
        raise VmError(f"cannot list USB devices: {exc}") from exc


def _usb_present_ids(conn):
    present = set()
    for device in _usb_host_devices(conn):
        try:
            root = ET.fromstring(device.XMLDesc(0))
        except (ET.ParseError, libvirt.libvirtError):
            continue
        capability = root.find("capability[@type='usb_device']")
        if capability is None:
            continue
        vendor = capability.find("vendor")
        product = capability.find("product")
        if vendor is not None and product is not None:
            present.add((str(vendor.get("id", "")).lower(), str(product.get("id", "")).lower()))
    return present


def usb_devices(conn, name=None):
    attached = set()
    if name is not None:
        dom = lookup_domain(conn, name)
        attached = _usb_attached_set(config_xml(dom))
    result = []
    seen = set()
    for device in _usb_host_devices(conn):
        try:
            root = ET.fromstring(device.XMLDesc(0))
        except (ET.ParseError, libvirt.libvirtError):
            continue
        capability = root.find("capability[@type='usb_device']")
        if capability is None:
            continue
        vendor_el = capability.find("vendor")
        product_el = capability.find("product")
        if vendor_el is None or product_el is None:
            continue
        vendor = str(vendor_el.get("id", "")).lower()
        product = str(product_el.get("id", "")).lower()
        if not vendor or not product or vendor == "0x1d6b":
            continue
        seen.add((vendor, product))
        description = (product_el.text or "").strip()
        is_hub = "hub" in description.lower()
        is_hid = False
        path_text = root.findtext("path", "")
        if path_text:
            sys_path = Path(path_text)
            try:
                for interface in sys_path.glob("*/bInterfaceClass"):
                    if interface.read_text().strip().lower() in ("03", "3"):
                        is_hid = True
                        break
                device_class = sys_path / "bDeviceClass"
                if device_class.is_file():
                    is_hub = device_class.read_text().strip().lower() in ("09", "9") or is_hub
            except OSError:
                pass
        if not is_hid:
            lowered = description.lower()
            is_hid = any(word in lowered for word in ("mouse", "keyboard", "gaming kb", " hid"))
        if is_hid or is_hub:
            continue
        result.append({
            "name": device.name(),
            "vendor": vendor,
            "product": product,
            "description": description or "USB device",
            "vendor_name": (vendor_el.text or "").strip(),
            "bus": capability.findtext("bus", ""),
            "device": capability.findtext("device", ""),
            "attached": (vendor, product) in attached,
            "present": True,
            "missing": False,
            "hub": is_hub,
        })
    for vendor, product in sorted(attached - seen):
        result.append({
            "name": "",
            "vendor": vendor,
            "product": product,
            "description": "Missing USB device",
            "vendor_name": "Not connected",
            "bus": "",
            "device": "",
            "attached": True,
            "present": False,
            "missing": True,
            "hub": False,
        })
    def sort_key(item):
        try:
            bus = int(item["bus"] or 0)
        except ValueError:
            bus = 0
        try:
            dev = int(item["device"] or 0)
        except ValueError:
            dev = 0
        return (0 if item.get("present", True) else 1, bus, dev, str(item["description"]))
    result.sort(key=sort_key)
    return result


def _remove_usb_hostdevs(conn, name: str, wanted):
    """Remove selected USB hostdevs from the persistent domain XML."""
    if not wanted:
        return []
    root = ET.fromstring(config_xml(lookup_domain(conn, name)))
    devices = root.find("devices")
    if devices is None:
        return []
    removed = []
    for hostdev in list(devices.findall("hostdev[@type='usb']")):
        source = hostdev.find("source")
        if source is None:
            continue
        vendor_el = source.find("vendor")
        product_el = source.find("product")
        if vendor_el is None or product_el is None:
            continue
        key = (str(vendor_el.get("id", "")).lower(), str(product_el.get("id", "")).lower())
        if key in wanted:
            devices.remove(hostdev)
            removed.append({"vendor": key[0], "product": key[1]})
    if removed:
        try:
            conn.defineXML(ET.tostring(root, encoding="unicode"))
        except libvirt.libvirtError as exc:
            raise VmError(f"could not remove missing USB device from {name}: {exc}") from exc
    return removed


def drop_missing_usb_devices(conn, name: str):
    """Drop configured USB hostdevs whose physical device is no longer present."""
    dom = lookup_domain(conn, name)
    configured = _usb_attached_set(config_xml(dom))
    if not configured:
        return []
    try:
        present = _usb_present_ids(conn)
    except VmError:
        return []
    missing = configured - present
    if not missing:
        return []
    return _remove_usb_hostdevs(conn, name, missing)


def start_domain_with_usb_retry(conn, name: str, flags=None):
    """Start a domain, dropping missing USB hostdevs like v-EMU does.

    Missing devices are removed from the persistent XML before starting. If
    libvirt still reports a USB device it cannot find (for example when
    virtnodedevd could not enumerate it beforehand), remove those hostdevs
    and retry once so the VM can still boot.
    """
    removed = drop_missing_usb_devices(conn, name)
    dom = lookup_domain(conn, name)
    def create():
        if flags is None:
            dom.create()
        else:
            dom.createWithFlags(flags)
    try:
        create()
    except libvirt.libvirtError as exc:
        text = str(exc)
        matches = re.findall(r"Did not find USB device ([0-9a-fA-F]{4}):([0-9a-fA-F]{4})", text)
        if matches:
            wanted = {(f"0x{vendor.lower()}", f"0x{product.lower()}") for vendor, product in matches}
            removed2 = _remove_usb_hostdevs(conn, name, wanted)
            if removed2:
                dom = lookup_domain(conn, name)
                try:
                    create()
                except libvirt.libvirtError as retry_exc:
                    retry_text = str(retry_exc)
                    if "Did not find USB device" in retry_text:
                        raise VmError("a configured USB device is missing; remove it in USB passthrough and try again") from retry_exc
                    raise VmError(f"libvirt rejected start for {name}: {retry_text}") from retry_exc
                removed = removed + removed2
                return dom, removed
            raise VmError("a configured USB device is missing; remove it in USB passthrough and try again") from exc
        if "virtnodedevd" in text or "Failed to connect socket" in text:
            raise VmError("libvirt USB device service is unavailable; start virtnodedevd.socket on the host") from exc
        raise VmError(f"libvirt rejected start for {name}: {text}") from exc
    return dom, removed


def attach_usb(conn, name: str, vendor: str, product: str):
    vendor = (vendor or "").strip().lower()
    product = (product or "").strip().lower()
    if not USB_ID_RE.match(vendor) or not USB_ID_RE.match(product):
        raise VmError("USB vendor and product IDs must look like 0x1234")
    dom = lookup_domain(conn, name)
    config = config_xml(dom)
    if (vendor, product) in _usb_attached_set(config):
        raise VmError(f"USB device {vendor}:{product} is already attached to '{name}'")
    if (vendor, product) not in _usb_present_ids(conn):
        raise VmError(f"USB device {vendor}:{product} is not connected to this host")
    root = ET.fromstring(config)
    has_controller = root.find("./devices/controller[@type='usb']") is not None
    added_controller = False
    if not has_controller:
        devices = root.find("devices")
        if devices is None:
            raise VmError("domain XML has no devices")
        ET.SubElement(devices, "controller", type="usb", index="0", model="qemu-xhci")
        try:
            conn.defineXML(ET.tostring(root, encoding="unicode"))
        except libvirt.libvirtError as exc:
            raise VmError(f"could not add a USB controller to {name}: {exc}") from exc
        added_controller = True
        dom = lookup_domain(conn, name)
    hostdev = ET.Element("hostdev", mode="subsystem", type="usb", managed="yes")
    source = ET.SubElement(hostdev, "source")
    ET.SubElement(source, "vendor", id=vendor)
    ET.SubElement(source, "product", id=product)
    xml_text = ET.tostring(hostdev, encoding="unicode")
    flags = int(getattr(libvirt, "VIR_DOMAIN_AFFECT_CONFIG", 2))
    live = False
    warning = ""
    active = bool(dom.isActive())
    try:
        if active and not added_controller:
            try:
                dom.attachDeviceFlags(xml_text, flags | int(getattr(libvirt, "VIR_DOMAIN_AFFECT_LIVE", 1)))
                live = True
            except libvirt.libvirtError as exc:
                warning = f"live attach failed ({exc}); saved for the next start"
                dom.attachDeviceFlags(xml_text, flags)
        else:
            dom.attachDeviceFlags(xml_text, flags)
            if active and added_controller:
                warning = "a USB controller was added; the device is saved for the next start"
    except libvirt.libvirtError as exc:
        raise VmError(f"libvirt could not attach USB device {vendor}:{product}: {exc}") from exc
    msg = f"USB device {vendor}:{product} attached to {name}"
    if live:
        msg += " (live)"
    elif active:
        msg += " (next start)"
    return {"ok": True, "message": msg, "live": live, "pending_restart": active and not live, "warning": warning}


def detach_usb(conn, name: str, vendor: str, product: str):
    vendor = (vendor or "").strip().lower()
    product = (product or "").strip().lower()
    if not USB_ID_RE.match(vendor) or not USB_ID_RE.match(product):
        raise VmError("USB vendor and product IDs must look like 0x1234")
    dom = lookup_domain(conn, name)
    config = config_xml(dom)
    root = ET.fromstring(config)
    target = None
    for hostdev in root.findall("./devices/hostdev[@type='usb']"):
        source = hostdev.find("source")
        if source is None:
            continue
        vendor_el = source.find("vendor")
        product_el = source.find("product")
        if (vendor_el is not None and product_el is not None
                and str(vendor_el.get("id", "")).lower() == vendor
                and str(product_el.get("id", "")).lower() == product):
            target = hostdev
            break
    if target is None:
        raise VmError(f"USB device {vendor}:{product} is not attached to '{name}'")
    xml_text = ET.tostring(target, encoding="unicode")
    flags = int(getattr(libvirt, "VIR_DOMAIN_AFFECT_CONFIG", 2))
    try:
        if dom.isActive():
            try:
                dom.detachDeviceFlags(xml_text, flags | int(getattr(libvirt, "VIR_DOMAIN_AFFECT_LIVE", 1)))
            except libvirt.libvirtError:
                dom.detachDeviceFlags(xml_text, flags)
        else:
            dom.detachDeviceFlags(xml_text, flags)
    except libvirt.libvirtError as exc:
        raise VmError(f"libvirt could not detach USB device {vendor}:{product}: {exc}") from exc
    return {"ok": True, "message": f"USB device {vendor}:{product} detached from {name}"}


def boot_firmware(conn, name: str):
    dom = lookup_domain(conn, name)
    root = ET.fromstring(config_xml(dom))
    os_el = root.find("os")
    is_efi = os_el is not None and (os_el.get("firmware") == "efi" or os_el.find("loader") is not None)
    if not is_efi:
        raise VmError("boot to firmware is only available for UEFI virtual machines")
    if dom.isActive():
        try:
            dom.shutdown()
        except libvirt.libvirtError as exc:
            raise VmError(f"could not shut down '{name}' for firmware setup: {exc}") from exc
        deadline = time.monotonic() + 30.0
        while time.monotonic() < deadline:
            try:
                if not dom.isActive():
                    break
            except libvirt.libvirtError:
                break
            time.sleep(0.5)
        try:
            still_active = dom.isActive()
        except libvirt.libvirtError:
            still_active = False
        if still_active:
            raise VmError(f"'{name}' did not shut down within 30 seconds; power it off and retry")
    paused = int(getattr(libvirt, "VIR_DOMAIN_START_PAUSED", 1))
    dom, _removed_usb = start_domain_with_usb_retry(conn, name, paused)
    time.sleep(0.2)
    try:
        dom.resume()
    except libvirt.libvirtError as exc:
        raise VmError(f"cannot resume '{name}' for firmware setup: {exc}") from exc
    write_tokens(conn)
    keycodes = int(getattr(libvirt, "VIR_KEYCODE_SET_LINUX", 0))
    # OVMF opens its Boot Manager menu on F2. Keep sending F2 while POST runs
    # so the menu opens reliably and waits for the user.
    for _ in range(20):
        try:
            dom.sendKey(keycodes, 50, [60], 1)
        except libvirt.libvirtError:
            pass
        time.sleep(0.5)
    return {"ok": True, "message": f"{name} is booting into UEFI firmware setup"}


def lifecycle(conn, name: str, action: str):
    dom = lookup_domain(conn, name)
    try:
        if action == "start":
            if dom.isActive():
                raise VmError(f"'{name}' is already running")
            dom, removed_usb = start_domain_with_usb_retry(conn, name)
            write_tokens(conn)
            msg = f"{name} started" + (f" (removed {len(removed_usb)} missing USB device(s))" if removed_usb else "")
        elif action == "shutdown":
            if not dom.isActive():
                raise VmError(f"'{name}' is not running")
            dom.shutdown()
            msg = f"ACPI shutdown requested for {name}"
        elif action == "force-off":
            if not dom.isActive():
                raise VmError(f"'{name}' is not running")
            dom.destroy()
            write_tokens(conn)
            msg = f"{name} forced off"
        elif action == "reboot":
            if not dom.isActive():
                raise VmError(f"'{name}' is not running")
            dom.reboot()
            msg = f"ACPI reboot requested for {name}"
        elif action == "reset":
            if not dom.isActive():
                raise VmError(f"'{name}' is not running")
            dom.reset()
            msg = f"{name} reset"
        elif action == "suspend":
            if dom.state(0)[0] != libvirt.VIR_DOMAIN_RUNNING:
                raise VmError(f"'{name}' is not running")
            dom.suspend()
            msg = f"{name} suspended"
        elif action == "resume":
            if dom.state(0)[0] != libvirt.VIR_DOMAIN_PAUSED:
                raise VmError(f"'{name}' is not suspended")
            dom.resume()
            write_tokens(conn)
            msg = f"{name} resumed"
        else:
            raise VmError(f"unsupported lifecycle action: {action}")
    except libvirt.libvirtError as exc:
        raise VmError(f"libvirt rejected {action} for {name}: {exc}") from exc
    return {"ok": True, "message": msg}


def delete_vm(conn, name: str, delete_storage: bool):
    dom = lookup_domain(conn, name)
    if dom.isActive():
        raise VmError(f"shut down '{name}' before deleting it")
    chain_dir = domain_chain_dir(dom)
    if delete_storage and chain_dir:
        vms_root = _vms_root_for_dir(chain_dir)
        if vms_root is None:
            raise VmError("refusing to delete storage outside a registered vms location")
    flags = 0
    for flag_name in ("VIR_DOMAIN_UNDEFINE_MANAGED_SAVE", "VIR_DOMAIN_UNDEFINE_SNAPSHOTS_METADATA", "VIR_DOMAIN_UNDEFINE_NVRAM"):
        flags |= int(getattr(libvirt, flag_name, 0))
    try:
        if flags:
            dom.undefineFlags(flags)
        else:
            dom.undefine()
    except libvirt.libvirtError as exc:
        try:
            dom.undefine()
        except libvirt.libvirtError as exc2:
            raise VmError(f"libvirt could not undefine {name}: {exc2}") from exc
    if delete_storage and chain_dir:
        try:
            shutil.rmtree(chain_dir)
        except OSError as exc:
            raise VmError(f"domain undefined but disk directory could not be removed: {exc}") from exc
    write_tokens(conn)
    msg = f"{name} deleted" + (" with disks" if delete_storage and chain_dir else "")
    return {"ok": True, "message": msg}


def console_info(conn, name: str):
    dom = lookup_domain(conn, name)
    if not dom.isActive():
        raise VmError(f"'{name}' is not running; start it before opening the console")
    xml = dom.XMLDesc(0)
    root = ET.fromstring(xml)
    graphics = root.find("./devices/graphics[@type='vnc']")
    if graphics is None:
        raise VmError(f"'{name}' has no VNC console")
    port_text = graphics.get("port") or ""
    if not port_text.isdigit() or int(port_text) <= 0:
        raise VmError(f"VNC port for '{name}' is not allocated yet; try again")
    port = int(port_text)
    listen = graphics.get("listen") or ""
    if not listen:
        child = graphics.find("listen")
        if child is not None:
            listen = child.get("address") or ""
    listen = listen or "127.0.0.1"
    write_tokens(conn)
    return {"name": name, "token": name, "vnc_port": port, "host": vnc_connect_host(listen),
            "listen": listen}


def collect_usages(conn, domains):
    """Sample per-VM CPU (average vCPU %) and guest memory stats.

    Helper invocations are short-lived processes, so the previous CPU time
    sample is kept in /run/bloodcp-vm/stats.json keyed by domain name.
    """
    runtime = "/run/bloodcp-vm"
    stats_path = os.path.join(runtime, "stats.json")
    try:
        os.makedirs(runtime, mode=0o750, exist_ok=True)
    except OSError:
        pass
    previous = {}
    try:
        with open(stats_path, "r", encoding="utf-8") as handle:
            loaded = json.load(handle)
            if isinstance(loaded, dict):
                previous = loaded
    except (OSError, json.JSONDecodeError):
        previous = {}
    now = time.monotonic()
    usages = {}
    samples = {}
    for dom in domains:
        try:
            name = dom.name()
            active = dom.isActive()
        except libvirt.libvirtError:
            continue
        empty = {
            "cpu_percent": None, "ram_used_mib": None, "ram_total_mib": None,
            "ram_actual_mib": None, "ram_rss_mib": None,
        }
        if not active:
            usages[name] = empty
            continue
        try:
            state = int(dom.state(0)[0])
            raw = dom.info()
        except libvirt.libvirtError:
            usages[name] = empty
            continue
        usage = dict(empty)
        vcpus = max(1, int(raw[3] or 1))
        cpu_time = int(raw[4] or 0)
        prev = previous.get(name)
        if isinstance(prev, dict):
            try:
                elapsed = now - float(prev.get("t", 0))
                old_cpu = int(prev.get("cpu_time", 0))
                if elapsed > 0.05 and cpu_time >= old_cpu:
                    pct = 100.0 * (cpu_time - old_cpu) / (elapsed * 1_000_000_000.0 * vcpus)
                    usage["cpu_percent"] = round(max(0.0, min(100.0, pct)), 1)
            except (TypeError, ValueError):
                pass
        samples[name] = {"cpu_time": cpu_time, "t": now}
        if state == libvirt.VIR_DOMAIN_RUNNING:
            mem = {}
            try:
                dom.setMemoryStatsPeriod(5, libvirt.VIR_DOMAIN_AFFECT_LIVE)
            except libvirt.libvirtError:
                pass
            try:
                mem = dom.memoryStats() or {}
            except libvirt.libvirtError:
                mem = {}
            def stat_mib(key):
                try:
                    return int(mem[key]) // 1024 if key in mem else None
                except (TypeError, ValueError):
                    return None
            actual = stat_mib("actual")
            rss = stat_mib("rss")
            available = stat_mib("available")
            usable = stat_mib("usable")
            rhs_total = int(raw[2] or 0) // 1024
            total = available if available else (actual if actual else rhs_total)
            used = max(0, total - usable) if usable is not None and total > 0 else None
            usage.update({
                "ram_used_mib": used, "ram_total_mib": total,
                "ram_actual_mib": actual if actual is not None else rhs_total,
                "ram_rss_mib": rss,
            })
        else:
            total = int(raw[2] or 0) // 1024
            usage.update({"ram_total_mib": total, "ram_actual_mib": total})
        usages[name] = usage
    try:
        tmp = stats_path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as handle:
            json.dump(samples, handle)
        os.chmod(tmp, 0o640)
        os.replace(tmp, stats_path)
    except OSError:
        pass
    return usages


def stats_overview(conn):
    try:
        domains = conn.listAllDomains(0)
    except libvirt.libvirtError as exc:
        raise VmError(f"cannot list libvirt domains: {exc}") from exc
    usages = collect_usages(conn, domains)
    out = []
    for dom in domains:
        try:
            name = dom.name()
            st = int(dom.state(0)[0])
            state = STATE_NAMES.get(st, "unknown")
            active = bool(dom.isActive())
        except libvirt.libvirtError:
            continue
        out.append({
            "name": name, "state": state, "active": active,
            "usage": usages.get(name, {}),
        })
    out.sort(key=lambda item: item["name"].lower())
    return {"vms": out}


def domain_screenshot(conn, name: str):
    dom = lookup_domain(conn, name)
    try:
        st = int(dom.state(0)[0])
    except libvirt.libvirtError as exc:
        raise VmError(f"cannot read state of '{name}': {exc}") from exc
    if st != libvirt.VIR_DOMAIN_RUNNING:
        raise VmError(f"'{name}' is not running")
    handle = tempfile.NamedTemporaryFile(prefix="bloodcp-vm-shot-", suffix=".png", delete=False)
    path = handle.name
    handle.close()
    try:
        proc = run_cmd([VIRSH, "-c", "qemu:///system", "screenshot", name, path], check=False, timeout=20)
        if proc.returncode != 0:
            detail = first_line(proc.stderr) or first_line(proc.stdout) or "screenshot failed"
            raise VmError(f"could not capture console preview: {detail}")
        size = os.path.getsize(path)
        if size <= 0:
            raise VmError("libvirt returned an empty screenshot")
        with open(path, "rb") as fh:
            data = fh.read()
    finally:
        try:
            os.unlink(path)
        except OSError:
            pass
    if len(data) > 8 * 1024 * 1024:
        raise VmError("console preview is too large")
    return {
        "name": name, "format": "png", "size": len(data),
        "data": base64.b64encode(data).decode("ascii"),
    }


def overview(conn):
    vms = []
    try:
        domains = conn.listAllDomains(0)
    except libvirt.libvirtError as exc:
        raise VmError(f"cannot list libvirt domains: {exc}") from exc
    usages = collect_usages(conn, domains)
    for dom in domains:
        try:
            vm = inspect_domain(conn, dom)
            vm["usage"] = usages.get(vm["name"], {})
            vms.append(vm)
        except Exception:
            continue
    vms.sort(key=lambda item: item["name"].lower())
    host_mem_total = 0
    host_mem_avail = 0
    try:
        with open("/proc/meminfo", "r", encoding="ascii") as handle:
            for line in handle:
                parts = line.split()
                if len(parts) >= 2 and parts[0] == "MemTotal:":
                    host_mem_total = int(parts[1]) // 1024
                elif len(parts) >= 2 and parts[0] == "MemAvailable:":
                    host_mem_avail = int(parts[1]) // 1024
    except OSError:
        pass
    qemu_version = ""
    try:
        proc = run_cmd([QEMU_BIN, "--version"], check=False, timeout=10)
        qemu_version = first_line(proc.stdout)
    except Exception:
        pass
    try:
        libvirt_version = conn.getLibVersion()
    except Exception:
        libvirt_version = 0
    storage = []
    for loc in load_registry()["locations"]:
        try:
            storage.append(inspect_location(loc["path"], loc["role"]))
        except VmError as exc:
            storage.append({"path": loc["path"], "role": loc["role"], "healthy": False, "issues": [str(exc)], "warnings": []})
    vms_location = next((loc["path"] for loc in locations_for("vms")), "")
    return {
        "host": {
            "hostname": os.uname().nodename,
            "cpus": os.cpu_count() or 1,
            "memory_total_mib": host_mem_total,
            "memory_available_mib": host_mem_avail,
            "kvm": os.access("/dev/kvm", os.R_OK | os.W_OK),
            "qemu_version": qemu_version,
            "libvirt_version": libvirt_version,
            "selinux": selinux_state(),
            "storage_root": DEFAULT_ROOT,
            "vnc_bind_ip": settings_vnc_bind_ip(),
            "host_bridges": host_bridges(),
        },
        "vms": vms,
        "networks": list_networks(conn),
        "host_bridges": host_bridges(),
        "storage": storage,
        "isos": iso_list(),
        "defaults": {"vms": vms_location},
    }


def read_stdin_json():
    try:
        raw = sys.stdin.read()
        if not raw.strip():
            return {}
        data = json.loads(raw)
        if not isinstance(data, dict):
            raise VmError("request payload must be a JSON object")
        return data
    except json.JSONDecodeError as exc:
        raise VmError(f"invalid JSON request payload: {exc}") from exc


def emit(data):
    print(json.dumps(data, ensure_ascii=False))


def main():
    args = sys.argv[1:]
    if not args:
        raise VmError("usage: bloodcp-vm <command> [args]")
    cmd = args[0]
    if cmd == "storage-init":
        emit(storage_init())
        return
    if cmd == "storage-add" and len(args) >= 3:
        emit(storage_add(args[1], args[2]))
        return
    if cmd == "storage-repair" and len(args) >= 3:
        emit(storage_repair(args[1], args[2]))
        return
    if cmd == "storage-remove" and len(args) >= 2:
        emit(storage_remove(args[1], args[2] if len(args) >= 3 else ""))
        return
    conn = connect()
    try:
        if cmd == "overview":
            emit(overview(conn))
        elif cmd == "create":
            spec = read_stdin_json()
            emit(create_vm(conn, spec))
        elif cmd == "clone" and len(args) >= 2:
            spec = read_stdin_json()
            emit(clone_vm(conn, args[1], spec))
        elif cmd in ("start", "shutdown", "force-off", "reboot", "reset", "suspend", "resume") and len(args) >= 2:
            emit(lifecycle(conn, args[1], cmd))
        elif cmd == "delete" and len(args) >= 2:
            delete_storage = "--storage" in args[2:]
            emit(delete_vm(conn, args[1], delete_storage))
        elif cmd == "snapshot-create" and len(args) >= 2:
            spec = read_stdin_json()
            emit(create_snapshot(conn, args[1], spec.get("label", ""), spec.get("description", "")))
        elif cmd == "snapshot-revert" and len(args) >= 3:
            emit(revert_snapshot(conn, args[1], args[2]))
        elif cmd == "snapshot-delete" and len(args) >= 3:
            emit(delete_snapshot(conn, args[1], args[2]))
        elif cmd == "attach-iso" and len(args) >= 3:
            emit(attach_iso(conn, args[1], args[2]))
        elif cmd == "eject-iso" and len(args) >= 2:
            emit(eject_iso(conn, args[1]))
        elif cmd == "boot-firmware" and len(args) >= 2:
            emit(boot_firmware(conn, args[1]))
        elif cmd == "usb-list":
            name = args[1] if len(args) >= 2 else None
            emit({"devices": usb_devices(conn, name)})
        elif cmd == "usb-attach" and len(args) >= 4:
            emit(attach_usb(conn, args[1], args[2], args[3]))
        elif cmd == "usb-detach" and len(args) >= 4:
            emit(detach_usb(conn, args[1], args[2], args[3]))
        elif cmd == "console" and len(args) >= 2:
            emit(console_info(conn, args[1]))
        elif cmd == "snapshot-info" and len(args) >= 2:
            dom = lookup_domain(conn, args[1])
            chain_dir, chain = require_chain(dom)
            emit(layer_chain_info(chain_dir, chain))
        elif cmd == "stats":
            emit(stats_overview(conn))
        elif cmd == "screenshot" and len(args) >= 2:
            emit(domain_screenshot(conn, args[1]))
        elif cmd == "modify" and len(args) >= 2:
            spec = read_stdin_json()
            emit(modify_vm(conn, args[1], spec))
        elif cmd == "import":
            spec = read_stdin_json()
            emit(import_vm(conn, spec))
        elif cmd == "network-create":
            spec = read_stdin_json()
            emit(network_create(conn, spec))
        elif cmd == "network-delete" and len(args) >= 2:
            emit(network_delete(conn, args[1]))
        elif cmd in ("network-start", "network-stop") and len(args) >= 2:
            emit(network_action(conn, args[1], "start" if cmd == "network-start" else "stop"))
        elif cmd == "network-autostart" and len(args) >= 3:
            emit(network_action(conn, args[1], "autostart", args[2]))
        elif cmd == "vnc-rebind" and len(args) >= 2:
            emit(vnc_rebind(conn, args[1]))
        elif cmd == "force-delete" and len(args) >= 2:
            dom = lookup_domain(conn, args[1])
            if dom.isActive():
                dom.destroy()
            emit(delete_vm(conn, args[1], "--storage" in args[2:]))
        else:
            raise VmError(f"unknown command or arguments: {' '.join(args[:2])}")
    finally:
        try:
            conn.close()
        except Exception:
            pass


if __name__ == "__main__":
    try:
        main()
    except VmError as exc:
        print(str(exc).replace("\n", " "), file=sys.stderr)
        sys.exit(1)
    except libvirt.libvirtError as exc:
        print(str(exc).replace("\n", " "), file=sys.stderr)
        sys.exit(1)
    except Exception as exc:  # keep helper errors single-line for the UI
        print(f"unexpected error: {exc}".replace("\n", " "), file=sys.stderr)
        sys.exit(1)
