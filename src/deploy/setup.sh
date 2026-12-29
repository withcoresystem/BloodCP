#!/usr/bin/env bash
# BloodCP OS + module setup for Fedora and RHEL-family (RHEL, AlmaLinux, Rocky, CentOS Stream).
#
# Installs requirements, pinned Restic and Cloud Hypervisor, Caddy
# (Fedora native repo / RHEL-family COPR), KVM/libvirt, Samba/NFS/iSCSI,
# Podman, deploys BloodCP + systemd units, configures firewall/SELinux
# hardening, and adds the BloodCP web URL to the tty login banner.
#
# Usage:
#   sudo bash deploy/setup.sh [--dry-run] [--skip-bloodcp] [--help]
#   sudo bash deploy/setup.sh --uninstall [--purge] [--force] [--dry-run]
set -Eeuo pipefail
export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:${PATH:-}"

RESTIC_VERSION="0.20.0"
CLOUD_HYPERVISOR_VERSION="55.0"
WEBSOCKIFY_VERSION="0.13.0"

DRY_RUN=0
SKIP_BLOODCP=0
UNINSTALL=0
PURGE=0
FORCE=0

usage() {
  cat <<'EOF'
Usage: sudo bash deploy/setup.sh [options]
       sudo bash deploy/setup.sh --uninstall [--purge] [--force] [--dry-run]

Options:
  --dry-run        Show actions without changing the system
  --skip-bloodcp   Install OS packages/modules and Caddy only; do not deploy BloodCP
  --uninstall      Stop/disable BloodCP services and remove BloodCP binaries,
                   helpers, web assets, systemd units, Caddy config, firewall
                   port 9443, SELinux integration, TTY banner, PAM/logrotate
                   files. Keeps data and configuration by default
                   (/etc/bloodcp, /var/lib/bloodcp*, /var/log/bloodcp, TLS
                   cert/key, configured VM/sandbox storage and backups).
                   OS packages and pinned tools (Caddy, Restic, Cloud
                   Hypervisor, Podman, libvirt, Samba/NFS/iSCSI) are left
                   installed.
  --purge          With --uninstall: also permanently delete BloodCP data and
                   configuration (including configured VM/sandbox storage and
                   local backup repositories). Requires interactive
                   confirmation unless --force is given.
  --force          With --uninstall --purge: skip the confirmation prompt.
  --help           Show this help

Targets Fedora and RHEL-family (RHEL, AlmaLinux, Rocky, CentOS Stream).
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) DRY_RUN=1 ;;
    --skip-bloodcp) SKIP_BLOODCP=1 ;;
    --uninstall) UNINSTALL=1 ;;
    --purge) PURGE=1 ;;
    --force) FORCE=1 ;;
    --help|-h) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
  shift
done

if [ "$UNINSTALL" -eq 0 ] && { [ "$PURGE" -eq 1 ] || [ "$FORCE" -eq 1 ]; }; then
  echo "ERROR: --purge and --force require --uninstall" >&2
  exit 2
fi
if [ "$UNINSTALL" -eq 1 ] && [ "$SKIP_BLOODCP" -eq 1 ]; then
  echo "ERROR: --uninstall cannot be combined with --skip-bloodcp" >&2
  exit 2
fi

log()  { printf '[BloodCP setup] %s\n' "$*"; }
warn() { printf '[BloodCP setup] WARNING: %s\n' "$*" >&2; }
die()  { printf '[BloodCP setup] ERROR: %s\n' "$*" >&2; exit 1; }

run() {
  if [ "$DRY_RUN" -eq 1 ]; then
    printf '[dry-run]'
    printf ' %q' "$@"
    printf '\n'
  else
    "$@"
  fi
}

run_shell() {
  local cmd="$1"
  if [ "$DRY_RUN" -eq 1 ]; then
    printf '[dry-run] bash -c %q\n' "$cmd"
  else
    bash -c "$cmd"
  fi
}

collect_extra_data_paths() {
  command -v python3 >/dev/null 2>&1 || return 0
  python3 - <<'PY' 2>/dev/null || true
import json, os, pwd
base_roots = (
    "/var/lib/bloodcp", "/var/lib/bloodcp-vm",
    "/var/log/bloodcp", "/etc/bloodcp",
)
critical = {
    "/", "/home", "/root", "/etc", "/usr", "/var", "/var/lib", "/var/log",
    "/var/tmp", "/tmp", "/boot", "/dev", "/proc", "/sys", "/run", "/opt",
    "/mnt", "/media", "/srv",
}
try:
    homes = {p.pw_dir for p in pwd.getpwall() if p.pw_dir}
except Exception:
    homes = set()
paths = set()
def add(value):
    if not isinstance(value, str):
        return
    value = value.strip()
    if not value.startswith("/"):
        return
    norm = os.path.normpath(value)
    if norm in critical or norm in homes:
        return
    for root in base_roots:
        if norm == root or norm.startswith(root + "/"):
            return
    paths.add(norm)
def load(path):
    try:
        with open(path, "r", encoding="utf-8") as fh:
            return json.load(fh)
    except Exception:
        return None
d = load("/etc/bloodcp/storage.json") or {}
for item in (d.get("locations") or []):
    if isinstance(item, dict):
        add(item.get("path"))
d = load("/var/lib/bloodcp/sandbox-storage.json") or {}
if isinstance(d, dict):
    add(d.get("storage_path"))
d = load("/var/lib/bloodcp/backup/state.json") or {}
repos = d.get("repos") if isinstance(d, dict) else None
if not isinstance(repos, list) and isinstance(d, dict):
    repos = d.get("repositories")
for item in (repos or []):
    if isinstance(item, dict) and item.get("type") == "local":
        add(item.get("path"))
for item in sorted(paths):
    print(item)
PY
}

