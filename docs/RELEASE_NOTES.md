# BloodCP 0.1.0 — Release Notes

Release date: 2026-12-29

BloodCP 0.1.0 is the first public release of the single-node Linux web console
written in Blood 0.0.23. It packages the current web console, privileged
helpers, SELinux policy, installer and uninstaller together with the
prebuilt `bloodcp-web` binary.

## Highlights

- **Modern web console:** Overview, Services, Logs, Audit, Terminal, Files &
  Shares, Containers, Virtual Machines, Sandbox / MicroVM, Storage, Network,
  Firewall, SELinux, Users, Settings and Report & Notification.
- **Caddy TLS reverse proxy:** HTTPS on `:9443`, backend loopback `:9091`,
  security headers, `/api/*` `no-store`, `/vm-console/` authentication gate.
- **KVM/QEMU/libvirt VMs:** qcow2 chain storage, snapshots, clones, storage
  roles, networks, UEFI/BIOS, USB passthrough, noVNC console.
- **Cloud Hypervisor microVMs:** latest-stable Cirros/OpenWrt/Alpine/Debian/
  Fedora Cloud templates, cloud-init seeds, serial console, counters, live
  resize, details/logs.
- **Containers:** rootful Podman container/pod/image/network/volume views,
  registry search, pull, create container directly from an image row, logs
  and lifecycle.
- **Files, Shares & Backup:** file browser/upload/edit, SMB/NFS/iSCSI share
  management, Restic 0.20.0 local/SFTP/S3 repositories, rules, schedules,
  restore and check.
- **Security:** PAM login, password policy, TOTP enrollment with locally
  generated QR code, session-scoped TOTP reuse for elevation (password still
  required; secret/account/session scoped), CSRF protection, rate limiting,
  policy engine, JSON audit trail, SELinux confinement with optional
  EL10/Fedora policy modules and full-system next-boot relabel.
- **SELinux administration:** mode switch, booleans, modules/AVCs, manual
  targeted `restorecon` and automatic **Full relabel** (`SELINUX=enforcing` +
  `/.autorelabel`; reboot required).
- **Operations:** Report & Notification (PDF reports, schedules, SMTP/OAuth2
  email), branded UI, light/dark themes, responsive Services toolbar.
- **Installer:** one `setup.sh` for Fedora and RHEL-family, pinned Restic
  0.20.0 / Cloud Hypervisor v55.0, systemd units, firewall/SELinux setup, TTY
  login banner; supports `--uninstall`, `--uninstall --purge`, `--purge`
  confirmation or `--force`.

## Validated platforms

| OS | Version | Result |
| --- | --- | --- |
| Fedora Linux (Cloud Edition) | 45 | Fresh install, UI/API + reboot tests passed |
| AlmaLinux | 9.9 | Fresh install, Disabled→Enforcing relabel, functional tests passed |
| AlmaLinux | 10.3 | Fresh install + functional tests passed |
| Rocky Linux | 10.3 | Fresh install + persistence tests passed |

## Verification summary

- Pure Blood test suite: **48/48** passed; `blood check` and `blood lint`
  clean.
- SELinux Enforcing with **0 current AVCs** after setup on all tested hosts;
  firewall exposes only `9443/tcp` (plus pre-existing base rules preserved).
- TOTP QR enrollment decoded and matched `otpauth://` URI; TOTP session reuse
  verified for elevation; wrong password still rejected.
- MicroVMs from Cirros/OpenWrt/Alpine templates running with serial console;
  container creation from pulled image verified; report PDF generated and
  Restic backup/restore/check verified.
- SELinux Disabled → BloodCP artifacts → **Full relabel** → Enforcing verified
  with repaired labels; uninstall/`--purge` and reinstall verified.

## Notes

- Default TLS is a self-signed certificate generated during setup; replace it
  with your own certificate/key before/after install if needed.
- `--uninstall` intentionally keeps persistent data/config; use `--purge` to
  delete BloodCP data as well. OS packages and pinned external tools are left
  installed.
- When SELinux is changed from Disabled back to Enforcing, schedule a full
  relabel from the SELinux page (or create `/.autorelabel` manually) before
  relying on confined services.
- Single-node design; no clustering or multi-node federation.
