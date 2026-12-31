# BloodCP

**Version 0.2.0** · Single-node Linux server web console · MIT License

![BloodCP Desktop mode — dock, windows, Virtual Machines and Sandbox / MicroVM](docs/hero-desktop.webp)

BloodCP is a single-node, browser-based Linux server console — a lightweight,
self-hosted alternative to Cockpit — for managing one Fedora or RHEL-family
machine from a modern web UI. The backend is a small [Blood](https://github.com/anomalyco/blood)
0.0.28 HTTP server on loopback `:9091`; the frontend is dependency-free
HTML/CSS/JS with vendored xterm.js/noVNC assets. Caddy terminates HTTPS on
`:9443`.

Version **0.2.0** introduces a **hybrid Classic / Desktop UI**:

- **Desktop mode (default):** a modern desktop shell with a top bar, dock,
  launcher and resizable/draggable windows. Each section opens as its own
  window; layout is remembered per user.
- **Classic mode:** the original sidebar console, preserved for users who
  prefer an enterprise-style single-page workspace and for smaller screens.

The login screen is unchanged. Users choose their workspace mode in
**Settings → Interface**; saving a new mode signs the user out so the choice is
applied cleanly at the next sign-in. The preference is stored per account in
`/var/lib/bloodcp/ui-prefs.json`.

The application runs under a confined SELinux domain (`bloodcp_t`) and invokes
small, purpose-built helpers (`bloodcp-*`) for privileged system work. Every
sensitive action is checked by a local policy, can require administrator
elevation (PAM + optional TOTP), and is recorded in an audit log.

## What BloodCP does

| Area | Capabilities |
| --- | --- |
| **Workspace** | Hybrid **Desktop** (dock, launcher, separate windows, drag/resize/minimize/maximize/restore/close, remembered layout) and **Classic** (sidebar) modes; per-user setting in Settings → Interface |
| **Overview** | CPU/memory/root filesystem/uptime cards, filesystems, load, service counts, network/firewall/SELinux summary |
| **Services** | Filter/sort systemd units; Start / Stop / Restart / Enable / Disable through systemd D-Bus |
| **Logs & Audit** | systemd journal (system or kernel, follow/filter) and JSON-lines BloodCP security/action audit trail |
| **Terminal** | Per-session PTY shell as the signed-in user; Desktop mode defaults to **110 × 27** at **14 px**, Classic mode auto-fits |
| **Files & Shares** | File browser, text editing, uploads/downloads, SMB/CIFS, NFS and iSCSI target management |
| **Backup & Recovery** | Restic repositories (local, SFTP, S3/S3-compatible), rules, schedules, snapshots, restore, check, logs |
| **Containers** | Rootful Podman containers, pods, images, image search/pull, create container from image, logs and lifecycle |
| **Virtual Machines** | KVM/QEMU via libvirt: create/import, snapshots, clones, storage roles, networks, hardware, USB, firmware, noVNC console; Desktop window defaults to `1320×740` for a balanced two-column workspace |
| **Sandbox / MicroVM** | Cloud Hypervisor microVMs, latest-stable OS templates (Cirros, OpenWrt, Alpine, Debian, Fedora Cloud), serial console, counters, resize |
| **Storage** | UDisks2 block devices, mount/unmount, filesystems, swap, partitions, LVM2 and MDRAID creation |
| **Network** | Wired NetworkManager devices/connections, Ethernet/bridge/bond/VLAN editing and port management |
| **Firewall** | firewalld zones, services, ports, rich rules, default zone and service state |
| **SELinux** | Mode (Enforcing/Permissive), booleans, policy modules, recent AVCs, targeted `restorecon` and full-system next-boot relabel |
| **Users** | Local accounts, groups, passwords, lock/unlock, SMB users, logind sessions, PAM password policy, TOTP enrollment with QR code |
| **Settings** | Interface mode (Desktop/Classic), session/UI defaults, branding, update check, power controls, Report & Notification (PDF reports, schedules, SMTP/OAuth2 email) |

## System architecture

```text
                        Browser (HTTPS :9443)
                                 │
                            ┌────▼─────┐
                            │  Caddy   │  TLS 1.2/1.3, security headers,
                            │ :9443    │  /api no-store, forward_auth for
                            └────┬─────┘  /vm-console/
                                 │ HTTP (loopback)
                            ┌────▼──────────────┐
                            │ bloodcp-web       │  Blood 0.0.28 HTTP server (:9091)
                            │ SELinux bloodcp_t │  Classic SPA / Desktop shell + API
                            └────┬──────────────┘
                  ┌──────────────┼───────────────────────┐
                  │              │                       │
          ┌───────▼──────┐ ┌─────▼──────┐        ┌───────▼────────┐
          │ helper exes  │ │ D-Bus /    │        │ state/data dirs│
          │ auth, term,  │ │ systemctl, │        │ /etc/bloodcp   │
          │ files, vm,   │ │ journalctl │        │ /var/lib/...   │
          │ sandbox, ... │ │ nmcli, ... │        │ /var/log/...   │
          └───────┬──────┘ └─────┬──────┘        └────────────────┘
                  │              │
      ┌───────────▼───┐  ┌───────▼───────────────────────────────┐
      │ systemd units │  │ libvirt/QEMU, Cloud Hypervisor,       │
      │ Caddy,        │  │ Podman, Samba, NFS, iSCSI, firewalld, │
      │ bloodcp-web,  │  │ UDisks2, NetworkManager, SELinux      │
      │ bloodcp-vm-ws │  └───────────────────────────────────────┘
      └───────────────┘
```

- **Backend:** `src/web_server.blood` (`bloodcpweb.main`) is a Blood 0.0.28
  HTTP server compiled to a Linux binary `src/bloodcp-web`. It serves the web
  assets from `/usr/local/share/bloodcp/web` and exposes the JSON API (including
  `/api/ui-pref` for per-user workspace mode).
- **Frontend:** `src/web/` (`index.html`, `app.js`, `styles.css`, `desktop.js`,
  `desktop.css`, vendored xterm.js). No CDN, no WASM build step, no external
  JavaScript requests.
  - **Desktop shell:** top bar, Applications launcher (`Ctrl+K`), clock with
    `DD-MMM-YYYY` date, user chip, theme toggle, logout, bottom dock with
    15 app icons, and a window manager (drag, 8-direction resize, minimize,
    maximize/restore, close, focus/z-order, double-click titlebar maximize,
    geometry persistence in `localStorage`).
  - Each window loads the existing page in a same-origin iframe with
    `?embed=1#page`; the classic sidebar/topbar is hidden via
    `html[data-embed="1"]`. Cross-page links open/focus the target window in
    the parent, theme changes propagate to iframes, and mode-change/session
    expiry messages are relayed back to the shell.
  - **Classic mode:** the original single-page sidebar console, unchanged for
    daily enterprise use.
  - Desktop mode automatically falls back to Classic below 960 px viewport
    width; the login screen is never changed.
- **Reverse proxy:** Caddy listens on `:9443` with TLS (`bloodcp.crt` /
  `bloodcp.key`), proxies API/UI to `127.0.0.1:9091`, and gates
  `/vm-console/*` with `forward_auth` against `/api/vm-console-auth`.
- **Helpers:** C launchers under `/usr/local/libexec/bloodcp-*` transition
  from `bloodcp_t` to `unconfined_service_t` for privileged work. Python
  helpers implement VM, Sandbox, Backup, Report, Shares and System/PAM logic.
- **SELinux:** optional policy modules (`bloodcp`, `bloodcp_virt`,
  `bloodcp_systemd`, `bloodcp_iouring`) confine `bloodcp-web` (`bloodcp_t`),
  label app files/ports/dirs, and allow only required operations.
- **Services:** `bloodcp-web.service` (backend), `bloodcp-vm-ws.service`
  (websockify noVNC gateway on loopback `:6081`), and `caddy.service`.
  Cockpit's `:9090` and existing OS services are left untouched.
- **Data locations:**
  - `/etc/bloodcp/` — policy, storage registry, PAM disallowed users
  - `/var/lib/bloodcp/` — settings, **per-user UI mode (`ui-prefs.json`)**,
    branding, PAM/TOTP state, shares, backup/report state & secrets, sandbox
    state, restore targets
  - `/var/lib/bloodcp-vm/` — managed VM chains (`vms/`) and ISOs (`isos/`)
  - `/var/log/bloodcp/audit.log` — JSON-lines audit trail (including
    `ui_mode` events)
  - `/etc/pki/tls/{certs,private}/bloodcp.{crt,key}` — TLS certificate/key

### Workspace mode preference

- `GET /api/ui-pref` returns `{ "ui_mode": "desktop" | "classic" }` for the
  signed-in account (default: `desktop`).
- `POST /api/ui-pref` is CSRF-protected, validates the value, persists it to
  `/var/lib/bloodcp/ui-prefs.json` and records a `ui_mode` audit event.
- Saving a new mode in **Settings → Interface** logs the user out instead of
  reloading in place; the next sign-in enters the selected mode. The setting is
  available to non-admin users for their own account; other settings remain
  administrator-only.

## System requirements, OS matrix & installation

### Requirements

- **Architecture:** x86_64 (tested); aarch64 paths exist in the installer and
  pinned download logic.
- **OS:** Fedora Linux or a RHEL-family distribution (RHEL, AlmaLinux, Rocky
  Linux, CentOS Stream) with `systemd` and `dnf`.
- **Privileges:** root / `sudo` for installation and system changes.
- **Hardware:** 2+ CPU cores, 2 GiB RAM minimum (4+ GiB recommended when
  running VMs/microVMs), 20+ GiB free disk; `/dev/kvm` plus Intel VT-x or AMD-V
  enabled for Virtual Machines and Sandbox / MicroVM.
- **Browser:** modern browser with iframe, `ResizeObserver` and pointer-event
  support for Desktop mode (same-origin iframes are embedded); Classic mode
  works on smaller screens.
- **Network:** outbound HTTPS during installation (OS packages, Caddy COPR on
  RHEL-family, Restic/Cloud Hypervisor from GitHub, websockify from PyPI if
  not already present). Inbound TCP `9443` for the web console.
- **Tools/services used:** Python 3, gcc/make, OpenSSL, PAM/libpwquality,
  SELinux policy tools, firewalld, NetworkManager, UDisks2, auditd, KVM/QEMU,
  libvirt, Podman, Samba, NFS utils, targetcli.

### Tested OS matrix

| OS | Version | Architecture | SELinux | Caddy source | Validation |
| --- | --- | --- | --- | --- | --- |
| Fedora Linux (Cloud Edition) | 45 | x86_64 | Enforcing | Fedora native repo | `setup.sh` fresh install, UI/API + reboot tests |
| AlmaLinux | 9.9 | x86_64 | Enforcing | COPR `@caddy/caddy` | Fresh install, Disabled→Enforcing relabel + functional tests; 0.2.0 Desktop/Classic UI and uninstall/install validation |
| AlmaLinux | 10.3 | x86_64 | Enforcing | COPR `@caddy/caddy` | Fresh install + functional tests; 0.2.0 Desktop UI, VMs/microVM and Terminal validation |
| Rocky Linux | 10.3 | x86_64 | Enforcing | COPR `@caddy/caddy` | Fresh install + reboot persistence tests |

RHEL / CentOS Stream 9/10 are expected to work via the same RHEL-family path
(`dnf`, COPR Caddy, systemd, SELinux targeted policy) but are not part of the
validated matrix above.

### Installation

```bash
# From the extracted release directory
sudo bash setup.sh

# Other modes
sudo bash setup.sh --dry-run       # show actions without changing the system
sudo bash setup.sh --skip-bloodcp  # install OS packages/modules + Caddy only
sudo bash setup.sh --help
```

The installer:

1. Installs required packages and optional filesystem/VM tools.
2. Installs Caddy (native on Fedora, COPR on RHEL-family).
3. Installs pinned **Restic 0.20.0** and **Cloud Hypervisor v55.0**.
4. Compiles/deploys BloodCP helpers, web assets, systemd units, PAM/logrotate
   files, Caddy config, TLS certificate (self-signed if absent), and TTY
   login banner.
5. Enables/configures firewalld (`9443/tcp` only added), SELinux Enforcing +
   BloodCP policy modules/labels, KVM/libvirt, Samba/NFS/iSCSI, Podman, and
   starts/enables the required services.
6. Warns at the end if hardware virtualization (KVM/vmx/svm) is unavailable.

Open **`https://<host>:9443`** (self-signed certificate warning on first use).
The login banner on the tty also prints the URL. Existing Cockpit on `:9090`
and unrelated services/data are preserved.

### Uninstall

```bash
# Remove BloodCP app/services; preserve data & configuration
sudo bash setup.sh --uninstall

# Remove BloodCP and permanently delete data/configuration (asks confirmation)
sudo bash setup.sh --uninstall --purge

# Purge without confirmation
sudo bash setup.sh --uninstall --purge --force
```

- Normal `--uninstall` removes services, binaries/helpers, web assets, systemd
  units, Caddy config, TTY banner, PAM/logrotate files, firewall `9443/tcp`,
  and BloodCP SELinux modules/fcontexts/ports. It preserves
  `/etc/bloodcp`, `/var/lib/bloodcp*`, `/var/log/bloodcp`, TLS cert/key,
  configured VM/sandbox storage, and local backup repositories.
- `--purge` additionally deletes those data/config paths, per-user
  `ui-prefs.json`, custom VM/sandbox storage locations and local backup
  repositories. It requires typing `yes` interactively, or `--force` in
  non-interactive use.
- OS packages and pinned tools (Caddy, Restic, Cloud Hypervisor, Podman,
  libvirt, Samba/NFS/iSCSI) are left installed for safety.

## Quickstart

1. Open `https://<host>:9443` and sign in with a local Linux account that is
   in an administrator group (default: `wheel` on RHEL-family; `sudo`/`wheel`
   as configured). Password authentication uses PAM. If TOTP is enabled for
   your account, entering a valid TOTP code at login allows later elevation in
   the same session without re-entering TOTP (password is still required; a
   changed TOTP secret, another admin account, or a new session asks for TOTP
   again).
2. On first sign-in the **Desktop** workspace opens with the Overview window
   centered. Use the bottom dock or the **Applications** launcher (`Ctrl+K`)
   to open sections as windows; drag title bars, resize from any edge/corner,
   minimize to the dock, maximize, close, or double-click a title bar to
   toggle maximize. Theme, layout and per-app geometry are remembered.
   - **Virtual Machines** opens at `1320×740` so its inventory and
     Details/mini-console inspector stay balanced side by side.
   - **Terminal** opens at **110 × 27** with **14 px** font in Desktop mode;
     use `+/-/Reset` to adjust or restore. Closing a terminal window releases
     its server-side session immediately.
3. To switch workspaces, open **Settings → Interface**, choose **Classic** or
   **Desktop**, and click **Save & sign out**. Sign in again to use the new
   mode. Classic mode keeps the original sidebar layout; on narrow viewports
   (`< 960 px`) Desktop falls back to Classic automatically.
4. Browse **Overview** for host health, then **Services**, **Logs**, and
   **Audit**. Privileged actions show an administrator elevation prompt.
   In **Settings → Advanced PAM settings**, enable TOTP for an account by
   scanning the QR code with an authenticator app and confirming a 6-digit
   code. Set password policy and session defaults here as well.
5. On **Containers**, use **Pull image** then click **Create container** on an
   image row (or **Run container** manually); manage logs/lifecycle from the
   container table. On **Virtual Machines** and **Sandbox / MicroVM**, create
   VMs or download lightweight OS templates and boot microVMs; use the
   in-browser consoles and Details/Counters/Logs views. On **Files & Shares**,
   manage files, SMB/NFS/iSCSI shares, and Restic backups (local/SFTP/S3). On
   **Settings → Report & Notification**, generate PDF reports and configure
   schedules/email.
6. On **SELinux**, inspect mode/modules/booleans/AVCs, use **Restore labels**
   for a targeted path, or **Full relabel** to set `SELINUX=enforcing` and
   schedule a complete next-boot filesystem relabel (`/.autorelabel`) with
   confirmation/elevation.

## Security

- **Transport:** Caddy terminates TLS 1.2/1.3 on `:9443`; the BloodCP backend
  binds to loopback `127.0.0.1:9091` by default. `BLOODCP_BIND` can be changed
  only explicitly (not recommended). Caddy sends `X-Content-Type-Options`,
  `X-Frame-Options SAMEORIGIN`, `Referrer-Policy`, `Permissions-Policy`,
  strips `Server`, and sets `Cache-Control: no-store` on `/api/*`.
  Desktop windows only embed same-origin BloodCP pages; no third-party
  content is loaded.
- **Authentication & sessions:** PAM password authentication through
  `bloodcp-auth`; optional RFC 6238 TOTP (SHA1, 6 digits, 30 s); HttpOnly,
  SameSite=Strict cookies with Secure mode behind HTTPS; CSRF tokens checked
  with constant-time comparison; login/elevation rate limiting and lockout.
- **Authorization:** Every mutation is matched against
  `/etc/bloodcp/policy.json` (`users/groups/units/actions/auth`). `admin`
  actions require a fresh administrator password (and TOTP unless the same
  session already verified TOTP for that account and the secret is
  unchanged). All allowed/denied actions are written to
  `/var/log/bloodcp/audit.log`. The personal UI-mode preference endpoint
  requires an authenticated session and CSRF token, and audits changes as
  `ui_mode`.
- **SELinux:** `bloodcp-web` runs as `bloodcp_t`; privileged helpers run via
  type transition to `unconfined_service_t`. Port labels (`9091`, `9443`),
  fcontexts, booleans (`httpd_can_network_connect`), and policy modules are
  installed by the setup script. Validate with `getenforce` and the SELinux
  page (0 recent AVCs on a healthy installation).
- **SELinux mode changes:** Switching Enforcing → Permissive only disables
  enforcement at runtime (policy remains loaded; denials are logged, not
  blocked). Disabling SELinux requires `SELINUX=disabled` in
  `/etc/selinux/config` and a reboot; on re-enable, use **Full relabel**
  (sets `SELINUX=enforcing` and `/.autorelabel`, then reboot) so files
  created while disabled are relabeled.
- **Least privilege & hardening:** helpers validate arguments and avoid
  shell execution; offline secrets (TOTP/restic/SMTP/OAuth) live in root-only
  files (`0600`); file uploads are capped and system paths protected;
  firewalld publishes only `9443/tcp` (pre-existing ports preserved);
  SELinux Enforcing with 0 AVCs is verified on the tested matrix.
- **Terminal isolation:** each signed-in session is capped at 3 concurrent
  terminal PTYs (HTTP 429 beyond that); closing a Terminal tab/window sends a
  keepalive close so slots are released. Desktop shell windows use same-origin
  iframes and clean up Terminal processes on close/logout.
- **Licensing & privacy:** no telemetry or third-party runtime requests; all
  UI libraries are local vendored assets.

## Release information & other notes

- **Version:** 0.2.0 — see [docs/RELEASE_NOTES.md](docs/RELEASE_NOTES.md)
  for changes since 0.1.0 (hybrid Desktop/Classic UI, Desktop default,
  Terminal 110×27/14 px, Blood 0.0.28, terminal cleanup fix).
- **License:** BloodCP is licensed under the [MIT License](LICENSE).
- **Third-party components:** see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)
  and the license texts under [licenses/](licenses/README.md).