collect_sandbox_custom_path() {
  command -v python3 >/dev/null 2>&1 || return 0
  python3 - <<'PY' 2>/dev/null || true
import json, os
try:
    with open("/var/lib/bloodcp/sandbox-storage.json", "r", encoding="utf-8") as fh:
        d = json.load(fh)
    p = d.get("storage_path") if isinstance(d, dict) else ""
    if isinstance(p, str) and p.startswith("/"):
        n = os.path.normpath(p)
        if n != "/var/lib/bloodcp" and not n.startswith("/var/lib/bloodcp/"):
            print(n)
except Exception:
    pass
PY
}

stop_managed_microvms() {
  local dir name pf pid
  [ -d /run/bloodcp-sandbox ] || return 0
  for dir in /run/bloodcp-sandbox/*; do
    [ -d "$dir" ] || continue
    name="${dir##*/}"
    if [ "$DRY_RUN" -eq 1 ]; then
      log "[dry-run] stop microVM ${name} (if running)"
    else
      if [ -x /usr/local/libexec/bloodcp-sandbox ]; then
        /usr/local/libexec/bloodcp-sandbox force-off "$name" >/dev/null 2>&1 || true
      fi
      for pf in "$dir/ch.pid" "$dir/relay.pid"; do
        [ -f "$pf" ] || continue
        pid="$(cat "$pf" 2>/dev/null || true)"
        case "$pid" in ''|*[!0-9]*) continue ;; esac
        kill -TERM "$pid" 2>/dev/null || true
      done
    fi
  done
  if [ "$DRY_RUN" -eq 0 ]; then
    sleep 1
    for dir in /run/bloodcp-sandbox/*; do
      [ -d "$dir" ] || continue
      for pf in "$dir/ch.pid" "$dir/relay.pid"; do
        [ -f "$pf" ] || continue
        pid="$(cat "$pf" 2>/dev/null || true)"
        case "$pid" in ''|*[!0-9]*) continue ;; esac
        if kill -0 "$pid" 2>/dev/null; then kill -KILL "$pid" 2>/dev/null || true; fi
      done
    done
  fi
}

uninstall_bloodcp() {
  local -a extra_paths=()
  local -a purge_paths=(
    /etc/bloodcp
    /var/lib/bloodcp
    /var/lib/bloodcp-vm
    /var/log/bloodcp
    /etc/pki/tls/certs/bloodcp.crt
    /etc/pki/tls/private/bloodcp.key
  )
  local sandbox_custom=""
  local item=""
  while IFS= read -r item; do
    [ -n "$item" ] && sandbox_custom="$item"
  done < <(collect_sandbox_custom_path || true)
  while IFS= read -r item; do
    if [ -n "$item" ] && [ "$item" != "$sandbox_custom" ]; then
      extra_paths+=("$item")
    fi
  done < <(collect_extra_data_paths || true)
  if [ -n "$sandbox_custom" ]; then
    purge_paths+=("$sandbox_custom")
  fi
  if [ "${#extra_paths[@]}" -gt 0 ]; then
    purge_paths+=("${extra_paths[@]}")
  fi

  if [ "$PURGE" -eq 1 ]; then
    log "Uninstalling BloodCP (--purge: data/config will be deleted)"
  else
    log "Uninstalling BloodCP (keeping data/config)"
  fi
  if [ "$DRY_RUN" -eq 1 ]; then
    log "[dry-run] no changes will be made"
  fi

  if [ "$PURGE" -eq 1 ] && [ "$FORCE" -eq 0 ] && [ "$DRY_RUN" -eq 0 ]; then
    if [ ! -t 0 ]; then
      die "--purge requires interactive confirmation; rerun with --force to skip confirmation"
    fi
    printf '\nWARNING: --purge will permanently delete BloodCP data/config:\n' >&2
    for item in "${purge_paths[@]}"; do
      printf '  %s\n' "$item" >&2
    done
    printf "This cannot be undone. Type 'yes' to confirm: " >&2
    local reply=""
    read -r reply || true
    if [ "$reply" != "yes" ]; then
      die "purge cancelled; nothing was changed"
    fi
  fi

  # Stop managed Cloud Hypervisor microVMs before removing helpers/services.
  stop_managed_microvms

  # Stop and disable BloodCP services and Caddy (the reverse proxy).
  run_shell "systemctl disable --now bloodcp-web.service bloodcp-vm-ws.service caddy.service >/dev/null 2>&1 || true"
  run_shell "systemctl disable --now bloodcp-web bloodcp-vm-ws >/dev/null 2>&1 || true"
  run rm -f /etc/systemd/system/bloodcp-web.service /etc/systemd/system/bloodcp-vm-ws.service
  run_shell "systemctl daemon-reload >/dev/null 2>&1 || true"
  run_shell "systemctl reset-failed bloodcp-web.service bloodcp-vm-ws.service caddy.service >/dev/null 2>&1 || true"

  # Firewall: remove only the BloodCP Caddy TLS port; preserve other rules/ports.
  if command -v firewall-cmd >/dev/null 2>&1; then
    if systemctl is-active --quiet firewalld 2>/dev/null; then
      run_shell "firewall-cmd --permanent --remove-port=9443/tcp >/dev/null 2>&1 || true; firewall-cmd --reload >/dev/null 2>&1 || true"
    else
      run_shell "firewall-cmd --permanent --remove-port=9443/tcp >/dev/null 2>&1 || true"
    fi
  fi

  # Remove app deployment/config integration files (data dirs are handled below).
  run rm -f /etc/caddy/Caddyfile /etc/issue.d/99-bloodcp.issue /etc/logrotate.d/bloodcp /etc/pam.d/bloodcp
  run rm -f /usr/local/bin/bloodcp-web
  run_shell "rm -f /usr/local/libexec/bloodcp-*"
  run rm -rf /usr/local/share/bloodcp /usr/local/share/bloodcp-vm /usr/local/share/websockify
  run rm -rf /run/bloodcp-sandbox /run/bloodcp-term /run/bloodcp-vm

  # SELinux integration: remove fcontexts/ports/modules and relabel preserved data.
  if command -v semanage >/dev/null 2>&1; then
    local -a fcontexts=(
      /usr/local/bin/bloodcp-web
      /usr/local/libexec/bloodcp-auth /usr/local/libexec/bloodcp-term
      /usr/local/libexec/bloodcp-files /usr/local/libexec/bloodcp-shares
      /usr/local/libexec/bloodcp-backup /usr/local/libexec/bloodcp-report
      /usr/local/libexec/bloodcp-system /usr/local/libexec/bloodcp-selinux
      /usr/local/libexec/bloodcp-podman /usr/local/libexec/bloodcp-firewall
      /usr/local/libexec/bloodcp-vm /usr/local/libexec/bloodcp-sandbox
      '/var/lib/bloodcp(/.*)?'
      '/var/lib/bloodcp-vm(/.*)?'
      '/var/lib/bloodcp-vm/isos(/.*)?'
    )
    local p=""
    for p in "${fcontexts[@]}"; do
      run semanage fcontext -d "$p" >/dev/null 2>&1 || true
    done
    local -a pattern_paths=("${extra_paths[@]}")
    if [ -n "$sandbox_custom" ]; then
      pattern_paths+=("$sandbox_custom")
    fi
    for p in "${pattern_paths[@]}"; do
      local raw_pattern="${p}(/.*)?"
      local escaped_pattern="$raw_pattern"
      if command -v python3 >/dev/null 2>&1; then
        escaped_pattern="$(python3 -c 'import re,sys; print(re.escape(sys.argv[1]) + "(/.*)?")' "$p" 2>/dev/null || true)"
        [ -n "$escaped_pattern" ] || escaped_pattern="$raw_pattern"
      fi
      run semanage fcontext -d "$raw_pattern" >/dev/null 2>&1 || true
      if [ "$escaped_pattern" != "$raw_pattern" ]; then
        run semanage fcontext -d "$escaped_pattern" >/dev/null 2>&1 || true
      fi
    done
    run semanage port -d -p tcp 9091 >/dev/null 2>&1 || true
    run semanage port -d -p tcp 9443 >/dev/null 2>&1 || true
  fi
  if [ "$PURGE" -eq 0 ] && command -v restorecon >/dev/null 2>&1; then
    local p=""
    for p in /var/lib/bloodcp /etc/bloodcp /var/log/bloodcp; do
      if [ -e "$p" ]; then
        run restorecon -RF "$p" >/dev/null 2>&1 || true
      fi
    done
    if [ -n "$sandbox_custom" ] && [ -e "$sandbox_custom" ]; then
      # restorecon has no default rule for arbitrary custom paths; copy the
      # parent directory context so no orphan bloodcp_var_lib_t labels remain
      # after the BloodCP policy module is removed.
      if command -v chcon >/dev/null 2>&1; then
        run chcon -R --reference="$(dirname "$sandbox_custom")" "$sandbox_custom" >/dev/null 2>&1 || true
      fi
    fi
  fi
  if command -v semodule >/dev/null 2>&1; then
    # Remove companion modules before the base bloodcp module (they reference
    # bloodcp_t/attributes defined by bloodcp).
    for item in bloodcp_local bloodcp_systemd bloodcp_iouring bloodcp_virt bloodcp; do
      run semodule -r "$item" >/dev/null 2>&1 || true
    done
  fi

  if [ "$PURGE" -eq 1 ]; then
    for item in "${purge_paths[@]}"; do
      if [ -e "$item" ] || [ -L "$item" ]; then
        log "Purging ${item}"
        run rm -rf -- "$item"
      fi
    done
    log "BloodCP and its data/config have been purged."
  else
    log "BloodCP removed. Data/config preserved:"
    local p=""
    for p in /etc/bloodcp /var/lib/bloodcp /var/lib/bloodcp-vm /var/log/bloodcp \
             /etc/pki/tls/certs/bloodcp.crt /etc/pki/tls/private/bloodcp.key; do
      if [ -e "$p" ]; then log "  preserved: ${p}"; fi
    done
    for p in "${extra_paths[@]}"; do
      if [ -e "$p" ]; then log "  preserved: ${p}"; fi
    done
    if [ -n "$sandbox_custom" ] && [ -e "$sandbox_custom" ]; then
      log "  preserved: ${sandbox_custom}"
    fi
  fi
  log "Removed BloodCP services/binaries/web assets/Caddy config/firewall port/SELinux integration."
  log "OS packages and pinned tools (Caddy, Restic, Cloud Hypervisor, Podman, libvirt, Samba/NFS/iSCSI) were left installed."
}

if [ "$DRY_RUN" -eq 0 ] && [ "$(id -u)" -ne 0 ]; then
  die "run as root (sudo bash deploy/setup.sh)"
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
if [ "$UNINSTALL" -eq 1 ]; then
  uninstall_bloodcp
  exit 0
fi
[ -f "$REPO_DIR/web_server.blood" ] || die "cannot find BloodCP repository at $REPO_DIR"
[ -f "$REPO_DIR/deploy/Caddyfile" ] || die "missing $REPO_DIR/deploy/Caddyfile"

# ------------------------------------------------------------------ OS/arch --
. /etc/os-release
OS_ID="${ID:-unknown}"
OS_LIKE="${ID_LIKE:-}"
OS_NAME="${PRETTY_NAME:-$OS_ID}"
case "$OS_ID" in
  fedora) OS_FAMILY="fedora" ;;
  rhel|almalinux|rocky|centos|ol) OS_FAMILY="rhel" ;;
  *)
    case " $OS_LIKE " in
      *" rhel "*|*" centos "*|*" fedora "*)
        if printf '%s' " $OS_LIKE " | grep -q ' rhel\| centos'; then OS_FAMILY="rhel"; else OS_FAMILY="fedora"; fi ;;
      *) die "unsupported OS: $OS_ID ($OS_NAME); supported: Fedora and RHEL-family" ;;
    esac ;;
esac
log "OS: $OS_NAME (family: $OS_FAMILY)"

ARCH="$(uname -m)"
case "$ARCH" in
  x86_64|amd64)
    ARCH_NORM="x86_64"
    RESTIC_ARCH="amd64"
    RESTIC_SHA256="0ccd9fa7885074a24603b051e01bf9bd8b5e45d6a1791e9d9887e9e9372107f7"
    CH_ASSET="cloud-hypervisor-static"
    CH_SHA256="ce7133bf535ed5a4e2a63ea1f26025445a5b1241f73ddfb81ff2fbcb2e803a59"
    ;;
  aarch64|arm64)
    ARCH_NORM="aarch64"
    RESTIC_ARCH="arm64"
    RESTIC_SHA256="1188daded239bccb5952a01d2ad33e77a0d3dc34f9d9fc1e7fdda618d44938ef"
    CH_ASSET="cloud-hypervisor-static-aarch64"
    CH_SHA256="446de7552dacc83bc86d1137e7ffa7c2d204cdda4850eac4f2d2666d63c0f697"
    ;;
  *) die "unsupported architecture: $ARCH (supported: x86_64, aarch64)" ;;
esac
log "Architecture: $ARCH_NORM"

command -v dnf >/dev/null 2>&1 || die "dnf is required"

# --------------------------------------------------------------- packages ---
REQUIRED_PKGS=(
  curl tar bzip2 xz gzip openssl ca-certificates audit
  python3 python3-pip gcc make pam-devel libpwquality
  policycoreutils policycoreutils-python-utils selinux-policy-targeted checkpolicy libselinux-utils
  firewalld openssh-clients openssh-server util-linux shadow-utils sudo procps-ng iproute findutils grep gawk sed systemd
  dnf-plugins-core
  qemu-img libvirt libvirt-client libvirt-daemon-kvm python3-libvirt virt-install
  swtpm swtpm-tools guestfs-tools dosfstools mtools xorriso xfsprogs e2fsprogs
  samba samba-common-tools samba-client nfs-utils targetcli
  podman
)
OPTIONAL_PKGS=(qemu-kvm edk2-ovmf libguestfs-xfs target-restore container-selinux virtiofsd exfatprogs f2fs-tools ntfsprogs)

install_pkgs() {
  local pkgs=("$@")
  if [ "$DRY_RUN" -eq 1 ]; then
    log "[dry-run] dnf install -y ${pkgs[*]}"
  else
    dnf install -y --setopt=install_weak_deps=True "${pkgs[@]}"
  fi
}

log "Installing required OS packages"
install_pkgs "${REQUIRED_PKGS[@]}"

for pkg in "${OPTIONAL_PKGS[@]}"; do
  if rpm -q "$pkg" >/dev/null 2>&1; then
    continue
  fi
  if [ "$DRY_RUN" -eq 1 ]; then
    log "[dry-run] optional package: $pkg"
  elif dnf -q install -y "$pkg" >/dev/null 2>&1; then
    log "Installed optional package: $pkg"
  else
    warn "optional package unavailable: $pkg"
  fi
done

# ------------------------------------------------------------------ Caddy ---
if [ "$OS_FAMILY" = "fedora" ]; then
  log "Installing Caddy from Fedora native repositories"
  run dnf install -y caddy
else
  log "Enabling COPR @caddy/caddy and installing Caddy (RHEL-family)"
  run dnf copr enable -y @caddy/caddy
  run dnf install -y caddy
fi
run_shell "caddy version"

# ---------------------------------------------------- pinned external modules
TMPDIR="$(mktemp -d)"
trap 'rm -rf "$TMPDIR"' EXIT

install_restic() {
  if command -v restic >/dev/null 2>&1 && restic version 2>/dev/null | grep -q "restic ${RESTIC_VERSION}"; then
    log "Restic ${RESTIC_VERSION} already installed: $(command -v restic)"
    return
  fi
  local url="https://github.com/restic/restic/releases/download/v${RESTIC_VERSION}/restic_${RESTIC_VERSION}_linux_${RESTIC_ARCH}.bz2"
  log "Installing pinned Restic ${RESTIC_VERSION} (${RESTIC_ARCH}) to /usr/local/bin/restic"
  if [ "$DRY_RUN" -eq 1 ]; then
    log "[dry-run] download $url; verify sha256 ${RESTIC_SHA256}; install /usr/local/bin/restic"
    return
  fi
  curl -fsSL --retry 3 --connect-timeout 20 -o "$TMPDIR/restic.bz2" "$url"
  printf '%s  %s\n' "$RESTIC_SHA256" "$TMPDIR/restic.bz2" | sha256sum -c - >/dev/null
  bzip2 -dc "$TMPDIR/restic.bz2" > "$TMPDIR/restic"
  install -m 755 "$TMPDIR/restic" /usr/local/bin/restic
  restorecon -F /usr/local/bin/restic 2>/dev/null || true
  /usr/local/bin/restic version | grep -q "restic ${RESTIC_VERSION}" || die "Restic version check failed"
}

install_cloud_hypervisor() {
  if command -v cloud-hypervisor >/dev/null 2>&1 && cloud-hypervisor --version 2>/dev/null | grep -q "v${CLOUD_HYPERVISOR_VERSION}"; then
    log "Cloud Hypervisor v${CLOUD_HYPERVISOR_VERSION} already installed: $(command -v cloud-hypervisor)"
    return
  fi
  local url="https://github.com/cloud-hypervisor/cloud-hypervisor/releases/download/v${CLOUD_HYPERVISOR_VERSION}/${CH_ASSET}"
  log "Installing pinned Cloud Hypervisor v${CLOUD_HYPERVISOR_VERSION} (${CH_ASSET}) to /usr/local/bin/cloud-hypervisor"
  if [ "$DRY_RUN" -eq 1 ]; then
    log "[dry-run] download $url; verify sha256 ${CH_SHA256}; install /usr/local/bin/cloud-hypervisor"
    return
  fi
  curl -fsSL --retry 3 --connect-timeout 20 -o "$TMPDIR/cloud-hypervisor" "$url"
  printf '%s  %s\n' "$CH_SHA256" "$TMPDIR/cloud-hypervisor" | sha256sum -c - >/dev/null
  install -m 755 "$TMPDIR/cloud-hypervisor" /usr/local/bin/cloud-hypervisor
  restorecon -F /usr/local/bin/cloud-hypervisor 2>/dev/null || true
  /usr/local/bin/cloud-hypervisor --version | grep -q "v${CLOUD_HYPERVISOR_VERSION}" || die "Cloud Hypervisor version check failed"
}

install_restic
install_cloud_hypervisor

# ------------------------------------------------------------ BloodCP deploy
if [ "$SKIP_BLOODCP" -eq 0 ]; then
  log "Building/deploying BloodCP helpers and web assets"

  if [ ! -x "$REPO_DIR/bloodcp-web" ]; then
    if command -v blood >/dev/null 2>&1; then
      log "bloodcp-web binary missing; building with blood"
      run blood build bloodcpweb.main -o "$REPO_DIR/bloodcp-web"
    else
      die "missing prebuilt $REPO_DIR/bloodcp-web and blood compiler not found in PATH"
    fi
  fi

  if [ "$DRY_RUN" -eq 1 ]; then
    log "[dry-run] compile C helpers with gcc (auth -lpam, term/files/shares/firewall/backup/podman/sandbox/report/system/vm/selinux)"
  else
    compile() {
      local src="$1" out="$2"; shift 2
      gcc -O2 -Wall -Wextra -o "$TMPDIR/$out" "$REPO_DIR/$src" "$@"
    }
    compile auth/bloodcp-auth.c bloodcp-auth -lpam
    compile term/bloodcp-term.c bloodcp-term
    compile files/bloodcp-files.c bloodcp-files
    compile shares/bloodcp-shares.c bloodcp-shares
    compile firewall/bloodcp-firewall.c bloodcp-firewall
    compile backup/bloodcp-backup.c bloodcp-backup
    compile containers/bloodcp-podman.c bloodcp-podman
    compile sandbox/bloodcp-sandbox.c bloodcp-sandbox
    compile report/bloodcp-report.c bloodcp-report
    compile system/bloodcp-system.c bloodcp-system
    compile vm/bloodcp-vm.c bloodcp-vm
    compile selinux/bloodcp-selinux.c bloodcp-selinux
  fi

  # Directories (preserve existing state).
  run install -d -m 750 /var/log/bloodcp /var/lib/bloodcp
  run_shell "[ -e /var/log/bloodcp/audit.log ] || install -m 600 -o root -g root /dev/null /var/log/bloodcp/audit.log"
  run chmod 600 /var/log/bloodcp/audit.log
  run restorecon -RF /var/log/bloodcp
  run install -d -m 700 /var/lib/bloodcp/branding /var/lib/bloodcp/shares /var/lib/bloodcp/restore
  run install -d -m 700 /var/lib/bloodcp/backup /var/lib/bloodcp/backup/keys /var/lib/bloodcp/backup/credentials /var/lib/bloodcp/backup/locks /var/lib/bloodcp/backup/logs
  run install -d -m 700 /var/lib/bloodcp/report /var/lib/bloodcp/report/files /var/lib/bloodcp/report/logs /var/lib/bloodcp/report/locks
  run install -d -m 700 /var/lib/bloodcp/sandbox /var/lib/bloodcp/sandbox/logs /var/lib/bloodcp/sandbox/templates /var/lib/bloodcp/sandbox/vms
  run install -d -m 755 /var/lib/bloodcp-vm
  QEMU_USER="qemu"; QEMU_GROUP="qemu"
  if ! getent passwd qemu >/dev/null 2>&1; then QEMU_USER="root"; fi
  if ! getent group qemu >/dev/null 2>&1; then QEMU_GROUP="root"; fi
  run install -d -m 750 -o "$QEMU_USER" -g "$QEMU_GROUP" /var/lib/bloodcp-vm/vms
  run install -d -m 755 -o "$QEMU_USER" -g "$QEMU_GROUP" /var/lib/bloodcp-vm/isos
  run install -d -m 755 /etc/bloodcp

  # Binaries and helpers.
  run install -m 755 "$REPO_DIR/bloodcp-web" /usr/local/bin/bloodcp-web
  for helper in auth term files shares firewall backup podman sandbox report system vm selinux; do
    if [ "$DRY_RUN" -eq 1 ]; then
      log "[dry-run] install /usr/local/libexec/bloodcp-$helper"
    else
      install -m 755 "$TMPDIR/bloodcp-$helper" "/usr/local/libexec/bloodcp-$helper"
    fi
  done
  for py in backup/bloodcp-backup.py shares/bloodcp-shares.py sandbox/bloodcp-sandbox.py system/bloodcp-system.py vm/bloodcp-vm.py report/bloodcp-report.py; do
    run install -m 644 "$REPO_DIR/$py" "/usr/local/libexec/$(basename "$py")"
  done

  # Web assets and VM console noVNC assets (root-owned, usr_t labels).
  run install -d -m 755 /usr/local/share/bloodcp/web
  run cp -R "$REPO_DIR/web/." /usr/local/share/bloodcp/web/
  run install -d -m 755 /usr/local/share/bloodcp-vm
  run cp -R "$REPO_DIR/vm/novnc" /usr/local/share/bloodcp-vm/
  if [ "$DRY_RUN" -eq 0 ]; then
    chown -R root:root /usr/local/share/bloodcp /usr/local/share/bloodcp-vm
    chmod -R u=rwX,go=rX /usr/local/share/bloodcp /usr/local/share/bloodcp-vm
    restorecon -RF /usr/local/share/bloodcp /usr/local/share/bloodcp-vm 2>/dev/null || true
  else
    log "[dry-run] chown/chmod/restorecon /usr/local/share/bloodcp /usr/local/share/bloodcp-vm"
  fi

  # Pinned websockify for the VM console proxy.
  if PYTHONPATH=/usr/local/share/websockify python3 -c 'import websockify' >/dev/null 2>&1; then
    log "websockify already available under /usr/local/share/websockify"
  else
    log "Installing websockify ${WEBSOCKIFY_VERSION} into /usr/local/share/websockify"
    if [ "$DRY_RUN" -eq 1 ]; then
      log "[dry-run] python3 -m pip install --target /usr/local/share/websockify websockify==${WEBSOCKIFY_VERSION}"
    else
      install -d -m 755 /usr/local/share/websockify
      python3 -m pip install --no-cache-dir --disable-pip-version-check --target /usr/local/share/websockify "websockify==${WEBSOCKIFY_VERSION}"
    fi
  fi

  # Config files (preserve existing policy, storage registry and certificates).
  if [ ! -f /etc/bloodcp/policy.json ]; then
    run install -m 644 "$REPO_DIR/policy.example.json" /etc/bloodcp/policy.json
  fi
  if [ ! -f /etc/bloodcp/storage.json ]; then
    if [ "$DRY_RUN" -eq 1 ]; then
      log "[dry-run] write default /etc/bloodcp/storage.json"
    else
      cat > /etc/bloodcp/storage.json <<'JSON'
{
  "version": 1,
  "locations": [
    {
      "path": "/var/lib/bloodcp-vm/vms",
      "role": "vms"
    },
    {
      "path": "/var/lib/bloodcp-vm/isos",
      "role": "isos"
    }
  ]
}
JSON
      chmod 640 /etc/bloodcp/storage.json
    fi
  fi
  if [ ! -f /etc/bloodcp/disallowed-users ]; then
    run_shell "printf 'root\n' > /etc/bloodcp/disallowed-users && chmod 644 /etc/bloodcp/disallowed-users"
  fi
  run install -m 644 "$REPO_DIR/deploy/pam.d-bloodcp" /etc/pam.d/bloodcp

  # TLS certificate: preserve existing BloodCP cert/key; generate a self-signed
  # one with hostname/IP SANs when missing.
  HOST_FQDN="$(hostname -f 2>/dev/null || hostname || echo localhost)"
  PRIMARY_IP="$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src") {print $(i+1); exit}}' || true)"
  if [ -z "$PRIMARY_IP" ]; then
    PRIMARY_IP="$(hostname -I 2>/dev/null | awk '{print $1}' || true)"
  fi
  if [ -z "$PRIMARY_IP" ]; then PRIMARY_IP="127.0.0.1"; fi
  if [ ! -f /etc/pki/tls/certs/bloodcp.crt ] || [ ! -f /etc/pki/tls/private/bloodcp.key ]; then
    log "Generating self-signed BloodCP TLS certificate for ${HOST_FQDN} / ${PRIMARY_IP}"
    if [ "$DRY_RUN" -eq 1 ]; then
      log "[dry-run] openssl req -x509 ... /etc/pki/tls/certs/bloodcp.crt /etc/pki/tls/private/bloodcp.key"
    else
      install -d -m 755 /etc/pki/tls/certs /etc/pki/tls/private
      openssl req -x509 -newkey rsa:2048 -nodes -sha256 -days 825 \
        -subj "/CN=${HOST_FQDN}" \
        -addext "subjectAltName=DNS:${HOST_FQDN},DNS:localhost,IP:${PRIMARY_IP},IP:127.0.0.1" \
        -keyout /etc/pki/tls/private/bloodcp.key \
        -out /etc/pki/tls/certs/bloodcp.crt >/dev/null 2>&1
      chmod 644 /etc/pki/tls/certs/bloodcp.crt
      chmod 600 /etc/pki/tls/private/bloodcp.key
    fi
  fi
  CERT_GROUP="caddy"
  if ! getent group caddy >/dev/null 2>&1; then
    CERT_GROUP="root"
    warn "caddy group not found; TLS key stays root-only"
  fi
  if [ "$DRY_RUN" -eq 0 ]; then
    chgrp "$CERT_GROUP" /etc/pki/tls/private/bloodcp.key
    chmod 640 /etc/pki/tls/private/bloodcp.key
    restorecon -F /etc/pki/tls/private/bloodcp.key /etc/pki/tls/certs/bloodcp.crt 2>/dev/null || true
  else
    log "[dry-run] chgrp $CERT_GROUP /etc/pki/tls/private/bloodcp.key; chmod 640"
  fi

  # Caddy config, systemd units, logrotate.
  run install -m 644 "$REPO_DIR/deploy/Caddyfile" /etc/caddy/Caddyfile
  run install -m 644 "$REPO_DIR/deploy/bloodcp-web.service" /etc/systemd/system/bloodcp-web.service
  run install -m 644 "$REPO_DIR/deploy/bloodcp-vm-ws.service" /etc/systemd/system/bloodcp-vm-ws.service
  run install -m 644 "$REPO_DIR/deploy/logrotate-bloodcp" /etc/logrotate.d/bloodcp
  run restorecon -F /etc/caddy/Caddyfile 2>/dev/null || true
  run_shell "systemctl daemon-reload"

  # TTY login banner (issue.d is read by agetty on Fedora/RHEL).
  run install -d -m 755 /etc/issue.d
  if [ "$DRY_RUN" -eq 1 ]; then
    log "[dry-run] write /etc/issue.d/99-bloodcp.issue with https://${PRIMARY_IP}:9443 and https://${HOST_FQDN}:9443"
  else
    cat > /etc/issue.d/99-bloodcp.issue <<EOF
BloodCP web console: https://${PRIMARY_IP}:9443  (https://${HOST_FQDN}:9443)
EOF
    chmod 644 /etc/issue.d/99-bloodcp.issue
    restorecon -F /etc/issue.d/99-bloodcp.issue 2>/dev/null || true
  fi

  # SELinux hardening: enforcing, required boolean, policy module + labels.
  if [ -f /etc/selinux/config ]; then
    run_shell "sed -i 's/^SELINUX=.*/SELINUX=enforcing/' /etc/selinux/config"
  fi
  if command -v getenforce >/dev/null 2>&1; then
    CURRENT_SELINUX="$(getenforce 2>/dev/null || echo Disabled)"
    if [ "$CURRENT_SELINUX" = "Permissive" ]; then
      run setenforce 1
    elif [ "$CURRENT_SELINUX" = "Disabled" ]; then
      warn "SELinux is disabled in the running kernel; reboot after setup to enforce it"
    fi
  fi
  run setsebool -P httpd_can_network_connect on
  run bash "$REPO_DIR/selinux/install.sh"

  # Legacy nginx must not hold :9443.
  if systemctl list-unit-files nginx.service >/dev/null 2>&1; then
    run_shell "systemctl disable --now nginx >/dev/null 2>&1 || true"
  fi

  # Firewall hardening: publish only Caddy TLS (9443); backend 9091 is loopback.
  if systemctl list-unit-files firewalld.service >/dev/null 2>&1; then
    run systemctl enable --now firewalld
    run firewall-cmd --permanent --add-port=9443/tcp
    run_shell "firewall-cmd --permanent --remove-port=9091/tcp >/dev/null 2>&1 || true"
    run firewall-cmd --reload
  fi

  # Enable and start required services (skip units absent on the distro).
  # Batch units into a single systemctl call per group: enabling many units
  # one-by-one triggers one systemd manager reload per unit. On images where
  # cups.service is active and Wants=foomaticrip-upgrade.service, every reload
  # re-runs that one-shot and a fast run can hit its start rate limit.
  CORE_UNITS=()
  LIBVIRT_UNITS=()
  add_unit() {
    local unit="$1" target="$2"
    if systemctl list-unit-files "$unit" 2>/dev/null | grep "^${unit}[[:space:]]" >/dev/null; then
      if [ "$target" = "libvirt" ]; then
        LIBVIRT_UNITS+=("$unit")
      else
        CORE_UNITS+=("$unit")
      fi
    else
      warn "unit not installed: $unit"
    fi
  }
  add_unit auditd.service core
  add_unit caddy.service core
  add_unit sshd.service core
  add_unit cockpit.socket core

  # Libvirt: modular daemons on EL10/Fedora, fallback to libvirtd.
  LIBVIRT_STARTED=0
  for unit in virtqemud.service virtnetworkd.service virtlogd.service virtnodedevd.service virtsecretd.service virtstoraged.service; do
    if systemctl list-unit-files "$unit" 2>/dev/null | grep "^${unit}[[:space:]]" >/dev/null; then
      LIBVIRT_UNITS+=("$unit")
      LIBVIRT_STARTED=1
    fi
  done
  # Modular libvirt daemons are socket-activated; enable their sockets too.
  for unit in virtqemud.socket virtqemud-ro.socket virtqemud-admin.socket \
              virtnetworkd.socket virtnetworkd-ro.socket virtnetworkd-admin.socket \
              virtlogd.socket virtlogd-admin.socket \
              virtnodedevd.socket virtnodedevd-ro.socket virtnodedevd-admin.socket \
              virtsecretd.socket virtstoraged.socket; do
    if systemctl list-unit-files "$unit" 2>/dev/null | grep "^${unit}[[:space:]]" >/dev/null; then
      LIBVIRT_UNITS+=("$unit")
    fi
  done
  if [ "$LIBVIRT_STARTED" -eq 0 ]; then
    add_unit libvirtd.service core
  fi

  add_unit smb.service core
  add_unit nfs-server.service core
  add_unit target.service core
  add_unit bloodcp-vm-ws.service core
  add_unit bloodcp-web.service core

  if [ "${#CORE_UNITS[@]}" -gt 0 ]; then
    run systemctl enable --now "${CORE_UNITS[@]}"
  fi
  if [ "${#LIBVIRT_UNITS[@]}" -gt 0 ]; then
    run systemctl enable --now "${LIBVIRT_UNITS[@]}" || true
  fi
  run systemctl restart caddy.service

  # foomaticrip-upgrade.service (cups-filters one-shot) is pulled in by the
  # active cups.service on daemon reload. Clear a start-limit failure if one
  # was already recorded so Overview does not keep showing a false failure.
  if systemctl list-unit-files foomaticrip-upgrade.service >/dev/null 2>&1 && systemctl is-failed foomaticrip-upgrade.service >/dev/null 2>&1; then
    warn "foomaticrip-upgrade.service failed (cups-filters one-shot); clearing failed state"
    run systemctl reset-failed foomaticrip-upgrade.service || true
  fi

  # mcelog does not support some AMD families; clear its failed state if it
  # failed during first boot so systemd/Overview do not keep reporting it.
  if systemctl list-unit-files mcelog.service >/dev/null 2>&1 && systemctl is-failed mcelog.service >/dev/null 2>&1; then
    warn "mcelog.service failed (unsupported CPU?); disabling and clearing failed state"
    run systemctl disable --now mcelog.service || true
    run systemctl reset-failed mcelog.service || true
  fi
