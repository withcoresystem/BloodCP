#!/usr/bin/env python3
"""BloodCP Sandbox / MicroVM helper (Cloud Hypervisor).

Manages lightweight Linux microVMs with Cloud Hypervisor when the
cloud-hypervisor binary is installed on the host. Each microVM is a single
cloud-hypervisor process configured with a direct kernel/initrd boot, optional
root disk image, optional existing host TAP interface and a serial console
socket. A small per-VM relay keeps the serial connection open, captures boot
output in a ring buffer and serves BloodCP's request/response console protocol
on a Unix socket in /run/bloodcp-term.
"""
from __future__ import annotations

import contextlib
import fcntl
import gzip
import html as html_module
import json
import os
import re
import select
import shutil
import signal
import socket
import struct
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from datetime import datetime, timezone

DEFAULT_STATE_DIR = "/var/lib/bloodcp/sandbox"
STORAGE_CONFIG = os.environ.get("BLOODCP_SANDBOX_CONFIG", "/var/lib/bloodcp/sandbox-storage.json")
ENV_STATE_OVERRIDE = os.environ.get("BLOODCP_SANDBOX_STATE_DIR", "").strip()


def resolve_state_dir() -> str:
    if ENV_STATE_OVERRIDE:
        return ENV_STATE_OVERRIDE
    try:
        with open(STORAGE_CONFIG, "r", encoding="utf-8") as fh:
            raw = json.load(fh)
        path = raw.get("storage_path") if isinstance(raw, dict) else None
        if isinstance(path, str) and path.startswith("/") and path != "/":
            return os.path.normpath(path)
    except (OSError, ValueError):
        pass
    return DEFAULT_STATE_DIR


def state_paths(root: str) -> dict:
    return {
        "state": os.path.join(root, "state.json"),
        "lock": os.path.join(root, "lock"),
        "logs": os.path.join(root, "logs"),
        "templates": os.path.join(root, "templates"),
        "vms": os.path.join(root, "vms"),
        "images": os.path.join(root, "images"),
    }


STATE_DIR = resolve_state_dir()
_p = state_paths(STATE_DIR)
STATE_FILE = _p["state"]
LOCK_FILE = _p["lock"]
LOG_DIR = _p["logs"]
TEMPLATE_DIR = _p["templates"]
VMS_DIR = _p["vms"]
RUN_ROOT = os.environ.get("BLOODCP_SANDBOX_RUN_DIR", "/run/bloodcp-sandbox")
CONSOLE_DIR = os.environ.get("BLOODCP_SANDBOX_CONSOLE_DIR", "/run/bloodcp-term")
KVM_DEVICE = "/dev/kvm"
RESTORECON = shutil.which("restorecon") or "/usr/sbin/restorecon"
IP_BIN = shutil.which("ip") or "/usr/sbin/ip"
NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,47}$")
IFNAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,14}$")
TEMPLATE_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$")
CMDLINE_MAX = 512
RING_CAP = 512 * 1024
READ_DEFAULT = 16384
READ_MAX = 32768
E2E_EOF_IDLE_SECS = 10.0
SERIAL_RETRY_SECS = 0.2

# Built-in lightweight direct-boot OS templates. Stable template IDs (family
# names) are used for storage and API references; the actual upstream release
# is resolved to the latest stable version at download time. Existing installs
# from earlier pinned IDs are still recognized through LEGACY_TEMPLATE_IDS.
TEMPLATES = {
    "cirros": {
        "name": "Cirros",
        "description": "Tiny cloud-oriented Linux test image",
        "login": "cirros / gocubsgo",
        "default_vcpus": 1,
        "default_memory_mib": 256,
        "cmdline": "console=ttyS0 root=/dev/vda rw ds=nocloud dslist=nocloud",
        "disk_compression": "gzip",
        "download_mb": 45,
        "installed_mb": 140,
        "resolver": "cirros",
    },
    "openwrt": {
        "name": "OpenWrt",
        "description": "Lightweight router Linux with a root serial console",
        "login": "root shell (press Enter; no password)",
        "default_vcpus": 1,
        "default_memory_mib": 256,
        "cmdline": "console=ttyS0 root=/dev/vda rw rootwait",
        "disk_compression": "gzip",
        "download_mb": 15,
        "installed_mb": 120,
        "resolver": "openwrt",
    },
    "alpine": {
        "name": "Alpine Linux",
        "description": "Small musl-based cloud Linux (cloud-init, root / bloodcp)",
        "login": "root / bloodcp",
        "default_vcpus": 1,
        "default_memory_mib": 512,
        "cmdline": "console=ttyS0 root=/dev/vda rw modules=sd-mod,usb-storage,ext4",
        "disk_compression": "",
        "cloud_init": True,
        "root_partition": "/dev/sda",
        "boot_dir": "/boot",
        "download_mb": 190,
        "installed_mb": 230,
        "resolver": "alpine",
    },
    "debian": {
        "name": "Debian",
        "description": "Debian generic cloud image (cloud-init, root / bloodcp)",
        "login": "root / bloodcp",
        "default_vcpus": 1,
        "default_memory_mib": 512,
        "cmdline": "console=ttyS0 root=/dev/vda1 rw systemd.mask=systemd-networkd-wait-online.service",
        "disk_compression": "",
        "cloud_init": True,
        "root_partition": "/dev/sda1",
        "boot_dir": "/boot",
        "download_mb": 340,
        "installed_mb": 385,
        "resolver": "debian",
    },
    "fedora": {
        "name": "Fedora Cloud",
        "description": "Fedora Cloud Base Generic (cloud-init, root / bloodcp)",
        "login": "root / bloodcp",
        "default_vcpus": 1,
        "default_memory_mib": 1024,
        "cmdline": "console=ttyS0 root=/dev/vda4 rootflags=subvol=root rw",
        "disk_compression": "",
        "cloud_init": True,
        "root_partition": "/dev/sda3",
        "boot_dir": "/",
        "download_mb": 620,
        "installed_mb": 720,
        "resolver": "fedora",
    },
}

LEGACY_TEMPLATE_IDS = {
    "cirros-0.6.2": "cirros",
    "openwrt-24.10.0": "openwrt",
    "alpine-3.22.6": "alpine",
    "debian-13": "debian",
    "fedora-43": "fedora",
}


def canonical_template_id(template_id: str) -> str:
    return LEGACY_TEMPLATE_IDS.get(template_id, template_id)


def template_dir_candidates(template_id: str) -> list[str]:
    canonical = canonical_template_id(template_id)
    names = [canonical]
    for old_id, target in LEGACY_TEMPLATE_IDS.items():
        if target == canonical and old_id not in names:
            names.append(old_id)
    return names


class HelperError(Exception):
    pass


def fail(message: str) -> None:
    raise HelperError(message)


def emit(obj) -> None:
    sys.stdout.write(json.dumps(obj, ensure_ascii=False, separators=(",", ":")) + "\n")
    sys.stdout.flush()


def run(argv: list[str], *, timeout: int = 15) -> subprocess.CompletedProcess:
    try:
        return subprocess.run(
            argv, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            timeout=timeout, check=False,
        )
    except FileNotFoundError:
        fail(f"{argv[0]} is not installed")
    except subprocess.TimeoutExpired:
        fail(f"{os.path.basename(argv[0])} timed out")


def decoded(data: bytes | None) -> str:
    return (data or b"").decode("utf-8", errors="replace")


def first_line(text: str) -> str:
    for line in (text or "").splitlines():
        line = line.strip()
        if line:
            return line
    return ""


def tail_log(path: str, limit: int = 400) -> str:
    try:
        with open(path, "rb") as fh:
            fh.seek(0, os.SEEK_END)
            size = fh.tell()
            fh.seek(max(0, size - 2048))
            data = fh.read().decode("utf-8", errors="replace")
    except OSError:
        return ""
    lines = [line.strip() for line in data.replace("\r", "\n").splitlines() if line.strip()]
    if not lines:
        return ""
    text = lines[-1]
    if len(text) > limit:
        text = text[-limit:]
    return text


def cloud_hypervisor_binary() -> str:
    override = os.environ.get("BLOODCP_CLOUD_HYPERVISOR", "").strip()
    candidates: list[str] = []
    if override:
        candidates.append(override)
    else:
        found = shutil.which("cloud-hypervisor")
        if found:
            candidates.append(found)
        candidates.extend([
            "/usr/local/bin/cloud-hypervisor",
            "/usr/bin/cloud-hypervisor",
            "/usr/local/sbin/cloud-hypervisor",
            "/usr/sbin/cloud-hypervisor",
            "/usr/local/libexec/cloud-hypervisor",
        ])
    seen: set[str] = set()
    for item in candidates:
        if not item or item in seen:
            continue
        seen.add(item)
        if os.path.isfile(item) and os.access(item, os.X_OK):
            return item
    return ""


def hypervisor_info() -> dict:
    binary = cloud_hypervisor_binary()
    installed = bool(binary)
    version = ""
    if installed:
        try:
            proc = subprocess.run(
                [binary, "--version"], stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                timeout=5, check=False,
            )
            if proc.returncode == 0:
                line = first_line(decoded(proc.stdout))
                if line:
                    parts = line.split()
                    version = parts[-1] if len(parts) > 1 else line
        except (OSError, subprocess.TimeoutExpired):
            version = ""
    kvm_ok = os.path.exists(KVM_DEVICE) and os.access(KVM_DEVICE, os.R_OK | os.W_OK)
    # A non-root helper process cannot open /dev/kvm when it is root-only; the
    # web service runs helpers as root, so directory presence is the main check.
    if not kvm_ok and os.path.exists(KVM_DEVICE):
        kvm_ok = True
    reason = ""
    if not installed:
        reason = "Cloud Hypervisor is not installed on this host"
    elif not kvm_ok:
        reason = "KVM device /dev/kvm is not available"
    return {
        "installed": installed,
        "available": bool(installed and kvm_ok),
        "reason": reason,
        "version": version,
        "binary": binary,
        "kvm_ok": kvm_ok,
    }


def ensure_state_dir() -> None:
    os.makedirs(STATE_DIR, mode=0o700, exist_ok=True)
    os.chmod(STATE_DIR, 0o700)
    os.makedirs(LOG_DIR, mode=0o700, exist_ok=True)
    os.chmod(LOG_DIR, 0o700)


def ensure_console_dir() -> None:
    os.makedirs(CONSOLE_DIR, mode=0o700, exist_ok=True)


@contextlib.contextmanager
def state_lock():
    ensure_state_dir()
    fd = os.open(LOCK_FILE, os.O_RDWR | os.O_CREAT, 0o600)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        yield
    finally:
        try:
            fcntl.flock(fd, fcntl.LOCK_UN)
        finally:
            os.close(fd)


def load_state() -> dict:
    try:
        with open(STATE_FILE, "r", encoding="utf-8") as fh:
            raw = json.load(fh)
    except FileNotFoundError:
        return {"version": 1, "vms": []}
    except Exception as exc:
        fail(f"cannot read sandbox state: {exc}")
    if not isinstance(raw, dict):
        fail("sandbox state is invalid")
    vms = raw.get("vms")
    if not isinstance(vms, list):
        vms = []
    return {"version": 1, "vms": [item for item in vms if isinstance(item, dict) and isinstance(item.get("name"), str)]}


def save_state(state: dict) -> None:
    ensure_state_dir()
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


def restorecon_tree(path: str) -> None:
    if not os.path.exists(path):
        return
    if not os.path.exists(RESTORECON):
        return
    try:
        subprocess.run(
            [RESTORECON, "-R", path], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            timeout=30, check=False,
        )
    except (OSError, subprocess.TimeoutExpired):
        pass


def read_sysfs(path: str) -> str:
    try:
        with open(path, "r", encoding="utf-8") as fh:
            return fh.read().strip()
    except OSError:
        return ""