- **Repository layout:**
  - `src/` — full source tree, modules, tests, web assets (`web/desktop.js`,
    `web/desktop.css`) and prebuilt `bloodcp-web` binary
  - `docs/` — `hero-desktop.webp` and release notes
  - `setup.sh` — public installer/uninstaller entry point (delegates to
    `src/deploy/setup.sh`)
  - `LICENSE`, `THIRD_PARTY_NOTICES.md`, `licenses/`
- **Build toolchain:** Blood **0.0.28** (`package.lock` pins commit
  `c3b7430d145ebedb7248e0b92a86780d14c8c211`, tag `v0.0.28`); the prebuilt
  `src/bloodcp-web` binary is included.
- **Testing:** release validation included fresh installs on Fedora 45,
  AlmaLinux 9.9/10.3 and Rocky Linux 10.3; Blood test suite passes **49/49**
  pure tests; `blood check` ok and `blood lint` 0 findings. Tested workflows
  include SELinux Enforcing 0 AVCs, Services/Logs, TOTP QR enrollment and
  session-scoped elevation, microVM templates/console, container creation
  from image, report PDF/backup, full relabel after Disabled SELinux, and
  uninstall/`--purge`/reinstall. 0.2.0 UI validation covered Desktop/Classic
  mode switching (save + logout + login), 15 app windows, drag/resize/minimize/
  maximize/close, layout persistence, theme sync, centered Overview, VM
  balanced default size, Terminal 110×27 at 14 px, repeated open/close
  terminal cycles without hitting the 3-session cap, and 0 application JS
  exceptions.
- **Notes:** single-node design; self-signed TLS by default (custom
  certificate/key can be supplied before install); OS packages and pinned
  tools remain after uninstall; custom share/container/VM configuration
  outside BloodCP-managed paths is not removed; `--purge` requires explicit
  confirmation or `--force`; SELinux disabled requires a reboot + relabel
  when re-enabled; Desktop mode requires a modern browser width ≥ 960 px
  (Classic fallback below that).
