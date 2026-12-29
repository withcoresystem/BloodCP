#!/bin/bash
# Build, install and label the BloodCP SELinux policy module.
# Run as root on the target host after deploying the binaries.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
checkmodule -M -m -o "$TMP/bloodcp.mod" "$HERE/bloodcp.te"
semodule_package -o "$TMP/bloodcp.pp" -m "$TMP/bloodcp.mod"
# Replace previous development modules if present.
semodule -r bloodcp_local >/dev/null 2>&1 || true
semodule -i "$TMP/bloodcp.pp"
# EL10's modular virtqemud_t exists only in newer base policies; load the
# optional companion module there and remove it on EL9 (virtd_t).
strings /etc/selinux/targeted/policy/policy.* > "$TMP/policy.strings" 2>/dev/null || true
if grep -qx "virtqemud_t" "$TMP/policy.strings"; then
  checkmodule -M -m -o "$TMP/bloodcp_virt.mod" "$HERE/bloodcp-virtualization.te"
  semodule_package -o "$TMP/bloodcp_virt.pp" -m "$TMP/bloodcp_virt.mod"
  semodule -i "$TMP/bloodcp_virt.pp"
else
  semodule -r bloodcp_virt >/dev/null 2>&1 || true
fi
# systemd 262+ needs the status permission over all unit-file types when
# listing units. Load the attribute-based rule where the base policy exposes
# it; older policies without the attribute are skipped.
if grep -qx "systemd_unit_file_type" "$TMP/policy.strings" \
   && checkmodule -M -m -o "$TMP/bloodcp_systemd.mod" "$HERE/bloodcp-systemd.te" 2>/dev/null \
   && semodule_package -o "$TMP/bloodcp_systemd.pp" -m "$TMP/bloodcp_systemd.mod" \
   && semodule -i "$TMP/bloodcp_systemd.pp"; then
  :
else
  semodule -r bloodcp_systemd >/dev/null 2>&1 || true
fi
# Newer base policies (e.g. Fedora 45) define io_uring_t/anon_inode for the
# Blood runtime's io_uring probe. Load the companion rule only where it
# compiles; remove it on hosts whose policy does not provide those types.
if grep -qx "io_uring_t" "$TMP/policy.strings"; then
  if checkmodule -M -m -o "$TMP/bloodcp_iouring.mod" "$HERE/bloodcp-io_uring.te" 2>/dev/null \
     && semodule_package -o "$TMP/bloodcp_iouring.pp" -m "$TMP/bloodcp_iouring.mod" \
     && semodule -i "$TMP/bloodcp_iouring.pp"; then
    :
  else
    semodule -r bloodcp_iouring >/dev/null 2>&1 || true
  fi
else
  semodule -r bloodcp_iouring >/dev/null 2>&1 || true
fi
semanage fcontext -a -t bloodcp_exec_t '/usr/local/bin/bloodcp-web' 2>/dev/null || semanage fcontext -m -t bloodcp_exec_t '/usr/local/bin/bloodcp-web'
semanage fcontext -a -t bloodcp_helper_exec_t '/usr/local/libexec/bloodcp-auth' 2>/dev/null || semanage fcontext -m -t bloodcp_helper_exec_t '/usr/local/libexec/bloodcp-auth'
semanage fcontext -a -t bloodcp_helper_exec_t '/usr/local/libexec/bloodcp-term' 2>/dev/null || semanage fcontext -m -t bloodcp_helper_exec_t '/usr/local/libexec/bloodcp-term'
semanage fcontext -a -t bloodcp_helper_exec_t '/usr/local/libexec/bloodcp-files' 2>/dev/null || semanage fcontext -m -t bloodcp_helper_exec_t '/usr/local/libexec/bloodcp-files'
semanage fcontext -a -t bloodcp_helper_exec_t '/usr/local/libexec/bloodcp-shares' 2>/dev/null || semanage fcontext -m -t bloodcp_helper_exec_t '/usr/local/libexec/bloodcp-shares'
semanage fcontext -a -t bloodcp_helper_exec_t '/usr/local/libexec/bloodcp-backup' 2>/dev/null || semanage fcontext -m -t bloodcp_helper_exec_t '/usr/local/libexec/bloodcp-backup'
semanage fcontext -a -t bloodcp_helper_exec_t '/usr/local/libexec/bloodcp-report' 2>/dev/null || semanage fcontext -m -t bloodcp_helper_exec_t '/usr/local/libexec/bloodcp-report'
semanage fcontext -a -t bloodcp_helper_exec_t '/usr/local/libexec/bloodcp-system' 2>/dev/null || semanage fcontext -m -t bloodcp_helper_exec_t '/usr/local/libexec/bloodcp-system'
semanage fcontext -a -t bloodcp_helper_exec_t '/usr/local/libexec/bloodcp-selinux' 2>/dev/null || semanage fcontext -m -t bloodcp_helper_exec_t '/usr/local/libexec/bloodcp-selinux'
semanage fcontext -a -t bloodcp_helper_exec_t '/usr/local/libexec/bloodcp-podman' 2>/dev/null || semanage fcontext -m -t bloodcp_helper_exec_t '/usr/local/libexec/bloodcp-podman'
semanage fcontext -a -t bloodcp_helper_exec_t '/usr/local/libexec/bloodcp-firewall' 2>/dev/null || semanage fcontext -m -t bloodcp_helper_exec_t '/usr/local/libexec/bloodcp-firewall'
semanage fcontext -a -t bloodcp_helper_exec_t '/usr/local/libexec/bloodcp-vm' 2>/dev/null || semanage fcontext -m -t bloodcp_helper_exec_t '/usr/local/libexec/bloodcp-vm'
semanage fcontext -a -t bloodcp_helper_exec_t '/usr/local/libexec/bloodcp-sandbox' 2>/dev/null || semanage fcontext -m -t bloodcp_helper_exec_t '/usr/local/libexec/bloodcp-sandbox'
semanage fcontext -a -t bloodcp_var_lib_t '/var/lib/bloodcp(/.*)?' 2>/dev/null || semanage fcontext -m -t bloodcp_var_lib_t '/var/lib/bloodcp(/.*)?'
# Label BloodCP/Caddy TLS/backend ports for httpd_t and bloodcp_t.
semanage port -a -t http_port_t -p tcp 9091 2>/dev/null || semanage port -m -t http_port_t -p tcp 9091 2>/dev/null || true
semanage port -a -t http_port_t -p tcp 9443 2>/dev/null || semanage port -m -t http_port_t -p tcp 9443 2>/dev/null || true
# Drop legacy v-EMU role fcontexts (labs/templates) and old test locations.
for old_ctx in '/var/lib/bloodcp-vm/labs(/.*)?' '/var/lib/bloodcp-vm/templates(/.*)?' '/var/lib/bloodcp-vm/api-test-labs(/.*)?' '/var/lib/bloodcp-vm/test-labs(/.*)?' '/var/lib/bloodcp-vm/ui-test-labs(/.*)?'; do
  semanage fcontext -d "$old_ctx" >/dev/null 2>&1 || true
