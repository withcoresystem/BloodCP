# BloodCP 0.2.0 — Release Notes

Release date: 2026-12-31

BloodCP 0.2.0 is the second public release of the single-node Linux web
console, now built with **Blood 0.0.28** and shipping a new **hybrid
Classic / Desktop UI**. It keeps all 0.1.0 server-management features and adds
a modern desktop workspace where each section runs in its own window.

## Highlights

### Hybrid Classic / Desktop UI

- **Desktop mode is now the default** for new/clean accounts; **Classic mode**
  remains available for users who prefer the original sidebar workspace.
- The **login screen is unchanged**.
- Workspace mode is selected per user in **Settings → Interface**:
  - `Desktop — dock and windows (default)`
  - `Classic — sidebar navigation`
- Saving a new mode stores it in `/var/lib/bloodcp/ui-prefs.json` (CSRF-
  protected `POST /api/ui-pref`, audited as `ui_mode`) and **signs the user
  out** instead of reloading in place; the next sign-in opens the chosen mode.
  The Interface card is available to non-admin users for their own account;
  other settings remain admin-only.
- Viewports below 960 px fall back to Classic automatically.

### Desktop shell

- Top bar: BloodCP brand/hostname, **Applications** launcher (`Ctrl+K`),
  clock with date in **`DD-MMM-YYYY`** format (e.g. `31-Dec-2026 · 01:50 PM`),
  user chip, light/dark theme toggle and logout.
- Bottom dock with 15 app icons plus launcher, and a searchable app launcher.
- Window manager: one window per app; drag title bar, resize from 8 edges/
  corners, minimize/restore via dock, maximize/restore, close, focus/z-order,
  double-click titlebar to toggle maximize, responsive clamping to the stage.
- Wallpaper spans the whole desktop behind the dock; `BloodCP SERVER CONSOLE`
  watermark sits at the bottom-left edge.
- Overview opens **centered** on first login. Window geometry is remembered
  per user in `localStorage` (`bloodcp-desktop-layout:v2:<user>`).
- Existing pages are embedded via same-origin iframes (`?embed=1#page`) with
  classic chrome hidden, preserving all modals, APIs, elevation prompts and
  policy checks. Cross-page links open/focus the target window in the parent;
  theme changes propagate to all open windows; session expiry or mode changes
  inside a window signal the parent to return to login.
- Per-app default sizing:
  - **Virtual Machines:** `1320×740`, keeping the inventory table and
    right-hand Details/mini-console inspector balanced side by side.
  - **Terminal:** Desktop mode opens at **110 columns × 27 rows** with
    **14 px** font (Classic Terminal remains auto-fit at 13 px default);
    zoom `+/-` and Reset work, with separate Desktop font preference
    (`bloodcp-term-font-desktop`).

### Fixes and hardening

- **Terminal cleanup:** closing a Desktop Terminal window (or pagehide/tab
  close) now sends a keepalive `/api/terminal/close` request and the shell
  dispatches `pagehide` before removing any iframe. This fixes leaked terminal
  registrations that previously exhausted the intentional **3 concurrent
  terminal sessions per sign-in** limit after repeated open/close cycles.
  The 3-session cap remains enforced server-side (HTTP 429).
- **Blood 0.0.28 toolchain upgrade:** `package.blood` adds required
  `source: .Blood` on root `Grant` entries; `package.lock` refreshes the five
  locked dependencies (`html`, `http`, `schedule`, `tls`, `tls.io`) to tag
  `v0.0.28` / commit `c3b7430d145ebedb7248e0b92a86780d14c8c211`. No Blood
  source changes were required beyond the new UI-preference API; backend
  remains plain loopback HTTP behind Caddy TLS and does not link OpenSSL/AWS-LC.
- **UI preference API:** `GET/POST /api/ui-pref`, stored per user in
  `/var/lib/bloodcp/ui-prefs.json`, default `desktop`, audit event `ui_mode`.
- **Validation test:** added `ui_mode_valid` pure test; Blood suite is now
  **49/49**.
- Includes all 0.1.0 capabilities: uninstall (`--uninstall`, `--purge`,
  `--force`, `--dry-run`), Companion SELinux handling, Full relabel button,
  TOTP QR enrollment and session-scoped TOTP elevation reuse, create-container
  from image, microVM templates, Caddy TLS proxy, etc.

## Validated platforms

| OS | Version | Result |
| --- | --- | --- |
| Fedora Linux (Cloud Edition) | 45 | Fresh install, UI/API + reboot tests passed |
| AlmaLinux | 9.9 | Fresh install, Disabled→Enforcing relabel, functional tests, 0.2.0 Desktop/Classic UI + uninstall/reinstall passed |
| AlmaLinux | 10.3 | Fresh install + functional tests; 0.2.0 Desktop UI, VM/microVM and Terminal tests passed |
| Rocky Linux | 10.3 | Fresh install + persistence tests passed |

## Verification summary

- `blood check` ok; `blood lint` 0 findings; `blood test` **49/49** passed.
- Prebuilt binary `src/bloodcp-web` (Blood 0.0.28):
  md5 `59136c528ce66c66f872959eded05a31`, sha256
  `549b9f604c8bceaab81ae1fdad2bbb01d7c7e9b0f2d7bde8fa0ed28ba944ef48`.
- SELinux **Enforcing** with **0 BloodCP AVCs** on tested hosts; firewall
  exposes `9443/tcp` plus pre-existing base rules preserved.
- Desktop UI headless Chrome validation (1440×900):
  - Default clean login enters Desktop; Settings → Interface switch to
    Classic saves and signs out; next login enters Classic; switching back to
    Desktop works via the same save/logout flow.
  - All 15 app windows opened successfully; drag/resize/minimize/restore/
    maximize/close/focus verified; Overview centered; layout survived reload;
    theme dark↔light synced into iframe; 0 application JS exceptions.
  - Virtual Machines default `1320×740` with two-column workspace and visible
    mini console/inspector; wallpaper behind dock; `SERVER CONSOLE` text;
    clock format `DD-MMM-YYYY`.
  - Desktop Terminal opened at `110 × 27`, `14px`; backend helper confirmed
    dimensions `110 27`; 5 open/close window cycles reconnected each time
    without hitting the 3-session limit; no leftover terminal processes.
- Uninstall/`--purge`/fresh install from the public `setup.sh` verified on
  AlmaLinux 9.9 (`.162`); unrelated services/data preserved.

## Upgrade notes (from 0.1.0)

- **Default workspace mode is now Desktop.** Existing users with no saved
  preference will enter Desktop after upgrading; users who explicitly saved
  Classic keep Classic. Change mode in **Settings → Interface** (save signs
  you out).
- **Blood 0.0.28 is required to rebuild from source**; the release includes a
  prebuilt `src/bloodcp-web` binary so installation does not require the Blood
  toolchain. Package locks are updated accordingly.
- `setup.sh` upgrade over an existing 0.1.0 installation updates web assets
  and the binary while preserving data/configuration; normal uninstall keeps
  data, `--purge` deletes it (with confirmation or `--force`).
- The 3-concurrent-terminal-per-sign-in limit remains; closing terminals and
  Desktop windows now reliably releases slots.

## Notes

- Default TLS is a self-signed certificate generated during setup; replace it
  with your own certificate/key before/after install if needed.
- OS packages and pinned external tools (Caddy, Restic, Cloud Hypervisor,
  Podman, libvirt, Samba/NFS/iSCSI) remain installed after uninstall.
- Desktop mode requires a modern browser at ≥960 px width; Classic is used
  automatically below that.
- Single-node design; no clustering or multi-node federation.
