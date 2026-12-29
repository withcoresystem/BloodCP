# Third-party notices

BloodCP itself is licensed under the MIT License (see `LICENSE`). This file
lists third-party components, references and external tools used by BloodCP.
License texts for bundled components are in `licenses/`; component source files
remain under `src/`.

## Bundled / vendored components

| Component | Version / source | License | Where |
| --- | --- | --- | --- |
| **Tabler Icons** | https://github.com/tabler/tabler-icons | MIT | `src/web/favicon.svg` derived from the "droplet-cog" icon and recolored red. License: `licenses/Tabler-Icons-LICENSE.txt` |
| **xterm.js** (`@xterm/xterm`) | 6.0.0 — https://github.com/xtermjs/xterm.js | MIT | `src/web/vendor/xterm.js`, `src/web/vendor/xterm.css`; license copies in `src/web/vendor/LICENSE.xterm` and `licenses/xterm.js-LICENSE` |
| **xterm-addon-fit** (`@xterm/addon-fit`) | 0.11.0 — https://github.com/xtermjs/xterm.js | MIT | `src/web/vendor/addon-fit.js`; license copies in `src/web/vendor/LICENSE.addon-fit` and `licenses/xterm-addon-fit-LICENSE` |
| **noVNC** | 1.7.0 — https://github.com/novnc/noVNC | MPL-2.0 (core); bundled HTML/CSS/fonts/images under their respective licenses | `src/vm/novnc/` (VM console assets served at `/vm-console/`); `licenses/noVNC-LICENSE.txt` and `licenses/MPL-2.0.txt` |
| **pako** (vendored inside noVNC) | https://github.com/nodeca/pako | MIT | `src/vm/novnc/vendor/pako/`; `licenses/pako-LICENSE` |
| **v-EMU-modified noVNC bridge** | derived from https://github.com/withcoresystem/v-EMU | GPL-3.0-or-later for the v-EMU bridge portion | Small `app/ui.js` bridge (`window.vemuUI`, `vemuSetResize`, `vemuSetShowDot`, `vemuReconnect`, `vemuCancelReconnect`) used by BloodCP's native console toolbar; `licenses/GPL-3.0-or-later.txt` |

## References / non-vendored projects

| Project | Source | License | Use |
| --- | --- | --- | --- |
| **Cockpit** | https://github.com/cockpit-project/cockpit | LGPL-2.1-or-later | Reference for D-Bus NetworkManager/UDisks2/AccountsService integration and PAM/PTY terminal approach. No Cockpit source is vendored. License text: `licenses/LGPL-2.1-or-later.txt` |
| **v-EMU** | https://github.com/withcoresystem/v-EMU | GPL-3.0-or-later | Read-only reference for VM storage roles (`vms`/`isos`), qcow2 `chain.json` v2 snapshot model, QEMU ownership/SELinux label repair, and compact noVNC console behavior. No v-EMU daemon/package is invoked or modified. License text: `licenses/GPL-3.0-or-later.txt` |
| **Blood** | https://github.com/anomalyco/blood | See upstream | Language/runtime and HTTP stack used to build `src/bloodcp-web` (`package.blood`, `package.lock`). |

## External tools installed at runtime (not bundled in this release)

The setup script installs or uses OS packages and upstream binaries from their
official repositories/releases; their licenses remain with their respective
projects:

- **Caddy** (https://github.com/caddyserver/caddy) — Apache-2.0
- **Restic** 0.20.0 (https://github.com/restic/restic) — BSD-2-Clause
- **Cloud Hypervisor** v55.0 (https://github.com/cloud-hypervisor/cloud-hypervisor) — Apache-2.0 / BSD-3-Clause (see upstream)
- **Podman** (https://github.com/containers/podman) — Apache-2.0
- **libvirt** (https://libvirt.org) — LGPL-2.1-or-later; **QEMU** — GPL-2.0 (see upstream)
- **Samba** (https://www.samba.org) — GPL-3.0-or-later; **nfs-utils**, **targetcli** and filesystem tools — upstream licenses
- **websockify** 0.13.0 (https://github.com/novnc/websockify) — LGPL-3.0-or-later (installed under `/usr/local/share/websockify` by setup)
- **firewalld**, **UDisks2**, **NetworkManager**, **SELinux userspace/policy**, **auditd**, **systemd** and other base OS components — upstream distribution licenses

Copies of the license texts retained with vendored components are under
`licenses/` and `src/web/vendor/`, `src/vm/novnc/`.