done
# Virtual machine storage roles: vms images are virt_image_t, ISOs are
# virt_content_t (same labels libvirt/QEMU expect on AlmaLinux).
semanage fcontext -a -t virt_image_t '/var/lib/bloodcp-vm(/.*)?' 2>/dev/null || semanage fcontext -m -t virt_image_t '/var/lib/bloodcp-vm(/.*)?'
semanage fcontext -a -t virt_content_t '/var/lib/bloodcp-vm/isos(/.*)?' 2>/dev/null || semanage fcontext -m -t virt_content_t '/var/lib/bloodcp-vm/isos(/.*)?'
install -d -m 750 /var/log/bloodcp /var/lib/bloodcp /var/lib/bloodcp/branding
if [ ! -e /var/log/bloodcp/audit.log ]; then
  install -m 600 -o root -g root /dev/null /var/log/bloodcp/audit.log
fi
chmod 600 /var/log/bloodcp/audit.log
restorecon -RF /var/log/bloodcp >/dev/null 2>&1 || true
install -d -m 700 /var/lib/bloodcp/shares
install -d -m 700 /var/lib/bloodcp/backup /var/lib/bloodcp/backup/keys /var/lib/bloodcp/backup/credentials /var/lib/bloodcp/backup/locks /var/lib/bloodcp/backup/logs
install -d -m 700 /var/lib/bloodcp/report /var/lib/bloodcp/report/files /var/lib/bloodcp/report/logs /var/lib/bloodcp/report/locks
install -d -m 700 /var/lib/bloodcp/restore
install -d -m 700 /var/lib/bloodcp/sandbox /var/lib/bloodcp/sandbox/logs
install -d -m 755 -o root -g root /var/lib/bloodcp-vm
install -d -m 750 -o qemu -g qemu /var/lib/bloodcp-vm/vms
install -d -m 755 -o qemu -g qemu /var/lib/bloodcp-vm/isos
restorecon -Fv /usr/local/bin/bloodcp-web /usr/local/libexec/bloodcp-auth /usr/local/libexec/bloodcp-term /usr/local/libexec/bloodcp-files /usr/local/libexec/bloodcp-shares /usr/local/libexec/bloodcp-backup /usr/local/libexec/bloodcp-report /usr/local/libexec/bloodcp-system /usr/local/libexec/bloodcp-selinux /usr/local/libexec/bloodcp-podman /usr/local/libexec/bloodcp-firewall /usr/local/libexec/bloodcp-vm /usr/local/libexec/bloodcp-sandbox
restorecon -RFv /var/lib/bloodcp /var/lib/bloodcp-vm /etc/bloodcp /usr/local/share/bloodcp /usr/local/share/bloodcp-vm >/dev/null
# Custom moved sandbox storage keeps its bloodcp_var_lib_t label across
# uninstall/reinstall cycles via /var/lib/bloodcp/sandbox-storage.json.
if [ -f /var/lib/bloodcp/sandbox-storage.json ] && command -v python3 >/dev/null 2>&1; then
  SANDBOX_CUSTOM_PATH="$(python3 -c 'import json,sys
try:
  d=json.load(open("/var/lib/bloodcp/sandbox-storage.json"))
  p=d.get("storage_path","") if isinstance(d,dict) else ""
  print(p if isinstance(p,str) and p.startswith("/") else "")
except Exception:
  pass' 2>/dev/null || true)"
  if [ -n "$SANDBOX_CUSTOM_PATH" ] && [ -d "$SANDBOX_CUSTOM_PATH" ]; then
    SANDBOX_CUSTOM_PATTERN="$(python3 -c 'import re,sys; print(re.escape(sys.argv[1]) + "(/.*)?")' "$SANDBOX_CUSTOM_PATH" 2>/dev/null || true)"
    if [ -n "$SANDBOX_CUSTOM_PATTERN" ]; then
      semanage fcontext -a -t bloodcp_var_lib_t "$SANDBOX_CUSTOM_PATTERN" 2>/dev/null || semanage fcontext -m -t bloodcp_var_lib_t "$SANDBOX_CUSTOM_PATTERN" 2>/dev/null || true
      restorecon -RF "$SANDBOX_CUSTOM_PATH" >/dev/null 2>&1 || true
    fi
  fi
fi
# Caddy's packaged service runs as httpd_t and proxies to loopback :9091.
setsebool -P httpd_can_network_connect on >/dev/null 2>&1 || true
systemctl restart bloodcp-web.service