def run_ip(args: list[str], timeout: int = 10) -> tuple[bool, str, str]:
    if not os.path.exists(IP_BIN):
        return False, "", "ip command is not installed"
    try:
        proc = subprocess.run(
            [IP_BIN] + args, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            timeout=timeout, check=False,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        return False, "", str(exc)
    return proc.returncode == 0, decoded(proc.stdout).strip(), decoded(proc.stderr).strip()


def is_tap_interface(name: str) -> bool:
    if not IFNAME_RE.match(name):
        return False
    if not os.path.exists(f"/sys/class/net/{name}/tun_flags"):
        return False
    ok, out, _err = run_ip(["-d", "link", "show", "dev", name])
    if not ok:
        return False
    return "type tap" in out or "tun type tap" in out


def is_bridge_interface(name: str) -> bool:
    if not IFNAME_RE.match(name):
        return False
    return os.path.isdir(f"/sys/class/net/{name}/bridge")


def network_options() -> dict:
    taps: list[dict] = []
    bridges: list[dict] = []
    try:
        names = sorted(os.listdir("/sys/class/net"))
    except OSError:
        names = []
    for name in names:
        if name == "lo":
            continue
        if is_tap_interface(name):
            master = ""
            try:
                master = os.path.basename(os.readlink(f"/sys/class/net/{name}/master"))
            except OSError:
                pass
            taps.append({
                "name": name,
                "up": read_sysfs(f"/sys/class/net/{name}/operstate") == "up",
                "master": master,
            })
        if is_bridge_interface(name):
            addresses: list[str] = []
            ok, out, _err = run_ip(["-o", "-4", "addr", "show", "dev", name])
            if ok:
                for line in out.splitlines():
                    parts = line.split()
                    if "inet" in parts:
                        idx = parts.index("inet")
                        if idx + 1 < len(parts):
                            addresses.append(parts[idx + 1])
            bridges.append({
                "name": name,
                "up": read_sysfs(f"/sys/class/net/{name}/operstate") == "up",
                "addresses": addresses,
            })
    return {"taps": taps, "bridges": bridges}


def validate_template_id(template_id: str) -> str:
    if not isinstance(template_id, str) or not TEMPLATE_ID_RE.match(template_id):
        fail("invalid template id")
    return template_id


def _template_meta_in_dir(directory: str) -> dict | None:
    meta_path = os.path.join(directory, "meta.json")
    try:
        with open(meta_path, "r", encoding="utf-8") as fh:
            meta = json.load(fh)
    except (OSError, ValueError):
        return None
    if not isinstance(meta, dict):
        return None
    kernel_name = meta.get("kernel")
    disk_name = meta.get("disk")
    initrd_name = meta.get("initrd") or ""
    if not isinstance(kernel_name, str) or not isinstance(disk_name, str) or not kernel_name or not disk_name:
        return None
    def resolve(name: str) -> str:
        if os.path.isabs(name):
            return name
        return os.path.join(directory, name)
    kernel = resolve(kernel_name)
    disk = resolve(disk_name)
    initrd = resolve(initrd_name) if initrd_name else ""
    if not (os.path.isfile(kernel) and os.path.isfile(disk)):
        return None
    if initrd and not os.path.isfile(initrd):
        return None
    result = dict(meta)
    result["kernel"] = kernel
    result["disk"] = disk
    result["initrd"] = initrd
    result["_installed_dir"] = directory
    return result


def installed_template_meta(template_id: str) -> dict | None:
    validate_template_id(template_id)
    for dir_name in template_dir_candidates(template_id):
        directory = os.path.join(TEMPLATE_DIR, dir_name)
        meta = _template_meta_in_dir(directory)
        if meta is not None:
            return meta
    return None


def template_overview() -> list[dict]:
    out: list[dict] = []
    for tid, spec in TEMPLATES.items():
        meta = installed_template_meta(tid)
        installed = meta is not None
        entry = {
            "id": tid,
            "name": (meta or {}).get("name") or f"{spec['name']} (latest stable)",
            "version": (meta or {}).get("version") or "latest",
            "description": spec["description"],
            "login": (meta or {}).get("login") or spec["login"],
            "default_vcpus": spec["default_vcpus"],
            "default_memory_mib": spec["default_memory_mib"],
            "default_cmdline": (meta or {}).get("cmdline") or spec["cmdline"],
            "download_mb": spec["download_mb"],
            "installed_mb": spec["installed_mb"],
            "installed": installed,
            "installed_at": (meta or {}).get("installed_at", ""),
            "installed_bytes": int((meta or {}).get("installed_bytes", 0) or 0),
            "cloud_init": bool(spec.get("cloud_init", False)),
            "latest": not installed,
        }
        out.append(entry)
    return out


def download_file(url: str, dest: str, *, max_bytes: int = 2 * 1024 * 1024 * 1024) -> int:
    req = urllib.request.Request(url, headers={"User-Agent": "BloodCP/0.2"})
    total = 0
    try:
        with urllib.request.urlopen(req, timeout=60) as resp, open(dest, "wb") as out:
            status = getattr(resp, "status", 200)
            if status != 200:
                fail(f"download failed for {url}: HTTP {status}")
            while True:
                chunk = resp.read(65536)
                if not chunk:
                    break
                total += len(chunk)
                if total > max_bytes:
                    fail(f"download is too large: {url}")
                out.write(chunk)
    except HelperError:
        raise
    except Exception as exc:
        fail(f"download failed for {url}: {exc}")
    if total <= 0:
        fail(f"download returned no data: {url}")
    return total


def decompress_gzip(src: str, dest: str, *, max_bytes: int = 2 * 1024 * 1024 * 1024) -> int:
    total = 0
    try:
        with gzip.open(src, "rb") as zin, open(dest, "wb") as out:
            while True:
                chunk = zin.read(65536)
                if not chunk:
                    break
                total += len(chunk)
                if total > max_bytes:
                    fail("decompressed disk image is too large")
                out.write(chunk)
    except HelperError:
        raise
    except Exception as exc:
        fail(f"could not decompress template disk image: {exc}")
    if total <= 0:
        fail("decompressed template disk image is empty")
    return total


def patch_cirros_initrd(path: str) -> None:
    # Cirros 0.6.3 runs `dhcpcd --noipv4ll -w -t 180` at boot and waits the
    # full 180 seconds when no NIC is attached. Keep the initrd cpio layout
    # byte-identical in size and only shorten the timeout to 5 seconds so a
    # network-less microVM reaches its login prompt quickly; a NIC still gets
    # DHCP immediately.
    try:
        with open(path, "rb") as fh:
            compressed = fh.read()
        raw = gzip.decompress(compressed)
        pattern = re.compile(rb"(--noipv4ll -w -t )([0-9]{2,4})")

        def shorten(match: re.Match[bytes]) -> bytes:
            width = len(match.group(2))
            return match.group(1) + str(5).zfill(width).encode("ascii")

        patched, count = pattern.subn(shorten, raw)
        if count == 0 or len(patched) != len(raw):
            return
        with open(path, "wb") as fh:
            fh.write(gzip.compress(patched, compresslevel=9, mtime=0))
    except Exception as exc:
        fail(f"could not patch Cirros initrd network timeout: {exc}")


def extract_cloud_boot(disk_file: str, temp_root: str, spec: dict) -> tuple[str, str, str]:
    gf = shutil.which("guestfish")
    if not gf:
        fail("cloud-init templates require guestfish (libguestfs-tools) on this host")
    env = os.environ.copy()
    env["LIBGUESTFS_BACKEND"] = "direct"

    def gf_run(args: list[str], script: str = "", timeout: int = 120) -> tuple[int, str, str]:
        argv = [gf, "--ro", "-a", disk_file] + args
        try:
            proc = subprocess.run(
                argv, input=script.encode("utf-8") if script else None,
                stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                timeout=timeout, check=False, env=env,
            )
        except subprocess.TimeoutExpired:
            return 124, "", "guestfish timed out"
        except OSError as exc:
            return 127, "", f"guestfish failed to start: {exc}"
        return proc.returncode, decoded(proc.stdout), decoded(proc.stderr)

    def ls_dir(tag: str, directory: str) -> list[str]:
        rc, out, _err = gf_run(["-m", f"{tag}:/", "ls", directory], timeout=60)
        if rc != 0:
            return []
        return [line.strip() for line in out.splitlines() if line.strip()]

    root_dev = ""
    rc, out, _err = gf_run([], "run\ninspect-os\ninspect-get-roots\n", timeout=120)
    if rc == 0:
        roots: list[str] = []
        for line in out.splitlines():
            match = re.match(r"^(/dev/\S+)\s*$", line.strip())
            if match and match.group(1) not in roots:
                roots.append(match.group(1))
        if roots:
            root_dev = roots[-1]

    partitions: list[str] = []
    rc, out, _err = gf_run([], "run\nlist-partitions\n", timeout=120)
    if rc == 0:
        for line in out.splitlines():
            match = re.match(r"^(/dev/\S+)\s*$", line.strip())
            if match and match.group(1) not in partitions:
                partitions.append(match.group(1))
    if not root_dev and partitions:
        best_dev = ""
        best_sectors = -1
        for dev in partitions:
            rc, out, _err = gf_run([], f"run\nblockdev-getsz {dev}\n", timeout=120)
            if rc != 0:
                continue
            sectors = -1
            for line in reversed(out.splitlines()):
                if line.strip().isdigit():
                    sectors = int(line.strip())
                    break
            if sectors > best_sectors:
                best_dev, best_sectors = dev, sectors
        if best_dev:
            root_dev = best_dev
    candidates: list[str] = []
    for dev in ([root_dev] if root_dev else []) + partitions + ["/dev/sda", spec.get("root_partition") or ""]:
        if dev and dev not in candidates:
            candidates.append(dev)

    found: tuple[str, str, str, str] | None = None
    for tag in candidates:
        for directory in ("/", "/boot"):
            names = ls_dir(tag, directory)
            if not names:
                continue
            ordered = sorted(names)
            kernel_name = next((n for n in ordered if n.startswith(("vmlinuz", "vmlinux"))), "")
            initrd_name = next((n for n in ordered if n.startswith(("initramfs", "initrd"))), "")
            if kernel_name and initrd_name:
                found = (tag, directory, kernel_name, initrd_name)
                break
        if found:
            break

    if found is None:
        legacy_tag = spec.get("root_partition") or ""
        boot_dir = spec.get("boot_dir") or "/boot"
        directory = "/" if boot_dir in ("/", "") else "/" + boot_dir.strip("/")
        if legacy_tag:
            names = ls_dir(legacy_tag, directory)
            ordered = sorted(names)
            kernel_name = next((n for n in ordered if n.startswith(("vmlinuz", "vmlinux"))), "")
            initrd_name = next((n for n in ordered if n.startswith(("initramfs", "initrd"))), "")
            if kernel_name and initrd_name:
                found = (legacy_tag, directory, kernel_name, initrd_name)
    if found is None:
        label = spec.get("id") if "id" in spec else ""
        fail(f"could not find a kernel and initrd in the cloud image{(' for template ' + str(label)) if label else ''}")

    tag, directory, kernel_name, initrd_name = found
    prefix = "/" if directory in ("/", "") else "/" + directory.strip("/") + "/"
    kernel_file = os.path.join(temp_root, "kernel")
    initrd_file = os.path.join(temp_root, "initrd")
    for source_name, dest in ((kernel_name, kernel_file), (initrd_name, initrd_file)):
        try:
            os.unlink(dest)
        except OSError:
            pass
        rc, out, err = gf_run(["-m", f"{tag}:/", "download", prefix + source_name, dest], timeout=180)
        if rc != 0 or not os.path.isfile(dest) or os.path.getsize(dest) <= 0:
            detail = first_line(err) or first_line(out) or f"exit status {rc}"
            fail(f"guestfish could not extract cloud boot file {source_name}: {detail}")
    mapped_root = re.sub(r"^/dev/sd", "/dev/vd", root_dev, count=1) if root_dev else ""
    return kernel_file, initrd_file, mapped_root


def build_cloud_seed(seed_path: str, name: str, vm_uuid: str, password: str, network_enabled: bool = False) -> None:
    mkfs = shutil.which("mkfs.vfat") or "/usr/sbin/mkfs.vfat"
    mcopy = shutil.which("mcopy")
    if not os.path.exists(mkfs) or not mcopy:
        fail("cloud-init templates require dosfstools (mkfs.vfat) and mtools (mcopy) on this host")
    hostname = re.sub(r"[^a-z0-9-]+", "-", name.lower()).strip("-")[:63].strip("-") or "microvm"
    try:
        with open(seed_path, "wb") as fh:
            fh.truncate(16 * 1024 * 1024)
    except OSError as exc:
        fail(f"could not create cloud-init seed disk: {exc}")
    try:
        proc = subprocess.run(
            [mkfs, "-F", "16", "-n", "CIDATA", seed_path],
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=30, check=False,
        )
        if proc.returncode != 0:
            detail = first_line(decoded(proc.stderr)) or "mkfs.vfat failed"
            fail(f"could not format cloud-init seed disk: {detail}")
        folder = os.path.dirname(seed_path)
        meta_path = os.path.join(folder, ".meta-data")
        user_path = os.path.join(folder, ".user-data")
        meta = f"instance-id: iid-{vm_uuid}\nlocal-hostname: {hostname}\n"
        user = (
            "#cloud-config\n"
            "disable_root: false\n"
            "ssh_pwauth: true\n"
            "chpasswd:\n"
            "  expire: false\n"
            "  list: |\n"
            f"    root:{password}\n"
        )
        if not network_enabled:
            user += "network:\n  config: disabled\n"
        with open(meta_path, "w", encoding="utf-8") as fh:
            fh.write(meta)
        with open(user_path, "w", encoding="utf-8") as fh:
            fh.write(user)
        try:
            for src, dst in ((meta_path, "::meta-data"), (user_path, "::user-data")):
                proc = subprocess.run(
                    [mcopy, "-i", seed_path, src, dst],
                    stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=30, check=False,
                )
                if proc.returncode != 0:
                    detail = first_line(decoded(proc.stderr)) or "mcopy failed"
                    fail(f"could not populate cloud-init seed disk: {detail}")
        finally:
            for path in (meta_path, user_path):
                try:
                    os.unlink(path)
                except OSError:
                    pass
        os.chmod(seed_path, 0o600)
    except Exception:
        try:
            os.unlink(seed_path)
        except OSError:
            pass
        raise


def http_get_text(url: str, what: str, *, max_bytes: int = 4 * 1024 * 1024) -> str:
    req = urllib.request.Request(url, headers={"User-Agent": "BloodCP/0.2"})
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            status = getattr(resp, "status", 200)
            if status != 200:
                fail(f"could not resolve {what} from {url}: HTTP {status}")
            data = resp.read(max_bytes + 1)
            if len(data) > max_bytes:
                fail(f"could not resolve {what} from {url}: response is too large")
            return data.decode("utf-8", errors="replace")
    except HelperError:
        raise
    except Exception as exc:
        fail(f"could not resolve {what} from {url}: {exc}")


def extract_links(page: str, base_url: str) -> list[tuple[str, str]]:
    out: list[tuple[str, str]] = []
    for match in re.finditer(r"""href\s*=\s*["']([^"']+)["']""", page, re.IGNORECASE):
        href = html_module.unescape(match.group(1)).strip()
        if not href or href.startswith(("?", "#", "javascript:", "mailto:")):
            continue
        out.append((href, urllib.parse.urljoin(base_url, href)))
    return out


def link_name(url: str) -> str:
    return os.path.basename(urllib.parse.urlparse(url).path.rstrip("/"))


def version_key(value: str) -> tuple[int, ...]:
    return tuple(int(part) for part in re.findall(r"\d+", str(value)))


def resolve_cirros(_spec: dict) -> dict:
    base = "https://download.cirros-cloud.net/"
    page = http_get_text(base, "Cirros release index")
    versions: list[str] = []
    for href, full in extract_links(page, base):
        path = urllib.parse.urlparse(full).path
        if path.endswith("/") and re.fullmatch(r"\d+\.\d+\.\d+", link_name(full)):
            versions.append(link_name(full))
    for ver in sorted(set(versions), key=version_key, reverse=True):
        dir_url = urllib.parse.urljoin(base, f"{ver}/")
        try:
            page = http_get_text(dir_url, f"Cirros {ver} files")
        except HelperError:
            continue
        names = {link_name(full) for _href, full in extract_links(page, dir_url)}
        kernel = f"cirros-{ver}-x86_64-kernel"
        initrd = f"cirros-{ver}-x86_64-initramfs"
        disk = f"cirros-{ver}-x86_64-rootfs.img.gz"
        if {kernel, initrd, disk}.issubset(names):
            return {
                "name": f"Cirros {ver}",
                "version": ver,
                "kernel_url": urllib.parse.urljoin(dir_url, kernel),
                "initrd_url": urllib.parse.urljoin(dir_url, initrd),
                "disk_url": urllib.parse.urljoin(dir_url, disk),
                "disk_compression": "gzip",
            }
    fail("could not find a Cirros stable release with kernel, initrd and rootfs")


def resolve_openwrt(_spec: dict) -> dict:
    base = "https://downloads.openwrt.org/releases/"
    page = http_get_text(base, "OpenWrt release index")
    versions: list[str] = []
    for _href, full in extract_links(page, base):
        name = link_name(full)
        if full.endswith("/") and re.fullmatch(r"\d+\.\d+\.\d+", name):
            versions.append(name)
    for ver in sorted(set(versions), key=version_key, reverse=True):
        dir_url = f"{base}{ver}/targets/x86/64/"
        try:
            page = http_get_text(dir_url, f"OpenWrt {ver} x86_64 files")
        except HelperError:
            continue
        names = {link_name(full) for _href, full in extract_links(page, dir_url)}
        kernel = f"openwrt-{ver}-x86-64-generic-kernel.bin"
        disk = f"openwrt-{ver}-x86-64-generic-ext4-rootfs.img.gz"
        if {kernel, disk}.issubset(names):
            return {
                "name": f"OpenWrt {ver}",
                "version": ver,
                "kernel_url": urllib.parse.urljoin(dir_url, kernel),
                "initrd_url": "",
                "disk_url": urllib.parse.urljoin(dir_url, disk),
                "disk_compression": "gzip",
            }
    fail("could not find a complete OpenWrt stable release for x86_64")


def resolve_alpine(_spec: dict) -> dict:
    base = "https://dl-cdn.alpinelinux.org/alpine/latest-stable/releases/cloud/"
    page = http_get_text(base, "Alpine latest-stable cloud index")
    best: tuple[tuple[int, ...], int, str, str] | None = None
    for _href, full in extract_links(page, base):
        name = link_name(full)
        match = re.match(r"^alpine-([0-9]+(?:\.[0-9]+)*)-x86_64-(?:bios-)?cloudinit-r(\d+)\.qcow2$", name)
        if not match:
            continue
        key = (version_key(match.group(1)), int(match.group(2)))
        if best is None or key > best[0]:
            best = (key, match.group(1), name, full)
    if best is None:
        fail("could not find a current Alpine cloud image")
    _key, ver, _name, url = best
    return {
        "name": f"Alpine Linux {ver}",
        "version": ver,
        "disk_url": url,
    }


def resolve_debian(_spec: dict) -> dict:
    release_url = "https://deb.debian.org/debian/dists/stable/Release"
    release = http_get_text(release_url, "Debian stable release metadata")
    codename_match = re.search(r"^Codename:\s*([A-Za-z0-9_-]+)", release, re.MULTILINE)
    version_match = re.search(r"^Version:\s*(\d+)", release, re.MULTILINE)
    if not codename_match or not version_match:
        fail("could not determine the current Debian stable release")
    codename = codename_match.group(1)
    major = version_match.group(1)
    base = f"https://cloud.debian.org/images/cloud/{codename}/latest/"
    page = http_get_text(base, f"Debian {codename} cloud image index")
    names = {link_name(full) for _href, full in extract_links(page, base)}
    image = f"debian-{major}-genericcloud-amd64.qcow2"
    if image not in names:
        matches = sorted(
            (n for n in names if re.fullmatch(rf"debian-{re.escape(major)}-genericcloud-amd64\.qcow2", n)),
            key=version_key,
        )
        if not matches:
            fail(f"could not find the Debian {major} genericcloud amd64 image")
        image = matches[-1]
    return {
        "name": f"Debian {major} ({codename})",
        "version": major,
        "disk_url": urllib.parse.urljoin(base, image),
    }


def resolve_fedora(_spec: dict) -> dict:
    base = "https://download.fedoraproject.org/pub/fedora/linux/releases/"
    page = http_get_text(base, "Fedora release index")
    versions: list[int] = []
    for _href, full in extract_links(page, base):
        name = link_name(full)
        if full.endswith("/") and re.fullmatch(r"\d+", name):
            versions.append(int(name))
    for number in sorted(set(versions), reverse=True):
        dir_url = f"{base}{number}/Cloud/x86_64/images/"
        try:
            page = http_get_text(dir_url, f"Fedora {number} Cloud x86_64 images")
        except HelperError:
            continue
        pattern = re.compile(rf"^Fedora-Cloud-Base-Generic-{number}-(\d+(?:\.\d+)*)\.x86_64\.qcow2$")
        candidates: list[tuple[tuple[int, ...], str]] = []
        for _href, full in extract_links(page, dir_url):
            name = link_name(full)
            match = pattern.fullmatch(name)
            if match:
                candidates.append((version_key(match.group(1)), name))
        if candidates:
            candidates.sort(key=lambda item: item[0])
            _build, image = candidates[-1]
            return {
                "name": f"Fedora Cloud {number}",
                "version": str(number),
                "disk_url": urllib.parse.urljoin(dir_url, image),
            }
    fail("could not find a current Fedora Cloud Base Generic x86_64 release")


RESOLVERS = {
    "cirros": resolve_cirros,
    "openwrt": resolve_openwrt,
    "alpine": resolve_alpine,
    "debian": resolve_debian,
    "fedora": resolve_fedora,
}


def resolve_template_spec(template_id: str) -> dict:
    validate_template_id(template_id)
    canonical = canonical_template_id(template_id)
    spec = TEMPLATES.get(canonical)
    if spec is None:
        fail(f"unknown template: {template_id}")
    resolver = RESOLVERS.get(str(spec.get("resolver") or ""))
    if resolver is None:
        fail(f"template {canonical} has no release resolver")
    resolved = dict(spec)
    resolved.update(resolver(spec))
    resolved["id"] = canonical
    return resolved


def pull_template(template_id: str) -> dict:
    validate_template_id(template_id)
    canonical = canonical_template_id(template_id)
    base_spec = TEMPLATES.get(canonical)
    if base_spec is None:
        fail(f"unknown template: {template_id}")
    template_id = canonical
    spec = resolve_template_spec(template_id)
    spec["id"] = template_id
    ensure_state_dir()
    os.makedirs(TEMPLATE_DIR, mode=0o700, exist_ok=True)
    os.chmod(TEMPLATE_DIR, 0o700)
    with state_lock():
        if installed_template_meta(template_id) is not None:
            fail(f"template {template_id} is already installed")
        target = os.path.join(TEMPLATE_DIR, template_id)
        if os.path.exists(target):
            shutil.rmtree(target, ignore_errors=True)
            if os.path.exists(target):
                fail(f"template directory for {template_id} exists and could not be cleaned")
        temp_root = tempfile.mkdtemp(prefix=f".{template_id}.tmp-", dir=TEMPLATE_DIR)
    try:
        os.chmod(temp_root, 0o750)
        disk_file = os.path.join(temp_root, "rootfs.img")
        kernel_file = ""
        initrd_file = ""
        if spec.get("cloud_init"):
            download_bytes = download_file(spec["disk_url"], disk_file)
            disk_bytes = os.path.getsize(disk_file)
            kernel_file, initrd_file, root_device = extract_cloud_boot(disk_file, temp_root, dict(spec, id=template_id))
            if root_device:
                cmdline = str(spec.get("cmdline") or "")
                if re.search(r"(^|\s)root=\S+", cmdline):
                    spec["cmdline"] = re.sub(r"(^|\s)root=\S+", lambda m: f"{m.group(1)}root={root_device}", cmdline)
                else:
                    spec["cmdline"] = f"root={root_device} {cmdline}".strip()
            kernel_bytes = os.path.getsize(kernel_file)
            initrd_bytes = os.path.getsize(initrd_file)
            disk_type = detect_disk_type(disk_file)
        else:
            kernel_file = os.path.join(temp_root, "kernel")
            kernel_bytes = download_file(spec["kernel_url"], kernel_file)
            initrd_bytes = 0
            if spec.get("initrd_url"):
                initrd_file = os.path.join(temp_root, "initrd")
                download_bytes = kernel_bytes + download_file(spec["initrd_url"], initrd_file)
                if spec.get("resolver") == "cirros":
                    patch_cirros_initrd(initrd_file)
                initrd_bytes = os.path.getsize(initrd_file)
            else:
                download_bytes = kernel_bytes + initrd_bytes
            if spec.get("disk_compression") == "gzip":
                gz_path = os.path.join(temp_root, "rootfs.img.gz")
                download_bytes += download_file(spec["disk_url"], gz_path)
                disk_bytes = decompress_gzip(gz_path, disk_file)
                try:
                    os.unlink(gz_path)
                except OSError:
                    pass
            else:
                download_bytes += download_file(spec["disk_url"], disk_file)
                disk_bytes = os.path.getsize(disk_file)
            disk_type = detect_disk_type(disk_file)
        for path in (kernel_file, initrd_file, disk_file):
            if path:
                os.chmod(path, 0o444)
        now = datetime.now(timezone.utc).replace(microsecond=0).isoformat()
        meta = {
            "id": template_id,
            "name": spec["name"],
            "version": spec["version"],
            "description": spec["description"],
            "login": spec["login"],
            "cmdline": spec["cmdline"],
            "default_vcpus": spec["default_vcpus"],
            "default_memory_mib": spec["default_memory_mib"],
            "kernel": "kernel",
            "initrd": "initrd" if initrd_file else "",
            "disk": "rootfs.img",
            "disk_type": disk_type,
            "cloud_init": bool(spec.get("cloud_init", False)),
            "cloud_user": "root" if spec.get("cloud_init") else "",
            "cloud_password": "bloodcp" if spec.get("cloud_init") else "",
            "download_bytes": download_bytes,
            "installed_bytes": kernel_bytes + initrd_bytes + disk_bytes,
            "installed_at": now,
            "source_url": spec.get("disk_url") or spec.get("kernel_url") or "",
            "resolver": spec.get("resolver") or "",
        }
        meta_path = os.path.join(temp_root, "meta.json")
        with open(meta_path, "w", encoding="utf-8") as fh:
            json.dump(meta, fh, indent=2, sort_keys=True)
            fh.write("\n")
            fh.flush()
            os.fsync(fh.fileno())
        os.chmod(meta_path, 0o644)
        restorecon_tree(temp_root)
        with state_lock():
            if installed_template_meta(template_id) is not None or os.path.exists(target):
                fail(f"template {template_id} was installed concurrently")
            os.rename(temp_root, target)
            temp_root = ""
        restorecon_tree(target)
    finally:
        if temp_root:
            shutil.rmtree(temp_root, ignore_errors=True)
    return {"ok": True, "message": f"template {spec['name']} downloaded"}


def delete_template(template_id: str) -> dict:
    validate_template_id(template_id)
    canonical = canonical_template_id(template_id)
    spec = TEMPLATES.get(canonical)
    if spec is None:
        fail(f"unknown template: {template_id}")
    with state_lock():
        meta = installed_template_meta(canonical)
        if meta is None:
            fail(f"template {canonical} is not installed")
        state = load_state()
        users = [
            str(item.get("name", ""))
            for item in state["vms"]
            if canonical_template_id(str(item.get("template") or "")) == canonical
        ]
        if users:
            fail(f"template {canonical} is used by microVM(s): {', '.join(sorted(users))}")
        for dir_name in template_dir_candidates(canonical):
            target = os.path.join(TEMPLATE_DIR, dir_name)
            if not os.path.exists(target):
                continue
            shutil.rmtree(target, ignore_errors=True)
            if os.path.exists(target):
                fail(f"could not remove template directory for {canonical}")
    display = str(meta.get("name") or spec["name"])
    return {"ok": True, "message": f"template {display} removed"}


def normalize_storage_path(raw: str) -> str:
    if not isinstance(raw, str):
        fail("storage path is required")
    text = raw.strip()
    if not text or len(text) > 512 or not text.startswith("/"):
        fail("storage path must be an absolute path (max 512 characters)")
    if any(ord(ch) < 32 or ord(ch) > 126 for ch in text):
        fail("storage path must contain printable ASCII characters only")
    base = os.path.basename(os.path.normpath(text))
    parent = os.path.dirname(os.path.normpath(text))
    if base in ("", ".", ".."):
        fail("storage path must name a directory other than /")
    if not os.path.exists(parent):
        fail(f"parent directory does not exist: {parent}")
    real = os.path.realpath(text) if os.path.exists(text) else os.path.join(os.path.realpath(parent), base)
    real = os.path.normpath(real)
    if real == "/":
        fail("storage path cannot be /")
    forbidden = ("/proc", "/sys", "/dev", "/boot", "/etc", "/usr", "/bin", "/sbin", "/lib", "/lib64", "/run")
    for prefix in forbidden:
        if real == prefix or real.startswith(prefix + "/"):
            fail(f"storage path cannot be inside {prefix}")
    return real


def label_storage_dir(path: str) -> None:
    selinux_active = os.path.exists("/sys/fs/selinux/enforce") or os.path.isdir("/etc/selinux")
    semanage = shutil.which("semanage")
    semanage_detail = ""
    if selinux_active and semanage:
        pattern = re.escape(path.rstrip("/")) + "(/.*)?"
        try:
            for flag in ("-a", "-m"):
                proc = subprocess.run(
                    [semanage, "fcontext", flag, "-t", "bloodcp_var_lib_t", pattern],
                    stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=60, check=False,
                )
                if proc.returncode == 0:
                    semanage_detail = ""
                    break
                semanage_detail = first_line(decoded(proc.stderr)) or "semanage fcontext failed"
        except (OSError, subprocess.TimeoutExpired) as exc:
            semanage_detail = str(exc)
    if os.path.exists(RESTORECON):
        try:
            proc = subprocess.run(
                [RESTORECON, "-R", path], stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                timeout=180, check=False,
            )
            if proc.returncode != 0:
                fail(f"restorecon failed for {path}: {first_line(decoded(proc.stderr)) or 'restorecon error'}")
        except subprocess.TimeoutExpired:
            fail(f"restorecon timed out for {path}")
    if selinux_active:
        ctx = ""
        try:
            ctx = os.getxattr(path, "security.selinux").decode("utf-8", errors="replace")
        except OSError:
            ctx = ""
        if "bloodcp_var_lib_t" not in ctx:
            detail = f" ({semanage_detail})" if semanage_detail else ""
            fail(f"SELinux label bloodcp_var_lib_t did not apply to {path}{detail}")


def write_storage_config(path: str) -> None:
    parent = os.path.dirname(STORAGE_CONFIG)
    os.makedirs(parent, mode=0o750, exist_ok=True)
    payload = json.dumps({"version": 1, "storage_path": path}, indent=2, sort_keys=True) + "\n"
    fd, tmp = tempfile.mkstemp(prefix=".sandbox-storage-", dir=parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(payload)
            fh.flush()
            os.fsync(fh.fileno())
        os.chmod(tmp, 0o600)
        os.replace(tmp, STORAGE_CONFIG)
    except Exception:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise
    if os.path.exists(RESTORECON):
        subprocess.run([RESTORECON, STORAGE_CONFIG], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False)


def storage_set(raw_path: str) -> dict:
    if ENV_STATE_OVERRIDE:
        fail("storage path is fixed by BLOODCP_SANDBOX_STATE_DIR")
    target = normalize_storage_path(raw_path)
    source = os.path.normpath(STATE_DIR)
    if target == source:
        fail(f"sandbox storage is already at {target}")
    parent = os.path.dirname(target)
    if not os.path.isdir(parent):
        fail(f"parent directory does not exist: {parent}")
    existing = os.path.exists(target)
    if existing:
        if not os.path.isdir(target):
            fail(f"storage target is not a directory: {target}")
        try:
            entries = os.listdir(target)
        except OSError as exc:
            fail(f"cannot inspect storage target: {exc}")
        if entries:
            fail(f"storage target directory must be empty: {target}")
    committed = False
    try:
        if not existing:
            os.makedirs(target, mode=0o700)
        os.chmod(target, 0o700)
        with state_lock():
            state = load_state()
            for entry in state["vms"]:
                vm_state, _info = runtime_state(entry)
                if vm_state != "stopped" or cloud_pid(str(entry.get("name", ""))):
                    fail("shut down and stop all microVMs before moving storage")
            src_paths = state_paths(source)
            for key in ("logs", "templates", "vms", "images"):
                src = src_paths[key]
                if os.path.isdir(src):
                    dest = os.path.join(target, key)
                    shutil.copytree(src, dest, copy_function=shutil.copy2, symlinks=True)

            def remap(path_value):
                if not isinstance(path_value, str) or not path_value:
                    return path_value
                normalized = os.path.normpath(path_value)
                if normalized == source or normalized.startswith(source + "/"):
                    rel = os.path.relpath(normalized, source)
                    return os.path.normpath(os.path.join(target, rel))
                return path_value

            for entry in state["vms"]:
                for key in ("kernel", "initrd", "disk", "seed", "managed_dir"):
                    if isinstance(entry.get(key), str) and entry.get(key):
                        entry[key] = remap(entry[key])
            for key in ("logs", "templates", "vms"):
                directory = os.path.join(target, key)
                os.makedirs(directory, mode=0o700, exist_ok=True)
                os.chmod(directory, 0o700)
            state_target = os.path.join(target, "state.json")
            payload = json.dumps(state, indent=2, sort_keys=True) + "\n"
            fd, tmp = tempfile.mkstemp(prefix=".state-", dir=target)
            try:
                with os.fdopen(fd, "w", encoding="utf-8") as fh:
                    fh.write(payload)
                    fh.flush()
                    os.fsync(fh.fileno())
                os.chmod(tmp, 0o600)
                os.replace(tmp, state_target)
            except Exception:
                try:
                    os.unlink(tmp)
                except OSError:
                    pass
                raise
            label_storage_dir(target)
            write_storage_config(target)
            committed = True
            try:
                for name in os.listdir(source):
                    item = os.path.join(source, name)
                    if os.path.isdir(item) and not os.path.islink(item):
                        shutil.rmtree(item, ignore_errors=True)
                    else:
                        try:
                            os.unlink(item)
                        except OSError:
                            pass
                try:
                    os.rmdir(source)
                except OSError:
                    pass
            except OSError:
                pass
    finally:
        if not committed and existing is False:
            shutil.rmtree(target, ignore_errors=True)
        elif not committed and existing is True:
            try:
                for name in os.listdir(target):
                    item = os.path.join(target, name)
                    if os.path.isdir(item) and not os.path.islink(item):
                        shutil.rmtree(item, ignore_errors=True)
                    else:
                        os.unlink(item)
            except OSError:
                pass
    return {"ok": True, "message": f"sandbox storage moved to {target}"}


def validate_name(name: str) -> str:
    if not isinstance(name, str) or not NAME_RE.match(name):
        fail("microVM name must be 1-48 characters (letters, digits, dot, underscore or dash), starting with a letter or digit")
    return name


def find_entry(state: dict, name: str) -> dict:
    validate_name(name)
    for item in state["vms"]:
        if item.get("name") == name:
            return item
    fail(f"microVM '{name}' was not found")


def runtime_paths(name: str) -> dict:
    run_dir = os.path.join(RUN_ROOT, name)
    return {
        "run_dir": run_dir,
        "api": os.path.join(run_dir, "api.sock"),
        "serial": os.path.join(run_dir, "serial.sock"),
        "ch_pid": os.path.join(run_dir, "ch.pid"),
        "relay_pid": os.path.join(run_dir, "relay.pid"),
        "tap": os.path.join(run_dir, "tap.name"),
        "console": os.path.join(CONSOLE_DIR, f"sandbox-{name}.sock"),
        "log": os.path.join(LOG_DIR, f"{name}.log"),
        "relay_log": os.path.join(LOG_DIR, f"{name}-console.log"),
    }


def read_pid(path: str) -> int:
    try:
        with open(path, "r", encoding="utf-8") as fh:
            text = fh.read().strip()
        value = int(text)
        return value if value > 1 else 0
    except (OSError, ValueError):
        return 0


def write_pid(path: str, pid: int) -> None:
    os.makedirs(os.path.dirname(path), mode=0o700, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=".pid-", dir=os.path.dirname(path))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(f"{pid}\n")
        os.chmod(tmp, 0o600)
        os.replace(tmp, path)
    except Exception:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def proc_cmdline(pid: int) -> str:
    if pid <= 1:
        return ""
    try:
        with open(f"/proc/{pid}/cmdline", "rb") as fh:
            return fh.read().replace(b"\x00", b" ").decode("utf-8", errors="replace").strip()
    except OSError:
        return ""


def pid_matches(pid: int, needle: str) -> bool:
    if pid <= 1:
        return False
    cmd = proc_cmdline(pid)
    return bool(cmd and needle in cmd)


def cloud_pid(name: str) -> int:
    paths = runtime_paths(name)
    pid = read_pid(paths["ch_pid"])
    if pid and pid_matches(pid, "cloud-hypervisor"):
        return pid
    return 0


def relay_pid(name: str) -> int:
    paths = runtime_paths(name)
    pid = read_pid(paths["relay_pid"])
    if pid and pid_matches(pid, "bloodcp-sandbox.py") and "relay" in proc_cmdline(pid):
        return pid
    return 0


def stop_pid(pid: int, *, grace: float = 1.0) -> None:
    if pid <= 1:
        return
    try:
        os.kill(pid, signal.SIGTERM)
    except OSError:
        return
    deadline = time.time() + grace
    while time.time() < deadline:
        try:
            os.kill(pid, 0)
        except OSError:
            return
        time.sleep(0.05)
    try:
        os.kill(pid, signal.SIGKILL)
    except OSError:
        pass
    deadline = time.time() + 0.5
    while time.time() < deadline:
        try:
            os.kill(pid, 0)
        except OSError:
            return
        time.sleep(0.05)


def cleanup_runtime(name: str, *, kill_cloud: bool = False) -> None:
    paths = runtime_paths(name)
    remove_managed_tap(name)
    rpid = relay_pid(name)
    if rpid:
        stop_pid(rpid, grace=0.5)
    if kill_cloud:
        cpid = cloud_pid(name)
        if cpid:
            stop_pid(cpid, grace=1.5)
    for key in ("api", "serial", "ch_pid", "relay_pid", "tap"):
        try:
            os.unlink(paths[key])
        except OSError:
            pass
    try:
        os.unlink(paths["console"])
    except OSError:
        pass
    try:
        shutil.rmtree(paths["run_dir"], ignore_errors=True)
    except OSError:
        pass


def chunked_complete(data: bytes) -> bool:
    pos = 0
    while True:
        idx = data.find(b"\r\n", pos)
        if idx < 0:
            return False
        try:
            size = int(data[pos:idx].split(b";")[0], 16)
        except ValueError:
            return False
        pos = idx + 2
        if size == 0:
            return True
        if len(data) < pos + size + 2:
            return False
        pos += size + 2


def http_unix(sock_path: str, method: str, path: str, body=None, timeout: float = 3.0):
    payload = b"" if body is None else json.dumps(body, separators=(",", ":")).encode("utf-8")
    headers = (
        f"{method} {path} HTTP/1.1\r\n"
        "Host: localhost\r\n"
        "Accept: application/json\r\n"
        "Connection: close\r\n"
    )
    if body is not None:
        headers += "Content-Type: application/json\r\n" + f"Content-Length: {len(payload)}\r\n"
    headers += "\r\n"
    conn = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    conn.settimeout(timeout)
    buffer = bytearray()
    header_end = -1
    content_length: int | None = None
    chunked = False
    status = 0
    try:
        conn.connect(sock_path)
        conn.sendall(headers.encode("ascii") + payload)
        while True:
            try:
                data = conn.recv(65536)
            except socket.timeout:
                break
            if not data:
                break
            buffer.extend(data)
            if header_end < 0:
                header_end = buffer.find(b"\r\n\r\n")
                if header_end < 0:
                    continue
                head_text = bytes(buffer[:header_end]).decode("iso-8859-1", errors="replace")
                lines = head_text.split("\r\n")
                if not lines:
                    return None
                parts = lines[0].split()
                if len(parts) < 2 or not parts[1].isdigit():
                    return None
                status = int(parts[1])
                for line in lines[1:]:
                    low = line.lower()
                    if low.startswith("content-length:"):
                        try:
                            content_length = int(line.split(":", 1)[1].strip())
                        except ValueError:
                            content_length = None
                    elif low.startswith("transfer-encoding:") and "chunked" in low:
                        chunked = True
                if not chunked and content_length is None and status in (204, 304):
                    break
            if header_end >= 0:
                body_bytes = bytes(buffer[header_end + 4:])
                if chunked:
                    if chunked_complete(body_bytes):
                        break
                elif content_length is not None and len(body_bytes) >= content_length:
                    break
    except OSError:
        return None
    finally:
        try:
            conn.close()
        except OSError:
            pass
    raw = bytes(buffer)
    if not raw or header_end < 0:
        return None
    head = raw[:header_end]
    rest = raw[header_end + 4:]
    lines = head.decode("iso-8859-1", errors="replace").split("\r\n")
    if not lines:
        return None
    parts = lines[0].split()
    if len(parts) < 2 or not parts[1].isdigit():
        return None
    status = int(parts[1])
    # Responses may be chunked; Cloud Hypervisor usually uses Content-Length or
    # no body for 204. Handle chunked defensively.
    if chunked:
        body_bytes = b""
        remain = rest
        while remain:
            idx = remain.find(b"\r\n")
            if idx < 0:
                break
            try:
                size = int(remain[:idx].split(b";")[0], 16)
            except ValueError:
                break
            remain = remain[idx + 2:]
            if size == 0:
                break
            body_bytes += remain[:size]
            remain = remain[size + 2:]
        rest = body_bytes
    elif content_length is not None:
        rest = rest[:content_length]
    return status, rest


def api_request(name: str, method: str, path: str, body=None, timeout: float = 3.0):
    paths = runtime_paths(name)
    return http_unix(paths["api"], method, path, body=body, timeout=timeout)


def api_info(name: str) -> dict | None:
    reply = api_request(name, "GET", "/api/v1/vm.info")
    if not reply:
        return None
    status, body = reply
    if status != 200:
        return None
    try:
        info = json.loads(body.decode("utf-8", errors="replace"))
    except Exception:
        return None
    return info if isinstance(info, dict) else None


def runtime_state(entry: dict) -> tuple[str, dict | None]:
    name = entry["name"]
    pid = cloud_pid(name)
    if not pid:
        return "stopped", None
    info = api_info(name)
    if info is None:
        return "unknown", None
    raw = str(info.get("state") or "").strip().lower()
    if raw == "running":
        return "running", info
    if raw == "paused":
        return "paused", info
    if raw in ("shutdown", "stopped", "exited"):
        return "stopped", info
    return (raw or "unknown"), info


def sanitize_path(raw: str, label: str, *, allow_comma: bool = True) -> str:
    if not isinstance(raw, str):
        fail(f"{label} path is required")
    text = raw.strip()
    if not text:
        fail(f"{label} path is required")
    if len(text) > 512:
        fail(f"{label} path is too long")
    if not text.startswith("/"):
        fail(f"{label} path must be absolute")
    if any(ord(ch) < 32 or ord(ch) == 127 for ch in text):
        fail(f"{label} path contains control characters")
    if not allow_comma and "," in text:
        fail(f"{label} path cannot contain a comma")
    real = os.path.realpath(text)
    if not os.path.isfile(real):
        fail(f"{label} file was not found: {text}")
    if not os.access(real, os.R_OK):
        fail(f"{label} file is not readable: {text}")
    return real


def detect_disk_type(path: str) -> str:
    qemu_img = shutil.which("qemu-img") or "/usr/bin/qemu-img"
    fmt = ""
    if os.path.exists(qemu_img):
        try:
            proc = subprocess.run(
                [qemu_img, "info", "--output=json", path],
                stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=15, check=False,
            )
            if proc.returncode == 0:
                data = json.loads(proc.stdout.decode("utf-8", errors="replace"))
                fmt = str(data.get("format") or "").strip().lower()
        except (OSError, subprocess.TimeoutExpired, ValueError):
            fmt = ""
    if not fmt:
        ext = os.path.splitext(path)[1].lower()
        fmt = {
            ".qcow2": "qcow2", ".raw": "raw", ".img": "raw",
            ".vhd": "vhd", ".vhdx": "vhdx", ".vmdk": "vmdk",
        }.get(ext, "")
    mapping = {
        "raw": "raw", "qcow2": "qcow2", "vpc": "vhd",
        "vhd": "vhd", "vhdx": "vhdx", "vmdk": "vmdk",
    }
    if fmt not in mapping:
        fail(f"unsupported disk image format for {path}: {fmt or 'unknown'}")
    return mapping[fmt]


def validate_cmdline(text: str) -> str:
    if not isinstance(text, str):
        fail("kernel cmdline is invalid")
    value = text.strip()
    if not value or len(value) > CMDLINE_MAX:
        fail(f"kernel cmdline must be 1-{CMDLINE_MAX} characters")
    for ch in value:
        code = ord(ch)
        if code < 32 or code > 126:
            fail("kernel cmdline must contain printable ASCII characters only")
    return value


def validate_tap(text: str) -> str:
    value = (text or "").strip()
    if not value:
        return ""
    if not IFNAME_RE.match(value):
        fail("TAP interface name must be 1-15 letters, digits, dots, dashes or underscores")
    if not os.path.isdir(f"/sys/class/net/{value}"):
        fail(f"TAP interface '{value}' does not exist on this host")
    if not is_tap_interface(value):
        fail(f"interface '{value}' is not a TAP interface")
    return value


def validate_bridge(text: str) -> str:
    value = (text or "").strip()
    if not value:
        return ""
    if not IFNAME_RE.match(value):
        fail("bridge interface name must be 1-15 letters, digits, dots, dashes or underscores")
    if not is_bridge_interface(value):
        fail(f"Linux bridge '{value}' does not exist on this host")
    return value


def managed_tap_name(entry: dict) -> str:
    raw = str(entry.get("uuid") or "").replace("-", "")
    return ("bct" + raw[:9])[:15]


def remove_managed_tap(name: str) -> None:
    paths = runtime_paths(name)
    tap_path = paths["tap"]
    tap_name = read_sysfs(tap_path)
    if tap_name and IFNAME_RE.match(tap_name):
        if os.path.isdir(f"/sys/class/net/{tap_name}"):
            run_ip(["link", "del", "dev", tap_name], timeout=10)
    try:
        os.unlink(tap_path)
    except OSError:
        pass


def create_managed_tap(entry: dict, bridge: str, paths: dict) -> str:
    tap_name = managed_tap_name(entry)
    if not IFNAME_RE.match(tap_name):
        fail("could not derive a valid managed TAP interface name")
    if os.path.isdir(f"/sys/class/net/{tap_name}"):
        run_ip(["link", "del", "dev", tap_name], timeout=10)
    ok, _out, err = run_ip(["tuntap", "add", "dev", tap_name, "mode", "tap"], timeout=10)
    if not ok:
        fail(f"could not create managed TAP interface {tap_name}: {err or 'ip tuntap failed'}")
    try:
        ok, _out, err = run_ip(["link", "set", "dev", tap_name, "master", bridge], timeout=10)
        if not ok:
            fail(f"could not attach TAP {tap_name} to bridge {bridge}: {err or 'ip link failed'}")
        ok, _out, err = run_ip(["link", "set", "dev", tap_name, "up"], timeout=10)
        if not ok:
            fail(f"could not bring TAP {tap_name} up: {err or 'ip link failed'}")
        os.makedirs(paths["run_dir"], mode=0o700, exist_ok=True)
        os.chmod(paths["run_dir"], 0o700)
        with open(paths["tap"], "w", encoding="utf-8") as fh:
            fh.write(tap_name + "\n")
        os.chmod(paths["tap"], 0o600)
    except Exception:
        run_ip(["link", "del", "dev", tap_name], timeout=10)
        try:
            os.unlink(paths["tap"])
        except OSError:
            pass
        raise
    return tap_name


def qemu_img_binary() -> str:
    return shutil.which("qemu-img") or "/usr/bin/qemu-img"


def disk_capacity_bytes(path: str, disk_type: str = "") -> int:
    if not isinstance(path, str) or not path or not os.path.isfile(path):
        return 0
    fmt = (disk_type or "").strip().lower()
    if not fmt and path.lower().endswith(".qcow2"):
        fmt = "qcow2"
    try:
        if fmt == "raw":
            return os.path.getsize(path)
        if fmt == "qcow2":
            with open(path, "rb") as fh:
                magic = fh.read(4)
                if magic == b"QFI\xfb":
                    fh.seek(24)
                    raw = fh.read(8)
                    if len(raw) == 8:
                        return int.from_bytes(raw, "big")
            return os.path.getsize(path)
        qimg = qemu_img_binary()
        if os.path.exists(qimg):
            proc = subprocess.run(
                [qimg, "info", "--output=json", path],
                stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=15, check=False,
            )
            if proc.returncode == 0:
                info = json.loads(decoded(proc.stdout))
                size = int(info.get("virtual-size") or 0)
                if size > 0:
                    return size
        return os.path.getsize(path)
    except (OSError, ValueError, subprocess.TimeoutExpired):
        return 0


def entry_disk_size(entry: dict) -> int:
    cached = int(entry.get("disk_size_bytes") or 0)
    disk = str(entry.get("disk") or "")
    if not disk:
        return 0
    computed = disk_capacity_bytes(disk, str(entry.get("disk_type") or ""))
    if computed > 0:
        return computed
    return cached


def format_size_bytes(value: int) -> str:
    n = int(value or 0)
    if n >= 1024 ** 4:
        return f"{n / (1024 ** 4):.2f} TiB"
    if n >= 1024 ** 3:
        return f"{n / (1024 ** 3):.2f} GiB"
    if n >= 1024 ** 2:
        return f"{n / (1024 ** 2):.1f} MiB"
    if n >= 1024:
        return f"{n / 1024:.1f} KiB"
    return f"{n} B"


def build_overview() -> dict:
    hinfo = hypervisor_info()
    state = load_state()
    vms: list[dict] = []
    counts = {"total": 0, "running": 0, "paused": 0, "stopped": 0, "unknown": 0}
    for entry in state["vms"]:
        name = entry["name"]
        vm_state = "stopped"
        if hinfo["available"]:
            vm_state, info = runtime_state(entry)
        else:
            info = None
        item = {
            "name": name,
            "uuid": entry.get("uuid", ""),
            "state": vm_state,
            "vcpus": int(entry.get("vcpus", 1) or 1),
            "memory_mib": int(entry.get("memory_mib", 512) or 512),
            "kernel": entry.get("kernel", ""),
            "initrd": entry.get("initrd", ""),
            "disk": entry.get("disk", ""),
            "disk_type": entry.get("disk_type", ""),
            "disk_size_bytes": entry_disk_size(entry),
            "cmdline": entry.get("cmdline", ""),
            "tap": entry.get("tap", ""),
            "tap_bridge": entry.get("tap_bridge", ""),
            "template": entry.get("template", ""),
            "managed": bool(entry.get("managed_dir", "")),
            "created_at": entry.get("created_at", ""),
        }
        if info is not None:
            mem = info.get("memory_actual_size")
            if isinstance(mem, int) and mem > 0:
                item["memory_actual_mib"] = mem // (1024 * 1024)
        if vm_state == "stopped" and entry.get("tap_bridge"):
            remove_managed_tap(name)
        vms.append(item)
        counts["total"] += 1
        if vm_state in counts:
            counts[vm_state] += 1
        else:
            counts["unknown"] += 1
    vms.sort(key=lambda item: item["name"].lower())
    out = dict(hinfo)
    out["vms"] = vms
    out["summary"] = counts
    out["templates"] = template_overview()
    out["storage_path"] = STATE_DIR
    out["network"] = network_options()
    return out


def create_vm(data: dict) -> dict:
    hinfo = hypervisor_info()
    if not hinfo["available"]:
        fail(hinfo["reason"] or "Cloud Hypervisor is not available on this host")
    name = validate_name(str(data.get("name", "")).strip())
    try:
        vcpus = int(str(data.get("vcpus", "1")).strip())
        memory_mib = int(str(data.get("memory_mib", "512")).strip())
    except ValueError:
        fail("vCPUs and memory must be whole numbers")
    if vcpus < 1 or vcpus > 16:
        fail("vCPUs must be between 1 and 16")
    if memory_mib < 128 or memory_mib > 65536:
        fail("memory must be between 128 and 65536 MiB")
    template_id = str(data.get("template", "") or "").strip()
    tap = validate_tap(str(data.get("tap", "") or ""))
    tap_bridge = validate_bridge(str(data.get("bridge", "") or ""))
    if tap and tap_bridge:
        fail("choose either an existing TAP interface or a bridge with managed TAP, not both")
    cmdline_raw = str(data.get("cmdline", "") or "").strip()
    if template_id:
        validate_template_id(template_id)
        template_id = canonical_template_id(template_id)
        spec = TEMPLATES.get(template_id)
        if spec is None:
            fail(f"unknown template: {template_id}")
        meta = installed_template_meta(template_id)
        if meta is None:
            fail(f"template {spec['name']} is not downloaded; use Templates to download it first")
        kernel = meta["kernel"]
        initrd = meta.get("initrd", "") or ""
        disk_type = meta.get("disk_type", "raw") or "raw"
        cmdline = validate_cmdline(cmdline_raw or meta.get("cmdline") or spec["cmdline"])
        with state_lock():
            state = load_state()
            if any(item.get("name") == name for item in state["vms"]):
                fail(f"a microVM named '{name}' already exists")
            os.makedirs(VMS_DIR, mode=0o700, exist_ok=True)
            os.chmod(VMS_DIR, 0o700)
            managed_dir = os.path.join(VMS_DIR, name)
            if os.path.exists(managed_dir):
                fail(f"managed disk directory already exists: {managed_dir}")
            os.makedirs(managed_dir, mode=0o700)
            os.chmod(managed_dir, 0o700)
            disk = os.path.join(managed_dir, "rootfs.img")
            vm_uuid = str(uuid.uuid4())
            seed_path = ""
            try:
                shutil.copyfile(meta["disk"], disk)
                os.chmod(disk, 0o600)
                disk_size = disk_capacity_bytes(disk, disk_type)
                if meta.get("cloud_init"):
                    seed_path = os.path.join(managed_dir, "seed.img")
                    build_cloud_seed(
                        seed_path, name, vm_uuid,
                        str(meta.get("cloud_password") or "bloodcp"),
                        bool(tap or tap_bridge),
                    )
                restorecon_tree(managed_dir)
                entry = {
                    "name": name,
                    "uuid": vm_uuid,
                    "vcpus": vcpus,
                    "memory_mib": memory_mib,
                    "kernel": kernel,
                    "initrd": initrd,
                    "disk": disk,
                    "disk_type": disk_type,
                    "disk_size_bytes": disk_size,
                    "seed": seed_path,
                    "cmdline": cmdline,
                    "tap": tap,
                    "tap_bridge": tap_bridge,
                    "template": template_id,
                    "managed_dir": managed_dir,
                    "created_at": datetime.now(timezone.utc).replace(microsecond=0).isoformat(),
                }
                state["vms"].append(entry)
                save_state(state)
            except Exception:
                shutil.rmtree(managed_dir, ignore_errors=True)
                raise
        return {"ok": True, "message": f"microVM {name} created from template {meta.get('name') or spec['name']}"}
    kernel = sanitize_path(str(data.get("kernel", "")), "kernel")
    initrd_raw = str(data.get("initrd", "") or "").strip()
    initrd = sanitize_path(initrd_raw, "initrd") if initrd_raw else ""
    disk_raw = str(data.get("disk", "") or "").strip()
    disk = ""
    disk_type = ""
    disk_size = 0
    if disk_raw:
        disk = sanitize_path(disk_raw, "root disk", allow_comma=False)
        if not os.access(disk, os.W_OK):
            fail(f"root disk image is not writable: {disk_raw}")
        disk_type = detect_disk_type(disk)
        disk_size = disk_capacity_bytes(disk, disk_type)
    cmdline = validate_cmdline(cmdline_raw)
    with state_lock():
        state = load_state()
        if any(item.get("name") == name for item in state["vms"]):
            fail(f"a microVM named '{name}' already exists")
        entry = {
            "name": name,
            "uuid": str(uuid.uuid4()),
            "vcpus": vcpus,
            "memory_mib": memory_mib,
            "kernel": kernel,
            "initrd": initrd,
            "disk": disk,
            "disk_type": disk_type,
            "disk_size_bytes": disk_size,
            "seed": "",
            "cmdline": cmdline,
            "tap": tap,
            "tap_bridge": tap_bridge,
            "template": "",
            "managed_dir": "",
            "created_at": datetime.now(timezone.utc).replace(microsecond=0).isoformat(),
        }
        state["vms"].append(entry)
        save_state(state)
    return {"ok": True, "message": f"microVM {name} created"}


def build_hypervisor_argv(binary: str, entry: dict, paths: dict, tap_override: str = "") -> list[str]:
    argv = [
        binary,
        "--api-socket", f"path={paths['api']}",
        "--kernel", entry["kernel"],
        "--cmdline", entry["cmdline"],
        "--cpus", f"boot={entry['vcpus']},max=16",
        "--memory", f"size={entry['memory_mib']}M",
        "--serial", f"socket={paths['serial']}",
        "--console", "off",
        "--platform",
        (
            "system_manufacturer=BloodCP,"
            "system_product_name=MicroVM,"
            "system_version=1.0,"
            f"system_serial_number=BCP-{entry['uuid'].replace('-', '').upper()[:8]},"
            f"system_uuid={entry['uuid']}"
        ),
        "--seccomp", "true",
        "--guest-shutdown-action", "exit-vmm",
    ]
    if entry.get("initrd"):
        argv.extend(["--initramfs", entry["initrd"]])
    if entry.get("disk"):
        argv.extend(["--disk", f"path={entry['disk']},image_type={entry['disk_type']}"])
    if entry.get("seed"):
        argv.extend(["--disk", f"path={entry['seed']},image_type=raw,readonly=on"])
    effective_tap = tap_override or entry.get("tap", "")
    if effective_tap:
        argv.extend(["--net", f"tap={effective_tap}"])
    return argv


def spawn_relay(name: str, paths: dict) -> subprocess.Popen:
    script = os.path.realpath(__file__)
    ensure_console_dir()
    out_fd = os.open(paths["relay_log"], os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600)
    try:
        proc = subprocess.Popen(
            [sys.executable, "-I", script, "relay", name],
            stdin=subprocess.DEVNULL, stdout=out_fd, stderr=out_fd,
            start_new_session=True, close_fds=True,
        )
    finally:
        try:
            os.close(out_fd)
        except OSError:
            pass
    write_pid(paths["relay_pid"], proc.pid)
    return proc


def start_entry(entry: dict, hinfo: dict) -> None:
    name = entry["name"]
    paths = runtime_paths(name)
    if cloud_pid(name):
        state, _ = runtime_state(entry)
        if state in ("running", "paused", "unknown"):
            fail(f"microVM '{name}' is already running")
        cleanup_runtime(name, kill_cloud=True)
    cleanup_runtime(name, kill_cloud=False)
    os.makedirs(paths["run_dir"], mode=0o700, exist_ok=True)
    os.chmod(paths["run_dir"], 0o700)
    ensure_console_dir()
    os.makedirs(LOG_DIR, mode=0o700, exist_ok=True)
    for path in (paths["api"], paths["serial"], paths["console"], paths["ch_pid"], paths["relay_pid"]):
        try:
            os.unlink(path)
        except OSError:
            pass
    try:
        os.unlink(paths["log"])
    except OSError:
        pass
    tap_override = ""
    if entry.get("tap_bridge"):
        tap_override = create_managed_tap(entry, str(entry["tap_bridge"]), paths)
    argv = build_hypervisor_argv(hinfo["binary"], entry, paths, tap_override)
    old_umask = os.umask(0o077)
    log_fd = -1
    try:
        log_fd = os.open(paths["log"], os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600)
        ch_proc = subprocess.Popen(
            argv, stdin=subprocess.DEVNULL, stdout=log_fd, stderr=log_fd,
            start_new_session=True, close_fds=True,
        )
    except OSError as exc:
        cleanup_runtime(name, kill_cloud=False)
        fail(f"could not start cloud-hypervisor: {exc}")
    finally:
        os.umask(old_umask)
        if log_fd >= 0:
            try:
                os.close(log_fd)
            except OSError:
                pass
    write_pid(paths["ch_pid"], ch_proc.pid)
    relay_proc = None
    ready = False
    deadline = time.time() + 10.0
    try:
        relay_proc = spawn_relay(name, paths)
    except OSError as exc:
        stop_pid(ch_proc.pid)
        cleanup_runtime(name, kill_cloud=True)
        fail(f"could not start the console relay: {exc}")
    while time.time() < deadline:
        if ch_proc.poll() is not None:
            break
        if relay_proc.poll() is not None:
            break
        reply = api_request(name, "GET", "/api/v1/vm.info", timeout=1.0)
        if reply and reply[0] == 200 and os.path.exists(paths["serial"]) and os.path.exists(paths["console"]):
            ready = True
            break
        time.sleep(0.05)
    if not ready:
        rc = ch_proc.poll()
        stop_pid(ch_proc.pid, grace=0.5)
        stop_pid(relay_proc.pid, grace=0.5)
        detail = tail_log(paths["log"])
        cleanup_runtime(name, kill_cloud=True)
        if rc is not None:
            fail(f"cloud-hypervisor exited during startup ({rc}): {detail or 'no details'}")
        fail(f"cloud-hypervisor did not become ready: {detail or 'timeout'}")


def action_start(name: str) -> dict:
    hinfo = hypervisor_info()
    if not hinfo["available"]:
        fail(hinfo["reason"] or "Cloud Hypervisor is not available on this host")
    with state_lock():
        state = load_state()
        entry = find_entry(state, name)
        start_entry(entry, hinfo)
    return {"ok": True, "message": f"microVM {name} started"}


def require_running(name: str) -> dict:
    state = load_state()
    entry = find_entry(state, name)
    vm_state, _info = runtime_state(entry)
    if vm_state not in ("running", "paused"):
        fail(f"microVM '{name}' is not running")
    return entry


def action_shutdown(name: str) -> dict:
    with state_lock():
        state = load_state()
        entry = find_entry(state, name)
        vm_state, _info = runtime_state(entry)
        if vm_state == "paused":
            fail(f"microVM '{name}' is paused; resume it or force it off")
        if vm_state != "running":
            fail(f"microVM '{name}' is not running")
        reply = api_request(name, "PUT", "/api/v1/vm.power-button")
        if not reply or reply[0] != 204:
            detail = ""
            if reply:
                detail = reply[1].decode("utf-8", errors="replace").strip()
            fail(f"cloud-hypervisor rejected shutdown for {name}: {detail or 'no response'}")
    return {"ok": True, "message": f"shutdown requested for microVM {name}"}


def action_force_off(name: str) -> dict:
    with state_lock():
        state = load_state()
        entry = find_entry(state, name)
        pid = cloud_pid(name)
        vm_state, _info = runtime_state(entry)
        if not pid and vm_state == "stopped":
            fail(f"microVM '{name}' is not running")
        stop_pid(pid, grace=1.5)
        cleanup_runtime(name, kill_cloud=True)
    return {"ok": True, "message": f"microVM {name} forced off"}


def action_reboot(name: str) -> dict:
    hinfo = hypervisor_info()
    if not hinfo["available"]:
        fail(hinfo["reason"] or "Cloud Hypervisor is not available on this host")
    with state_lock():
        state = load_state()
        entry = find_entry(state, name)
        vm_state, _info = runtime_state(entry)
        if vm_state not in ("running", "paused", "unknown"):
            fail(f"microVM '{name}' is not running")
        stop_pid(cloud_pid(name), grace=1.5)
        cleanup_runtime(name, kill_cloud=True)
        start_entry(entry, hinfo)
    return {"ok": True, "message": f"microVM {name} rebooted"}


def action_pause(name: str) -> dict:
    with state_lock():
        state = load_state()
        entry = find_entry(state, name)
        vm_state, _info = runtime_state(entry)
        if vm_state != "running":
            fail(f"microVM '{name}' is not running")
        reply = api_request(name, "PUT", "/api/v1/vm.pause")
        if not reply or reply[0] != 204:
            fail(f"cloud-hypervisor rejected pausing {name}")
    return {"ok": True, "message": f"microVM {name} paused"}


def action_resume(name: str) -> dict:
    with state_lock():
        state = load_state()
        entry = find_entry(state, name)
        vm_state, _info = runtime_state(entry)
        if vm_state != "paused":
            fail(f"microVM '{name}' is not paused")
        reply = api_request(name, "PUT", "/api/v1/vm.resume")
        if not reply or reply[0] != 204:
            fail(f"cloud-hypervisor rejected resuming {name}")
    return {"ok": True, "message": f"microVM {name} resumed"}


def action_resize(name: str, vcpus_text: str) -> dict:
    try:
        vcpus = int(str(vcpus_text).strip())
    except ValueError:
        fail("vCPUs must be a whole number between 1 and 16")
    if vcpus < 1 or vcpus > 16:
        fail("vCPUs must be between 1 and 16")
    with state_lock():
        state = load_state()
        entry = find_entry(state, name)
        vm_state, _info = runtime_state(entry)
        if vm_state in ("running", "paused"):
            reply = api_request(name, "PUT", "/api/v1/vm.resize", body={"desired_vcpus": vcpus})
            if not reply or reply[0] != 204:
                detail = ""
                if reply:
                    detail = reply[1].decode("utf-8", errors="replace").strip()
                fail(f"cloud-hypervisor rejected resizing {name}: {detail or 'no response'}")
        elif vm_state != "stopped":
            fail(f"microVM '{name}' is in state {vm_state}; cannot resize now")
        entry["vcpus"] = vcpus
        save_state(state)
    suffix = "" if vm_state == "stopped" else "; added CPUs may need to be onlined inside the guest"
    return {"ok": True, "message": f"microVM {name} resized to {vcpus} vCPU(s){suffix}"}


def action_resize_disk(name: str, mib_text: str) -> dict:
    try:
        mib = int(str(mib_text).strip())
    except ValueError:
        fail("disk size must be a whole number of MiB")
    if mib < 1 or mib > 16 * 1024 * 1024:
        fail("disk size must be between 1 and 16777216 MiB (16 TiB)")
    desired = mib * 1024 * 1024
    with state_lock():
        state = load_state()
        entry = find_entry(state, name)
        disk = str(entry.get("disk") or "")
        if not disk:
            fail(f"microVM '{name}' has no root disk to resize")
        if not os.path.isfile(disk):
            fail(f"root disk image was not found: {disk}")
        disk_type = str(entry.get("disk_type") or "raw")
        current = disk_capacity_bytes(disk, disk_type) or int(entry.get("disk_size_bytes") or 0)
        if current <= 0:
            fail("could not determine the current root disk size")
        if desired <= current:
            fail(f"new disk size must be larger than the current {format_size_bytes(current)} ({current} bytes)")
        vm_state, info = runtime_state(entry)
        if vm_state in ("running", "paused"):
            disk_id = ""
            disks = ((info or {}).get("config") or {}).get("disks") or []
            target_real = os.path.realpath(disk)
            for item in disks:
                if not isinstance(item, dict) or not item.get("id"):
                    continue
                if item.get("readonly"):
                    continue
                path = str(item.get("path") or "")
                if path and os.path.realpath(path) == target_real:
                    disk_id = str(item["id"])
                    break
            if not disk_id:
                for item in disks:
                    if isinstance(item, dict) and item.get("id") and not item.get("readonly"):
                        disk_id = str(item["id"])
                        break
            if not disk_id:
                disk_id = "_disk0"
            reply = api_request(name, "PUT", "/api/v1/vm.resize-disk", body={"id": disk_id, "desired_size": desired})
            if not reply or reply[0] != 204:
                detail = ""
                if reply:
                    detail = reply[1].decode("utf-8", errors="replace").strip()
                fail(f"cloud-hypervisor rejected resizing disk of {name}: {detail or 'no response'}")
        elif vm_state == "stopped":
            qimg = qemu_img_binary()
            if not os.path.exists(qimg):
                fail("qemu-img is required to resize a stopped disk image")
            fmt = {"vhd": "vpc"}.get(disk_type, disk_type) or "raw"
            try:
                proc = subprocess.run(
                    [qimg, "resize", "-f", fmt, disk, str(desired)],
                    stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                    timeout=120, check=False,
                )
            except subprocess.TimeoutExpired:
                fail("qemu-img resize timed out")
            except OSError as exc:
                fail(f"could not run qemu-img resize: {exc}")
            if proc.returncode != 0:
                detail = first_line(decoded(proc.stderr)) or first_line(decoded(proc.stdout)) or f"exit status {proc.returncode}"
                fail(f"could not resize disk image: {detail}")
        else:
            fail(f"microVM '{name}' is in state {vm_state}; cannot resize its disk now")
        entry["disk_size_bytes"] = desired
        entry["disk_resized_at"] = datetime.now(timezone.utc).replace(microsecond=0).isoformat()
        save_state(state)
    suffix = "; grow the guest partition and filesystem to use the new space" if vm_state == "running" or vm_state == "paused" else ""
    return {"ok": True, "message": f"microVM {name} root disk resized to {format_size_bytes(desired)}{suffix}"}


def read_log_tail(path: str, max_bytes: int = 65536) -> dict:
    try:
        with open(path, "rb") as fh:
            fh.seek(0, os.SEEK_END)
            size = fh.tell()
            start = max(0, size - max_bytes)
            fh.seek(start)
            data = fh.read()
        text = data.decode("utf-8", errors="replace")
        if start > 0:
            newline = text.find("\n")
            if newline >= 0:
                text = text[newline + 1:]
        return {
            "path": path,
            "exists": True,
            "size_bytes": size,
            "truncated": start > 0,
            "tail": text,
        }
    except FileNotFoundError:
        return {"path": path, "exists": False, "size_bytes": 0, "truncated": False, "tail": ""}
    except OSError as exc:
        return {"path": path, "exists": False, "size_bytes": 0, "truncated": False, "tail": "", "error": str(exc)}


def runtime_summary(info: dict | None) -> dict | None:
    if not isinstance(info, dict):
        return None
    config = info.get("config") if isinstance(info.get("config"), dict) else {}
    cpus = config.get("cpus") if isinstance(config.get("cpus"), dict) else {}
    memory = config.get("memory") if isinstance(config.get("memory"), dict) else {}
    disks: list[dict] = []
    for item in config.get("disks") or []:
        if isinstance(item, dict):
            disks.append({
                "id": str(item.get("id") or ""),
                "path": str(item.get("path") or ""),
                "readonly": bool(item.get("readonly", False)),
                "image_type": str(item.get("image_type") or ""),
            })
    nets: list[dict] = []
    for item in config.get("net") or []:
        if isinstance(item, dict):
            nets.append({
                "id": str(item.get("id") or ""),
                "tap": str(item.get("tap") or ""),
                "mac": str(item.get("mac") or ""),
            })
    return {
        "state": str(info.get("state") or ""),
        "memory_actual_size": info.get("memory_actual_size"),
        "cpus": {
            "boot_vcpus": cpus.get("boot_vcpus"),
            "max_vcpus": cpus.get("max_vcpus"),
        },
        "memory": {"size": memory.get("size")},
        "disks": disks,
        "net": nets,
    }


def api_get_json(name: str, path: str, timeout: float = 5.0) -> tuple[dict | None, str]:
    reply = api_request(name, "GET", path, timeout=timeout)
    if not reply:
        return None, "no response from cloud-hypervisor"
    status, body = reply
    if status != 200:
        detail = first_line(body.decode("utf-8", errors="replace"))
        return None, f"HTTP {status}: {detail}" if detail else f"HTTP {status}"
    try:
        data = json.loads(body.decode("utf-8", errors="replace"))
    except ValueError as exc:
        return None, f"invalid JSON from cloud-hypervisor: {exc}"
    if not isinstance(data, dict):
        return None, "unexpected cloud-hypervisor response"
    return data, ""


def build_details(name: str) -> dict:
    validate_name(name)
    state = load_state()
    entry = find_entry(state, name)
    hinfo = hypervisor_info()
    if hinfo["available"]:
        vm_state, info = runtime_state(entry)
    else:
        vm_state, info = "stopped", None
    disk_path = str(entry.get("disk") or "")
    disk_type = str(entry.get("disk_type") or "")
    disk_info = {
        "path": disk_path,
        "type": disk_type,
        "exists": bool(disk_path and os.path.isfile(disk_path)),
        "capacity_bytes": 0,
        "file_bytes": 0,
    }
    if disk_path:
        disk_info["capacity_bytes"] = entry_disk_size(entry)
        if disk_info["exists"]:
            try:
                disk_info["file_bytes"] = os.path.getsize(disk_path)
            except OSError:
                disk_info["file_bytes"] = 0
    counters: dict = {}
    counters_error = ""
    if vm_state in ("running", "paused", "unknown"):
        data, err = api_get_json(name, "/api/v1/vm.counters")
        if err:
            counters_error = err
        elif data is not None:
            counters = data
    paths = runtime_paths(name)
    config = {
        "name": entry.get("name", ""),
        "uuid": entry.get("uuid", ""),
        "state": vm_state,
        "vcpus": int(entry.get("vcpus", 1) or 1),
        "memory_mib": int(entry.get("memory_mib", 512) or 512),
        "kernel": entry.get("kernel", ""),
        "initrd": entry.get("initrd", ""),
        "disk": disk_path,
        "disk_type": disk_type,
        "disk_size_bytes": disk_info["capacity_bytes"],
        "seed": entry.get("seed", ""),
        "cmdline": entry.get("cmdline", ""),
        "tap": entry.get("tap", ""),
        "tap_bridge": entry.get("tap_bridge", ""),
        "template": entry.get("template", ""),
        "managed": bool(entry.get("managed_dir", "")),
        "managed_dir": entry.get("managed_dir", ""),
        "created_at": entry.get("created_at", ""),
        "disk_resized_at": entry.get("disk_resized_at", ""),
    }
    return {
        "name": name,
        "config": config,
        "disk": disk_info,
        "runtime": runtime_summary(info),
        "counters": counters,
        "counters_error": counters_error,
        "disk_allocated_bytes": disk_info["file_bytes"],
        "logs": {
            "hypervisor": read_log_tail(paths["log"]),
            "console_relay": read_log_tail(paths["relay_log"]),
        },
        "generated_at": datetime.now(timezone.utc).replace(microsecond=0).isoformat(),
    }


def action_delete(name: str) -> dict:
    with state_lock():
        state = load_state()
        entry = find_entry(state, name)
        vm_state, _info = runtime_state(entry)
        if vm_state != "stopped":
            fail(f"shut down or force off microVM '{name}' before removing it")
        cleanup_runtime(name, kill_cloud=True)
        managed = str(entry.get("managed_dir", "") or "")
        managed_removed = False
        if managed:
            real_vms = os.path.realpath(VMS_DIR)
            real_managed = os.path.realpath(managed)
            try:
                inside = os.path.commonpath([real_vms, real_managed]) == real_vms and real_managed != real_vms
            except ValueError:
                inside = False
            if not inside:
                fail("refusing to remove managed directory outside the sandbox vms directory")
            try:
                shutil.rmtree(real_managed)
                managed_removed = True
            except FileNotFoundError:
                managed_removed = True
            except OSError as exc:
                fail(f"could not remove managed disk for {name}: {exc}")
        state["vms"] = [item for item in state["vms"] if item.get("name") != name]
        save_state(state)
    if managed_removed:
        return {"ok": True, "message": f"microVM {name} removed (managed disk deleted; template files kept)"}
    return {"ok": True, "message": f"microVM {name} removed (disk images kept)"}


def write_reply(conn: socket.socket, flags: int, data: bytes = b"") -> None:
    header = struct.pack(">BI", flags & 0xFF, len(data))
    try:
        conn.sendall(header + data)
    except OSError:
        pass


def read_exact(conn: socket.socket, size: int) -> bytes:
    buf = bytearray()
    while len(buf) < size:
        try:
            part = conn.recv(size - len(buf))
        except OSError:
            return b""
        if not part:
            return b""
        buf.extend(part)
    return bytes(buf)


def relay_main(name: str) -> int:
    validate_name(name)
    paths = runtime_paths(name)
    ensure_console_dir()
    console_path = paths["console"]
    serial_path = paths["serial"]

    stop = False

    def on_signal(signum, _frame):
        nonlocal stop
        stop = True

    signal.signal(SIGPIPE, signal.SIG_IGN) if (SIGPIPE := getattr(signal, "SIGPIPE", None)) is not None else None
    signal.signal(signal.SIGTERM, on_signal)
    signal.signal(signal.SIGINT, on_signal)
    signal.signal(signal.SIGHUP, on_signal)
    os.umask(0o077)

    try:
        os.unlink(console_path)
    except OSError:
        pass
    listen = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    try:
        listen.bind(console_path)
        os.chmod(console_path, 0o600)
        listen.listen(16)
        listen.setblocking(False)
    except OSError as exc:
        print(f"console relay socket failed: {exc}", file=sys.stderr)
        return 1

    try:
        write_pid(paths["relay_pid"], os.getpid())
    except OSError:
        pass

    out = bytearray()
    eof = False
    eof_since = 0.0
    last_req = time.time()
    serial = None
    last_connect_try = 0.0

    def drain_serial():
        nonlocal serial, eof, eof_since
        if serial is None:
            return
        while True:
            try:
                data = serial.recv(65536)
            except BlockingIOError:
                break
            except OSError:
                data = b""
            if not data:
                try:
                    serial.close()
                except OSError:
                    pass
                serial = None
                if not eof:
                    eof = True
                    eof_since = time.time()
                break
            out.extend(data)
            if len(out) > RING_CAP:
                del out[: len(out) - RING_CAP]

    def write_serial(data: bytes) -> bool:
        nonlocal serial, eof, eof_since
        if serial is None:
            return False
        view = memoryview(data)
        sent = 0
        deadline = time.time() + 1.0
        while sent < len(view) and time.time() < deadline:
            try:
                n = serial.send(view[sent:])
                if n <= 0:
                    break
                sent += n
            except BlockingIOError:
                select.select([], [serial], [], 0.05)
            except OSError:
                break
        return sent == len(view)

    def handle_client(conn: socket.socket):
        nonlocal last_req
        conn.settimeout(0.5)
        hdr = read_exact(conn, 5)
        if len(hdr) != 5:
            return
        cmd = hdr[0]
        length = struct.unpack(">I", hdr[1:])[0]
        if length > 65536:
            return
        payload = read_exact(conn, length) if length else b""
        if length and len(payload) != length:
            return
        last_req = time.time()
        if cmd == ord("R"):
            drain_serial()
            want = READ_DEFAULT
            if len(payload) == 4:
                requested = struct.unpack(">I", payload)[0]
                if requested:
                    want = min(READ_MAX, max(1, requested))
            n = min(len(out), want)
            flags = 0
            if n == 0 and eof:
                flags |= 1
            if eof:
                flags |= 2
            data = bytes(out[:n])
            if n:
                del out[:n]
            write_reply(conn, flags, data)
        elif cmd == ord("I"):
            ok = write_serial(payload)
            write_reply(conn, 0 if ok else 1, b"")
        else:
            # 'S' resize is a no-op for a serial UART; 'C' close is a no-op
            # for other viewers and does not stop the relay/VM.
            write_reply(conn, 0, b"")

    try:
        while not stop:
            if serial is None and not eof:
                now = time.time()
                if now - last_connect_try >= SERIAL_RETRY_SECS and os.path.exists(serial_path):
                    last_connect_try = now
                    cand = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
                    cand.setblocking(False)
                    try:
                        cand.connect(serial_path)
                        serial = cand
                    except OSError:
                        try:
                            cand.close()
                        except OSError:
                            pass
            rlist = [listen]
            if serial is not None:
                rlist.append(serial)
            try:
                readable, _, _ = select.select(rlist, [], [], 0.05)
            except (OSError, ValueError):
                break
            if serial is not None and serial in readable:
                drain_serial()
            if listen in readable:
                while True:
                    try:
                        conn, _ = listen.accept()
                    except BlockingIOError:
                        break
                    except OSError:
                        break
                    try:
                        handle_client(conn)
                    finally:
                        try:
                            conn.close()
                        except OSError:
                            pass
            if eof and time.time() - max(last_req, eof_since) > E2E_EOF_IDLE_SECS:
                break
    finally:
        if serial is not None:
            try:
                serial.close()
            except OSError:
                pass
        try:
            listen.close()
        except OSError:
            pass
        try:
            os.unlink(console_path)
        except OSError:
            pass
        try:
            if read_pid(paths["relay_pid"]) == os.getpid():
                os.unlink(paths["relay_pid"])
        except OSError:
            pass
    return 0


def main(argv: list[str]) -> int:
    if len(argv) < 2:
        fail("usage: bloodcp-sandbox <overview|details|create|start|shutdown|force-off|reboot|pause|resume|resize|resize-disk|delete|template-pull|template-delete|storage-set|relay> [name]")
    cmd = argv[1]
    try:
        if cmd == "overview":
            emit(build_overview())
        elif cmd == "details":
            if len(argv) < 3:
                fail("microVM name is required")
            emit(build_details(argv[2]))
        elif cmd == "create":
            try:
                data = json.load(sys.stdin)
            except Exception as exc:
                fail(f"invalid create payload: {exc}")
            if not isinstance(data, dict):
                fail("invalid create payload")
            emit(create_vm(data))
        elif cmd == "start":
            if len(argv) < 3:
                fail("microVM name is required")
            emit(action_start(argv[2]))
        elif cmd == "shutdown":
            if len(argv) < 3:
                fail("microVM name is required")
            emit(action_shutdown(argv[2]))
        elif cmd == "force-off":
            if len(argv) < 3:
                fail("microVM name is required")
            emit(action_force_off(argv[2]))
        elif cmd == "reboot":
            if len(argv) < 3:
                fail("microVM name is required")
            emit(action_reboot(argv[2]))
        elif cmd == "pause":
            if len(argv) < 3:
                fail("microVM name is required")
            emit(action_pause(argv[2]))
        elif cmd in ("resume", "unpause"):
            if len(argv) < 3:
                fail("microVM name is required")
            emit(action_resume(argv[2]))
        elif cmd == "resize":
            if len(argv) < 4:
                fail("microVM name and vCPU count are required")
            emit(action_resize(argv[2], argv[3]))
        elif cmd == "resize-disk":
            if len(argv) < 4:
                fail("microVM name and disk size in MiB are required")
            emit(action_resize_disk(argv[2], argv[3]))
        elif cmd == "delete":
            if len(argv) < 3:
                fail("microVM name is required")
            emit(action_delete(argv[2]))
        elif cmd == "template-pull":
            if len(argv) < 3:
                fail("template id is required")
            emit(pull_template(argv[2]))
        elif cmd == "template-delete":
            if len(argv) < 3:
                fail("template id is required")
            emit(delete_template(argv[2]))
        elif cmd == "storage-set":
            if len(argv) < 3:
                fail("storage path is required")
            emit(storage_set(argv[2]))
        elif cmd == "relay":
            if len(argv) < 3:
                fail("microVM name is required")
            return relay_main(argv[2])
        else:
            fail(f"unknown command: {cmd}")
    except HelperError as exc:
        print(str(exc), file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        return 130
    except Exception as exc:
        print(f"sandbox helper error: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