else
  log "Skipping BloodCP deployment (--skip-bloodcp)"
fi

# --------------------------------------------------------------- final check
DRY_NOTE=""
if [ "$DRY_RUN" -eq 1 ]; then DRY_NOTE=" (dry-run: no changes made)"; fi

log "Setup complete${DRY_NOTE}"
log "Summary:"
log "  Caddy:            $(command -v caddy || echo missing)"
log "  Restic:           $(command -v restic || echo missing) (pinned ${RESTIC_VERSION})"
log "  Cloud Hypervisor: $(command -v cloud-hypervisor || echo missing) (pinned v${CLOUD_HYPERVISOR_VERSION})"
log "  Podman:           $(command -v podman || echo missing)"
if [ "$SKIP_BLOODCP" -eq 0 ]; then
  log "  BloodCP web:      https://${PRIMARY_IP:-<host>}:9443 (also https://${HOST_FQDN:-hostname}:9443)"
fi

# Explicit end-of-setup reminder when hardware virtualization is unavailable.
KVM_OK=0
if [ -e /dev/kvm ]; then
  KVM_OK=1
fi
CPU_VIRT=0
if grep -Eq 'vmx|svm' /proc/cpuinfo 2>/dev/null; then
  CPU_VIRT=1
fi
if [ "$KVM_OK" -eq 0 ] || [ "$CPU_VIRT" -eq 0 ]; then
  printf '\n'
  printf '========================================================================\n'
  printf ' ACTION REQUIRED: hardware virtualization is not enabled/available.\n'
  printf ' Virtual Machines and Sandbox / MicroVM need KVM + /dev/kvm.\n'
  if [ "$CPU_VIRT" -eq 0 ]; then
    printf ' - Enable Intel VT-x or AMD-V/SVM in the BIOS/UEFI firmware.\n'
  fi
  printf ' - Save, reboot, and verify /dev/kvm and "grep -E vmx|svm /proc/cpuinfo".\n'
  printf '========================================================================\n'
fi
if command -v getenforce >/dev/null 2>&1 && [ "$(getenforce 2>/dev/null || true)" = "Disabled" ]; then
  printf '\nACTION REQUIRED: SELinux is disabled in the running kernel; reboot to apply permissive/enforcing config.\n'
fi
