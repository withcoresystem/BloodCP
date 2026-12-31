/* BloodCP web console: small dependency-free SPA over the Blood HTTP API. */
(() => {
  'use strict';

  const EMBED = new URLSearchParams(location.search).get('embed') === '1';
  if (EMBED) document.documentElement.dataset.embed = '1';

  const $ = (sel, root = document) => root.querySelector(sel);
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));

  const PAGES = {
    overview: { title: 'Overview', sub: 'Local node health · served from :9091' },
    vms: { title: 'Virtual Machines', sub: 'KVM/QEMU virtual machines · libvirt' },
    sandbox: { title: 'Sandbox / MicroVM', sub: 'Cloud Hypervisor lightweight Linux microVMs · enabled when installed' },
    services: { title: 'Services', sub: 'systemd units' },
    logs: { title: 'Logs', sub: 'journald · last 80 lines' },
    audit: { title: 'Audit', sub: 'Security and action trail · last 100 events' },
    network: { title: 'Network', sub: 'NetworkManager over D-Bus' },
    firewall: { title: 'Firewall', sub: 'firewalld zones, services, ports and rich rules' },
    storage: { title: 'Storage', sub: 'UDisks2 block devices over D-Bus' },
    files: { title: 'Files & Shares', sub: 'Browse files, manage SMB/NFS/iSCSI shares and Restic backups · administrator only' },
    containers: { title: 'Containers', sub: 'Podman containers and images' },
    selinux: { title: 'SELinux', sub: 'SELinux status, booleans and AVC denials' },
    users: { title: 'Users', sub: 'Local system users, groups and login sessions' },
    settings: { title: 'Settings', sub: 'Node defaults, branding, operations, PAM and report/email settings' },
    terminal: { title: 'Terminal', sub: 'Login shell on this node' },
  };
  const NAV = [
    { id: 'overview', label: 'Overview' },
    { id: 'files', label: 'Files & Shares' },
    { id: 'containers', label: 'Containers' },
    { id: 'vms', label: 'Virtual Machines' },
    { id: 'sandbox', label: 'Sandbox / MicroVM' },
    { id: 'storage', label: 'Storage' },
    { id: 'network', label: 'Network' },
    { id: 'firewall', label: 'Firewall' },
    { id: 'selinux', label: 'SELinux' },
    { id: 'users', label: 'Users' },
    { id: 'services', label: 'Services' },
    { id: 'logs', label: 'Logs' },
    { id: 'audit', label: 'Audit' },
    { id: 'terminal', label: 'Terminal' },
    { id: 'settings', label: 'Settings' },
  ];

  const PAGE_INFO = {
    overview: {
      title: 'About Overview',
      html: `<p>Live node health from <code>/proc</code>, <code>df</code> and systemd, with compact Network, Firewall, SELinux and share status cards. Sparklines keep about 90 seconds of CPU and memory history; failed units link to Services.</p>`,
    },
    vms: {
      title: 'About Virtual Machines',
      html: `<p>KVM/QEMU virtual machines via libvirt: power, VNC console, snapshots, clones, hardware, networks, firmware, USB and storage. Every managed domain uses BloodCP SMBIOS identity and qcow2 chain disks; actions are policy-checked, elevated and audited.</p>`,
    },
    sandbox: {
      title: 'About Sandbox / MicroVM',
      html: `<p>Cloud Hypervisor microVMs, enabled when <code>cloud-hypervisor</code> and <code>/dev/kvm</code> are available. Download latest-stable templates or boot existing kernel/initrd/disk files with optional TAP/bridge networking; manage lifecycle, resize, serial console, counters and logs.</p>`,
    },
    services: {
      title: 'About Services',
      html: `<p>Filter and sort systemd units and run Start, Stop, Restart, Enable or Disable through systemd D-Bus. Actions follow the node policy and request administrator elevation when required.</p>`,
    },
    logs: {
      title: 'About Logs',
      html: `<p>Journald tail from the system journal or kernel ring buffer (default/minimum 80 lines, configurable in Settings), with free-text filter and optional 3-second Follow.</p>`,
    },
    audit: {
      title: 'About Audit',
      html: `<p>Administrator-only JSONL trail from <code>/var/log/bloodcp/audit.log</code> (last 100 events by default): logins, elevations, actions, terminal lifecycle and policy decisions. Follow refreshes every 3 seconds.</p>`,
    },
    network: {
      title: 'About Network',
      html: `<p>NetworkManager devices and connection profiles over D-Bus: Ethernet, VLAN, bridge and bond creation/editing, IPv4/IPv6 settings, port attach/detach, activation and deletion. Wi-Fi is not exposed. Actions are policy-checked, elevated and audited.</p>`,
    },
    storage: {
      title: 'About Storage',
      html: `<p>UDisks2 block devices, filesystems, partition tables, swap, fstab, LVM2 and MDRAID with usage bars from <code>df</code>. Mount, format, resize, label, partition, swap, LVM2 and MDRAID actions are policy-checked and audited; unsafe actions show the reason they are disabled.</p>`,
    },
    users: {
      title: 'About Users',
      html: `<p>Local Linux accounts, groups, Samba passwords and logind sessions via <code>bloodcp-system</code>. Create/delete users and groups, set passwords, manage groups, lock/unlock, configure TOTP and terminate sessions; mutations require policy, elevation and audit.</p>`,
    },
    terminal: {
      title: 'About Terminal',
      html: `<p>Login shell (<code>/bin/bash -l</code>) as the signed-in user on a PTY in the home directory. Output is polled about every 100 ms; Reset starts a fresh shell and leaving the page closes it.</p>`,
    },
    files: {
      title: 'About Files & Shares',
      html: `<p><b>Files:</b> browse, edit text files (inline up to 4 MiB), stream downloads, chunk-upload up to 100 GiB, create, rename and delete; system top-level paths are protected.<br><b>Shares:</b> SMB/CIFS, NFS and iSCSI exports, enabled when the service is installed and running; share changes auto-configure SELinux, firewalld and service reloads.<br><b>Backup &amp; Recovery:</b> Restic repositories (local, SFTP, S3/S3-compatible), rules with schedules/retention, snapshots, restore and logs; gated on <code>restic</code>.</p><p>All mutations are policy-checked, elevated and audited.</p>`,
    },
    firewall: {
      title: 'About Firewall',
      html: `<p>firewalld zones, services, ports, rich rules, default zone and service state via <code>firewall-cmd</code>. Changes apply permanently and at runtime, and are policy-checked, elevated and audited.</p>`,
    },
    settings: {
      title: 'About Settings',
      html: `<p>Administrator defaults in <code>/var/lib/bloodcp/settings.json</code>, branding, update check, power controls, PAM password policy/TOTP, and Report &amp; Notification (PDF reports, schedules, OAuth2/SMTP email). Changes are policy-checked, elevated and audited.</p>`,
    },
    containers: {
      title: 'About Containers',
      html: `<p>Rootful Podman containers, pods, images, networks and volumes via <code>bloodcp-podman</code>: lifecycle, logs, run, pull and remove. Actions are policy-checked, elevated and audited.</p>`,
    },
    selinux: {
      title: 'About SELinux',
      html: `<p>SELinux mode, policy modules, booleans and recent AVCs via <code>bloodcp-selinux</code>. Mode switches, persistent boolean changes and recursive file-label restore require policy, elevation and audit.</p>`,
    },
  };

  const ICONS = {
    overview: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
    vms: '<rect x="2.5" y="3.5" width="19" height="12" rx="2"/><path d="M8 20.5h8M12 15.5v5"/><path d="M6.5 8h5M6.5 11h8"/>',
    sandbox: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M8 8h8v8H8z"/><path d="M12 3v5M12 16v5M3 12h5M16 12h5"/>',
    pause: '<rect x="6.5" y="5" width="4" height="14" rx="1"/><rect x="13.5" y="5" width="4" height="14" rx="1"/>',
    snapshot: '<path d="M4 7.5h3l1.8-2h6.4L17 7.5h3a1 1 0 0 1 1 1V18a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8.5a1 1 0 0 1 1-1Z"/><circle cx="12" cy="13" r="3.2"/>',
    clone: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
    services: '<rect x="2.5" y="3.5" width="19" height="7" rx="2"/><rect x="2.5" y="13.5" width="19" height="7" rx="2"/><path d="M6.5 7h.01M6.5 17h.01"/>',
    logs: '<path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01"/>',
    network: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.7 2.6 4 5.7 4 9s-1.3 6.4-4 9c-2.7-2.6-4-5.7-4-9s1.3-6.4 4-9Z"/>',
    wired: '<rect x="3" y="4" width="18" height="14" rx="2"/><path d="M7 9h.01M11 9h.01M15 9h.01M7 13h10"/>',
    wifi: '<path d="M2.5 9a15 15 0 0 1 19 0M5.5 12.5a10.5 10.5 0 0 1 13 0M8.5 16a6 6 0 0 1 7 0"/><path d="M12 19.5h.01"/>',
    storage: '<rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01"/><path d="M11 7.5h5M11 16.5h5"/>',
    files: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/>',
    share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/>',
    folder: '<path d="M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6Z"/>',
    file: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9l-6-6Z"/><path d="M14 3v6h6"/>',
    containers: '<path d="m12 2.5 8.5 4.8v9.4L12 21.5 3.5 16.7V7.3L12 2.5Z"/><path d="m3.5 7.3 8.5 4.8 8.5-4.8M12 12.1v9.4"/>',
    selinux: '<path d="M12 3 4.5 6v5.5c0 4.4 3.1 8.2 7.5 9.5 4.4-1.3 7.5-5.1 7.5-9.5V6L12 3Z"/><path d="m9 12 2 2 4-4"/>',
    firewall: '<path d="M15.5 16q2.5 1.5 2.5-1v-2s4 1.06 4 5c0 1.664-.649 3.338-2 4v-.25c0-.957-1.053-1.75-2-1.75s-2 .793-2 1.75v.25c-1.351-.662-2-2-2-3.5s1.5-2.5 1.5-2.5"/><path d="M9 3v13"/><path d="M3 9h18"/><path d="M6 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4"/><path d="M3 15h7"/><path d="M15 3v7"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1-1.55 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.6 8.9a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.55 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.7 1.7 0 0 0 19.4 9c.14.4.52.68.95.7H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51.3Z"/>',
    users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
    refresh: '<path d="M20.5 12a8.5 8.5 0 1 1-2.5-6"/><path d="M20.5 3.5V9h-5.5"/>',
    theme: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2.5 12h2M19.5 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    play: '<path d="M7.5 4.8v14.4L19 12 7.5 4.8Z"/>',
    stop: '<rect x="5.5" y="5.5" width="13" height="13" rx="2"/>',
    restart: '<path d="M3.5 12a8.5 8.5 0 1 0 2.5-6"/><path d="M3.5 3.5V9H9"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20.5 20.5-4-4"/>',
    check: '<circle cx="12" cy="12" r="9"/><path d="m8.2 12.4 2.6 2.6 5-5.4"/>',
    alert: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4.2M12 17h.01"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>',
    terminal: '<path d="m5 7 5 5-5 5M12 17h7"/>',
    logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5M21 12H9"/>',
    audit: '<path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"/><rect x="9" y="3" width="6" height="4" rx="1"/><path d="M9 12h6M9 16h6"/>',
    lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    key: '<circle cx="7.5" cy="15.5" r="4.5"/><path d="m10.7 12.3 9-9M15.5 7.5l3 3M18.5 4.5l3 3"/>',
    unlock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.5-2"/>',
    power: '<path d="M12 3v9"/><path d="M6.3 6.3a8 8 0 1 0 11.4 0"/>',
    desktop: '<rect x="2.5" y="4" width="19" height="13" rx="2"/><path d="M8 21h8M12 17v4"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
    arrowUp: '<path d="M12 19V5M6 11l6-6 6 6"/>',
    download: '<path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/><path d="M7 11l5 5 5-5"/><path d="M12 4v12"/>',
    chevronLeft: '<path d="m14.5 6-6 6 6 6"/>',
    chevronRight: '<path d="m9.5 6 6 6-6 6"/>',
    moon: '<path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z"/>',
    edit: '<path d="M4 20h4l10-10-4-4L4 16v4Z"/><path d="m13.5 6.5 4 4"/>',
    sliders: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
    user: '<path d="M20 21a8 8 0 0 0-16 0"/><circle cx="12" cy="8" r="4"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    usb: '<circle cx="10" cy="7" r="1"/><circle cx="4" cy="20" r="1"/><path d="M4.7 19.3 19 5"/><path d="m21 3-3 1 2 2Z"/><path d="M9.26 7.68 5 12l2 5"/><path d="m10 14 5 2 3.5-3.5"/><path d="m18 12 1-1 1 1-1 1Z"/>',
    firmware: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>',
  };
  function icon(name, cls = '') {
    return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;
  }

  class ApiError extends Error {
    constructor(message, status, code) {
      super(message);
      this.name = 'ApiError';
      this.status = status || 0;
      this.code = code || 'error';
    }
  }

  const state = {
    authenticated: false,
    user: '',
    admin: false,
    csrf: '',
    loggingIn: false,
    page: 'overview',
    theme: localStorage.getItem('bloodcp-theme') === 'light' ? 'light' : 'dark',
    uiMode: 'desktop',
    overview: null,
    services: null,
    logsSource: 'system',
    logLines: [],
    logFilter: '',
    logsFollow: true,
    auditLines: null,
    auditError: '',
    auditFollow: true,
    elevated: false,
    elevatedBy: '',
    pendingAction: null,
    elevating: false,
    network: null,
    vms: null,
    vmsError: '',
    vmsQuery: '',
    vmsFilter: 'all',
    vmsSelected: '',
    vmsTab: 'summary',
    vmStats: {},
    vmDetailsOpen: false,
    vmDetailsTab: 'summary',
    vmDetailsVm: '',
    vmHardwareOpen: false,
    vmNetworksOpen: false,
    vmUsbOpen: false,
    vmUsbVm: '',
    vmUsbDevices: null,
    vmUsbError: '',
    vmUsbLoading: false,
    sandboxes: null,
    sandboxQuery: '',
    sandboxTemplatesOpen: false,
    sandboxTemplateBusy: '',
    sandboxFontSize: (() => { const v = Number(localStorage.getItem('bloodcp-term-font')); return Number.isFinite(v) && v >= 8 && v <= 28 ? v : 13; })(),
    firewall: null,
    storage: null,
    settings: null,
    settingsError: '',
    files: null,
    filesPath: '',
    filesQuery: '',
    filesTab: 'files',
    shares: null,
    shareProto: 'smb',
    backup: null,
    backupSelected: '',
    backupSnapshots: null,
    backupSnapshotsRepo: '',
    backupSnapshotsLoading: false,
    backupSnapshotsError: '',
    backupLogs: null,
    backupLogsError: '',
    shareSummary: null,
    pam: null,
    report: null,
    operationsUpdates: null,
    totpSetup: null,
    containers: null,
    containersQuery: '',
    containersFilter: 'all',
    selinux: null,
    selinuxBooleanQuery: '',
    selinuxModuleQuery: '',
    users: null,
    query: '',
    selected: '',
    busyAction: false,
    loading: false,
    sidebarCollapsed: localStorage.getItem('bloodcp-sidebar-collapsed') === '1',
    cpuHistory: [],
    memHistory: [],
    serviceStateFilter: 'all',
    serviceStartupFilter: 'all',
    serviceSort: 'name',
    networkQuery: '',
    networkStateFilter: 'connected',
    storageQuery: '',
    storageFilter: 'mounted',
    storageSort: 'name',
    pendingVgName: '',
  };
  let pollTimer = 0;

  /* ------------------------------------------------------------ formatting */
  const gibFromKb = (kb) => (Math.floor((Number(kb) * 10) / 1048576) / 10).toFixed(1);
  const gibFromBytes = (b) => (Math.floor((Number(b) * 10) / 1073741824) / 10).toFixed(1);
  function formatUptime(sec) {
    const s = Number(sec) || 0;
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    if (d > 0) return `${d}d ${h}h`;
    if (h > 0) return `${h}h ${m}m`;
    if (m > 0) return `${m}m`;
    return `${s}s`;
  }
  function tone(pct) {
    if (pct >= 90) return 'danger';
    if (pct >= 75) return 'warn';
    return 'ok';
  }
  function svcClass(active) {
    if (active === 'active') return 'ok';
    if (active === 'failed') return 'danger';
    if (active === 'activating' || active === 'reloading' || active === 'deactivating') return 'warn';
    return '';
  }
  function meter(pct, mode = '') {
    const width = Math.max(0, Math.min(100, Number(pct) || 0));
    return `<div class="meter"><div class="meter-fill ${mode}" style="width:${width}%"></div></div>`;
  }
  function loadingHtml(label = 'Loading…') {
    return `<div class="loading"><span class="spinner"></span><span>${esc(label)}</span></div>`;
  }

  /* -------------------------------------------------------------------- api */
  async function requestJson(url, opts = {}) {
    const method = (opts.method || 'GET').toUpperCase();
    const headers = { ...(opts.headers || {}) };
    if (method !== 'GET' && method !== 'HEAD') {
      if (!headers['Content-Type']) headers['Content-Type'] = 'application/json';
      if (state.csrf) headers['X-CSRF-Token'] = state.csrf;
    }
    let res;
    try {
      res = await fetch(url, { method, headers, body: opts.body, credentials: 'same-origin' });
    } catch (err) {
      throw new ApiError(`Network error: ${err && err.message ? err.message : err}`, 0, 'network');
    }
    let data = null;
    try { data = await res.json(); } catch (_) { /* non-JSON body */ }
    if (!res.ok) {
      const message = (data && (data.message || data.error)) || `HTTP ${res.status}`;
      const err = new ApiError(message, res.status, (data && data.code) || 'error');
      if (res.status === 401 && url !== '/api/login' && url !== '/api/elevate') handleUnauthorized();
      throw err;
    }
    return data;
  }

  async function loadOverview() {
    if (!state.authenticated) return;
    try {
      const data = await requestJson('/api/overview');
      state.overview = data;
      state.cpuHistory.push(Number(data.cpu_pct) || 0);
      state.memHistory.push(Number(data.mem_pct) || 0);
      if (state.cpuHistory.length > 30) state.cpuHistory.shift();
      if (state.memHistory.length > 30) state.memHistory.shift();
      chromeSync();
    } catch (err) {
      if (err.status !== 401) showBannerError(err.message);
    }
  }
  async function loadServices() {
    if (!state.authenticated) return;
    try {
      state.services = await requestJson('/api/services');
    } catch (err) {
      if (err.status !== 401 && state.authenticated) showBannerError(err.message);
    }
  }
  async function loadLogs() {
    if (!state.authenticated) return;
    try {
      const data = await requestJson(`/api/logs?source=${encodeURIComponent(state.logsSource)}`);
      state.logLines = Array.isArray(data.lines) ? data.lines : [];
    } catch (err) {
      if (err.status === 401) return;
      state.logLines = [`Could not load logs: ${err.message}`];
    }
  }
  async function loadNetwork() {
    if (!state.authenticated) return;
    try {
      state.network = await requestJson('/api/network');
    } catch (err) {
      if (err.status === 401) return;
      state.network = { error: err.message };
    }
  }
  async function loadVms() {
    if (!state.authenticated) return;
    try {
      const data = await requestJson('/api/vms');
      if (!data || typeof data !== 'object' || !Array.isArray(data.vms)) {
        throw new ApiError('Unexpected VM inventory response', 502, 'vms_error');
      }
      state.vms = data;
      state.vmsError = '';
      const names = data.vms.map((v) => v.name);
      if (!state.vmsSelected || !names.includes(state.vmsSelected)) state.vmsSelected = names[0] || '';
    } catch (err) {
      if (err.status === 401) return;
      state.vmsError = err.message || 'Could not load virtual machines.';
    }
  }
  async function loadStorage() {
    if (!state.authenticated) return;
    try {
      state.storage = await requestJson('/api/storage');
    } catch (err) {
      if (err.status === 401) return;
      state.storage = { error: err.message };
    }
  }
  async function loadFirewall() {
    if (!state.authenticated) return;
    try {
      const fw = await requestJson('/api/firewall');
      if (Array.isArray(fw.zones)) {
        fw.zones.sort((a, b) => (b.default ? 1 : 0) - (a.default ? 1 : 0) || (b.active ? 1 : 0) - (a.active ? 1 : 0) || String(a.name).localeCompare(String(b.name)));
      }
      state.firewall = fw;
    } catch (err) {
      if (err.status === 401) return;
      state.firewall = { error: err.message, status: err.status };
    }
  }
  async function loadSettings() {
    if (!state.authenticated) return;
    try {
      const s = await requestJson('/api/settings');
      state.settingsError = '';
      applySettings(s, false);
    } catch (err) {
      if (err.status === 401) return;
      state.settingsError = err.message || 'Could not load settings.';
    }
  }
  async function loadPublicSettings() {
    const stored = localStorage.getItem('bloodcp-theme');
    const hasChoice = stored === 'light' || stored === 'dark';
    try {
      const s = await requestJson('/api/settings/public');
      applySettings(s, !hasChoice, false);
    } catch (err) {
      applySettings({
        default_theme: 'dark', notification_timeout_ms: 2000, logo_url: '/favicon.svg', favicon_url: '/favicon.svg',
        session_timeout_secs: 900, log_lines: 80, audit_events: 100, has_logo: false, has_favicon: false, branding_version: '',
        hostname: location.hostname || 'local host',
      }, !hasChoice, false);
    }
  }
  async function loadUiPref() {
    try {
      const p = await requestJson('/api/ui-pref');
      state.uiMode = p && p.ui_mode === 'classic' ? 'classic' : 'desktop';
    } catch (err) {
      if (err && err.status === 401) return;
      state.uiMode = state.uiMode === 'classic' ? 'classic' : 'desktop';
    }
  }

  async function loadFiles(path) {
    if (!state.authenticated) return;
    try {
      const query = path ? `?path=${encodeURIComponent(path)}` : '';
      const data = await requestJson('/api/files' + query);
      state.files = data;
      state.filesPath = data.path || '/';
    } catch (err) {
      if (err.status === 401) return;
      state.files = { error: err.message, status: err.status };
    }
  }
  async function loadShares() {
    if (!state.authenticated || !state.admin) return;
    try {
      state.shares = await requestJson('/api/shares');
    } catch (err) {
      if (err.status === 401) return;
      state.shares = { error: err.message, status: err.status };
    }
  }
  async function loadBackup() {
    if (!state.authenticated || !state.admin) return;
    try {
      const data = await requestJson('/api/backup');
      state.backup = data;
      const repos = Array.isArray(data.repositories) ? data.repositories : [];
      if (!state.backupSelected || !repos.some((r) => r.id === state.backupSelected)) {
        state.backupSelected = repos[0] ? repos[0].id : '';
      }
      if (!data.available) {
        state.backupSnapshots = null;
        state.backupSnapshotsRepo = '';
        state.backupSnapshotsLoading = false;
        state.backupSnapshotsError = '';
      }
    } catch (err) {
      if (err.status === 401) return;
      const message = err.message || 'Could not read Backup & Recovery state.';
      state.backup = {
        error: message, installed: false, available: false, reason: message, version: '', binary: '', repositories: [],
      };
      state.backupSnapshots = null;
      state.backupSnapshotsRepo = '';
      state.backupSnapshotsLoading = false;
      state.backupSnapshotsError = '';
    }
  }
  async function loadBackupSnapshots(repoId) {
    if (!state.authenticated || !state.admin || !repoId) return;
    state.backupSnapshotsLoading = true;
    state.backupSnapshotsError = '';
    state.backupSnapshotsRepo = repoId;
    try {
      const data = await requestJson(`/api/backup/snapshots?repo=${encodeURIComponent(repoId)}`);
      if (state.backupSelected !== repoId) return;
      state.backupSnapshots = data;
      const repo = data && data.repository;
      if (repo && state.backup && Array.isArray(state.backup.repositories)) {
        const entry = state.backup.repositories.find((r) => r.id === repo.id);
        if (entry) Object.assign(entry, repo);
      }
    } catch (err) {
      if (err.status === 401) return;
      if (state.backupSelected === repoId) {
        state.backupSnapshots = null;
        state.backupSnapshotsError = err.message || 'Could not read snapshots.';
      }
    } finally {
      if (state.backupSelected === repoId) {
        state.backupSnapshotsRepo = repoId;
        state.backupSnapshotsLoading = false;
      }
    }
  }
  async function loadBackupLogs() {
    if (!state.authenticated || !state.admin) return;
    try {
      const data = await requestJson('/api/backup/logs?limit=100');
      state.backupLogs = Array.isArray(data.logs) ? data.logs : [];
      state.backupLogsError = '';
    } catch (err) {
      if (err.status === 401) return;
      state.backupLogsError = err.message || 'Could not read backup operation log.';
      if (!Array.isArray(state.backupLogs)) state.backupLogs = [];
    }
  }
  async function loadShareSummary() {
    if (!state.authenticated) return;
    try {
      state.shareSummary = await requestJson('/api/share-summary');
    } catch (err) {
      if (err.status === 401) return;
      state.shareSummary = { error: err.message || 'Could not read share status.' };
    }
  }
  async function loadPam() {
    if (!state.authenticated || !state.admin) return;
    try {
      state.pam = await requestJson('/api/pam');
    } catch (err) {
      if (err.status === 401) return;
      state.pam = { error: err.message || 'Could not read PAM settings.' };
    }
  }
  async function loadReport() {
    if (!state.authenticated || !state.admin) return;
    try {
      state.report = await requestJson('/api/report');
    } catch (err) {
      if (err.status === 401) return;
      state.report = { error: err.message || 'Could not read Report & Notification settings.' };
    }
  }
  async function loadContainers() {
    if (!state.authenticated) return;
    try {
      state.containers = await requestJson('/api/containers');
    } catch (err) {
      if (err.status === 401) return;
      state.containers = { error: err.message, status: err.status };
    }
  }
  async function loadSandbox() {
    if (!state.authenticated) return;
    try {
      const data = await requestJson('/api/sandbox');
      if (!data || typeof data !== 'object' || !Array.isArray(data.vms)) {
        throw new ApiError('Unexpected Sandbox / MicroVM inventory response', 502, 'sandbox_error');
      }
      state.sandboxes = data;
    } catch (err) {
      if (err.status === 401) return;
      state.sandboxes = { error: err.message, status: err.status };
    }
  }
  async function loadSelinux() {
    if (!state.authenticated) return;
    try {
      state.selinux = await requestJson('/api/selinux');
    } catch (err) {
      if (err.status === 401) return;
      state.selinux = { error: err.message, status: err.status };
    }
  }
  async function loadUsers() {
    if (!state.authenticated) return;
    try {
      state.users = await requestJson('/api/users');
    } catch (err) {
      if (err.status === 401) return;
      state.users = { error: err.message };
    }
  }
  async function loadAudit() {
    if (!state.authenticated) return;
    try {
      const data = await requestJson('/api/audit');
      state.auditLines = Array.isArray(data.lines) ? data.lines : [];
      state.auditError = '';
    } catch (err) {
      if (err.status === 401) return;
      state.auditLines = null;
      state.auditError = err.message || 'Could not load the audit log.';
    }
  }

  /* ------------------------------------------------------------------ toast */
  function toast(kind, title, detail) {
    const box = $('#toasts');
    const el = document.createElement('div');
    el.className = `toast ${kind === 'error' ? 'error' : ''}`;
    el.innerHTML = `
      <span class="toast-icon">${icon(kind === 'error' ? 'alert' : 'check')}</span>
      <div class="toast-body">
        <div class="toast-title">${esc(title)}</div>
        <div class="toast-detail">${esc(detail || '')}</div>
      </div>
      <button class="toast-x" type="button" aria-label="Dismiss">${icon('x')}</button>`;
    const close = () => { el.classList.add('out'); setTimeout(() => el.remove(), 260); };
    el.querySelector('.toast-x').addEventListener('click', close);
    box.appendChild(el);
    while (box.children.length > 4) box.firstElementChild.remove();
    const ms = (state.settings && Number(state.settings.notification_timeout_ms)) || 2000;
    setTimeout(close, Math.max(200, Math.min(60000, ms)));
  }

  /* ----------------------------------------------------------------- chrome */
  function applyTheme() {
    document.documentElement.dataset.theme = state.theme;
    const btn = $('#theme-toggle');
    if (btn) {
      const dark = state.theme === 'dark';
      const label = dark ? 'Switch to light mode' : 'Switch to dark mode';
      btn.innerHTML = icon(dark ? 'theme' : 'moon');
      btn.setAttribute('aria-label', label);
      btn.dataset.tooltip = label;
    }
    if (window.BloodCPDesktop) window.BloodCPDesktop.setTheme(state.theme);
  }
  function toggleTheme() {
    state.theme = state.theme === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem('bloodcp-theme', state.theme); } catch (_) {}
    applyTheme();
    if (termSession && termSession.term) termSession.term.options.theme = xtermTheme();
    if (sandboxConsole && sandboxConsole.term) sandboxConsole.term.options.theme = xtermTheme();
  }
  function applyBranding(s) {
    if (!s) return;
    const logo = s.logo_url || '/favicon.svg';
    const favicon = s.favicon_url || '/favicon.svg';
    document.querySelectorAll('.brand-mark').forEach((img) => { img.src = logo; });
    const link = document.querySelector('link[rel="icon"]');
    if (link) link.href = favicon;
  }
  function applySettings(s, applyDefaultTheme, persistTheme = false) {
    if (!s) return;
    state.settings = s;
    if (applyDefaultTheme) {
      state.theme = s.default_theme === 'light' ? 'light' : 'dark';
      if (persistTheme) {
        try { localStorage.setItem('bloodcp-theme', state.theme); } catch (_) {}
      }
      applyTheme();
      if (termSession && termSession.term) termSession.term.options.theme = xtermTheme();
      if (sandboxConsole && sandboxConsole.term) sandboxConsole.term.options.theme = xtermTheme();
    }
    const loginHost = document.querySelector('#login-host');
    if (loginHost) loginHost.textContent = s.hostname || 'local host';
    applyBranding(s);
  }

  /* ---------------------------------------------------------------- tooltip */
  let tooltipEl = null;
  let tooltipTarget = null;
  function ensureTooltip() {
    if (!tooltipEl) {
      tooltipEl = document.createElement('div');
      tooltipEl.id = 'tooltip';
      tooltipEl.className = 'tooltip';
      tooltipEl.setAttribute('role', 'tooltip');
      document.body.appendChild(tooltipEl);
    }
    return tooltipEl;
  }
  function positionTooltip(el) {
    const tip = ensureTooltip();
    const text = el.dataset.tooltip || '';
    if (!text) return;
    tip.textContent = text;
    tip.classList.add('show');
    const r = el.getBoundingClientRect();
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    const pos = el.dataset.tooltipPos || 'bottom';
    let left, top;
    if (pos === 'right') { left = r.right + 8; top = r.top + (r.height - th) / 2; }
    else if (pos === 'left') { left = r.left - tw - 8; top = r.top + (r.height - th) / 2; }
    else if (pos === 'top') { left = r.left + (r.width - tw) / 2; top = r.top - th - 8; }
    else { left = r.left + (r.width - tw) / 2; top = r.bottom + 8; }
    left = Math.max(8, Math.min(left, window.innerWidth - tw - 8));
    top = Math.max(8, Math.min(top, window.innerHeight - th - 8));
    tip.style.left = `${Math.round(left)}px`;
    tip.style.top = `${Math.round(top)}px`;
  }
  function showTooltip(el) {
    if (!el || !el.dataset || !el.dataset.tooltip) return;
    if (tooltipTarget === el && tooltipEl && tooltipEl.classList.contains('show')) return;
    tooltipTarget = el;
    positionTooltip(el);
  }
  function hideTooltip() {
    tooltipTarget = null;
    if (tooltipEl) tooltipEl.classList.remove('show');
  }
  function bindTooltips() {
    ensureTooltip();
    document.addEventListener('mouseover', (e) => {
      const el = e.target.closest && e.target.closest('[data-tooltip]');
      if (el) showTooltip(el); else hideTooltip();
    });
    document.addEventListener('mouseout', (e) => {
      const el = e.target.closest && e.target.closest('[data-tooltip]');
      if (!el) return;
      if (e.relatedTarget && el.contains(e.relatedTarget)) return;
      if (tooltipTarget === el) hideTooltip();
    });
    document.addEventListener('focusin', (e) => {
      const el = e.target.closest && e.target.closest('[data-tooltip]');
      if (el) showTooltip(el);
    });
    document.addEventListener('focusout', () => hideTooltip());
    window.addEventListener('scroll', hideTooltip, true);
    window.addEventListener('resize', hideTooltip);
  }

  /* ---------------------------------------------------- sidebar / floating */
  function applySidebarState() {
    const app = $('#app');
    if (!app) return;
    app.classList.toggle('sidebar-collapsed', !!state.sidebarCollapsed);
    const btn = $('#sidebar-toggle');
    if (btn) {
      const label = state.sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar';
      btn.innerHTML = `${icon(state.sidebarCollapsed ? 'chevronRight' : 'chevronLeft')}<span class="nav-label">${esc(label)}</span>`;
      btn.dataset.tooltip = label;
      btn.dataset.tooltipPos = state.sidebarCollapsed ? 'right' : 'top';
      btn.setAttribute('aria-label', label);
      btn.setAttribute('aria-expanded', state.sidebarCollapsed ? 'false' : 'true');
    }
    document.querySelectorAll('#nav [data-page]').forEach((b) => {
      const item = NAV.find((n) => n.id === b.dataset.page);
      if (!item) return;
      if (state.sidebarCollapsed) {
        b.dataset.tooltip = item.label;
        b.dataset.tooltipPos = 'right';
      } else {
        delete b.dataset.tooltip;
        delete b.dataset.tooltipPos;
      }
    });
  }
  function toggleSidebar() {
    state.sidebarCollapsed = !state.sidebarCollapsed;
    localStorage.setItem('bloodcp-sidebar-collapsed', state.sidebarCollapsed ? '1' : '0');
    hideTooltip();
    applySidebarState();
  }

  function renderPageInfo() {
    const info = PAGE_INFO[state.page];
    const title = $('#info-title');
    const body = $('#info-body');
    if (!title || !body) return;
    title.textContent = info ? info.title : 'Page information';
    body.innerHTML = info ? info.html : '';
  }
  function setInfoOpen(open) {
    const pop = $('#info-popover');
    const btn = $('#info-toggle');
    if (!pop || !btn) return;
    if (open) renderPageInfo();
    pop.hidden = !open;
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  }
  function closeInfo() { setInfoOpen(false); }
  function updateBackTop() {
    const view = $('#view');
    const btn = $('#back-top');
    if (!view || !btn) return;
    btn.hidden = view.scrollTop < 220;
  }

  /* --------------------------------------------------------------- dialogs */
  let confirmResolver = null;
  function confirmAction(title, message, confirmLabel = 'Confirm') {
    const modal = $('#confirm-modal');
    $('#confirm-title').textContent = title;
    $('#confirm-sub').textContent = message;
    $('#confirm-ok').textContent = confirmLabel;
    modal.hidden = false;
    return new Promise((resolve) => { confirmResolver = resolve; setTimeout(() => { const b = $('#confirm-ok'); if (b) b.focus(); }, 0); });
  }
  function resolveConfirm(value) {
    const modal = $('#confirm-modal');
    if (modal) modal.hidden = true;
    const r = confirmResolver;
    confirmResolver = null;
    if (r) r(value);
  }

  function setNetworkModalError(message) {
    const el = $('#net-error');
    if (el) el.textContent = message || '';
  }
  function closeNetworkModal() {
    const modal = $('#network-modal');
    if (modal) modal.hidden = true;
    setNetworkModalError('');
  }
  function openNetworkModal(conn) {
    $('#net-uuid').value = conn.uuid || '';
    $('#network-title').textContent = `Edit ${conn.name || 'connection'}`;
    $('#network-sub').textContent = `${conn.kind || 'connection'} · ${conn.uuid || ''}`;
    $('#net-method').value = conn.ipv4_method || 'auto';
    $('#net-autoconnect').value = conn.autoconnect ? 'yes' : 'no';
    $('#net-addresses').value = conn.ipv4_addresses || '';
    $('#net-gateway').value = conn.ipv4_gateway || '';
    $('#net-dns').value = conn.ipv4_dns || '';
    $('#net-method6').value = conn.ipv6_method || 'auto';
    $('#net-addresses6').value = conn.ipv6_addresses || '';
    $('#net-gateway6').value = conn.ipv6_gateway || '';
    $('#net-dns6').value = conn.ipv6_dns || '';
    setNetworkModalError('');
    $('#network-modal').hidden = false;
    setTimeout(() => { const el = $('#net-method'); if (el) el.focus(); }, 0);
  }

  function closeLabelModal() {
    const modal = $('#label-modal');
    if (modal) modal.hidden = true;
    const err = $('#label-error');
    if (err) err.textContent = '';
  }
  function openLabelModal(dev) {
    $('#label-path').value = dev.path || '';
    $('#label-sub').textContent = `${dev.dev || 'device'} · current label: ${dev.idLabel || '(none)'}`;
    $('#label-value').value = dev.idLabel || '';
    const err = $('#label-error');
    if (err) err.textContent = '';
    $('#label-modal').hidden = false;
    setTimeout(() => { const el = $('#label-value'); if (el) el.focus(); el && el.select(); }, 0);
  }

  /* ------------------------------------------- add network / mount / format / resize dialogs */
  function closeAddNetworkModal() {
    const modal = $('#add-network-modal');
    if (modal) modal.hidden = true;
    const err = $('#add-network-error');
    if (err) err.textContent = '';
  }
  let addNetAutoName = '';
  function addNetworkDeviceList() {
    if (!state.network || state.network.error) return [];
    return flattenNetwork(state.network).devices.filter((d) => d.name !== 'lo');
  }
  function populateAddNetworkInterfaces() {
    const devices = addNetworkDeviceList();
    const ethDevices = devices.filter((d) => d.type === 1);
    const ethPool = ethDevices.length ? ethDevices : devices;
    const ethSel = $('#add-ifname-select');
    if (ethSel) {
      const current = ethSel.value;
      ethSel.innerHTML = ethPool.length
        ? ethPool.map((d) => `<option value="${esc(d.name)}">${esc(d.name)} · ${esc(d.typeLabel)} · ${esc(d.stateLabel)}${d.mac ? ` · ${esc(d.mac)}` : ''}</option>`).join('')
        : '<option value="">No Ethernet interface found</option>';
      if (current && ethPool.some((d) => d.name === current)) ethSel.value = current;
    }
    const parSel = $('#add-parent');
    if (parSel) {
      const current = parSel.value;
      parSel.innerHTML = devices.length
        ? devices.map((d) => `<option value="${esc(d.name)}">${esc(d.name)} · ${esc(d.typeLabel)} · ${esc(d.stateLabel)}</option>`).join('')
        : '<option value="">No interface found</option>';
      if (current && devices.some((d) => d.name === current)) parSel.value = current;
      else if (ethPool[0] && devices.some((d) => d.name === ethPool[0].name)) parSel.value = ethPool[0].name;
    }
    const portsBox = $('#add-ports-list');
    if (portsBox) {
      const pool = devices.filter((d) => d.type === 1 || d.type === 11);
      const selected = new Set(Array.from(portsBox.querySelectorAll('input:checked')).map((i) => i.value));
      portsBox.innerHTML = pool.length
        ? pool.map((d) => `<label class="net-port-opt"><input type="checkbox" value="${esc(d.name)}"><span><b>${esc(d.name)}</b> · ${esc(d.typeLabel)} · ${esc(d.stateLabel)}${d.connection ? ` · ${esc(d.connection)}` : ''}</span></label>`).join('')
        : '<span class="muted small">No Ethernet interfaces available.</span>';
      portsBox.querySelectorAll('input').forEach((cb) => { if (selected.has(cb.value)) cb.checked = true; });
    }
  }
  function suggestAddNetworkName() {
    const t = $('#add-conn-type').value;
    if (t === 'vlan') {
      const parent = $('#add-parent') ? $('#add-parent').value : '';
      const vid = $('#add-vlan-id') ? $('#add-vlan-id').value.trim() : '';
      return parent && vid ? `${parent}.${vid}` : (parent ? `${parent}-vlan` : 'vlan');
    }
    if (t === 'bridge') return ($('#add-ifname').value.trim() || 'br0');
    if (t === 'bond') return ($('#add-ifname').value.trim() || 'bond0');
    const sel = $('#add-ifname-select');
    return sel && sel.value ? sel.value : '';
  }
  function syncAddNetworkFields() {
    const t = $('#add-conn-type').value;
    const isVlan = t === 'vlan', isBond = t === 'bond', isBridge = t === 'bridge', isEth = t === '802-3-ethernet';
    const ethField = $('#add-ifname-select-field');
    if (ethField) ethField.hidden = !isEth;
    const nameField = $('#add-ifname-field');
    if (nameField) nameField.hidden = isEth;
    const nameLabel = $('#add-ifname-label');
    if (nameLabel) nameLabel.textContent = isBridge ? 'Bridge interface name' : (isBond ? 'Bond interface name' : 'VLAN interface name (optional)');
    const nameInput = $('#add-ifname');
    if (nameInput) {
      nameInput.placeholder = isBridge ? 'br0' : (isBond ? 'bond0' : 'enp1s0.10');
      if (isBridge && !nameInput.value.trim()) nameInput.value = 'br0';
      if (isBond && !nameInput.value.trim()) nameInput.value = 'bond0';
      if (isVlan && (nameInput.value === 'br0' || nameInput.value === 'bond0')) nameInput.value = '';
    }
    const bondField = $('#add-bond-mode-field'); if (bondField) bondField.hidden = !isBond;
    const stpField = $('#add-bridge-stp-field'); if (stpField) stpField.hidden = !isBridge;
    const portsField = $('#add-ports-field'); if (portsField) portsField.hidden = !(isBridge || isBond);
    const parentField = $('#add-parent-field'); if (parentField) parentField.hidden = !isVlan;
    const vlanField = $('#add-vlan-field'); if (vlanField) vlanField.hidden = !isVlan;
    const nameEl = $('#add-conn-name');
    if (nameEl) {
      const suggested = suggestAddNetworkName();
      if (!nameEl.value.trim() || nameEl.value === addNetAutoName) {
        nameEl.value = suggested;
        addNetAutoName = suggested;
      }
    }
  }
  function openAddNetworkModal() {
    const form = $('#add-network-form');
    if (form) form.reset();
    addNetAutoName = '';
    populateAddNetworkInterfaces();
    const err = $('#add-network-error');
    if (err) err.textContent = '';
    const typeSel = $('#add-conn-type'); if (typeSel) typeSel.value = '802-3-ethernet';
    syncAddNetworkFields();
    $('#add-network-modal').hidden = false;
    setTimeout(() => { const el = $('#add-conn-name'); if (el) el.focus(); }, 0);
  }

  function closeMountModal() {
    const modal = $('#mount-modal');
    if (modal) modal.hidden = true;
    const err = $('#mount-error');
    if (err) err.textContent = '';
  }
  function openMountModal(dev) {
    const modal = $('#mount-modal');
    modal.dataset.dev = dev.dev || '';
    $('#mount-path').value = dev.path || '';
    $('#mount-sub').textContent = `${dev.dev || 'device'} · ${formatBytes(dev.size)} · ${dev.idType || 'filesystem'}`;
    $('#mount-options').value = '';
    const err = $('#mount-error');
    if (err) err.textContent = '';
    modal.hidden = false;
    setTimeout(() => { const el = $('#mount-options'); if (el) el.focus(); }, 0);
  }

  function closeFormatModal() {
    const modal = $('#format-modal');
    if (modal) modal.hidden = true;
    const err = $('#format-error');
    if (err) err.textContent = '';
  }
  function openFormatModal(dev) {
    const modal = $('#format-modal');
    modal.dataset.dev = dev.dev || '';
    $('#format-path').value = dev.path || '';
    $('#format-sub').textContent = `${dev.dev || 'device'} · ${formatBytes(dev.size)}${dev.idType ? ` · current ${dev.idType}` : ''}`;
    $('#format-type').value = 'ext4';
    const err = $('#format-error');
    if (err) err.textContent = '';
    modal.hidden = false;
    setTimeout(() => { const el = $('#format-type'); if (el) el.focus(); }, 0);
  }

  function closeResizeModal() {
    const modal = $('#resize-modal');
    if (modal) modal.hidden = true;
    const err = $('#resize-error');
    if (err) err.textContent = '';
  }
  function openResizeModal(dev) {
    const modal = $('#resize-modal');
    modal.dataset.dev = dev.dev || '';
    $('#resize-path').value = dev.path || '';
    const mb = Math.max(1, Math.round((Number(dev.size) || 1048576) / 1048576));
    $('#resize-sub').textContent = `${dev.dev || 'device'} · ${dev.idType || 'filesystem'} · device size ${formatBytes(dev.size)}`;
    $('#resize-size').value = mb;
    const err = $('#resize-error');
    if (err) err.textContent = '';
    modal.hidden = false;
    setTimeout(() => { const el = $('#resize-size'); if (el) el.focus(); el && el.select(); }, 0);
  }

  function closeLvmResizeModal() {
    const modal = $('#lvm-resize-modal');
    if (modal) modal.hidden = true;
    const err = $('#lvm-resize-error');
    if (err) err.textContent = '';
  }
  function openLvmResizeModal(path, mode) {
    const data = flattenStorage(state.storage || {});
    const lv = (data.logicalVolumes || []).find((x) => x.path === path);
    if (!lv) return;
    const grow = mode === 'grow';
    const vg = lv.vg || { free: 0, extent: 0, name: lv.vgName };
    const extent = vg.extent || 1048576;
    const curMiB = Math.max(1, Math.round(lv.size / 1048576));
    const maxMiB = grow ? Math.max(curMiB, Math.floor((lv.size + (vg.free || 0)) / 1048576)) : curMiB;
    $('#lvm-resize-title').textContent = grow ? 'Grow logical volume' : 'Shrink logical volume';
    $('#lvm-resize-sub').textContent = `${lv.vgName}/${lv.name} · current ${formatBytes(lv.size)}` + (grow ? ` · VG free ${formatBytes(vg.free || 0)}` : '');
    $('#lvm-resize-path').value = lv.path;
    $('#lvm-resize-mode').value = mode;
    const input = $('#lvm-resize-size');
    input.min = '1';
    input.max = String(maxMiB);
    input.value = String(grow ? maxMiB : curMiB);
    $('#lvm-resize-hint').textContent = grow
      ? `Enter the new size in MiB (max ${maxMiB}). XFS can only grow; resize the filesystem separately after growing the LV.`
      : `Enter the new size in MiB (max ${Math.max(1, curMiB - 1)}, min extent ${Math.max(1, Math.floor(extent / 1048576))}). The LV must be inactive and XFS cannot be shrunk.`;
    const err = $('#lvm-resize-error');
    if (err) err.textContent = '';
    $('#lvm-resize-modal').hidden = false;
    setTimeout(() => { const el = $('#lvm-resize-size'); if (el) { el.focus(); el.select(); } }, 0);
  }
  function onLvmResizeSubmit(e) {
    e.preventDefault();
    const err = $('#lvm-resize-error');
    if (err) err.textContent = '';
    const path = $('#lvm-resize-path').value.trim();
    const mode = $('#lvm-resize-mode').value;
    const mb = Number($('#lvm-resize-size').value);
    if (!path || !Number.isInteger(mb) || mb < 1) { if (err) err.textContent = 'Enter a positive whole number of MiB.'; return; }
    const data = flattenStorage(state.storage || {});
    const lv = (data.logicalVolumes || []).find((x) => x.path === path);
    if (!lv) { if (err) err.textContent = 'Logical volume was not found.'; return; }
    const vg = lv.vg || { free: 0, extent: 0 };
    const bytes = mb * 1048576;
    if (mode === 'grow') {
      if (bytes <= lv.size) { if (err) err.textContent = 'New size must be larger than the current size.'; return; }
      if (bytes > lv.size + (vg.free || 0)) { if (err) err.textContent = 'Size exceeds the free space in the volume group.'; return; }
    } else {
      if (bytes >= lv.size) { if (err) err.textContent = 'New size must be smaller than the current size.'; return; }
      if ((vg.extent || 0) > 0 && bytes < vg.extent) { if (err) err.textContent = 'Size cannot be smaller than one extent.'; return; }
    }
    closeLvmResizeModal();
    doResourceAction('storage', path, 'lvm-resize', `${mode === 'grow' ? 'Grow' : 'Shrink'} logical volume ${lv.vgName}/${lv.name}`, { size_bytes: String(bytes) });
  }

  function closeStorageCreateMenu() {
    const menu = $('#storage-create-menu');
    const btn = $('#storage-create-btn');
    if (menu) menu.hidden = true;
    if (btn) btn.setAttribute('aria-expanded', 'false');
  }
  function closeStorageModals() {
    const vg = $('#lvm-vg-modal');
    if (vg) vg.hidden = true;
    const md = $('#mdraid-create-modal');
    if (md) md.hidden = true;
    const vgErr = $('#lvm-vg-error');
    if (vgErr) vgErr.textContent = '';
    const mdErr = $('#mdraid-create-error');
    if (mdErr) mdErr.textContent = '';
  }
  function storageDevicePickHtml(devices, kind) {
    if (!devices.length) {
      return `<div class="storage-pick-empty">No empty disks or partitions are available. Unformatted disks must have no filesystem, partition table or storage metadata.</div>`;
    }
    return devices.map((d) => {
      const kindLabel = d.partNum > 0 ? `Partition ${d.partNum}` : 'Disk';
      const model = d.driveModel || kindLabel;
      const detail = kind === 'mdraid' ? `${kindLabel} · ${model}` : `${kindLabel}${model && model !== kindLabel ? ` · ${model}` : ''}`;
      return `<label class="storage-device-row">
        <input type="checkbox" value="${esc(d.path)}" data-size="${esc(d.size)}">
        <span class="storage-device-main"><span class="mono">${esc(d.dev)}</span><span class="muted small">${esc(detail)}</span></span>
        <span class="storage-device-size">${esc(formatBytes(d.size))}</span>
      </label>`;
    }).join('');
  }
  function closeLvmVgModal() {
    const modal = $('#lvm-vg-modal');
    if (modal) modal.hidden = true;
    const err = $('#lvm-vg-error');
    if (err) err.textContent = '';
  }
  function updateLvmVgSelection() {
    const paths = Array.from(document.querySelectorAll('#lvm-vg-devices input[type="checkbox"]:checked')).map((el) => el.value);
    const data = flattenStorage(state.storage || {});
    const devices = storageEmptyDevices(data);
    const total = devices.filter((d) => paths.includes(d.path)).reduce((sum, d) => sum + d.size, 0);
    const label = $('#lvm-vg-selected');
    if (label) label.textContent = `${paths.length} device${paths.length === 1 ? '' : 's'} selected${paths.length ? ` · ${formatBytes(total)} total` : ''}`;
  }
  function openLvmVgModal() {
    closeStorageCreateMenu();
    const form = $('#lvm-vg-form');
    if (form) form.reset();
    const data = flattenStorage(state.storage || {});
    const devices = storageEmptyDevices(data);
    const box = $('#lvm-vg-devices');
    if (box) {
      box.innerHTML = storageDevicePickHtml(devices, 'lvm');
      box.querySelectorAll('input[type="checkbox"]').forEach((el) => el.addEventListener('change', updateLvmVgSelection));
    }
    updateLvmVgSelection();
    const err = $('#lvm-vg-error');
    if (err) err.textContent = '';
    const modal = $('#lvm-vg-modal');
    if (modal) modal.hidden = false;
    setTimeout(() => { const el = $('#lvm-vg-name'); if (el) el.focus(); }, 0);
  }
  function onLvmVgSubmit(e) {
    e.preventDefault();
    const err = $('#lvm-vg-error');
    if (err) err.textContent = '';
    const name = $('#lvm-vg-name').value.trim();
    if (!/^[A-Za-z0-9+_.-]{1,127}$/.test(name) || name === '.' || name === '..' || name.startsWith('-')) {
      if (err) err.textContent = 'Volume group name must be 1-127 letters, digits, plus, dots, dashes or underscores and cannot start with a dash.';
      return;
    }
    const paths = Array.from(document.querySelectorAll('#lvm-vg-devices input[type="checkbox"]:checked')).map((el) => el.value);
    if (!paths.length) {
      if (err) err.textContent = 'Select at least one empty disk or partition.';
      return;
    }
    closeLvmVgModal();
    state.pendingVgName = name;
    doResourceAction('storage', 'storage', 'lvm-create-vg', `Create volume group ${name}`, {
      storage_name: name, storage_devices: paths.join(','),
    });
  }
  function closeMdraidCreateModal() {
    const modal = $('#mdraid-create-modal');
    if (modal) modal.hidden = true;
    const err = $('#mdraid-create-error');
    if (err) err.textContent = '';
  }
  function mdraidMinDevices(level) {
    if (level === 'raid0' || level === 'raid1') return 2;
    if (level === 'raid5') return 3;
    return 4;
  }
  function updateMdraidSummary() {
    const levelEl = $('#mdraid-create-level');
    const level = levelEl ? levelEl.value : 'raid1';
    const chunkEl = $('#mdraid-create-chunk');
    if (chunkEl) {
      chunkEl.disabled = level === 'raid1';
      chunkEl.title = level === 'raid1' ? 'RAID 1 mirror does not use a chunk size' : '';
    }
    const selected = Array.from(document.querySelectorAll('#mdraid-create-devices input[type="checkbox"]:checked'));
    const total = selected.reduce((sum, el) => sum + (Number(el.dataset.size) || 0), 0);
    const levelLabel = levelEl && levelEl.selectedOptions && levelEl.selectedOptions[0] ? levelEl.selectedOptions[0].textContent : level;
    const min = mdraidMinDevices(level);
    const note = level === 'raid10' ? ` (even number, at least ${min})` : '';
    const label = $('#mdraid-create-summary');
    if (label) label.textContent = `${selected.length} device${selected.length === 1 ? '' : 's'} selected${selected.length ? ` · ${formatBytes(total)} total` : ''} · ${levelLabel} needs at least ${min}${note}`;
  }
  function openMdraidCreateModal() {
    closeStorageCreateMenu();
    const form = $('#mdraid-create-form');
    if (form) form.reset();
    const data = flattenStorage(state.storage || {});
    const devices = storageEmptyDevices(data);
    const box = $('#mdraid-create-devices');
    if (box) {
      box.innerHTML = storageDevicePickHtml(devices, 'mdraid');
      box.querySelectorAll('input[type="checkbox"]').forEach((el) => el.addEventListener('change', updateMdraidSummary));
    }
    const nameEl = $('#mdraid-create-name');
    if (nameEl) nameEl.value = 'md0';
    const levelEl = $('#mdraid-create-level');
    if (levelEl) levelEl.value = 'raid1';
    const chunkEl = $('#mdraid-create-chunk');
    if (chunkEl) chunkEl.value = '512';
    updateMdraidSummary();
    const err = $('#mdraid-create-error');
    if (err) err.textContent = '';
    const modal = $('#mdraid-create-modal');
    if (modal) modal.hidden = false;
    setTimeout(() => { if (nameEl) { nameEl.focus(); nameEl.select(); } }, 0);
  }
  function onMdraidCreateSubmit(e) {
    e.preventDefault();
    const err = $('#mdraid-create-error');
    if (err) err.textContent = '';
    const name = $('#mdraid-create-name').value.trim();
    const level = $('#mdraid-create-level').value;
    const chunk = $('#mdraid-create-chunk').value;
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(name)) {
      if (err) err.textContent = 'Array name must start with a letter or digit and use letters, digits, dots, dashes or underscores.';
      return;
    }
    if (!['raid0', 'raid1', 'raid5', 'raid6', 'raid10'].includes(level)) {
      if (err) err.textContent = 'Unsupported RAID level.';
      return;
    }
    if (level !== 'raid1' && !['64', '128', '256', '512', '1024'].includes(chunk)) {
      if (err) err.textContent = 'Unsupported chunk size.';
      return;
    }
    const paths = Array.from(document.querySelectorAll('#mdraid-create-devices input[type="checkbox"]:checked')).map((el) => el.value);
    const min = mdraidMinDevices(level);
    if (paths.length < min) {
      if (err) err.textContent = `Select at least ${min} devices for ${level.toUpperCase()}.`;
      return;
    }
    if (level === 'raid10' && paths.length % 2 !== 0) {
      if (err) err.textContent = 'RAID 10 needs an even number of devices.';
      return;
    }
    closeMdraidCreateModal();
    doResourceAction('storage', 'storage', 'mdraid-create', `Create MDRAID device ${name}`, {
      storage_name: name, storage_level: level, storage_chunk_kib: chunk, storage_devices: paths.join(','),
    });
  }
  function closeLvmCreateModal() {
    const modal = $('#lvm-create-modal');
    if (modal) modal.hidden = true;
    const err = $('#lvm-create-error');
    if (err) err.textContent = '';
  }
  function openLvmCreateModal(path) {
    const data = flattenStorage(state.storage || {});
    const vg = (data.volumeGroups || []).find((x) => x.path === path);
    if (!vg) return;
    $('#lvm-create-path').value = vg.path;
    $('#lvm-create-sub').textContent = `${vg.name} · ${formatBytes(vg.free)} free · extent ${formatBytes(vg.extent)}`;
    const nameEl = $('#lvm-create-name');
    nameEl.value = '';
    const freeMiB = Math.max(1, Math.floor(vg.free / 1048576));
    const sizeEl = $('#lvm-create-size');
    sizeEl.min = String(Math.max(1, Math.ceil((vg.extent || 1048576) / 1048576)));
    sizeEl.max = String(freeMiB);
    sizeEl.value = String(freeMiB);
    $('#lvm-create-hint').textContent = `Enter a name and size in MiB (1-${freeMiB} MiB, extent ${Math.max(1, Math.round((vg.extent || 1048576) / 1048576))} MiB). The new LV is activated automatically.`;
    const err = $('#lvm-create-error');
    if (err) err.textContent = '';
    $('#lvm-create-modal').hidden = false;
    setTimeout(() => nameEl.focus(), 0);
  }
  function onLvmCreateSubmit(e) {
    e.preventDefault();
    const err = $('#lvm-create-error');
    if (err) err.textContent = '';
    const path = $('#lvm-create-path').value.trim();
    const name = $('#lvm-create-name').value.trim();
    if (!/^[A-Za-z0-9+_.-]{1,127}$/.test(name) || name === '.' || name === '..' || name.startsWith('-')) {
      if (err) err.textContent = 'Logical volume name must be 1-127 letters, digits, plus, dot, dash or underscore.';
      return;
    }
    const data = flattenStorage(state.storage || {});
    const vg = (data.volumeGroups || []).find((x) => x.path === path);
    if (!vg) { if (err) err.textContent = 'Volume group was not found.'; return; }
    const mb = Number($('#lvm-create-size').value);
    if (!Number.isInteger(mb) || mb < 1) { if (err) err.textContent = 'Enter a positive whole number of MiB.'; return; }
    const bytes = mb * 1048576;
    if ((vg.extent || 0) > 0 && bytes < vg.extent) { if (err) err.textContent = 'Size must be at least one extent.'; return; }
    if (bytes > vg.free) { if (err) err.textContent = 'Size exceeds the free space in the volume group.'; return; }
    closeLvmCreateModal();
    doResourceAction('storage', vg.path, 'lvm-create-lv', `Create logical volume ${name}`, { lv_name: name, size_bytes: String(bytes) });
  }

  /* ------------------------------------------------------- network port dialog */
  function closePortModal() {
    const modal = $('#port-modal');
    if (modal) modal.hidden = true;
    const err = $('#port-error');
    if (err) err.textContent = '';
  }
  function syncPortFields() {
    const sel = $('#port-existing');
    const isNew = !sel || sel.value === '__new__';
    const fields = $('#port-new-fields');
    if (fields) fields.hidden = !isNew;
  }
  function openPortModal(master, allConnections) {
    $('#port-master').value = master.uuid || '';
    $('#port-title').textContent = `Add port to ${master.name || 'master'}`;
    $('#port-sub').textContent = `${master.kind || 'connection'} · ${master.uuid || ''}`;
    const sel = $('#port-existing');
    const candidates = (allConnections || []).filter((c) => c.uuid !== master.uuid && !c.master && (c.kind === '802-3-ethernet' || c.kind === 'vlan'));
    sel.innerHTML = '<option value="__new__">Create a new Ethernet profile</option>' + candidates.map((c) =>
      `<option value="${esc(c.uuid)}">${esc(c.name)} · ${esc(c.kind)}${c.device && c.device !== '--' ? ` · ${esc(c.device)}` : ''}</option>`).join('');
    const flat = state.network && !state.network.error ? flattenNetwork(state.network) : { devices: [] };
    const usedAsPort = new Set((allConnections || []).filter((c) => c.master && c.device && c.device !== '--').map((c) => c.device));
    let pool = flat.devices.filter((d) => d.name !== 'lo' && d.name !== master.device && !usedAsPort.has(d.name) && (d.type === 1 || d.type === 11));
    if (!pool.length) pool = flat.devices.filter((d) => d.name !== 'lo' && d.name !== master.device && !usedAsPort.has(d.name));
    const ifSel = $('#port-ifname');
    if (ifSel) ifSel.innerHTML = pool.length
      ? pool.map((d) => `<option value="${esc(d.name)}">${esc(d.name)} · ${esc(d.typeLabel)} · ${esc(d.stateLabel)}</option>`).join('')
      : '<option value="">No available interface</option>';
    $('#port-name').value = `${master.name || 'port'}-port`;
    const err = $('#port-error');
    if (err) err.textContent = '';
    syncPortFields();
    $('#port-modal').hidden = false;
    setTimeout(() => { const el = $('#port-ifname'); if (el) el.focus(); }, 0);
  }

  /* --------------------------------------------------- partition / fstab dialogs */
  function closeTableModal() {
    const modal = $('#table-modal');
    if (modal) modal.hidden = true;
    const err = $('#table-error');
    if (err) err.textContent = '';
  }
  function openTableModal(dev) {
    $('#table-modal').dataset.dev = dev.dev || '';
    $('#table-path').value = dev.path || '';
    $('#table-sub').textContent = `${dev.dev || 'device'} · ${formatBytes(dev.size)}${dev.tableType ? ` · existing ${dev.tableType} table` : ''}`;
    $('#table-type').value = 'gpt';
    const err = $('#table-error');
    if (err) err.textContent = '';
    $('#table-modal').hidden = false;
    setTimeout(() => { const el = $('#table-type'); if (el) el.focus(); }, 0);
  }

  function closePartitionModal() {
    const modal = $('#partition-modal');
    if (modal) modal.hidden = true;
    const err = $('#partition-error');
    if (err) err.textContent = '';
  }
  function openPartitionModal(dev) {
    $('#partition-modal').dataset.dev = dev.dev || '';
    $('#partition-path').value = dev.path || '';
    $('#partition-sub').textContent = `${dev.dev || 'device'} · ${formatBytes(dev.size)} · ${dev.tableType || 'partition'} table`;
    const sixteenths = Math.floor((Number(dev.size) || 0) / 1048576 / 4);
    $('#partition-size').value = Math.max(1, sixteenths);
    $('#partition-name').value = '';
    const err = $('#partition-error');
    if (err) err.textContent = '';
    $('#partition-modal').hidden = false;
    setTimeout(() => { const el = $('#partition-size'); if (el) el.focus(); el && el.select(); }, 0);
  }

  function closeResizePartitionModal() {
    const modal = $('#resize-partition-modal');
    if (modal) modal.hidden = true;
    const err = $('#resize-partition-error');
    if (err) err.textContent = '';
  }
  function openResizePartitionModal(dev) {
    $('#resize-partition-modal').dataset.dev = dev.dev || '';
    $('#resize-partition-path').value = dev.path || '';
    $('#resize-partition-sub').textContent = `${dev.dev || 'partition'} · current ${formatBytes(dev.size)}`;
    $('#resize-partition-size').value = Math.max(1, Math.round((Number(dev.size) || 1048576) / 1048576));
    const err = $('#resize-partition-error');
    if (err) err.textContent = '';
    $('#resize-partition-modal').hidden = false;
    setTimeout(() => { const el = $('#resize-partition-size'); if (el) el.focus(); el && el.select(); }, 0);
  }

  function closeFstabModal() {
    const modal = $('#fstab-modal');
    if (modal) modal.hidden = true;
    const err = $('#fstab-error');
    if (err) err.textContent = '';
  }
  function openFstabModal(dev, entry) {
    $('#fstab-modal').dataset.dev = dev.dev || '';
    $('#fstab-path').value = dev.path || '';
    $('#fstab-old-dir').value = entry ? entry.dir : '';
    $('#fstab-title').textContent = entry ? 'Edit fstab entry' : 'Add to /etc/fstab';
    $('#fstab-sub').textContent = `${dev.dev || 'device'} · ${dev.idType || 'filesystem'}${entry ? ` · ${entry.dir}` : ''}`;
    const isSwap = dev.idType === 'swap';
    $('#fstab-dir').value = entry ? entry.dir : (isSwap ? 'none' : ((dev.mounts && dev.mounts[0]) || '/mnt/data'));
    $('#fstab-type').value = entry ? entry.type : (dev.idType || 'ext4');
    $('#fstab-opts').value = entry ? entry.opts : 'defaults';
    $('#fstab-freq').value = entry ? entry.freq : '0';
    $('#fstab-passno').value = entry ? entry.passno : '0';
    const err = $('#fstab-error');
    if (err) err.textContent = '';
    $('#fstab-modal').hidden = false;
    setTimeout(() => { const el = $('#fstab-dir'); if (el) el.focus(); el && el.select(); }, 0);
  }

  /* ------------------------------------------------------------ files helpers/dialogs */
  let fileDialogData = null;
  let uploadInProgress = false;
  let uploadAbort = false;
  function joinFsPath(dir, name) {
    const base = dir === '/' ? '' : String(dir || '').replace(/\/+$/, '');
    return `${base}/${name}`;
  }
  function base64ToBytes(b64) {
    const bin = atob(b64 || '');
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }
  function bytesToBase64(bytes) {
    let s = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      s += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(s);
  }
  function decodeFileText(b64) {
    try { return new TextDecoder('utf-8').decode(base64ToBytes(b64)); } catch (_) { return ''; }
  }
  function encodeFileText(text) {
    return bytesToBase64(new TextEncoder().encode(text));
  }
  function closeFileEditModal() {
    const modal = $('#file-edit-modal');
    if (modal) modal.hidden = true;
    fileDialogData = null;
    const err = $('#file-edit-error');
    if (err) err.textContent = '';
  }
  function openFileNewModal() {
    if (!state.files || state.files.error) return;
    const modal = $('#file-edit-modal');
    modal.dataset.mode = 'new';
    fileDialogData = null;
    $('#file-edit-path').value = '';
    $('#file-edit-title').textContent = 'New file';
    $('#file-edit-sub').textContent = state.files.path || '/';
    $('#file-edit-name-field').hidden = false;
    $('#file-edit-name').value = '';
    const ta = $('#file-edit-content');
    ta.value = '';
    ta.disabled = false;
    ta.placeholder = '';
    $('#file-edit-hint').textContent = 'The new file is created in the current directory; existing files are not overwritten.';
    $('#file-edit-save').hidden = false;
    $('#file-edit-save').textContent = 'Create file';
    $('#file-edit-download').hidden = true;
    $('#file-edit-download').textContent = 'Download';
    const err = $('#file-edit-error');
    if (err) err.textContent = '';
    modal.hidden = false;
    setTimeout(() => { const el = $('#file-edit-name'); if (el) el.focus(); }, 0);
  }
  function openFileEditModal(data) {
    fileDialogData = data;
    const modal = $('#file-edit-modal');
    modal.dataset.mode = 'edit';
    $('#file-edit-path').value = data.path || '';
    const name = String(data.path || '').split('/').pop() || data.path || 'file';
    $('#file-edit-title').textContent = `Edit ${name}`;
    $('#file-edit-sub').textContent = `${data.path || ''} · ${formatBytes(data.size)}`;
    $('#file-edit-name-field').hidden = true;
    const ta = $('#file-edit-content');
    ta.value = data.binary ? '' : decodeFileText(data.content_b64);
    ta.disabled = !!data.binary;
    ta.placeholder = data.binary ? 'Binary file — download only' : '';
    $('#file-edit-hint').textContent = data.binary ? 'Binary files cannot be edited here; download a copy instead.' : 'Saving writes the file as root through the files helper and requires elevation. Text edits are limited to 4 MiB; larger files can be uploaded and downloaded.';
    $('#file-edit-save').hidden = !!data.binary;
    $('#file-edit-save').textContent = 'Save file';
    $('#file-edit-download').hidden = false;
    $('#file-edit-download').textContent = 'Download';
    const err = $('#file-edit-error');
    if (err) err.textContent = '';
    modal.hidden = false;
    setTimeout(() => { if (!data.binary) { const el = $('#file-edit-content'); if (el) el.focus(); } }, 0);
  }
  function openFileLargeModal(path, size) {
    fileDialogData = { path, size, binary: true, downloadOnly: true, content_b64: null };
    const modal = $('#file-edit-modal');
    modal.dataset.mode = 'download';
    $('#file-edit-path').value = path || '';
    const name = String(path || '').split('/').pop() || path || 'file';
    $('#file-edit-title').textContent = `Download ${name}`;
    $('#file-edit-sub').textContent = `${path || ''} · ${formatBytes(size)}`;
    $('#file-edit-name-field').hidden = true;
    const ta = $('#file-edit-content');
    ta.value = '';
    ta.disabled = true;
    ta.placeholder = 'File is larger than the 4 MiB inline editor limit. Use Download to save it.';
    $('#file-edit-hint').textContent = 'Large files are streamed in chunks to disk; no upload/download size cap (uploads are limited to 100 GiB per file).';
    $('#file-edit-save').hidden = true;
    $('#file-edit-download').hidden = false;
    $('#file-edit-download').textContent = 'Download';
    const err = $('#file-edit-error');
    if (err) err.textContent = '';
    modal.hidden = false;
  }
  async function downloadFilePath(path, name, size, fallbackB64) {
    const btn = $('#file-edit-download');
    const setBtn = (label) => { const modal = $('#file-edit-modal'); if (btn && modal && !modal.hidden) btn.textContent = label; };
    const total = Number(size) || 0;
    const chunk = 4 * 1024 * 1024;
    let writable = null;
    if (typeof window.showSaveFilePicker === 'function') {
      try {
        const handle = await window.showSaveFilePicker({ suggestedName: name });
        writable = await handle.createWritable();
      } catch (err) {
        if (err && err.name === 'AbortError') return;
        writable = null;
      }
    }
    try {
      if (writable) {
        let offset = 0;
        while (total === 0 || offset < total) {
          setBtn(total ? `Downloading ${Math.floor(offset * 100 / total)}%` : 'Downloading…');
          const res = await fetch(`/api/files/download?path=${encodeURIComponent(path)}&offset=${offset}&limit=${chunk}`);
          if (!res.ok) {
            let msg = `HTTP ${res.status}`;
            try { const j = await res.json(); if (j && j.message) msg = j.message; } catch (_) {}
            if (res.status === 401) handleUnauthorized();
            throw new Error(msg);
          }
          const buf = await res.arrayBuffer();
          if (buf.byteLength === 0) break;
          await writable.write(new Uint8Array(buf));
          offset += buf.byteLength;
          if (buf.byteLength < chunk) break;
        }
        await writable.close();
        writable = null;
        toast('ok', `Downloaded ${name}`, formatBytes(total || offset));
        return;
      }
      if (fallbackB64 !== undefined && fallbackB64 !== null && total <= 16 * 1024 * 1024) {
        const blob = new Blob([base64ToBytes(fallbackB64)], { type: 'application/octet-stream' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        toast('ok', `Downloaded ${name}`, formatBytes(total));
        return;
      }
      const parts = [];
      let offset = 0;
      while (total === 0 || offset < total) {
        setBtn(total ? `Downloading ${Math.floor(offset * 100 / total)}%` : 'Downloading…');
        const res = await fetch(`/api/files/download?path=${encodeURIComponent(path)}&offset=${offset}&limit=${chunk}`);
        if (!res.ok) {
          let msg = `HTTP ${res.status}`;
          try { const j = await res.json(); if (j && j.message) msg = j.message; } catch (_) {}
          if (res.status === 401) handleUnauthorized();
          throw new Error(msg);
        }
        const buf = await res.arrayBuffer();
        if (buf.byteLength === 0) break;
        parts.push(buf);
        offset += buf.byteLength;
        if (buf.byteLength < chunk) break;
      }
      const blob = new Blob(parts, { type: 'application/octet-stream' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast('ok', `Downloaded ${name}`, formatBytes(total || offset));
    } catch (err) {
      if (writable) { try { await writable.abort(); } catch (_) {} }
      toast('error', 'Download failed', (err && err.message) || 'request failed');
    } finally {
      setBtn('Download');
    }
  }
  function downloadFileDialog() {
    if (!fileDialogData) return;
    const path = fileDialogData.path || '';
    const name = String(path || 'download').split('/').pop() || 'download';
    const fallback = fileDialogData.content_b64 === null ? undefined : (fileDialogData.content_b64 || '');
    downloadFilePath(path, name, Number(fileDialogData.size) || 0, fallback);
  }

  /* ---------------------------------------------------------- large uploads */
  function setUploadStatus(text, loaded, total) {
    const box = $('#file-upload-status');
    if (!box) return;
    box.hidden = false;
    const txt = $('#file-upload-text');
    const pct = $('#file-upload-pct');
    const fill = $('#file-upload-fill');
    if (txt) txt.textContent = text;
    const p = total > 0 ? Math.max(0, Math.min(100, Math.floor(loaded * 100 / total))) : 0;
    if (pct) pct.textContent = total > 0 ? `${p}%` : '';
    if (fill) fill.style.width = `${p}%`;
  }
  function hideUploadStatus() {
    const box = $('#file-upload-status');
    if (box) box.hidden = true;
  }
  async function startUploadBatch(files, dir, existingSet) {
    if (uploadInProgress) return;
    uploadInProgress = true;
    uploadAbort = false;
    const totalBytes = files.reduce((n, f) => n + (Number(f.size) || 0), 0);
    let doneBytes = 0;
    try {
      for (let idx = 0; idx < files.length; idx++) {
        if (uploadAbort) { const e = new Error('cancelled'); e.cancelled = true; throw e; }
        const file = files[idx];
        const target = joinFsPath(dir, file.name);
        const exclusive = !existingSet.has(file.name);
        let start;
        try {
          start = await requestJson('/api/files/upload/start', {
            method: 'POST',
            body: JSON.stringify({ path: target, size: file.size, exclusive }),
          });
        } catch (err) {
          if (err.status === 403 && err.code === 'auth_required') {
            uploadInProgress = false;
            uploadAbort = false;
            hideUploadStatus();
            openAuthModal({ type: 'upload', files: files.slice(idx), dir, existingSet: Array.from(existingSet) }, err.message);
            return;
          }
          throw err;
        }
        const id = start.id;
        const chunkSize = Number(start.chunk_size) || 8 * 1024 * 1024;
        let offset = 0;
        let committed = false;
        try {
          while (offset < file.size) {
            if (uploadAbort) { const e = new Error('cancelled'); e.cancelled = true; throw e; }
            const end = Math.min(file.size, offset + chunkSize);
            const buf = await file.slice(offset, end).arrayBuffer();
            const res = await fetch(`/api/files/upload/chunk?id=${encodeURIComponent(id)}`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/octet-stream', 'X-CSRF-Token': state.csrf },
              body: buf,
            });
            if (!res.ok) {
              let data = null;
              try { data = await res.json(); } catch (_) {}
              if (res.status === 401) handleUnauthorized();
              const err = new Error((data && data.message) || `HTTP ${res.status}`);
              err.status = res.status;
              err.code = data && data.code;
              throw err;
            }
            offset += buf.byteLength;
            doneBytes += buf.byteLength;
            setUploadStatus(`Uploading ${file.name}${files.length > 1 ? ` (${idx + 1}/${files.length})` : ''}`, doneBytes, totalBytes);
          }
          await requestJson('/api/files/upload/finish', { method: 'POST', body: JSON.stringify({ id }) });
          committed = true;
        } finally {
          if (!committed) {
            try { await requestJson('/api/files/upload/cancel', { method: 'POST', body: JSON.stringify({ id }) }); } catch (_) {}
          }
        }
      }
      const label = files.length === 1 ? `Uploaded ${files[0].name}` : `Uploaded ${files.length} files`;
      toast('ok', label, formatBytes(totalBytes));
      if (state.page === 'files') {
        await loadFiles(dir);
        renderFiles();
      }
    } catch (err) {
      hideUploadStatus();
      if (err && err.cancelled) {
        toast('error', 'Upload cancelled', '');
      } else {
        toast('error', 'Upload failed', (err && err.message) || 'request failed');
        if (state.page === 'files') {
          await loadFiles(dir);
          renderFiles();
        }
      }
    } finally {
      uploadInProgress = false;
      uploadAbort = false;
      hideUploadStatus();
    }
  }
  async function chooseUploadFiles(fileList, dir, allEntries) {
    if (uploadInProgress) {
      toast('error', 'Upload in progress', 'Wait for the current upload to finish or cancel it.');
      return;
    }
    const files = Array.from(fileList || []);
    if (!files.length) return;
    const accepted = [];
    const existing = new Set();
    for (const f of files) {
      if (allEntries.some((e) => e.name === f.name)) {
        const ok = await confirmAction('Overwrite file', `${f.name} already exists in ${dir}. Overwrite it?`, 'Overwrite');
        if (!ok) continue;
        existing.add(f.name);
      }
      accepted.push(f);
    }
    if (accepted.length) startUploadBatch(accepted, dir, existing);
  }

  function closeFileRenameModal() {
    const modal = $('#file-rename-modal');
    if (modal) modal.hidden = true;
    const err = $('#file-rename-error');
    if (err) err.textContent = '';
  }
  function openFileRenameModal(entry) {
    $('#file-rename-path').value = entry.path || '';
    $('#file-rename-sub').textContent = entry.path || '';
    $('#file-rename-name').value = entry.name || '';
    const err = $('#file-rename-error');
    if (err) err.textContent = '';
    $('#file-rename-modal').hidden = false;
    setTimeout(() => { const el = $('#file-rename-name'); if (el) el.focus(); el && el.select(); }, 0);
  }

  function closeFileMkdirModal() {
    const modal = $('#file-mkdir-modal');
    if (modal) modal.hidden = true;
    const err = $('#file-mkdir-error');
    if (err) err.textContent = '';
  }
  function openFileMkdirModal() {
    if (!state.files || state.files.error) return;
    $('#file-mkdir-sub').textContent = state.files.path || '/';
    $('#file-mkdir-name').value = '';
    const err = $('#file-mkdir-error');
    if (err) err.textContent = '';
    $('#file-mkdir-modal').hidden = false;
    setTimeout(() => { const el = $('#file-mkdir-name'); if (el) el.focus(); }, 0);
  }

  /* ---------------------------------------------------- container dialogs */
  let imagePullMode = 'search';
  let imagePullResults = [];
  let imagePullSelected = -1;
  function syncContainerRunPod() {
    const podSel = $('#container-pod');
    const ports = $('#container-ports');
    if (!podSel || !ports) return;
    const inPod = !!podSel.value;
    ports.disabled = inPod;
    ports.placeholder = inPod ? 'Set ports on the pod' : '8080:80,8443:443';
    if (inPod) ports.value = '';
  }
  function closeContainerRunModal() {
    const modal = $('#container-run-modal');
    if (modal) modal.hidden = true;
    const err = $('#container-run-error');
    if (err) err.textContent = '';
  }
  function openContainerRunModal(prefillImage = '') {
    const form = $('#container-run-form');
    if (form) form.reset();
    const preset = typeof prefillImage === 'string' ? prefillImage.trim() : '';
    const imageEl = $('#container-image');
    if (imageEl && preset) imageEl.value = preset;
    const pods = state.containers && !state.containers.error ? flattenContainers(state.containers).pods : [];
    const podSel = $('#container-pod');
    if (podSel) {
      podSel.innerHTML = '<option value="">None (standalone container)</option>' + pods.map((p) => `<option value="${esc(p.name)}">${esc(p.name)} (${esc(p.status || p.state || 'pod')})</option>`).join('');
      podSel.value = '';
    }
    const err = $('#container-run-error');
    if (err) err.textContent = '';
    syncContainerRunPod();
    $('#container-run-modal').hidden = false;
    setTimeout(() => { const el = preset ? $('#container-name') : imageEl; if (el) el.focus(); }, 0);
  }
  function closePodCreateModal() {
    const modal = $('#pod-create-modal');
    if (modal) modal.hidden = true;
    const err = $('#pod-create-error');
    if (err) err.textContent = '';
  }
  function openPodCreateModal() {
    const form = $('#pod-create-form');
    if (form) form.reset();
    const err = $('#pod-create-error');
    if (err) err.textContent = '';
    $('#pod-create-modal').hidden = false;
    setTimeout(() => { const el = $('#pod-name'); if (el) el.focus(); }, 0);
  }
  function imageRefWithTag(name, tag) {
    const base = String(name || '').trim();
    if (!base) return '';
    if (base.includes('@')) return base;
    const last = base.split('/').pop() || '';
    if (last.includes(':')) return base;
    const t = String(tag || '').trim();
    return t ? `${base}:${t}` : base;
  }
  function updateImagePullSubmitState() {
    const btn = $('#image-pull-save');
    if (!btn) return;
    btn.disabled = imagePullMode === 'search' && imagePullSelected < 0;
  }
  function setPullMode(mode) {
    imagePullMode = mode === 'direct' ? 'direct' : 'search';
    document.querySelectorAll('[data-pull-mode]').forEach((btn) => {
      const on = btn.dataset.pullMode === imagePullMode;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    const sp = $('#pull-search-pane');
    if (sp) sp.hidden = imagePullMode !== 'search';
    const dp = $('#pull-direct-pane');
    if (dp) dp.hidden = imagePullMode !== 'direct';
    updateImagePullSubmitState();
    setTimeout(() => { const el = imagePullMode === 'search' ? $('#image-search-q') : $('#image-pull-image'); if (el) el.focus(); }, 0);
  }
  function renderImageSearchResults() {
    const box = $('#image-search-results');
    if (!box) return;
    if (!imagePullResults.length) {
      box.innerHTML = '<div class="pull-empty">No images found. Try another search term or registry, or use Direct reference.</div>';
      updateImagePullSubmitState();
      return;
    }
    box.innerHTML = imagePullResults.map((r, i) => {
      const name = String(r.Name || '');
      const desc = String(r.Description || 'No description');
      const stars = Number(r.Stars || 0);
      const official = r.Official && String(r.Official).trim() ? 'Official' : '';
      const automated = r.Automated && String(r.Automated).trim() ? 'Automated' : '';
      const index = String(r.Index || name.split('/')[0] || 'registry');
      return `<label class="pull-result${i === imagePullSelected ? ' active' : ''}">
        <input type="radio" name="pull-result" value="${i}" ${i === imagePullSelected ? 'checked' : ''}>
        <span class="pull-result-body">
          <span class="pull-result-name mono">${esc(name)}</span>
          <span class="pull-result-desc">${esc(desc)}</span>
          <span class="pull-result-meta"><span class="badge">${esc(index)}</span>${official ? `<span class="badge ok">${official}</span>` : ''}${automated ? `<span class="badge">${automated}</span>` : ''}${stars > 0 ? `<span>★ ${esc(stars)}</span>` : ''}</span>
        </span>
      </label>`;
    }).join('');
    updateImagePullSubmitState();
  }
  async function runImageSearch() {
    const qEl = $('#image-search-q');
    const q = qEl ? qEl.value.trim() : '';
    const err = $('#image-pull-error');
    if (err) err.textContent = '';
    if (!q) { if (err) err.textContent = 'Enter a search term.'; if (qEl) qEl.focus(); return; }
    const reg = $('#image-search-registry') ? $('#image-search-registry').value : 'all';
    const status = $('#image-search-status');
    const box = $('#image-search-results');
    const btn = $('#image-search-btn');
    imagePullResults = [];
    imagePullSelected = -1;
    updateImagePullSubmitState();
    if (status) status.textContent = 'Searching…';
    if (btn) btn.disabled = true;
    if (box) box.innerHTML = '<div class="pull-empty">Searching registries…</div>';
    try {
      const data = await requestJson(`/api/containers/search?q=${encodeURIComponent(q)}&registry=${encodeURIComponent(reg)}&limit=12`);
      imagePullResults = Array.isArray(data.results) ? data.results : [];
      if (status) status.textContent = `${imagePullResults.length} result${imagePullResults.length === 1 ? '' : 's'}`;
      renderImageSearchResults();
    } catch (e2) {
      if (err) err.textContent = e2.message || 'Image search failed.';
      if (status) status.textContent = '';
      if (box) box.innerHTML = '<div class="pull-empty">Search failed. Check the registry or try again.</div>';
    } finally {
      if (btn) btn.disabled = false;
    }
  }
  function closeImagePullModal() {
    const modal = $('#image-pull-modal');
    if (modal) modal.hidden = true;
    const err = $('#image-pull-error');
    if (err) err.textContent = '';
  }
  function openImagePullModal() {
    const form = $('#image-pull-form');
    if (form) form.reset();
    const err = $('#image-pull-error');
    if (err) err.textContent = '';
    const reg = $('#image-search-registry'); if (reg) reg.value = 'all';
    const tag = $('#image-search-tag'); if (tag) tag.value = 'latest';
    const status = $('#image-search-status'); if (status) status.textContent = '';
    const box = $('#image-search-results'); if (box) box.innerHTML = '<div class="pull-empty">Enter a name and run Search to find images.</div>';
    imagePullResults = [];
    imagePullSelected = -1;
    setPullMode('search');
    $('#image-pull-modal').hidden = false;
    setTimeout(() => { const el = $('#image-search-q'); if (el) el.focus(); }, 0);
  }
  function closeSelinuxRestoreconModal() {
    const modal = $('#selinux-restorecon-modal');
    if (modal) modal.hidden = true;
    const err = $('#selinux-restorecon-error');
    if (err) err.textContent = '';
  }
  function openSelinuxRestoreconModal() {
    const form = $('#selinux-restorecon-form');
    if (form) form.reset();
    const err = $('#selinux-restorecon-error');
    if (err) err.textContent = '';
    $('#selinux-restorecon-modal').hidden = false;
    setTimeout(() => { const el = $('#selinux-restorecon-path'); if (el) el.focus(); }, 0);
  }
  function closeFirewallRuleModal() {
    const modal = $('#firewall-rule-modal');
    if (modal) modal.hidden = true;
    const err = $('#firewall-rule-error');
    if (err) err.textContent = '';
  }
  function syncFirewallRuleFields() {
    const type = $('#fw-rule-type').value;
    const label = $('#fw-rule-value-label');
    const input = $('#fw-rule-value');
    const hint = $('#fw-rule-hint');
    if (type === 'port') {
      if (label) label.textContent = 'Port / range';
      if (input) input.placeholder = '8080/tcp or 8000-8100/udp';
      if (hint) hint.textContent = 'Use port/protocol; ranges use start-end/protocol (tcp, udp, sctp or dccp).';
    } else if (type === 'rich') {
      if (label) label.textContent = 'Rich rule';
      if (input) input.placeholder = 'rule family="ipv4" source address="203.0.113.0/24" accept';
      if (hint) hint.textContent = 'Passed to firewall-cmd --add-rich-rule (max 512 printable characters).';
    } else {
      if (label) label.textContent = 'Service name';
      if (input) input.placeholder = 'http';
      if (hint) hint.textContent = 'Service names come from firewalld (e.g. http, https, ssh).';
    }
  }
  function openFirewallRuleModal(zoneName) {
    if (!state.firewall || !state.firewall.running) {
      toast('error', 'firewalld is not running', 'Start firewalld before adding rules.');
      return;
    }
    const zones = state.firewall.zones || [];
    const sel = $('#fw-rule-zone');
    sel.innerHTML = zones.map((z) => `<option value="${esc(z.name)}">${esc(z.name)}${z.default ? ' (default)' : ''}</option>`).join('');
    if (zoneName && zones.some((z) => z.name === zoneName)) sel.value = zoneName;
    else if (state.firewall.default_zone) sel.value = state.firewall.default_zone;
    $('#fw-rule-type').value = 'service';
    const input = $('#fw-rule-value');
    input.value = '';
    const err = $('#firewall-rule-error');
    if (err) err.textContent = '';
    syncFirewallRuleFields();
    $('#firewall-rule-modal').hidden = false;
    setTimeout(() => { if (input) input.focus(); }, 0);
  }
  function closeContainerLogsModal() {
    const modal = $('#container-logs-modal');
    if (modal) modal.hidden = true;
  }
  async function openContainerLogsModal(entry) {
    $('#container-logs-title').textContent = `Logs · ${entry.name || entry.id}`;
    $('#container-logs-sub').textContent = `${entry.id} · ${entry.image || ''}`;
    const pre = $('#container-logs-body');
    pre.textContent = 'Loading logs…';
    $('#container-logs-modal').hidden = false;
    try {
      const data = await requestJson(`/api/containers/logs?id=${encodeURIComponent(entry.id)}&tail=200`);
      pre.textContent = (data && data.logs) ? data.logs : '(no log output)';
    } catch (err) {
      pre.textContent = `Could not load logs: ${err.message}`;
    }
  }

  function buildChrome() {
    $('#nav').innerHTML = NAV.map((p) =>
      `<button class="nav-item" type="button" data-page="${p.id}" aria-label="${esc(p.label)}">${icon(p.id)}<span class="nav-label">${esc(p.label)}</span></button>`
    ).join('');
    $('#refresh').innerHTML = icon('refresh');
    $('#logout').innerHTML = icon('logout');
    applySidebarState();
    applyTheme();
    bindTooltips();
    $('#sidebar-toggle').addEventListener('click', toggleSidebar);
    $('#nav').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-page]');
      if (btn) go(btn.dataset.page);
    });
    $('#refresh').addEventListener('click', () => refreshNow());
    $('#theme-toggle').addEventListener('click', toggleTheme);
    $('#logout').addEventListener('click', () => logoutNow(''));
    $('#login-form').addEventListener('submit', onLoginSubmit);
    $('#auth-form').addEventListener('submit', onElevateSubmit);
    $('#elev-cancel').addEventListener('click', closeAuthModal);
    $('#auth-modal').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) closeAuthModal(); });
    // floating info / back to top
    $('#info-toggle').addEventListener('click', () => setInfoOpen($('#info-popover').hidden));
    $('#info-close').addEventListener('click', closeInfo);
    $('#back-top').addEventListener('click', () => { const v = $('#view'); if (v) { v.scrollTop = 0; updateBackTop(); } });
    $('#view').addEventListener('scroll', updateBackTop, { passive: true });
    document.addEventListener('click', hideTooltip);
    document.addEventListener('mousedown', (e) => {
      if ($('#info-popover').hidden) return;
      if (e.target.closest('#float-tools')) return;
      closeInfo();
    });
    // dialogs
    $('#network-form').addEventListener('submit', onNetworkSubmit);
    $('#network-cancel').addEventListener('click', closeNetworkModal);
    $('#network-close').addEventListener('click', closeNetworkModal);
    $('#network-modal').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) closeNetworkModal(); });
    $('#label-form').addEventListener('submit', onLabelSubmit);
    $('#label-cancel').addEventListener('click', closeLabelModal);
    $('#label-close').addEventListener('click', closeLabelModal);
    $('#label-modal').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) closeLabelModal(); });
    $('#add-network-form').addEventListener('submit', onAddNetworkSubmit);
    $('#add-network-cancel').addEventListener('click', closeAddNetworkModal);
    $('#add-network-close').addEventListener('click', closeAddNetworkModal);
    $('#add-network-modal').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) closeAddNetworkModal(); });
    $('#add-conn-type').addEventListener('change', syncAddNetworkFields);
    $('#add-ifname-select').addEventListener('change', syncAddNetworkFields);
    $('#add-parent').addEventListener('change', syncAddNetworkFields);
    $('#add-vlan-id').addEventListener('input', syncAddNetworkFields);
    $('#add-ifname').addEventListener('input', syncAddNetworkFields);
    $('#mount-form').addEventListener('submit', onMountSubmit);
    $('#mount-cancel').addEventListener('click', closeMountModal);
    $('#mount-close').addEventListener('click', closeMountModal);
    $('#mount-modal').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) closeMountModal(); });
    $('#format-form').addEventListener('submit', onFormatSubmit);
    $('#format-cancel').addEventListener('click', closeFormatModal);
    $('#format-close').addEventListener('click', closeFormatModal);
    $('#format-modal').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) closeFormatModal(); });
    $('#resize-form').addEventListener('submit', onResizeSubmit);
    $('#resize-cancel').addEventListener('click', closeResizeModal);
    $('#resize-close').addEventListener('click', closeResizeModal);
    $('#resize-modal').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) closeResizeModal(); });
    $('#lvm-resize-form').addEventListener('submit', onLvmResizeSubmit);
    $('#lvm-resize-cancel').addEventListener('click', closeLvmResizeModal);
    $('#lvm-resize-close').addEventListener('click', closeLvmResizeModal);
    $('#lvm-resize-modal').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) closeLvmResizeModal(); });
    $('#lvm-create-form').addEventListener('submit', onLvmCreateSubmit);
    $('#lvm-create-cancel').addEventListener('click', closeLvmCreateModal);
    $('#lvm-create-close').addEventListener('click', closeLvmCreateModal);
    $('#lvm-create-modal').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) closeLvmCreateModal(); });
    $('#lvm-vg-form').addEventListener('submit', onLvmVgSubmit);
    $('#lvm-vg-cancel').addEventListener('click', closeLvmVgModal);
    $('#lvm-vg-close').addEventListener('click', closeLvmVgModal);
    $('#lvm-vg-modal').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) closeLvmVgModal(); });
    $('#mdraid-create-form').addEventListener('submit', onMdraidCreateSubmit);
    $('#mdraid-create-cancel').addEventListener('click', closeMdraidCreateModal);
    $('#mdraid-create-close').addEventListener('click', closeMdraidCreateModal);
    $('#mdraid-create-modal').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) closeMdraidCreateModal(); });
    $('#mdraid-create-level').addEventListener('change', updateMdraidSummary);
    document.addEventListener('click', () => closeStorageCreateMenu());
    $('#port-form').addEventListener('submit', onPortSubmit);
    $('#port-cancel').addEventListener('click', closePortModal);
    $('#port-close').addEventListener('click', closePortModal);
    $('#port-modal').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) closePortModal(); });
    $('#port-existing').addEventListener('change', syncPortFields);
    $('#table-form').addEventListener('submit', onTableSubmit);
    $('#table-cancel').addEventListener('click', closeTableModal);
    $('#table-close').addEventListener('click', closeTableModal);
    $('#table-modal').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) closeTableModal(); });
    $('#partition-form').addEventListener('submit', onPartitionSubmit);
    $('#partition-cancel').addEventListener('click', closePartitionModal);
    $('#partition-close').addEventListener('click', closePartitionModal);
    $('#partition-modal').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) closePartitionModal(); });
    $('#resize-partition-form').addEventListener('submit', onResizePartitionSubmit);
    $('#resize-partition-cancel').addEventListener('click', closeResizePartitionModal);
    $('#resize-partition-close').addEventListener('click', closeResizePartitionModal);
    $('#resize-partition-modal').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) closeResizePartitionModal(); });
    $('#fstab-form').addEventListener('submit', onFstabSubmit);
    $('#fstab-cancel').addEventListener('click', closeFstabModal);
    $('#fstab-close').addEventListener('click', closeFstabModal);
    $('#fstab-modal').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) closeFstabModal(); });
    $('#file-edit-form').addEventListener('submit', onFileEditSubmit);
    $('#file-edit-cancel').addEventListener('click', closeFileEditModal);
    $('#file-edit-close').addEventListener('click', closeFileEditModal);
    $('#file-edit-download').addEventListener('click', downloadFileDialog);
    $('#file-edit-modal').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) closeFileEditModal(); });
    $('#file-rename-form').addEventListener('submit', onFileRenameSubmit);
    $('#file-rename-cancel').addEventListener('click', closeFileRenameModal);
    $('#file-rename-close').addEventListener('click', closeFileRenameModal);
    $('#file-rename-modal').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) closeFileRenameModal(); });
    $('#file-mkdir-form').addEventListener('submit', onFileMkdirSubmit);
    $('#file-mkdir-cancel').addEventListener('click', closeFileMkdirModal);
    $('#file-mkdir-close').addEventListener('click', closeFileMkdirModal);
    $('#file-mkdir-modal').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) closeFileMkdirModal(); });
    $('#smb-share-form').addEventListener('submit', onSmbShareSubmit);
    $('#smb-share-group-filter').addEventListener('input', (e) => filterShareGroupOptions(e.target, 'smb-share-groups'));
    $('#user-create-form').addEventListener('submit', onUserCreateSubmit);
    $('#user-create-cancel').addEventListener('click', closeUserModals);
    $('#user-create-close').addEventListener('click', closeUserModals);
    $('#user-create-modal').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) closeUserModals(); });
    $('#user-password-form').addEventListener('submit', onUserPasswordSubmit);
    $('#user-password-cancel').addEventListener('click', closeUserModals);
    $('#user-password-close').addEventListener('click', closeUserModals);
    $('#user-password-modal').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) closeUserModals(); });
    $('#user-groups-form').addEventListener('submit', onUserGroupsSubmit);
    $('#user-groups-cancel').addEventListener('click', closeUserModals);
    $('#user-groups-close').addEventListener('click', closeUserModals);
    $('#user-groups-modal').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) closeUserModals(); });
    $('#user-groups-filter').addEventListener('input', (e) => filterUserGroupOptions(e.target, 'user-groups-list'));
    $('#group-create-form').addEventListener('submit', onGroupCreateSubmit);
    $('#group-create-cancel').addEventListener('click', closeUserModals);
    $('#group-create-close').addEventListener('click', closeUserModals);
    $('#group-create-modal').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) closeUserModals(); });
    $('#smb-share-cancel').addEventListener('click', closeSmbShareModal);
    $('#smb-share-close').addEventListener('click', closeSmbShareModal);
    $('#smb-share-modal').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) closeSmbShareModal(); });
    $('#smb-user-form').addEventListener('submit', onSmbUserSubmit);
    $('#smb-user-cancel').addEventListener('click', closeSmbUserModal);
    $('#smb-user-close').addEventListener('click', closeSmbUserModal);
    $('#smb-user-modal').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) closeSmbUserModal(); });
    $('#nfs-share-form').addEventListener('submit', onNfsShareSubmit);
    $('#nfs-share-cancel').addEventListener('click', closeNfsShareModal);
    $('#nfs-share-close').addEventListener('click', closeNfsShareModal);
    $('#nfs-share-modal').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) closeNfsShareModal(); });
    $('#iscsi-target-form').addEventListener('submit', onIscsiTargetSubmit);
    $('#iscsi-target-cancel').addEventListener('click', closeIscsiTargetModal);
    $('#iscsi-target-close').addEventListener('click', closeIscsiTargetModal);
    $('#iscsi-target-modal').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) closeIscsiTargetModal(); });
    $('#iscsi-share-type').addEventListener('change', syncIscsiTypeFields);
    $('#backup-add-repo-form').addEventListener('submit', onBackupAddSubmit);
    $('#backup-add-repo-cancel').addEventListener('click', closeBackupAddModal);
    $('#backup-add-repo-close').addEventListener('click', closeBackupAddModal);
    $('#backup-add-repo-modal').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) closeBackupAddModal(); });
    $('#backup-add-type').addEventListener('change', syncBackupAddFields);
    $('#backup-rule-form').addEventListener('submit', onBackupRuleSubmit);
    $('#backup-rule-cancel').addEventListener('click', closeBackupRuleModal);
    $('#backup-rule-close').addEventListener('click', closeBackupRuleModal);
    $('#backup-rule-modal').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) closeBackupRuleModal(); });
    $('#backup-rule-schedule-kind').addEventListener('change', syncBackupRuleScheduleFields);
    $('#backup-run-form').addEventListener('submit', onBackupRunSubmit);
    $('#backup-run-cancel').addEventListener('click', closeBackupRunModal);
    $('#backup-run-close').addEventListener('click', closeBackupRunModal);
    $('#backup-run-modal').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) closeBackupRunModal(); });
    $('#backup-restore-form').addEventListener('submit', onBackupRestoreSubmit);
    $('#backup-restore-cancel').addEventListener('click', closeBackupRestoreModal);
    $('#backup-restore-close').addEventListener('click', closeBackupRestoreModal);
    $('#backup-restore-modal').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) closeBackupRestoreModal(); });
    $('#container-run-form').addEventListener('submit', onContainerRunSubmit);
    $('#container-run-cancel').addEventListener('click', closeContainerRunModal);
    $('#container-run-close').addEventListener('click', closeContainerRunModal);
    $('#container-run-modal').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) closeContainerRunModal(); });
    $('#container-pod').addEventListener('change', syncContainerRunPod);
    $('#pod-create-form').addEventListener('submit', onPodCreateSubmit);
    $('#pod-create-cancel').addEventListener('click', closePodCreateModal);
    $('#pod-create-close').addEventListener('click', closePodCreateModal);
    $('#pod-create-modal').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) closePodCreateModal(); });
    $('#container-logs-close').addEventListener('click', closeContainerLogsModal);
    $('#container-logs-done').addEventListener('click', closeContainerLogsModal);
    $('#container-logs-modal').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) closeContainerLogsModal(); });
    $('#image-pull-form').addEventListener('submit', onImagePullSubmit);
    $('#image-pull-cancel').addEventListener('click', closeImagePullModal);
    $('#image-pull-close').addEventListener('click', closeImagePullModal);
    $('#image-pull-modal').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) closeImagePullModal(); });
    document.querySelectorAll('[data-pull-mode]').forEach((btn) => btn.addEventListener('click', () => setPullMode(btn.dataset.pullMode)));
    $('#image-search-btn').addEventListener('click', runImageSearch);
    $('#image-search-q').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); runImageSearch(); } });
    $('#image-search-registry').addEventListener('change', () => { const q = $('#image-search-q').value.trim(); if (q) runImageSearch(); });
    $('#image-search-results').addEventListener('change', (e) => {
      const input = e.target.closest('input[name="pull-result"]');
      if (!input) return;
      imagePullSelected = Number(input.value);
      document.querySelectorAll('#image-search-results .pull-result').forEach((el, idx) => el.classList.toggle('active', idx === imagePullSelected));
      updateImagePullSubmitState();
    });
    $('#selinux-restorecon-form').addEventListener('submit', onSelinuxRestoreconSubmit);
    $('#selinux-restorecon-cancel').addEventListener('click', closeSelinuxRestoreconModal);
    $('#selinux-restorecon-close').addEventListener('click', closeSelinuxRestoreconModal);
    $('#selinux-restorecon-modal').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) closeSelinuxRestoreconModal(); });
    $('#firewall-rule-form').addEventListener('submit', onFirewallRuleSubmit);
    $('#firewall-rule-cancel').addEventListener('click', closeFirewallRuleModal);
    $('#firewall-rule-close').addEventListener('click', closeFirewallRuleModal);
    $('#firewall-rule-modal').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) closeFirewallRuleModal(); });
    $('#fw-rule-type').addEventListener('change', syncFirewallRuleFields);
    $('#vm-create-form').addEventListener('submit', onVmCreateSubmit);
    $('#vm-create-cancel').addEventListener('click', () => closeVmModal('vm-create-modal'));
    $('#vm-create-close').addEventListener('click', () => closeVmModal('vm-create-modal'));
    $('#vm-create-modal').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) closeVmModal('vm-create-modal'); });
    $('#vm-clone-form').addEventListener('submit', onVmCloneSubmit);
    $('#vm-clone-cancel').addEventListener('click', () => closeVmModal('vm-clone-modal'));
    $('#vm-clone-close').addEventListener('click', () => closeVmModal('vm-clone-modal'));
    $('#vm-clone-modal').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) closeVmModal('vm-clone-modal'); });
    $('#vm-iso-form').addEventListener('submit', onVmIsoSubmit);
    $('#vm-iso-cancel').addEventListener('click', () => closeVmModal('vm-iso-modal'));
    $('#vm-iso-close').addEventListener('click', () => closeVmModal('vm-iso-modal'));
    $('#vm-iso-modal').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) closeVmModal('vm-iso-modal'); });
    $('#vm-delete-form').addEventListener('submit', onVmDeleteSubmit);
    $('#vm-delete-cancel').addEventListener('click', () => closeVmModal('vm-delete-modal'));
    $('#vm-delete-close').addEventListener('click', () => closeVmModal('vm-delete-modal'));
    $('#vm-delete-modal').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) closeVmModal('vm-delete-modal'); });
    $('#vm-storage-close').addEventListener('click', closeVmStorageModal);
    $('#vm-storage-modal').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) closeVmStorageModal(); });
    $('#vm-details-close').addEventListener('click', closeVmDetailsModal);
    $('#vm-details-close-btn').addEventListener('click', closeVmDetailsModal);
    $('#vm-details-modal').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) closeVmDetailsModal(); });
    $('#vm-details-modal').querySelectorAll('[data-vm-detail-tab]').forEach((btn) => {
      btn.addEventListener('click', () => { state.vmDetailsTab = btn.dataset.vmDetailTab; renderVmDetailsModal(); });
    });
    $('#vm-import-form').addEventListener('submit', onVmImportSubmit);
    $('#vm-import-cancel').addEventListener('click', () => closeVmModal('vm-import-modal'));
    $('#vm-import-close').addEventListener('click', () => closeVmModal('vm-import-modal'));
    $('#vm-import-modal').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) closeVmModal('vm-import-modal'); });
    $('#vm-import-source-type').addEventListener('change', () => {
      const t = $('#vm-import-source-type').value;
      $('#vm-import-source').placeholder = t === 'url' ? 'https://example.org/cloud-image.qcow2' : '/var/lib/bloodcp-vm/isos/cloud-image.qcow2';
    });
    $('#vm-hardware-form').addEventListener('submit', onVmHardwareSubmit);
    $('#vm-hardware-cancel').addEventListener('click', closeVmHardwareModal);
    $('#vm-hardware-close').addEventListener('click', closeVmHardwareModal);
    $('#vm-hardware-modal').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) closeVmHardwareModal(); });
    $('#vm-hw-add-nic').addEventListener('click', addVmHardwareNic);
    $('#vm-hw-nics').addEventListener('click', (e) => {
      const btn = e.target.closest('.vm-hw-nic-remove');
      if (!btn || btn.disabled) return;
      const row = btn.closest('.vm-hw-nic-row');
      if (row) {
        row.remove();
        const box = $('#vm-hw-nics');
        if (box && !box.querySelector('.vm-hw-nic-row')) box.innerHTML = '<div class="vm-hw-empty muted small">No network adapters. Add one to attach a libvirt network (NAT, routed, isolated or bridge).</div>';
      }
    });
    $('#vm-networks-close').addEventListener('click', closeVmNetworksModal);
    $('#vm-networks-modal').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) closeVmNetworksModal(); });
    $('#vm-usb-close').addEventListener('click', closeVmUsbModal);
    $('#vm-usb-done').addEventListener('click', closeVmUsbModal);
    $('#vm-usb-modal').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) closeVmUsbModal(); });
    $('#vm-usb-refresh').addEventListener('click', () => { if (state.vmUsbVm) loadVmUsb(state.vmUsbVm); });
    $('#vm-usb-body').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-usb-action]');
      if (!btn || btn.disabled || !state.vmUsbVm) return;
      doResourceAction('vm', `vm:${state.vmUsbVm}`, btn.dataset.usbAction, btn.dataset.usbLabel || 'USB device', {
        usb_vendor: btn.dataset.usbVendor || '', usb_product: btn.dataset.usbProduct || '',
      });
    });
    bindVmConsoleChrome();
    $('#sandbox-create-form').addEventListener('submit', onSandboxCreateSubmit);
    $('#sandbox-create-cancel').addEventListener('click', closeSandboxCreateModal);
    $('#sandbox-create-close').addEventListener('click', closeSandboxCreateModal);
    $('#sandbox-create-modal').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) closeSandboxCreateModal(); });
    $('#sandbox-create-template').addEventListener('change', () => syncSandboxCreateTemplateFields(true));
    $('#sandbox-templates-close').addEventListener('click', closeSandboxTemplatesModal);
    $('#sandbox-templates-done').addEventListener('click', closeSandboxTemplatesModal);
    $('#sandbox-templates-modal').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) closeSandboxTemplatesModal(); });
    $('#sandbox-resize-form').addEventListener('submit', onSandboxResizeSubmit);
    $('#sandbox-resize-disk-save').addEventListener('click', onSandboxDiskResizeClick);
    $('#sandbox-resize-cancel').addEventListener('click', closeSandboxResizeModal);
    $('#sandbox-resize-close').addEventListener('click', closeSandboxResizeModal);
    $('#sandbox-resize-modal').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) closeSandboxResizeModal(); });
    $('#sandbox-details-close').addEventListener('click', closeSandboxDetails);
    $('#sandbox-details-done').addEventListener('click', closeSandboxDetails);
    $('#sandbox-details-refresh').addEventListener('click', () => loadSandboxDetails(true));
    $('#sandbox-details-modal').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) closeSandboxDetails(); });
    $('#sandbox-details-tabs').querySelectorAll('[data-sandbox-detail-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        sandboxDetails.tab = btn.dataset.sandboxDetailTab || 'details';
        renderSandboxDetails();
      });
    });
    $('#sandbox-console-close').addEventListener('click', closeSandboxConsole);
    $('#sandbox-console-paste').addEventListener('click', pasteSandboxConsole);
    $('#sandbox-console-font-dec').addEventListener('click', () => setSandboxConsoleFontSize(state.sandboxFontSize - 1));
    $('#sandbox-console-font-inc').addEventListener('click', () => setSandboxConsoleFontSize(state.sandboxFontSize + 1));
    $('#confirm-ok').addEventListener('click', () => resolveConfirm(true));
    $('#confirm-cancel').addEventListener('click', () => resolveConfirm(false));
    $('#confirm-modal').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) resolveConfirm(false); });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (!$('#sandbox-console-modal').hidden) closeSandboxConsole();
      else if (!$('#confirm-modal').hidden) resolveConfirm(false);
      else if (!$('#sandbox-details-modal').hidden) closeSandboxDetails();
      else if (!$('#label-modal').hidden) closeLabelModal();
      else if (!$('#network-modal').hidden) closeNetworkModal();
      else if (!$('#add-network-modal').hidden) closeAddNetworkModal();
      else if (!$('#port-modal').hidden) closePortModal();
      else if (!$('#mount-modal').hidden) closeMountModal();
      else if (!$('#format-modal').hidden) closeFormatModal();
      else if (!$('#resize-modal').hidden) closeResizeModal();
      else if (!$('#lvm-resize-modal').hidden) closeLvmResizeModal();
      else if (!$('#lvm-create-modal').hidden) closeLvmCreateModal();
      else if (!$('#table-modal').hidden) closeTableModal();
      else if (!$('#partition-modal').hidden) closePartitionModal();
      else if (!$('#resize-partition-modal').hidden) closeResizePartitionModal();
      else if (!$('#fstab-modal').hidden) closeFstabModal();
      else if (!$('#lvm-vg-modal').hidden) closeLvmVgModal();
      else if (!$('#mdraid-create-modal').hidden) closeMdraidCreateModal();
      else if ($('#storage-create-menu') && !$('#storage-create-menu').hidden) closeStorageCreateMenu();
      else if (!$('#file-edit-modal').hidden) closeFileEditModal();
      else if (!$('#file-rename-modal').hidden) closeFileRenameModal();
      else if (!$('#file-mkdir-modal').hidden) closeFileMkdirModal();
      else if (!$('#user-create-modal').hidden) closeUserModals();
      else if (!$('#user-password-modal').hidden) closeUserModals();
      else if (!$('#user-groups-modal').hidden) closeUserModals();
      else if (!$('#group-create-modal').hidden) closeUserModals();
      else if (!$('#smb-share-modal').hidden) closeSmbShareModal();
      else if (!$('#smb-user-modal').hidden) closeSmbUserModal();
      else if (!$('#nfs-share-modal').hidden) closeNfsShareModal();
      else if (!$('#iscsi-target-modal').hidden) closeIscsiTargetModal();
      else if (!$('#backup-add-repo-modal').hidden) closeBackupAddModal();
      else if (!$('#backup-run-modal').hidden) closeBackupRunModal();
      else if (!$('#backup-rule-modal').hidden) closeBackupRuleModal();
      else if (!$('#backup-restore-modal').hidden) closeBackupRestoreModal();
      else if (!$('#container-run-modal').hidden) closeContainerRunModal();
      else if (!$('#pod-create-modal').hidden) closePodCreateModal();
      else if (!$('#container-logs-modal').hidden) closeContainerLogsModal();
      else if (!$('#image-pull-modal').hidden) closeImagePullModal();
      else if (!$('#selinux-restorecon-modal').hidden) closeSelinuxRestoreconModal();
      else if (!$('#firewall-rule-modal').hidden) closeFirewallRuleModal();
      else if (!$('#sandbox-templates-modal').hidden) closeSandboxTemplatesModal();
      else if (!$('#sandbox-resize-modal').hidden) closeSandboxResizeModal();
      else if (!$('#sandbox-create-modal').hidden) closeSandboxCreateModal();
      else if (!$('#vm-create-modal').hidden) closeVmModal('vm-create-modal');
      else if (!$('#vm-clone-modal').hidden) closeVmModal('vm-clone-modal');
      else if (!$('#vm-iso-modal').hidden) closeVmModal('vm-iso-modal');
      else if (!$('#vm-delete-modal').hidden) closeVmModal('vm-delete-modal');
      else if (!$('#vm-storage-modal').hidden) closeVmStorageModal();
      else if (!$('#vm-hardware-modal').hidden) closeVmHardwareModal();
      else if (!$('#vm-networks-modal').hidden) closeVmNetworksModal();
      else if (!$('#vm-usb-modal').hidden) closeVmUsbModal();
      else if (!$('#vm-import-modal').hidden) closeVmModal('vm-import-modal');
      else if (!$('#vm-details-modal').hidden) closeVmDetailsModal();
      else if (!$('#info-popover').hidden) closeInfo();
      else if (!$('#auth-modal').hidden) closeAuthModal();
    });
  }

  function chromeUser() {
    const chip = $('#account-chip');
    if (chip) {
      if (!state.authenticated) {
        chip.innerHTML = '';
        chip.removeAttribute('data-tooltip');
        chip.classList.remove('elevated');
        return;
      }
      const text = `${state.user} · ${state.admin ? 'admin' : 'standard'}${state.elevated ? ' · elevated' : ''}`;
      const tooltip = `Signed in as ${text}`;
      chip.innerHTML = icon('user');
      chip.dataset.tooltip = tooltip;
      chip.setAttribute('aria-label', tooltip);
      chip.classList.toggle('elevated', !!state.elevated);
    }
  }

  function chromeSync() {
    const o = state.overview;
    if (!o) return;
    $('#brand-host').textContent = o.hostname || 'local node';
    $('#updated').textContent = `Updated ${o.updated || '--:--:--'}`;
    if (state.page === 'services') $('#page-sub').textContent = `systemd units on ${o.hostname || 'this node'}`;
  }

  function updateChrome() {
    const meta = PAGES[state.page];
    $('#page-title').textContent = meta.title;
    $('#page-sub').textContent = meta.sub;
    document.title = `${meta.title} · BloodCP`;
    const view = $('#view');
    if (view) view.classList.toggle('page-fixed', ['services', 'logs', 'audit', 'files', 'terminal'].includes(state.page));
    $('#nav').querySelectorAll('[data-page]').forEach((b) => {
      const active = b.dataset.page === state.page;
      b.classList.toggle('active', active);
      if (active) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    applySidebarState();
    chromeUser();
    chromeSync();
    renderPageInfo();
    if (state.page === 'services' && state.overview) {
      $('#page-sub').textContent = `systemd units on ${state.overview.hostname || 'this node'}`;
    }
    if (state.page === 'logs') {
      const n = (state.settings && state.settings.log_lines) || 80;
      $('#page-sub').textContent = `journald · last ${n} lines`;
    }
    if (state.page === 'audit') {
      const n = (state.settings && state.settings.audit_events) || 100;
      $('#page-sub').textContent = `Security and action trail · last ${n} events`;
    }
    updateBackTop();
  }

  function showBannerError(message) {
    if (!state.authenticated) return;
    const view = $('#view');
    const el = document.createElement('div');
    el.className = 'alert danger';
    el.innerHTML = `${icon('alert')}<div><div class="alert-title">Could not reach the BloodCP backend</div><div class="alert-desc">${esc(message)}</div></div>`;
    view.prepend(el);
  }

  /* ------------------------------------------------------------------- auth */
  function applyAuth(data) {
    state.authenticated = true;
    state.user = data.user || '';
    state.admin = !!data.admin;
    state.csrf = data.csrf || '';
    state.elevated = !!data.elevated;
    state.elevatedBy = data.elevated_by || '';
  }

  function closeAuthModal() {
    const modal = $('#auth-modal');
    if (modal) modal.hidden = true;
    const pass = $('#elev-pass');
    if (pass) pass.value = '';
    const err = $('#elev-error');
    if (err) err.textContent = '';
    state.pendingAction = null;
  }

  function openAuthModal(pending, message) {
    state.pendingAction = pending;
    state.elevated = false;
    chromeUser();
    const modal = $('#auth-modal');
    const sub = $('#auth-sub');
    if (sub) sub.textContent = message || 'Administrator authentication is required.';
    const user = $('#elev-user');
    const pass = $('#elev-pass');
    const err = $('#elev-error');
    const totpField = $('#elev-totp-field');
    const totpInput = $('#elev-totp');
    if (user) user.value = state.admin && state.user ? state.user : (state.elevatedBy || '');
    if (pass) pass.value = '';
    if (totpField) totpField.hidden = true;
    if (totpInput) totpInput.value = '';
    if (err) err.textContent = '';
    if (modal) modal.hidden = false;
    if (pass && user && user.value) pass.focus(); else if (user) user.focus();
  }

  function setElevBusy(busy) {
    const btn = $('#elev-submit');
    if (!btn) return;
    btn.disabled = busy;
    btn.textContent = busy ? 'Authenticating…' : 'Authenticate';
  }

  async function onElevateSubmit(e) {
    e.preventDefault();
    if (state.elevating) return;
    const userInput = $('#elev-user');
    const passInput = $('#elev-pass');
    const totpField = $('#elev-totp-field');
    const totpInput = $('#elev-totp');
    const errEl = $('#elev-error');
    const username = userInput.value.trim();
    const password = passInput.value;
    const totpNeeded = totpField && !totpField.hidden;
    const totpCode = totpNeeded && totpInput ? totpInput.value.trim() : '';
    if (errEl) errEl.textContent = '';
    if (!username || !password) {
      if (errEl) errEl.textContent = 'Enter an administrator user name and password.';
      return;
    }
    if (totpNeeded && !/^[0-9]{6}$/.test(totpCode)) {
      if (errEl) errEl.textContent = 'Enter the 6-digit authenticator code.';
      if (totpInput) totpInput.focus();
      return;
    }
    state.elevating = true;
    setElevBusy(true);
    try {
      const data = await requestJson('/api/elevate', { method: 'POST', body: JSON.stringify({ username, password, totp_code: totpCode }) });
      applyAuth(data);
      if (!state.user) state.user = username;
      chromeUser();
      const pending = state.pendingAction;
      closeAuthModal();
      if (pending) await runPendingAction(pending);
    } catch (err) {
      if (err.code === 'totp_required' || err.code === 'invalid_totp') {
        if (totpField) totpField.hidden = false;
        if (totpInput) { totpInput.value = ''; totpInput.focus(); }
        if (errEl) errEl.textContent = err.message || 'Enter the authenticator code.';
        return;
      }
      if (err.code !== 'unauthenticated' && errEl) errEl.textContent = err.message || 'Authentication failed.';
      if (passInput) { passInput.value = ''; passInput.focus(); }
    } finally {
      state.elevating = false;
      setElevBusy(false);
    }
  }

  function resetData() {
    state.overview = null;
    state.services = null;
    state.network = null;
    state.vms = null;
    state.vmsError = '';
    state.vmsQuery = '';
    state.vmsFilter = 'all';
    state.vmsSelected = '';
    state.vmsTab = 'summary';
    state.vmStats = {};
    state.vmDetailsOpen = false;
    state.vmDetailsTab = 'summary';
    state.vmDetailsVm = '';
    state.vmHardwareOpen = false;
    state.vmNetworksOpen = false;
    stopVmPolling();
    closeSandboxConsole();
    closeSandboxDetails();
    closeSandboxCreateModal();
    closeSandboxTemplatesModal();
    closeSandboxResizeModal();
    state.sandboxes = null;
    state.sandboxQuery = '';
    state.sandboxTemplateBusy = '';
    state.storage = null;
    state.files = null;
    state.filesPath = '';
    state.filesQuery = '';
    state.filesTab = 'files';
    state.shares = null;
    state.shareProto = 'smb';
    state.shareSummary = null;
    state.backup = null;
    state.backupSelected = '';
    state.backupSnapshots = null;
    state.backupSnapshotsRepo = '';
    state.backupSnapshotsLoading = false;
    state.backupSnapshotsError = '';
    state.backupLogs = null;
    state.backupLogsError = '';
    state.pam = null;
    state.report = null;
    state.operationsUpdates = null;
    state.totpSetup = null;
    state.users = null;
    state.logLines = [];
    state.auditLines = null;
    state.auditFollow = true;
    state.auditError = '';
    state.cpuHistory = [];
    state.memHistory = [];
    state.serviceStateFilter = 'all';
    state.serviceStartupFilter = 'all';
    state.serviceSort = 'name';
    state.networkQuery = '';
    state.networkStateFilter = 'connected';
    state.storageQuery = '';
    state.storageFilter = 'mounted';
    state.storageSort = 'name';
    state.pendingVgName = '';
    state.selected = '';
    state.query = '';
    state.logFilter = '';
    state.busyAction = false;
    state.loading = false;
    state.elevated = false;
    state.elevatedBy = '';
    closeAuthModal();
    closeStorageModals();
    closeStorageCreateMenu();
    closeShareModals();
    closeBackupAddModal();
    closeBackupRunModal();
    closeBackupRuleModal();
    closeBackupRestoreModal();
    closeUserModals();
    closeVmModals();
    closeNetworkModal();
    closeLabelModal();
    closeAddNetworkModal();
    closeMountModal();
    closeFormatModal();
    closeResizeModal();
    resolveConfirm(false);
    closeInfo();
    hideTooltip();
  }

  function showLogin(message = '') {
    if (EMBED) {
      if (window.parent !== window) {
        try { window.parent.postMessage({ type: 'bloodcp:unauthorized' }, location.origin); } catch (_) {}
      }
      return;
    }
    if (window.BloodCPDesktop) window.BloodCPDesktop.leave();
    const desk = document.getElementById('desktop');
    if (desk) desk.hidden = true;
    state.authenticated = false;
    state.csrf = '';
    state.user = '';
    state.admin = false;
    teardownTerminal(false);
    resetData();
    if (pollTimer) { clearInterval(pollTimer); pollTimer = 0; }
    $('#app').hidden = true;
    $('#login').hidden = false;
    $('#view').innerHTML = '';
    $('#toasts').innerHTML = '';
    closeInfo();
    hideTooltip();
    $('#login-error').textContent = message;
    const pass = $('#login-pass');
    if (pass) pass.value = '';
    const loginTotpField = $('#login-totp-field');
    if (loginTotpField) loginTotpField.hidden = true;
    const loginTotp = $('#login-totp');
    if (loginTotp) loginTotp.value = '';
    const user = $('#login-user');
    const pass2 = $('#login-pass');
    if (user && pass2) { if (user.value.trim()) pass2.focus(); else user.focus(); }
  }

  function handleUnauthorized() {
    if (!$('#login').hidden && !state.authenticated) return;
    showLogin('Your session has expired. Sign in again.');
  }

  function setLoginBusy(busy) {
    const btn = $('#login-btn');
    if (!btn) return;
    btn.disabled = busy;
    btn.textContent = busy ? 'Signing in…' : 'Sign in';
  }

  async function onLoginSubmit(e) {
    e.preventDefault();
    if (state.loggingIn) return;
    const userInput = $('#login-user');
    const passInput = $('#login-pass');
    const totpField = $('#login-totp-field');
    const totpInput = $('#login-totp');
    const username = userInput.value.trim();
    const password = passInput.value;
    const totpNeeded = totpField && !totpField.hidden;
    const totpCode = totpNeeded && totpInput ? totpInput.value.trim() : '';
    const loginError = $('#login-error');
    loginError.textContent = '';
    if (!username || !password) {
      loginError.textContent = 'Enter your user name and password.';
      return;
    }
    if (totpNeeded && !/^[0-9]{6}$/.test(totpCode)) {
      loginError.textContent = 'Enter the 6-digit authenticator code.';
      if (totpInput) totpInput.focus();
      return;
    }
    state.loggingIn = true;
    setLoginBusy(true);
    try {
      const data = await requestJson('/api/login', {
        method: 'POST',
        body: JSON.stringify({ username, password, totp_code: totpCode }),
      });
      passInput.value = '';
      if (totpField) totpField.hidden = true;
      if (totpInput) totpInput.value = '';
      applyAuth(data);
      if (!state.user) state.user = username;
      await routeAfterLogin();
    } catch (err) {
      loginError.textContent = err.message || 'Sign in failed.';
      if (err.code === 'totp_required' || err.code === 'invalid_totp') {
        if (totpField) totpField.hidden = false;
        if (totpInput) { totpInput.value = ''; totpInput.focus(); }
        return;
      }
      if (totpField) totpField.hidden = true;
      if (totpInput) totpInput.value = '';
      passInput.value = '';
      passInput.focus();
    } finally {
      state.loggingIn = false;
      setLoginBusy(false);
    }
  }

  async function logoutNow(message = '') {
    try {
      if (state.authenticated) await requestJson('/api/logout', { method: 'POST', body: '{}' });
    } catch (err) {
      if (err.status !== 401) toast('error', 'Sign out request failed', err.message || '');
    }
    showLogin(typeof message === 'string' ? message : '');
  }

  /* --------------------------------------------------------------- overview */
  function sparkline(values, label, cls = '') {
    let vals = Array.isArray(values) ? values.slice(-30).map((v) => Number(v) || 0) : [];
    if (!vals.length) vals = [0, 0];
    if (vals.length === 1) vals = [vals[0], vals[0]];
    const W = 120, H = 32, pad = 3;
    const pts = vals.map((v, i) => {
      const x = (i / (vals.length - 1)) * W;
      const y = H - pad - (Math.max(0, Math.min(100, v)) / 100) * (H - pad * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });
    const line = pts.join(' ');
    const area = `0,${H} ${line} ${W},${H}`;
    return `<svg class="spark ${cls}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${esc(label)}"><polygon class="spark-area" points="${area}"/><polyline class="spark-line" points="${line}"/></svg>`;
  }

  function renderOverview() {
    const o = state.overview;
    const view = $('#view');
    if (!o) { view.innerHTML = loadingHtml('Loading node health…'); return; }
    const root = (o.mounts || []).find((m) => m.target === '/') || (o.mounts || [])[0];
    const failedNames = Array.isArray(o.failed_unit_names) ? o.failed_unit_names : [];
    const alerts = [];
    if (o.failed_units > 0) {
      const list = failedNames.length
        ? `<div class="chip-row" style="margin-top:7px">${failedNames.slice(0, 6).map((u) => `<span class="failed-unit">${esc(u)}</span>`).join('')}${failedNames.length > 6 ? `<span class="muted small">+${failedNames.length - 6} more</span>` : ''}</div>`
        : '';
      alerts.push(`<div class="alert danger">${icon('alert')}<div><div class="alert-title">${esc(o.failed_units)} systemd ${o.failed_units === 1 ? 'service' : 'services'} failed</div><div class="alert-desc">Review the failed units and restart or inspect their logs. <button class="text-link" type="button" data-view-failed>View failed services</button></div>${list}</div></div>`);
    }
    const mounts = (o.mounts || []).map((m) => {
      const ratio = m.size ? m.used / m.size : 0;
      return `<div class="mount">
        <div class="mount-top"><span class="mount-path">${esc(m.target)}</span><span class="mount-pct">${esc(m.pct)}%</span></div>
        ${meter(ratio * 100, tone(m.pct))}
        <div class="mount-note">${gibFromBytes(m.used)} / ${gibFromBytes(m.size)} GB used · ${esc(m.pct)}%</div>
      </div>`;
    }).join('');

    const swapTotal = Number(o.swap_total_kb) || 0;
    const swapUsed = Number(o.swap_used_kb) || 0;
    const swapNote = swapTotal > 0
      ? ` · swap ${gibFromKb(swapUsed)} / ${gibFromKb(swapTotal)} GB`
      : ' · no swap configured';

    let networkHtml = '';
    const net = state.network;
    if (net && net.error) {
      networkHtml = `<div class="mount-note">NetworkManager unavailable: ${esc(net.error)}</div>`;
    } else if (net) {
      const n = flattenNetwork(net);
      const devices = n.devices.filter((d) => d.name !== 'lo');
      const rows = devices.map((d) => {
        const addrs = d.ip4.addrs.concat(d.ip6.addrs);
        const toneCls = d.state === 100 ? 'ok' : (d.state >= 40 && d.state < 100 ? 'warn' : (d.state === 120 ? 'danger' : ''));
        return `<div class="overview-network-line">
          <span><b>${esc(d.name)}</b> <span class="muted small">${esc(d.typeLabel)}</span> <span class="badge ${toneCls}"><span class="dot"></span>${esc(d.stateLabel)}</span></span>
          <span class="addr-list">${addrs.length ? addrs.map((a) => `<span>${esc(a)}</span>`).join('') : '<span class="muted">—</span>'}</span>
        </div>`;
      }).join('');
      networkHtml = `
        <div class="kv"><span class="k">Primary</span><span class="v">${esc(n.primaryType === '802-3-ethernet' ? 'Ethernet' : n.primaryType === '802-11-wireless' ? 'Wi-Fi' : (n.primaryType || '—'))}</span></div>
        <div class="kv"><span class="k">Connectivity</span><span class="v">${esc(NM_CONNECTIVITY[n.connectivity] || 'Unknown')}</span></div>
        ${rows || '<div class="mount-note">No non-loopback devices reported.</div>'}`;
    } else {
      networkHtml = `<div class="mount-note">Loading network summary…</div>`;
    }

    let firewallHtml = '';
    const fw = state.firewall;
    if (fw && fw.error) {
      firewallHtml = `<div class="mount-note">firewalld unavailable: ${esc(fw.error)}</div>`;
    } else if (!fw) {
      firewallHtml = `<div class="mount-note">Loading firewall status…</div>`;
    } else {
      const fwZones = Array.isArray(fw.zones) ? fw.zones : [];
      const fwActive = fwZones.filter((z) => z.active).length;
      firewallHtml = `
        <div class="overview-status-row">
          <span class="badge ${fw.running ? 'ok' : 'danger'}"><span class="dot"></span>${fw.running ? 'Running' : 'Stopped'}</span>
          <span class="muted small">${esc(fwZones.length)} zones · ${esc(fwActive)} active</span>
        </div>
        <div class="kv"><span class="k">Default zone</span><span class="v">${esc(fw.default_zone || '—')}</span></div>`;
    }

    let selinuxHtml = '';
    const se = state.selinux;
    if (se && se.error) {
      selinuxHtml = `<div class="mount-note">SELinux information unavailable: ${esc(se.error)}</div>`;
    } else if (!se) {
      selinuxHtml = `<div class="mount-note">Loading SELinux status…</div>`;
    } else {
      const st = se.status || {};
      const mode = String(st.mode || 'Unknown');
      const modeTone = st.enforcing ? 'ok' : (mode === 'Permissive' ? 'warn' : 'danger');
      const bools = Array.isArray(se.booleans) ? se.booleans : [];
      const boolOn = bools.filter((b) => b.value).length;
      const avcs = Array.isArray(se.avcs) ? se.avcs : [];
      selinuxHtml = `
        <div class="overview-status-row">
          <span class="badge ${modeTone}"><span class="dot"></span>${esc(mode)}</span>
          <span class="muted small">policy ${esc(st.policy_version || '—')} · ${esc(st.policy_type || 'targeted')}</span>
        </div>
        <div class="kv"><span class="k">Booleans on</span><span class="v">${esc(boolOn)} / ${esc(bools.length)}</span></div>
        <div class="kv"><span class="k">Recent AVCs</span><span class="v">${esc(avcs.length)}</span></div>`;
    }

    const summary = state.shareSummary;
    const summaryServices = (summary && summary.services) || {};
    const summaryCounts = (summary && summary.counts) || {};
    const shareWidgets = [
      { id: 'smb', label: 'SMB / CIFS', unit: 'smb.service' },
      { id: 'nfs', label: 'NFS', unit: 'nfs-server.service' },
      { id: 'iscsi', label: 'iSCSI', unit: 'target.service' },
    ].map((proto) => {
      const info = summaryServices[proto.id];
      let status = 'Unavailable';
      let tone = '';
      if (summary && summary.error) {
        status = 'Unavailable'; tone = 'warn';
      } else if (!info) {
        status = 'Loading'; tone = '';
      } else if (!info.installed) {
        status = 'Not installed'; tone = 'danger';
      } else if (!info.active) {
        status = 'Not running'; tone = 'warn';
      } else {
        status = 'Running'; tone = 'ok';
      }
      const count = Number(summaryCounts[proto.id] || 0);
      return `<button class="card share-widget" type="button" data-open-share="${proto.id}" title="${esc(info && info.reason ? info.reason : `${proto.label} shares`)}">
        <span class="share-widget-head"><span class="share-widget-label">${esc(proto.label)}</span><span class="badge ${tone}"><span class="dot"></span>${esc(status)}</span></span>
        <span class="share-widget-count">${esc(count)} <span>${count === 1 ? 'share' : 'shares'}</span></span>
        <span class="share-widget-sub">${esc(proto.unit)}</span>
      </button>`;
    }).join('');

    const failedServiceNames = failedNames.length ? failedNames : [];
    const serviceList = failedServiceNames.length
      ? `<div class="mini-list" style="margin-top:8px">${failedServiceNames.slice(0, 4).map((u) => `<span class="failed-unit">${esc(u)}</span>`).join('')}${failedServiceNames.length > 4 ? `<span class="muted small">+${failedServiceNames.length - 4} more</span>` : ''}</div>`
      : '';

    view.innerHTML = `
      <div class="overview-page">
      ${alerts.join('')}
      <div class="stat-grid overview-stats">
        <div class="card stat">
          <div class="stat-label">CPU usage</div>
          <div class="stat-value">${esc(o.cpu_pct)}%</div>
          ${meter(o.cpu_pct, tone(o.cpu_pct))}
          ${sparkline(state.cpuHistory, 'CPU usage trend', 'cpu')}
          <div class="stat-note">${esc(o.cores)} logical cores · load ${esc(o.load_label)}</div>
        </div>
        <div class="card stat">
          <div class="stat-label">Memory</div>
          <div class="stat-value">${gibFromKb(o.mem_used_kb)} / ${gibFromKb(o.mem_total_kb)} GB</div>
          ${meter(o.mem_pct, tone(o.mem_pct))}
          ${sparkline(state.memHistory, 'Memory usage trend', 'mem')}
          <div class="stat-note">${esc(o.mem_pct)}% of ${gibFromKb(o.mem_total_kb)} GiB RAM${esc(swapNote)}</div>
        </div>
        <div class="card stat">
          <div class="stat-label">Root filesystem</div>
          <div class="stat-value">${root ? esc(root.pct) + '%' : '—'}</div>
          ${root ? meter(root.pct, tone(root.pct)) : meter(0)}
          <div class="stat-note">${root ? `${gibFromBytes(root.used)} / ${gibFromBytes(root.size)} GB used` : 'No root mount reported'}</div>
        </div>
        <div class="card stat">
          <div class="stat-label">Uptime</div>
          <div class="stat-value">${esc(formatUptime(o.uptime_s))}</div>
          <div class="chip-row">
            <span class="badge ok"><span class="dot"></span>${esc(o.active_units)} active</span>
            ${o.failed_units > 0 ? `<span class="badge danger"><span class="dot"></span>${esc(o.failed_units)} failed</span>` : ''}
          </div>
          <div class="stat-note">${esc(o.total_units)} loaded service units</div>
        </div>
      </div>
      <div class="detail-grid overview-grid">
        <div class="stack">
          <div class="card">
            <div class="card-head">
              <div class="card-title">Filesystems</div>
              <div class="card-sub">Local mounts reported by df -B1</div>
            </div>
            ${mounts ? `<div class="overview-mounts">${mounts}</div>` : '<div class="mount-note">No mounts were reported.</div>'}
          </div>
          <div class="card">
            <div class="card-head compact-head">
              <div>
                <div class="card-title">Firewall</div>
                <div class="card-sub">firewalld zones and default policy</div>
              </div>
              <button class="btn outline compact" type="button" data-go-page="firewall">${icon('firewall')}<span>Firewall</span></button>
            </div>
            ${firewallHtml}
          </div>
          <div class="card">
            <div class="card-head compact-head">
              <div>
                <div class="card-title">SELinux</div>
                <div class="card-sub">enforcement mode, policy and recent AVCs</div>
              </div>
              <button class="btn outline compact" type="button" data-go-page="selinux">${icon('selinux')}<span>SELinux</span></button>
            </div>
            ${selinuxHtml}
          </div>
          <div class="overview-share-widgets">${shareWidgets}</div>
        </div>
        <div class="stack">
          <div class="card">
            <div class="card-head">
              <div class="card-title">System information</div>
              <div class="card-sub">Kernel, hardware and load</div>
            </div>
            <div class="kv"><span class="k">Hostname</span><span class="v">${esc(o.hostname)}</span></div>
            <div class="kv"><span class="k">Operating system</span><span class="v">${esc(o.os)}</span></div>
            <div class="kv"><span class="k">Kernel</span><span class="v">${esc(o.kernel)}</span></div>
            <div class="kv"><span class="k">Architecture</span><span class="v">${esc(o.arch || '—')}</span></div>
            <div class="kv"><span class="k">Processor</span><span class="v">${esc(o.cpu_model || '—')}${o.cores ? ` · ${esc(o.cores)} cores` : ''}</span></div>
            <div class="kv"><span class="k">Load average</span><span class="v">${esc(o.load_label)}</span></div>
            <div class="kv"><span class="k">Swap</span><span class="v">${swapTotal > 0 ? `${gibFromKb(swapUsed)} / ${gibFromKb(swapTotal)} GB used` : 'Not configured'}</span></div>
          </div>
          <div class="card">
            <div class="card-head">
              <div class="card-title">Services</div>
              <div class="card-sub">systemd service units</div>
            </div>
            <div class="chip-row">
              <span class="badge ok"><span class="dot"></span>${esc(o.active_units)} active</span>
              <span class="badge"><span class="dot"></span>${esc(o.total_units)} loaded</span>
              ${o.failed_units > 0 ? `<span class="badge danger"><span class="dot"></span>${esc(o.failed_units)} failed</span>` : '<span class="badge"><span class="dot"></span>0 failed</span>'}
            </div>
            ${serviceList}
            <div style="margin-top:8px"><button class="btn outline compact" type="button" data-go-page="services">Open Services</button></div>
          </div>
          <div class="card">
            <div class="card-head">
              <div class="card-title">Network</div>
              <div class="card-sub">NetworkManager over D-Bus</div>
            </div>
            ${networkHtml}
            <div style="margin-top:8px"><button class="btn outline compact" type="button" data-go-page="network">Manage network</button></div>
          </div>
        </div>
      </div>
      </div>`;
    const failedBtn = view.querySelector('[data-view-failed]');
    if (failedBtn) failedBtn.addEventListener('click', () => { state.serviceStateFilter = 'failed'; state.serviceStartupFilter = 'all'; state.query = ''; go('services'); });
    view.querySelectorAll('[data-go-page]').forEach((btn) => btn.addEventListener('click', () => go(btn.dataset.goPage)));
    view.querySelectorAll('[data-open-share]').forEach((btn) => btn.addEventListener('click', () => {
      state.filesTab = 'shares';
      state.shareProto = btn.dataset.openShare || 'smb';
      go('files');
    }));
  }

  /* --------------------------------------------------------------- services */
  function filteredUnits() {
    const units = (state.services && state.services.units) || [];
    const q = state.query.trim().toLowerCase();
    const sf = state.serviceStateFilter;
    const ef = state.serviceStartupFilter;
    let rows = units.filter((u) => {
      if (q && !(String(u.unit || '').toLowerCase().includes(q) || String(u.desc || '').toLowerCase().includes(q))) return false;
      if (sf !== 'all' && String(u.active || '') !== sf) return false;
      const en = String(u.enablement || 'unknown');
      if (ef !== 'all') {
        if (ef === 'other') {
          if (['enabled', 'disabled', 'static', 'masked'].includes(en)) return false;
        } else if (en !== ef) return false;
      }
      return true;
    });
    const stateRank = (u) => {
      if (u.active === 'failed') return 0;
      if (u.active === 'active') return 1;
      if (['activating', 'reloading', 'deactivating'].includes(u.active)) return 2;
      if (u.active === 'inactive') return 3;
      return 4;
    };
    rows = rows.slice();
    if (state.serviceSort === 'name-desc') rows.sort((a, b) => String(b.unit).localeCompare(String(a.unit)));
    else if (state.serviceSort === 'state') rows.sort((a, b) => stateRank(a) - stateRank(b) || String(a.unit).localeCompare(String(b.unit)));
    else rows.sort((a, b) => String(a.unit).localeCompare(String(b.unit)));
    return rows;
  }

  function enablementBadge(value) {
    const v = String(value || 'unknown');
    if (!v || v === 'unknown') return '<span class="muted">—</span>';
    const cls = ['enabled', 'disabled', 'static', 'masked', 'generated'].includes(v) ? v : '';
    return `<span class="badge enable-badge ${cls}"><span class="dot"></span>${esc(v)}</span>`;
  }

  function syncServiceControls() {
    const q = $('#svc-search');
    if (q) q.value = state.query;
    const sf = $('#svc-state-filter');
    if (sf) sf.value = state.serviceStateFilter;
    const ef = $('#svc-startup-filter');
    if (ef) ef.value = state.serviceStartupFilter;
    const so = $('#svc-sort');
    if (so) so.value = state.serviceSort;
  }

  function mountServices() {
    $('#view').innerHTML = `
      <div class="services-page">
        <div class="toolbar svc-toolbar">
          <div class="filters-row">
            <label class="search">${icon('search')}<input id="svc-search" type="search" autocomplete="off" spellcheck="false" placeholder="Filter services" aria-label="Filter services"></label>
            <label class="filter-group"><span class="filter-label">State</span>
              <select id="svc-state-filter" class="select" aria-label="Filter by state">
                <option value="all">All states</option>
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
                <option value="failed">Failed</option>
                <option value="activating">Activating</option>
                <option value="reloading">Reloading</option>
                <option value="deactivating">Deactivating</option>
              </select>
            </label>
            <label class="filter-group"><span class="filter-label">Startup</span>
              <select id="svc-startup-filter" class="select" aria-label="Filter by startup enablement">
                <option value="all">All startup</option>
                <option value="enabled">Enabled</option>
                <option value="disabled">Disabled</option>
                <option value="static">Static</option>
                <option value="masked">Masked</option>
                <option value="other">Other</option>
              </select>
            </label>
            <label class="filter-group"><span class="filter-label">Sort</span>
              <select id="svc-sort" class="select" aria-label="Sort services">
                <option value="name">Name A–Z</option>
                <option value="name-desc">Name Z–A</option>
                <option value="state">State</option>
              </select>
            </label>
          </div>
          <div class="btn-row">
            <button class="btn outline compact" type="button" data-svc-action="start">${icon('play')}<span>Start</span></button>
            <button class="btn outline compact" type="button" data-svc-action="stop">${icon('stop')}<span>Stop</span></button>
            <button class="btn outline compact" type="button" data-svc-action="restart">${icon('restart')}<span>Restart</span></button>
            <button class="btn outline compact" type="button" data-svc-action="enable">${icon('check')}<span>Enable</span></button>
            <button class="btn outline compact" type="button" data-svc-action="disable">${icon('x')}<span>Disable</span></button>
          </div>
        </div>
        <div class="svc-meta">
          <span class="muted small" id="svc-counts"></span>
          <span class="sel-chip" id="svc-sel"></span>
        </div>
        <div class="card table-card services-card">
          <div class="svc-table-wrap">
            <table class="svc-table">
              <thead><tr><th class="col-name">Service</th><th class="col-desc">Description</th><th class="col-enable">Startup</th><th class="col-state">State</th></tr></thead>
              <tbody id="svc-body"></tbody>
            </table>
          </div>
        </div>
      </div>`;
    syncServiceControls();
    $('#svc-search').addEventListener('input', (e) => {
      state.query = e.target.value;
      fillServicesTable();
    });
    $('#svc-state-filter').addEventListener('change', (e) => {
      state.serviceStateFilter = e.target.value;
      fillServicesTable();
    });
    $('#svc-startup-filter').addEventListener('change', (e) => {
      state.serviceStartupFilter = e.target.value;
      fillServicesTable();
    });
    $('#svc-sort').addEventListener('change', (e) => {
      state.serviceSort = e.target.value;
      fillServicesTable();
    });
    $('#view').querySelectorAll('[data-svc-action]').forEach((btn) => {
      btn.addEventListener('click', () => doAction(btn.dataset.svcAction));
    });
    fillServicesTable();
  }

  function setActionButtons() {
    const view = $('#view');
    if (!view || state.page !== 'services') return;
    const units = (state.services && state.services.units) || [];
    const selUnit = state.selected ? units.find((u) => u.unit === state.selected) : null;
    const en = selUnit ? String(selUnit.enablement || '') : '';
    view.querySelectorAll('[data-svc-action]').forEach((btn) => {
      const action = btn.dataset.svcAction;
      let disabled = !state.selected || state.busyAction;
      if (!disabled && action === 'enable' && en === 'enabled') disabled = true;
      if (!disabled && action === 'disable' && en !== 'enabled') disabled = true;
      btn.disabled = disabled;
      if (action === 'enable') btn.title = en === 'enabled' ? 'Service is already enabled' : 'Enable at boot';
      if (action === 'disable') btn.title = en !== 'enabled' ? 'Service is not enabled' : 'Disable at boot';
    });
  }

  function fillServicesTable() {
    if (state.page !== 'services') return;
    const body = $('#svc-body');
    const counts = $('#svc-counts');
    const sel = $('#svc-sel');
    if (!body || !counts || !sel) return;
    const data = state.services;
    if (!data) {
      body.innerHTML = `<tr><td colspan="4" class="svc-empty">Loading services…</td></tr>`;
      counts.textContent = '';
      sel.textContent = '';
      setActionButtons();
      return;
    }
    if (state.selected) {
      const exists = (data.units || []).some((u) => u.unit === state.selected);
      if (!exists) state.selected = '';
    }
    const rows = filteredUnits();
    const filtered = state.query.trim() || state.serviceStateFilter !== 'all' || state.serviceStartupFilter !== 'all';
    counts.textContent = `${data.total} total · ${data.active} active · ${data.failed} failed` +
      (filtered ? ` · showing ${rows.length}` : '');
    sel.textContent = state.selected ? `Selected: ${state.selected}` : '';
    if (!rows.length) {
      body.innerHTML = `<tr><td colspan="4" class="svc-empty">No services match the current filters. <button class="text-link" type="button" data-svc-reset>Reset filters</button></td></tr>`;
      const rb = body.querySelector('[data-svc-reset]');
      if (rb) rb.addEventListener('click', () => {
        state.query = ''; state.serviceStateFilter = 'all'; state.serviceStartupFilter = 'all';
        syncServiceControls(); fillServicesTable();
      });
    } else {
      body.innerHTML = rows.map((u) => {
        const cls = svcClass(u.active);
        const selected = u.unit === state.selected;
        return `<tr data-unit="${esc(u.unit)}" class="${selected ? 'selected' : ''}" tabindex="0" aria-selected="${selected}">
          <td class="svc-name">${esc(u.unit)}</td>
          <td class="svc-desc col-desc">${esc(u.desc)}</td>
          <td class="col-enable">${enablementBadge(u.enablement)}</td>
          <td class="col-state"><span class="badge ${cls}"><span class="dot"></span>${esc(u.active)} (${esc(u.sub)})</span></td>
        </tr>`;
      }).join('');
    }
    setActionButtons();
  }

  function bindServiceTable() {
    const view = $('#view');
    view.addEventListener('click', (e) => {
      if (state.page !== 'services' || !state.authenticated) return;
      const row = e.target.closest('#svc-body tr[data-unit]');
      if (!row) return;
      state.selected = row.dataset.unit;
      fillServicesTable();
    });
    view.addEventListener('keydown', (e) => {
      if (state.page !== 'services' || !state.authenticated) return;
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const row = e.target.closest('#svc-body tr[data-unit]');
      if (!row) return;
      e.preventDefault();
      state.selected = row.dataset.unit;
      fillServicesTable();
    });
  }

  async function doAction(action) {
    const unit = state.selected;
    if (!unit || state.busyAction) return;
    state.busyAction = true;
    setActionButtons();
    try {
      const data = await requestJson('/api/action', {
        method: 'POST',
        body: JSON.stringify({ unit, action }),
      });
      toast('ok', `systemd ${action} succeeded`, data.message || `${unit} ${action}ed`);
    } catch (err) {
      if (err.status === 401) {
        /* handled by handleUnauthorized */
      } else if (err.status === 403 && err.code === 'auth_required') {
        state.busyAction = false;
        setActionButtons();
        openAuthModal({ type: 'service', action }, err.message);
        return;
      } else {
        toast('error', `systemd ${action} failed`, err.message || 'request failed');
      }
    }
    state.busyAction = false;
    if (!state.authenticated) return;
    await Promise.all([loadOverview(), loadServices()]);
    if (state.page === 'overview') renderOverview();
    else if (state.page === 'services') fillServicesTable();
  }

  async function runPendingAction(pending) {
    if (!pending) return;
    if (pending.type === 'service') await doAction(pending.action);
    else if (pending.type === 'resource') await doResourceAction(pending.kind, pending.target, pending.action, pending.label, pending.extra || {});
    else if (pending.type === 'totp-setup') await startTotpSetup(pending.username);
    else if (pending.type === 'upload' && pending.files && pending.files.length) {
      const existingSet = new Set(pending.existingSet || []);
      startUploadBatch(pending.files, pending.dir, existingSet);
    }
  }

  function bindResourceButtons(root) {
    root.querySelectorAll('[data-res-kind]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (btn.disabled || state.busyAction) return;
        const label = btn.dataset.resLabel || 'Action';
        if (btn.dataset.confirm) {
          const ok = await confirmAction(btn.dataset.confirmTitle || 'Confirm action', btn.dataset.confirm, btn.dataset.confirmOk || 'Confirm');
          if (!ok) return;
        }
        const extra = {};
        if (btn.dataset.resMode) extra.mode = btn.dataset.resMode;
        if (btn.dataset.resName) extra.name = btn.dataset.resName;
        if (btn.dataset.resValue) extra.value = btn.dataset.resValue;
        if (btn.dataset.resService) extra.service = btn.dataset.resService;
        if (btn.dataset.resPort) extra.port = btn.dataset.resPort;
        if (btn.dataset.resRichRule) extra.rich_rule = btn.dataset.resRichRule;
        if (btn.dataset.resSnapshotId) extra.snapshot_id = btn.dataset.resSnapshotId;
        if (btn.dataset.resStoragePath) extra.storage_path = btn.dataset.resStoragePath;
        if (btn.dataset.resStorageRole) extra.storage_role = btn.dataset.resStorageRole;
        if (btn.dataset.resNetworkAutostart !== undefined) extra.network_autostart = btn.dataset.resNetworkAutostart;
        doResourceAction(btn.dataset.resKind, btn.dataset.resTarget, btn.dataset.resAction, label, extra);
      });
    });
  }

  async function doResourceAction(kind, target, action, label, extra = {}) {
    if (state.busyAction) return;
    state.busyAction = true;
    try {
      const data = await requestJson('/api/resource-action', {
        method: 'POST',
        body: JSON.stringify({ kind, target, action, ...extra }),
      });
      if (kind === 'settings' && action === 'save') {
        await loadSettings();
        applySettings(state.settings, true, true);
        toast('ok', `${label} succeeded`, data.message || '');
        state.busyAction = false;
        if (state.page === 'settings') renderSettings();
        return;
      }
      toast('ok', `${label} succeeded`, data.message || '');
    } catch (err) {
      state.busyAction = false;
      if (err.status === 401) return;
      if (err.status === 403 && err.code === 'auth_required') {
        openAuthModal({ type: 'resource', kind, target, action, label, extra }, err.message);
        return;
      }
      if (kind === 'storage') state.pendingVgName = '';
      toast('error', `${label} failed`, err.message || 'request failed');
      return;
    }
    state.busyAction = false;
    if (!state.authenticated) return;
    if (kind === 'network') {
      await loadNetwork();
      if (state.page === 'network') renderNetwork();
    } else if (kind === 'storage') {
      await loadStorage();
      if (state.page === 'storage') renderStorage();
      if (state.pendingVgName) {
        const wanted = state.pendingVgName;
        state.pendingVgName = '';
        const vg = (state.storage && !state.storage.error) ? flattenStorage(state.storage).volumeGroups.find((v) => v.name === wanted) : null;
        if (vg) setTimeout(() => openLvmCreateModal(vg.path), 120);
      }
    } else if (kind === 'file') {
      if (state.page === 'files') {
        await loadFiles(state.filesPath || (state.files && state.files.path) || '');
        renderFiles();
      }
    } else if (kind === 'container') {
      await loadContainers();
      if (state.page === 'containers') renderContainers();
    } else if (kind === 'share') {
      await loadShares();
      if (state.page === 'files') renderFiles();
    } else if (kind === 'selinux') {
      await loadSelinux();
      if (state.page === 'selinux') renderSelinux();
    } else if (kind === 'firewall') {
      await loadFirewall();
      if (state.page === 'firewall') renderFirewall();
    } else if (kind === 'vm') {
      await loadVms();
      if (state.vmStorageOpen) renderVmStorageModal();
      if (state.vmDetailsOpen) renderVmDetailsModal();
      if (state.vmNetworksOpen) renderVmNetworksModal();
      if (state.vmUsbOpen) await loadVmUsb(state.vmUsbVm);
      if (state.page === 'vms') renderVms();
    } else if (kind === 'sandbox') {
      await loadSandbox();
      if (state.page === 'sandbox') renderSandbox();
      if (state.sandboxTemplatesOpen) renderSandboxTemplatesModal();
      if (sandboxDetails.open) loadSandboxDetails(true);
    } else if (kind === 'backup') {
      await loadBackup();
      if (state.backup && state.backup.available && state.backupSelected) {
        await loadBackupSnapshots(state.backupSelected);
      } else {
        state.backupSnapshots = null;
        state.backupSnapshotsRepo = '';
        state.backupSnapshotsError = '';
        state.backupSnapshotsLoading = false;
      }
      await loadBackupLogs();
      if (state.page === 'files') renderFiles();
    } else if (kind === 'settings') {
      await loadSettings();
      if (action === 'save') applySettings(state.settings, true, true);
      else applySettings(state.settings, false);
      if (state.page === 'settings') renderSettings();
    } else if (kind === 'report') {
      await loadReport();
      if (state.page === 'settings') {
        const view = $('#view');
        const y = view ? view.scrollTop : 0;
        renderSettings();
        if (view) view.scrollTop = y;
      }
    } else if (kind === 'pam') {
      if (action === 'totp-activate' || action === 'totp-disable' || action === 'totp-cancel') state.totpSetup = null;
      await loadPam();
      if (state.page === 'settings') {
        const view = $('#view');
        const y = view ? view.scrollTop : 0;
        renderSettings();
        if (view) view.scrollTop = y;
      }
    } else if (kind === 'system') {
      /* power action; response may not return before the node stops */
    } else {
      await loadUsers();
      if (state.page === 'users') renderUsers();
    }
  }

  function onNetworkSubmit(e) {
    e.preventDefault();
    const uuid = $('#net-uuid').value.trim();
    if (!uuid) return;
    const method = $('#net-method').value;
    const addresses = $('#net-addresses').value.trim();
    const gateway = $('#net-gateway').value.trim();
    const dns = $('#net-dns').value.trim();
    const method6 = $('#net-method6').value;
    const addresses6 = $('#net-addresses6').value.trim();
    const gateway6 = $('#net-gateway6').value.trim();
    const dns6 = $('#net-dns6').value.trim();
    const autoconnect = $('#net-autoconnect').value;
    if (method === 'manual' && !addresses) {
      setNetworkModalError('Manual IPv4 mode requires at least one address.');
      return;
    }
    if (method6 === 'manual' && !addresses6) {
      setNetworkModalError('Manual IPv6 mode requires at least one address.');
      return;
    }
    setNetworkModalError('');
    closeNetworkModal();
    doResourceAction('network', `connection:${uuid}`, 'modify', 'Save connection', {
      ipv4_method: method, ipv4_addresses: addresses, ipv4_gateway: gateway, ipv4_dns: dns,
      ipv6_method: method6, ipv6_addresses: addresses6, ipv6_gateway: gateway6, ipv6_dns: dns6,
      autoconnect,
    });
  }

  function onAddNetworkSubmit(e) {
    e.preventDefault();
    const err = $('#add-network-error');
    if (err) err.textContent = '';
    const connType = $('#add-conn-type').value;
    const connName = $('#add-conn-name').value.trim();
    if (!connName) { if (err) err.textContent = 'Enter a connection name.'; return; }
    const isEth = connType === '802-3-ethernet';
    const isVlan = connType === 'vlan';
    const isBridge = connType === 'bridge';
    const isBond = connType === 'bond';
    const ifname = isEth ? ($('#add-ifname-select').value || '').trim() : $('#add-ifname').value.trim();
    const parent = $('#add-parent').value.trim();
    const vlanId = $('#add-vlan-id').value.trim();
    if (isEth && !ifname) { if (err) err.textContent = 'Select an interface.'; return; }
    if ((isBridge || isBond) && !ifname) { if (err) err.textContent = 'Enter an interface name.'; return; }
    if (isVlan) {
      if (!parent || !vlanId) { if (err) err.textContent = 'VLAN requires a parent interface and ID.'; return; }
      const vid = Number(vlanId);
      if (!Number.isInteger(vid) || vid < 1 || vid > 4094) { if (err) err.textContent = 'VLAN ID must be between 1 and 4094.'; return; }
    }
    const ports = Array.from(document.querySelectorAll('#add-ports-list input:checked')).map((i) => i.value);
    const ipv4Method = $('#add-ipv4-method').value;
    const ipv4Addresses = $('#add-ipv4-addresses').value.trim();
    if (ipv4Method === 'manual' && !ipv4Addresses) { if (err) err.textContent = 'Manual IPv4 mode requires at least one address.'; return; }
    const ipv6Method = $('#add-ipv6-method').value;
    const ipv6Addresses = $('#add-ipv6-addresses').value.trim();
    if (ipv6Method === 'manual' && !ipv6Addresses) { if (err) err.textContent = 'Manual IPv6 mode requires at least one address.'; return; }
    closeAddNetworkModal();
    doResourceAction('network', 'network', 'create', 'Add connection', {
      conn_type: connType, conn_name: connName, ifname, parent, vlan_id: vlanId,
      bond_mode: isBond ? $('#add-bond-mode').value : '',
      bridge_stp: isBridge ? $('#add-bridge-stp').value : '',
      network_ports: (isBridge || isBond) ? ports.join(',') : '',
      ipv4_method: ipv4Method, ipv4_addresses: ipv4Addresses, ipv4_gateway: $('#add-ipv4-gateway').value.trim(), ipv4_dns: $('#add-ipv4-dns').value.trim(),
      ipv6_method: ipv6Method, ipv6_addresses: ipv6Addresses, ipv6_gateway: $('#add-ipv6-gateway').value.trim(), ipv6_dns: $('#add-ipv6-dns').value.trim(),
      autoconnect: $('#add-autoconnect').value,
    });
  }

  function onPortSubmit(e) {
    e.preventDefault();
    const err = $('#port-error');
    if (err) err.textContent = '';
    const master = $('#port-master').value.trim();
    if (!master) return;
    const mode = $('#port-existing').value;
    if (mode === '__new__') {
      const pname = $('#port-name').value.trim();
      const pif = $('#port-ifname').value.trim();
      if (!pname) { if (err) err.textContent = 'Enter a new profile name.'; return; }
      if (!pif) { if (err) err.textContent = 'Enter an interface name.'; return; }
      closePortModal();
      doResourceAction('network', `connection:${master}`, 'add-port', 'Add port', { port_name: pname, port_ifname: pif });
    } else {
      closePortModal();
      doResourceAction('network', `connection:${master}`, 'add-port', 'Attach port profile', { port_connection: mode });
    }
  }

  function onMountSubmit(e) {
    e.preventDefault();
    const path = $('#mount-path').value.trim();
    if (!path) return;
    const dev = $('#mount-modal').dataset.dev || path;
    const options = $('#mount-options').value.trim();
    closeMountModal();
    doResourceAction('storage', path, 'mount', `Mount ${dev}`, { mount_options: options });
  }

  function onFormatSubmit(e) {
    e.preventDefault();
    const path = $('#format-path').value.trim();
    if (!path) return;
    const dev = $('#format-modal').dataset.dev || path;
    const fsType = $('#format-type').value;
    closeFormatModal();
    confirmAction('Format block device', `Format ${dev} as ${fsType}? All data on this device will be erased.`, 'Format').then((ok) => {
      if (ok) doResourceAction('storage', path, 'format', `Format ${dev}`, { fs_type: fsType });
    });
  }

  function onResizeSubmit(e) {
    e.preventDefault();
    const path = $('#resize-path').value.trim();
    if (!path) return;
    const dev = $('#resize-modal').dataset.dev || path;
    const mb = Number($('#resize-size').value);
    const err = $('#resize-error');
    if (!Number.isFinite(mb) || mb < 1 || !Number.isInteger(mb)) { if (err) err.textContent = 'Enter a positive whole number of MiB.'; return; }
    const bytes = mb * 1048576;
    if (bytes > 10995116277760) { if (err) err.textContent = 'Size is too large.'; return; }
    closeResizeModal();
    doResourceAction('storage', path, 'resize', `Resize ${dev}`, { size_bytes: String(bytes) });
  }

  function onLabelSubmit(e) {
    e.preventDefault();
    const path = $('#label-path').value.trim();
    const label = $('#label-value').value.trim();
    if (!path || !label) {
      const err = $('#label-error');
      if (err) err.textContent = 'Enter a label.';
      return;
    }
    closeLabelModal();
    doResourceAction('storage', path, 'label', 'Set filesystem label', { label });
  }

  function onTableSubmit(e) {
    e.preventDefault();
    const path = $('#table-path').value.trim();
    if (!path) return;
    const type = $('#table-type').value;
    const dev = $('#table-modal').dataset.dev || path;
    closeTableModal();
    confirmAction('Create partition table', `Create a ${type.toUpperCase()} partition table on ${dev}? Existing partitions, filesystems and signatures will be erased.`, 'Create table').then((ok) => {
      if (ok) doResourceAction('storage', path, 'create-table', `Create partition table (${type})`, { table_type: type });
    });
  }

  function onPartitionSubmit(e) {
    e.preventDefault();
    const path = $('#partition-path').value.trim();
    if (!path) return;
    const err = $('#partition-error');
    const mb = Number($('#partition-size').value);
    if (!Number.isFinite(mb) || !Number.isInteger(mb) || mb < 1 || mb > 10485760) {
      if (err) err.textContent = 'Enter a whole number of MiB between 1 and 10485760 (10 TiB).';
      return;
    }
    const name = $('#partition-name').value.trim();
    const bytes = mb * 1048576;
    const dev = $('#partition-modal').dataset.dev || path;
    closePartitionModal();
    doResourceAction('storage', path, 'create-partition', `Create partition on ${dev}`, { size_bytes: String(bytes), part_name: name });
  }

  function onResizePartitionSubmit(e) {
    e.preventDefault();
    const path = $('#resize-partition-path').value.trim();
    if (!path) return;
    const err = $('#resize-partition-error');
    const mb = Number($('#resize-partition-size').value);
    if (!Number.isFinite(mb) || !Number.isInteger(mb) || mb < 1 || mb > 10485760) {
      if (err) err.textContent = 'Enter a whole number of MiB between 1 and 10485760 (10 TiB).';
      return;
    }
    const bytes = mb * 1048576;
    const dev = $('#resize-partition-modal').dataset.dev || path;
    closeResizePartitionModal();
    doResourceAction('storage', path, 'resize-partition', `Resize partition ${dev}`, { size_bytes: String(bytes) });
  }

  function onFstabSubmit(e) {
    e.preventDefault();
    const path = $('#fstab-path').value.trim();
    if (!path) return;
    const err = $('#fstab-error');
    const oldDir = $('#fstab-old-dir').value.trim();
    const dir = $('#fstab-dir').value.trim();
    const fstype = $('#fstab-type').value.trim();
    const opts = $('#fstab-opts').value.trim() || 'defaults';
    const freq = Number($('#fstab-freq').value);
    const passno = Number($('#fstab-passno').value);
    if (!dir) { if (err) err.textContent = 'Enter a mount point (or none for swap).'; return; }
    if (!fstype) { if (err) err.textContent = 'Enter a filesystem type.'; return; }
    if (!Number.isInteger(freq) || freq < 0 || freq > 9) { if (err) err.textContent = 'Dump frequency must be 0-9.'; return; }
    if (!Number.isInteger(passno) || passno < 0 || passno > 9) { if (err) err.textContent = 'Fsck pass must be 0-9.'; return; }
    const dev = $('#fstab-modal').dataset.dev || path;
    const extra = { fstab_dir: dir, fstab_type: fstype, fstab_opts: opts, fstab_freq: String(freq), fstab_passno: String(passno) };
    if (oldDir) extra.fstab_old_dir = oldDir;
    closeFstabModal();
    doResourceAction('storage', path, oldDir ? 'update-fstab' : 'add-fstab', oldDir ? 'Update fstab entry' : 'Add fstab entry', extra);
  }

  function fsParent(path) {
    const s = String(path || '/');
    const idx = s.lastIndexOf('/');
    if (idx <= 0) return '/';
    return s.slice(0, idx);
  }
  function validEntryName(name) {
    if (!name || name === '.' || name === '..') return false;
    if (name.includes('/') || name.includes('\0')) return false;
    return true;
  }
  function onFileEditSubmit(e) {
    e.preventDefault();
    const modal = $('#file-edit-modal');
    const err = $('#file-edit-error');
    const mode = modal.dataset.mode || 'edit';
    const text = $('#file-edit-content').value;
    const content = encodeFileText(text);
    if (mode === 'new') {
      const name = $('#file-edit-name').value.trim();
      if (!validEntryName(name)) { if (err) err.textContent = 'Enter a file name without slashes.'; return; }
      const path = joinFsPath(state.files.path || '/', name);
      closeFileEditModal();
      doResourceAction('file', path, 'write', `Create ${name}`, { content_b64: content, exclusive: '1' });
    } else {
      const path = $('#file-edit-path').value.trim();
      if (!path) return;
      const name = path.split('/').pop() || path;
      closeFileEditModal();
      doResourceAction('file', path, 'write', `Save ${name}`, { content_b64: content });
    }
  }
  function onFileRenameSubmit(e) {
    e.preventDefault();
    const path = $('#file-rename-path').value.trim();
    const newName = $('#file-rename-name').value.trim();
    const err = $('#file-rename-error');
    if (!path) return;
    if (!validEntryName(newName)) { if (err) err.textContent = 'Enter a new name without slashes.'; return; }
    const newPath = joinFsPath(fsParent(path), newName);
    if (newPath === path) { if (err) err.textContent = 'The name is unchanged.'; return; }
    closeFileRenameModal();
    doResourceAction('file', path, 'rename', `Rename ${path.split('/').pop() || path}`, { new_path: newPath });
  }
  function onFileMkdirSubmit(e) {
    e.preventDefault();
    const name = $('#file-mkdir-name').value.trim();
    const err = $('#file-mkdir-error');
    if (!state.files || state.files.error) return;
    if (!validEntryName(name)) { if (err) err.textContent = 'Enter a folder name without slashes.'; return; }
    const path = joinFsPath(state.files.path || '/', name);
    closeFileMkdirModal();
    doResourceAction('file', path, 'mkdir', `Create folder ${name}`);
  }
  function onContainerRunSubmit(e) {
    e.preventDefault();
    const err = $('#container-run-error');
    if (err) err.textContent = '';
    const image = $('#container-image').value.trim();
    if (!image) { if (err) err.textContent = 'Enter a container image (for example docker.io/library/alpine:latest).'; return; }
    const name = $('#container-name').value.trim();
    const pod = $('#container-pod') ? $('#container-pod').value : '';
    const ports = pod ? '' : $('#container-ports').value.trim();
    const command = $('#container-command').value.trim();
    closeContainerRunModal();
    doResourceAction('container', 'podman', 'run', 'Run container', {
      container_image: image, container_name: name, container_ports: ports, container_pod: pod, container_command: command,
    });
  }
  function onPodCreateSubmit(e) {
    e.preventDefault();
    const err = $('#pod-create-error');
    if (err) err.textContent = '';
    const name = $('#pod-name').value.trim();
    const ports = $('#pod-ports').value.trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(name)) {
      if (err) err.textContent = 'Enter a valid pod name (letters, digits, dots, dashes or underscores).';
      return;
    }
    closePodCreateModal();
    doResourceAction('container', 'pod', 'create', `Create pod ${name}`, { pod_name: name, pod_ports: ports });
  }
  function onImagePullSubmit(e) {
    e.preventDefault();
    const err = $('#image-pull-error');
    if (err) err.textContent = '';
    let image = '';
    if (imagePullMode === 'search') {
      const result = imagePullResults[imagePullSelected];
      if (!result || !result.Name) { if (err) err.textContent = 'Select an image from the search results.'; return; }
      const tagEl = $('#image-search-tag');
      const tag = (tagEl ? tagEl.value.trim() : '') || 'latest';
      if (!/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/.test(tag)) { if (err) err.textContent = 'Tag is invalid.'; return; }
      image = imageRefWithTag(result.Name, tag);
    } else {
      image = $('#image-pull-image').value.trim();
    }
    if (!image) { if (err) err.textContent = 'Enter an image reference.'; return; }
    closeImagePullModal();
    doResourceAction('container', 'podman', 'pull', `Pull ${image}`, { container_image: image });
  }
  function onSelinuxRestoreconSubmit(e) {
    e.preventDefault();
    const err = $('#selinux-restorecon-error');
    if (err) err.textContent = '';
    const path = $('#selinux-restorecon-path').value.trim();
    if (!path || !path.startsWith('/')) { if (err) err.textContent = 'Enter an absolute path.'; return; }
    closeSelinuxRestoreconModal();
    doResourceAction('selinux', 'selinux', 'restorecon', `Restore labels on ${path}`, { path });
  }
  function onFirewallRuleSubmit(e) {
    e.preventDefault();
    const err = $('#firewall-rule-error');
    if (err) err.textContent = '';
    const zone = $('#fw-rule-zone').value;
    const type = $('#fw-rule-type').value;
    const value = $('#fw-rule-value').value.trim();
    if (!zone) { if (err) err.textContent = 'Select a zone.'; return; }
    if (!value) { if (err) err.textContent = 'Enter a service, port or rich rule.'; return; }
    closeFirewallRuleModal();
    if (type === 'port') {
      doResourceAction('firewall', `zone:${zone}`, 'add-port', `Add port ${value} to ${zone}`, { port: value });
    } else if (type === 'rich') {
      doResourceAction('firewall', `zone:${zone}`, 'add-rich-rule', `Add rich rule to ${zone}`, { rich_rule: value });
    } else {
      doResourceAction('firewall', `zone:${zone}`, 'add-service', `Add service ${value} to ${zone}`, { service: value });
    }
  }

  /* ----------------------------------------------------------------- network */
  const bv = (p) => (p && typeof p === 'object' && 'data' in p) ? p.data : undefined;
  function busProps(obj) {
    if (!obj || !Array.isArray(obj.data) || !obj.data.length) return {};
    return obj.data[0] || {};
  }
  const NM_DEVICE_TYPES = {
    1: 'Ethernet', 2: 'Wi-Fi', 5: 'Bluetooth', 8: 'Modem', 9: 'InfiniBand', 10: 'Bond', 11: 'VLAN',
    12: 'ADSL', 13: 'Bridge', 14: 'Generic', 15: 'Team', 16: 'Tun', 17: 'IP tunnel', 18: 'MACVLAN',
    19: 'VXLAN', 20: 'Veth', 21: 'MACsec', 22: 'Dummy', 23: 'PPP', 24: 'OVS interface', 25: 'OVS port',
    26: 'OVS bridge', 27: 'WPAN', 28: '6LoWPAN', 29: 'WireGuard', 30: 'Wi-Fi P2P', 31: 'VRF', 32: 'Loopback',
  };
  const NM_DEVICE_STATES = {
    0: 'Unknown', 10: 'Unmanaged', 20: 'Unavailable', 30: 'Disconnected', 40: 'Preparing', 50: 'Configuring',
    60: 'Needs auth', 70: 'IP config', 80: 'IP check', 90: 'Secondaries', 100: 'Connected', 110: 'Deactivating', 120: 'Failed',
  };
  const NM_STATES = {
    0: 'Unknown', 10: 'Asleep', 20: 'Disconnected', 30: 'Disconnecting', 40: 'Connecting',
    50: 'Connected (local)', 60: 'Connected (site)', 70: 'Connected (global)',
  };
  const NM_CONNECTIVITY = { 0: 'Unknown', 1: 'None', 2: 'Portal', 3: 'Limited', 4: 'Full' };

  function ipInfo(raw) {
    const p = busProps(raw);
    const info = { addrs: [], gateway: '', dns: [] };
    const gw = bv(p.Gateway);
    if (typeof gw === 'string') info.gateway = gw;
    const ads = bv(p.AddressData);
    if (Array.isArray(ads)) {
      for (const a of ads) {
        const addr = a && a.address ? bv(a.address) : undefined;
        const prefix = a && a.prefix ? bv(a.prefix) : undefined;
        if (addr) info.addrs.push(prefix !== undefined ? `${addr}/${prefix}` : String(addr));
      }
    }
    const ns = bv(p.NameserverData);
    if (Array.isArray(ns)) {
      for (const n of ns) {
        const addr = n && n.address ? bv(n.address) : undefined;
        if (addr) info.dns.push(addr);
      }
    }
    return info;
  }

  function flattenNetwork(raw) {
    const mgr = busProps(raw.manager);
    const devices = (raw.devices || []).map((entry) => {
      const d = busProps(entry.device);
      const a = entry.active ? busProps(entry.active) : {};
      const w = entry.wired ? busProps(entry.wired) : {};
      const type = Number(bv(d.DeviceType) ?? 0);
      const state = Number(bv(d.State) ?? 0);
      return {
        name: String(bv(d.Interface) ?? '?'),
        type,
        typeLabel: NM_DEVICE_TYPES[type] || 'Network device',
        state,
        stateLabel: NM_DEVICE_STATES[state] || 'Unknown',
        connection: String(bv(a.Id) ?? ''),
        defaultConn: !!bv(a.Default),
        vpn: !!bv(a.Vpn),
        mac: String(bv(d.HwAddress) ?? ''),
        mtu: Number(bv(d.Mtu) ?? 0),
        driver: String(bv(d.Driver) ?? ''),
        managed: !!bv(d.Managed),
        speed: Number(bv(w.Speed) ?? 0),
        ip4: ipInfo(entry.ip4),
        ip6: ipInfo(entry.ip6),
      };
    });
    const connections = (raw.connections || []).map((c) => ({
      uuid: String(c.uuid || ''),
      name: String(c.name || '?'),
      kind: String(c.kind || ''),
      device: String(c.device || ''),
      active: !!c.active,
      autoconnect: !!c.autoconnect,
      ipv4_method: String(c.ipv4_method || 'auto'),
      ipv4_addresses: String(c.ipv4_addresses || ''),
      ipv4_gateway: String(c.ipv4_gateway || ''),
      ipv4_dns: String(c.ipv4_dns || ''),
      ipv6_method: String(c.ipv6_method || 'auto'),
      ipv6_addresses: String(c.ipv6_addresses || ''),
      ipv6_gateway: String(c.ipv6_gateway || ''),
      ipv6_dns: String(c.ipv6_dns || ''),
      master: String(c.master || ''),
      slave_type: String(c.slave_type || ''),
    }));
    return {
      version: String(bv(mgr.Version) ?? ''),
      state: Number(bv(mgr.State) ?? 0),
      connectivity: Number(bv(mgr.Connectivity) ?? 0),
      primaryType: String(bv(mgr.PrimaryConnectionType) ?? ''),
      networkingEnabled: !!bv(mgr.NetworkingEnabled),
      devices,
      connections,
    };
  }

  function deviceIcon(type) {
    if (type === 2) return 'wifi';
    if (type === 1) return 'wired';
    return 'network';
  }

  function connectionIpv4Html(c) {
    const method = c.ipv4_method || 'auto';
    const label = method === 'auto' ? 'Automatic (DHCP)' : method;
    const v4 = [`<b>${esc(label)}</b>`];
    if (c.ipv4_addresses) v4.push(`<div>${esc(c.ipv4_addresses)}</div>`);
    if (c.ipv4_gateway) v4.push(`<div>gateway ${esc(c.ipv4_gateway)}</div>`);
    if (c.ipv4_dns) v4.push(`<div>DNS ${esc(c.ipv4_dns)}</div>`);
    const m6 = c.ipv6_method || 'auto';
    const l6 = m6 === 'auto' ? 'Automatic' : m6 === 'dhcp' ? 'DHCP only' : m6;
    const v6 = [`<b>${esc(l6)}</b>`];
    if (c.ipv6_addresses) v6.push(`<div>${esc(c.ipv6_addresses)}</div>`);
    if (c.ipv6_gateway) v6.push(`<div>gateway ${esc(c.ipv6_gateway)}</div>`);
    if (c.ipv6_dns) v6.push(`<div>DNS ${esc(c.ipv6_dns)}</div>`);
    return `<div class="conn-ip"><div><span class="muted small">IPv4</span> ${v4.join('')}</div><div style="margin-top:3px"><span class="muted small">IPv6</span> ${v6.join('')}</div></div>`;
  }

  function renderNetwork() {
    const view = $('#view');
    if (state.network && state.network.error) {
      view.innerHTML = `<div class="alert danger">${icon('alert')}<div><div class="alert-title">NetworkManager is not available</div><div class="alert-desc">${esc(state.network.error)}</div></div></div>`;
      return;
    }
    if (!state.network) { view.innerHTML = loadingHtml('Reading NetworkManager…'); return; }
    const n = flattenNetwork(state.network);
    const mgrTone = n.state === 70 ? 'ok' : (n.state >= 40 && n.state < 70 ? 'warn' : '');
    const activeCount = n.devices.filter((d) => d.state === 100).length;
    const primary = n.primaryType === '802-3-ethernet' ? 'Ethernet'
      : n.primaryType === '802-11-wireless' ? 'Wi-Fi'
      : (n.primaryType || '—');
    const q = state.networkQuery.trim().toLowerCase();
    const sf = state.networkStateFilter;
    const devices = n.devices.filter((d) => {
      if (sf === 'connected' && d.state !== 100) return false;
      if (sf === 'disconnected' && d.state === 100) return false;
      if (q) {
        const hay = [d.name, d.typeLabel, d.connection, d.mac, d.driver, ...d.ip4.addrs, ...d.ip6.addrs].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    const connections = n.connections.filter((c) => {
      if (sf === 'connected' && !c.active) return false;
      if (sf === 'disconnected' && c.active) return false;
      if (q) {
        const hay = [c.name, c.kind, c.device, c.ipv4_method, c.ipv4_addresses, c.ipv4_gateway, c.ipv4_dns].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    const deviceCards = devices.map((d) => {
      const toneCls = d.state === 100 ? 'ok' : (d.state >= 40 && d.state < 100 ? 'warn' : (d.state === 120 ? 'danger' : ''));
      const v4 = d.ip4.addrs.length ? d.ip4.addrs.map((a) => `<span class="addr">${esc(a)}</span>`).join('') : '<span class="muted">—</span>';
      const v6 = d.ip6.addrs.length ? d.ip6.addrs.map((a) => `<span class="addr">${esc(a)}</span>`).join('') : '<span class="muted">—</span>';
      const dns = d.ip4.dns.concat(d.ip6.dns);
      let actions = '';
      if (d.managed && d.name !== 'lo') {
        if (d.state === 100) {
          actions = `<div class="btn-row res-actions"><button class="btn outline compact" type="button" data-res-kind="network" data-res-target="network:${esc(d.name)}" data-res-action="disconnect" data-res-label="Disconnect ${esc(d.name)}" data-confirm-title="Disconnect device" data-confirm-ok="Disconnect" data-confirm="Disconnect ${esc(d.name)}? If this is the primary management interface, remote access to this console may be interrupted.">${icon('stop')}<span>Disconnect</span></button></div>`;
        } else if (d.state === 30) {
          actions = `<div class="btn-row res-actions"><button class="btn outline compact" type="button" data-res-kind="network" data-res-target="network:${esc(d.name)}" data-res-action="connect" data-res-label="Connect ${esc(d.name)}">${icon('play')}<span>Connect</span></button></div>`;
        }
      }
      return `<div class="card net-card">
        <div class="net-head">
          <div class="net-title">${icon(deviceIcon(d.type), 'net-icon')}<span class="net-name">${esc(d.name)}</span><span class="net-type">${esc(d.typeLabel)}</span></div>
          <span class="badge ${toneCls}"><span class="dot"></span>${esc(d.stateLabel)}</span>
        </div>
        <div class="net-conn">
          ${d.connection ? `Connection <b>${esc(d.connection)}</b>${d.defaultConn ? '<span class="badge ok inline"><span class="dot"></span>default</span>' : ''}${d.vpn ? '<span class="badge warn inline"><span class="dot"></span>VPN</span>' : ''}` : '<span class="muted">No active connection</span>'}
        </div>
        ${actions}
        <div class="net-kv"><span class="k">IPv4</span><span class="v">${v4}</span></div>
        ${d.ip4.gateway ? `<div class="net-kv"><span class="k">Gateway</span><span class="v">${esc(d.ip4.gateway)}</span></div>` : ''}
        <div class="net-kv"><span class="k">IPv6</span><span class="v">${v6}</span></div>
        ${dns.length ? `<div class="net-kv"><span class="k">DNS</span><span class="v">${dns.map((x) => `<span class="addr">${esc(x)}</span>`).join('')}</span></div>` : ''}
        <div class="net-kv"><span class="k">MAC</span><span class="v mono">${esc(d.mac || '—')}</span></div>
        <div class="net-kv"><span class="k">Details</span><span class="v">${esc(d.driver || 'unknown driver')} · MTU ${esc(d.mtu)}${d.speed > 0 ? ` · ${esc(d.speed)} Mb/s` : ''}${d.managed ? '' : ' · unmanaged'}</span></div>
      </div>`;
    }).join('');
    const connByUuid = new Map(n.connections.map((c) => [c.uuid, c]));
    const portsByMaster = new Map();
    for (const c of n.connections) {
      if (!c.master) continue;
      const arr = portsByMaster.get(c.master) || [];
      arr.push(c);
      portsByMaster.set(c.master, arr);
    }
    const connectionRows = connections.map((c) => {
      const master = c.master ? connByUuid.get(c.master) : null;
      let roleHtml = '';
      if (c.master) {
        roleHtml = `<div class="port-role">port of ${esc(master ? master.name : c.master)}</div>`;
      } else if (c.kind === 'bridge' || c.kind === 'bond') {
        const ports = portsByMaster.get(c.uuid) || [];
        roleHtml = `<div class="port-role">${ports.length ? `${ports.length} port${ports.length === 1 ? '' : 's'}: ${esc(ports.map((p) => p.name).join(', '))}` : 'no ports'}</div>`;
      }
      let toggle;
      if (c.active) {
        toggle = `<button class="btn outline compact" type="button" data-res-kind="network" data-res-target="connection:${esc(c.uuid)}" data-res-action="down" data-res-label="Deactivate ${esc(c.name)}" data-confirm-title="Deactivate connection" data-confirm-ok="Deactivate" data-confirm="Deactivate connection ${esc(c.name)}? If it is the active management connection, remote access may be interrupted.">${icon('stop')}<span>Deactivate</span></button>`;
      } else {
        toggle = `<button class="btn outline compact" type="button" data-res-kind="network" data-res-target="connection:${esc(c.uuid)}" data-res-action="up" data-res-label="Activate ${esc(c.name)}">${icon('play')}<span>Activate</span></button>`;
      }
      let portAction = '';
      if (c.kind === 'bridge' || c.kind === 'bond') {
        portAction = `<button class="btn outline compact" type="button" data-port-master="${esc(c.uuid)}">${icon('plus')}<span>Add port</span></button>`;
      }
      let detachAction = '';
      if (c.master) {
        detachAction = `<button class="btn outline compact" type="button" data-res-kind="network" data-res-target="connection:${esc(c.uuid)}" data-res-action="remove-port" data-res-label="Detach ${esc(c.name)}" data-confirm-title="Detach port" data-confirm-ok="Detach" data-confirm="Detach port ${esc(c.name)} from ${esc(master ? master.name : c.master)}? The profile stays saved without a master.">${icon('x')}<span>Detach</span></button>`;
      }
      return `<tr>
        <td><div class="user-real">${esc(c.name)}</div><div class="muted small mono">${esc(c.uuid || '—')}</div></td>
        <td><span class="mono">${esc(c.kind || '—')}</span>${c.device && c.device !== '--' ? `<div class="muted small mono">${esc(c.device)}</div>` : ''}${roleHtml}</td>
        <td>${connectionIpv4Html(c)}</td>
        <td>${c.autoconnect ? '<span class="badge enable-badge enabled"><span class="dot"></span>auto</span>' : '<span class="badge"><span class="dot"></span>manual</span>'}</td>
        <td class="col-state"><span class="badge ${c.active ? 'ok' : ''}"><span class="dot"></span>${c.active ? 'active' : 'inactive'}</span></td>
        <td class="cell-actions"><div class="conn-actions">
          <div class="conn-actions-row">${toggle}
            <button class="btn outline compact" type="button" data-edit-conn="${esc(c.uuid)}">${icon('edit')}<span>Edit</span></button>
            <button class="btn outline compact" type="button" data-res-kind="network" data-res-target="connection:${esc(c.uuid)}" data-res-action="delete" data-res-label="Delete ${esc(c.name)}" data-confirm-title="Delete connection" data-confirm-ok="Delete" data-confirm="Delete saved connection profile ${esc(c.name)}? Connected bridge/bond ports are detached automatically. This cannot be undone.">${icon('x')}<span>Delete</span></button>
          </div>
          ${(portAction || detachAction) ? `<div class="conn-actions-row conn-actions-sub">${portAction}${detachAction}</div>` : ''}
        </div></td>
      </tr>`;
    }).join('');
    view.innerHTML = `
      <div class="network-page">
        <div class="toolbar net-toolbar">
          <div class="filters-row net-filters">
            <label class="search">${icon('search')}<input id="net-search" type="search" autocomplete="off" spellcheck="false" placeholder="Filter devices and profiles" aria-label="Filter network devices and profiles"></label>
            <label class="filter-group"><span class="filter-label">Show</span>
              <select id="net-state-filter" class="select" aria-label="Filter by connection state">
                <option value="all">All</option>
                <option value="connected">Connected</option>
                <option value="disconnected">Disconnected / inactive</option>
              </select>
            </label>
          </div>
          <div class="btn-row">
            <button class="btn outline compact" type="button" id="net-add-btn">${icon('plus')}<span>Add connection</span></button>
            <button class="btn outline compact" type="button" data-res-kind="network" data-res-target="network" data-res-action="reload" data-res-label="Reload connections">${icon('refresh')}<span>Reload connections</span></button>
          </div>
        </div>
        <div class="stat-grid net-summary">
          <div class="card stat">
            <div class="stat-label">NetworkManager</div>
            <div class="stat-value">${esc(n.version || '—')}</div>
            <div class="chip-row">
              <span class="badge ${mgrTone}"><span class="dot"></span>${esc(NM_STATES[n.state] || 'Unknown')}</span>
              <span class="badge ${n.connectivity === 4 ? 'ok' : ''}"><span class="dot"></span>${esc(NM_CONNECTIVITY[n.connectivity] || 'Unknown')}</span>
            </div>
          </div>
          <div class="card stat">
            <div class="stat-label">Primary connection</div>
            <div class="stat-value">${esc(primary)}</div>
            <div class="stat-note">${n.networkingEnabled ? 'Networking enabled' : 'Networking disabled'}</div>
          </div>
          <div class="card stat">
            <div class="stat-label">Devices</div>
            <div class="stat-value">${esc(activeCount)} / ${esc(n.devices.length)}</div>
            <div class="stat-note">connected devices</div>
          </div>
        </div>
        <div class="net-grid">${deviceCards || '<div class="card empty-card">No network devices match the current filters.</div>'}</div>
        <div class="card table-card">
          <div class="card-head table-head">
            <div class="card-title">Connection profiles</div>
            <div class="card-sub">NetworkManager saved connections · ${esc(n.connections.length)} total${(q || sf !== 'all') ? ` · showing ${connections.length}` : ''}</div>
          </div>
          <div class="svc-table-wrap">
            <table class="svc-table conn-table">
              <thead><tr><th style="width:23%">Name</th><th style="width:13%">Type</th><th>IP settings</th><th style="width:90px">Startup</th><th class="col-state" style="width:90px">State</th><th style="width:360px;text-align:right">Actions</th></tr></thead>
              <tbody>${connectionRows || '<tr><td colspan="6" class="svc-empty">No connection profiles match the current filters.</td></tr>'}</tbody>
            </table>
          </div>
        </div>
      </div>`;
    const stateSel = $('#net-state-filter');
    if (stateSel) stateSel.value = state.networkStateFilter;
    const search = $('#net-search');
    if (search) {
      search.value = state.networkQuery;
      search.addEventListener('input', () => {
        state.networkQuery = search.value;
        renderNetwork();
        const el = $('#net-search');
        if (el) { el.focus(); try { el.setSelectionRange(el.value.length, el.value.length); } catch (_) {} }
      });
    }
    if (stateSel) stateSel.addEventListener('change', () => { state.networkStateFilter = stateSel.value; renderNetwork(); });
    const addBtn = $('#net-add-btn');
    if (addBtn) addBtn.addEventListener('click', openAddNetworkModal);
    view.querySelectorAll('[data-edit-conn]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const all = flattenNetwork(state.network).connections;
        const c = all.find((x) => x.uuid === btn.dataset.editConn);
        if (c) openNetworkModal(c);
      });
    });
    view.querySelectorAll('[data-port-master]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const flat = flattenNetwork(state.network);
        const master = flat.connections.find((x) => x.uuid === btn.dataset.portMaster);
        if (master) openPortModal(master, flat.connections);
      });
    });
    bindResourceButtons(view);
  }

  /* ----------------------------------------------------------------- storage */
  function decodeBytesProp(v) {
    const data = v && typeof v === 'object' && 'data' in v ? v.data : v;
    if (!Array.isArray(data)) return '';
    let end = data.length;
    while (end > 0 && data[end - 1] === 0) end--;
    try { return new TextDecoder('utf-8').decode(new Uint8Array(data.slice(0, end))); } catch (_) { return ''; }
  }
  function formatBytes(n) {
    const v = Number(n) || 0;
    if (v >= 1099511627776) return `${(v / 1099511627776).toFixed(2)} TB`;
    if (v >= 1073741824) return `${(v / 1073741824).toFixed(1)} GB`;
    if (v >= 1048576) return `${(v / 1048576).toFixed(1)} MB`;
    if (v >= 1024) return `${(v / 1024).toFixed(1)} kB`;
    return `${v} B`;
  }
  function flattenStorage(raw) {
    const mountMap = new Map();
    for (const m of (raw.mounts || [])) mountMap.set(m.target, m);
    const systemMounts = new Set(['/', '/boot', '/boot/efi', '/home', '/var', '/usr']);
    const devices = (raw.devices || []).map((entry) => {
      const block = busProps(entry.block);
      const fs = entry.filesystem ? busProps(entry.filesystem) : null;
      const swap = entry.swap ? busProps(entry.swap) : null;
      const part = entry.partition ? busProps(entry.partition) : null;
      const drive = entry.drive ? busProps(entry.drive) : null;
      const ptable = entry.ptable ? busProps(entry.ptable) : null;
      const mounts = fs ? (bv(fs.MountPoints) || []).map((mp) => decodeBytesProp(mp)).filter(Boolean) : [];
      const fstab = Array.isArray(entry.fstab) ? entry.fstab.map((e) => ({
        fsname: String(e.fsname || ''),
        dir: String(e.dir || ''),
        type: String(e.type || ''),
        opts: String(e.opts || ''),
        freq: Number(e.freq) || 0,
        passno: Number(e.passno) || 0,
      })) : [];
      const hintSystem = !!bv(block.HintSystem);
      const devName = decodeBytesProp(bv(block.Device)) || '?';
      const idType = String(bv(block.IdType) ?? '');
      const idUsage = String(bv(block.IdUsage) ?? '');
      const mdRaw = String(bv(block.MDRaidMember) ?? '');
      const mdArrayRaw = String(bv(block.MDRaid) ?? '');
      const mdraidMember = mdRaw && mdRaw !== '/' ? mdRaw : '';
      const mdraid = mdArrayRaw && mdArrayRaw !== '/' ? mdArrayRaw : '';
      const lvmMember = idType === 'LVM2_member' || idUsage === 'lvm';
      const raidMember = idType === 'linux_raid_member' || !!mdraidMember;
      const selfSystem = mounts.some((mp) => systemMounts.has(mp)) || fstab.some((e) => systemMounts.has(e.dir)) || lvmMember || raidMember;
      return {
        path: String(entry.path || ''),
        hasFilesystem: !!fs,
        dev: devName,
        size: Number(bv(block.Size) ?? 0),
        idType,
        idLabel: String(bv(block.IdLabel) ?? ''),
        idUUID: String(bv(block.IdUUID) ?? ''),
        idUsage,
        mdraidMember,
        mdraid,
        readOnly: !!bv(block.ReadOnly),
        swapActive: swap ? !!bv(swap.Active) : false,
        hintSystem,
        system: selfSystem,
        partitionable: !!bv(block.HintPartitionable),
        mounts,
        partNum: part ? Number(bv(part.Number) ?? 0) : 0,
        tablePath: part && part.Table ? String(bv(part.Table) ?? '') : '',
        partitionTable: !!entry.ptable,
        tableType: ptable ? String(bv(ptable.Type) ?? '') : '',
        fstab,
        driveModel: drive ? [String(bv(drive.Vendor) ?? ''), String(bv(drive.Model) ?? '')].join(' ').trim() : '',
        driveId: drive ? [String(bv(drive.Vendor) ?? ''), String(bv(drive.Model) ?? ''), String(bv(drive.Serial) ?? ''), String(bv(drive.Size) ?? 0)].join('|') : '',
        driveSize: drive ? Number(bv(drive.Size) ?? 0) : 0,
        driveRemovable: drive ? !!bv(drive.Removable) : false,
        driveOptical: drive ? !!bv(drive.Optical) : false,
      };
    });
    const groupSystem = new Map();
    for (const d of devices) {
      if (d.tableType && d.system) groupSystem.set(d.path, true);
      if (d.tablePath && d.system) groupSystem.set(d.tablePath, true);
    }
    for (const d of devices) {
      if (d.tablePath && groupSystem.get(d.tablePath)) d.system = true;
      if (d.tableType && groupSystem.get(d.path)) d.system = true;
    }
    devices.sort((a, b) => {
      const ka = (a.partNum === 0 ? '0:' : '1:') + a.dev;
      const kb = (b.partNum === 0 ? '0:' : '1:') + b.dev;
      return ka < kb ? -1 : ka > kb ? 1 : 0;
    });
    const volumeGroups = (raw.volume_groups || []).map((entry) => {
      const p = busProps(entry.props);
      return {
        path: String(entry.path || ''),
        name: String(bv(p.Name) ?? ''),
        size: Number(bv(p.Size) ?? 0),
        free: Number(bv(p.FreeSize) ?? 0),
        extent: Number(bv(p.ExtentSize) ?? 0),
        uuid: String(bv(p.UUID) ?? ''),
        missingPvs: Array.isArray(bv(p.MissingPhysicalVolumes)) ? bv(p.MissingPhysicalVolumes).length : 0,
        lvs: [],
      };
    }).filter((v) => v.name);
    const logicalVolumes = (raw.logical_volumes || []).map((entry) => {
      const p = busProps(entry.props);
      const vgPath = String(bv(p.VolumeGroup) ?? '');
      const blockPath = String(bv(p.BlockDevice) ?? '');
      const structure = p.Structure && p.Structure.data ? p.Structure.data : null;
      const segs = structure && structure.segments && Array.isArray(structure.segments.data) ? structure.segments.data : [];
      const pvPaths = [];
      for (const seg of segs) {
        if (Array.isArray(seg) && seg.length > 2) {
          const pvPath = String(seg[2] || '');
          if (pvPath && !pvPaths.includes(pvPath)) pvPaths.push(pvPath);
        }
      }
      return {
        path: String(entry.path || ''),
        name: String(bv(p.Name) ?? ''),
        vgPath,
        vgName: vgPath.split('/').pop() || '',
        size: Number(bv(p.Size) ?? 0),
        active: !!bv(p.Active),
        type: String(bv(p.Type) ?? ''),
        layout: String(bv(p.Layout) ?? ''),
        blockPath: blockPath === '/' ? '' : blockPath,
        uuid: String(bv(p.UUID) ?? ''),
        pvPaths,
        device: null,
        vg: null,
        mounts: [],
        fsType: '',
        swapActive: false,
      };
    });
    const byPath = new Map(devices.map((d) => [d.path, d]));
    for (const lv of logicalVolumes) {
      const dev = lv.blockPath ? byPath.get(lv.blockPath) : null;
      if (dev) {
        lv.device = dev;
        lv.mounts = dev.mounts;
        lv.fsType = dev.idType;
        lv.swapActive = dev.swapActive;
        if (dev.size > 0) lv.size = dev.size;
        dev.lv = lv;
      }
      const vg = volumeGroups.find((v) => v.path === lv.vgPath);
      if (vg) { lv.vg = vg; vg.lvs.push(lv); }
    }
    for (const vg of volumeGroups) {
      const pvPaths = [];
      for (const lv of vg.lvs) {
        for (const pvPath of (lv.pvPaths || [])) {
          if (!pvPaths.includes(pvPath)) pvPaths.push(pvPath);
        }
      }
      vg.pvPaths = pvPaths;
      vg.pvNames = pvPaths.map((pvPath) => {
        const dev = byPath.get(pvPath);
        if (dev) return dev.dev;
        const tail = pvPath.split('/').pop() || pvPath;
        return `/dev/${tail.replace(/_2d/g, '-')}`;
      });
    }
    return { mountMap, devices, volumeGroups, logicalVolumes };
  }
  function storageEmptyDevices(data) {
    return data.devices.filter((d) => d.path && !d.system && !d.readOnly && !d.driveOptical && !d.driveRemovable &&
      !d.lv && !d.mdraidMember && !d.dev.startsWith('/dev/dm-') && !d.dev.startsWith('/dev/md') &&
      d.size >= 1048576 && !d.hasFilesystem && !d.swapActive && !d.idType && !d.idUsage && !d.tableType &&
      d.mounts.length === 0 && d.fstab.length === 0);
  }
  function deviceKind(d) {
    if (d.driveOptical) return 'Optical drive';
    if (d.partNum > 0) return `Partition ${d.partNum}`;
    if (d.dev.startsWith('/dev/dm-')) return 'Logical volume';
    if (d.dev.startsWith('/dev/loop')) return 'Loop device';
    if (d.driveModel || d.idType === '') return 'Disk';
    return 'Block device';
  }
  function renderStorage() {
    const view = $('#view');
    if (state.storage && state.storage.error) {
      view.innerHTML = `<div class="alert danger">${icon('alert')}<div><div class="alert-title">UDisks2 is not available</div><div class="alert-desc">${esc(state.storage.error)}</div></div></div>`;
      return;
    }
    if (!state.storage) { view.innerHTML = loadingHtml('Reading block devices…'); return; }
    const data = flattenStorage(state.storage);
    const drives = new Map();
    for (const d of data.devices) { if (d.driveId) drives.set(d.driveId, d.driveSize); }
    let driveTotal = 0; for (const sz of drives.values()) driveTotal += sz;
    const mounted = data.devices.filter((d) => d.mounts.length).length;
    const swaps = data.devices.filter((d) => d.idType === 'swap').length;
    const rootMount = data.mountMap.get('/');
    const childrenByTable = new Map();
    for (const d of data.devices) {
      if (!d.tablePath) continue;
      const arr = childrenByTable.get(d.tablePath) || [];
      arr.push(d);
      childrenByTable.set(d.tablePath, arr);
    }
    const q = state.storageQuery.trim().toLowerCase();
    const filter = state.storageFilter;
    let devices = data.devices.filter((d) => {
      if (filter === 'mounted' && !d.mounts.length) return false;
      if (filter === 'unmounted' && d.mounts.length) return false;
      if (filter === 'swap' && d.idType !== 'swap') return false;
      if (q) {
        const hay = [d.dev, d.idType, d.idLabel, d.idUUID, d.driveModel, deviceKind(d), d.mounts.join(' '), d.tableType, d.lv ? `${d.lv.vgName}/${d.lv.name}` : '', d.fstab.map((e) => `${e.dir} ${e.type} ${e.opts}`).join(' ')].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    const usageOf = (d) => Math.max(0, ...d.mounts.map((mp) => Number((data.mountMap.get(mp) || {}).pct || 0)));
    devices = devices.slice();
    if (state.storageSort === 'size') devices.sort((a, b) => b.size - a.size || a.dev.localeCompare(b.dev));
    else if (state.storageSort === 'usage') devices.sort((a, b) => usageOf(b) - usageOf(a) || a.dev.localeCompare(b.dev));
    else devices.sort((a, b) => a.dev.localeCompare(b.dev));

    const disabledBtn = (label, reason, iconName) => `<button class="btn outline compact" type="button" disabled title="${esc(reason)}">${icon(iconName)}<span>${esc(label)}</span></button>`;
    const resBtn = (action, target, label, confirmTitle, confirm, confirmOk, opts = {}) => `<button class="btn outline compact${opts.danger ? ' danger' : ''}" type="button" data-res-kind="storage" data-res-target="${esc(target)}" data-res-action="${esc(action)}" data-res-label="${esc(opts.resLabel || label)}" ${confirm ? `data-confirm-title="${esc(confirmTitle)}" data-confirm="${esc(confirm)}" data-confirm-ok="${esc(confirmOk || 'Confirm')}"` : ''}>${icon(opts.icon || 'sliders')}<span>${esc(label)}</span></button>`;

    const vgCards = (data.volumeGroups || []).map((vg) => {
      const pvNames = vg.pvNames || [];
      const canCreate = vg.free >= vg.extent && vg.extent > 0;
      const lvRows = vg.lvs.map((lv) => {
        const mountedLv = lv.mounts.length > 0;
        const busy = mountedLv || lv.swapActive;
        const isXfs = lv.fsType === 'xfs';
        const canGrow = vg.extent > 0 && vg.free >= vg.extent;
        const canShrink = !lv.active && !isXfs && lv.size > vg.extent;
        const growReason = vg.free < vg.extent ? 'No free extents in the volume group' : '';
        let shrinkReason = '';
        if (isXfs) shrinkReason = 'XFS filesystems cannot be shrunk';
        else if (lv.active) shrinkReason = 'Deactivate the logical volume first';
        else if (lv.size <= vg.extent) shrinkReason = 'Logical volume is at minimum size';
        const deactReason = busy ? 'Unmount the filesystem and stop swap first' : '';
        const deleteReason = lv.active ? 'Deactivate the logical volume first' : (busy ? 'Unmount the filesystem and stop swap first' : '');
        const statusBadge = lv.active ? '<span class="badge ok"><span class="dot"></span>active</span>' : '<span class="badge"><span class="dot"></span>inactive</span>';
        const fsInfo = lv.swapActive ? 'swap (active)' : (mountedLv ? `${esc(lv.fsType || 'fs')} · ${esc(lv.mounts.join(', '))}` : (lv.fsType ? esc(lv.fsType) : 'no filesystem'));
        const btns = [];
        btns.push(canGrow
          ? `<button class="btn outline compact" type="button" data-lv-grow="${esc(lv.path)}">${icon('arrowUp')}<span>Grow</span></button>`
          : disabledBtn('Grow', growReason || 'No free extents', 'arrowUp'));
        btns.push(canShrink
          ? `<button class="btn outline compact" type="button" data-lv-shrink="${esc(lv.path)}">${icon('arrowUp')}<span>Shrink</span></button>`
          : disabledBtn('Shrink', shrinkReason || 'Cannot shrink', 'arrowUp'));
        if (lv.active) {
          btns.push(busy
            ? disabledBtn('Deactivate', deactReason, 'stop')
            : resBtn('lvm-deactivate', lv.path, 'Deactivate', `Deactivate logical volume ${lv.name}`, `Deactivate logical volume ${vg.name}/${lv.name}?`, 'Deactivate', { icon: 'stop' }));
        } else {
          btns.push(resBtn('lvm-activate', lv.path, 'Activate', '', '', '', { icon: 'play' }));
        }
        btns.push(deleteReason
          ? disabledBtn('Delete', deleteReason, 'x')
          : resBtn('lvm-delete', lv.path, 'Delete', 'Delete logical volume', `Delete logical volume ${vg.name}/${lv.name}? All data on it will be lost.`, 'Delete', { danger: true, icon: 'x', resLabel: `Delete logical volume ${vg.name}/${lv.name}` }));
        return `<div class="lvm-lv-row">
          <div class="lvm-lv-head">
            <div class="lvm-lv-title"><span class="mono lvm-lv-name">${esc(lv.name)}</span>${statusBadge}<span class="muted small">${fsInfo}</span></div>
            <span class="dev-size">${esc(formatBytes(lv.size))}</span>
          </div>
          <div class="btn-row res-actions">${btns.join('')}</div>
        </div>`;
      }).join('');
      const vgBtns = [];
      vgBtns.push(canCreate
        ? `<button class="btn outline compact" type="button" data-vg-create-lv="${esc(vg.path)}">${icon('plus')}<span>Create logical volume</span></button>`
        : disabledBtn('Create logical volume', 'No free extents in this volume group', 'plus'));
      vgBtns.push(vg.lvs.length
        ? disabledBtn('Delete volume group', 'Delete all logical volumes first', 'x')
        : resBtn('lvm-delete-vg', vg.path, 'Delete volume group', 'Delete volume group', `Delete volume group ${vg.name}?`, 'Delete', { danger: true, icon: 'x', resLabel: `Delete volume group ${vg.name}` }));
      return `<div class="card lvm-card">
        <div class="net-head">
          <div class="net-title">${icon('storage', 'net-icon')}<span class="net-name">${esc(vg.name)}</span><span class="net-type">LVM2 volume group</span></div>
          <span class="dev-size">${esc(formatBytes(vg.size))}</span>
        </div>
        <div class="chip-row">
          <span class="badge ${canCreate ? 'ok' : 'warn'}"><span class="dot"></span>${esc(formatBytes(vg.free))} free</span>
          <span class="badge"><span class="dot"></span>extent ${esc(formatBytes(vg.extent))}</span>
          ${vg.missingPvs ? `<span class="badge danger"><span class="dot"></span>${esc(vg.missingPvs)} missing PV</span>` : ''}
        </div>
        <div class="lvm-pvs"><span class="k">Physical volumes</span><span class="v mono">${pvNames.length ? esc(pvNames.join(', ')) : '—'}</span></div>
        <div class="lvm-lvs">${lvRows || '<div class="muted small">No logical volumes in this group.</div>'}</div>
        <div class="btn-row res-actions lvm-vg-actions">${vgBtns.join('')}</div>
      </div>`;
    }).join('');

    const cards = devices.map((d) => {
      const chips = [];
      if (d.idType) chips.push(`<span class="badge ${d.idType === 'swap' ? (d.swapActive ? 'warn' : '') : (d.mounts.length ? 'ok' : '')}"><span class="dot"></span>${esc(d.idType)}${d.idType === 'swap' && d.swapActive ? ' · active' : ''}</span>`);
      if (d.tableType) chips.push(`<span class="badge"><span class="dot"></span>${esc(d.tableType)} table</span>`);
      if (d.fstab.length) chips.push('<span class="badge"><span class="dot"></span>fstab</span>');
      if (d.lv) chips.push(`<span class="badge"><span class="dot"></span>LV ${esc(d.lv.vgName)}/${esc(d.lv.name)}</span>`);
      if (d.mdraidMember) chips.push('<span class="badge"><span class="dot"></span>MDRAID member</span>');
      if (d.mdraid) chips.push('<span class="badge ok"><span class="dot"></span>MDRAID array</span>');
      if (d.readOnly) chips.push('<span class="badge warn"><span class="dot"></span>read-only</span>');
      if (d.driveRemovable) chips.push('<span class="badge"><span class="dot"></span>removable</span>');
      const mountHtml = d.mounts.map((mp) => {
        const m = data.mountMap.get(mp);
        if (m) {
          return `<div class="dev-mount">
            <div class="mount-top"><span class="mount-path">${esc(mp)}</span><span class="mount-pct">${esc(m.pct)}%</span></div>
            ${meter(m.pct, tone(m.pct))}
            <div class="mount-note">${gibFromBytes(m.used)} / ${gibFromBytes(m.size)} GB used · ${esc(m.pct)}%</div>
          </div>`;
        }
        return `<div class="dev-mount"><div class="mount-top"><span class="mount-path">${esc(mp)}</span><span class="mount-pct">mounted</span></div></div>`;
      }).join('');
      const isSystem = !!d.system;
      const hasFstab = d.fstab.length > 0;
      const children = d.partNum === 0 ? (childrenByTable.get(d.path) || []) : [];
      const childrenBusy = children.some((c) => c.mounts.length > 0 || c.system || c.fstab.length > 0);
      const btns = [];
      const isMounted = d.mounts.length > 0;
      const rootMounted = d.mounts.includes('/');
      if (d.hasFilesystem && d.path) {
        if (isMounted) {
          if (rootMounted) {
            btns.push(disabledBtn('Unmount', 'Cannot unmount the root filesystem', 'stop'));
          } else {
            const sysWarn = isSystem ? ` System mount: unmounting ${d.mounts.join(', ')} may disrupt services until remounted.` : '';
            btns.push(resBtn('unmount', d.path, 'Unmount', 'Unmount filesystem', `Unmount ${d.dev} from ${d.mounts.join(', ')}?${sysWarn} Any open files may prevent this.`, 'Unmount', { icon: 'stop', resLabel: `Unmount ${d.dev}` }));
          }
          if (d.idType === 'ext4' || d.idType === 'xfs') {
            let resizeReason = '';
            if (d.idType === 'xfs' && d.lv && d.lv.vg && d.lv.vg.extent > 0 && d.lv.vg.free < d.lv.vg.extent) {
              resizeReason = 'No free space in the volume group (XFS cannot shrink)';
            }
            if (resizeReason) btns.push(disabledBtn('Resize filesystem', resizeReason, 'sliders'));
            else btns.push(`<button class="btn outline compact" type="button" data-resize-path="${esc(d.path)}">${icon('sliders')}<span>Resize filesystem</span></button>`);
          }
          btns.push(disabledBtn('Label', 'Unmount the filesystem first', 'edit'));
          btns.push(disabledBtn('Format', 'Unmount the filesystem first', 'alert'));
        } else {
          btns.push(`<button class="btn outline compact" type="button" data-mount-path="${esc(d.path)}">${icon('play')}<span>Mount</span></button>`);
          btns.push(resBtn('check', d.path, 'Check', '', '', '', { icon: 'check', resLabel: `Check ${d.dev}` }));
          btns.push(resBtn('repair', d.path, 'Repair', 'Repair filesystem', `Run filesystem repair on ${d.dev}? This can alter filesystem metadata.`, 'Repair', { icon: 'restart', resLabel: `Repair ${d.dev}` }));
          if (d.idType === 'ext4' || d.idType === 'xfs') {
            btns.push(`<button class="btn outline compact" type="button" data-resize-path="${esc(d.path)}">${icon('sliders')}<span>Resize filesystem</span></button>`);
          }
          btns.push(`<button class="btn outline compact" type="button" data-label-path="${esc(d.path)}">${icon('edit')}<span>Label</span></button>`);
          const formatCandidate = !d.readOnly && (d.partNum > 0 || d.lv || d.dev.startsWith('/dev/loop') || d.driveRemovable || (!d.tableType && children.length === 0));
          if (formatCandidate) {
            if (hasFstab) btns.push(disabledBtn('Format', 'Remove fstab entries before formatting', 'alert'));
            else btns.push(`<button class="btn outline compact" type="button" data-format-path="${esc(d.path)}">${icon('alert')}<span>Format</span></button>`);
          }
          if (d.idType && !hasFstab) {
            btns.push(`<button class="btn outline compact" type="button" data-fstab-add="${esc(d.path)}">${icon('edit')}<span>Add to fstab</span></button>`);
          }
        }
      }
      if (!d.hasFilesystem && d.path && !isSystem && !d.readOnly && !d.driveOptical && !d.swapActive && !d.idType && !d.idUsage && !d.mdraidMember && !d.tableType && !d.dev.startsWith('/dev/dm-') && !d.dev.startsWith('/dev/md')) {
        if (hasFstab) btns.push(disabledBtn('Format', 'Remove fstab entries before formatting', 'alert'));
        else btns.push(`<button class="btn outline compact" type="button" data-format-path="${esc(d.path)}">${icon('alert')}<span>Format</span></button>`);
      }
      if (d.idType === 'swap' && d.path) {
        if (d.swapActive) {
          btns.push(resBtn('swap-stop', d.path, 'Stop swap', 'Stop swap space', `Stop swap on ${d.dev}? Running processes using swap may be affected.`, 'Stop swap', { icon: 'stop', resLabel: `Stop swap on ${d.dev}` }));
        } else {
          btns.push(resBtn('swap-start', d.path, 'Start swap', '', '', '', { icon: 'play', resLabel: `Start swap on ${d.dev}` }));
        }
      }
      if (d.partNum === 0 && d.path && d.partitionable && !isSystem && !d.readOnly && !d.driveOptical && d.mounts.length === 0 && !hasFstab) {
        if (!d.tableType) {
          if (!childrenBusy) {
            btns.push(`<button class="btn outline compact" type="button" data-table-path="${esc(d.path)}">${icon('storage')}<span>Partition table</span></button>`);
          }
        } else {
          btns.push(`<button class="btn outline compact" type="button" data-partition-add="${esc(d.path)}">${icon('plus')}<span>Add partition</span></button>`);
        }
      }
      if (d.partNum > 0 && !isSystem && !d.readOnly && d.mounts.length === 0 && d.idType !== 'swap') {
        btns.push(`<button class="btn outline compact" type="button" data-resize-partition-path="${esc(d.path)}">${icon('sliders')}<span>Resize partition</span></button>`);
        if (!hasFstab) {
          btns.push(resBtn('delete-partition', d.path, 'Delete partition', 'Delete partition', `Delete partition ${d.dev}? All data on this partition will be lost.`, 'Delete', { icon: 'x', danger: true, resLabel: `Delete partition ${d.dev}` }));
        }
      }
      if (d.mdraid && d.path) {
        let mdReason = '';
        if (isSystem) mdReason = 'System MDRAID arrays cannot be deleted';
        else if (d.mounts.length) mdReason = 'Unmount the array first';
        else if (d.swapActive) mdReason = 'Stop swap on the array first';
        else if (d.fstab.length) mdReason = 'Remove fstab entries first';
        else if (children.length) mdReason = 'Delete partitions on the array first';
        if (mdReason) btns.push(disabledBtn('Delete MDRAID', mdReason, 'x'));
        else btns.push(resBtn('mdraid-delete', d.path, 'Delete MDRAID', 'Delete MDRAID array', `Delete MDRAID array ${d.dev}? All data on it and array metadata will be erased.`, 'Delete', { danger: true, icon: 'x', resLabel: `Delete MDRAID array ${d.dev}` }));
      }
      const actions = btns.length ? `<div class="btn-row res-actions">${btns.join('')}</div>` : '';
      const fstabHtml = d.fstab.map((e) => {
        const entryActions = isSystem ? '' : `<div class="fstab-actions">
            <button class="btn outline compact" type="button" data-fstab-edit="${esc(d.path)}" data-fstab-dir="${esc(e.dir)}">${icon('edit')}<span>Edit</span></button>
            <button class="btn outline compact" type="button" data-fstab-remove="${esc(d.path)}" data-fstab-dir="${esc(e.dir)}" data-fstab-dev="${esc(d.dev)}">${icon('x')}<span>Remove</span></button>
          </div>`;
        return `<div class="fstab-row">
          <div class="fstab-main"><span class="mount-path mono">${esc(e.dir)}</span><span class="muted small">${esc(e.type)} · ${esc(e.opts)} · ${esc(e.fsname)} · freq ${esc(e.freq)} · pass ${esc(e.passno)}</span></div>
          ${entryActions}
        </div>`;
      }).join('');
      const fstabSection = fstabHtml ? `<div class="fstab-list"><div class="fstab-head">fstab entries</div>${fstabHtml}</div>` : '';
      return `<div class="card dev-card">
        <div class="net-head">
          <div class="net-title">${icon('storage', 'net-icon')}<span class="net-name mono">${esc(d.dev)}</span><span class="net-type">${esc(deviceKind(d))}</span></div>
          <span class="dev-size">${esc(formatBytes(d.size))}</span>
        </div>
        <div class="chip-row">${chips.join('') || '<span class="badge"><span class="dot"></span>no filesystem</span>'}</div>
        ${actions}
        ${mountHtml}
        ${fstabSection}
        <div class="net-kv"><span class="k">Format</span><span class="v">${esc(d.idType || '—')}${d.idLabel ? ` · label “${esc(d.idLabel)}”` : ''}</span></div>
        ${d.lv ? `<div class="net-kv"><span class="k">LVM</span><span class="v">${esc(d.lv.vgName)}/${esc(d.lv.name)} · ${d.lv.active ? 'active' : 'inactive'} · ${esc(d.lv.layout || 'linear')}</span></div>` : ''}
        ${d.idUUID ? `<div class="net-kv"><span class="k">UUID</span><span class="v mono">${esc(d.idUUID)}</span></div>` : ''}
        ${d.driveModel ? `<div class="net-kv"><span class="k">Drive</span><span class="v">${esc(d.driveModel)}</span></div>` : ''}
      </div>`;
    }).join('');
    view.innerHTML = `
      <div class="storage-page">
        <div class="toolbar">
          <div class="filters-row" style="flex:1 1 auto">
            <label class="search">${icon('search')}<input id="storage-search" type="search" autocomplete="off" spellcheck="false" placeholder="Filter block devices" aria-label="Filter block devices"></label>
            <label class="filter-group"><span class="filter-label">Show</span>
              <select id="storage-filter" class="select" aria-label="Filter block devices">
                <option value="all">All devices</option>
                <option value="mounted">Mounted</option>
                <option value="unmounted">Unmounted</option>
                <option value="swap">Swap</option>
              </select>
            </label>
            <label class="filter-group"><span class="filter-label">Sort</span>
              <select id="storage-sort" class="select" aria-label="Sort block devices">
                <option value="name">Name A–Z</option>
                <option value="size">Largest first</option>
                <option value="usage">Highest usage</option>
              </select>
            </label>
          </div>
          <div class="storage-create-wrap">
            <button class="btn compact" type="button" id="storage-create-btn" aria-haspopup="menu" aria-expanded="false">${icon('plus')}<span>Create storage</span></button>
            <div class="storage-create-menu" id="storage-create-menu" role="menu" hidden>
              <div class="storage-menu-head">Local storage</div>
              <button type="button" role="menuitem" data-storage-create="lvm-vg">${icon('storage')}<span>Create LVM2 volume group</span></button>
              <button type="button" role="menuitem" data-storage-create="mdraid">${icon('storage')}<span>Create MDRAID device</span></button>
              <div class="storage-menu-sep"></div>
              <div class="storage-menu-note">Tip: unformatted disks also get a direct <b>Format</b> action in their card.</div>
            </div>
          </div>
        </div>
        <div class="stat-grid net-summary">
          <div class="card stat">
            <div class="stat-label">Block devices</div>
            <div class="stat-value">${esc(data.devices.length)}${(q || filter !== 'all') ? `<span class="muted" style="font-size:14px;font-weight:500"> · ${esc(devices.length)} shown</span>` : ''}</div>
            <div class="stat-note">${esc(mounted)} mounted · ${esc(swaps)} swap${data.volumeGroups.length ? ` · ${esc(data.volumeGroups.length)} VG / ${esc(data.logicalVolumes.length)} LV` : ''}</div>
          </div>
          <div class="card stat">
            <div class="stat-label">Drives</div>
            <div class="stat-value">${esc(drives.size)}</div>
            <div class="stat-note">${esc(formatBytes(driveTotal))} total capacity</div>
          </div>
          <div class="card stat">
            <div class="stat-label">Root filesystem</div>
            <div class="stat-value">${rootMount ? esc(rootMount.pct) + '%' : '—'}</div>
            ${rootMount ? meter(rootMount.pct, tone(rootMount.pct)) : meter(0)}
            <div class="stat-note">${rootMount ? `${gibFromBytes(rootMount.used)} / ${gibFromBytes(rootMount.size)} GB used` : 'No root mount reported'}</div>
          </div>
        </div>
        ${vgCards ? `<div class="lvm-section"><div class="fstab-head">LVM2 volume groups</div><div class="lvm-grid">${vgCards}</div></div>` : ''}
        <div class="net-grid">${cards || '<div class="card empty-card">No block devices match the current filters.</div>'}</div>
      </div>`;
    const filterSel = $('#storage-filter');
    if (filterSel) filterSel.value = state.storageFilter;
    const sortSel = $('#storage-sort');
    if (sortSel) sortSel.value = state.storageSort;
    const search = $('#storage-search');
    if (search) {
      search.value = state.storageQuery;
      search.addEventListener('input', () => {
        state.storageQuery = search.value;
        renderStorage();
        const el = $('#storage-search');
        if (el) { el.focus(); try { el.setSelectionRange(el.value.length, el.value.length); } catch (_) {} }
      });
    }
    if (filterSel) filterSel.addEventListener('change', () => { state.storageFilter = filterSel.value; renderStorage(); });
    if (sortSel) sortSel.addEventListener('change', () => { state.storageSort = sortSel.value; renderStorage(); });
    const createBtn = $('#storage-create-btn');
    const createMenu = $('#storage-create-menu');
    if (createBtn && createMenu) {
      createBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const willOpen = createMenu.hidden;
        closeStorageCreateMenu();
        createMenu.hidden = !willOpen;
        createBtn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
      });
      createMenu.addEventListener('click', (e) => e.stopPropagation());
      createMenu.querySelectorAll('[data-storage-create]').forEach((btn) => {
        btn.addEventListener('click', () => {
          closeStorageCreateMenu();
          if (btn.dataset.storageCreate === 'lvm-vg') openLvmVgModal();
          else if (btn.dataset.storageCreate === 'mdraid') openMdraidCreateModal();
        });
      });
    }
    view.querySelectorAll('[data-label-path]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const dev = flattenStorage(state.storage).devices.find((d) => d.path === btn.dataset.labelPath);
        if (dev) openLabelModal(dev);
      });
    });
    view.querySelectorAll('[data-mount-path]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const dev = flattenStorage(state.storage).devices.find((d) => d.path === btn.dataset.mountPath);
        if (dev) openMountModal(dev);
      });
    });
    view.querySelectorAll('[data-format-path]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const dev = flattenStorage(state.storage).devices.find((d) => d.path === btn.dataset.formatPath);
        if (dev) openFormatModal(dev);
      });
    });
    view.querySelectorAll('[data-resize-path]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const dev = flattenStorage(state.storage).devices.find((d) => d.path === btn.dataset.resizePath);
        if (dev) openResizeModal(dev);
      });
    });
    view.querySelectorAll('[data-fstab-add]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const dev = flattenStorage(state.storage).devices.find((d) => d.path === btn.dataset.fstabAdd);
        if (dev) openFstabModal(dev, null);
      });
    });
    view.querySelectorAll('[data-fstab-edit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const dev = flattenStorage(state.storage).devices.find((d) => d.path === btn.dataset.fstabEdit);
        if (!dev) return;
        const entry = dev.fstab.find((e) => e.dir === btn.dataset.fstabDir);
        if (entry) openFstabModal(dev, entry);
      });
    });
    view.querySelectorAll('[data-fstab-remove]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (state.busyAction) return;
        const path = btn.dataset.fstabRemove;
        const dir = btn.dataset.fstabDir;
        const devName = btn.dataset.fstabDev || path;
        const ok = await confirmAction('Remove fstab entry', `Remove the fstab entry mounting ${devName} at ${dir}?`, 'Remove');
        if (!ok) return;
        doResourceAction('storage', path, 'remove-fstab', `Remove fstab entry ${dir}`, { fstab_old_dir: dir });
      });
    });
    view.querySelectorAll('[data-table-path]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const dev = flattenStorage(state.storage).devices.find((d) => d.path === btn.dataset.tablePath);
        if (dev) openTableModal(dev);
      });
    });
    view.querySelectorAll('[data-partition-add]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const dev = flattenStorage(state.storage).devices.find((d) => d.path === btn.dataset.partitionAdd);
        if (dev) openPartitionModal(dev);
      });
    });
    view.querySelectorAll('[data-resize-partition-path]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const dev = flattenStorage(state.storage).devices.find((d) => d.path === btn.dataset.resizePartitionPath);
        if (dev) openResizePartitionModal(dev);
      });
    });
    view.querySelectorAll('[data-lv-grow]').forEach((btn) => btn.addEventListener('click', () => openLvmResizeModal(btn.dataset.lvGrow, 'grow')));
    view.querySelectorAll('[data-lv-shrink]').forEach((btn) => btn.addEventListener('click', () => openLvmResizeModal(btn.dataset.lvShrink, 'shrink')));
    view.querySelectorAll('[data-vg-create-lv]').forEach((btn) => btn.addEventListener('click', () => openLvmCreateModal(btn.dataset.vgCreateLv)));
    bindResourceButtons(view);
  }

  /* ------------------------------------------------------------------- files */
  function filesTabsHtml(active, note = '') {
    const backup = state.backup;
    const backupAvailable = !!(backup && backup.available && !backup.error);
    const backupDisabled = !!(backup && !backupAvailable);
    const backupReason = backup
      ? (backup.error || backup.reason || (backup.available ? 'Restic backup repositories' : 'restic is not installed on this host'))
      : 'Checking restic availability…';
    return `<div class="files-tabs-row">
      <div class="seg" role="tablist" aria-label="Files, Shares and Backup">
        <button type="button" role="tab" data-files-tab="files" aria-selected="${active === 'files' ? 'true' : 'false'}" class="${active === 'files' ? 'active' : ''}">${icon('folder')}<span>Files</span></button>
        <button type="button" role="tab" data-files-tab="shares" aria-selected="${active === 'shares' ? 'true' : 'false'}" class="${active === 'shares' ? 'active' : ''}">${icon('share')}<span>Shares</span></button>
        <button type="button" role="tab" data-files-tab="backup" aria-selected="${active === 'backup' ? 'true' : 'false'}" class="${active === 'backup' ? 'active' : ''}" ${backupDisabled ? 'disabled' : ''} title="${esc(backupReason)}">${icon('snapshot')}<span>Backup &amp; Recovery</span></button>
      </div>
      <span class="files-tabs-note">${esc(note)}</span>
    </div>`;
  }

  function bindFilesTabs(root) {
    root.querySelectorAll('[data-files-tab]').forEach((btn) => {
      if (btn.disabled) return;
      btn.addEventListener('click', () => switchFilesTab(btn.dataset.filesTab));
    });
  }

  async function switchFilesTab(tab) {
    if (tab !== 'files' && tab !== 'shares' && tab !== 'backup') return;
    if (state.filesTab === tab) return;
    state.filesTab = tab;
    if (tab === 'shares' && !state.shares && state.admin) await loadShares();
    if (tab === 'backup' && state.admin) {
      await loadBackup();
      if (state.backup && state.backup.available && state.backupSelected) {
        state.backupSnapshots = null;
        state.backupSnapshotsRepo = '';
        state.backupSnapshotsError = '';
        await loadBackupSnapshots(state.backupSelected);
      }
      await loadBackupLogs();
    }
    if (tab === 'files' && !state.files && state.admin) await loadFiles(state.filesPath || '');
    renderFiles();
  }

  function shareServiceAvailable(s, id) {
    const info = s && s.services ? s.services[id] : null;
    return !!(info && info.installed && info.active);
  }

  function shareServiceBadge(info) {
    if (!info) return '<span class="badge">Unknown</span>';
    if (!info.installed) return '<span class="badge danger"><span class="dot"></span>Not installed</span>';
    if (!info.active) return '<span class="badge warn"><span class="dot"></span>Not running</span>';
    return '<span class="badge ok"><span class="dot"></span>Running</span>';
  }

  function renderSmbPanel(s) {
    const data = s.smb || {};
    const shares = Array.isArray(data.shares) ? data.shares : [];
    const users = Array.isArray(data.users) ? data.users : [];
    const shareRows = shares.map((sh) => {
      const mode = sh.mode === 'ro' ? 'ro' : 'rw';
      const access = mode === 'ro' ? 'Read-only' : 'Read-write';
      const target = `smb:${sh.name}`;
      const shUsers = Array.isArray(sh.users) ? sh.users : (sh.user ? [sh.user] : []);
      const shGroups = Array.isArray(sh.groups) ? sh.groups : [];
      const principals = [];
      for (const u of shUsers) principals.push(`<span class="badge">${esc(u)}</span>`);
      for (const g of shGroups) principals.push(`<span class="badge">@${esc(g)}</span>`);
      const allowedHtml = principals.length ? `<div class="share-principals">${principals.join('')}</div>` : '<span class="badge warn"><span class="dot"></span>All Samba users</span>';
      return `<tr>
        <td><div class="user-real">${esc(sh.name)}</div><div class="share-sub mono">${esc(sh.path)}</div></td>
        <td><span class="badge ${mode === 'rw' ? 'ok' : ''}"><span class="dot"></span>${access}</span></td>
        <td>${allowedHtml}</td>
        <td><div class="share-comment">${esc(sh.comment || '—')}</div></td>
        <td class="cell-actions"><div class="conn-actions">
          <button class="btn outline compact" type="button" data-smb-share-edit="${esc(sh.name)}">${icon('edit')}<span>Edit</span></button>
          <button class="btn outline compact danger" type="button" data-res-kind="share" data-res-target="${esc(target)}" data-res-action="delete" data-res-label="${esc(`Remove SMB share ${sh.name}`)}" data-confirm-title="Remove SMB share" data-confirm="${esc(`Remove SMB share ${sh.name}? Samba will reload without this share.`)}" data-confirm-ok="Remove">${icon('x')}<span>Remove</span></button>
        </div></td>
      </tr>`;
    }).join('');
    const userRows = users.map((u) => {
      const used = shares.some((sh) => Array.isArray(sh.users) ? sh.users.includes(u) : sh.user === u);
      const target = `smb-user:${u}`;
      return `<tr>
        <td class="mono">${esc(u)}</td>
        <td class="muted small">${used ? 'Used by an SMB share' : 'Password set'}</td>
        <td class="cell-actions"><div class="conn-actions">
          <button class="btn outline compact danger" type="button" data-res-kind="share" data-res-target="${esc(target)}" data-res-action="delete" data-res-label="${esc(`Remove Samba user ${u}`)}" data-confirm-title="Remove Samba user" data-confirm="${esc(`Remove the Samba password entry for ${u}?`)}" data-confirm-ok="Remove" ${used ? 'disabled title="Used by an SMB share"' : ''}>${icon('x')}<span>Remove</span></button>
        </div></td>
      </tr>`;
    }).join('');
    return `<div class="card table-card share-panel">
        <div class="share-panel-head">
          <div class="card-head">
            <div class="card-title">SMB shares</div>
            <div class="card-sub">Samba (${esc((s.services.smb || {}).unit || 'smb.service')}) · ${shares.length} configured · SELinux and firewalld auto-configured</div>
          </div>
          <div class="share-panel-actions">
            <button class="btn outline compact" type="button" data-shares-refresh>${icon('refresh')}<span>Refresh</span></button>
            <button class="btn compact" type="button" id="smb-share-add">${icon('plus')}<span>Add SMB share</span></button>
          </div>
        </div>
        <div class="svc-table-wrap"><table class="svc-table share-table">
          <thead><tr><th style="width:27%">Share</th><th style="width:12%">Access</th><th style="width:24%">Allowed users / groups</th><th>Description</th><th style="width:190px;text-align:right">Actions</th></tr></thead>
          <tbody>${shareRows || '<tr><td colspan="5" class="svc-empty">No SMB shares. Add a Samba user, then use “Add SMB share”.</td></tr>'}</tbody>
        </table></div>
      </div>
      <div class="card table-card share-panel">
        <div class="share-panel-head">
          <div class="card-head">
            <div class="card-title">Samba users</div>
            <div class="card-sub">${users.length} password ${users.length === 1 ? 'entry' : 'entries'} · authenticated shares need a Samba user</div>
          </div>
          <div class="share-panel-actions">
            <button class="btn outline compact" type="button" id="smb-user-add">${icon('plus')}<span>Add SMB user</span></button>
          </div>
        </div>
        <div class="svc-table-wrap"><table class="svc-table share-table">
          <thead><tr><th>User</th><th style="width:220px">Status</th><th style="width:160px;text-align:right">Actions</th></tr></thead>
          <tbody>${userRows || '<tr><td colspan="3" class="svc-empty">No Samba users. Add one before creating an SMB share.</td></tr>'}</tbody>
        </table></div>
      </div>`;
  }

  function renderNfsPanel(s) {
    const data = s.nfs || {};
    const shares = Array.isArray(data.shares) ? data.shares : [];
    const rows = shares.map((sh) => {
      const mode = sh.mode === 'ro' ? 'ro' : 'rw';
      const access = mode === 'ro' ? 'Read-only' : 'Read-write';
      const target = `nfs:${sh.path}`;
      return `<tr>
        <td><div class="mono share-mono">${esc(sh.path)}</div></td>
        <td class="mono small">${esc(sh.clients)}</td>
        <td><span class="badge ${mode === 'rw' ? 'ok' : ''}"><span class="dot"></span>${access}</span></td>
        <td class="mono small">${esc(sh.options || `${mode},sync,no_subtree_check`)}</td>
        <td class="cell-actions"><div class="conn-actions">
          <button class="btn outline compact" type="button" data-nfs-share-edit="${esc(sh.path)}">${icon('edit')}<span>Edit</span></button>
          <button class="btn outline compact danger" type="button" data-res-kind="share" data-res-target="${esc(target)}" data-res-action="delete" data-res-label="${esc(`Remove NFS export ${sh.path}`)}" data-confirm-title="Remove NFS export" data-confirm="${esc(`Remove NFS export ${sh.path}? Active clients may lose access.`)}" data-confirm-ok="Remove">${icon('x')}<span>Remove</span></button>
        </div></td>
      </tr>`;
    }).join('');
    return `<div class="card table-card share-panel">
      <div class="share-panel-head">
        <div class="card-head">
          <div class="card-title">NFS exports</div>
          <div class="card-sub">NFS (${esc((s.services.nfs || {}).unit || 'nfs-server.service')}) · ${shares.length} configured · SELinux and firewalld auto-configured</div>
        </div>
        <div class="share-panel-actions">
          <button class="btn outline compact" type="button" data-shares-refresh>${icon('refresh')}<span>Refresh</span></button>
          <button class="btn compact" type="button" id="nfs-share-add">${icon('plus')}<span>Add NFS export</span></button>
        </div>
      </div>
      <div class="svc-table-wrap"><table class="svc-table share-table">
        <thead><tr><th style="width:29%">Path</th><th style="width:18%">Clients</th><th style="width:14%">Access</th><th>Options</th><th style="width:200px;text-align:right">Actions</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="5" class="svc-empty">No NFS exports. Use “Add NFS export” to share a directory.</td></tr>'}</tbody>
      </table></div>
    </div>`;
  }

  function renderIscsiPanel(s) {
    const data = s.iscsi || {};
    const targets = Array.isArray(data.targets) ? data.targets : [];
    const rows = targets.map((t) => {
      const storeKind = t.type === 'block' ? 'block' : 'fileio';
      const size = Number(t.size_bytes || 0) > 0 ? formatBytes(Number(t.size_bytes)) : '—';
      const access = t.initiator
        ? `<span class="mono small share-mono">${esc(t.initiator)}</span>`
        : '<span class="badge warn"><span class="dot"></span>Any initiator</span><div class="share-sub">generate_node_acls</div>';
      const target = `iscsi:${t.iqn}`;
      return `<tr>
        <td><div class="mono share-mono">${esc(t.iqn)}</div><div class="share-sub">LUN 0 · portal ${esc(t.portal || '0.0.0.0:3260')}${t.comment ? ` · ${esc(t.comment)}` : ''}</div></td>
        <td><div class="mono small">${esc(storeKind)}/${esc(t.backstore)}</div><div class="share-sub mono">${esc(t.path || '—')}</div></td>
        <td class="small">${esc(size)}</td>
        <td>${access}</td>
        <td class="cell-actions"><div class="conn-actions">
          <button class="btn outline compact danger" type="button" data-res-kind="share" data-res-target="${esc(target)}" data-res-action="delete" data-res-label="${esc(`Remove iSCSI target ${t.iqn}`)}" data-confirm-title="Remove iSCSI target" data-confirm="${esc(`Remove iSCSI target ${t.iqn} and its ${storeKind} backstore${t.type === 'file' ? ' (backing file is deleted)' : ''}?`)}" data-confirm-ok="Remove">${icon('x')}<span>Remove</span></button>
        </div></td>
      </tr>`;
    }).join('');
    return `<div class="card table-card share-panel">
      <div class="share-panel-head">
        <div class="card-head">
          <div class="card-title">iSCSI targets</div>
          <div class="card-sub">LIO (${esc((s.services.iscsi || {}).unit || 'target.service')}) · ${targets.length} configured · firewalld iscsi-target auto-configured</div>
        </div>
        <div class="share-panel-actions">
          <button class="btn outline compact" type="button" data-shares-refresh>${icon('refresh')}<span>Refresh</span></button>
          <button class="btn compact" type="button" id="iscsi-share-add">${icon('plus')}<span>Add iSCSI target</span></button>
        </div>
      </div>
      <div class="svc-table-wrap"><table class="svc-table share-table">
        <thead><tr><th style="width:28%">Target IQN</th><th style="width:30%">Backstore</th><th style="width:8%">Size</th><th style="width:18%">Access</th><th style="width:16%;text-align:right">Actions</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="5" class="svc-empty">No iSCSI targets. Use “Add iSCSI target” to export a file image or block device.</td></tr>'}</tbody>
      </table></div>
    </div>`;
  }

  function bindSharesEvents(root) {
    bindFilesTabs(root);
    root.querySelectorAll('[data-shares-refresh]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        await loadShares();
        renderFiles();
      });
    });
    root.querySelectorAll('[data-share-proto]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.disabled) return;
        state.shareProto = btn.dataset.shareProto;
        renderFiles();
      });
    });
    const smbAdd = root.querySelector('#smb-share-add');
    if (smbAdd) smbAdd.addEventListener('click', () => openSmbShareModal(null));
    root.querySelectorAll('[data-smb-share-edit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const shares = (state.shares && state.shares.smb && state.shares.smb.shares) || [];
        const share = shares.find((item) => item.name === btn.dataset.smbShareEdit);
        if (share) openSmbShareModal(share);
      });
    });
    const smbUserAdd = root.querySelector('#smb-user-add');
    if (smbUserAdd) smbUserAdd.addEventListener('click', openSmbUserModal);
    const nfsAdd = root.querySelector('#nfs-share-add');
    if (nfsAdd) nfsAdd.addEventListener('click', () => openNfsShareModal(null));
    root.querySelectorAll('[data-nfs-share-edit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const shares = (state.shares && state.shares.nfs && state.shares.nfs.shares) || [];
        const share = shares.find((item) => item.path === btn.dataset.nfsShareEdit);
        if (share) openNfsShareModal(share);
      });
    });
    const iscsiAdd = root.querySelector('#iscsi-share-add');
    if (iscsiAdd) iscsiAdd.addEventListener('click', openIscsiTargetModal);
    bindResourceButtons(root);
  }

  function renderShares(view) {
    const tabs = filesTabsHtml('shares', 'Shares activate only when the protocol service is installed and running');
    const s = state.shares;
    if (!s) {
      view.innerHTML = `<div class="files-page">${tabs}<div class="shares-scroll"><div class="shares-loading">${loadingHtml('Reading share configuration…')}</div></div></div>`;
      bindFilesTabs(view);
      return;
    }
    if (s.error) {
      view.innerHTML = `<div class="files-page">${tabs}<div class="shares-scroll"><div class="alert danger">${icon('alert')}<div><div class="alert-title">Could not read shares</div><div class="alert-desc">${esc(s.error)}</div></div></div><div class="share-panel-actions"><button class="btn outline compact" type="button" data-shares-refresh>${icon('refresh')}<span>Retry</span></button></div></div></div>`;
      bindFilesTabs(view);
      view.querySelectorAll('[data-shares-refresh]').forEach((btn) => btn.addEventListener('click', async () => { await loadShares(); renderFiles(); }));
      return;
    }
    const services = s.services || {};
    const protos = [
      { id: 'smb', title: 'SMB / CIFS', sub: 'Samba · smb.service', protoIcon: 'files' },
      { id: 'nfs', title: 'NFS', sub: 'nfs-server.service', protoIcon: 'network' },
      { id: 'iscsi', title: 'iSCSI', sub: 'targetcli · target.service', protoIcon: 'storage' },
    ];
    let selected = state.shareProto;
    if (!protos.some((p) => p.id === selected && shareServiceAvailable(s, p.id))) {
      const first = protos.find((p) => shareServiceAvailable(s, p.id));
      selected = first ? first.id : '';
      state.shareProto = selected;
    }
    const cards = protos.map((p) => {
      const info = services[p.id] || {};
      const available = shareServiceAvailable(s, p.id);
      const status = !info.installed ? 'Not installed' : (!info.active ? 'Not running' : 'Running');
      const badgeClass = available ? 'ok' : (info.installed ? 'warn' : 'danger');
      return `<button class="share-proto${selected === p.id ? ' active' : ''}" type="button" data-share-proto="${p.id}" ${available ? '' : 'disabled'} aria-pressed="${selected === p.id ? 'true' : 'false'}" title="${esc(info.reason || (available ? 'Available' : status))}">
        <span class="share-proto-icon">${icon(p.protoIcon)}</span>
        <span class="share-proto-body">
          <span class="share-proto-title">${esc(p.title)}</span>
          <span class="share-proto-sub">${esc(p.sub)}</span>
          <span class="badge ${badgeClass}"><span class="dot"></span>${esc(status)}</span>
        </span>
      </button>`;
    }).join('');
    let panel = '';
    if (!selected) {
      const items = protos.map((p) => {
        const info = services[p.id] || {};
        return `<li><span class="mono">${esc(info.unit || p.id)}</span> — ${esc(!info.installed ? 'not installed' : (!info.active ? 'service not running' : 'running'))}</li>`;
      }).join('');
      panel = `<div class="card share-unavailable">
        <div class="card-title">No share service is ready</div>
        <p>Shares stay disabled until a protocol server is both installed on this node and running. BloodCP configures SELinux and firewalld automatically when a share is created.</p>
        <ul class="share-service-list">${items}</ul>
      </div>`;
    } else if (selected === 'smb') {
      panel = renderSmbPanel(s);
    } else if (selected === 'nfs') {
      panel = renderNfsPanel(s);
    } else {
      panel = renderIscsiPanel(s);
    }
    view.innerHTML = `<div class="files-page">${tabs}<div class="shares-scroll"><div class="share-protos">${cards}</div>${panel}</div></div>`;
    bindSharesEvents(view);
  }

  function backupRepoById(repoId) {
    const repos = state.backup && Array.isArray(state.backup.repositories) ? state.backup.repositories : [];
    return repos.find((r) => r.id === repoId) || null;
  }

  function syncBackupAddFields() {
    const type = ($('#backup-add-type') || {}).value || 'local';
    const sections = [['local', '#backup-add-local-fields'], ['sftp', '#backup-add-sftp-fields'], ['s3', '#backup-add-s3-fields']];
    sections.forEach(([kind, sel]) => {
      const wrap = $(sel);
      if (!wrap) return;
      const show = kind === type;
      wrap.hidden = !show;
      wrap.querySelectorAll('input, select').forEach((el) => { el.disabled = !show; });
    });
    const hint = $('#backup-add-hint');
    if (hint) {
      hint.innerHTML = type === 'sftp'
        ? 'Initializes a new Restic repository on the SFTP host (the remote directory is created by Restic). The repository passphrase is generated by BloodCP and stored root-only in <code>/var/lib/bloodcp/backup/keys</code>. SFTP uses batch SSH with <code>accept-new</code> host-key checking.'
        : type === 's3'
          ? 'Initializes a new Restic repository in the existing S3 bucket. The random repository passphrase is stored root-only in <code>/var/lib/bloodcp/backup/keys</code>; access keys are stored root-only in <code>/var/lib/bloodcp/backup/credentials</code> and never returned by the API.'
          : 'Initializes a new Restic repository at an empty or nonexistent local directory. The random passphrase is stored root-only in <code>/var/lib/bloodcp/backup/keys</code>; the repository path cannot be inside system directories. Removing the registration later keeps repository files on disk.';
    }
  }
  function closeBackupAddModal() {
    const modal = $('#backup-add-repo-modal');
    if (modal) modal.hidden = true;
    const err = $('#backup-add-error');
    if (err) err.textContent = '';
  }
  function openBackupAddModal() {
    const form = $('#backup-add-repo-form');
    if (form) form.reset();
    const err = $('#backup-add-error');
    if (err) err.textContent = '';
    syncBackupAddFields();
    const modal = $('#backup-add-repo-modal');
    if (modal) modal.hidden = false;
    setTimeout(() => { const el = $('#backup-add-name'); if (el) el.focus(); }, 0);
  }
  function onBackupAddSubmit(e) {
    e.preventDefault();
    const err = $('#backup-add-error');
    if (err) err.textContent = '';
    const name = $('#backup-add-name').value.trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,63}$/.test(name)) {
      if (err) err.textContent = 'Repository name must be 1-64 letters, digits, spaces, dots, underscores or dashes and start with a letter or digit.';
      return;
    }
    const type = $('#backup-add-type').value || 'local';
    const extra = { backup_name: name, backup_repo_type: type };
    if (type === 'local') {
      const path = $('#backup-add-path').value.trim();
      if (!path.startsWith('/') || path === '/' || path.length > 512 || /[\x00-\x1f\x7f]/.test(path)) {
        if (err) err.textContent = 'Repository path must be an absolute directory path other than /.';
        return;
      }
      extra.backup_path = path;
    } else if (type === 'sftp') {
      const user = $('#backup-add-sftp-user').value.trim();
      const host = $('#backup-add-sftp-host').value.trim();
      const port = Number($('#backup-add-sftp-port').value);
      const rpath = $('#backup-add-sftp-path').value.trim();
      const keyPath = $('#backup-add-ssh-key').value.trim();
      if (!/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$/.test(user)) { if (err) err.textContent = 'SFTP user is required and may contain letters, digits, dots, underscores or dashes.'; return; }
      if (!host || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,252}$/.test(host)) { if (err) err.textContent = 'SFTP host must be a hostname or IPv4 address.'; return; }
      if (!Number.isInteger(port) || port < 1 || port > 65535) { if (err) err.textContent = 'SFTP port must be between 1 and 65535.'; return; }
      if (!rpath.startsWith('/') || rpath.length > 512 || /[\x00-\x20\x7f]/.test(rpath)) { if (err) err.textContent = 'SFTP path must be an absolute path without spaces or control characters.'; return; }
      if (keyPath && (!keyPath.startsWith('/') || keyPath.length > 512 || /[\x00-\x1f\x7f]/.test(keyPath))) { if (err) err.textContent = 'SSH key path must be an absolute printable path.'; return; }
      Object.assign(extra, {
        backup_sftp_user: user, backup_sftp_host: host, backup_sftp_port: String(port),
        backup_sftp_path: rpath, backup_ssh_key_path: keyPath,
      });
    } else {
      const endpoint = $('#backup-add-s3-endpoint').value.trim();
      const bucket = $('#backup-add-s3-bucket').value.trim();
      const prefix = $('#backup-add-s3-prefix').value.trim();
      const region = $('#backup-add-s3-region').value.trim();
      const lookup = $('#backup-add-s3-lookup').value;
      const access = $('#backup-add-access-key').value.trim();
      const secret = $('#backup-add-secret-key').value.trim();
      const token = $('#backup-add-session-token').value.trim();
      const insecure = $('#backup-add-insecure-tls').checked;
      if (!bucket || !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)) { if (err) err.textContent = 'S3 bucket must be 3-63 lowercase letters, digits, dots or dashes.'; return; }
      if (!access) { if (err) err.textContent = 'S3 access key ID is required.'; return; }
      if (!secret) { if (err) err.textContent = 'S3 secret access key is required.'; return; }
      if (endpoint && !/^https?:\/\/[^\s/]+$/.test(endpoint)) { if (err) err.textContent = 'S3 endpoint must look like https://host[:port] or be blank for Amazon S3.'; return; }
      Object.assign(extra, {
        backup_s3_endpoint: endpoint, backup_s3_bucket: bucket, backup_s3_prefix: prefix,
        backup_s3_region: region || 'us-east-1', backup_s3_bucket_lookup: lookup,
        backup_s3_insecure_tls: insecure ? '1' : '0',
        backup_access_key: access, backup_secret_key: secret, backup_session_token: token,
      });
    }
    closeBackupAddModal();
    doResourceAction('backup', 'backup', 'create', `Add backup repository ${name}`, extra);
  }

  function closeBackupRunModal() {
    const modal = $('#backup-run-modal');
    if (modal) modal.hidden = true;
    const err = $('#backup-run-error');
    if (err) err.textContent = '';
  }
  function openBackupRunModal(repoId) {
    const repo = backupRepoById(repoId);
    if (!repo) return;
    const form = $('#backup-run-form');
    if (form) form.reset();
    $('#backup-run-repo').value = repo.id;
    $('#backup-run-title').textContent = `Back up with ${repo.name}`;
    $('#backup-run-sub').textContent = `Destination: ${repo.path}`;
    const err = $('#backup-run-error');
    if (err) err.textContent = '';
    const modal = $('#backup-run-modal');
    if (modal) modal.hidden = false;
    setTimeout(() => { const el = $('#backup-run-paths'); if (el) el.focus(); }, 0);
  }
  function onBackupRunSubmit(e) {
    e.preventDefault();
    const err = $('#backup-run-error');
    if (err) err.textContent = '';
    const repoId = $('#backup-run-repo').value.trim();
    const rawPaths = $('#backup-run-paths').value || '';
    const paths = rawPaths.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    if (!repoId || !paths.length) {
      if (err) err.textContent = 'Enter at least one absolute source path.';
      return;
    }
    if (paths.length > 16) {
      if (err) err.textContent = 'At most 16 source paths are allowed per backup.';
      return;
    }
    for (const p of paths) {
      if (!p.startsWith('/') || p === '/' || p.length > 512 || /[\x00-\x1f\x7f]/.test(p)) {
        if (err) err.textContent = `Invalid source path: ${p}. Use absolute paths other than /, one per line.`;
        return;
      }
    }
    const tag = $('#backup-run-tag').value.trim();
    if (tag && !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(tag)) {
      if (err) err.textContent = 'Tag must be 1-64 letters, digits, dots, underscores or dashes.';
      return;
    }
    const name = (backupRepoById(repoId) || {}).name || repoId;
    closeBackupRunModal();
    doResourceAction('backup', `backup:${repoId}`, 'backup', `Back up with ${name}`, {
      backup_paths: paths.join('\n'), backup_tag: tag,
    });
  }

  function syncBackupRuleScheduleFields() {
    const kind = ($('#backup-rule-schedule-kind') || {}).value || 'manual';
    const interval = kind === 'interval';
    const daily = kind === 'daily';
    const everyWrap = $('#backup-rule-interval-wrap');
    const unitWrap = $('#backup-rule-unit-wrap');
    const timeWrap = $('#backup-rule-time-wrap');
    const every = $('#backup-rule-schedule-every');
    const unit = $('#backup-rule-schedule-unit');
    const time = $('#backup-rule-schedule-time');
    if (everyWrap) everyWrap.hidden = !interval;
    if (unitWrap) unitWrap.hidden = !interval;
    if (timeWrap) timeWrap.hidden = !daily;
    if (every) every.disabled = !interval;
    if (unit) unit.disabled = !interval;
    if (time) time.disabled = !daily;
  }
  function closeBackupRuleModal() {
    const modal = $('#backup-rule-modal');
    if (modal) modal.hidden = true;
    const err = $('#backup-rule-error');
    if (err) err.textContent = '';
  }
  function openBackupRuleModal(repoId, ruleId) {
    const repo = backupRepoById(repoId);
    if (!repo) return;
    const rule = ruleId && state.backup && Array.isArray(state.backup.rules)
      ? state.backup.rules.find((r) => r.id === ruleId) : null;
    const form = $('#backup-rule-form');
    if (form) form.reset();
    const adv = (rule && rule.advanced) || {};
    const ret = (rule && rule.retention) || {};
    const sch = (rule && rule.schedule) || { type: 'manual' };
    $('#backup-rule-repo').value = repo.id;
    $('#backup-rule-id').value = rule ? rule.id : '';
    $('#backup-rule-title').textContent = rule ? `Edit backup rule` : 'Add backup rule';
    $('#backup-rule-sub').textContent = `Repository: ${repo.name} · ${repo.path}`;
    $('#backup-rule-name').value = rule ? (rule.name || '') : '';
    $('#backup-rule-tag').value = rule ? (rule.tag || '') : '';
    $('#backup-rule-paths').value = rule ? (rule.paths || []).join('\n') : '';
    $('#backup-rule-excludes').value = rule ? (rule.excludes || []).join('\n') : '';
    $('#backup-rule-schedule-kind').value = sch.type || 'manual';
    $('#backup-rule-schedule-every').value = String(sch.every || 1);
    $('#backup-rule-schedule-unit').value = sch.unit || 'hours';
    $('#backup-rule-schedule-time').value = sch.time || '02:00';
    $('#backup-rule-enabled').checked = rule ? rule.enabled !== false : true;
    $('#backup-rule-exclude-caches').checked = !!adv.exclude_caches;
    $('#backup-rule-one-file-system').checked = !!adv.one_file_system;
    $('#backup-rule-skip-if-unchanged').checked = !!adv.skip_if_unchanged;
    $('#backup-rule-force-full').checked = !!adv.force_full;
    $('#backup-rule-ignore-ctime').checked = !!adv.ignore_ctime;
    $('#backup-rule-ignore-inode').checked = !!adv.ignore_inode;
    $('#backup-rule-compression').value = adv.compression || 'auto';
    $('#backup-rule-exclude-if-present').value = adv.exclude_if_present || '';
    $('#backup-rule-keep-last').value = String(Number(ret.keep_last) || 0);
    $('#backup-rule-keep-daily').value = String(Number(ret.keep_daily) || 0);
    $('#backup-rule-keep-weekly').value = String(Number(ret.keep_weekly) || 0);
    $('#backup-rule-keep-monthly').value = String(Number(ret.keep_monthly) || 0);
    $('#backup-rule-keep-yearly').value = String(Number(ret.keep_yearly) || 0);
    $('#backup-rule-prune').checked = ret.prune !== false;
    syncBackupRuleScheduleFields();
    const err = $('#backup-rule-error');
    if (err) err.textContent = '';
    const modal = $('#backup-rule-modal');
    if (modal) modal.hidden = false;
    setTimeout(() => { const el = $('#backup-rule-name'); if (el) el.focus(); }, 0);
  }
  function onBackupRuleSubmit(e) {
    e.preventDefault();
    const err = $('#backup-rule-error');
    if (err) err.textContent = '';
    const repoId = $('#backup-rule-repo').value.trim();
    const ruleId = $('#backup-rule-id').value.trim();
    const name = $('#backup-rule-name').value.trim();
    if (!repoId) return;
    if (!/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,63}$/.test(name)) {
      if (err) err.textContent = 'Rule name must be 1-64 letters, digits, spaces, dots, underscores or dashes and start with a letter or digit.';
      return;
    }
    const paths = ($('#backup-rule-paths').value || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
    if (!paths.length || paths.length > 16) { if (err) err.textContent = 'Enter 1-16 absolute source paths (one per line).'; return; }
    for (const p of paths) {
      if (!p.startsWith('/') || p === '/' || p.length > 512 || /[\x00-\x1f\x7f]/.test(p)) {
        if (err) err.textContent = `Invalid source path: ${p}. Use absolute paths other than /, one per line.`;
        return;
      }
    }
    const excludes = ($('#backup-rule-excludes').value || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
    if (excludes.length > 32 || excludes.some((x) => x.length > 256 || /[\x00-\x1f\x7f]/.test(x))) {
      if (err) err.textContent = 'Use at most 32 exclude patterns (one per line, max 256 printable characters each).';
      return;
    }
    const tag = $('#backup-rule-tag').value.trim();
    if (tag && !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(tag)) {
      if (err) err.textContent = 'Snapshot tag must be 1-64 letters, digits, dots, underscores or dashes.';
      return;
    }
    const scheduleKind = $('#backup-rule-schedule-kind').value;
    const scheduleEvery = Number($('#backup-rule-schedule-every').value);
    const scheduleUnit = $('#backup-rule-schedule-unit').value;
    const scheduleTime = $('#backup-rule-schedule-time').value;
    if (scheduleKind === 'interval') {
      if (!Number.isInteger(scheduleEvery) || scheduleEvery < 1) { if (err) err.textContent = 'Schedule interval must be a positive whole number.'; return; }
      if ((scheduleUnit === 'minutes' && scheduleEvery > 10080) || (scheduleUnit === 'hours' && scheduleEvery > 168) || (scheduleUnit === 'days' && scheduleEvery > 365)) {
        if (err) err.textContent = 'Schedule interval is too large (max 10080 minutes, 168 hours or 365 days).'; return;
      }
    }
    if (scheduleKind === 'daily' && !/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(scheduleTime)) {
      if (err) err.textContent = 'Daily schedule time must be HH:MM.'; return;
    }
    const marker = $('#backup-rule-exclude-if-present').value.trim();
    if (marker && !/^[A-Za-z0-9._-]{1,128}$/.test(marker)) {
      if (err) err.textContent = 'Marker filename may contain letters, digits, dots, underscores or dashes (max 128).'; return;
    }
    const keep = {};
    for (const [id, key, label] of [['backup-rule-keep-last', 'keep_last', 'Keep last'], ['backup-rule-keep-daily', 'keep_daily', 'Keep daily'], ['backup-rule-keep-weekly', 'keep_weekly', 'Keep weekly'], ['backup-rule-keep-monthly', 'keep_monthly', 'Keep monthly'], ['backup-rule-keep-yearly', 'keep_yearly', 'Keep yearly']]) {
      const val = Number($('#' + id).value);
      if (!Number.isInteger(val) || val < 0 || val > 1000) { if (err) err.textContent = `${label} must be a whole number between 0 and 1000.`; return; }
      keep[`backup_${key}`] = String(val);
    }
    const extra = {
      backup_rule_id: ruleId,
      backup_rule_name: name,
      backup_paths: paths.join('\n'),
      backup_tag: tag,
      backup_excludes: excludes.join('\n'),
      backup_schedule_kind: scheduleKind,
      backup_schedule_every: String(scheduleEvery || 1),
      backup_schedule_unit: scheduleUnit,
      backup_schedule_time: scheduleTime || '02:00',
      backup_rule_enabled: $('#backup-rule-enabled').checked ? '1' : '0',
      backup_exclude_caches: $('#backup-rule-exclude-caches').checked ? '1' : '0',
      backup_one_file_system: $('#backup-rule-one-file-system').checked ? '1' : '0',
      backup_skip_if_unchanged: $('#backup-rule-skip-if-unchanged').checked ? '1' : '0',
      backup_force_full: $('#backup-rule-force-full').checked ? '1' : '0',
      backup_ignore_ctime: $('#backup-rule-ignore-ctime').checked ? '1' : '0',
      backup_ignore_inode: $('#backup-rule-ignore-inode').checked ? '1' : '0',
      backup_exclude_if_present: marker,
      backup_compression: $('#backup-rule-compression').value || 'auto',
      backup_prune: $('#backup-rule-prune').checked ? '1' : '0',
      ...keep,
    };
    closeBackupRuleModal();
    doResourceAction('backup', `backup:${repoId}`, 'rule-save', `Save backup rule ${name}`, extra);
  }

  function closeBackupRestoreModal() {
    const modal = $('#backup-restore-modal');
    if (modal) modal.hidden = true;
    const err = $('#backup-restore-error');
    if (err) err.textContent = '';
  }
  function openBackupRestoreModal(repoId, snapshot) {
    const repo = backupRepoById(repoId);
    if (!repo) return;
    const form = $('#backup-restore-form');
    if (form) form.reset();
    $('#backup-restore-repo').value = repo.id;
    $('#backup-restore-snapshot').value = snapshot;
    $('#backup-restore-title').textContent = snapshot === 'latest' ? 'Restore latest snapshot' : `Restore snapshot ${snapshot}`;
    $('#backup-restore-sub').textContent = `Repository: ${repo.name} · ${repo.path}`;
    $('#backup-restore-target').value = `/var/lib/bloodcp/restore/${repo.id}-${snapshot}`;
    $('#backup-restore-include').value = '';
    $('#backup-restore-exclude').value = '';
    $('#backup-restore-verify').checked = false;
    const err = $('#backup-restore-error');
    if (err) err.textContent = '';
    const modal = $('#backup-restore-modal');
    if (modal) modal.hidden = false;
    setTimeout(() => { const el = $('#backup-restore-target'); if (el) { el.focus(); el.select(); } }, 0);
  }
  function onBackupRestoreSubmit(e) {
    e.preventDefault();
    const err = $('#backup-restore-error');
    if (err) err.textContent = '';
    const repoId = $('#backup-restore-repo').value.trim();
    const snapshot = $('#backup-restore-snapshot').value.trim();
    const target = $('#backup-restore-target').value.trim();
    const include = $('#backup-restore-include').value.trim();
    const exclude = $('#backup-restore-exclude').value.trim();
    const verify = $('#backup-restore-verify').checked;
    if (!repoId || !snapshot) return;
    if (!target.startsWith('/') || target === '/' || target.length > 512 || /[\x00-\x1f\x7f]/.test(target)) {
      if (err) err.textContent = 'Restore target must be an absolute directory path other than /.';
      return;
    }
    if (include && (!include.startsWith('/') || include === '/' || include.length > 512 || /[\x00-\x1f\x7f]/.test(include) || include.split('/').some((p) => p === '.' || p === '..'))) {
      if (err) err.textContent = 'Path inside snapshot must be absolute, other than /, and cannot contain . or .. segments.';
      return;
    }
    if (exclude && (exclude.length > 256 || /[\x00-\x1f\x7f]/.test(exclude))) {
      if (err) err.textContent = 'Exclude pattern must be 1-256 printable characters.';
      return;
    }
    if (include && exclude) {
      if (err) err.textContent = 'Choose either a path inside snapshot or an exclude pattern, not both (Restic does not combine --include and --exclude).';
      return;
    }
    closeBackupRestoreModal();
    doResourceAction('backup', `backup:${repoId}`, 'restore', `Restore snapshot ${snapshot}`, {
      backup_snapshot: snapshot, backup_target: target, backup_include: include,
      backup_exclude: exclude, backup_verify: verify ? '1' : '0',
    });
  }

  function backupRuleById(ruleId) {
    const rules = state.backup && Array.isArray(state.backup.rules) ? state.backup.rules : [];
    return rules.find((r) => r.id === ruleId) || null;
  }
  function backupRuleScheduleText(rule) {
    const sch = (rule && rule.schedule) || { type: 'manual' };
    if (sch.type === 'interval') {
      const n = Number(sch.every) || 1;
      const unit = sch.unit || 'minutes';
      return `Every ${n} ${unit.replace(/s$/, '')}${n === 1 ? '' : 's'}`;
    }
    if (sch.type === 'daily') return `Daily at ${sch.time || '--:--'}`;
    return 'Manual only';
  }
  function backupRuleOptionsText(rule) {
    const parts = [];
    if (rule.tag) parts.push(`tag ${rule.tag}`);
    if ((rule.excludes || []).length) parts.push(`${rule.excludes.length} exclude${rule.excludes.length === 1 ? '' : 's'}`);
    const adv = rule.advanced || {};
    if (adv.exclude_caches) parts.push('no-caches');
    if (adv.one_file_system) parts.push('one-fs');
    if (adv.skip_if_unchanged) parts.push('skip-unchanged');
    if (adv.force_full) parts.push('force');
    if (adv.ignore_ctime) parts.push('ignore-ctime');
    if (adv.ignore_inode) parts.push('ignore-inode');
    if (adv.exclude_if_present) parts.push(`marker ${adv.exclude_if_present}`);
    if (adv.compression && adv.compression !== 'auto') parts.push(`comp ${adv.compression}`);
    const ret = rule.retention || {};
    const keeps = [];
    for (const key of ['keep_last', 'keep_daily', 'keep_weekly', 'keep_monthly', 'keep_yearly']) {
      const n = Number(ret[key]) || 0;
      if (n > 0) keeps.push(`${key.replace('keep_', '')}=${n}`);
    }
    if (keeps.length) parts.push(`keep ${keeps.join('/')}${ret.prune === false ? '' : ' +prune'}`);
    return parts.join(' · ');
  }

  function bindBackupEvents(view, selected) {
    bindFilesTabs(view);
    view.querySelectorAll('[data-backup-refresh]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        await loadBackup();
        if (state.backup && state.backup.available && state.backupSelected) await loadBackupSnapshots(state.backupSelected);
        await loadBackupLogs();
        if (state.page === 'files') renderFiles();
      });
    });
    const addBtn = view.querySelector('#backup-add-repo-btn');
    if (addBtn) addBtn.addEventListener('click', openBackupAddModal);
    view.querySelectorAll('[data-backup-repo]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.backupRepo;
        if (state.backupSelected === id) return;
        state.backupSelected = id;
        state.backupSnapshots = null;
        state.backupSnapshotsRepo = '';
        state.backupSnapshotsError = '';
        state.backupSnapshotsLoading = false;
        if (state.page === 'files') renderFiles();
      });
    });
    const nowBtn = view.querySelector('#backup-now-btn');
    if (nowBtn && selected) nowBtn.addEventListener('click', () => openBackupRunModal(selected.id));
    const latestBtn = view.querySelector('#backup-restore-latest-btn');
    if (latestBtn && selected) latestBtn.addEventListener('click', () => openBackupRestoreModal(selected.id, 'latest'));
    const addRuleBtn = view.querySelector('#backup-add-rule-btn');
    if (addRuleBtn && selected) addRuleBtn.addEventListener('click', () => openBackupRuleModal(selected.id, null));
    view.querySelectorAll('[data-backup-snapshots-refresh]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!state.backupSelected) return;
        state.backupSnapshotsError = '';
        state.backupSnapshotsRepo = '';
        btn.disabled = true;
        await loadBackupSnapshots(state.backupSelected);
        if (state.page === 'files' && state.filesTab === 'backup') renderFiles();
      });
    });
    const logsRefresh = view.querySelector('#backup-logs-refresh');
    if (logsRefresh) logsRefresh.addEventListener('click', async () => {
      logsRefresh.disabled = true;
      await loadBackupLogs();
      if (state.page === 'files' && state.filesTab === 'backup') renderFiles();
    });
    view.querySelectorAll('[data-backup-check]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const repo = backupRepoById(btn.dataset.backupCheck);
        if (!repo) return;
        doResourceAction('backup', `backup:${repo.id}`, 'check', `Check backup repository ${repo.name}`);
      });
    });
    view.querySelectorAll('[data-backup-remove]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const repo = backupRepoById(btn.dataset.backupRemove);
        if (!repo) return;
        const ok = await confirmAction('Remove backup repository',
          `Remove ${repo.name} from BloodCP? Its backup rules are removed too. The backup repository files at ${repo.path} are kept on disk; snapshots can no longer be browsed from BloodCP until the repository is re-added.`,
          'Remove');
        if (!ok) return;
        doResourceAction('backup', `backup:${repo.id}`, 'delete', `Remove backup repository ${repo.name}`);
      });
    });
    view.querySelectorAll('[data-backup-restore]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const repoId = btn.dataset.backupRepoId || (selected && selected.id);
        if (repoId) openBackupRestoreModal(repoId, btn.dataset.backupRestore);
      });
    });
    view.querySelectorAll('[data-backup-forget]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const repoId = btn.dataset.backupRepoId || (selected && selected.id);
        if (!repoId) return;
        const snap = btn.dataset.backupForget;
        const repo = backupRepoById(repoId);
        const ok = await confirmAction('Delete snapshot',
          `Delete snapshot ${snap} from ${repo ? repo.name : repoId}? Restic forget --prune removes the snapshot and unreferenced repository data.`,
          'Delete');
        if (!ok) return;
        doResourceAction('backup', `backup:${repoId}`, 'forget', `Delete snapshot ${snap}`, { backup_snapshot: snap });
      });
    });
    view.querySelectorAll('[data-backup-rule-run]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const rule = backupRuleById(btn.dataset.backupRuleRun);
        if (!rule) return;
        doResourceAction('backup', `backup:rule:${rule.id}`, 'rule-run', `Run backup rule ${rule.name}`);
      });
    });
    view.querySelectorAll('[data-backup-rule-edit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const rule = backupRuleById(btn.dataset.backupRuleEdit);
        if (!rule) return;
        openBackupRuleModal(rule.repo_id, rule.id);
      });
    });
    view.querySelectorAll('[data-backup-rule-delete]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const rule = backupRuleById(btn.dataset.backupRuleDelete);
        if (!rule) return;
        const ok = await confirmAction('Delete backup rule', `Delete backup rule ${rule.name}? Existing snapshots remain in the repository.`, 'Delete');
        if (!ok) return;
        doResourceAction('backup', `backup:rule:${rule.id}`, 'rule-delete', `Delete backup rule ${rule.name}`);
      });
    });
  }

  function renderBackup(view) {
    const tabs = filesTabsHtml('backup', 'Restic repositories, rules and restores');
    const b = state.backup;
    if (!b) {
      view.innerHTML = `<div class="files-page">${tabs}<div class="shares-scroll"><div class="shares-loading">${loadingHtml('Reading Restic repositories…')}</div></div></div>`;
      bindFilesTabs(view);
      return;
    }
    if (b.error) {
      view.innerHTML = `<div class="files-page">${tabs}<div class="shares-scroll"><div class="alert danger">${icon('alert')}<div><div class="alert-title">Could not read Backup &amp; Recovery state</div><div class="alert-desc">${esc(b.error)}</div></div></div><div class="share-panel-actions"><button class="btn outline compact" type="button" data-backup-refresh>${icon('refresh')}<span>Retry</span></button></div></div></div>`;
      bindBackupEvents(view, null);
      return;
    }
    if (!b.available) {
      view.innerHTML = `<div class="files-page">${tabs}<div class="shares-scroll"><div class="card share-unavailable backup-unavailable">
        <div class="card-title">Backup &amp; Recovery is disabled</div>
        <p>${esc(b.reason || 'restic is not installed on this host')}. Install <code>restic</code> (for example in <code>/usr/local/bin/restic</code> or another directory in PATH), then refresh.</p>
        <div class="share-panel-actions"><button class="btn outline compact" type="button" data-backup-refresh>${icon('refresh')}<span>Refresh</span></button></div>
      </div></div></div>`;
      bindBackupEvents(view, null);
      return;
    }
    const repos = Array.isArray(b.repositories) ? b.repositories : [];
    if (!state.backupSelected && repos.length) state.backupSelected = repos[0].id;
    if (state.backupSelected && !repos.some((r) => r.id === state.backupSelected)) state.backupSelected = repos[0] ? repos[0].id : '';
    const selected = repos.find((r) => r.id === state.backupSelected) || null;
    const allRules = Array.isArray(b.rules) ? b.rules : [];
    const cards = repos.map((r) => {
      const ruleCount = allRules.filter((rule) => rule.repo_id === r.id).length;
      const typeLabel = r.type === 'sftp' ? 'SFTP' : (r.type === 's3' ? 'S3' : 'Local');
      return `<button class="share-proto backup-repo-card${selected && selected.id === r.id ? ' active' : ''}" type="button" data-backup-repo="${esc(r.id)}" aria-pressed="${selected && selected.id === r.id ? 'true' : 'false'}" title="${esc(r.path)}">
        <span class="share-proto-icon">${icon('storage')}</span>
        <span class="share-proto-body">
          <span class="share-proto-title">${esc(r.name)}</span>
          <span class="share-proto-sub">${esc(r.path)}</span>
          <span class="backup-repo-badges"><span class="badge"><span class="dot"></span>${esc(typeLabel)}</span><span class="badge"><span class="dot"></span>${esc(Number(r.snapshot_count) || 0)} snapshot${Number(r.snapshot_count) === 1 ? '' : 's'}</span><span class="badge"><span class="dot"></span>${esc(ruleCount)} rule${ruleCount === 1 ? '' : 's'}</span></span>
        </span>
      </button>`;
    }).join('');
    let panel = `<div class="card share-unavailable backup-unavailable">
      <div class="card-title">No backup repositories</div>
      <p>Add a local, SFTP, S3 or S3-compatible Restic repository to create snapshots, rules and restores. BloodCP stores repository passphrases root-only under <code>/var/lib/bloodcp/backup/keys</code>.</p>
    </div>`;
    if (selected) {
      const loading = state.backupSnapshotsLoading && state.backupSnapshotsRepo === selected.id;
      const err = state.backupSnapshotsRepo === selected.id ? state.backupSnapshotsError : '';
      const data = state.backupSnapshotsRepo === selected.id ? state.backupSnapshots : null;
      const snaps = data && Array.isArray(data.snapshots) ? data.snapshots : [];
      if (!loading && !err && !data && !state.backupSnapshotsLoading && state.backupSnapshotsRepo !== selected.id) {
        state.backupSnapshotsRepo = selected.id;
        loadBackupSnapshots(selected.id).then(() => { if (state.page === 'files' && state.filesTab === 'backup') renderFiles(); });
      }
      let snapHtml = '';
      if (loading || (!data && !err)) {
        snapHtml = `<div class="shares-loading">${loadingHtml('Reading snapshots…')}</div>`;
      } else if (err) {
        snapHtml = `<div class="backup-snap-error"><div class="alert danger">${icon('alert')}<div><div class="alert-title">Could not read snapshots</div><div class="alert-desc">${esc(err)}</div></div></div><div class="share-panel-actions"><button class="btn outline compact" type="button" data-backup-snapshots-refresh>${icon('refresh')}<span>Retry</span></button></div></div>`;
      } else if (!snaps.length) {
        snapHtml = `<div class="esx-placeholder backup-empty">${icon('snapshot')}<b>No snapshots in this repository</b><span>Use “Backup now” or add a backup rule with a schedule to create snapshots.</span></div>`;
      } else {
        const rows = snaps.map((snap) => {
          const sid = String(snap.short_id || snap.id || '');
          const when = snap.time ? new Date(snap.time).toLocaleString() : '—';
          const paths = (snap.paths || []).length
            ? (snap.paths || []).map((p) => `<div class="mono small">${esc(p)}</div>`).join('')
            : '<span class="muted">—</span>';
          const tags = (snap.tags || []).length
            ? (snap.tags || []).map((t) => `<span class="badge">${esc(t)}</span>`).join(' ')
            : '<span class="muted">—</span>';
          return `<tr>
            <td><span class="mono" title="${esc(snap.id || '')}">${esc(sid)}</span></td>
            <td><div class="file-time">${esc(when)}</div><div class="muted small">${esc(snap.hostname || '')}${snap.username ? ` · ${esc(snap.username)}` : ''}</div></td>
            <td><div class="backup-path-list">${paths}</div></td>
            <td><div class="backup-tags">${tags}</div></td>
            <td class="cell-actions"><div class="conn-actions">
              <button class="btn outline compact" type="button" data-backup-restore="${esc(sid)}" data-backup-repo-id="${esc(selected.id)}">${icon('download')}<span>Restore</span></button>
              <button class="btn outline compact danger" type="button" data-backup-forget="${esc(sid)}" data-backup-repo-id="${esc(selected.id)}">${icon('x')}<span>Delete</span></button>
            </div></td>
          </tr>`;
        }).join('');
        snapHtml = `<div class="svc-table-wrap backup-snapshots-wrap"><table class="svc-table share-table backup-table">
          <thead><tr><th style="width:110px">Snapshot</th><th style="width:180px">Time</th><th>Source paths</th><th style="width:120px">Tags</th><th style="width:205px;text-align:right">Actions</th></tr></thead>
          <tbody>${rows}</tbody>
        </table></div>`;
      }
      const rules = allRules.filter((rule) => rule.repo_id === selected.id);
      const ruleRows = rules.map((rule) => {
        const rid = esc(rule.id);
        const rname = esc(rule.name || rule.id);
        const sched = esc(backupRuleScheduleText(rule));
        const opts = backupRuleOptionsText(rule);
        const paths = (rule.paths || []).map((p) => `<div class="mono small">${esc(p)}</div>`).join('');
        const statusTone = rule.last_status === 'ok' ? 'ok' : (rule.last_status === 'error' ? 'danger' : '');
        const statusBadge = rule.last_status ? `<span class="badge ${statusTone}"><span class="dot"></span>${rule.last_status === 'ok' ? 'ok' : 'error'}</span>` : '<span class="muted small">never</span>';
        const lastWhen = rule.last_run_at ? new Date(rule.last_run_at).toLocaleString() : '—';
        const nextText = rule.enabled && rule.next_run_at ? new Date(rule.next_run_at).toLocaleString() : (rule.schedule && rule.schedule.type && rule.schedule.type !== 'manual' ? 'paused' : 'manual');
        return `<tr>
          <td><div class="user-real">${rname}</div><div class="muted small">${rule.enabled ? 'enabled' : 'disabled'}${rule.last_message ? ` · <span title="${esc(rule.last_message)}">${esc(String(rule.last_message).slice(0, 60))}</span>` : ''}</div></td>
          <td><div>${sched}</div><div class="muted small">${esc(nextText)}</div></td>
          <td><div class="backup-path-list">${paths}</div>${opts ? `<div class="muted small">${esc(opts)}</div>` : ''}</td>
          <td>${statusBadge}<div class="muted small">${esc(lastWhen)}</div></td>
          <td class="cell-actions"><div class="conn-actions">
            <button class="btn outline compact" type="button" data-backup-rule-run="${rid}">${icon('play')}<span>Run now</span></button>
            <button class="btn outline compact" type="button" data-backup-rule-edit="${rid}">${icon('edit')}<span>Edit</span></button>
            <button class="btn outline compact danger" type="button" data-backup-rule-delete="${rid}">${icon('x')}<span>Delete</span></button>
          </div></td>
        </tr>`;
      }).join('');
      const rulesHtml = `<div class="backup-rules-section">
        <div class="backup-rules-head">
          <div><div class="card-title">Backup rules</div><div class="card-sub">${rules.length} rule${rules.length === 1 ? '' : 's'} · schedules, incremental/dedup options and retention</div></div>
          <button class="btn outline compact" type="button" id="backup-add-rule-btn">${icon('plus')}<span>Add rule</span></button>
        </div>
        <div class="svc-table-wrap backup-rules-wrap"><table class="svc-table share-table backup-rules-table">
          <thead><tr><th style="width:170px">Rule</th><th style="width:150px">Schedule / next run</th><th>Paths / options</th><th style="width:120px">Last run</th><th style="width:205px;text-align:right">Actions</th></tr></thead>
          <tbody>${ruleRows || '<tr><td colspan="5" class="svc-empty">No backup rules. Use “Add rule” to schedule incremental/deduplicated backups with optional retention.</td></tr>'}</tbody>
        </table></div>
      </div>`;
      panel = `<div class="card table-card share-panel backup-panel">
        <div class="share-panel-head">
          <div class="card-head">
            <div class="card-title">${esc(selected.name)}</div>
            <div class="card-sub">repository <code>${esc(selected.path)}</code> · ${esc(Number(selected.snapshot_count) || 0)} cached snapshot${Number(selected.snapshot_count) === 1 ? '' : 's'}${selected.last_snapshot_at ? ` · last ${esc(new Date(selected.last_snapshot_at).toLocaleString())}` : ''} · Restic ${esc(b.version || 'installed')}</div>
          </div>
          <div class="share-panel-actions">
            <button class="btn compact" type="button" id="backup-now-btn">${icon('snapshot')}<span>Backup now</span></button>
            <button class="btn outline compact" type="button" id="backup-restore-latest-btn">${icon('download')}<span>Restore latest</span></button>
            <button class="btn outline compact" type="button" data-backup-check="${esc(selected.id)}">${icon('check')}<span>Check</span></button>
            <button class="btn outline compact danger" type="button" data-backup-remove="${esc(selected.id)}">${icon('x')}<span>Remove</span></button>
            <button class="btn outline compact" type="button" data-backup-snapshots-refresh>${icon('refresh')}<span>Refresh</span></button>
          </div>
        </div>
        ${snapHtml}
        ${rulesHtml}
      </div>`;
    }
    const logEntries = Array.isArray(state.backupLogs) ? state.backupLogs : [];
    let logsBody = '';
    if (state.backupLogsError) {
      logsBody = `<div class="backup-snap-error"><div class="alert danger">${icon('alert')}<div><div class="alert-title">Could not read operation log</div><div class="alert-desc">${esc(state.backupLogsError)}</div></div></div></div>`;
    } else if (!Array.isArray(state.backupLogs)) {
      logsBody = `<div class="shares-loading">${loadingHtml('Reading operation log…')}</div>`;
    } else if (!logEntries.length) {
      logsBody = `<div class="esx-placeholder backup-empty">${icon('audit')}<b>No backup operations logged yet</b><span>Repository, backup, restore, rule and scheduler events appear here.</span></div>`;
    } else {
      const logRows = logEntries.map((entry) => {
        const when = entry.ts ? new Date(entry.ts).toLocaleString() : '—';
        const status = entry.status === 'ok' ? '<span class="badge ok"><span class="dot"></span>ok</span>' : '<span class="badge danger"><span class="dot"></span>error</span>';
        const actionLabel = String(entry.action || '').replace(/-/g, ' ');
        const repoText = entry.repo_name || entry.repo_id || '—';
        const ruleText = entry.rule_name || entry.rule_id || '';
        const msg = entry.message || '';
        return `<tr>
          <td class="file-time">${esc(when)}</td>
          <td><span class="mono small">${esc(actionLabel)}</span>${entry.trigger ? `<div class="muted small">${esc(entry.trigger)}</div>` : ''}</td>
          <td>${status}</td>
          <td><div class="share-mono">${esc(repoText)}</div>${ruleText ? `<div class="muted small">${esc(ruleText)}</div>` : ''}</td>
          <td><div class="backup-log-msg" title="${esc(msg)}">${esc(msg || '—')}</div>${entry.duration_ms ? `<div class="muted small">${esc(Number(entry.duration_ms))} ms</div>` : ''}</td>
        </tr>`;
      }).join('');
      logsBody = `<div class="svc-table-wrap backup-logs-wrap"><table class="svc-table share-table backup-logs-table">
        <thead><tr><th style="width:170px">Time</th><th style="width:140px">Action</th><th style="width:80px">Status</th><th style="width:180px">Repository / rule</th><th>Message</th></tr></thead>
        <tbody>${logRows}</tbody>
      </table></div>`;
    }
    const logsHtml = `<div class="card table-card backup-log-card">
      <div class="share-panel-head">
        <div class="card-head">
          <div class="card-title">Operation log</div>
          <div class="card-sub">Recent repository, backup, rule, restore and scheduler events · newest first (last 100)</div>
        </div>
        <div class="share-panel-actions"><button class="btn outline compact" type="button" id="backup-logs-refresh">${icon('refresh')}<span>Refresh</span></button></div>
      </div>
      ${logsBody}
    </div>`;
    view.innerHTML = `<div class="files-page">${tabs}<div class="shares-scroll">
      <div class="card backup-toolbar">
        <div class="backup-toolbar-main">
          <div class="card-title">Restic backup repositories</div>
          <div class="card-sub">Restic ${esc(b.version || 'installed')} · ${repos.length} repositor${repos.length === 1 ? 'y' : 'ies'} · root-only passphrases${b.rules && b.rules.length ? ` · ${b.rules.length} rule${b.rules.length === 1 ? '' : 's'}` : ''}</div>
        </div>
        <div class="share-panel-actions">
          <button class="btn outline compact" type="button" data-backup-refresh>${icon('refresh')}<span>Refresh</span></button>
          <button class="btn compact" type="button" id="backup-add-repo-btn">${icon('plus')}<span>Add repository</span></button>
        </div>
      </div>
      ${cards ? `<div class="backup-repos">${cards}</div>` : ''}
      ${panel}
      ${logsHtml}
    </div></div>`;
    bindBackupEvents(view, selected);
  }

  function renderFiles() {
    const view = $('#view');
    if (!state.admin) {
      view.innerHTML = `<div class="alert danger">${icon('alert')}<div><div class="alert-title">Administrator access required</div><div class="alert-desc">The Files &amp; Shares page is restricted to accounts in an administrative group.</div></div></div>`;
      return;
    }
    if (state.filesTab === 'shares') {
      renderShares(view);
      return;
    }
    if (state.filesTab === 'backup') {
      renderBackup(view);
      return;
    }
    const tabs = filesTabsHtml('files', 'Browse, edit and transfer files');
    if (state.files && state.files.error) {
      const forbidden = state.files.status === 403;
      view.innerHTML = `<div class="files-page">${tabs}<div class="alert danger">${icon('alert')}<div><div class="alert-title">${forbidden ? 'Administrator access required' : 'Could not read directory'}</div><div class="alert-desc">${esc(state.files.error)}</div></div></div></div>`;
      bindFilesTabs(view);
      return;
    }
    if (!state.files) {
      view.innerHTML = `<div class="files-page">${tabs}<div class="shares-loading">${loadingHtml('Reading directory…')}</div></div>`;
      bindFilesTabs(view);
      return;
    }
    const path = state.files.path || '/';
    const parent = state.files.parent || '/';
    const q = state.filesQuery.trim().toLowerCase();
    const allEntries = state.files.entries || [];
    const entries = allEntries.filter((e) => !q || e.name.toLowerCase().includes(q));
    const rows = entries.map((e) => {
      const full = joinFsPath(path, e.name);
      const sizeText = e.type === 'dir' ? '—' : formatBytes(e.size);
      const mtime = e.mtime ? new Date(Number(e.mtime) * 1000).toLocaleString() : '—';
      const nameBtn = `<button class="file-link" type="button" data-file-open="${esc(full)}" data-file-type="${esc(e.type)}" data-file-size="${esc(e.size || 0)}">${icon(e.type === 'dir' ? 'folder' : 'file', 'file-ico')}<span>${esc(e.name)}</span></button>`;
      return `<tr>
        <td>${nameBtn}</td>
        <td><span class="mono small">${esc(e.mode || '')}</span></td>
        <td>${esc(e.owner || '')}:${esc(e.group || '')}</td>
        <td>${esc(sizeText)}</td>
        <td class="file-time">${esc(mtime)}</td>
        <td class="cell-actions"><div class="conn-actions">
          <button class="btn outline compact" type="button" data-file-rename="${esc(full)}" data-file-name="${esc(e.name)}">${icon('edit')}<span>Rename</span></button>
          <button class="btn outline compact" type="button" data-file-delete="${esc(full)}" data-file-name="${esc(e.name)}" data-file-type="${esc(e.type)}">${icon('x')}<span>Delete</span></button>
        </div></td>
      </tr>`;
    }).join('');
    view.innerHTML = `
      <div class="files-page">
        ${tabs}
        <div class="toolbar files-toolbar">
          <div class="files-nav-row">
            <form id="file-path-form" class="file-path-form" autocomplete="off">
              <span class="muted small">Path</span>
              <input id="file-path-input" class="path-input mono" type="text" spellcheck="false" value="${esc(path)}" aria-label="Current path">
              <button class="btn outline compact" type="submit">${icon('chevronRight')}<span>Go</span></button>
            </form>
            <label class="search files-search">${icon('search')}<input id="file-search" type="search" autocomplete="off" spellcheck="false" placeholder="Filter this directory" aria-label="Filter this directory" value="${esc(state.filesQuery)}"></label>
          </div>
          <div class="files-action-row">
            <div class="btn-row">
              <button class="btn outline compact" type="button" id="file-up-btn" ${parent === path ? 'disabled' : ''}>${icon('arrowUp')}<span>Up</span></button>
              <button class="btn outline compact" type="button" id="file-home-btn">${icon('folder')}<span>Home</span></button>
              <button class="btn outline compact" type="button" id="file-refresh-btn">${icon('refresh')}<span>Refresh</span></button>
              <button class="btn outline compact" type="button" id="file-new-btn">${icon('plus')}<span>New file</span></button>
              <button class="btn outline compact" type="button" id="file-mkdir-btn">${icon('folder')}<span>New folder</span></button>
              <button class="btn outline compact" type="button" id="file-upload-btn">${icon('arrowUp')}<span>Upload</span></button>
              <input type="file" id="file-upload-input" multiple hidden>
            </div>
          </div>
          <div id="file-upload-status" class="upload-status" hidden>
            <div class="upload-status-row">
              <span id="file-upload-text" class="upload-text">Uploading…</span>
              <span id="file-upload-pct" class="upload-pct"></span>
              <button class="btn outline compact" type="button" id="file-upload-cancel">Cancel</button>
            </div>
            <div class="upload-bar"><div id="file-upload-fill" class="upload-fill"></div></div>
          </div>
        </div>
        <div class="card table-card files-card">
          <div class="card-head table-head">
            <div class="card-title mono">${esc(path)}</div>
            <div class="card-sub">${entries.length} of ${allEntries.length} entries · parent ${esc(parent)} · files helper (root)</div>
          </div>
          <div class="svc-table-wrap"><table class="svc-table file-table">
            <thead><tr><th>Name</th><th style="width:80px">Mode</th><th style="width:140px">Owner</th><th style="width:100px">Size</th><th style="width:180px">Modified</th><th style="width:230px;text-align:right">Actions</th></tr></thead>
            <tbody>${rows || '<tr><td colspan="6" class="svc-empty">This directory is empty.</td></tr>'}</tbody>
          </table></div>
        </div>
      </div>`;
    bindFilesTabs(view);
    $('#file-path-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const next = $('#file-path-input').value.trim();
      if (!next) return;
      await loadFiles(next);
      if (!state.files.error) state.filesQuery = '';
      renderFiles();
    });
    const search = $('#file-search');
    if (search) search.addEventListener('input', () => {
      state.filesQuery = search.value;
      renderFiles();
      const el = $('#file-search');
      if (el) { el.focus(); try { el.setSelectionRange(el.value.length, el.value.length); } catch (_) {} }
    });
    const upBtn = $('#file-up-btn');
    if (upBtn) upBtn.addEventListener('click', async () => {
      if (parent === path) return;
      await loadFiles(parent);
      state.filesQuery = '';
      renderFiles();
    });
    const homeBtn = $('#file-home-btn');
    if (homeBtn) homeBtn.addEventListener('click', async () => {
      await loadFiles('');
      state.filesQuery = '';
      renderFiles();
    });
    const refreshBtn = $('#file-refresh-btn');
    if (refreshBtn) refreshBtn.addEventListener('click', async () => {
      await loadFiles(path);
      renderFiles();
    });
    const newBtn = $('#file-new-btn');
    if (newBtn) newBtn.addEventListener('click', openFileNewModal);
    const mkdirBtn = $('#file-mkdir-btn');
    if (mkdirBtn) mkdirBtn.addEventListener('click', openFileMkdirModal);
    const uploadInput = $('#file-upload-input');
    const uploadBtn = $('#file-upload-btn');
    if (uploadBtn && uploadInput) {
      uploadBtn.addEventListener('click', () => uploadInput.click());
      uploadInput.addEventListener('change', async () => {
        const files = uploadInput.files ? Array.from(uploadInput.files) : [];
        uploadInput.value = '';
        if (files.length) await chooseUploadFiles(files, path, allEntries);
      });
    }
    const uploadCancel = $('#file-upload-cancel');
    if (uploadCancel) uploadCancel.addEventListener('click', () => {
      uploadAbort = true;
      const txt = $('#file-upload-text');
      if (txt) txt.textContent = 'Cancelling upload…';
    });
    view.querySelectorAll('[data-file-open]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const full = btn.dataset.fileOpen;
        if (btn.dataset.fileType === 'dir') {
          await loadFiles(full);
          state.filesQuery = '';
          renderFiles();
          return;
        }
        const size = Number(btn.dataset.fileSize) || 0;
        if (size > 4194304) {
          openFileLargeModal(full, size);
          return;
        }
        try {
          const data = await requestJson(`/api/files/read?path=${encodeURIComponent(full)}`);
          openFileEditModal(data);
        } catch (err) {
          if (err.status !== 401) toast('error', 'Open file failed', err.message || 'request failed');
        }
      });
    });
    view.querySelectorAll('[data-file-rename]').forEach((btn) => {
      btn.addEventListener('click', () => openFileRenameModal({ path: btn.dataset.fileRename, name: btn.dataset.fileName }));
    });
    view.querySelectorAll('[data-file-delete]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (state.busyAction) return;
        const full = btn.dataset.fileDelete;
        const name = btn.dataset.fileName;
        const isDir = btn.dataset.fileType === 'dir';
        const ok = await confirmAction('Delete entry', isDir ? `Delete directory ${name} and all of its contents? This cannot be undone.` : `Delete ${name}? This cannot be undone.`, 'Delete');
        if (!ok) return;
        doResourceAction('file', full, 'delete', `Delete ${name}`);
      });
    });
  }

  /* ------------------------------------------------------------ share dialogs */
  function setShareModalError(id, message) {
    const el = $(`#${id}`);
    if (el) el.textContent = message || '';
  }
  function closeSmbShareModal() {
    const modal = $('#smb-share-modal');
    if (modal) modal.hidden = true;
    setShareModalError('smb-share-error', '');
  }
  function openSmbShareModal(existing) {
    const form = $('#smb-share-form');
    if (form) form.reset();
    const s = state.shares || {};
    const users = (s.smb && Array.isArray(s.smb.users)) ? s.smb.users : [];
    const groups = (s.smb && Array.isArray(s.smb.groups)) ? s.smb.groups : [];
    const existingUsers = existing ? (Array.isArray(existing.users) ? existing.users : (existing.user ? [existing.user] : [])) : [];
    const existingGroups = existing && Array.isArray(existing.groups) ? existing.groups : [];
    const userBox = $('#smb-share-users');
    if (userBox) {
      userBox.innerHTML = users.length
        ? users.map((u) => `<label class="net-port-opt"><input type="checkbox" value="${esc(u)}" ${existingUsers.includes(u) ? 'checked' : ''}><span>${esc(u)}</span></label>`).join('')
        : '<span class="muted small" style="padding:4px">No Samba users yet — add an SMB user first for authenticated access.</span>';
    }
    const groupBox = $('#smb-share-groups');
    if (groupBox) {
      groupBox.innerHTML = groups.length
        ? groups.map((g) => `<label class="net-port-opt" data-group-label="${esc(g.toLowerCase())}"><input type="checkbox" value="${esc(g)}" ${existingGroups.includes(g) ? 'checked' : ''}><span>@${esc(g)}</span></label>`).join('')
        : '<span class="muted small" style="padding:4px">No Linux groups reported.</span>';
    }
    const groupFilter = $('#smb-share-group-filter');
    if (groupFilter) groupFilter.value = '';
    const original = existing ? existing.name : '';
    $('#smb-share-original').value = original;
    $('#smb-share-title').textContent = existing ? 'Edit SMB share' : 'Add SMB share';
    $('#smb-share-sub').textContent = existing ? `Share ${existing.name}` : 'Samba authenticated file share';
    const nameEl = $('#smb-share-name');
    nameEl.value = existing ? existing.name : '';
    nameEl.readOnly = !!existing;
    nameEl.classList.toggle('share-readonly-field', !!existing);
    $('#smb-share-path').value = existing ? existing.path : (state.filesPath && state.filesPath !== '/' ? state.filesPath : '/srv');
    $('#smb-share-mode').value = existing && existing.mode === 'ro' ? 'ro' : 'rw';
    $('#smb-share-comment').value = existing ? (existing.comment || '') : '';
    setShareModalError('smb-share-error', '');
    $('#smb-share-modal').hidden = false;
    setTimeout(() => { const el = existing ? $('#smb-share-path') : $('#smb-share-name'); if (el) el.focus(); }, 0);
  }
  function filterShareGroupOptions(input, boxId) {
    const q = String(input.value || '').trim().toLowerCase();
    document.querySelectorAll(`#${boxId} [data-group-label]`).forEach((el) => {
      el.hidden = !!q && !el.dataset.groupLabel.includes(q);
    });
  }
  function onSmbShareSubmit(e) {
    e.preventDefault();
    const original = $('#smb-share-original').value.trim();
    const name = $('#smb-share-name').value.trim();
    const path = $('#smb-share-path').value.trim();
    const mode = $('#smb-share-mode').value;
    const comment = $('#smb-share-comment').value.trim();
    const selUsers = Array.from(document.querySelectorAll('#smb-share-users input[type="checkbox"]:checked')).map((el) => el.value);
    const selGroups = Array.from(document.querySelectorAll('#smb-share-groups input[type="checkbox"]:checked')).map((el) => el.value);
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(name)) { setShareModalError('smb-share-error', 'Share name must start with a letter or digit and use letters, digits, dots, dashes or underscores.'); return; }
    if (!path.startsWith('/')) { setShareModalError('smb-share-error', 'Enter an absolute directory path such as /srv/share.'); return; }
    closeSmbShareModal();
    doResourceAction('share', 'smb', original ? 'modify' : 'create', `${original ? 'Save' : 'Create'} SMB share ${name}`, {
      share_name: name, share_path: path, share_mode: mode,
      share_users: selUsers.join(','), share_groups: selGroups.join(','), share_comment: comment,
    });
  }

  function closeSmbUserModal() {
    const modal = $('#smb-user-modal');
    if (modal) modal.hidden = true;
    const form = $('#smb-user-form');
    if (form) form.reset();
    setShareModalError('smb-user-error', '');
  }
  function openSmbUserModal() {
    const form = $('#smb-user-form');
    if (form) form.reset();
    const s = state.shares || {};
    const unix = (s.smb && Array.isArray(s.smb.unix_users)) ? s.smb.unix_users : [];
    const existing = (s.smb && Array.isArray(s.smb.users)) ? s.smb.users : [];
    const sel = $('#smb-user-name');
    if (sel) {
      sel.innerHTML = unix.length
        ? unix.map((u) => `<option value="${esc(u)}">${esc(u)}${existing.includes(u) ? ' (has Samba password)' : ''}</option>`).join('')
        : '<option value="">No Linux users found</option>';
      if (unix.includes(state.user)) sel.value = state.user;
    }
    setShareModalError('smb-user-error', '');
    $('#smb-user-modal').hidden = false;
    setTimeout(() => { const el = $('#smb-user-pass'); if (el) el.focus(); }, 0);
  }
  function onSmbUserSubmit(e) {
    e.preventDefault();
    const user = $('#smb-user-name').value.trim();
    const pass = $('#smb-user-pass').value;
    const pass2 = $('#smb-user-pass2').value;
    if (!/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/.test(user)) { setShareModalError('smb-user-error', 'Select a Linux user account.'); return; }
    if (pass.length < 4 || pass.length > 256) { setShareModalError('smb-user-error', 'Password must be 4-256 characters.'); return; }
    if (/[\x00-\x1f\x7f]/.test(pass)) { setShareModalError('smb-user-error', 'Password cannot contain control characters.'); return; }
    if (pass !== pass2) { setShareModalError('smb-user-error', 'Passwords do not match.'); return; }
    closeSmbUserModal();
    doResourceAction('share', 'smb-user', 'create', `Set Samba password for ${user}`, { share_user: user, share_password: pass });
  }

  function closeNfsShareModal() {
    const modal = $('#nfs-share-modal');
    if (modal) modal.hidden = true;
    setShareModalError('nfs-share-error', '');
  }
  function openNfsShareModal(existing) {
    const form = $('#nfs-share-form');
    if (form) form.reset();
    const original = existing ? existing.path : '';
    $('#nfs-share-original').value = original;
    $('#nfs-share-title').textContent = existing ? 'Edit NFS export' : 'Add NFS export';
    $('#nfs-share-sub').textContent = existing ? `Export ${existing.path}` : 'NFSv3/NFSv4 directory export';
    const pathEl = $('#nfs-share-path');
    pathEl.value = existing ? existing.path : (state.filesPath && state.filesPath !== '/' ? state.filesPath : '/srv');
    pathEl.readOnly = !!existing;
    pathEl.classList.toggle('share-readonly-field', !!existing);
    $('#nfs-share-clients').value = existing ? (existing.clients || '') : '';
    $('#nfs-share-mode').value = existing && existing.mode === 'ro' ? 'ro' : 'rw';
    setShareModalError('nfs-share-error', '');
    $('#nfs-share-modal').hidden = false;
    setTimeout(() => { const el = existing ? $('#nfs-share-clients') : $('#nfs-share-path'); if (el) el.focus(); }, 0);
  }
  function onNfsShareSubmit(e) {
    e.preventDefault();
    const original = $('#nfs-share-original').value.trim();
    const path = $('#nfs-share-path').value.trim();
    const clients = $('#nfs-share-clients').value.trim();
    const mode = $('#nfs-share-mode').value;
    if (!path.startsWith('/') || /\s/.test(path) || /[#,"'()]/.test(path)) { setShareModalError('nfs-share-error', 'Enter an absolute directory path without whitespace, quotes, #, commas or parentheses.'); return; }
    if (!clients || !/^[A-Za-z0-9*_.:\[\]\/@+\-]{1,128}$/.test(clients)) { setShareModalError('nfs-share-error', 'Enter one client host, subnet/CIDR, wildcard or * without spaces.'); return; }
    closeNfsShareModal();
    doResourceAction('share', 'nfs', original ? 'modify' : 'create', `${original ? 'Save' : 'Create'} NFS export ${path}`, {
      share_path: path, share_clients: clients, share_mode: mode,
    });
  }

  function syncIscsiTypeFields() {
    const type = $('#iscsi-share-type') ? $('#iscsi-share-type').value : 'file';
    const sizeField = $('#iscsi-size-field');
    const devField = $('#iscsi-device-field');
    if (sizeField) sizeField.hidden = type === 'block';
    if (devField) devField.hidden = type !== 'block';
  }
  function closeIscsiTargetModal() {
    const modal = $('#iscsi-target-modal');
    if (modal) modal.hidden = true;
    setShareModalError('iscsi-share-error', '');
  }
  function openIscsiTargetModal() {
    const form = $('#iscsi-target-form');
    if (form) form.reset();
    const now = new Date();
    const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    $('#iscsi-share-iqn').value = `iqn.${ym}.local.bloodcp:lun1`;
    $('#iscsi-share-backstore').value = 'lun1';
    $('#iscsi-share-type').value = 'file';
    $('#iscsi-share-size').value = '1024';
    $('#iscsi-share-device').value = '';
    $('#iscsi-share-initiator').value = '';
    $('#iscsi-share-comment').value = '';
    syncIscsiTypeFields();
    setShareModalError('iscsi-share-error', '');
    $('#iscsi-target-modal').hidden = false;
    setTimeout(() => { const el = $('#iscsi-share-iqn'); if (el) { el.focus(); el.select(); } }, 0);
  }
  function onIscsiTargetSubmit(e) {
    e.preventDefault();
    const iqn = $('#iscsi-share-iqn').value.trim();
    const backstore = $('#iscsi-share-backstore').value.trim();
    const type = $('#iscsi-share-type').value;
    const size = $('#iscsi-share-size').value.trim();
    const device = $('#iscsi-share-device').value.trim();
    const initiator = $('#iscsi-share-initiator').value.trim();
    const comment = $('#iscsi-share-comment').value.trim();
    if (!/^iqn\.[0-9]{4}-[0-9]{2}\.[A-Za-z0-9.-]+:[A-Za-z0-9._:-]+$/.test(iqn)) { setShareModalError('iscsi-share-error', 'Target IQN must look like iqn.YYYY-MM.domain:name.'); return; }
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(backstore)) { setShareModalError('iscsi-share-error', 'Backstore name must use letters, digits, dots, dashes or underscores.'); return; }
    if (type === 'file') {
      const n = Number(size);
      if (!Number.isInteger(n) || n < 1 || n > 102400) { setShareModalError('iscsi-share-error', 'Size must be an integer from 1 to 102400 MiB.'); return; }
    } else if (!device.startsWith('/dev/')) {
      setShareModalError('iscsi-share-error', 'Enter a block device path under /dev, such as /dev/sdb.');
      return;
    }
    if (initiator && !/^iqn\.[0-9]{4}-[0-9]{2}\.[A-Za-z0-9.-]+:[A-Za-z0-9._:-]+$/.test(initiator)) { setShareModalError('iscsi-share-error', 'Initiator IQN must be empty or an IQN such as iqn.YYYY-MM.domain:initiator.'); return; }
    closeIscsiTargetModal();
    doResourceAction('share', 'iscsi', 'create', `Create iSCSI target ${iqn}`, {
      share_iqn: iqn, share_backstore: backstore, share_type: type,
      share_size: type === 'file' ? size : '', share_device: type === 'block' ? device : '',
      share_initiator: initiator, share_comment: comment,
    });
  }

  function closeShareModals() {
    closeSmbShareModal();
    closeSmbUserModal();
    closeNfsShareModal();
    closeIscsiTargetModal();
  }

  /* ---------------------------------------------------------------- containers */
  function flattenContainers(raw) {
    const info = raw.info || {};
    const ver = (info.version && (info.version.Version || info.version.version)) || '';
    const containers = (Array.isArray(raw.containers) ? raw.containers : []).map((c) => {
      let names = c.Names;
      if (Array.isArray(names)) names = names[0] || '';
      const id = String(c.Id || c.ID || c.id || '');
      const name = String(names || c.Name || id.slice(0, 12) || '?');
      let ports = c.Ports;
      if (Array.isArray(ports)) {
        ports = ports.map((p) => {
          if (typeof p === 'string') return p;
          const hp = p.HostPort ?? p.host_port ?? '';
          const cp = p.ContainerPort ?? p.container_port ?? '';
          const proto = p.Protocol ?? p.protocol ?? 'tcp';
          const hip = p.HostIP ?? p.host_ip ?? '';
          return hp ? `${hip && hip !== '0.0.0.0' ? `${hip}:` : ''}${hp}->${cp}/${proto}` : `${cp}/${proto}`;
        }).join(', ');
      }
      let cmd = c.Command;
      if (Array.isArray(cmd)) cmd = cmd.join(' ');
      return {
        id,
        name,
        image: String(c.Image || c.ImageName || c.ImageID || ''),
        state: String(c.State || '').toLowerCase(),
        status: String(c.Status || ''),
        ports: String(ports || ''),
        command: String(cmd || ''),
        created: c.CreatedAt || c.Created || '',
        podId: String(c.Pod || c.PodID || c.pod || ''),
        podName: String(c.PodName || c.pod_name || c.podName || ''),
        isInfra: !!c.IsInfra,
      };
    });
    const images = (Array.isArray(raw.images) ? raw.images : []).map((im) => {
      const rawNames = Array.isArray(im.Names) ? im.Names
        : (Array.isArray(im.RepoTags) ? im.RepoTags : []);
      const names = rawNames.map((x) => String(x || '').trim())
        .filter((x) => x && !x.startsWith('<none>'));
      let name = names[0] || '';
      let repo = String(im.Repository || im.repository || '').trim();
      let tag = String(im.Tag ?? im.tag ?? '').trim();
      if ((!repo || repo === '<none>') && name) {
        if (name.includes('@')) {
          repo = name.slice(0, name.indexOf('@'));
          tag = '';
        } else {
          const slash = name.lastIndexOf('/');
          const colon = name.lastIndexOf(':');
          if (colon > slash) {
            repo = name.slice(0, colon);
            tag = name.slice(colon + 1);
          } else {
            repo = name;
            tag = '';
          }
        }
      }
      if (!repo || repo === '<none>') {
        repo = '<none>';
        tag = '';
        name = '';
      } else if (!name) {
        name = tag ? `${repo}:${tag}` : repo;
      }
      return {
        id: String(im.Id || im.ID || ''),
        name,
        names,
        repo,
        tag,
        size: Number(im.Size ?? im.size ?? 0),
        created: im.CreatedAt || im.Created || '',
      };
    });
    const networks = (Array.isArray(raw.networks) ? raw.networks : []).map((n) => {
      const subnets = Array.isArray(n.subnets) ? n.subnets.map((s) => {
        const sub = String(s.subnet || s.Subnet || '');
        const gw = String(s.gateway || s.Gateway || '');
        return sub ? `${sub}${gw ? ` via ${gw}` : ''}` : '';
      }).filter(Boolean).join(', ') : '';
      return {
        name: String(n.name || n.Name || ''),
        driver: String(n.driver || n.Driver || ''),
        iface: String(n.network_interface || n.NetworkInterface || ''),
        subnets,
      };
    });
    const volumes = (Array.isArray(raw.volumes) ? raw.volumes : []).map((v) => ({
      name: String(v.Name || v.name || ''),
      driver: String(v.Driver || v.driver || ''),
      mountpoint: String(v.Mountpoint || v.mountpoint || ''),
      created: String(v.CreatedAt || v.createdAt || v.Created || ''),
    }));
    const pods = (Array.isArray(raw.pods) ? raw.pods : []).map((p) => {
      const id = String(p.Id || p.ID || p.id || '');
      const pcs = Array.isArray(p.Containers) ? p.Containers : [];
      const status = String(p.Status || p.status || '');
      return {
        id,
        name: String(p.Name || p.name || id.slice(0, 12) || '?'),
        status,
        state: status.toLowerCase(),
        created: String(p.Created || p.created || ''),
        infraId: String(p.InfraId || p.infra_id || ''),
        networks: Array.isArray(p.Networks) ? p.Networks.map((n) => String(n)).join(', ') : String(p.Networks || ''),
        containers: pcs.map((pc) => ({
          id: String(pc.Id || pc.id || ''),
          name: String(pc.Names || pc.Name || pc.name || ''),
          status: String(pc.Status || pc.status || ''),
        })),
        containerCount: pcs.length,
      };
    });
    for (const cont of containers) {
      if (cont.podId && !cont.podName) {
        const pod = pods.find((p) => p.id === cont.podId || (cont.podId.length >= 12 && p.id.startsWith(cont.podId)));
        if (pod) cont.podName = pod.name;
      }
    }
    for (const pod of pods) {
      const infraIds = new Set(containers.filter((c) => c.isInfra && c.podId === pod.id).map((c) => c.id));
      const owned = pod.containers.filter((pc) => !infraIds.has(pc.id) && !/-infra$/.test(pc.name));
      pod.containers = owned;
      pod.containerCount = owned.length;
    }
    const appContainers = containers.filter((c) => !c.isInfra);
    const running = appContainers.filter((c) => c.state === 'running').length;
    const runningPods = pods.filter((p) => p.state === 'running').length;
    const rootless = !!(info.host && info.host.security && info.host.security.rootless);
    const driver = String((info.store && info.store.graphDriverName) || '');
    const runtime = String((info.host && info.host.ociRuntime && info.host.ociRuntime.name) || '');
    return { version: String(ver || ''), containers: appContainers, images, pods, networks, volumes, running, runningPods, rootless, driver, runtime };
  }

  function imageRunReference(im) {
    const name = String(im.name || '').trim();
    if (name && !name.includes('<none>')) return name;
    const repo = String(im.repo || '').trim();
    const tag = String(im.tag || '').trim();
    if (repo && repo !== '<none>') {
      if (!tag || tag === '<none>' || tag === repo || repo.includes('@')) return repo;
      return `${repo}:${tag}`;
    }
    return String(im.id || '').trim();
  }

  function renderContainers() {
    const view = $('#view');
    if (state.containers && state.containers.error) {
      view.innerHTML = `<div class="alert danger">${icon('alert')}<div><div class="alert-title">Podman is not available</div><div class="alert-desc">${esc(state.containers.error)}</div></div></div>`;
      return;
    }
    if (!state.containers) { view.innerHTML = loadingHtml('Reading Podman state…'); return; }
    const c = flattenContainers(state.containers);
    const q = state.containersQuery.trim().toLowerCase();
    const filter = state.containersFilter;
    const visible = c.containers.filter((x) => {
      if (filter === 'running' && x.state !== 'running') return false;
      if (filter === 'stopped' && x.state === 'running') return false;
      if (q) {
        const hay = [x.name, x.image, x.state, x.status, x.ports, x.command, x.podName, x.id].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    const rows = visible.map((x) => {
      const tone = x.state === 'running' ? 'ok' : (x.state === 'dead' ? 'danger' : (x.state === 'exited' || x.state === 'stopped' || x.state === 'created' || x.state === 'paused' ? 'warn' : ''));
      const idAttr = esc(x.id);
      const nameAttr = esc(x.name);
      const stateLabel = x.status || x.state || 'unknown';
      const target = `container:${x.id}`;
      const act = (action, text, iconName, opts = {}) => {
        const confirm = opts.confirm ? ` data-confirm-title="${esc(opts.confirmTitle || 'Confirm')}" data-confirm="${esc(opts.confirm)}" data-confirm-ok="${esc(opts.confirmOk || 'Confirm')}"` : '';
        return `<button class="btn outline compact${opts.danger ? ' danger' : ''}" type="button" data-res-kind="container" data-res-target="${esc(target)}" data-res-action="${esc(action)}" data-res-label="${esc(opts.label || `${text} ${x.name}`)}"${confirm}>${icon(iconName)}<span>${esc(text)}</span></button>`;
      };
      const actions = [];
      actions.push(`<button class="btn outline compact" type="button" data-container-logs="${idAttr}" data-container-name="${nameAttr}" data-container-image="${esc(x.image)}">${icon('logs')}<span>Logs</span></button>`);
      if (x.state === 'running') {
        actions.push(act('pause', 'Pause', 'pause', { label: `Pause ${x.name}` }));
        actions.push(act('stop', 'Stop', 'stop', { label: `Stop ${x.name}` }));
        actions.push(act('restart', 'Restart', 'restart', { label: `Restart ${x.name}` }));
        actions.push(act('kill', 'Kill', 'alert', { label: `Kill ${x.name}`, confirmTitle: 'Kill container', confirm: `Send SIGKILL to ${x.name}? Unsaved data may be lost.`, confirmOk: 'Kill' }));
      } else if (x.state === 'paused') {
        actions.push(act('unpause', 'Resume', 'play', { label: `Resume ${x.name}` }));
        actions.push(act('stop', 'Stop', 'stop', { label: `Stop ${x.name}` }));
        actions.push(act('kill', 'Kill', 'alert', { label: `Kill ${x.name}`, confirmTitle: 'Kill container', confirm: `Send SIGKILL to ${x.name}? Unsaved data may be lost.`, confirmOk: 'Kill' }));
      } else {
        actions.push(act('start', 'Start', 'play', { label: `Start ${x.name}` }));
        actions.push(act('restart', 'Restart', 'restart', { label: `Restart ${x.name}` }));
      }
      actions.push(act('delete', 'Remove', 'x', { danger: true, label: `Remove ${x.name}`, confirmTitle: 'Remove container', confirm: `Force remove container ${x.name}? Any data stored inside it is lost.`, confirmOk: 'Remove' }));
      return `<tr>
        <td><div class="user-real">${esc(x.name)}</div><div class="muted small mono">${esc(x.id.slice(0, 12))}${x.podName ? ` · pod ${esc(x.podName)}` : ''}</div></td>
        <td class="mono small">${esc(x.image)}</td>
        <td><span class="badge ${tone}"><span class="dot"></span>${esc(x.state || 'unknown')}</span><div class="muted small">${esc(stateLabel)}</div></td>
        <td class="mono small">${esc(x.ports || '—')}</td>
        <td class="mono small command-cell">${esc(x.command || '—')}</td>
        <td class="cell-actions"><div class="conn-actions">${actions.join('')}</div></td>
      </tr>`;
    }).join('');
    const podRows = c.pods.map((p) => {
      const ps = p.state || 'unknown';
      const tone = ps === 'running' ? 'ok' : (ps === 'degraded' || ps === 'paused' || ps === 'created' ? 'warn' : (ps === 'exited' || ps === 'stopped' ? 'warn' : ''));
      const target = `pod:${p.id}`;
      const pact = (action, text, iconName, opts = {}) => {
        const confirm = opts.confirm ? ` data-confirm-title="${esc(opts.confirmTitle || 'Confirm')}" data-confirm="${esc(opts.confirm)}" data-confirm-ok="${esc(opts.confirmOk || 'Confirm')}"` : '';
        return `<button class="btn outline compact${opts.danger ? ' danger' : ''}" type="button" data-res-kind="container" data-res-target="${esc(target)}" data-res-action="${esc(action)}" data-res-label="${esc(opts.label || `${text} pod ${p.name}`)}"${confirm}>${icon(iconName)}<span>${esc(text)}</span></button>`;
      };
      const actions = [];
      if (ps === 'running' || ps === 'degraded') {
        if (ps === 'running') actions.push(pact('pause', 'Pause', 'pause', { label: `Pause pod ${p.name}` }));
        actions.push(pact('stop', 'Stop', 'stop', { label: `Stop pod ${p.name}` }));
        actions.push(pact('restart', 'Restart', 'restart', { label: `Restart pod ${p.name}` }));
        actions.push(pact('kill', 'Kill', 'alert', { label: `Kill pod ${p.name}`, confirmTitle: 'Kill pod', confirm: `Send SIGKILL to all containers in pod ${p.name}?`, confirmOk: 'Kill' }));
      } else if (ps === 'paused') {
        actions.push(pact('unpause', 'Resume', 'play', { label: `Resume pod ${p.name}` }));
        actions.push(pact('stop', 'Stop', 'stop', { label: `Stop pod ${p.name}` }));
        actions.push(pact('kill', 'Kill', 'alert', { label: `Kill pod ${p.name}`, confirmTitle: 'Kill pod', confirm: `Send SIGKILL to all containers in pod ${p.name}?`, confirmOk: 'Kill' }));
      } else {
        actions.push(pact('start', 'Start', 'play', { label: `Start pod ${p.name}` }));
        actions.push(pact('restart', 'Restart', 'restart', { label: `Restart pod ${p.name}` }));
      }
      actions.push(pact('delete', 'Remove', 'x', { danger: true, label: `Remove pod ${p.name}`, confirmTitle: 'Remove pod', confirm: `Force remove pod ${p.name} and its containers? Data in containers is lost.`, confirmOk: 'Remove' }));
      const podContainers = p.containers.map((pc) => pc.name).filter(Boolean).join(', ');
      return `<tr>
        <td><div class="user-real">${esc(p.name)}</div><div class="muted small mono">${esc(p.id.slice(0, 12))}${p.networks ? ` · ${esc(p.networks)}` : ''}</div></td>
        <td><span class="badge ${tone}"><span class="dot"></span>${esc(ps)}</span>${p.status && p.status.toLowerCase() !== ps ? `<div class="muted small">${esc(p.status)}</div>` : ''}</td>
        <td><span class="badge"><span class="dot"></span>${esc(p.containerCount)}</span>${podContainers ? `<div class="muted small">${esc(podContainers)}</div>` : ''}</td>
        <td class="muted small">${esc(String(p.created || '').replace('T', ' ').slice(0, 19))}</td>
        <td class="cell-actions"><div class="conn-actions">${actions.join('')}</div></td>
      </tr>`;
    }).join('');
    const imageRows = c.images.map((im) => {
      const label = im.name || `${im.repo}${im.tag ? `:${im.tag}` : ''}`;
      const runRef = imageRunReference(im);
      const createBtn = runRef
        ? `<button class="btn outline compact" type="button" data-container-run-image="${esc(runRef)}" data-tooltip="Create a new container from this image">${icon('play')}<span>Create container</span></button>`
        : '';
      return `<tr>
        <td><span class="mono">${esc(label)}</span></td>
        <td class="mono small">${esc(im.id.slice(0, 12))}</td>
        <td>${esc(formatBytes(im.size))}</td>
        <td class="muted small">${esc(String(im.created || '').slice(0, 16))}</td>
        <td class="cell-actions"><div class="conn-actions">
          ${createBtn}
          <button class="btn outline compact" type="button" data-res-kind="container" data-res-target="image:${esc(im.id)}" data-res-action="delete" data-res-label="Remove image ${esc(label)}" data-confirm-title="Remove image" data-confirm-ok="Remove" data-confirm="Remove image ${esc(label)}? This fails if containers still use it.">${icon('x')}<span>Remove</span></button>
        </div></td>
      </tr>`;
    }).join('');
    const networkRows = c.networks.map((n) => `<tr>
      <td class="mono">${esc(n.name)}</td>
      <td>${esc(n.driver || '—')}</td>
      <td class="mono small">${esc(n.iface || '—')}</td>
      <td class="mono small">${esc(n.subnets || '—')}</td>
    </tr>`).join('');
    const volumeRows = c.volumes.map((v) => `<tr>
      <td class="mono">${esc(v.name)}</td>
      <td>${esc(v.driver || '—')}</td>
      <td class="mono small">${esc(v.mountpoint || '—')}</td>
      <td class="muted small">${esc(String(v.created || '').slice(0, 16))}</td>
    </tr>`).join('');
    view.innerHTML = `
      <div class="containers-page">
        <div class="toolbar">
          <div class="filters-row" style="flex:1 1 auto">
            <label class="search">${icon('search')}<input id="container-search" type="search" autocomplete="off" spellcheck="false" placeholder="Filter containers and pods" aria-label="Filter containers" value="${esc(state.containersQuery)}"></label>
            <label class="filter-group"><span class="filter-label">Show</span>
              <select id="container-filter" class="select" aria-label="Filter containers">
                <option value="all">All containers</option>
                <option value="running">Running</option>
                <option value="stopped">Stopped</option>
              </select>
            </label>
          </div>
          <div class="btn-row">
            <button class="btn outline compact" type="button" id="pod-create-open">${icon('containers')}<span>Create pod</span></button>
            <button class="btn outline compact" type="button" id="container-run-btn">${icon('play')}<span>Run container</span></button>
            <button class="btn outline compact" type="button" id="image-pull-btn">${icon('download')}<span>Pull image</span></button>
            <button class="btn outline compact" type="button" id="container-refresh-btn">${icon('refresh')}<span>Refresh</span></button>
          </div>
        </div>
        <div class="stat-grid net-summary">
          <div class="card stat">
            <div class="stat-label">Podman</div>
            <div class="stat-value">${esc(c.version || '—')}</div>
            <div class="stat-note">${c.rootless ? 'rootless' : 'rootful'}${c.runtime ? ` · ${esc(c.runtime)}` : ''}</div>
          </div>
          <div class="card stat">
            <div class="stat-label">Containers</div>
            <div class="stat-value">${esc(c.running)} / ${esc(c.containers.length)}</div>
            <div class="stat-note">running / total</div>
          </div>
          <div class="card stat">
            <div class="stat-label">Pods</div>
            <div class="stat-value">${esc(c.runningPods)} / ${esc(c.pods.length)}</div>
            <div class="stat-note">running / total</div>
          </div>
          <div class="card stat">
            <div class="stat-label">Images</div>
            <div class="stat-value">${esc(c.images.length)}</div>
            <div class="stat-note">${esc(c.driver || 'local storage')}</div>
          </div>
        </div>
        <div class="card table-card">
          <div class="card-head table-head">
            <div>
              <div class="card-title">Pods</div>
              <div class="card-sub">podman pod ps · ${c.pods.length} total</div>
            </div>
          </div>
          <div class="svc-table-wrap"><table class="svc-table pod-table">
            <thead><tr><th style="width:20%">Pod</th><th style="width:14%">Status</th><th style="width:16%">Containers</th><th style="width:17%">Created</th><th style="width:430px;text-align:right">Actions</th></tr></thead>
            <tbody>${podRows || '<tr><td colspan="5" class="svc-empty">No pods yet. Use “Create pod” to create one.</td></tr>'}</tbody>
          </table></div>
        </div>
        <div class="card table-card">
          <div class="card-head table-head">
            <div>
              <div class="card-title">Containers</div>
              <div class="card-sub">podman ps -a · ${visible.length} shown${c.containers.length !== visible.length ? ` of ${c.containers.length}` : ''}</div>
            </div>
          </div>
          <div class="svc-table-wrap"><table class="svc-table container-table">
            <thead><tr><th style="width:19%">Name</th><th style="width:16%">Image</th><th style="width:13%">State</th><th style="width:12%">Ports</th><th>Command</th><th style="width:470px;text-align:right">Actions</th></tr></thead>
            <tbody>${rows || '<tr><td colspan="6" class="svc-empty">No containers match the current filters. Use “Run container” to start one.</td></tr>'}</tbody>
          </table></div>
        </div>
        <div class="card table-card">
          <div class="card-head table-head">
            <div>
              <div class="card-title">Images</div>
              <div class="card-sub">podman images · ${c.images.length} total</div>
            </div>
          </div>
          <div class="svc-table-wrap"><table class="svc-table">
            <thead><tr><th>Repository</th><th style="width:140px">ID</th><th style="width:110px">Size</th><th style="width:180px">Created</th><th style="width:290px;text-align:right">Actions</th></tr></thead>
            <tbody>${imageRows || '<tr><td colspan="5" class="svc-empty">No local images. Pulling happens automatically when running a container or with “Pull image”.</td></tr>'}</tbody>
          </table></div>
        </div>
        <div class="net-grid">
          <div class="card table-card">
            <div class="card-head table-head">
              <div>
                <div class="card-title">Networks</div>
                <div class="card-sub">podman network ls · ${c.networks.length} total</div>
              </div>
            </div>
            <div class="svc-table-wrap"><table class="svc-table">
              <thead><tr><th>Name</th><th style="width:90px">Driver</th><th style="width:120px">Interface</th><th>Subnets</th></tr></thead>
              <tbody>${networkRows || '<tr><td colspan="4" class="svc-empty">No Podman networks reported.</td></tr>'}</tbody>
            </table></div>
          </div>
          <div class="card table-card">
            <div class="card-head table-head">
              <div>
                <div class="card-title">Volumes</div>
                <div class="card-sub">podman volume ls · ${c.volumes.length} total</div>
              </div>
            </div>
            <div class="svc-table-wrap"><table class="svc-table">
              <thead><tr><th>Name</th><th style="width:90px">Driver</th><th>Mountpoint</th></tr></thead>
              <tbody>${volumeRows || '<tr><td colspan="3" class="svc-empty">No Podman volumes reported.</td></tr>'}</tbody>
            </table></div>
          </div>
        </div>
      </div>`;
    const filterSel = $('#container-filter');
    if (filterSel) { filterSel.value = filter; filterSel.addEventListener('change', () => { state.containersFilter = filterSel.value; renderContainers(); }); }
    const search = $('#container-search');
    if (search) search.addEventListener('input', () => {
      state.containersQuery = search.value;
      renderContainers();
      const el = $('#container-search');
      if (el) { el.focus(); try { el.setSelectionRange(el.value.length, el.value.length); } catch (_) {} }
    });
    const runBtn = $('#container-run-btn');
    if (runBtn) runBtn.addEventListener('click', () => openContainerRunModal());
    view.querySelectorAll('[data-container-run-image]').forEach((btn) => {
      btn.addEventListener('click', () => openContainerRunModal(btn.dataset.containerRunImage || ''));
    });
    const pullBtn = $('#image-pull-btn');
    if (pullBtn) pullBtn.addEventListener('click', openImagePullModal);
    const podCreateBtn = $('#pod-create-open');
    if (podCreateBtn) podCreateBtn.addEventListener('click', openPodCreateModal);
    const refreshBtn = $('#container-refresh-btn');
    if (refreshBtn) refreshBtn.addEventListener('click', async () => { await loadContainers(); renderContainers(); });
    view.querySelectorAll('[data-container-logs]').forEach((btn) => {
      btn.addEventListener('click', () => {
        openContainerLogsModal({ id: btn.dataset.containerLogs, name: btn.dataset.containerName, image: btn.dataset.containerImage });
      });
    });
    bindResourceButtons(view);
  }

  /* ----------------------------------------------------------------- selinux */
  function renderSelinux() {
    const view = $('#view');
    if (state.selinux && state.selinux.error) {
      view.innerHTML = `<div class="alert danger">${icon('alert')}<div><div class="alert-title">SELinux information is not available</div><div class="alert-desc">${esc(state.selinux.error)}</div></div></div>`;
      return;
    }
    if (!state.selinux) { view.innerHTML = loadingHtml('Reading SELinux state…'); return; }
    const s = state.selinux;
    const st = s.status || {};
    const booleans = Array.isArray(s.booleans) ? s.booleans : [];
    const modules = Array.isArray(s.modules) ? s.modules : [];
    const avcs = Array.isArray(s.avcs) ? s.avcs : [];
    const enabled = booleans.filter((b) => b.value).length;
    const mode = String(st.mode || 'Unknown');
    const modeTone = st.enforcing ? 'ok' : (mode === 'Permissive' ? 'warn' : 'danger');
    const relabelScheduled = !!st.autorelabel && String(st.config_mode || '').toLowerCase() === 'enforcing';
    let modeBtn = '';
    if (st.enforcing) {
      modeBtn = `<button class="btn outline compact" type="button" data-res-kind="selinux" data-res-target="selinux" data-res-action="set-mode" data-res-mode="permissive" data-res-label="Set SELinux permissive" data-confirm-title="Switch SELinux to permissive" data-confirm-ok="Switch" data-confirm="Switch SELinux from Enforcing to Permissive? The node will stop enforcing SELinux policy until it is switched back.">${icon('alert')}<span>Switch to Permissive</span></button>`;
    } else if (mode === 'Permissive') {
      modeBtn = `<button class="btn outline compact" type="button" data-res-kind="selinux" data-res-target="selinux" data-res-action="set-mode" data-res-mode="enforcing" data-res-label="Set SELinux enforcing" data-confirm-title="Switch SELinux to enforcing" data-confirm-ok="Switch" data-confirm="Switch SELinux back to Enforcing?">${icon('check')}<span>Switch to Enforcing</span></button>`;
    } else {
      modeBtn = '<span class="muted small">SELinux is disabled or unavailable.</span>';
    }
    const bq = state.selinuxBooleanQuery.trim().toLowerCase();
    const filteredBooleans = booleans.filter((b) => !bq || String(b.name || '').toLowerCase().includes(bq));
    const boolRows = filteredBooleans.map((b) => {
      const on = !!b.value;
      const next = on ? 'off' : 'on';
      const name = String(b.name || '');
      return `<tr>
        <td class="mono">${esc(name)}</td>
        <td><span class="badge ${on ? 'ok' : ''}"><span class="dot"></span>${on ? 'on' : 'off'}</span></td>
        <td class="cell-actions"><div class="conn-actions">
          <button class="btn outline compact" type="button" data-res-kind="selinux" data-res-target="selinux" data-res-action="set-boolean" data-res-name="${esc(name)}" data-res-value="${next}" data-res-label="Set ${esc(name)} ${next}" data-confirm-title="Change SELinux boolean" data-confirm-ok="Set ${next}" data-confirm="Set SELinux boolean ${esc(name)} to ${next} (persistently with setsebool -P)?">${icon('sliders')}<span>Turn ${next}</span></button>
        </div></td>
      </tr>`;
    }).join('');
    const mq = state.selinuxModuleQuery.trim().toLowerCase();
    const filteredModules = modules.filter((m) => !mq || String(m.name || '').toLowerCase().includes(mq));
    const moduleRows = filteredModules.map((m) => `<tr>
      <td class="mono">${esc(m.name || '')}</td>
      <td class="mono small">${esc(m.version || '—')}</td>
    </tr>`).join('');
    const avcRows = avcs.map((a) => {
      const when = a.ts ? new Date(Number(a.ts) * 1000).toLocaleString() : '—';
      return `<tr>
        <td class="muted small">${esc(when)}</td>
        <td class="mono small">${esc(a.comm || '—')}</td>
        <td class="mono small">${esc(a.perms || '')}</td>
        <td class="mono small wrap-cell">${esc(a.scontext || '')}</td>
        <td class="mono small wrap-cell">${esc(a.tcontext || '')}${a.tclass ? `<div class="muted small">${esc(a.tclass)}${a.permissive ? ' · permissive' : ''}</div>` : ''}</td>
      </tr>`;
    }).join('');
    view.innerHTML = `
      <div class="selinux-page">
        <div class="toolbar">
          <div class="muted small">Policy type ${esc(st.policy_type || '—')} · config ${esc(st.config_mode || '—')} · MLS ${st.mls ? 'yes' : 'no'}</div>
          <div class="btn-row">
            <button class="btn outline compact" type="button" id="selinux-restorecon-btn" data-tooltip="Manual: restore SELinux file contexts under one path now (restorecon -R).">${icon('folder')}<span>Restore labels</span></button>
            ${relabelScheduled
              ? `<button class="btn outline compact" type="button" id="selinux-autorelabel-btn" disabled data-tooltip="Automatic: full filesystem relabel is already scheduled for next boot (SELinux config is enforcing and /.autorelabel exists). Reboot to apply.">${icon('restart')}<span>Relabel scheduled</span></button>`
              : `<button class="btn outline compact" type="button" id="selinux-autorelabel-btn" data-tooltip="Automatic: set SELinux to Enforcing in /etc/selinux/config and ensure /.autorelabel exists so the whole filesystem is relabeled on next boot (reboot required)." data-res-kind="selinux" data-res-target="selinux" data-res-action="schedule-relabel" data-res-label="Schedule full SELinux relabel" data-confirm-title="Schedule full SELinux relabel" data-confirm-ok="Schedule relabel" data-confirm="This sets SELinux to Enforcing in /etc/selinux/config and creates /.autorelabel. On the next boot the entire filesystem is relabeled automatically (may take several minutes and the host will reboot again). Reboot is required to apply. Continue?">${icon('restart')}<span>Full relabel</span></button>`}
            ${modeBtn}
            <button class="btn outline compact" type="button" id="selinux-refresh-btn">${icon('refresh')}<span>Refresh</span></button>
          </div>
        </div>
        <div class="stat-grid net-summary">
          <div class="card stat">
            <div class="stat-label">SELinux mode</div>
            <div class="stat-value">${esc(mode)}</div>
            <div class="chip-row"><span class="badge ${modeTone}"><span class="dot"></span>${esc(mode)}</span></div>
          </div>
          <div class="card stat">
            <div class="stat-label">Policy</div>
            <div class="stat-value">${esc(st.policy_version || '—')}</div>
            <div class="stat-note">version ${esc(st.policy_version || '—')} · ${esc(st.policy_type || '—')} · boot ${esc(st.config_mode || '—')}${st.autorelabel ? ' · /.autorelabel present' : ''}</div>
          </div>
          <div class="card stat">
            <div class="stat-label">Activity</div>
            <div class="stat-value">${esc(enabled)} / ${esc(booleans.length)}</div>
            <div class="stat-note">${esc(modules.length)} modules · ${esc(avcs.length)} recent AVCs</div>
          </div>
        </div>
        <div class="selinux-pair">
        <div class="card table-card">
          <div class="card-head table-head">
            <div>
              <div class="card-title">Booleans</div>
              <div class="card-sub">${filteredBooleans.length} of ${booleans.length} shown · ${enabled} enabled</div>
            </div>
            <label class="search compact-search">${icon('search')}<input id="selinux-bool-search" type="search" autocomplete="off" spellcheck="false" placeholder="Filter booleans" aria-label="Filter booleans" value="${esc(state.selinuxBooleanQuery)}"></label>
          </div>
          <div class="svc-table-wrap selinux-scroll"><table class="svc-table">
            <thead><tr><th>Boolean</th><th style="width:80px">State</th><th style="width:120px;text-align:right">Action</th></tr></thead>
            <tbody>${boolRows || '<tr><td colspan="3" class="svc-empty">No booleans match the current filter.</td></tr>'}</tbody>
          </table></div>
        </div>
        <div class="card table-card">
          <div class="card-head table-head">
            <div>
              <div class="card-title">Policy modules</div>
              <div class="card-sub">semodule -l · ${filteredModules.length} of ${modules.length} shown</div>
            </div>
            <label class="search compact-search">${icon('search')}<input id="selinux-module-search" type="search" autocomplete="off" spellcheck="false" placeholder="Filter modules" aria-label="Filter modules" value="${esc(state.selinuxModuleQuery)}"></label>
          </div>
          <div class="svc-table-wrap selinux-scroll"><table class="svc-table">
            <thead><tr><th>Module</th><th style="width:130px">Version</th></tr></thead>
            <tbody>${moduleRows || '<tr><td colspan="2" class="svc-empty">No modules match the current filter.</td></tr>'}</tbody>
          </table></div>
        </div>
        </div>
        <div class="card table-card">
          <div class="card-head table-head">
            <div>
              <div class="card-title">Recent AVC denials</div>
              <div class="card-sub">${avcs.length} most recent AVC records from audit.log (newest first)</div>
            </div>
          </div>
          <div class="svc-table-wrap selinux-scroll"><table class="svc-table">
            <thead><tr><th style="width:180px">Time</th><th style="width:120px">Process</th><th style="width:140px">Permissions</th><th>Source context</th><th>Target context</th></tr></thead>
            <tbody>${avcRows || '<tr><td colspan="5" class="svc-empty">No AVC denials recorded in audit.log.</td></tr>'}</tbody>
          </table></div>
        </div>
      </div>`;
    const refreshBtn = $('#selinux-refresh-btn');
    if (refreshBtn) refreshBtn.addEventListener('click', async () => { await loadSelinux(); renderSelinux(); });
    const restoreconBtn = $('#selinux-restorecon-btn');
    if (restoreconBtn) restoreconBtn.addEventListener('click', openSelinuxRestoreconModal);
    const bsearch = $('#selinux-bool-search');
    if (bsearch) bsearch.addEventListener('input', () => {
      state.selinuxBooleanQuery = bsearch.value;
      renderSelinux();
      const el = $('#selinux-bool-search');
      if (el) { el.focus(); try { el.setSelectionRange(el.value.length, el.value.length); } catch (_) {} }
    });
    const msearch = $('#selinux-module-search');
    if (msearch) msearch.addEventListener('input', () => {
      state.selinuxModuleQuery = msearch.value;
      renderSelinux();
      const el = $('#selinux-module-search');
      if (el) { el.focus(); try { el.setSelectionRange(el.value.length, el.value.length); } catch (_) {} }
    });
    bindResourceButtons(view);
  }

  /* ----------------------------------------------------------------- firewall */
  function renderFirewall() {
    const view = $('#view');
    if (state.firewall && state.firewall.error) {
      view.innerHTML = `<div class="alert danger">${icon('alert')}<div><div class="alert-title">firewalld is not available</div><div class="alert-desc">${esc(state.firewall.error)}</div></div></div>`;
      return;
    }
    if (!state.firewall) { view.innerHTML = loadingHtml('Reading firewalld…'); return; }
    const fw = state.firewall;
    const running = !!fw.running;
    const zones = Array.isArray(fw.zones) ? fw.zones : [];
    const activeZones = zones.filter((z) => z.active).length;
    const chip = (zoneName, value, action, attr, label) => `<span class="fw-chip"><span class="mono">${esc(value)}</span><button class="fw-chip-x" type="button" aria-label="Remove ${esc(label)}" data-res-kind="firewall" data-res-target="zone:${esc(zoneName)}" data-res-action="${action}" ${attr}="${esc(value)}" data-res-label="Remove ${esc(label)}" data-confirm-title="Remove firewall ${esc(label)}" data-confirm-ok="Remove" data-confirm="Remove ${esc(value)} from zone ${esc(zoneName)}?">${icon('x')}</button></span>`;
    const zoneCards = zones.map((z) => {
      const services = (z.services || []).length ? z.services.map((s) => chip(z.name, s, 'remove-service', 'data-res-service', `service ${s}`)).join('') : '<span class="muted small">none</span>';
      const ports = (z.ports || []).length ? z.ports.map((p) => chip(z.name, p, 'remove-port', 'data-res-port', `port ${p}`)).join('') : '<span class="muted small">none</span>';
      const richList = (z.rich_rules || []).length ? `<div class="fw-rich-list">${z.rich_rules.map((r) => `<div class="fw-rich-row"><code>${esc(r)}</code><button class="btn outline compact" type="button" data-res-kind="firewall" data-res-target="zone:${esc(z.name)}" data-res-action="remove-rich-rule" data-res-rich-rule="${esc(r)}" data-res-label="Remove rich rule" data-confirm-title="Remove rich rule" data-confirm-ok="Remove" data-confirm="Remove this rich rule from zone ${esc(z.name)}?">${icon('x')}<span>Remove</span></button></div>`).join('')}</div>` : '<span class="muted small">none</span>';
      const ifaces = (z.interfaces || []).length ? z.interfaces.map((x) => `<span class="addr">${esc(x)}</span>`).join('') : '<span class="muted small">none</span>';
      const sources = (z.sources || []).length ? z.sources.map((x) => `<span class="addr">${esc(x)}</span>`).join('') : '<span class="muted small">none</span>';
      return `<div class="card fw-zone-card">
        <div class="net-head">
          <div class="net-title">${icon('firewall', 'net-icon')}<span class="net-name">${esc(z.name)}</span>${z.default ? '<span class="badge inline"><span class="dot"></span>default</span>' : ''}${z.active ? '<span class="badge ok inline"><span class="dot"></span>active</span>' : ''}</div>
          <div class="btn-row">${!z.default && running ? `<button class="btn outline compact" type="button" data-res-kind="firewall" data-res-target="zone:${esc(z.name)}" data-res-action="set-default" data-res-label="Set ${esc(z.name)} as default" data-confirm-title="Set default zone" data-confirm-ok="Set default" data-confirm="Make ${esc(z.name)} the default firewalld zone?">${icon('check')}<span>Set default</span></button>` : ''}${running ? `<button class="btn outline compact" type="button" data-fw-add-zone="${esc(z.name)}">${icon('plus')}<span>Add rule</span></button>` : ''}</div>
        </div>
        <div class="fw-row"><span class="k">Target</span><span class="v">${esc(z.target || 'default')}</span></div>
        <div class="fw-row"><span class="k">Interfaces</span><span class="v">${ifaces}</span></div>
        <div class="fw-row"><span class="k">Sources</span><span class="v">${sources}</span></div>
        <div class="fw-section"><div class="fw-section-title">Services</div><div class="chip-row fw-chips">${running ? services : '<span class="muted small">firewalld is stopped</span>'}</div></div>
        <div class="fw-section"><div class="fw-section-title">Ports</div><div class="chip-row fw-chips">${running ? ports : '<span class="muted small">firewalld is stopped</span>'}</div></div>
        <div class="fw-section"><div class="fw-section-title">Rich rules</div>${running ? richList : '<span class="muted small">firewalld is stopped</span>'}</div>
      </div>`;
    }).join('');
    view.innerHTML = `
      <div class="firewall-page">
        <div class="toolbar">
          <div class="muted small">firewalld · firewall-cmd --permanent + runtime · ${esc(zones.length)} zones</div>
          <div class="btn-row">
            <button class="btn outline compact" type="button" id="fw-add-btn" ${running ? '' : 'disabled'}>${icon('plus')}<span>Add rule</span></button>
            <button class="btn outline compact" type="button" data-res-kind="firewall" data-res-target="firewall" data-res-action="reload" data-res-label="Reload firewalld" ${running ? '' : 'disabled'}>${icon('refresh')}<span>Reload</span></button>
            ${running
              ? `<button class="btn outline compact" type="button" data-res-kind="firewall" data-res-target="firewall" data-res-action="stop" data-res-label="Stop firewalld" data-confirm-title="Stop firewalld" data-confirm-ok="Stop" data-confirm="Stop firewalld? The node will no longer enforce its firewall rules until it is started again.">${icon('stop')}<span>Stop</span></button>`
              : `<button class="btn outline compact" type="button" data-res-kind="firewall" data-res-target="firewall" data-res-action="start" data-res-label="Start firewalld">${icon('play')}<span>Start</span></button>`}
            <button class="btn outline compact" type="button" id="fw-refresh-btn">${icon('refresh')}<span>Refresh</span></button>
          </div>
        </div>
        <div class="stat-grid net-summary">
          <div class="card stat">
            <div class="stat-label">firewalld</div>
            <div class="stat-value">${running ? 'Running' : 'Stopped'}</div>
            <div class="chip-row"><span class="badge ${running ? 'ok' : 'danger'}"><span class="dot"></span>${running ? 'active' : 'inactive'}</span></div>
          </div>
          <div class="card stat">
            <div class="stat-label">Default zone</div>
            <div class="stat-value">${esc(fw.default_zone || '—')}</div>
            <div class="stat-note">${running ? 'new interfaces use this zone' : 'start firewalld to inspect zones'}</div>
          </div>
          <div class="card stat">
            <div class="stat-label">Zones</div>
            <div class="stat-value">${esc(zones.length)}</div>
            <div class="stat-note">${esc(activeZones)} active</div>
          </div>
        </div>
        ${running ? `<div class="net-grid fw-grid">${zoneCards || '<div class="card empty-card">No firewalld zones reported.</div>'}</div>` : `<div class="alert danger">${icon('alert')}<div><div class="alert-title">firewalld is not running</div><div class="alert-desc">Start firewalld to read and edit zones, services, ports and rich rules.</div></div></div>`}
      </div>`;
    const addBtn = $('#fw-add-btn');
    if (addBtn) addBtn.addEventListener('click', () => openFirewallRuleModal(''));
    const refreshBtn = $('#fw-refresh-btn');
    if (refreshBtn) refreshBtn.addEventListener('click', async () => { await loadFirewall(); renderFirewall(); });
    view.querySelectorAll('[data-fw-add-zone]').forEach((btn) => {
      btn.addEventListener('click', () => openFirewallRuleModal(btn.dataset.fwAddZone));
    });
    bindResourceButtons(view);
  }

  /* ----------------------------------------------------------------- settings */
  function updatesResultHtml() {
    const u = state.operationsUpdates;
    if (!u) return '<span class="muted small">No update check run in this session.</span>';
    if (u.error) return `<span class="login-error">${esc(u.error)}</span>`;
    if (u.up_to_date) {
      return `<span class="badge ok"><span class="dot"></span>Up to date</span> <span class="muted small">0 updates · checked ${esc(u.checked_at ? new Date(Number(u.checked_at) * 1000).toLocaleTimeString() : '')}</span>`;
    }
    const list = Array.isArray(u.updates) ? u.updates : [];
    const rows = list.slice(0, 8).map((x) => `<li><span class="mono">${esc(x.package)}</span> <span>${esc(x.version)}</span> · ${esc(x.repo)}</li>`).join('');
    return `<div><span class="badge warn"><span class="dot"></span>${esc(u.count)} updates available</span>${u.count > 8 ? '<span class="muted small"> showing first 8</span>' : ''}</div><ul class="settings-update-list">${rows}</ul>`;
  }
  /* Local QR code generator for TOTP enrollment (byte mode, ECC M, v1-10).
     Runs entirely in the browser: the secret is never sent to a third party. */
  const QRCode = (() => {
    const ECC_M = [
      null,
      [{ blocks: 1, total: 26, data: 16 }],
      [{ blocks: 1, total: 44, data: 28 }],
      [{ blocks: 1, total: 70, data: 44 }],
      [{ blocks: 2, total: 50, data: 32 }],
      [{ blocks: 2, total: 67, data: 43 }],
      [{ blocks: 4, total: 43, data: 27 }],
      [{ blocks: 4, total: 49, data: 31 }],
      [{ blocks: 2, total: 60, data: 38 }, { blocks: 2, total: 61, data: 39 }],
      [{ blocks: 3, total: 58, data: 36 }, { blocks: 2, total: 59, data: 37 }],
      [{ blocks: 4, total: 69, data: 43 }, { blocks: 1, total: 70, data: 44 }],
    ];
    const ALIGN = [
      null, null, [6, 18], [6, 22], [6, 26], [6, 30],
      [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50],
    ];
    const FORMAT_M = [21522, 20773, 24188, 23371, 17913, 16590, 20375, 19104];
    const VERSION_INFO = [null, null, null, null, null, null, null, 31892, 34236, 39577, 42195];
    const GEN = {
      10: [251, 67, 46, 61, 118, 70, 64, 94, 32, 45],
      16: [120, 104, 107, 109, 102, 161, 76, 3, 91, 191, 147, 169, 182, 194, 225, 120],
      18: [215, 234, 158, 94, 184, 97, 118, 170, 79, 187, 152, 148, 252, 179, 5, 98, 96, 153],
      22: [210, 171, 247, 242, 93, 230, 14, 109, 221, 53, 200, 74, 8, 172, 98, 80, 219, 134, 160, 105, 165, 231],
      24: [229, 121, 135, 48, 211, 117, 251, 126, 159, 180, 169, 152, 192, 226, 228, 218, 111, 0, 117, 232, 87, 96, 227, 21],
      26: [173, 125, 158, 2, 103, 182, 118, 17, 145, 201, 111, 28, 165, 53, 161, 21, 245, 142, 13, 102, 48, 227, 153, 145, 218, 70],
    };
    let GF_EXP = null;
    let GF_LOG = null;
    function initGF() {
      if (GF_EXP) return;
      GF_EXP = new Uint8Array(512);
      GF_LOG = new Uint8Array(256);
      let x = 1;
      for (let i = 0; i < 255; i++) {
        GF_EXP[i] = x;
        GF_LOG[x] = i;
        x <<= 1;
        if (x & 0x100) x ^= 0x11d;
      }
      for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
    }
    function rsError(data, ecLen) {
      const gen = GEN[ecLen];
      const res = new Uint8Array(data.length + ecLen);
      res.set(data);
      for (let k = 0; k < data.length; k++) {
        const coef = res[k];
        if (!coef) continue;
        const lcoef = GF_LOG[coef];
        for (let n = 0; n < ecLen; n++) res[k + 1 + n] ^= GF_EXP[lcoef + gen[n]];
      }
      return res.slice(data.length);
    }
    function capacityBytes(version) {
      return ECC_M[version].reduce((sum, g) => sum + g.blocks * g.data, 0);
    }
    function pickVersion(byteLen) {
      for (let v = 1; v <= 10; v++) {
        const need = 4 + (v < 10 ? 8 : 16) + byteLen * 8;
        if (need <= capacityBytes(v) * 8) return v;
      }
      throw new Error('QR data too long');
    }
    function makeCodewords(text, version) {
      const bytes = new TextEncoder().encode(text);
      const capacity = capacityBytes(version) * 8;
      const bits = [];
      const pushBits = (val, n) => { for (let i = n - 1; i >= 0; i--) bits.push((val >> i) & 1); };
      pushBits(4, 4);
      pushBits(bytes.length, version < 10 ? 8 : 16);
      for (const b of bytes) pushBits(b, 8);
      for (let i = 0; i < Math.min(4, capacity - bits.length); i++) bits.push(0);
      while (bits.length % 8 !== 0) bits.push(0);
      let padIdx = 0;
      while (bits.length < capacity) {
        pushBits(padIdx % 2 === 0 ? 0xec : 0x11, 8);
        padIdx++;
      }
      const dataBytes = new Uint8Array(bits.length / 8);
      for (let i = 0; i < dataBytes.length; i++) {
        let v = 0;
        for (let k = 0; k < 8; k++) v = (v << 1) | bits[i * 8 + k];
        dataBytes[i] = v;
      }
      const dataBlocks = [];
      const ecBlocks = [];
      let pos = 0;
      for (const group of ECC_M[version]) {
        for (let b = 0; b < group.blocks; b++) {
          const block = dataBytes.slice(pos, pos + group.data);
          pos += group.data;
          dataBlocks.push(block);
          ecBlocks.push(rsError(block, group.total - group.data));
        }
      }
      const codewords = [];
      const maxData = Math.max(...dataBlocks.map((b) => b.length));
      for (let i = 0; i < maxData; i++) {
        for (const block of dataBlocks) if (i < block.length) codewords.push(block[i]);
      }
      const maxEc = Math.max(...ecBlocks.map((b) => b.length));
      for (let i = 0; i < maxEc; i++) {
        for (const block of ecBlocks) if (i < block.length) codewords.push(block[i]);
      }
      const out = [];
      for (const b of codewords) for (let k = 7; k >= 0; k--) out.push((b >> k) & 1);
      const remainder = version >= 2 && version <= 6 ? 7 : 0;
      for (let i = 0; i < remainder; i++) out.push(0);
      return out;
    }
    function buildBase(version, dataBits) {
      const size = 17 + 4 * version;
      const matrix = Array.from({ length: size }, () => new Uint8Array(size).fill(2));
      const fn = Array.from({ length: size }, () => new Uint8Array(size));
      const setFn = (r, c, v) => {
        if (r < 0 || c < 0 || r >= size || c >= size) return;
        matrix[r][c] = v;
        fn[r][c] = 1;
      };
      for (let i = 0; i < 9; i++) {
        setFn(i, 8, 0);
        setFn(8, i, 0);
        if (i > 0) {
          setFn(size - i, 8, 0);
          setFn(8, size - i, 0);
        }
      }
      if (version >= 7) {
        for (let i = 0; i < 6; i++) {
          for (let k = 9; k <= 11; k++) {
            setFn(i, size - k, 0);
            setFn(size - k, i, 0);
          }
        }
      }
      for (let i = 8; i < size - 8; i++) {
        const bit = ((i - 8) % 2 === 0) ? 1 : 0;
        setFn(i, 6, bit);
        setFn(6, i, bit);
      }
      const drawFinder = (r0, c0) => {
        for (let r = -1; r <= 7; r++) {
          for (let c = -1; c <= 7; c++) {
            const rr = r0 + r, cc = c0 + c;
            if (rr < 0 || cc < 0 || rr >= size || cc >= size) continue;
            const dark = (r >= 0 && r <= 6 && c >= 0 && c <= 6)
              && (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4));
            setFn(rr, cc, dark ? 1 : 0);
          }
        }
      };
      drawFinder(0, 0);
      drawFinder(0, size - 7);
      drawFinder(size - 7, 0);
      const centers = ALIGN[version];
      if (centers) {
        const first = centers[0], last = centers[centers.length - 1];
        const pattern = [
          [1, 1, 1, 1, 1], [1, 0, 0, 0, 1], [1, 0, 1, 0, 1], [1, 0, 0, 0, 1], [1, 1, 1, 1, 1],
        ];
        for (const x of centers) {
          for (const y of centers) {
            const skip = (x === first && y === first) || (x === first && y === last) || (x === last && y === first);
            if (skip) continue;
            for (let r = 0; r < 5; r++) for (let c = 0; c < 5; c++) setFn(x - 2 + r, y - 2 + c, pattern[r][c]);
          }
        }
      }
      let idx = 0;
      for (let right = size - 1; right > 0; right -= 2) {
        let col = right;
        if (col <= 6) col -= 1;
        for (let vertical = 0; vertical < size; vertical++) {
          for (let z = 0; z < 2; z++) {
            const j = col - z;
            let upwards = ((col & 2) === 0);
            upwards = upwards !== (j < 6);
            const i = upwards ? (size - 1 - vertical) : vertical;
            if (matrix[i][j] === 2 && idx < dataBits.length) {
              matrix[i][j] = dataBits[idx++];
            }
          }
        }
      }
      return { matrix, fn, size, used: idx };
    }
    const MASKS = [
      (i, j) => (i + j) % 2 === 0,
      (i, j) => i % 2 === 0,
      (i, j) => j % 3 === 0,
      (i, j) => (i + j) % 3 === 0,
      (i, j) => (Math.floor(i / 2) + Math.floor(j / 3)) % 2 === 0,
      (i, j) => ((i * j) % 2) + ((i * j) % 3) === 0,
      (i, j) => (((i * j) % 2) + ((i * j) % 3)) % 2 === 0,
      (i, j) => (((i + j) % 2) + ((i * j) % 3)) % 2 === 0,
    ];
    function n3Count(seq) {
      const len = seq.length;
      const pat = [1, 0, 1, 1, 1, 0, 1];
      let count = 0;
      let idx = 0;
      while (idx <= len - 7) {
        let ok = true;
        for (let k = 0; k < 7; k++) if (seq[idx + k] !== pat[k]) { ok = false; break; }
        if (!ok) { idx++; continue; }
        const start = idx;
        const offset = idx + 7;
        let lightBefore = true;
        for (let k = Math.max(start - 4, 0); k < start; k++) if (seq[k]) { lightBefore = false; break; }
        let lightAfter = true;
        for (let k = offset; k < Math.min(offset + 4, len); k++) if (seq[k]) { lightAfter = false; break; }
        if (start === 0 || start === len - 7 || lightBefore || lightAfter) {
          count += 40;
          idx += 7;
        } else {
          idx += 4;
        }
      }
      return count;
    }
    function penalty(matrix) {
      const n = matrix.length;
      let score = 0;
      let dark = 0;
      for (let i = 0; i < n; i++) {
        let prevRow = -1, prevCol = -1, rowRun = 0, colRun = 0;
        const col = new Uint8Array(n);
        for (let j = 0; j < n; j++) {
          const rv = matrix[i][j];
          const cv = matrix[j][i];
          col[j] = cv;
          dark += rv;
          if (rv === prevRow) rowRun++; else { if (rowRun >= 5) score += rowRun - 2; rowRun = 1; }
          if (cv === prevCol) colRun++; else { if (colRun >= 5) score += colRun - 2; colRun = 1; }
          prevRow = rv; prevCol = cv;
          if (i > 0 && j > 0 && rv === matrix[i - 1][j] && rv === matrix[i][j - 1] && rv === matrix[i - 1][j - 1]) score += 3;
        }
        if (rowRun >= 5) score += rowRun - 2;
        if (colRun >= 5) score += colRun - 2;
        score += n3Count(matrix[i]);
        score += n3Count(col);
      }
      const pct = dark * 100 / (n * n);
      score += 10 * Math.floor(Math.abs(pct - 50) / 5);
      return score;
    }
    function placeInfo(matrix, version, mask) {
      const size = matrix.length;
      const fmt = FORMAT_M[mask];
      let voffset = 0, hoffset = 0;
      for (let i = 0; i < 8; i++) {
        const vbit = (fmt >> i) & 1;
        const hbit = (fmt >> (14 - i)) & 1;
        if (i === 6) { voffset++; hoffset = 1; }
        matrix[i + voffset][8] = vbit;
        matrix[8][i + hoffset] = hbit;
        matrix[8][size - 1 - i] = vbit;
        matrix[size - 1 - i][8] = hbit;
      }
      matrix[size - 8][8] = 1;
      if (version >= 7) {
        const vi = VERSION_INFO[version];
        for (let i = 0; i < 6; i++) {
          const b1 = (vi >> (i * 3)) & 1;
          const b2 = (vi >> (i * 3 + 1)) & 1;
          const b3 = (vi >> (i * 3 + 2)) & 1;
          matrix[size - 11][i] = b1; matrix[size - 10][i] = b2; matrix[size - 9][i] = b3;
          matrix[i][size - 11] = b1; matrix[i][size - 10] = b2; matrix[i][size - 9] = b3;
        }
      }
    }
    function encode(text) {
      initGF();
      const bytes = new TextEncoder().encode(text);
      const version = pickVersion(bytes.length);
      const dataBits = makeCodewords(text, version);
      const base = buildBase(version, dataBits);
      if (base.used !== dataBits.length) throw new Error('QR placement mismatch');
      let best = null;
      let bestScore = Infinity;
      let bestMask = 0;
      for (let mask = 0; mask < 8; mask++) {
        const m = base.matrix.map((row) => row.slice());
        const fn = MASKS[mask];
        for (let i = 0; i < base.size; i++) {
          for (let j = 0; j < base.size; j++) {
            if (!base.fn[i][j] && fn(i, j)) m[i][j] ^= 1;
          }
        }
        const score = penalty(m);
        if (score < bestScore) { bestScore = score; best = m; bestMask = mask; }
      }
      placeInfo(best, version, bestMask);
      return best;
    }
    function svg(text) {
      const m = encode(text);
      const n = m.length;
      let d = '';
      for (let y = 0; y < n; y++) {
        for (let x = 0; x < n; x++) if (m[y][x]) d += `M${x} ${y}h1v1h-1z`;
      }
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-4 -4 ${n + 8} ${n + 8}" role="img" aria-label="TOTP QR code" shape-rendering="crispEdges"><rect x="-4" y="-4" width="${n + 8}" height="${n + 8}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
    }
    return { encode, svg };
  })();

  function renderTotpSetupHtml() {
    const setup = state.totpSetup;
    if (!setup || !setup.secret) return '';
    let qrHtml = '';
    try {
      if (setup.uri) qrHtml = `<div class="totp-qr-box" id="pam-totp-qr">${QRCode.svg(setup.uri)}</div>`;
    } catch (_) {
      qrHtml = '';
    }
    return `<div class="totp-setup-panel">
      <div class="card-title">Set up TOTP for ${esc(setup.user)}</div>
      <div class="muted small">Scan the QR code with your authenticator app, then enter the current 6-digit code to enable TOTP. TOTP will be required for sign-in and administrator elevation.</div>
      <div class="totp-qr-layout">
        ${qrHtml}
        <div class="totp-qr-info">
          <div class="totp-qr-steps">
            <div><b>1.</b> Scan the QR code with your authenticator app.</div>
            <div><b>2.</b> Enter the current 6-digit code for <b>${esc(setup.user)}</b>.</div>
            <div><b>3.</b> Click <b>Enable TOTP</b> to finish.</div>
          </div>
          <details class="totp-manual"${qrHtml ? '' : ' open'}>
            <summary>Can't scan? Show manual setup key</summary>
            <div class="totp-secret-grid">
              <div><span>Secret</span><code id="pam-totp-secret">${esc(setup.secret)}</code></div>
              <div><span>otpauth URI</span><code id="pam-totp-uri">${esc(setup.uri || '')}</code></div>
            </div>
          </details>
        </div>
      </div>
      <div class="pam-totp-activate-row">
        <label class="login-field"><span>6-digit code</span><input id="pam-totp-code" type="text" inputmode="numeric" maxlength="6" pattern="[0-9]{6}" autocomplete="one-time-code" placeholder="123456"></label>
        <button class="btn compact" type="button" id="pam-totp-activate-btn">Enable TOTP</button>
        <button class="btn outline compact" type="button" id="pam-totp-cancel-btn">Cancel</button>
      </div>
      <div class="login-error" id="pam-totp-setup-error" role="alert"></div>
    </div>`;
  }
  async function startTotpSetup(username) {
    if (state.busyAction) return;
    state.busyAction = true;
    try {
      const data = await requestJson('/api/pam/totp/setup', {
        method: 'POST', body: JSON.stringify({ username }),
      });
      state.totpSetup = data;
      await loadPam();
      state.busyAction = false;
      if (state.page === 'settings') {
        const view = $('#view');
        const y = view ? view.scrollTop : 0;
        renderSettings();
        if (view) view.scrollTop = y;
      }
    } catch (err) {
      state.busyAction = false;
      if (err.status === 401) return;
      if (err.status === 403 && err.code === 'auth_required') {
        openAuthModal({ type: 'totp-setup', username }, err.message);
        return;
      }
      toast('error', 'TOTP setup failed', err.message || 'request failed');
    }
  }
  function reportScheduleLabel(sched) {
    sched = sched || {};
    if (sched.type === 'interval') return `Every ${Number(sched.every) || 1} ${sched.unit || 'days'}`;
    if (sched.type === 'daily') return `Daily at ${sched.time || '02:30'}`;
    return 'Manual only';
  }
  function reportScheduleOptions(current) {
    const options = [['manual', 'Manual only'], ['interval', 'Interval'], ['daily', 'Daily at time']];
    return options.map(([val, label]) => `<option value="${val}" ${current === val ? 'selected' : ''}>${label}</option>`).join('');
  }
  function reportUnitOptions(current) {
    const options = [['minutes', 'Minutes'], ['hours', 'Hours'], ['days', 'Days']];
    return options.map(([val, label]) => `<option value="${val}" ${current === val ? 'selected' : ''}>${label}</option>`).join('');
  }
  function reportStatusBadge(status) {
    if (status === 'ok') return '<span class="badge ok"><span class="dot"></span>ok</span>';
    if (status === 'error') return '<span class="badge danger"><span class="dot"></span>error</span>';
    return '<span class="muted">—</span>';
  }
  function renderReportSectionHtml() {
    const data = state.report;
    const head = `
      <div class="card-head">
        <div class="card-title">Report &amp; Notification</div>
        <div class="card-sub">Scheduled PDF reports and email delivery · credentials stored root-only</div>
      </div>`;
    if (!data) return `<div class="card settings-card report-card">${head}${loadingHtml('Loading report and notification settings…')}</div>`;
    if (data.error) {
      return `<div class="card settings-card report-card">${head}<div class="alert danger">${icon('alert')}<div><div class="alert-title">Report &amp; Notification unavailable</div><div class="alert-desc">${esc(data.error)}</div></div></div></div>`;
    }
    const rcfg = data.report || {};
    const ecfg = data.email || {};
    const rsch = rcfg.schedule || { type: 'manual', every: 1, unit: 'days', time: '02:30' };
    const esch = ecfg.schedule || { type: 'manual', every: 1, unit: 'days', time: '08:00' };
    const oauth = ecfg.oauth2 || {};
    const reports = Array.isArray(data.reports) ? data.reports : [];
    const logs = Array.isArray(data.logs) ? data.logs : [];
    const latest = reports[0] || null;
    const scheduler = data.scheduler || {};
    const scheduleBadge = scheduler.running ? '<span class="badge ok"><span class="dot"></span>Running</span>' : '<span class="badge"><span class="dot"></span>Stopped</span>';
    const emailReadyBadge = ecfg.ready ? '<span class="badge ok"><span class="dot"></span>Ready</span>' : `<span class="badge warn"><span class="dot"></span>Not ready</span> <span class="muted small">${esc(ecfg.not_ready_reason || 'email is not configured')}</span>`;
    const reportRows = reports.slice(0, 20).map((rep) => {
      const when = rep.created_at ? new Date(rep.created_at).toLocaleString() : '—';
      const emailed = rep.emailed_at ? `<span class="badge ok"><span class="dot"></span>Sent</span> <span class="muted small">${esc(new Date(rep.emailed_at).toLocaleString())}</span>` : (rep.email_status === 'error' ? '<span class="badge danger"><span class="dot"></span>Email failed</span>' : '<span class="muted">—</span>');
      return `<tr>
        <td>${esc(when)}<div class="muted small">${esc(rep.id || '')}</div></td>
        <td><span class="badge">${esc(rep.trigger || 'manual')}</span><div class="muted small">${esc(rep.generated_by || '')}</div></td>
        <td>${esc(Number(rep.pages) || '—')} page${Number(rep.pages) === 1 ? '' : 's'}<div class="muted small">${esc(formatBytes(rep.size || 0))}</div></td>
        <td>${emailed}</td>
        <td class="cell-actions"><div class="conn-actions">
          <button class="btn outline compact" type="button" data-report-download="${esc(rep.id)}">${icon('download')}<span>Download</span></button>
          <button class="btn outline compact" type="button" data-report-send="${esc(rep.id)}">${icon('arrowUp')}<span>Send</span></button>
          <button class="btn outline compact danger" type="button" data-report-delete="${esc(rep.id)}">${icon('x')}<span>Delete</span></button>
        </div></td>
      </tr>`;
    }).join('');
    const logRows = logs.slice(0, 20).map((entry) => {
      const when = entry.ts ? new Date(entry.ts).toLocaleString() : '—';
      return `<tr>
        <td>${esc(when)}</td>
        <td><span class="badge">${esc(entry.action || 'event')}</span></td>
        <td>${reportStatusBadge(entry.status)}</td>
        <td class="report-log-msg">${esc(entry.message || '')}${entry.duration_ms ? `<span class="muted small"> · ${esc(entry.duration_ms)} ms</span>` : ''}</td>
      </tr>`;
    }).join('');
    const rEnabled = !!rcfg.enabled;
    const eEnabled = !!ecfg.schedule_enabled;
    const authMode = ecfg.auth_mode === 'oauth2' ? 'oauth2' : 'smtp';
    const provider = oauth.provider || 'm365';
    return `<div class="card settings-card report-card">
      ${head}
      <div class="report-status-grid">
        <div class="report-status-item"><span>Scheduler</span><div>${scheduleBadge}</div></div>
        <div class="report-status-item"><span>Latest report</span><div>${latest ? `<b>${esc(new Date(latest.created_at).toLocaleString())}</b><div class="muted small">${esc(Number(latest.pages) || '?')} pages · ${esc(formatBytes(latest.size || 0))} · ${esc(latest.trigger || 'manual')}</div>` : '<span class="muted">None generated yet</span>'}</div></div>
        <div class="report-status-item"><span>Next report</span><div>${esc(rcfg.enabled && rcfg.next_run_at ? new Date(rcfg.next_run_at).toLocaleString() : 'Not scheduled')}<div class="muted small">${esc(reportScheduleLabel(rsch))}</div></div></div>
        <div class="report-status-item"><span>Email</span><div>${emailReadyBadge}<div class="muted small">${esc(authMode === 'oauth2' ? `OAuth2 · ${provider}` : 'SMTP')}${ecfg.schedule_enabled && ecfg.next_run_at ? ` · next ${esc(new Date(ecfg.next_run_at).toLocaleString())}` : ''}</div></div></div>
      </div>
      <form id="report-settings-form" autocomplete="off">
        <div class="report-section-head">
          <div class="card-title">System report (PDF)</div>
          <div class="muted small">2–3 page A4 snapshot of host, services, storage, network and BloodCP paths</div>
        </div>
        <div class="report-grid">
          <label class="login-field"><span>Report schedule</span><select id="report-schedule-kind">${reportScheduleOptions(rsch.type || 'manual')}</select></label>
          <label class="login-field report-interval-field"><span>Every</span><input id="report-schedule-every" type="number" min="1" max="1440" step="1" value="${esc(rsch.every || 1)}"></label>
          <label class="login-field report-interval-field"><span>Interval unit</span><select id="report-schedule-unit">${reportUnitOptions(rsch.unit || 'days')}</select></label>
          <label class="login-field report-daily-field"><span>Daily time</span><input id="report-schedule-time" type="time" value="${esc(rsch.time || '02:30')}"></label>
          <label class="login-field"><span>Reports to keep (1–100)</span><input id="report-keep" type="number" min="1" max="100" step="1" value="${esc(rcfg.keep || 20)}"></label>
        </div>
        <div class="report-check-row">
          <label class="backup-check"><input type="checkbox" id="report-enabled" ${rEnabled ? 'checked' : ''}><span>Enable scheduled reports</span></label>
          <label class="backup-check"><input type="checkbox" id="report-email-after" ${rcfg.email_after ? 'checked' : ''}><span>Email report after generating</span></label>
        </div>
        <div class="form-hint">Schedule runs in the server's local timezone. Last report run: ${esc(rcfg.last_run_at ? new Date(rcfg.last_run_at).toLocaleString() : '—')} ${rcfg.last_status ? `· ${esc(rcfg.last_status)}` : ''}${rcfg.last_message ? ` · ${esc(rcfg.last_message)}` : ''}</div>
        <div class="pam-divider"></div>
        <div class="report-section-head">
          <div class="card-title">Email notification</div>
          <div class="muted small">SMTP AUTH or OAuth2 / XOAUTH2 (Microsoft 365, Google, custom)</div>
        </div>
        <div class="report-grid">
          <label class="login-field"><span>Authentication</span>
            <select id="email-auth-mode">
              <option value="smtp" ${authMode === 'smtp' ? 'selected' : ''}>Traditional SMTP (username / password)</option>
              <option value="oauth2" ${authMode === 'oauth2' ? 'selected' : ''}>OAuth2 / XOAUTH2 (M365, Google, custom)</option>
            </select>
          </label>
          <label class="login-field"><span>SMTP host</span><input id="email-host" type="text" spellcheck="false" placeholder="smtp.example.com" value="${esc(ecfg.host || '')}"></label>
          <label class="login-field"><span>SMTP port</span><input id="email-port" type="number" min="1" max="65535" step="1" value="${esc(ecfg.port || 587)}"></label>
          <label class="login-field"><span>Connection security</span>
            <select id="email-security">
              <option value="starttls" ${(ecfg.security || 'starttls') === 'starttls' ? 'selected' : ''}>STARTTLS (recommended)</option>
              <option value="tls" ${ecfg.security === 'tls' ? 'selected' : ''}>TLS / SMTPS</option>
              <option value="none" ${ecfg.security === 'none' ? 'selected' : ''}>None (not recommended)</option>
            </select>
          </label>
          <label class="login-field"><span>Username / mailbox</span><input id="email-username" type="text" spellcheck="false" autocomplete="off" placeholder="user@example.com" value="${esc(ecfg.username || '')}"></label>
          <label class="login-field report-oauth-field"><span>OAuth2 provider</span>
            <select id="email-oauth-provider">
              <option value="m365" ${provider === 'm365' ? 'selected' : ''}>Microsoft 365 / Outlook</option>
              <option value="google" ${provider === 'google' ? 'selected' : ''}>Google Workspace / Gmail</option>
              <option value="custom" ${provider === 'custom' ? 'selected' : ''}>Custom OAuth2 provider</option>
            </select>
          </label>
        </div>
        <div class="report-grid report-auth-smtp" id="email-smtp-fields">
          <label class="login-field span2"><span>SMTP password ${ecfg.has_smtp_password ? '· stored securely' : ''}</span><input id="email-password" type="password" autocomplete="new-password" placeholder="${ecfg.has_smtp_password ? 'Leave blank to keep the stored password' : 'SMTP password'}"></label>
        </div>
        <div class="report-grid report-auth-oauth" id="email-oauth-fields">
          <label class="login-field"><span>OAuth2 client ID</span><input id="email-oauth-client-id" type="text" spellcheck="false" autocomplete="off" value="${esc(oauth.client_id || '')}"></label>
          <label class="login-field"><span>Client secret ${oauth.has_client_secret ? '· stored' : ''}</span><input id="email-oauth-client-secret" type="password" autocomplete="new-password" placeholder="${oauth.has_client_secret ? 'Leave blank to keep stored secret' : 'Client secret (if required)'}"></label>
          <label class="login-field"><span>Refresh token ${oauth.has_refresh_token ? '· stored' : ''}</span><input id="email-oauth-refresh-token" type="password" autocomplete="new-password" placeholder="${oauth.has_refresh_token ? 'Leave blank to keep stored token' : 'Refresh token'}"></label>
          <label class="login-field"><span>Access token (optional) ${oauth.has_access_token ? '· stored' : ''}</span><input id="email-oauth-access-token" type="password" autocomplete="new-password" placeholder="${oauth.has_access_token ? 'Leave blank to keep stored token' : 'Short-lived access token'}"></label>
          <label class="login-field"><span>Token URL</span><input id="email-oauth-token-url" type="text" spellcheck="false" placeholder="https://login.microsoftonline.com/common/oauth2/v2.0/token" value="${esc(oauth.token_url || '')}"></label>
          <label class="login-field"><span>Scope</span><input id="email-oauth-scope" type="text" spellcheck="false" value="${esc(oauth.scope || '')}"></label>
        </div>
        <div class="report-grid">
          <label class="login-field"><span>From address</span><input id="email-from-address" type="text" spellcheck="false" placeholder="bloodcp@example.com" value="${esc(ecfg.from_address || '')}"></label>
          <label class="login-field"><span>From name</span><input id="email-from-name" type="text" value="${esc(ecfg.from_name || 'BloodCP')}"></label>
          <label class="login-field"><span>Subject prefix</span><input id="email-subject-prefix" type="text" value="${esc(ecfg.subject_prefix || '[BloodCP]')}"></label>
          <label class="login-field span2"><span>Recipients (comma, semicolon or newline separated)</span><textarea id="email-recipients" class="backup-textarea" rows="3" placeholder="admin@example.com">${esc((ecfg.recipients || []).join('\n'))}</textarea></label>
        </div>
        <div class="report-check-row">
          <label class="backup-check"><input type="checkbox" id="email-insecure-tls" ${ecfg.insecure_tls ? 'checked' : ''}><span>Skip TLS certificate verification (insecure; local testing only)</span></label>
        </div>
        <div class="pam-divider"></div>
        <div class="report-section-head">
          <div class="card-title">Scheduled email notifications</div>
          <div class="muted small">Status email with optional fresh PDF attachment</div>
        </div>
        <div class="report-grid">
          <label class="login-field"><span>Email schedule</span><select id="email-schedule-kind">${reportScheduleOptions(esch.type || 'manual')}</select></label>
          <label class="login-field report-email-interval-field"><span>Every</span><input id="email-schedule-every" type="number" min="1" max="1440" step="1" value="${esc(esch.every || 1)}"></label>
          <label class="login-field report-email-interval-field"><span>Interval unit</span><select id="email-schedule-unit">${reportUnitOptions(esch.unit || 'days')}</select></label>
          <label class="login-field report-email-daily-field"><span>Daily time</span><input id="email-schedule-time" type="time" value="${esc(esch.time || '08:00')}"></label>
        </div>
        <div class="report-check-row">
          <label class="backup-check"><input type="checkbox" id="email-schedule-enabled" ${eEnabled ? 'checked' : ''}><span>Enable scheduled email notifications</span></label>
          <label class="backup-check"><input type="checkbox" id="email-attach-report" ${ecfg.attach_report !== false ? 'checked' : ''}><span>Generate and attach a fresh PDF report</span></label>
        </div>
        <div class="form-hint">Last email: ${esc(ecfg.last_sent_at ? new Date(ecfg.last_sent_at).toLocaleString() : '—')} ${ecfg.last_status ? `· ${esc(ecfg.last_status)}` : ''}${ecfg.last_message ? ` · ${esc(ecfg.last_message)}` : ''}</div>
        <div class="login-error" id="report-form-error" role="alert"></div>
        <div class="btn-row report-actions">
          <button class="btn" type="submit" id="report-save-btn">Save report &amp; email settings</button>
          <button class="btn outline" type="button" id="report-generate-btn">${icon('snapshot')}<span>Generate report now</span></button>
          <button class="btn outline" type="button" id="email-test-btn">${icon('check')}<span>Send test email</span></button>
          <button class="btn outline" type="button" id="email-send-latest-btn">${icon('arrowUp')}<span>Send latest report</span></button>
          <button class="btn outline compact" type="button" id="report-refresh-btn">${icon('refresh')}<span>Refresh</span></button>
        </div>
      </form>
      <div class="report-list-section">
        <div class="report-list-head">
          <div><div class="card-title">Generated reports</div><div class="muted small">Stored root-only in <code>/var/lib/bloodcp/report/files</code> · newest first</div></div>
        </div>
        <div class="report-table-wrap"><table class="svc-table report-table">
          <thead><tr><th>Generated</th><th style="width:150px">Trigger</th><th style="width:140px">Pages / size</th><th style="width:170px">Email</th><th style="width:250px;text-align:right">Actions</th></tr></thead>
          <tbody>${reportRows || '<tr><td colspan="5" class="svc-empty">No reports generated yet. Use “Generate report now” or enable a schedule.</td></tr>'}</tbody>
        </table></div>
      </div>
      <div class="report-list-section report-log-section">
        <div class="report-list-head">
          <div><div class="card-title">Report &amp; notification activity</div><div class="muted small">Last ${esc(logs.length)} operations · newest first</div></div>
        </div>
        <div class="report-logs-wrap"><table class="svc-table report-logs-table">
          <thead><tr><th style="width:180px">Time</th><th style="width:150px">Action</th><th style="width:90px">Status</th><th>Message</th></tr></thead>
          <tbody>${logRows || '<tr><td colspan="4" class="svc-empty">No report or notification operations yet.</td></tr>'}</tbody>
        </table></div>
      </div>
    </div>`;
  }

  function syncReportFieldVisibility() {
    const rKind = $('#report-schedule-kind');
    if (rKind) {
      const kind = rKind.value;
      document.querySelectorAll('#view .report-interval-field').forEach((el) => { el.hidden = kind !== 'interval'; });
      document.querySelectorAll('#view .report-daily-field').forEach((el) => { el.hidden = kind !== 'daily'; });
    }
    const eKind = $('#email-schedule-kind');
    if (eKind) {
      const kind = eKind.value;
      document.querySelectorAll('#view .report-email-interval-field').forEach((el) => { el.hidden = kind !== 'interval'; });
      document.querySelectorAll('#view .report-email-daily-field').forEach((el) => { el.hidden = kind !== 'daily'; });
    }
    const auth = $('#email-auth-mode');
    if (auth) {
      const oauth = auth.value === 'oauth2';
      const smtpBox = $('#email-smtp-fields');
      const oauthBox = $('#email-oauth-fields');
      if (smtpBox) smtpBox.hidden = oauth;
      if (oauthBox) oauthBox.hidden = !oauth;
      document.querySelectorAll('#view .report-oauth-field').forEach((el) => { el.hidden = !oauth; });
      if (oauth) syncOAuthProviderDefaults(false);
    }
  }
  function syncOAuthProviderDefaults(fill) {
    const sel = $('#email-oauth-provider');
    if (!sel) return;
    const presets = {
      m365: { host: 'smtp.office365.com', port: '587', security: 'starttls', token_url: 'https://login.microsoftonline.com/common/oauth2/v2.0/token', scope: 'https://outlook.office.com/SMTP.Send offline_access' },
      google: { host: 'smtp.gmail.com', port: '587', security: 'starttls', token_url: 'https://oauth2.googleapis.com/token', scope: 'https://mail.google.com/' },
      custom: { host: '', port: '587', security: 'starttls', token_url: '', scope: '' },
    };
    const p = presets[sel.value] || presets.custom;
    const tokenEl = $('#email-oauth-token-url');
    const scopeEl = $('#email-oauth-scope');
    if (tokenEl) tokenEl.placeholder = p.token_url || 'https://example.com/oauth/token';
    if (scopeEl) scopeEl.placeholder = p.scope || 'mail.send offline_access';
    if (!fill) return;
    const hostEl = $('#email-host');
    const portEl = $('#email-port');
    const secEl = $('#email-security');
    if (hostEl && (!hostEl.value.trim() || Object.values(presets).some((x) => x.host && x.host === hostEl.value.trim()))) hostEl.value = p.host;
    if (portEl && (!portEl.value || portEl.value === '587')) portEl.value = p.port;
    if (secEl && p.security) secEl.value = p.security;
    if (tokenEl && p.token_url) tokenEl.value = p.token_url;
    if (scopeEl && p.scope) scopeEl.value = p.scope;
  }
  async function downloadReportFile(reportId) {
    try {
      const res = await fetch(`/api/report/download?id=${encodeURIComponent(reportId)}`, { credentials: 'same-origin' });
      if (!res.ok) {
        let msg = `HTTP ${res.status}`;
        try { const data = await res.json(); msg = (data && (data.message || data.error)) || msg; } catch (_) {}
        throw new Error(msg);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `bloodcp-report-${reportId}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      toast('ok', 'Report downloaded', `bloodcp-report-${reportId}.pdf`);
    } catch (err) {
      toast('error', 'Report download failed', err.message || 'request failed');
    }
  }
  function interfaceCardHtml() {
    const mode = state.uiMode === 'classic' ? 'classic' : 'desktop';
    return `<div class="card settings-card" id="interface-card">
      <div class="card-head">
        <div class="card-title">Interface</div>
        <div class="card-sub">Personal workspace layout · saves and signs you out so the choice applies at next sign-in</div>
      </div>
      <form id="ui-mode-form" autocomplete="off">
        <div class="form-grid settings-grid">
          <label class="login-field"><span>Workspace mode</span>
            <select id="ui-mode-select">
              <option value="desktop" ${mode === 'desktop' ? 'selected' : ''}>Desktop — dock and windows (default)</option>
              <option value="classic" ${mode === 'classic' ? 'selected' : ''}>Classic — sidebar navigation</option>
            </select>
          </label>
        </div>
        <div class="form-hint">Desktop mode opens each section in a separate window inside a desktop shell. Changing this setting signs you out.</div>
        <div class="login-error" id="ui-mode-error" role="alert"></div>
        <div class="form-actions"><button class="btn" type="submit" id="ui-mode-save">Save &amp; sign out</button></div>
      </form>
    </div>`;
  }
  function bindInterfaceForm() {
    const form = $('#ui-mode-form');
    if (!form) return;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const select = $('#ui-mode-select');
      const errEl = $('#ui-mode-error');
      const btn = $('#ui-mode-save');
      const mode = select && select.value === 'desktop' ? 'desktop' : 'classic';
      if (errEl) errEl.textContent = '';
      if (mode === (state.uiMode === 'classic' ? 'classic' : 'desktop')) {
        if (errEl) errEl.textContent = 'This workspace mode is already active. Choose the other mode to apply a change.';
        return;
      }
      if (btn) btn.disabled = true;
      try {
        const res = await requestJson('/api/ui-pref', { method: 'POST', body: JSON.stringify({ ui_mode: mode }) });
        state.uiMode = res && res.ui_mode === 'classic' ? 'classic' : 'desktop';
        const label = state.uiMode === 'desktop' ? 'Desktop' : 'Classic';
        const msg = `Interface mode saved: ${label}. Sign in again to apply it.`;
        if (EMBED) {
          if (window.parent !== window) window.parent.postMessage({ type: 'bloodcp:relogin', message: msg }, location.origin);
          if (btn) btn.disabled = false;
        } else {
          await logoutNow(msg);
        }
      } catch (err) {
        if (btn) btn.disabled = false;
        if (errEl && err.status !== 401) errEl.textContent = err.message || 'Could not save interface mode.';
      }
    });
  }
  function renderSettings() {
    const view = $('#view');
    if (!state.admin) {
      view.innerHTML = `<div class="settings-page">${interfaceCardHtml()}<div class="alert danger">${icon('alert')}<div><div class="alert-title">Administrator access required</div><div class="alert-desc">The remaining settings are restricted to accounts in an administrative group.</div></div></div>`;
      bindInterfaceForm();
      return;
    }
    if (state.settingsError) {
      view.innerHTML = `<div class="settings-page">${interfaceCardHtml()}<div class="alert danger">${icon('alert')}<div><div class="alert-title">Could not load settings</div><div class="alert-desc">${esc(state.settingsError)}</div></div></div>`;
      bindInterfaceForm();
      return;
    }
    if (!state.settings) { view.innerHTML = loadingHtml('Loading settings…'); return; }
    const s = state.settings;
    const interfaceCard = interfaceCardHtml();
    const notify = String(Number(s.notification_timeout_ms || 2000) / 1000);
    const pam = state.pam;
    const pamError = pam && pam.error ? pam.error : '';
    const pol = (pam && pam.password_policy) || { minlen: 8, minclass: 0, maxrepeat: 0, maxsequence: 0, retry: 3, pass_max_days: 99999, pass_min_days: 0, pass_warn_age: 7 };
    const totpRows = (pam && Array.isArray(pam.totp)) ? pam.totp : [];
    const brute = (pam && pam.brute_force) || { max_attempts: 5, window_secs: 300, lockout_secs: 300 };
    const totpTableRows = totpRows.map((row) => {
      const status = row.enabled ? '<span class="badge ok"><span class="dot"></span>Enabled</span>' : (row.pending ? '<span class="badge warn"><span class="dot"></span>Pending</span>' : '<span class="muted">Disabled</span>');
      const action = row.enabled
        ? `<button class="btn outline compact danger" type="button" data-pam-totp-disable="${esc(row.user)}">${icon('x')}<span>Disable</span></button>`
        : `<button class="btn outline compact" type="button" data-pam-totp-setup="${esc(row.user)}">${icon('key')}<span>${row.pending ? 'Restart setup' : 'Set up TOTP'}</span></button>`;
      return `<tr><td class="mono">${esc(row.user)}</td><td>${status}</td><td class="cell-actions"><div class="conn-actions">${action}</div></td></tr>`;
    }).join('');
    view.innerHTML = `
      <div class="settings-page">
        ${interfaceCard}
        <div class="card settings-card">
          <div class="card-head">
            <div class="card-title">Session &amp; interface</div>
            <div class="card-sub">Server-side defaults for BloodCP · changes require administrator elevation</div>
          </div>
          <form id="settings-form" autocomplete="off">
            <div class="form-grid settings-grid">
              <label class="login-field"><span>Session timeout (seconds)</span><input id="settings-timeout" type="number" min="30" max="604800" step="1" value="${esc(s.session_timeout_secs || 900)}" required></label>
              <label class="login-field"><span>Default mode</span>
                <select id="settings-theme">
                  <option value="dark" ${s.default_theme === 'dark' ? 'selected' : ''}>Dark</option>
                  <option value="light" ${s.default_theme === 'light' ? 'selected' : ''}>Light</option>
                </select>
              </label>
              <label class="login-field"><span>Notification timeout (seconds)</span><input id="settings-notify" type="number" min="0.2" max="60" step="0.1" value="${esc(notify)}" required></label>
              <label class="login-field"><span>VNC bind IP</span><input id="settings-vnc-bind" type="text" spellcheck="false" placeholder="127.0.0.1" value="${esc(s.vnc_bind_ip || '127.0.0.1')}" required></label>
              <label class="login-field"><span>Log lines (min 80)</span><input id="settings-log-lines" type="number" min="80" max="10000" step="1" value="${esc(s.log_lines || 80)}" required></label>
              <label class="login-field"><span>Audit events (min 100)</span><input id="settings-audit-events" type="number" min="100" max="10000" step="1" value="${esc(s.audit_events || 100)}" required></label>
            </div>
            <div class="login-error" id="settings-error" role="alert"></div>
            <div class="form-actions"><button class="btn" type="submit" id="settings-save">Save settings</button></div>
          </form>
        </div>
        <div class="card settings-card">
          <div class="card-head">
            <div class="card-title">Branding</div>
            <div class="card-sub">Logo and favicon for the login screen and console · SVG, PNG, JPEG or ICO up to 512 KB</div>
          </div>
          <div class="branding-grid">
            <div class="branding-item">
              <div class="branding-preview"><img id="settings-logo-preview" src="${esc(s.logo_url || '/favicon.svg')}" alt="Current logo"></div>
              <div class="branding-body">
                <div class="branding-name">Logo</div>
                <div class="muted small">Used in the login card and sidebar brand (built-in droplet-cog by default).</div>
                <input type="file" id="settings-logo-file" accept=".svg,.png,.jpg,.jpeg,.ico,image/*" hidden>
                <div class="btn-row">
                  <button class="btn outline compact" type="button" id="settings-logo-upload">${icon('arrowUp')}<span>Upload logo</span></button>
                  <button class="btn outline compact" type="button" id="settings-logo-reset" ${s.has_logo ? '' : 'disabled'}>${icon('restart')}<span>Reset</span></button>
                </div>
              </div>
            </div>
            <div class="branding-item">
              <div class="branding-preview favicon-preview"><img id="settings-favicon-preview" src="${esc(s.favicon_url || '/favicon.svg')}" alt="Current favicon"></div>
              <div class="branding-body">
                <div class="branding-name">Favicon</div>
                <div class="muted small">Browser tab icon served at <code>/api/branding/favicon</code> when custom.</div>
                <input type="file" id="settings-favicon-file" accept=".svg,.png,.jpg,.jpeg,.ico,image/*" hidden>
                <div class="btn-row">
                  <button class="btn outline compact" type="button" id="settings-favicon-upload">${icon('arrowUp')}<span>Upload favicon</span></button>
                  <button class="btn outline compact" type="button" id="settings-favicon-reset" ${s.has_favicon ? '' : 'disabled'}>${icon('restart')}<span>Reset</span></button>
                </div>
              </div>
            </div>
          </div>
        </div>
        <div class="card settings-card">
          <div class="card-head">
            <div class="card-title">Operations</div>
            <div class="card-sub">Package update check and node power controls · actions require administrator elevation</div>
          </div>
          <div class="settings-ops-grid">
            <div class="settings-op">
              <div class="settings-op-title">Updates</div>
              <div class="muted small">Runs <code>dnf check-update</code> and lists available package updates. It does not install or modify packages.</div>
              <div class="btn-row"><button class="btn outline compact" type="button" id="ops-check-updates">${icon('refresh')}<span>Check updates</span></button></div>
              <div class="settings-op-result" id="ops-updates-result">${updatesResultHtml()}</div>
            </div>
            <div class="settings-op">
              <div class="settings-op-title">Power</div>
              <div class="muted small">Immediately reboot or shut down this node. Active sessions, VMs and services are interrupted.</div>
              <div class="btn-row">
                <button class="btn outline compact danger" type="button" data-res-kind="system" data-res-target="power" data-res-action="reboot" data-res-label="Reboot node" data-confirm-title="Reboot node" data-confirm="Reboot this server now? Active sessions, VMs and services will be interrupted." data-confirm-ok="Reboot">${icon('restart')}<span>Reboot</span></button>
                <button class="btn outline compact danger" type="button" data-res-kind="system" data-res-target="power" data-res-action="shutdown" data-res-label="Shut down node" data-confirm-title="Shut down node" data-confirm="Shut down this server now? Active sessions, VMs and services will stop and stay offline until powered on." data-confirm-ok="Shut down">${icon('power')}<span>Shut down</span></button>
              </div>
            </div>
          </div>
        </div>
        <div class="card settings-card">
          <div class="card-head">
            <div class="card-title">Advanced PAM settings</div>
            <div class="card-sub">Password policy, TOTP second factor and brute-force lockout</div>
          </div>
          ${pamError ? `<div class="alert danger">${icon('alert')}<div><div class="alert-title">PAM settings unavailable</div><div class="alert-desc">${esc(pamError)}</div></div></div>` : (!pam ? loadingHtml('Loading PAM settings…') : `
          <form id="pam-policy-form" autocomplete="off">
            <div class="form-grid settings-grid">
              <label class="login-field"><span>Minimum password length</span><input id="pam-minlen" type="number" min="8" max="64" step="1" value="${esc(pol.minlen)}" required></label>
              <label class="login-field"><span>Minimum character classes</span><input id="pam-minclass" type="number" min="0" max="4" step="1" value="${esc(pol.minclass)}" required></label>
              <label class="login-field"><span>Max repeated characters</span><input id="pam-maxrepeat" type="number" min="0" max="10" step="1" value="${esc(pol.maxrepeat)}" required></label>
              <label class="login-field"><span>Max sequence length</span><input id="pam-maxsequence" type="number" min="0" max="10" step="1" value="${esc(pol.maxsequence)}" required></label>
              <label class="login-field"><span>Retry attempts</span><input id="pam-retry" type="number" min="1" max="5" step="1" value="${esc(pol.retry)}" required></label>
              <label class="login-field"><span>Max password age (days)</span><input id="pam-max-days" type="number" min="0" max="99999" step="1" value="${esc(pol.pass_max_days)}" required></label>
              <label class="login-field"><span>Min password age (days)</span><input id="pam-min-days" type="number" min="0" max="30" step="1" value="${esc(pol.pass_min_days)}" required></label>
              <label class="login-field"><span>Expiry warning age (days)</span><input id="pam-warn-age" type="number" min="0" max="60" step="1" value="${esc(pol.pass_warn_age)}" required></label>
            </div>
            <div class="form-hint">Writes <code>/etc/security/pwquality.conf.d/99-bloodcp.conf</code>, <code>/etc/login.defs</code> aging fields and applies <code>chage</code> to standard accounts.</div>
            <div class="login-error" id="pam-policy-error" role="alert"></div>
            <div class="form-actions"><button class="btn" type="submit" id="pam-policy-save">Save password policy</button></div>
          </form>
          <div class="pam-divider"></div>
          <div class="pam-totp-head">
            <div class="card-title">TOTP two-factor authentication</div>
            <div class="card-sub">Require a 6-digit authenticator code after the password on sign-in and administrator elevation</div>
          </div>
          <div class="pam-totp-card"><table class="svc-table share-table pam-totp-table">
            <thead><tr><th>User</th><th style="width:180px">Status</th><th style="width:180px;text-align:right">Actions</th></tr></thead>
            <tbody>${totpTableRows || '<tr><td colspan="3" class="svc-empty">No standard local accounts.</td></tr>'}</tbody>
          </table></div>
          ${renderTotpSetupHtml()}
          <div class="pam-brute"><b>Brute-force lockout:</b> ${esc(brute.max_attempts)} failed sign-in/elevation attempts per user or IP within ${esc(Math.round(Number(brute.window_secs || 300) / 60))} minutes locks attempts for ${esc(Math.round(Number(brute.lockout_secs || 300) / 60))} minutes; events are audited.</div>
          `)}
        </div>
        ${renderReportSectionHtml()}
      </div>`;
    $('#settings-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const err = $('#settings-error');
      if (err) err.textContent = '';
      const ttl = Number($('#settings-timeout').value);
      if (!Number.isInteger(ttl) || ttl < 30 || ttl > 604800) {
        if (err) err.textContent = 'Session timeout must be a whole number between 30 and 604800 seconds.';
        return;
      }
      const notifySec = Number($('#settings-notify').value);
      if (!Number.isFinite(notifySec) || notifySec < 0.2 || notifySec > 60) {
        if (err) err.textContent = 'Notification timeout must be between 0.2 and 60 seconds.';
        return;
      }
      const notifyMs = Math.round(notifySec * 1000);
      const logLines = Number($('#settings-log-lines').value);
      if (!Number.isInteger(logLines) || logLines < 80 || logLines > 10000) {
        if (err) err.textContent = 'Log lines must be a whole number between 80 and 10000.';
        return;
      }
      const auditEvents = Number($('#settings-audit-events').value);
      if (!Number.isInteger(auditEvents) || auditEvents < 100 || auditEvents > 10000) {
        if (err) err.textContent = 'Audit events must be a whole number between 100 and 10000.';
        return;
      }
      const theme = $('#settings-theme').value;
      const vncBind = $('#settings-vnc-bind').value.trim();
      if (!/^(?:\d{1,3}\.){3}\d{1,3}$/.test(vncBind) || vncBind.split('.').some((p) => Number(p) > 255)) {
        if (err) err.textContent = 'VNC bind IP must be an IPv4 address such as 127.0.0.1 or 0.0.0.0.';
        return;
      }
      doResourceAction('settings', 'settings', 'save', 'Save settings', {
        session_timeout_secs: String(ttl), default_theme: theme, notification_timeout_ms: String(notifyMs), vnc_bind_ip: vncBind,
        log_lines: String(logLines), audit_events: String(auditEvents),
      });
    });
    const bindBrand = (kind, fileId, uploadId, resetId) => {
      const fileEl = $('#' + fileId);
      const uploadBtn = $('#' + uploadId);
      const resetBtn = $('#' + resetId);
      if (uploadBtn && fileEl) uploadBtn.addEventListener('click', () => fileEl.click());
      if (fileEl) fileEl.addEventListener('change', async () => {
        const file = fileEl.files && fileEl.files[0];
        fileEl.value = '';
        if (!file) return;
        if (file.size > 524288) { toast('error', 'Branding image too large', 'Use SVG, PNG, JPEG or ICO up to 512 KB.'); return; }
        const buf = await file.arrayBuffer();
        doResourceAction('settings', 'settings', 'set-branding', `Upload ${kind}`, {
          brand_type: kind, brand_data: bytesToBase64(new Uint8Array(buf)),
        });
      });
      if (resetBtn) resetBtn.addEventListener('click', async () => {
        if (resetBtn.disabled) return;
        const ok = await confirmAction(`Reset ${kind}`, `Reset the custom ${kind} to the built-in BloodCP image?`, 'Reset');
        if (!ok) return;
        doResourceAction('settings', 'settings', 'reset-branding', `Reset ${kind}`, { brand_type: kind });
      });
    };
    bindBrand('logo', 'settings-logo-file', 'settings-logo-upload', 'settings-logo-reset');
    bindBrand('favicon', 'settings-favicon-file', 'settings-favicon-upload', 'settings-favicon-reset');
    const updatesBtn = $('#ops-check-updates');
    if (updatesBtn) updatesBtn.addEventListener('click', async () => {
      if (updatesBtn.disabled) return;
      updatesBtn.disabled = true;
      const result = $('#ops-updates-result');
      if (result) result.innerHTML = '<span class="muted small">Checking repositories…</span>';
      try {
        state.operationsUpdates = await requestJson('/api/operations/updates');
      } catch (err) {
        if (err.status === 401) return;
        state.operationsUpdates = { error: err.message || 'Update check failed.' };
      } finally {
        updatesBtn.disabled = false;
      }
      if (result) result.innerHTML = updatesResultHtml();
    });
    const policyForm = $('#pam-policy-form');
    if (policyForm) policyForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const err = $('#pam-policy-error');
      if (err) err.textContent = '';
      const fields = [
        ['pam-minlen', 'pam_minlen', 8, 64, 'Minimum length'],
        ['pam-minclass', 'pam_minclass', 0, 4, 'Minimum character classes'],
        ['pam-maxrepeat', 'pam_maxrepeat', 0, 10, 'Max repeated characters'],
        ['pam-maxsequence', 'pam_maxsequence', 0, 10, 'Max sequence length'],
        ['pam-retry', 'pam_retry', 1, 5, 'Retry attempts'],
        ['pam-max-days', 'pam_max_days', 0, 99999, 'Max password age'],
        ['pam-min-days', 'pam_min_days', 0, 30, 'Min password age'],
        ['pam-warn-age', 'pam_warn_age', 0, 60, 'Warning age'],
      ];
      const payload = {};
      for (const [id, key, lo, hi, label] of fields) {
        const val = Number($('#' + id).value);
        if (!Number.isInteger(val) || val < lo || val > hi) {
          if (err) err.textContent = `${label} must be a whole number between ${lo} and ${hi}.`;
          return;
        }
        payload[key] = String(val);
      }
      doResourceAction('pam', 'pam', 'save-policy', 'Save PAM password policy', payload);
    });
    view.querySelectorAll('[data-pam-totp-setup]').forEach((btn) => {
      btn.addEventListener('click', () => startTotpSetup(btn.dataset.pamTotpSetup));
    });
    view.querySelectorAll('[data-pam-totp-disable]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const username = btn.dataset.pamTotpDisable;
        const ok = await confirmAction('Disable TOTP', `Disable TOTP two-factor authentication for ${username}?`, 'Disable');
        if (!ok) return;
        doResourceAction('pam', `totp:${username}`, 'totp-disable', `Disable TOTP for ${username}`);
      });
    });
    const activateTotpBtn = $('#pam-totp-activate-btn');
    if (activateTotpBtn) activateTotpBtn.addEventListener('click', () => {
      const setup = state.totpSetup;
      const codeEl = $('#pam-totp-code');
      const err = $('#pam-totp-setup-error');
      const code = codeEl ? codeEl.value.trim() : '';
      if (!setup || !setup.user) return;
      if (!/^[0-9]{6}$/.test(code)) { if (err) err.textContent = 'Enter the 6-digit authenticator code.'; if (codeEl) codeEl.focus(); return; }
      if (err) err.textContent = '';
      doResourceAction('pam', `totp:${setup.user}`, 'totp-activate', `Enable TOTP for ${setup.user}`, { totp_code: code });
    });
    const cancelTotpBtn = $('#pam-totp-cancel-btn');
    if (cancelTotpBtn) cancelTotpBtn.addEventListener('click', () => {
      const setup = state.totpSetup;
      state.totpSetup = null;
      renderSettings();
      if (setup && setup.user) {
        doResourceAction('pam', `totp:${setup.user}`, 'totp-cancel', `Cancel TOTP setup for ${setup.user}`);
      }
    });
    const reportForm = $('#report-settings-form');
    if (reportForm) {
      syncReportFieldVisibility();
      const rKind = $('#report-schedule-kind');
      if (rKind) rKind.addEventListener('change', syncReportFieldVisibility);
      const eKind = $('#email-schedule-kind');
      if (eKind) eKind.addEventListener('change', syncReportFieldVisibility);
      const authSel = $('#email-auth-mode');
      if (authSel) authSel.addEventListener('change', () => { syncReportFieldVisibility(); if (authSel.value === 'oauth2') syncOAuthProviderDefaults(true); });
      const provSel = $('#email-oauth-provider');
      if (provSel) provSel.addEventListener('change', () => syncOAuthProviderDefaults(true));
      reportForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const err = $('#report-form-error');
        if (err) err.textContent = '';
        const rk = $('#report-schedule-kind').value;
        const rTime = $('#report-schedule-time').value;
        if (!/^\d{2}:\d{2}$/.test(rTime)) { if (err) err.textContent = 'Daily report time must be HH:MM.'; return; }
        const ek = $('#email-schedule-kind').value;
        const eTime = $('#email-schedule-time').value;
        if (!/^\d{2}:\d{2}$/.test(eTime)) { if (err) err.textContent = 'Daily email time must be HH:MM.'; return; }
        const keep = Number($('#report-keep').value);
        if (!Number.isInteger(keep) || keep < 1 || keep > 100) { if (err) err.textContent = 'Reports to keep must be a whole number between 1 and 100.'; return; }
        doResourceAction('report', 'report', 'report-save', 'Save report & notification settings', {
          report_schedule_kind: rk,
          report_schedule_every: $('#report-schedule-every').value.trim(),
          report_schedule_unit: $('#report-schedule-unit').value,
          report_schedule_time: rTime,
          report_enabled: $('#report-enabled').checked ? '1' : '0',
          report_keep: String(keep),
          report_email_after: $('#report-email-after').checked ? '1' : '0',
          email_auth_mode: $('#email-auth-mode').value,
          email_host: $('#email-host').value.trim(),
          email_port: $('#email-port').value.trim(),
          email_security: $('#email-security').value,
          email_username: $('#email-username').value.trim(),
          email_password: $('#email-password').value,
          email_from_address: $('#email-from-address').value.trim(),
          email_from_name: $('#email-from-name').value.trim(),
          email_recipients: $('#email-recipients').value.trim(),
          email_subject_prefix: $('#email-subject-prefix').value.trim(),
          email_insecure_tls: $('#email-insecure-tls').checked ? '1' : '0',
          email_oauth_provider: $('#email-oauth-provider').value,
          email_oauth_client_id: $('#email-oauth-client-id').value.trim(),
          email_oauth_client_secret: $('#email-oauth-client-secret').value,
          email_oauth_refresh_token: $('#email-oauth-refresh-token').value,
          email_oauth_access_token: $('#email-oauth-access-token').value,
          email_oauth_token_url: $('#email-oauth-token-url').value.trim(),
          email_oauth_scope: $('#email-oauth-scope').value.trim(),
          email_schedule_kind: ek,
          email_schedule_every: $('#email-schedule-every').value.trim(),
          email_schedule_unit: $('#email-schedule-unit').value,
          email_schedule_time: eTime,
          email_schedule_enabled: $('#email-schedule-enabled').checked ? '1' : '0',
          email_attach_report: $('#email-attach-report').checked ? '1' : '0',
        });
      });
      const genBtn = $('#report-generate-btn');
      if (genBtn) genBtn.addEventListener('click', () => doResourceAction('report', 'report', 'report-generate', 'Generate system report'));
      const testBtn = $('#email-test-btn');
      if (testBtn) testBtn.addEventListener('click', () => doResourceAction('report', 'report', 'email-test', 'Send test email'));
      const sendLatestBtn = $('#email-send-latest-btn');
      if (sendLatestBtn) sendLatestBtn.addEventListener('click', () => doResourceAction('report', 'report', 'email-send', 'Send report email', { report_id: 'latest' }));
      const refreshBtn = $('#report-refresh-btn');
      if (refreshBtn) refreshBtn.addEventListener('click', async () => {
        await loadReport();
        const view = $('#view');
        const y = view ? view.scrollTop : 0;
        renderSettings();
        if (view) view.scrollTop = y;
      });
      view.querySelectorAll('[data-report-download]').forEach((btn) => btn.addEventListener('click', () => downloadReportFile(btn.dataset.reportDownload)));
      view.querySelectorAll('[data-report-send]').forEach((btn) => btn.addEventListener('click', () => doResourceAction('report', `report:${btn.dataset.reportSend}`, 'report-send', 'Email report')));
      view.querySelectorAll('[data-report-delete]').forEach((btn) => btn.addEventListener('click', async () => {
        const id = btn.dataset.reportDelete;
        const ok = await confirmAction('Delete report', `Delete PDF report ${id} from the server?`, 'Delete');
        if (ok) doResourceAction('report', `report:${id}`, 'report-delete', 'Delete report');
      }));
    }
    bindInterfaceForm();
    bindResourceButtons(view);
  }

  /* ------------------------------------------------------- virtual machines */
  function vmIsRunning(vm) { return !!vm && vm.state === 'running'; }
  function vmIsActive(vm) { return !!vm && (vm.active || ['running', 'paused', 'pmsuspended', 'shutting-down', 'blocked'].includes(vm.state)); }
  function vmStateLabel(vm) {
    if (!vm) return 'Unknown';
    return ({ running: 'Running', paused: 'Suspended', pmsuspended: 'Suspended', stopped: 'Stopped', crashed: 'Crashed', blocked: 'Blocked', 'shutting-down': 'Shutting down' })[vm.state] || vm.state || 'Unknown';
  }
  function vmStateTone(vm) {
    if (!vm) return '';
    if (vm.state === 'running') return 'ok';
    if (vm.state === 'paused' || vm.state === 'pmsuspended') return 'warn';
    if (vm.state === 'crashed') return 'danger';
    return '';
  }
  function vmOsLabel(os) {
    return os === 'windows' ? 'Windows' : os === 'linux' ? 'Linux' : (os === 'other' ? 'Other' : (os || 'Other'));
  }
  function vmOsIcon(vm) { return vm.os_type === 'windows' ? 'desktop' : 'vms'; }
  function vmCurrentVm() {
    if (!state.vms || !Array.isArray(state.vms.vms)) return null;
    return state.vms.vms.find((v) => v.name === state.vmsSelected) || null;
  }
  function vmIdShort(uuid) { return String(uuid || '').replace(/-/g, '').slice(0, 8).toUpperCase(); }
  function vmHwSummary(vm) {
    if (!vm) return '';
    return `${vm.vcpus || 1} vCPU · ${vm.memory_mib || 0} MiB · ${vm.firmware === 'efi' ? 'UEFI' : 'BIOS'} · ${vmOsLabel(vm.os_type)}`;
  }
  function vmRowMatches(vm) {
    const q = state.vmsQuery.trim().toLowerCase();
    const f = state.vmsFilter;
    if (f === 'running' && vm.state !== 'running') return false;
    if (f === 'stopped' && !['stopped', 'crashed'].includes(vm.state)) return false;
    if (f === 'suspended' && !['paused', 'pmsuspended'].includes(vm.state)) return false;
    if (!q) return true;
    const parts = [vm.name, vm.description, vm.os_type, vm.uuid, vm.state, vm.firmware,
      ...(vm.nics || []).flatMap((n) => [n.network, n.mac, n.model]),
      ...(vm.disks || []).map((d) => d.path), vm.chain_dir];
    return parts.join(' ').toLowerCase().includes(q);
  }
  function filterVmRows() {
    const rows = Array.from(document.querySelectorAll('#view [data-vm-row]'));
    let visible = 0;
    for (const row of rows) {
      const vm = (state.vms && state.vms.vms || []).find((v) => v.name === row.dataset.vmRow);
      const match = vm ? vmRowMatches(vm) : false;
      row.hidden = !match;
      if (match) visible += 1;
    }
    const empty = $('#vms-empty-row');
    if (empty) empty.hidden = visible > 0 || rows.length === 0;
    const count = $('#vms-count');
    if (count) count.textContent = `${visible} of ${rows.length}`;
  }
  function vmSummaryHtml(vm) {
    const disk = (vm.disks || [])[0];
    const nic = (vm.nics || [])[0];
    const sn = vm.chain ? vm.chain.snapshots || [] : [];
    const usb = Array.isArray(vm.usb) ? vm.usb : [];
    const isEfi = vm.firmware === 'efi';
    return `
      ${!vm.managed ? `<div class="esx-note">${icon('alert')}<div>This libvirt domain is not managed by BloodCP (no <code>chain.json</code>). Power and console actions work, but snapshots, clones and disk deletion are disabled.</div></div>` : ''}
      ${vm.chain_error ? `<div class="esx-note">${icon('alert')}<div>Chain metadata problem: ${esc(vm.chain_error)}</div></div>` : ''}
      ${vm.description ? `<div class="esx-note" style="color:var(--text)">${icon('info')}<div>${esc(vm.description)}</div></div>` : ''}
      <div class="esx-props">
        <div class="esx-prop"><div class="k">Guest OS</div><div class="v">${esc(vmOsLabel(vm.os_type))}</div></div>
        <div class="esx-prop"><div class="k">Power state</div><div class="v">${esc(vmStateLabel(vm))}${vm.autostart ? ' · autostart' : ''}</div></div>
        <div class="esx-prop"><div class="k">vCPUs</div><div class="v">${esc(vm.vcpus)} (1 socket × ${esc(vm.vcpus)} cores)</div></div>
        <div class="esx-prop"><div class="k">Memory</div><div class="v">${esc(vm.memory_mib)} MiB</div></div>
        <div class="esx-prop"><div class="k">Firmware</div><div class="v">${esc(vm.firmware === 'efi' ? 'UEFI (OVMF)' : 'BIOS (SeaBIOS)')}</div></div>
        <div class="esx-prop"><div class="k">Machine</div><div class="v">${esc(vm.machine || 'q35')} · ${esc(vm.arch || 'x86_64')}</div></div>
        <div class="esx-prop wide"><div class="k">SMBIOS (BloodCP)</div><div class="v">BloodCP Virtual Machine · serial <span class="esx-mono">BCP-${esc(vmIdShort(vm.uuid))}</span> · SKU BLOODCP-VM</div></div>
        <div class="esx-prop"><div class="k">Created</div><div class="v">${esc(vm.created_at || '—')}</div></div>
        <div class="esx-prop"><div class="k">Autostart</div><div class="v">${vm.autostart ? 'Enabled' : 'Disabled'}</div></div>
        <div class="esx-prop wide"><div class="k">UUID</div><div class="v esx-mono">${esc(vm.uuid || '—')}</div></div>
        <div class="esx-prop wide"><div class="k">Network</div><div class="v">${nic ? `${esc(nic.network || nic.bridge || nic.type)} · ${esc(nic.model || 'nic')} · <span class="esx-mono">${esc(nic.mac || '')}</span>` : 'No network adapter'}</div></div>
        <div class="esx-prop"><div class="k">Disk</div><div class="v">${disk ? `${esc(disk.target)} · ${esc(disk.bus)} · ${esc(formatBytes(disk.size_bytes))}` : 'No disk'}</div></div>
        <div class="esx-prop"><div class="k">VNC console / direct VNC</div><div class="v">${vm.graphics && vm.graphics.port > 0 ? `${esc(vm.graphics.listen || '127.0.0.1')}:${esc(vm.graphics.port)}${vm.graphics.listen === '0.0.0.0' ? ' (all interfaces)' : ''}` : (vmIsActive(vm) ? 'allocating…' : 'available when running')}</div></div>
        <div class="esx-prop wide"><div class="k">USB passthrough</div><div class="v">${usb.length ? usb.map((u) => `<span class="esx-mono">${esc(u.vendor)}:${esc(u.product)}</span>`).join(', ') : 'No host USB devices attached'}</div></div>
      </div>
      <div class="esx-section-title">Firmware &amp; USB</div>
      <div class="esx-inline-actions">
        <button class="esx-btn" type="button" id="vm-boot-firmware-btn" data-res-kind="vm" data-res-target="vm:${esc(vm.name)}" data-res-action="boot-firmware" data-res-label="Boot ${esc(vm.name)} to firmware setup" data-confirm-title="Boot to firmware setup" data-confirm="Boot ${esc(vm.name)} into UEFI firmware setup? A running VM will be shut down first, then started into the OVMF Boot Manager." data-confirm-ok="Boot to firmware" ${isEfi ? '' : 'disabled title="Available for UEFI VMs only"'}>${icon('firmware')}<span>Boot to firmware</span></button>
        <button class="esx-btn" type="button" id="vm-usb-details-btn">${icon('usb')}<span>USB devices…</span></button>
      </div>
      <div class="form-hint" style="margin:4px 0 0">UEFI only: boots into the OVMF Boot Manager. USB passthrough removes host devices from the host while attached.</div>
      <div class="esx-section-title">Storage chain <span class="esx-tag">${esc(vm.managed ? 'BloodCP ' + (vm.chain ? 'model ' + vm.chain.snapshot_model : '') : 'external')}</span></div>
      <div class="esx-kv-list">
        <div class="esx-kv-row"><span class="k">Chain directory</span><span class="v esx-mono">${esc(vm.chain_dir || '—')}</span></div>
        <div class="esx-kv-row"><span class="k">Disk usage</span><span class="v">${esc(formatBytes(vm.total_size_bytes || 0))} on host · ${esc(formatBytes((vm.disks || []).reduce((a, d) => a + (d.size_bytes || 0), 0)))} virtual</span></div>
        <div class="esx-kv-row"><span class="k">Snapshots</span><span class="v">${esc(sn.length)} saved rollback point${sn.length === 1 ? '' : 's'}</span></div>
        <div class="esx-kv-row"><span class="k">CD/DVD media</span><span class="v esx-mono">${esc(vm.iso || 'No media')}</span></div>
      </div>`;
  }
  function vmSnapshotsHtml(vm) {
    if (!vm.managed) {
      return `<div class="esx-note">${icon('alert')}<div>Snapshots require a BloodCP-managed VM.</div></div>`;
    }
    const chain = vm.chain || { snapshots: [], current: null, disks: [] };
    const snaps = chain.snapshots || [];
    const running = vmIsActive(vm);
    const cur = chain.current;
    const note = running
      ? `<div class="esx-note">${icon('alert')}<div>Shut down the VM before creating, reverting or deleting snapshots.</div></div>`
      : `<div class="esx-note" style="color:var(--text)">${icon('info')}<div>Snapshots freeze the current qcow2 layer and continue on a new overlay. Revert discards later changes.</div></div>`;
    const form = `<form class="esx-snap-form" id="vm-snapshot-form">
      <input class="snap-label" id="vm-snap-label" type="text" maxlength="80" placeholder="Snapshot name" ${running ? 'disabled' : ''} autocomplete="off">
      <input class="snap-desc" id="vm-snap-desc" type="text" maxlength="512" placeholder="Description (optional)" ${running ? 'disabled' : ''} autocomplete="off">
      <button class="esx-btn primary" type="submit" id="vm-snap-create" ${running ? 'disabled' : ''}>${icon('plus')}<span>Take snapshot</span></button>
    </form>
    <div class="login-error" id="vm-snapshot-error" role="alert"></div>`;
    const currentHtml = `<div class="esx-snap current">
      <div class="esx-snap-head"><span class="esx-snap-name">Current state </span><span class="esx-tag ok">${esc(cur ? 'layer ' + cur.id : 'active')}</span></div>
      <div class="esx-snap-meta">Writable overlay${cur ? ` · parent ${esc(cur.parent)} · ${esc(formatBytes(cur.size_bytes || 0))}` : ''}</div>
    </div>`;
    const cards = snaps.slice().reverse().map((s) => `<div class="esx-snap">
      <div class="esx-snap-head">
        <span class="esx-snap-name">${esc(s.label)}</span>
        <span class="esx-tag">${esc(s.id)}</span>
      </div>
      <div class="esx-snap-meta">${esc(s.created_at || '')} · ${esc(formatBytes(s.size_bytes || 0))} · parent ${esc(s.parent === 'base' ? 'base' : s.parent)}${s.children ? ` · ${esc(s.children)} child layer${s.children === 1 ? '' : 's'}` : ''}</div>
      ${s.description ? `<div class="esx-snap-desc">${esc(s.description)}</div>` : ''}
      <div class="esx-snap-actions">
        <button class="esx-btn" type="button" ${running ? 'disabled' : ''} data-res-kind="vm" data-res-target="vm:${esc(vm.name)}" data-res-action="snapshot-revert" data-res-snapshot-id="${esc(s.id)}" data-res-label="Revert to ${esc(s.label)}" data-confirm-title="Revert snapshot" data-confirm="Revert ${esc(vm.name)} to snapshot &quot;${esc(s.label)}&quot;? Current disk changes since this snapshot are discarded." data-confirm-ok="Revert">${icon('restart')}<span>Revert</span></button>
        <button class="esx-btn danger" type="button" ${running ? 'disabled' : ''} data-res-kind="vm" data-res-target="vm:${esc(vm.name)}" data-res-action="snapshot-delete" data-res-snapshot-id="${esc(s.id)}" data-res-label="Delete snapshot ${esc(s.label)}" data-confirm-title="Delete snapshot" data-confirm="Delete snapshot &quot;${esc(s.label)}&quot; from ${esc(vm.name)}? If it has a single child layer it will be merged first; branched snapshots must be cleaned up first." data-confirm-ok="Delete">${icon('x')}<span>Delete</span></button>
      </div>
    </div>`).join('');
    const layersHtml = (chain.disks || []).map((disk) => `<div class="esx-section-title">Disk ${esc(disk.target)} layers <span class="esx-tag">${esc(disk.bus)}</span></div>
      <div>${(disk.layers || []).map((l) => `<div class="esx-layer"><div class="li"><span class="lid">${esc(l.id)}</span>${l.current ? '<span class="cur-tag">current</span>' : ''}${l.label ? `<span class="label-tag">${esc(l.label)}</span>` : ''}<span class="muted small">parent ${esc(l.parent)}</span></div><span class="esx-mono muted">${esc(formatBytes(l.size_bytes || 0))}</span></div>`).join('')}</div>`).join('');
    return `${note}${form}<div class="esx-section-title" style="margin-top:14px">Rollback points <span class="esx-tag">${esc(snaps.length)}</span></div>
      <div class="esx-timeline">${currentHtml}${cards || '<div class="esx-note" style="margin:0"><div>No snapshots yet. Take a snapshot while the VM is stopped.</div></div>'}</div>
      <div class="esx-section-title" style="margin-top:14px">Overlay chain</div>${layersHtml || '<div class="esx-note" style="margin:0"><div>No chain metadata.</div></div>'}`;
  }
  function vmStorageTabHtml(vm) {
    const chain = vm.chain;
    const diskRows = (vm.disks || []).map((d) => `<tr><td class="esx-mono">${esc(d.target)} · ${esc(d.bus)} · ${esc(d.format)}</td><td>${esc(formatBytes(d.size_bytes))}</td><td>${esc(formatBytes(d.actual_bytes))}</td><td class="esx-mono">${esc(d.path)}</td></tr>`).join('');
    const disksTable = `<div class="esx-disks-wrap"><table class="esx-disks-table"><thead><tr><th>Device</th><th>Virtual size</th><th>Host size</th><th>Source</th></tr></thead><tbody>${diskRows || '<tr><td colspan="4">No data disks</td></tr>'}</tbody></table></div>`;
    const chainHtml = chain ? (chain.disks || []).map((d) => `<div class="esx-section-title">Disk ${esc(d.target)} chain <span class="esx-tag">${esc(d.bus)} · base ${esc(d.base_exists ? 'present' : 'missing')}</span></div>
      <div class="esx-kv-list">
        <div class="esx-kv-row"><span class="k">Base</span><span class="v esx-mono">${esc(d.base)}</span></div>
        <div class="esx-kv-row"><span class="k">Active layer</span><span class="v esx-mono">${esc(d.active)} → ${esc(d.active_path)}</span></div>
        ${(d.layers || []).map((l) => `<div class="esx-kv-row"><span class="k esx-mono">${esc(l.id)} ${l.current ? '· current' : ''} ${l.label ? '· ' + esc(l.label) : ''}</span><span class="v esx-mono">parent ${esc(l.parent)} · ${esc(formatBytes(l.size_bytes || 0))}</span></div>`).join('')}
      </div>`).join('') : `<div class="esx-note">${icon('alert')}<div>No BloodCP <code>chain.json</code> metadata for this domain (external or unmanaged disk).</div></div>`;
    const iso = vm.iso || '';
    const active = vmIsActive(vm);
    return `<div class="esx-section-title">Disks</div>${disksTable}
      <div class="esx-section-title">CD/DVD media</div>
      <div class="esx-kv-list">
        <div class="esx-kv-row"><span class="k">Attached ISO</span><span class="v esx-mono">${esc(iso || 'No media')}</span></div>
      </div>
      <div class="esx-inline-actions">
        <button class="esx-btn" type="button" id="vm-attach-iso-btn" ${active ? 'disabled title="Shut down the VM before changing media"' : ''}>${icon('plus')}<span>Attach ISO</span></button>
        <button class="esx-btn" type="button" ${active || !iso ? 'disabled' : ''} data-res-kind="vm" data-res-target="vm:${esc(vm.name)}" data-res-action="eject-iso" data-res-label="Eject CD/DVD"><span>Eject media</span></button>
      </div>
      <div class="esx-section-title" style="margin-top:14px">Storage chain</div>${chainHtml}`;
  }
  function vmStatsText(vm) {
    if (!vm) return '';
    if (vm.state !== 'running') {
      if (vm.state === 'paused' || vm.state === 'pmsuspended') return 'Guest suspended · no metrics';
      return 'Powered off · no guest metrics';
    }
    const stat = state.vmStats && state.vmStats[vm.name];
    const u = (stat && stat.usage) || vm.usage || {};
    let cpu = 'vCPU —';
    if (u.cpu_percent !== null && u.cpu_percent !== undefined) cpu = `vCPU ${Math.round(Number(u.cpu_percent))}%`;
    let ram = `RAM ${vm.memory_mib} MiB allocated`;
    if (u.ram_used_mib !== null && u.ram_used_mib !== undefined && u.ram_total_mib) {
      ram = `RAM ${u.ram_used_mib}/${u.ram_total_mib} MiB`;
    } else if (u.ram_actual_mib) {
      ram = `RAM ${u.ram_actual_mib} MiB allocated`;
    }
    return `${cpu} · ${ram}`;
  }
  function vmMiniConsoleHtml(vm) {
    if (!vm) return '';
    const active = vmIsActive(vm);
    if (!active) {
      const msg = ['paused', 'pmsuspended'].includes(vm.state) ? 'Guest suspended' : (vm.state === 'crashed' ? 'Guest crashed' : 'No display signal');
      return `<div class="vm-mini-console off" aria-disabled="true"><div class="vm-mini-off">${icon('vms')}<span>${esc(msg)}</span></div></div>`;
    }
    const placeholder = state.admin ? '<span class="vm-spinner"></span><span>Loading preview…</span>' : '<span>Admin access required</span>';
    return `<div class="vm-mini-console" id="vm-mini-console" role="button" tabindex="0" title="Open console" aria-label="Open console for ${esc(vm.name)}">
      <img id="vm-mini-preview" alt="" hidden>
      <div class="vm-mini-placeholder" id="vm-mini-placeholder">${placeholder}</div>
      <span class="vm-mini-chip">Open console ↗</span>
    </div>`;
  }
  function vmInspectorHtml(vm) {
    if (!vm) {
      return `<div class="vm-inspector-title">Details</div>
        <div class="esx-placeholder">${icon('vms')}<b>Select a virtual machine</b><span>Choose a VM in the table to preview its console and actions.</span></div>`;
    }
    const active = vmIsActive(vm);
    const paused = ['paused', 'pmsuspended'].includes(vm.state);
    const powerAction = !active ? 'start' : paused ? 'resume' : 'shutdown';
    const powerLabel = !active ? 'Start' : paused ? 'Resume' : 'Shut down';
    const powerIcon = !active || paused ? 'play' : 'power';
    const hwDisabled = active ? 'disabled' : '';
    const hwTitle = active ? 'Shut down the VM before changing hardware' : 'Edit hardware';
    return `<div class="vm-inspector-title">Details</div>
      <div class="vm-inspector-name">${esc(vm.name)}</div>
      <div class="vm-inspector-state ${esc(vm.state)}">${esc(vmStateLabel(vm))}</div>
      <div class="vm-inspector-stats" id="vm-inspector-stats">${esc(vmStatsText(vm))}</div>
      ${vmMiniConsoleHtml(vm)}
      <div class="vm-inspector-actions">
        <button class="vm-icon-action" type="button" data-res-kind="vm" data-res-target="vm:${esc(vm.name)}" data-res-action="${powerAction}" data-res-label="${esc(powerLabel)} ${esc(vm.name)}" aria-label="${esc(powerLabel)}" data-tooltip="${esc(powerLabel)}">${icon(powerIcon)}</button>
        <button class="vm-icon-action danger" type="button" ${active ? '' : 'disabled'} data-res-kind="vm" data-res-target="vm:${esc(vm.name)}" data-res-action="force-off" data-res-label="Force off ${esc(vm.name)}" data-confirm-title="Force off virtual machine" data-confirm="Force off ${esc(vm.name)}? Unsaved guest data may be lost." data-confirm-ok="Force off" aria-label="Force off" data-tooltip="Force off">${icon('stop')}</button>
        <button class="vm-icon-action" type="button" id="vm-open-snapshots-btn" aria-label="Snapshots" data-tooltip="Snapshots">${icon('snapshot')}</button>
        <button class="vm-icon-action" type="button" id="vm-open-usb-btn" aria-label="USB passthrough" data-tooltip="USB passthrough">${icon('usb')}</button>
        <button class="vm-icon-action" type="button" id="vm-open-hardware-btn" ${hwDisabled} title="${esc(hwTitle)}" aria-label="Edit hardware" data-tooltip="Edit hardware">${icon('sliders')}</button>
        <button class="vm-icon-action" type="button" id="vm-open-details-btn" aria-label="Details" data-tooltip="Details">${icon('info')}</button>
      </div>`;
  }
  let vmPollTimer = 0;
  let vmPollBusy = false;
  let vmPreviewSeq = 0;
  function stopVmPolling() {
    if (vmPollTimer) { clearInterval(vmPollTimer); vmPollTimer = 0; }
    vmPollBusy = false;
  }
  function startVmPolling() {
    stopVmPolling();
    vmPollTimer = setInterval(() => { refreshVmInspector(false); }, 2500);
  }
  async function refreshVmInspector(force) {
    if (state.page !== 'vms' || !state.vms || document.hidden) return;
    const vm = vmCurrentVm();
    if (!vm || !vmIsActive(vm)) return;
    if (!vm && force) return;
    if (vmPollBusy && !force) return;
    vmPollBusy = true;
    try {
      try {
        const statsData = await requestJson('/api/vms/stats');
        if (statsData && Array.isArray(statsData.vms)) {
          const map = {};
          for (const item of statsData.vms) map[item.name] = item;
          state.vmStats = map;
          const cur = map[vm.name];
          if (cur && cur.usage) {
            vm.usage = cur.usage;
            const el = $('#vm-inspector-stats');
            if (el) el.textContent = vmStatsText(vm);
          }
        }
      } catch (err) {
        if (err.status === 401) return;
      }
      if (!state.admin || vm.state !== 'running') return;
      const img = $('#vm-mini-preview');
      if (!img || !document.body.contains(img)) return;
      const seq = ++vmPreviewSeq;
      try {
        const shot = await requestJson(`/api/vms/screenshot?name=${encodeURIComponent(vm.name)}`);
        if (seq !== vmPreviewSeq) return;
        const liveImg = $('#vm-mini-preview');
        if (liveImg && shot && shot.data) {
          liveImg.src = `data:image/png;base64,${shot.data}`;
          liveImg.hidden = false;
          const ph = $('#vm-mini-placeholder');
          if (ph) ph.hidden = true;
        }
      } catch (err) {
        if (err.status === 401) return;
      }
    } finally {
      vmPollBusy = false;
    }
  }
  function renderVms() {
    const view = $('#view');
    if (!state.vms) {
      stopVmPolling();
      if (state.vmsError) {
        view.innerHTML = `<div class="alert danger">${icon('alert')}<div><div class="alert-title">Virtual Machines are unavailable</div><div class="alert-desc">${esc(state.vmsError)}</div></div></div>`;
      } else {
        view.innerHTML = loadingHtml('Reading libvirt virtual machines…');
      }
      return;
    }
    if (state.vmsError) {
      stopVmPolling();
      view.innerHTML = `<div class="alert danger">${icon('alert')}<div><div class="alert-title">Could not refresh virtual machines</div><div class="alert-desc">${esc(state.vmsError)}</div></div></div>`;
      bindVms(view, true);
      return;
    }
    const data = state.vms;
    const vms = Array.isArray(data.vms) ? data.vms : [];
    const running = vms.filter((v) => v.state === 'running').length;
    const stopped = vms.length - running;
    const totalDisks = vms.reduce((a, v) => a + ((v.disks || []).length), 0);
    const active = vmCurrentVm();
    const selectedName = active ? active.name : '';
    const rows = vms.map((v) => {
      const match = vmRowMatches(v);
      const disks = (v.disks || []).length;
      const managed = v.managed ? 'BloodCP (full)' : 'External';
      return `<tr data-vm-row="${esc(v.name)}" data-vm-state="${esc(v.state)}" class="${v.name === selectedName ? 'selected' : ''}" tabindex="0" ${match ? '' : 'hidden'}>
        <td><span class="esx-vm-name">${esc(v.name)}</span></td>
        <td><span class="esx-os-cell"><span class="esx-os-ico">${icon(vmOsIcon(v))}</span><span>${esc(vmOsLabel(v.os_type))}</span></span></td>
        <td><span class="esx-state ${esc(v.state)}"><span class="dot"></span>${esc(vmStateLabel(v))}</span></td>
        <td><span class="${v.managed ? 'esx-managed' : 'esx-tag warn'}">${esc(managed)}</span></td>
        <td>${v.autostart ? 'On' : 'Off'}</td>
        <td class="esx-num">${esc(disks)}</td>
      </tr>`;
    }).join('');
    const emptyTable = `<tr id="vms-empty-row" ${vms.length ? 'hidden' : ''}><td colspan="6"><div class="esx-empty">${icon('vms')}<b>${vms.length ? 'No matching virtual machines' : 'No virtual machines yet'}</b><span>${vms.length ? 'Adjust the search or state filter.' : 'Create a VM to provision a qcow2 chain and BloodCP SMBIOS domain.'}</span></div></td></tr>`;
    view.innerHTML = `<div class="vms-page">
      <div class="vms-topbar">
        <div class="vms-headline">
          <div class="vms-title">Virtual machines</div>
          <div class="vms-sub" id="vms-subtitle">${esc(vms.length)} virtual machine${vms.length === 1 ? '' : 's'} · ${esc(running)} running</div>
        </div>
        <div class="btn-row">
          <button class="btn compact" type="button" id="vm-create-open">${icon('plus')}<span>New VM</span></button>
          <button class="btn outline compact" type="button" id="vm-import-open">${icon('arrowUp')}<span>Import</span></button>
          <button class="btn outline compact" type="button" id="vm-clone-toolbar" ${active && active.managed && !vmIsActive(active) ? '' : 'disabled'} title="Clone the selected virtual machine"><span>Clone</span></button>
          <button class="btn outline compact" type="button" id="vm-networks-open">${icon('network')}<span>Networks</span></button>
          <button class="btn outline compact" type="button" id="vm-storage-open">${icon('storage')}<span>Storage</span></button>
          <button class="btn outline compact" type="button" id="vm-refresh-btn">${icon('refresh')}<span>Refresh</span></button>
        </div>
      </div>
      <div class="vms-summary">
        <div class="esx-stat"><div class="esx-stat-label">Total VMs</div><div class="esx-stat-value">${esc(vms.length)}</div></div>
        <div class="esx-stat green"><div class="esx-stat-label">Running</div><div class="esx-stat-value">${esc(running)}</div></div>
        <div class="esx-stat gray"><div class="esx-stat-label">Stopped</div><div class="esx-stat-value">${esc(stopped)}</div></div>
        <div class="esx-stat purple"><div class="esx-stat-label">Disks</div><div class="esx-stat-value">${esc(totalDisks)}</div></div>
      </div>
      <div class="vms-workspace">
        <section class="card esx-inventory">
          <div class="esx-inv-head">
            <div class="esx-inv-title"><span>Inventory</span><span class="muted small" id="vms-count">${esc(vms.length)} of ${esc(vms.length)}</span></div>
            <div class="esx-inv-tools">
              <input id="vms-search" type="search" placeholder="Search VMs, UUID, MAC…" aria-label="Search virtual machines" autocomplete="off">
              <select id="vms-filter" aria-label="Filter virtual machines">
                <option value="all">All states</option>
                <option value="running">Running</option>
                <option value="stopped">Stopped</option>
                <option value="suspended">Suspended</option>
              </select>
            </div>
          </div>
          <div class="esx-table-wrap">
            <table class="esx-table">
              <thead><tr><th>Name</th><th>OS</th><th>State</th><th>Managed by</th><th>Autostart</th><th class="esx-num">Disks</th></tr></thead>
              <tbody>${rows}${emptyTable}</tbody>
            </table>
          </div>
        </section>
        <aside class="card vm-inspector" aria-label="Virtual machine details">${vmInspectorHtml(active)}</aside>
      </div>
    </div>`;
    vmPreviewSeq += 1;
    bindVms(view, false);
  }

  function bindVms(root, errorOnly) {
    const createBtn = $('#vm-create-open');
    if (createBtn) createBtn.addEventListener('click', openVmCreateModal);
    const importBtn = $('#vm-import-open');
    if (importBtn) importBtn.addEventListener('click', openVmImportModal);
    const networksBtn = $('#vm-networks-open');
    if (networksBtn) networksBtn.addEventListener('click', openVmNetworksModal);
    const storageBtn = $('#vm-storage-open');
    if (storageBtn) storageBtn.addEventListener('click', openVmStorageModal);
    const refreshBtn = $('#vm-refresh-btn');
    if (refreshBtn) refreshBtn.addEventListener('click', async () => { await loadVms(); renderVms(); });
    if (errorOnly) return;
    const search = $('#vms-search');
    if (search) {
      search.value = state.vmsQuery;
      search.addEventListener('input', () => { state.vmsQuery = search.value; filterVmRows(); });
    }
    const filter = $('#vms-filter');
    if (filter) {
      filter.value = state.vmsFilter;
      filter.addEventListener('change', () => { state.vmsFilter = filter.value; filterVmRows(); });
    }
    filterVmRows();
    root.querySelectorAll('[data-vm-row]').forEach((row) => {
      const select = () => {
        if (state.vmsSelected === row.dataset.vmRow) return;
        state.vmsSelected = row.dataset.vmRow;
        renderVms();
      };
      row.addEventListener('click', select);
      row.addEventListener('dblclick', () => {
        const vm = (state.vms && state.vms.vms || []).find((v) => v.name === row.dataset.vmRow);
        if (vm && vmIsActive(vm)) openVmConsole(vm.name);
        else if (vm) select();
      });
      row.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(); } });
    });
    const vm = vmCurrentVm();
    const toolbarClone = $('#vm-clone-toolbar');
    if (toolbarClone) {
      const canClone = !!vm && vm.managed && !vmIsActive(vm);
      toolbarClone.disabled = !canClone;
      toolbarClone.title = !vm ? 'Select a virtual machine' : (vmIsActive(vm) ? 'Shut down the VM before cloning' : (!vm.managed ? 'Only BloodCP-managed domains can be cloned' : 'Clone the selected virtual machine'));
      toolbarClone.addEventListener('click', () => { const cur = vmCurrentVm(); if (cur) openVmCloneModal(cur); });
    }
    if (vm) {
      const snapBtn = $('#vm-open-snapshots-btn');
      if (snapBtn) snapBtn.addEventListener('click', () => openVmDetailsModal('snapshots'));
      const usbBtn = $('#vm-open-usb-btn');
      if (usbBtn) usbBtn.addEventListener('click', () => openVmUsbModal(vm));
      const hwBtn = $('#vm-open-hardware-btn');
      if (hwBtn) hwBtn.addEventListener('click', () => openVmHardwareModal('general', vm));
      const detailsBtn = $('#vm-open-details-btn');
      if (detailsBtn) detailsBtn.addEventListener('click', () => openVmDetailsModal('summary'));
      const mini = $('#vm-mini-console');
      if (mini) {
        const open = () => { if (vmIsActive(vm)) openVmConsole(vm.name); };
        mini.addEventListener('click', open);
        mini.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
      }
    }
    bindResourceButtons(root);
    startVmPolling();
    refreshVmInspector(true);
  }

  function openVmDetailsModal(tab) {
    const vm = vmCurrentVm();
    if (!vm) return;
    state.vmDetailsVm = vm.name;
    state.vmDetailsTab = tab || 'summary';
    state.vmDetailsOpen = true;
    renderVmDetailsModal();
    $('#vm-details-modal').hidden = false;
  }
  function closeVmDetailsModal() {
    state.vmDetailsOpen = false;
    const modal = $('#vm-details-modal');
    if (modal) modal.hidden = true;
  }
  function renderVmDetailsModal() {
    if (!state.vmDetailsOpen) return;
    const modal = $('#vm-details-modal');
    const vm = (state.vms && state.vms.vms || []).find((v) => v.name === state.vmDetailsVm);
    if (!vm) { closeVmDetailsModal(); return; }
    const tab = state.vmDetailsTab || 'summary';
    $('#vm-details-title').textContent = vm.name;
    $('#vm-details-sub').textContent = `${vmStateLabel(vm)} · ${vmHwSummary(vm)} · ${vm.managed ? 'BloodCP managed' : 'External libvirt domain'}`;
    $('#vm-details-snap-count').textContent = String(vm.snapshot_count || 0);
    modal.querySelectorAll('[data-vm-detail-tab]').forEach((btn) => {
      const active = btn.dataset.vmDetailTab === tab;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    const body = $('#vm-details-body');
    body.innerHTML = tab === 'snapshots' ? vmSnapshotsHtml(vm) : tab === 'storage' ? vmStorageTabHtml(vm) : vmSummaryHtml(vm);
    bindResourceButtons(body);
    const snapForm = body.querySelector('#vm-snapshot-form');
    if (snapForm) {
      snapForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const err = $('#vm-snapshot-error');
        if (err) err.textContent = '';
        const label = $('#vm-snap-label').value.trim();
        const desc = $('#vm-snap-desc').value.trim();
        if (!label) { if (err) err.textContent = 'Enter a snapshot name.'; return; }
        if (label.length > 80) { if (err) err.textContent = 'Snapshot name must be 80 characters or fewer.'; return; }
        state.vmDetailsTab = 'snapshots';
        doResourceAction('vm', `vm:${vm.name}`, 'snapshot-create', `Snapshot ${label}`, { snapshot_label: label, snapshot_description: desc });
      });
    }
    const attachIso = body.querySelector('#vm-attach-iso-btn');
    if (attachIso) attachIso.addEventListener('click', () => openVmIsoModal(vm));
    const usbDetails = body.querySelector('#vm-usb-details-btn');
    if (usbDetails) usbDetails.addEventListener('click', () => openVmUsbModal(vm));
    const delBtn = $('#vm-details-delete');
    if (delBtn) {
      delBtn.disabled = vmIsActive(vm);
      delBtn.onclick = () => { if (vmIsActive(vm)) return; closeVmDetailsModal(); openVmDeleteModal(vm); };
    }
    const cloneBtn = $('#vm-details-clone');
    if (cloneBtn) {
      cloneBtn.disabled = vmIsActive(vm) || !vm.managed;
      cloneBtn.onclick = () => { if (vmIsActive(vm) || !vm.managed) return; closeVmDetailsModal(); openVmCloneModal(vm); };
    }
  }

  /* ------------------------------------------------ VM modals and storage */
  function closeVmModal(id) {
    const modal = $('#' + id);
    if (modal) modal.hidden = true;
  }
  function networkModeLabel(mode) {
    return ({ nat: 'NAT', routed: 'Routed', isolated: 'Isolated', bridge: 'Bridge', open: 'Open', macvtap: 'macvtap', passthrough: 'passthrough', private: 'Private', vepa: 'VEPA' })[mode] || (mode || 'Network');
  }
  function vmNetworkOptionsHtml(selected, includeNone = true) {
    const nets = (state.vms && state.vms.networks) || [];
    let opts = nets.map((n) => `<option value="${esc(n.name)}" ${n.name === selected ? 'selected' : ''}>${esc(n.name)} · ${esc(networkModeLabel(n.mode))}${n.active ? '' : ' (inactive)'}</option>`);
    if (includeNone) opts.push(`<option value="none" ${selected === 'none' ? 'selected' : ''}>None (no network adapter)</option>`);
    if (selected && selected !== 'none' && !nets.some((n) => n.name === selected)) {
      opts.unshift(`<option value="${esc(selected)}" selected>${esc(selected)}</option>`);
    }
    return opts.join('');
  }
  function openVmCreateModal() {
    if (!state.vms) return;
    const nets = state.vms.networks || [];
    const defaultNet = nets.some((n) => n.name === 'default') ? 'default' : (nets[0] ? nets[0].name : 'none');
    $('#vm-create-network').innerHTML = vmNetworkOptionsHtml(defaultNet, true);
    $('#vm-create-iso').innerHTML = '<option value="">None</option>' + (state.vms.isos || []).map((iso) => `<option value="${esc(iso.path)}">${esc(iso.name)} (${esc(formatBytes(iso.size_bytes))})</option>`).join('');
    $('#vm-create-name').value = '';
    $('#vm-create-os').value = 'linux';
    $('#vm-create-vcpus').value = '2';
    $('#vm-create-memory').value = '2048';
    $('#vm-create-disk').value = '20';
    $('#vm-create-firmware').value = 'bios';
    $('#vm-create-bus').value = '';
    $('#vm-create-nic-model').value = '';
    $('#vm-create-autostart').checked = false;
    $('#vm-create-iso-url').value = '';
    $('#vm-create-desc').value = '';
    const err = $('#vm-create-error'); if (err) err.textContent = '';
    $('#vm-create-modal').hidden = false;
    setTimeout(() => { const el = $('#vm-create-name'); if (el) el.focus(); }, 0);
  }
  function onVmCreateSubmit(e) {
    e.preventDefault();
    const err = $('#vm-create-error');
    if (err) err.textContent = '';
    const name = $('#vm-create-name').value.trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,47}$/.test(name)) {
      if (err) err.textContent = 'Name must be 1-48 characters (letters, digits, dot, underscore or dash) and start with a letter or digit.';
      return;
    }
    const vcpus = Number($('#vm-create-vcpus').value);
    if (!Number.isInteger(vcpus) || vcpus < 1 || vcpus > 16) { if (err) err.textContent = 'vCPUs must be a whole number between 1 and 16.'; return; }
    const mem = Number($('#vm-create-memory').value);
    if (!Number.isInteger(mem) || mem < 256 || mem > 65536) { if (err) err.textContent = 'Memory must be a whole number between 256 and 65536 MiB.'; return; }
    const disk = Number($('#vm-create-disk').value);
    if (!Number.isInteger(disk) || disk < 1 || disk > 2000) { if (err) err.textContent = 'Disk size must be a whole number between 1 and 2000 GiB.'; return; }
    const isoUrl = $('#vm-create-iso-url').value.trim();
    if (isoUrl && !/^https?:\/\/[^\s]+$/i.test(isoUrl)) { if (err) err.textContent = 'ISO URL must start with http:// or https://.'; return; }
    const extra = {
      vm_name: name, vm_vcpus: String(vcpus), vm_memory_mib: String(mem), vm_disk_gib: String(disk),
      vm_os_type: $('#vm-create-os').value, vm_firmware: $('#vm-create-firmware').value,
      vm_network: $('#vm-create-network').value, vm_iso: $('#vm-create-iso').value,
      vm_iso_url: isoUrl, vm_disk_bus: $('#vm-create-bus').value, vm_nic_model: $('#vm-create-nic-model').value,
      vm_autostart: $('#vm-create-autostart').checked ? '1' : '0',
      vm_description: $('#vm-create-desc').value.trim(),
    };
    closeVmModal('vm-create-modal');
    state.vmsSelected = name;
    state.vmsTab = 'summary';
    doResourceAction('vm', 'vm', 'create', `Create ${name}`, extra);
  }
  function openVmImportModal() {
    if (!state.vms) return;
    const nets = state.vms.networks || [];
    const defaultNet = nets.some((n) => n.name === 'default') ? 'default' : (nets[0] ? nets[0].name : 'none');
    $('#vm-import-network').innerHTML = vmNetworkOptionsHtml(defaultNet, true);
    $('#vm-import-name').value = '';
    $('#vm-import-os').value = 'linux';
    $('#vm-import-source-type').value = 'url';
    $('#vm-import-source').value = '';
    $('#vm-import-source').placeholder = 'https://example.org/cloud-image.qcow2';
    $('#vm-import-vcpus').value = '2';
    $('#vm-import-memory').value = '2048';
    $('#vm-import-firmware').value = 'bios';
    $('#vm-import-bus').value = '';
    $('#vm-import-nic-model').value = '';
    $('#vm-import-desc').value = '';
    $('#vm-import-autostart').checked = false;
    const err = $('#vm-import-error'); if (err) err.textContent = '';
    $('#vm-import-modal').hidden = false;
    setTimeout(() => { const el = $('#vm-import-name'); if (el) el.focus(); }, 0);
  }
  function onVmImportSubmit(e) {
    e.preventDefault();
    const err = $('#vm-import-error');
    if (err) err.textContent = '';
    const name = $('#vm-import-name').value.trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,47}$/.test(name)) { if (err) err.textContent = 'Name must be 1-48 characters (letters, digits, dot, underscore or dash) and start with a letter or digit.'; return; }
    const vcpus = Number($('#vm-import-vcpus').value);
    if (!Number.isInteger(vcpus) || vcpus < 1 || vcpus > 16) { if (err) err.textContent = 'vCPUs must be a whole number between 1 and 16.'; return; }
    const mem = Number($('#vm-import-memory').value);
    if (!Number.isInteger(mem) || mem < 256 || mem > 65536) { if (err) err.textContent = 'Memory must be a whole number between 256 and 65536 MiB.'; return; }
    const type = $('#vm-import-source-type').value;
    const source = $('#vm-import-source').value.trim();
    if (!source) { if (err) err.textContent = 'Enter a URL or storage path.'; return; }
    if (type === 'url' && !/^https?:\/\/[^\s]+$/i.test(source)) { if (err) err.textContent = 'Import URL must start with http:// or https://.'; return; }
    if (type === 'path' && !source.startsWith('/')) { if (err) err.textContent = 'Storage path must be absolute.'; return; }
    const extra = {
      vm_name: name, vm_vcpus: String(vcpus), vm_memory_mib: String(mem), vm_os_type: $('#vm-import-os').value,
      vm_firmware: $('#vm-import-firmware').value, vm_disk_bus: $('#vm-import-bus').value, vm_network: $('#vm-import-network').value,
      vm_nic_model: $('#vm-import-nic-model').value, vm_source_type: type, vm_source: source,
      vm_autostart: $('#vm-import-autostart').checked ? '1' : '0', vm_description: $('#vm-import-desc').value.trim(),
    };
    closeVmModal('vm-import-modal');
    state.vmsSelected = name;
    state.vmsTab = 'summary';
    doResourceAction('vm', 'vm', 'import', `Import ${name}`, extra);
  }

  function vmHwNicRowHtml(net, model, mac, disabled) {
    const models = [['virtio', 'virtio'], ['e1000e', 'e1000e'], ['e1000', 'e1000'], ['rtl8139', 'rtl8139'], ['vmxnet3', 'vmxnet3'], ['pcnet', 'pcnet']];
    const modelOpts = models.map(([v, l]) => `<option value="${v}" ${v === (model || 'virtio') ? 'selected' : ''}>${l}</option>`).join('');
    return `<div class="vm-hw-nic-row" data-mac="${esc(mac || '')}">
      <label class="login-field"><span>Network</span><select class="vm-hw-nic-network" ${disabled ? 'disabled' : ''}>${vmNetworkOptionsHtml(net || '', false)}</select></label>
      <label class="login-field vm-hw-model"><span>Model</span><select class="vm-hw-nic-model" ${disabled ? 'disabled' : ''}>${modelOpts}</select></label>
      <div class="vm-hw-mac"><span class="muted small">MAC</span><code>${esc(mac || 'auto')}</code></div>
      <button class="esx-btn danger vm-hw-nic-remove" type="button" ${disabled ? 'disabled' : ''} aria-label="Remove network adapter" data-tooltip="Remove adapter">Remove</button>
    </div>`;
  }
  function renderVmHwNics(nics, disabled) {
    const box = $('#vm-hw-nics');
    if (!box) return;
    box.innerHTML = (nics && nics.length)
      ? nics.map((n) => vmHwNicRowHtml(n.network || '', n.model || 'virtio', n.mac || '', disabled)).join('')
      : '<div class="vm-hw-empty muted small">No network adapters. Add one to attach a libvirt network (NAT, routed, isolated or bridge).</div>';
  }
  function openVmHardwareModal(section, vmArg) {
    const vm = vmArg || vmCurrentVm();
    if (!vm) return;
    const active = vmIsActive(vm);
    const modal = $('#vm-hardware-modal');
    modal.dataset.vmName = vm.name;
    state.vmHardwareOpen = true;
    $('#vm-hardware-title').textContent = `Edit hardware · ${vm.name}`;
    $('#vm-hardware-sub').textContent = `${vmHwSummary(vm)} · ${vm.managed ? 'BloodCP managed' : 'External libvirt domain'}`;
    const warning = $('#vm-hardware-warning');
    if (active) {
      warning.hidden = false;
      warning.innerHTML = `${icon('alert')}<div>Shut down the VM before saving hardware changes. The form is read-only while the VM is ${esc(vmStateLabel(vm).toLowerCase())}.</div>`;
    } else {
      warning.hidden = true;
      warning.innerHTML = '';
    }
    $('#vm-hw-vcpus').value = String(vm.vcpus || 1);
    $('#vm-hw-memory').value = String(vm.memory_mib || 2048);
    $('#vm-hw-autostart').value = vm.autostart ? '1' : '0';
    $('#vm-hw-desc').value = vm.description || '';
    const disk = (vm.disks || [])[0];
    const diskBytes = disk ? Number(disk.size_bytes) || 0 : 0;
    const diskGiB = diskBytes ? Math.max(1, Math.round((diskBytes / 1073741824) * 100) / 100) : 0;
    const diskInput = $('#vm-hw-disk');
    diskInput.value = diskGiB ? String(diskGiB) : '';
    diskInput.dataset.original = diskInput.value;
    const layerCount = ((vm.chain && vm.chain.disks) || []).reduce((a, d) => a + ((d.layers || []).length || 0), 0);
    const diskCount = ((vm.chain && vm.chain.disks) || []).length;
    const hasSnapshots = (vm.snapshots || []).length > 0 || layerCount > diskCount;
    const diskLocked = active || !disk || !vm.managed || hasSnapshots;
    diskInput.disabled = diskLocked;
    diskInput.title = hasSnapshots ? 'Delete snapshots before resizing the disk' : (!vm.managed ? 'Disk resize requires a BloodCP chain' : (!disk ? 'No disk' : 'Grow the active qcow2 disk'));
    renderVmHwNics(vm.nics || [], active);
    const addBtn = $('#vm-hw-add-nic');
    if (addBtn) addBtn.disabled = active;
    const saveBtn = $('#vm-hardware-save');
    if (saveBtn) saveBtn.disabled = active;
    const err = $('#vm-hardware-error'); if (err) err.textContent = '';
    $('#vm-hardware-modal').hidden = false;
    if (section === 'network') {
      setTimeout(() => { try { const el = $('#vm-hw-nics'); if (el) el.scrollIntoView({ block: 'nearest' }); const b = $('#vm-hw-add-nic'); if (b) b.focus(); } catch (_) {} }, 50);
    } else {
      setTimeout(() => { const el = $('#vm-hw-vcpus'); if (el) el.focus(); }, 0);
    }
  }
  function closeVmHardwareModal() {
    state.vmHardwareOpen = false;
    closeVmModal('vm-hardware-modal');
  }
  function addVmHardwareNic() {
    const box = $('#vm-hw-nics');
    if (!box) return;
    const empty = box.querySelector('.vm-hw-empty');
    if (empty) empty.remove();
    const nets = (state.vms && state.vms.networks) || [];
    const preferred = nets.some((n) => n.name === 'default') ? 'default' : (nets[0] ? nets[0].name : '');
    const models = [['virtio', 'virtio'], ['e1000e', 'e1000e'], ['e1000', 'e1000'], ['rtl8139', 'rtl8139'], ['vmxnet3', 'vmxnet3'], ['pcnet', 'pcnet']];
    if (!preferred) {
      const err = $('#vm-hardware-error'); if (err) err.textContent = 'Create a virtual network first (Networks toolbar button).';
      return;
    }
    box.insertAdjacentHTML('beforeend', vmHwNicRowHtml(preferred, 'virtio', '', false));
    box.lastElementChild?.querySelector('.vm-hw-nic-network')?.focus();
  }
  function onVmHardwareSubmit(e) {
    e.preventDefault();
    const err = $('#vm-hardware-error');
    if (err) err.textContent = '';
    const name = $('#vm-hardware-modal').dataset.vmName || '';
    const vm = (state.vms && state.vms.vms || []).find((v) => v.name === name);
    if (!vm) { if (err) err.textContent = 'Virtual machine was not found.'; return; }
    if (vmIsActive(vm)) { if (err) err.textContent = 'Shut down the VM before changing hardware.'; return; }
    const vcpus = Number($('#vm-hw-vcpus').value);
    if (!Number.isInteger(vcpus) || vcpus < 1 || vcpus > 16) { if (err) err.textContent = 'vCPUs must be a whole number between 1 and 16.'; return; }
    const mem = Number($('#vm-hw-memory').value);
    if (!Number.isInteger(mem) || mem < 256 || mem > 65536) { if (err) err.textContent = 'Memory must be a whole number between 256 and 65536 MiB.'; return; }
    const diskInput = $('#vm-hw-disk');
    const diskVal = diskInput.value.trim();
    const diskOrig = diskInput.dataset.original || '';
    let diskSend = '';
    if (!diskInput.disabled && diskVal && diskVal !== diskOrig) {
      const dn = Number(diskVal);
      if (!Number.isFinite(dn) || dn < 1 || dn > 2000) { if (err) err.textContent = 'Disk size must be a number between 1 and 2000 GiB.'; return; }
      diskSend = String(Math.round(dn));
    }
    const nics = [];
    const rows = Array.from(document.querySelectorAll('#vm-hw-nics .vm-hw-nic-row'));
    for (const row of rows) {
      const net = row.querySelector('.vm-hw-nic-network')?.value || '';
      if (!net) { if (err) err.textContent = 'Select a network for each adapter or remove the empty adapter.'; return; }
      nics.push({ network: net, model: row.querySelector('.vm-hw-nic-model')?.value || 'virtio', mac: row.dataset.mac || '' });
    }
    closeVmHardwareModal();
    doResourceAction('vm', `vm:${name}`, 'hardware', `Update hardware for ${name}`, {
      vm_vcpus: String(vcpus), vm_memory_mib: String(mem), vm_disk_gib: diskSend,
      vm_description: $('#vm-hw-desc').value.trim(), vm_autostart: $('#vm-hw-autostart').value,
      vm_nics: JSON.stringify(nics),
    });
  }

  function closeVmUsbModal() {
    state.vmUsbOpen = false;
    state.vmUsbVm = '';
    state.vmUsbDevices = null;
    state.vmUsbError = '';
    state.vmUsbLoading = false;
    closeVmModal('vm-usb-modal');
  }
  async function loadVmUsb(name) {
    if (!state.vmUsbOpen || !name) return;
    state.vmUsbLoading = true;
    state.vmUsbError = '';
    renderVmUsbModal();
    try {
      const data = await requestJson(`/api/vms/usb?name=${encodeURIComponent(name)}`);
      if (!state.vmUsbOpen || state.vmUsbVm !== name) return;
      state.vmUsbDevices = Array.isArray(data.devices) ? data.devices : [];
    } catch (err) {
      if (!state.vmUsbOpen || state.vmUsbVm !== name) return;
      if (err.status === 401) return;
      state.vmUsbDevices = null;
      state.vmUsbError = err.message || 'Could not list USB devices.';
    } finally {
      if (state.vmUsbOpen && state.vmUsbVm === name) {
        state.vmUsbLoading = false;
        renderVmUsbModal();
      }
    }
  }
  function renderVmUsbModal() {
    if (!state.vmUsbOpen) return;
    const modal = $('#vm-usb-modal');
    const body = $('#vm-usb-body');
    if (!modal || !body) return;
    const vm = (state.vms && state.vms.vms || []).find((v) => v.name === state.vmUsbVm);
    const name = state.vmUsbVm;
    $('#vm-usb-title').textContent = `USB passthrough · ${name}`;
    $('#vm-usb-sub').textContent = vm ? `${vmStateLabel(vm)} · ${vm.firmware === 'efi' ? 'UEFI' : 'BIOS'} · host USB devices are removed from the host while attached` : 'Host USB devices';
    if (state.vmUsbError) {
      body.innerHTML = `<div class="alert danger">${icon('alert')}<div><div class="alert-title">USB devices unavailable</div><div class="alert-desc">${esc(state.vmUsbError)}</div></div></div>`;
      return;
    }
    if (state.vmUsbLoading && !state.vmUsbDevices) {
      body.innerHTML = loadingHtml('Reading host USB devices…');
      return;
    }
    const devices = Array.isArray(state.vmUsbDevices) ? state.vmUsbDevices : [];
    const rows = devices.map((d) => {
      const missing = !!d.missing;
      const attached = !!d.attached;
      const hub = !!d.hub;
      let statusCls = '';
      let statusText = 'Host';
      if (missing) { statusCls = 'danger'; statusText = 'Missing'; }
      else if (attached) { statusCls = 'ok'; statusText = 'Attached'; }
      const label = missing ? 'Remove missing entry' : (attached ? `Detach ${d.vendor}:${d.product}` : `Attach ${d.vendor}:${d.product}`);
      const action = attached ? 'usb-detach' : 'usb-attach';
      const btnCls = attached ? 'danger' : 'primary';
      const disabled = hub && !attached;
      const btn = missing || attached
        ? `<button class="esx-btn ${btnCls}" type="button" data-usb-action="${action}" data-usb-vendor="${esc(d.vendor)}" data-usb-product="${esc(d.product)}" data-usb-label="${esc(label)}">${icon('usb')}<span>${missing ? 'Remove' : 'Detach'}</span></button>`
        : `<button class="esx-btn ${btnCls}" type="button" data-usb-action="${action}" data-usb-vendor="${esc(d.vendor)}" data-usb-product="${esc(d.product)}" data-usb-label="${esc(label)}" ${disabled ? 'disabled title="USB hubs cannot be passed through"' : ''}>${icon('usb')}<span>Attach</span></button>`;
      const desc = String(d.description || 'USB device') + (hub ? ' (hub)' : '');
      return `<tr>
        <td><div class="user-real">${esc(desc)}</div>${missing ? '<div class="muted small">Still configured for this VM but not connected to the host</div>' : ''}</td>
        <td>${esc(d.vendor_name || '—')}</td>
        <td class="mono">${esc(d.vendor || '—')} / ${esc(d.product || '—')}</td>
        <td class="mono">${d.bus || d.device ? `${esc(d.bus || '?')}/${esc(d.device || '?')}` : '—'}</td>
        <td><span class="badge ${statusCls}"><span class="dot"></span>${statusText}</span></td>
        <td class="cell-actions">${btn}</td>
      </tr>`;
    }).join('');
    body.innerHTML = `
      <div class="esx-note">${icon('info')}<div>Attaching removes the device from the host while in use. Hubs and HID devices are hidden; missing entries are removed automatically before boot.</div></div>
      <div class="svc-table-wrap vm-usb-table-wrap">
        <table class="svc-table">
          <thead><tr><th>Device</th><th style="width:135px">Vendor</th><th style="width:135px">IDs</th><th style="width:70px">Bus/Port</th><th style="width:95px">Status</th><th style="width:120px;text-align:right">Action</th></tr></thead>
          <tbody>${rows || '<tr><td colspan="6" class="svc-empty">No non-HID USB devices attached to this host. Plug in a USB device (for example a flash drive or serial adapter), then refresh.</td></tr>'}</tbody>
        </table>
      </div>`;
  }
  function openVmUsbModal(vm) {
    if (!vm) return;
    state.vmUsbOpen = true;
    state.vmUsbVm = vm.name;
    state.vmUsbDevices = null;
    state.vmUsbError = '';
    state.vmUsbLoading = true;
    renderVmUsbModal();
    $('#vm-usb-modal').hidden = false;
    loadVmUsb(vm.name);
  }

  function closeVmNetworksModal() {
    state.vmNetworksOpen = false;
    closeVmModal('vm-networks-modal');
  }
  function renderVmNetworksModal() {
    if (!state.vmNetworksOpen) return;
    const body = $('#vm-networks-body');
    if (!body) return;
    const data = state.vms || {};
    const nets = Array.isArray(data.networks) ? data.networks : [];
    const bridges = Array.isArray(data.host_bridges) ? data.host_bridges : ((data.host && data.host.host_bridges) || []);
    const list = nets.map((n) => {
      const netTarget = `vm-network:${n.name}`;
      const stopStart = n.active
        ? `<button class="esx-btn" type="button" data-res-kind="vm" data-res-target="${esc(netTarget)}" data-res-action="stop" data-res-label="Stop network ${esc(n.name)}">Stop</button>`
        : `<button class="esx-btn" type="button" data-res-kind="vm" data-res-target="${esc(netTarget)}" data-res-action="start" data-res-label="Start network ${esc(n.name)}">Start</button>`;
      const autoBtn = `<button class="esx-btn" type="button" data-res-kind="vm" data-res-target="${esc(netTarget)}" data-res-action="autostart" data-res-network-autostart="${n.autostart ? '0' : '1'}" data-res-label="${n.autostart ? 'Disable autostart for' : 'Enable autostart for'} ${esc(n.name)}">${n.autostart ? 'Autostart off' : 'Autostart on'}</button>`;
      const delBtn = `<button class="esx-btn danger" type="button" ${n.active ? 'disabled title="Stop the network before deleting"' : ''} data-res-kind="vm" data-res-target="${esc(netTarget)}" data-res-action="delete" data-res-label="Delete network ${esc(n.name)}" data-confirm-title="Delete virtual network" data-confirm="Delete libvirt network ${esc(n.name)}? It must not be in use by running VMs." data-confirm-ok="Delete">Delete</button>`;
      return `<div class="vm-network-card">
        <div class="vm-network-head">
          <div class="vm-network-title">${icon('network')}<b>${esc(n.name)}</b><span class="esx-tag">${esc(networkModeLabel(n.mode))}</span>${n.active ? '<span class="esx-tag ok">active</span>' : '<span class="esx-tag">inactive</span>'}${n.autostart ? '<span class="esx-tag ok">autostart</span>' : ''}</div>
          <div class="btn-row">${stopStart}${autoBtn}${delBtn}</div>
        </div>
        <div class="vm-network-meta">
          <span>bridge <code>${esc(n.bridge || 'auto')}</code></span>
          ${n.cidr ? `<span>IPv4 <code>${esc(n.cidr)}</code></span>` : ''}
          ${n.gateway ? `<span>gateway <code>${esc(n.gateway)}</code></span>` : ''}
          ${n.dhcp_start ? `<span>DHCP <code>${esc(n.dhcp_start)} – ${esc(n.dhcp_end)}</code></span>` : '<span>DHCP off</span>'}
          ${n.domain ? `<span>domain <code>${esc(n.domain)}</code></span>` : ''}
        </div>
      </div>`;
    }).join('');
    const bridgeOpts = bridges.length ? bridges.map((b) => `<option value="${esc(b)}">${esc(b)}</option>`).join('') : '<option value="">No host bridges found</option>';
    body.innerHTML = `
      <div class="esx-section-title">Libvirt networks <span class="esx-tag">${esc(nets.length)} total · ${esc(nets.filter((n) => n.active).length)} active</span></div>
      <div class="vm-network-list">${list || '<div class="esx-note"><div>No libvirt networks are defined yet.</div></div>'}</div>
      <form class="vm-network-add" id="vm-network-add-form" autocomplete="off">
        <div class="esx-section-title" style="margin-top:14px">Create virtual network</div>
        <div class="form-grid">
          <label class="login-field"><span>Name</span><input id="vm-network-name" type="text" maxlength="48" spellcheck="false" placeholder="lab-isolated" required></label>
          <label class="login-field"><span>Mode</span>
            <select id="vm-network-mode">
              <option value="nat">NAT — outbound internet via host</option>
              <option value="routed">Routed — routed by host, no NAT</option>
              <option value="isolated">Isolated — VMs only talk to each other</option>
              <option value="bridge">Bridge — attach to an existing host bridge</option>
            </select>
          </label>
          <label class="login-field vm-net-subnet"><span>IPv4 subnet (CIDR)</span><input id="vm-network-subnet" type="text" spellcheck="false" value="192.168.150.0/24" placeholder="192.168.150.0/24"></label>
          <label class="login-field vm-net-bridge" hidden><span>Host bridge interface</span><select id="vm-network-bridge">${bridgeOpts}</select></label>
          <label class="login-field vm-net-domain"><span>DNS domain (optional)</span><input id="vm-network-domain" type="text" spellcheck="false" placeholder="lab.local"></label>
        </div>
        <div class="vm-network-checks">
          <label class="vm-check vm-net-dhcp"><input type="checkbox" id="vm-network-dhcp" checked><span>DHCPv4 range</span></label>
          <label class="vm-check"><input type="checkbox" id="vm-network-start" checked><span>Start network now</span></label>
          <label class="vm-check"><input type="checkbox" id="vm-network-autostart"><span>Autostart on boot</span></label>
        </div>
        <div class="form-hint">Gateway is the first host address; bridge mode uses an existing host Linux bridge. Manage VM adapters in Hardware.</div>
        <div class="form-actions"><button class="btn compact" type="submit" id="vm-network-create">Create network</button></div>
      </form>`;
    bindResourceButtons(body);
    const form = $('#vm-network-add-form');
    const sync = () => {
      const bridgeMode = $('#vm-network-mode').value === 'bridge';
      document.querySelectorAll('#vm-network-add-form .vm-net-bridge').forEach((el) => { el.hidden = !bridgeMode; });
      document.querySelectorAll('#vm-network-add-form .vm-net-subnet,#vm-network-add-form .vm-net-domain,#vm-network-add-form .vm-net-dhcp').forEach((el) => { el.hidden = bridgeMode; });
    };
    if (form) {
      $('#vm-network-mode').addEventListener('change', sync);
      sync();
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const nname = $('#vm-network-name').value.trim();
        if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,47}$/.test(nname)) { toast('error', 'Invalid network name', 'Use 1-48 letters, digits, dot, underscore or dash.'); return; }
        const mode = $('#vm-network-mode').value;
        const subnet = $('#vm-network-subnet').value.trim();
        const bridge = $('#vm-network-bridge').value;
        if (mode !== 'bridge' && !subnet) { toast('error', 'Subnet required', 'Enter an IPv4 subnet in CIDR notation, e.g. 192.168.150.0/24.'); return; }
        if (mode === 'bridge' && !bridge) { toast('error', 'Host bridge required', 'No host bridge is available; create one on the Network page.'); return; }
        doResourceAction('vm', 'vm-networks', 'create', `Create network ${nname}`, {
          network_name: nname, network_mode: mode, network_subnet: subnet, network_bridge: mode === 'bridge' ? bridge : '',
          network_domain: $('#vm-network-domain').value.trim(),
          network_dhcp: $('#vm-network-dhcp').checked ? '1' : '0',
          network_start: $('#vm-network-start').checked ? '1' : '0',
          network_autostart: $('#vm-network-autostart').checked ? '1' : '0',
        });
      });
    }
  }
  function openVmNetworksModal() {
    if (!state.vms) return;
    state.vmNetworksOpen = true;
    renderVmNetworksModal();
    $('#vm-networks-modal').hidden = false;
  }

  function openVmCloneModal(vm) {
    if (!vm) return;
    if (vmIsActive(vm)) { toast('error', 'Shut down the VM first', 'Offline snapshots and clones require a stopped virtual machine.'); return; }
    if (!vm.managed) { toast('error', 'External domain', 'Only BloodCP-managed domains can be cloned.'); return; }
    $('#vm-clone-source').value = vm.name;
    $('#vm-clone-title').textContent = `Clone ${vm.name}`;
    const curId = vm.chain && vm.chain.current ? vm.chain.current.id : '';
    $('#vm-clone-sub').textContent = `${vmHwSummary(vm)} · active layer ${curId || '—'}`;
    const snaps = vm.snapshots || [];
    $('#vm-clone-snapshot').innerHTML = `<option value="">Current state (layer ${esc(curId || 'active')})</option>` + snaps.map((s) => `<option value="${esc(s.id)}">${esc(s.label)} (${esc(s.id)})</option>`).join('');
    let baseName = `${vm.name}-clone`;
    if (baseName.length > 48) baseName = baseName.slice(0, 48);
    $('#vm-clone-name').value = baseName;
    $('#vm-clone-mode').value = 'linked';
    $('#vm-clone-desc').value = '';
    const err = $('#vm-clone-error'); if (err) err.textContent = '';
    $('#vm-clone-modal').hidden = false;
    setTimeout(() => { const el = $('#vm-clone-name'); if (el) { el.focus(); el.select(); } }, 0);
  }
  function onVmCloneSubmit(e) {
    e.preventDefault();
    const err = $('#vm-clone-error');
    if (err) err.textContent = '';
    const source = $('#vm-clone-source').value;
    const name = $('#vm-clone-name').value.trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,47}$/.test(name)) { if (err) err.textContent = 'Clone name must be 1-48 characters (letters, digits, dot, underscore or dash) and start with a letter or digit.'; return; }
    if (name === source) { if (err) err.textContent = 'Choose a different name than the source VM.'; return; }
    const mode = $('#vm-clone-mode').value;
    const snap = $('#vm-clone-snapshot').value;
    const desc = $('#vm-clone-desc').value.trim();
    closeVmModal('vm-clone-modal');
    state.vmsSelected = name;
    state.vmsTab = 'summary';
    doResourceAction('vm', `vm:${source}`, 'clone', `Clone ${source}`, { clone_name: name, clone_mode: mode, clone_snapshot: snap, vm_description: desc });
  }
  function openVmDeleteModal(vm) {
    if (!vm) return;
    if (vmIsActive(vm)) { toast('error', 'Shut down the VM first', 'Power off the virtual machine before deleting it.'); return; }
    $('#vm-delete-name').value = vm.name;
    $('#vm-delete-sub').textContent = `${vm.name} · ${vm.uuid || ''}`;
    $('#vm-delete-storage').checked = true;
    const err = $('#vm-delete-error'); if (err) err.textContent = '';
    $('#vm-delete-modal').hidden = false;
    setTimeout(() => { const b = $('#vm-delete-save'); if (b) b.focus(); }, 0);
  }
  function onVmDeleteSubmit(e) {
    e.preventDefault();
    const name = $('#vm-delete-name').value.trim();
    if (!name) return;
    const deleteStorage = $('#vm-delete-storage').checked;
    closeVmModal('vm-delete-modal');
    state.vmsSelected = '';
    doResourceAction('vm', `vm:${name}`, 'delete', `Delete ${name}`, { delete_storage: deleteStorage ? '1' : '0' });
  }
  function openVmIsoModal(vm) {
    if (!vm) return;
    if (vmIsActive(vm)) { toast('error', 'Shut down the VM first', 'Change CD/DVD media while the VM is stopped.'); return; }
    const isos = (state.vms && state.vms.isos) || [];
    if (!isos.length) {
      toast('error', 'No ISO images found', 'Copy .iso files into the isos storage location (default /var/lib/bloodcp-vm/isos), then refresh.');
      return;
    }
    const modal = $('#vm-iso-modal');
    modal.dataset.vmName = vm.name;
    $('#vm-iso-sub').textContent = `${vm.name} · choose an installer or driver ISO`;
    const sel = $('#vm-iso-select');
    sel.innerHTML = isos.map((iso) => `<option value="${esc(iso.path)}">${esc(iso.name)} (${esc(formatBytes(iso.size_bytes))})</option>`).join('');
    if (vm.iso && isos.some((i) => i.path === vm.iso)) sel.value = vm.iso;
    const err = $('#vm-iso-error'); if (err) err.textContent = '';
    modal.hidden = false;
    setTimeout(() => sel.focus(), 0);
  }
  function onVmIsoSubmit(e) {
    e.preventDefault();
    const err = $('#vm-iso-error');
    if (err) err.textContent = '';
    const name = $('#vm-iso-modal').dataset.vmName || '';
    const iso = $('#vm-iso-select').value;
    if (!name || !iso) { if (err) err.textContent = 'Select an ISO image.'; return; }
    closeVmModal('vm-iso-modal');
    doResourceAction('vm', `vm:${name}`, 'attach-iso', `Attach ISO to ${name}`, { vm_iso: iso });
  }
  function renderVmStorageModal() {
    const body = $('#vm-storage-body');
    if (!body) return;
    const data = state.vms || { storage: [], isos: [] };
    const storage = Array.isArray(data.storage) ? data.storage : [];
    const isos = Array.isArray(data.isos) ? data.isos : [];
    const locs = storage.map((loc) => {
      const sel = loc.selinux || {};
      const acc = loc.qemu_access || {};
      const tone = loc.healthy ? 'ok' : 'danger';
      return `<div class="vm-storage-loc">
        <div class="vm-storage-head">
          <div><span class="esx-tag">${esc(loc.role)}</span> <span class="vm-storage-path">${esc(loc.path)}</span></div>
          <div class="btn-row">
            <button class="esx-btn" type="button" data-res-kind="vm" data-res-target="vm-storage" data-res-action="repair" data-res-storage-path="${esc(loc.path)}" data-res-storage-role="${esc(loc.role)}" data-res-label="Repair ${esc(loc.path)}">${icon('sliders')}<span>Repair</span></button>
            <button class="esx-btn danger" type="button" data-res-kind="vm" data-res-target="vm-storage" data-res-action="remove" data-res-storage-path="${esc(loc.path)}" data-res-storage-role="${esc(loc.role)}" data-res-label="Remove ${esc(loc.path)} from registry" data-confirm-title="Remove storage location" data-confirm="Remove ${esc(loc.path)} (${esc(loc.role)}) from the BloodCP storage registry? Files stay on disk." data-confirm-ok="Remove">${icon('x')}<span>Remove</span></button>
          </div>
        </div>
        <div class="vm-storage-meta">
          <span class="esx-tag ${tone}">${loc.exists ? (loc.healthy ? 'healthy' : 'needs repair') : 'missing'}</span>
          <span>owner ${esc(loc.owner || '?')}:${esc(loc.group || '?')} · mode ${esc(loc.mode || '?')}</span>
          <span>SELinux ${esc(sel.mode || '?')} ${esc(sel.label || 'unlabeled')} → ${esc(sel.expected || '?')}</span>
          <span>qemu r:${acc.read ? 'yes' : 'no'} w:${acc.write ? 'yes' : 'no'} x:${acc.traverse ? 'yes' : 'no'}</span>
          <span>${esc(loc.filesystem || 'fs?')} · ${esc(formatBytes(loc.free_bytes || 0))} free / ${esc(formatBytes(loc.total_bytes || 0))}</span>
        </div>
        ${(loc.issues || []).length ? `<ul class="vm-storage-issues">${loc.issues.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>` : ''}
        ${(loc.warnings || []).length ? `<ul class="vm-storage-warns">${loc.warnings.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>` : ''}
      </div>`;
    }).join('');
    const isoHtml = isos.length
      ? `<div class="esx-kv-list">${isos.map((iso) => `<div class="esx-kv-row"><span class="k esx-mono">${esc(iso.path)}</span><span class="v">${esc(formatBytes(iso.size_bytes))}</span></div>`).join('')}</div>`
      : `<div class="esx-note" style="margin:0"><div>No ISO files found. Copy .iso files to <code>/var/lib/bloodcp-vm/isos</code> and refresh.</div></div>`;
    body.innerHTML = `
      <div class="esx-section-title">Storage locations <span class="esx-tag">${esc(storage.length)} roles · ${esc(storage.filter((s) => s.healthy).length)} healthy</span></div>
      ${locs || '<div class="esx-note"><div>No storage locations are registered.</div></div>'}
      <form class="vm-storage-add" id="vm-storage-add-form" autocomplete="off">
        <label class="login-field"><span>New location (absolute path, no symlinks)</span><input id="vm-storage-new-path" type="text" spellcheck="false" placeholder="/srv/bloodcp-vms" required></label>
        <label class="login-field role-field"><span>Role</span><select id="vm-storage-new-role"><option value="vms">vms</option><option value="isos">isos</option></select></label>
        <button class="esx-btn primary" type="submit" id="vm-storage-add-btn">${icon('plus')}<span>Register</span></button>
      </form>
      <div class="form-hint">Registering sets ownership, mode and SELinux labels. Removing only unregisters the location; files stay on disk.</div>
      <div class="esx-section-title" style="margin-top:14px">ISO images <span class="esx-tag">${esc(isos.length)} found</span></div>
      ${isoHtml}`;
    bindResourceButtons(body);
    const form = $('#vm-storage-add-form');
    if (form) form.addEventListener('submit', (e) => {
      e.preventDefault();
      const path = $('#vm-storage-new-path').value.trim();
      if (!path || !path.startsWith('/')) { toast('error', 'Storage path required', 'Enter an absolute directory path.'); return; }
      const role = $('#vm-storage-new-role').value;
      doResourceAction('vm', 'vm-storage', 'add', `Register ${path}`, { storage_path: path, storage_role: role });
    });
  }
  function openVmStorageModal() {
    if (!state.vms) return;
    state.vmStorageOpen = true;
    renderVmStorageModal();
    $('#vm-storage-modal').hidden = false;
  }
  function closeVmStorageModal() {
    state.vmStorageOpen = false;
    closeVmModal('vm-storage-modal');
  }
  function closeVmModals() {
    ['vm-create-modal', 'vm-clone-modal', 'vm-iso-modal', 'vm-delete-modal', 'vm-import-modal', 'vm-hardware-modal', 'vm-networks-modal', 'vm-usb-modal'].forEach(closeVmModal);
    closeVmStorageModal();
    closeVmDetailsModal();
    state.vmHardwareOpen = false;
    state.vmNetworksOpen = false;
    state.vmUsbOpen = false;
    state.vmUsbVm = '';
    state.vmUsbDevices = null;
    closeVmConsole();
  }

  /* ------------------------------------------------------------ VM console */
  const vmConsole = {
    name: '', open: false, pollTimer: 0, cleanupParent: null, cleanupFrame: null,
    styleInjected: false, frameDoc: null, clipRfb: null, connected: false, lastStatus: '',
    lowLatency: false, pointerDot: false, fit: true, grabbed: false,
    fullscreen: false, hiddenToolbar: false,
  };
  const VK = { CTRL: 0xFFE3, ALT: 0xFFE9, BACKSPACE: 0xFF08, PRINT: 0xFF61, F1: 0xFFBE };
  function vmFrameWin() {
    try { return $('#vm-console-frame-el').contentWindow; } catch (_) { return null; }
  }
  function vmRfb() {
    const win = vmFrameWin();
    try { return (win && win.vemuUI && win.vemuUI.rfb) || null; } catch (_) { return null; }
  }
  function vmSetConsoleStatus(text, kind) {
    const status = $('#vm-console-status');
    if (status) status.textContent = text;
    const live = $('#vm-console-live');
    if (live) live.className = `vm-console-live ${kind || ''}`;
    const loading = $('#vm-console-loading');
    const loadText = $('#vm-console-loading-text');
    if (kind === 'connected') {
      if (loading) loading.hidden = true;
    } else {
      if (loading) loading.hidden = false;
      if (loadText) loadText.textContent = text || 'Connecting to console…';
    }
    vmConsole.lastStatus = text;
  }
  function vmInjectConsoleStyle(win) {
    try {
      const doc = win.document;
      if (!doc || doc.getElementById('bloodcp-native-chrome')) return true;
      const style = doc.createElement('style');
      style.id = 'bloodcp-native-chrome';
      style.textContent = '#noVNC_control_bar_anchor, #noVNC_control_bar, #noVNC_control_bar_hint, #noVNC_status, #noVNC_connect_dlg, #noVNC_transition, #noVNC_hint_anchor, .noVNC_connect_layer, #noVNC_fallback_error { display: none !important; } html, body { background: #000 !important; overflow: hidden; width: 100%; height: 100%; margin: 0; } #noVNC_container { width: 100% !important; height: 100% !important; top: 0 !important; left: 0 !important; right: 0 !important; bottom: 0 !important; }';
      (doc.head || doc.documentElement).appendChild(style);
      return true;
    } catch (_) { return false; }
  }
  function vmEnsureFrameDoc(win) {
    try {
      const doc = win.document;
      if (!doc || doc.readyState === 'loading') return;
      if (vmConsole.frameDoc === doc) return;
      vmInjectConsoleStyle(win);
      if (vmConsole.cleanupFrame) { try { vmConsole.cleanupFrame(); } catch (_) {} vmConsole.cleanupFrame = null; }
      vmConsole.cleanupFrame = vmAttachHotkeys(doc, true);
      vmConsole.frameDoc = doc;
      vmConsole.styleInjected = true;
    } catch (_) {}
  }
  function vmAttachHotkeys(doc, fromFrame) {
    if (!doc) return () => {};
    const handler = (ev) => {
      let handled = false;
      try { handled = fromFrame ? (window.__vmConsoleHotkey ? window.__vmConsoleHotkey(ev) : false) : vmConsoleHotkey(ev); } catch (_) { handled = false; }
      if (handled) { ev.preventDefault(); ev.stopPropagation(); }
    };
    doc.addEventListener('keydown', handler, true);
    return () => { try { doc.removeEventListener('keydown', handler, true); } catch (_) {} };
  }
  function vmConsoleHotkey(e) {
    if (!vmConsole.open) return false;
    const ctrl = e.ctrlKey || e.metaKey;
    const alt = e.altKey;
    const key = String(e.key || '');
    const code = String(e.code || '');
    if (key === 'F9' || (ctrl && e.shiftKey && (code === 'KeyT' || key.toLowerCase() === 't'))) {
      vmToggleToolbar();
      return true;
    }
    if (ctrl && alt) {
      if (code === 'Insert' || key === 'Insert') { vmSendCtrlAltDel(); return true; }
      if (code === 'KeyF' || key.toLowerCase() === 'f') { vmToggleFullscreen(); return true; }
      if (code === 'PrintScreen' || key === 'PrintScreen') { vmTakeScreenshot(); return true; }
      if (code === 'KeyV' || key.toLowerCase() === 'v') { vmPasteFromClipboard(); return true; }
    }
    if (key === 'Escape' && vmConsole.fullscreen) { vmExitFullscreen(); return true; }
    return false;
  }
  function vmToggleFullscreen() { vmToggleFullscreen(); }
  function vmRfbAction(fn) {
    const win = vmFrameWin();
    let rfb = null;
    try { rfb = win && win.vemuUI && win.vemuUI.rfb; } catch (_) {}
    if (!rfb) { toast('error', 'Console not ready', 'Wait for the console to connect to the VM.'); return; }
    try { fn(rfb, win); } catch (err) { toast('error', 'Console action failed', err.message || ''); }
  }
  function vmSendCtrlAltDel() { vmRfbAction((rfb) => rfb.sendCtrlAltDel()); }
  function vmSendKeyChord(keys) {
    vmRfbAction((rfb) => {
      keys.forEach(([ks, code]) => rfb.sendKey(ks, code, true));
      keys.slice().reverse().forEach(([ks, code]) => rfb.sendKey(ks, code, false));
    });
  }
  function vmSendNamedKey(name) {
    if (name === 'ctrl-alt-del') { vmSendCtrlAltDel(); return; }
    if (name === 'ctrl-alt-backspace') {
      vmSendKeyChord([[VK.CTRL, 'ControlLeft'], [VK.ALT, 'AltLeft'], [VK.BACKSPACE, 'Backspace']]);
      return;
    }
    if (name === 'printscreen') { vmSendKeyChord([[VK.PRINT, 'PrintScreen']]); return; }
    const m = /^ctrl-alt-f(\d+)$/.exec(name || '');
    if (m) {
      const n = Math.max(1, Math.min(12, Number(m[1])));
      vmSendKeyChord([[VK.CTRL, 'ControlLeft'], [VK.ALT, 'AltLeft'], [VK.F1 + n - 1, `F${n}`]]);
    }
  }
  function vmPasteFromClipboardFallback() {
    let text = '';
    try { text = window.prompt('Text to paste into the guest:') || ''; } catch (_) { text = ''; }
    if (text) vmRfbAction((rfb) => rfb.clipboardPasteFrom(text));
  }
  async function vmPasteFromClipboard() {
    let text = '';
    try {
      if (navigator.clipboard && navigator.clipboard.readText) text = await navigator.clipboard.readText();
    } catch (_) { text = ''; }
    if (!text) { vmPasteFromClipboardFallback(); return; }
    vmRfbAction((rfb) => rfb.clipboardPasteFrom(text));
  }
  function vmTakeScreenshot() {
    const win = vmFrameWin();
    let canvas = null;
    try { canvas = win.document.querySelector('#noVNC_container canvas') || win.document.querySelector('canvas'); } catch (_) {}
    if (!canvas || !canvas.width || !canvas.height) { toast('error', 'Screenshot unavailable', 'The console canvas is not ready yet.'); return; }
    try {
      const data = canvas.toDataURL('image/jpeg', 0.92);
      const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-');
      const a = document.createElement('a');
      a.href = data;
      a.download = `bloodcp-${vmConsole.name}-${stamp}.jpg`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      toast('ok', 'Screenshot saved', `bloodcp-${vmConsole.name}-${stamp}.jpg`);
    } catch (err) {
      toast('error', 'Screenshot failed', err.message || '');
    }
  }
  async function vmToggleFullscreen() {
    const shell = $('#vm-console-shell');
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await shell.requestFullscreen();
    } catch (err) {
      toast('error', 'Fullscreen unavailable', err.message || 'The browser refused fullscreen mode.');
    }
  }
  function vmExitFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }
  function vmSetToolbarHidden(hidden) {
    vmConsole.hiddenToolbar = !!hidden;
    const shell = $('#vm-console-shell');
    if (shell) shell.classList.toggle('toolbar-hidden', vmConsole.hiddenToolbar);
    const reveal = $('#vc-reveal');
    if (reveal) reveal.hidden = !vmConsole.hiddenToolbar;
    vmRescaleConsole();
  }
  function vmRescaleConsole() {
    requestAnimationFrame(() => {
      try {
        const win = vmFrameWin();
        if (!win) return;
        win.dispatchEvent(new Event('resize'));
        if (win.vemuSetResize) win.vemuSetResize(vmConsole.fit ? 'scale' : 'off');
      } catch (_) {}
    });
  }
  function vmToggleToolbar() { vmSetToolbarHidden(!vmConsole.hiddenToolbar); }
  function vmCloseMenus() {
    document.querySelectorAll('.vm-menu').forEach((m) => { m.hidden = true; });
    ['vc-power-btn', 'vc-sendkey-btn', 'vc-view-btn'].forEach((id) => { const b = $('#' + id); if (b) b.setAttribute('aria-expanded', 'false'); });
  }
  function vmToggleMenu(btnId, menuId) {
    const menu = $('#' + menuId);
    const btn = $('#' + btnId);
    if (!menu || !btn) return;
    const open = menu.hidden;
    vmCloseMenus();
    if (open) { menu.hidden = false; btn.setAttribute('aria-expanded', 'true'); }
  }
  function updateVmViewMenu() {
    document.querySelectorAll('[data-vc-view]').forEach((btn) => {
      const v = btn.dataset.vcView;
      const on = v === 'fit' ? vmConsole.fit : v === 'actual' ? !vmConsole.fit : v === 'lowlatency' ? vmConsole.lowLatency : v === 'dot' ? vmConsole.pointerDot : false;
      const check = btn.querySelector('.vm-check');
      if (check) check.textContent = on ? '✓' : '';
      btn.classList.toggle('active', on);
    });
  }
  function updateVmConsolePowerUi() {
    let vm = null;
    try { vm = (state.vms && state.vms.vms || []).find((v) => v.name === vmConsole.name) || null; } catch (_) {}
    const startBtn = document.querySelector('[data-vc-action="power-start"]');
    const forceBtn = document.querySelector('[data-vc-action="power-force-off"]');
    if (startBtn) startBtn.disabled = vm ? vmIsActive(vm) : false;
    if (forceBtn) forceBtn.disabled = vm ? !vmIsActive(vm) : false;
  }
  function vmSetView(which) {
    const win = vmFrameWin();
    if (which === 'fit' || which === 'actual') {
      vmConsole.fit = which === 'fit';
      try { if (win && win.vemuSetResize) win.vemuSetResize(which === 'fit' ? 'scale' : 'off'); } catch (_) {}
    } else if (which === 'lowlatency') {
      vmConsole.lowLatency = !vmConsole.lowLatency;
      const rfb = vmRfb();
      if (rfb) { try { rfb.qualityLevel = vmConsole.lowLatency ? 5 : 6; rfb.compressionLevel = vmConsole.lowLatency ? 0 : 2; } catch (_) {} }
    } else if (which === 'dot') {
      vmConsole.pointerDot = !vmConsole.pointerDot;
      try {
        if (win && win.vemuSetShowDot) win.vemuSetShowDot(vmConsole.pointerDot);
        else { const rfb = vmRfb(); if (rfb) rfb.showDotCursor = vmConsole.pointerDot; }
      } catch (_) {}
    }
    updateVmViewMenu();
  }
  function vmPollConsole() {
    if (!vmConsole.open) return;
    const win = vmFrameWin();
    if (!win) return;
    try {
      vmEnsureFrameDoc(win);
      const ui = win.vemuUI;
      const rfb = ui && ui.rfb;
      if (!ui) return;
      if (ui.connected) {
        vmSetConsoleStatus('Connected', 'connected');
        vmConsole.connected = true;
      } else if (vmConsole.connected) {
        vmSetConsoleStatus('Disconnected — reconnecting…', 'connecting');
        vmConsole.connected = false;
      } else if (rfb) {
        vmSetConsoleStatus('Connecting…', 'connecting');
      }
      if (rfb && vmConsole.clipRfb !== rfb) {
        vmConsole.clipRfb = rfb;
        try {
          rfb.addEventListener('clipboard', (ev) => {
            const text = ev && ev.detail && ev.detail.text;
            if (typeof text === 'string' && text && navigator.clipboard && navigator.clipboard.writeText) {
              navigator.clipboard.writeText(text).catch(() => {});
            }
          });
        } catch (_) {}
        if (vmConsole.lowLatency) { try { rfb.qualityLevel = 5; rfb.compressionLevel = 0; } catch (_) {} }
        if (vmConsole.pointerDot) { try { rfb.showDotCursor = true; } catch (_) {} }
      }
      if (rfb && rfb._fbWidth && rfb._fbHeight) {
        const f = $('#vm-console-frame');
        if (f) f.textContent = `${rfb._fbWidth} × ${rfb._fbHeight}`;
      }
      updateVmConsolePowerUi();
    } catch (_) {}
  }
  function onVmConsoleFrameLoad() {
    if (!vmConsole.open) return;
    const win = vmFrameWin();
    if (!win) return;
    vmEnsureFrameDoc(win);
    try { if (win.vemuSetShowDot) win.vemuSetShowDot(vmConsole.pointerDot); } catch (_) {}
    try { if (win.vemuSetResize) win.vemuSetResize(vmConsole.fit ? 'scale' : 'off'); } catch (_) {}
  }
  async function openVmConsole(name) {
    if (!state.admin) {
      toast('error', 'Administrator access required', 'VM consoles are restricted to accounts in an administrative group.');
      return;
    }
    if (location.protocol !== 'https:') {
      toast('error', 'HTTPS required for console', 'Open BloodCP through Caddy HTTPS (https://…:9443) to use noVNC.');
      return;
    }
    let info = null;
    try {
      info = await requestJson(`/api/vms/console?name=${encodeURIComponent(name)}`);
    } catch (err) {
      if (err.status === 401) return;
      toast('error', 'Console unavailable', err.message || 'The VM is not running.');
      return;
    }
    closeVmConsole();
    vmConsole.name = name;
    vmConsole.open = true;
    vmConsole.styleInjected = false;
    vmConsole.frameDoc = null;
    vmConsole.clipRfb = null;
    vmConsole.connected = false;
    vmConsole.grabbed = false;
    vmConsole.fit = true;
    vmConsole.lowLatency = false;
    vmConsole.pointerDot = false;
    vmSetToolbarHidden(false);
    vmCloseMenus();
    updateVmViewMenu();
    const grab = $('#vc-grab'); if (grab) grab.classList.remove('active');
    $('#vm-console-name').textContent = name;
    $('#vm-console-frame').textContent = '';
    vmSetConsoleStatus('Connecting…', 'connecting');
    $('#vm-console-modal').hidden = false;
    const iframe = $('#vm-console-frame-el');
    const params = new URLSearchParams({
      autoconnect: '1', resize: 'scale', view_clip: '0', reconnect: '1', bell: 'off',
      quality: '6', compression: '2', host: location.hostname, port: location.port || '',
      path: `vm-console/websockify?token=${info.token}`, encrypt: '1', show_dot: '0',
    });
    iframe.addEventListener('load', onVmConsoleFrameLoad);
    iframe.src = `/vm-console/vnc.html?${params.toString()}`;
    vmConsole.cleanupParent = vmAttachHotkeys(document, false);
    vmConsole.pollTimer = setInterval(vmPollConsole, 400);
    updateVmConsolePowerUi();
    setTimeout(() => { if (vmConsole.open) { try { $('#vm-console-shell').focus(); } catch (_) {} } }, 80);
  }
  function detachVmConsole() {
    if (!vmConsole.open || !vmConsole.name) return;
    const name = vmConsole.name;
    const w = 1280, h = 820;
    const left = Math.max(0, Math.round((window.screenX || 0) + (((window.outerWidth || w) - w) / 2)));
    const top = Math.max(0, Math.round((window.screenY || 0) + (((window.outerHeight || h) - h) / 2)));
    const features = `popup=yes,width=${w},height=${h},left=${left},top=${top},menubar=no,toolbar=no,location=no,status=no,resizable=yes,scrollbars=no,fullscreen=yes`;
    const win = window.open(`/vm-detach.html?name=${encodeURIComponent(name)}&theme=${encodeURIComponent(state.theme)}`, `bloodcp-vm-console-${name}`, features);
    if (!win) {
      toast('error', 'Popup blocked', 'Allow popups for BloodCP to detach the console to a new window.');
      return;
    }
    try { win.focus(); } catch (_) {}
    closeVmConsole();
  }
  function closeVmConsole() {
    const modal = $('#vm-console-modal');
    if (vmConsole.pollTimer) { clearInterval(vmConsole.pollTimer); vmConsole.pollTimer = 0; }
    if (vmConsole.cleanupParent) { try { vmConsole.cleanupParent(); } catch (_) {} vmConsole.cleanupParent = null; }
    if (vmConsole.cleanupFrame) { try { vmConsole.cleanupFrame(); } catch (_) {} vmConsole.cleanupFrame = null; }
    const iframe = $('#vm-console-frame-el');
    if (iframe) {
      try { iframe.removeEventListener('load', onVmConsoleFrameLoad); } catch (_) {}
      try { iframe.src = 'about:blank'; } catch (_) {}
    }
    if (document.fullscreenElement && modal && modal.contains(document.fullscreenElement)) {
      document.exitFullscreen().catch(() => {});
    }
    if (modal) modal.hidden = true;
    vmCloseMenus();
    vmConsole.open = false;
    vmConsole.name = '';
    vmConsole.connected = false;
    vmConsole.styleInjected = false;
    vmConsole.frameDoc = null;
    vmConsole.clipRfb = null;
    vmConsole.fullscreen = false;
    vmConsole.hiddenToolbar = false;
  }
  function bindVmConsoleChrome() {
    const fkeys = $('#vc-fkeys');
    if (fkeys) {
      fkeys.innerHTML = Array.from({ length: 12 }, (_, i) => `<button type="button" data-vc-key="ctrl-alt-f${i + 1}">Ctrl+Alt+F${i + 1}</button>`).join('');
    }
    const bindMenuBtn = (btnId, menuId) => {
      const btn = $('#' + btnId);
      if (!btn) return;
      btn.addEventListener('click', (e) => { e.stopPropagation(); vmToggleMenu(btnId, menuId); });
    };
    bindMenuBtn('vc-power-btn', 'vc-power-menu');
    bindMenuBtn('vc-sendkey-btn', 'vc-sendkey-menu');
    bindMenuBtn('vc-view-btn', 'vc-view-menu');
    document.addEventListener('click', (e) => {
      if (!e.target.closest('.vm-menu-wrap')) vmCloseMenus();
    });
    const powerMenu = $('#vc-power-menu');
    if (powerMenu) powerMenu.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-vc-action]');
      if (!btn || btn.disabled) return;
      vmCloseMenus();
      const action = btn.dataset.vcAction;
      if (action === 'power-start') {
        doResourceAction('vm', `vm:${vmConsole.name}`, 'start', `Start ${vmConsole.name}`);
      } else if (action === 'power-force-off') {
        const ok = await confirmAction('Force off virtual machine', `Force off ${vmConsole.name}? Unsaved guest data may be lost.`, 'Force off');
        if (ok) doResourceAction('vm', `vm:${vmConsole.name}`, 'force-off', `Force off ${vmConsole.name}`);
      }
    });
    const sendMenu = $('#vc-sendkey-menu');
    if (sendMenu) sendMenu.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-vc-key]');
      if (!btn) return;
      vmCloseMenus();
      vmSendNamedKey(btn.dataset.vcKey);
    });
    const viewMenu = $('#vc-view-menu');
    if (viewMenu) viewMenu.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-vc-view]');
      if (!btn) return;
      vmSetView(btn.dataset.vcView);
    });
    const grab = $('#vc-grab');
    if (grab) grab.addEventListener('click', () => {
      vmConsole.grabbed = !vmConsole.grabbed;
      grab.classList.toggle('active', vmConsole.grabbed);
      vmRfbAction((rfb) => { if (vmConsole.grabbed) rfb.focus(); else rfb.blur(); });
    });
    const reconnect = $('#vc-reconnect');
    if (reconnect) reconnect.addEventListener('click', () => {
      const win = vmFrameWin();
      vmSetConsoleStatus('Reconnecting…', 'connecting');
      vmConsole.connected = false;
      try {
        if (win && win.vemuReconnect) win.vemuReconnect();
        else if (win && win.vemuUI) win.vemuUI.reconnect();
        else { const iframe = $('#vm-console-frame-el'); if (iframe) iframe.src = iframe.src; }
      } catch (_) {}
    });
    const screenshot = $('#vc-screenshot');
    if (screenshot) screenshot.addEventListener('click', vmTakeScreenshot);
    const fullscreen = $('#vc-fullscreen');
    if (fullscreen) fullscreen.addEventListener('click', vmToggleFullscreen);
    const hide = $('#vc-hide-toolbar');
    if (hide) hide.addEventListener('click', () => vmSetToolbarHidden(true));
    const reveal = $('#vc-reveal');
    if (reveal) reveal.addEventListener('click', () => vmSetToolbarHidden(false));
    const detach = $('#vc-detach');
    if (detach) detach.addEventListener('click', detachVmConsole);
    const close = $('#vc-close');
    if (close) close.addEventListener('click', closeVmConsole);
    document.addEventListener('fullscreenchange', () => {
      vmConsole.fullscreen = document.fullscreenElement === $('#vm-console-shell');
      const btn = $('#vc-fullscreen');
      if (btn) {
        btn.classList.toggle('active', vmConsole.fullscreen);
        btn.textContent = vmConsole.fullscreen ? 'Exit full' : 'Fullscreen';
      }
      vmRescaleConsole();
    });
    window.__vmConsoleHotkey = (e) => vmConsoleHotkey(e);
  }

  /* ------------------------------------------------------------------- users */
  function flattenUsers(raw) {
    const system = (raw && raw.system) || {};
    const sysUsers = Array.isArray(system.users) ? system.users : [];
    const accountUsers = ((raw && raw.users) || []).map((entry) => {
      const a = busProps(entry.account);
      return {
        name: String(bv(a.UserName) ?? '?'),
        real: String(bv(a.RealName) ?? ''),
        uid: Number(bv(a.Uid) ?? 0),
        shell: String(bv(a.Shell) ?? ''),
        home: String(bv(a.HomeDirectory) ?? ''),
        locked: !!bv(a.Locked),
        system: !!bv(a.SystemAccount),
        accountType: Number(bv(a.AccountType) ?? 0),
        groups: [], primaryGid: 0, samba: false, totp: false, pendingTotp: false,
      };
    }).sort((a, b) => a.uid - b.uid);
    const users = sysUsers.length ? sysUsers.map((u) => ({
      name: String(u.name || '?'),
      real: String(u.real || ''),
      uid: Number(u.uid || 0),
      shell: String(u.shell || ''),
      home: String(u.home || ''),
      locked: !!u.locked,
      system: false,
      accountType: 1,
      groups: Array.isArray(u.groups) ? u.groups.map(String) : [],
      primaryGid: Number(u.primary_group_gid || 0),
      samba: !!u.samba,
      totp: !!u.totp,
      pendingTotp: !!u.pending_totp,
    })).sort((a, b) => a.uid - b.uid) : accountUsers;
    const groups = Array.isArray(system.groups) ? system.groups.map((g) => ({
      name: String(g.name || ''),
      gid: Number(g.gid || 0),
      system: !!g.system,
      members: Array.isArray(g.members) ? g.members.map(String) : [],
    })).filter((g) => g.name) : [];
    const sessions = ((raw && raw.sessions) || []).map((entry) => {
      const s = busProps(entry.session);
      const seat = bv(s.Seat);
      const user = bv(s.User);
      return {
        id: String(bv(s.Id) ?? ''),
        name: String(bv(s.Name) ?? ''),
        uid: Array.isArray(user) ? Number(user[0]) : 0,
        seat: Array.isArray(seat) ? String(seat[0] ?? '') : '',
        tty: String(bv(s.TTY) ?? ''),
        display: String(bv(s.Display) ?? ''),
        remote: !!bv(s.Remote),
        remoteHost: String(bv(s.RemoteHost) ?? ''),
        remoteUser: String(bv(s.RemoteUser) ?? ''),
        state: String(bv(s.State) ?? ''),
        type: String(bv(s.Type) ?? ''),
        cls: String(bv(s.Class) ?? ''),
        active: !!bv(s.Active),
      };
    });
    return { users, sessions, groups, sambaAvailable: !!system.samba_available };
  }
  function initials(name) {
    const parts = String(name || '?').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return '?';
    return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
  }
  function renderUsers() {
    const view = $('#view');
    if (state.users && state.users.error) {
      view.innerHTML = `<div class="alert danger">${icon('alert')}<div><div class="alert-title">Users information is not available</div><div class="alert-desc">${esc(state.users.error)}</div></div></div>`;
      return;
    }
    if (!state.users) { view.innerHTML = loadingHtml('Reading accounts and sessions…'); return; }
    const raw = state.users;
    const data = flattenUsers(raw);
    const activeSessions = data.sessions.filter((x) => x.active).length;
    const sambaCount = data.users.filter((u) => u.samba).length;
    const totpCount = data.users.filter((u) => u.totp).length;
    const userRows = data.users.map((u) => {
      const chips = [];
      chips.push(u.locked
        ? '<span class="badge warn"><span class="dot"></span>locked</span>'
        : '<span class="badge ok"><span class="dot"></span>active</span>');
      if (u.samba) chips.push('<span class="badge ok"><span class="dot"></span>SMB</span>');
      if (u.totp) chips.push('<span class="badge ok"><span class="dot"></span>TOTP</span>');
      else if (u.pendingTotp) chips.push('<span class="badge warn"><span class="dot"></span>TOTP pending</span>');
      const groups = u.groups || [];
      const maxShow = 4;
      let groupHtml = groups.slice(0, maxShow).map((g) => `<span class="badge">${esc(g)}</span>`).join('');
      if (groups.length > maxShow) groupHtml += `<span class="badge" title="${esc(groups.join(', '))}">+${groups.length - maxShow}</span>`;
      if (!groupHtml) groupHtml = '<span class="muted">—</span>';
      const isSelf = u.name === state.user;
      const lockAction = u.locked ? 'unlock' : 'lock';
      const lockLabel = `${lockAction === 'lock' ? 'Lock' : 'Unlock'} ${u.name}`;
      const lockBtn = `<button class="btn outline compact" type="button" data-res-kind="user" data-res-target="${esc(u.name)}" data-res-action="${lockAction}" data-res-label="${esc(lockLabel)}" ${isSelf ? 'disabled title="Cannot lock the signed-in account"' : ''}>${icon(lockAction === 'lock' ? 'lock' : 'unlock')}<span>${lockAction === 'lock' ? 'Lock' : 'Unlock'}</span></button>`;
      const pwdBtn = `<button class="btn outline compact" type="button" data-user-password="${esc(u.name)}" data-user-samba="${u.samba ? '1' : '0'}">${icon('key')}<span>Password</span></button>`;
      const groupsBtn = `<button class="btn outline compact" type="button" data-user-groups-edit="${esc(u.name)}">${icon('users')}<span>Groups</span></button>`;
      const delBtn = `<button class="btn outline compact danger" type="button" data-res-kind="user" data-res-target="${esc(u.name)}" data-res-action="delete" data-res-label="${esc(`Delete user ${u.name}`)}" data-confirm-title="Delete user" data-confirm="${esc(`Delete user ${u.name} and home directory? Their files, group memberships and Samba password are removed.`)}" data-confirm-ok="Delete" ${isSelf ? 'disabled title="Cannot delete the signed-in account"' : ''}>${icon('x')}<span>Delete</span></button>`;
      return `<tr>
        <td><div class="user-cell"><span class="avatar">${esc(initials(u.real || u.name))}</span><div><div class="user-real">${esc(u.real || u.name)}</div><div class="muted small mono">@${esc(u.name)}</div><div class="user-subline mono">${esc(u.shell || '—')} · ${esc(u.home || '—')}</div></div></div></td>
        <td class="mono">${esc(u.uid)}</td>
        <td><div class="user-group-chips">${groupHtml}</div></td>
        <td class="col-state">${chips.join(' ')}</td>
        <td class="cell-actions"><div class="conn-actions">${lockBtn}${pwdBtn}${groupsBtn}${delBtn}</div></td>
      </tr>`;
    }).join('');
    const sessionRows = data.sessions.map((x) => {
      const toneCls = x.active ? 'ok' : (x.state === 'closing' ? 'warn' : '');
      const where = x.remote ? `remote ${x.remoteHost || ''}`.trim() : (x.tty || x.display || '—');
      const terminate = x.id ? `<button class="btn outline compact" type="button" data-res-kind="session" data-res-target="${esc(x.id)}" data-res-action="terminate" data-res-label="Terminate session ${esc(x.id)}">${icon('power')}<span>Terminate</span></button>` : '<span class="muted">—</span>';
      return `<tr>
        <td><span class="user-real">${esc(x.name || ('uid ' + x.uid))}</span>${x.remote && x.remoteUser ? ` <span class="muted small">(${esc(x.remoteUser)})</span>` : ''}</td>
        <td class="mono">${esc(x.id || '—')}${x.cls ? ` · ${esc(x.cls)}` : ''}</td>
        <td class="mono">${esc(where)}</td>
        <td class="mono">${esc(x.type || '—')}${x.seat ? ` · ${esc(x.seat)}` : ''}</td>
        <td class="col-state"><span class="badge ${toneCls}"><span class="dot"></span>${esc(x.state || 'unknown')}</span></td>
        <td class="cell-actions">${terminate}</td>
      </tr>`;
    }).join('');
    view.innerHTML = `
      <div class="users-page">
      <div class="stat-grid net-summary">
        <div class="card stat">
          <div class="stat-label">Local accounts</div>
          <div class="stat-value">${esc(data.users.length)}</div>
          <div class="stat-note">${esc(sambaCount)} SMB-ready${totpCount ? ` · ${esc(totpCount)} TOTP` : ''} · ${esc(data.groups.length)} groups</div>
        </div>
        <div class="card stat">
          <div class="stat-label">Active sessions</div>
          <div class="stat-value">${esc(activeSessions)}</div>
          <div class="stat-note">${esc(data.sessions.length)} total session${data.sessions.length === 1 ? '' : 's'}</div>
        </div>
        <div class="card stat">
          <div class="stat-label">Current user</div>
          <div class="stat-value">${esc(state.user || '—')}</div>
          <div class="stat-note">${state.admin ? 'in the admin group' : 'standard account'}</div>
        </div>
      </div>
      <div class="toolbar users-toolbar">
        <div class="muted small">Create local accounts, set passwords, assign groups and optionally create Samba passwords for SMB/CIFS shares.</div>
        <div class="btn-row">
          <button class="btn compact" type="button" id="user-create-btn">${icon('plus')}<span>New user</span></button>
          <button class="btn outline compact" type="button" id="group-create-btn">${icon('plus')}<span>New group</span></button>
          <button class="btn outline compact" type="button" id="users-refresh-btn">${icon('refresh')}<span>Refresh</span></button>
        </div>
      </div>
      <div class="card table-card user-accounts-card">
        <div class="card-head table-head"><div class="card-title">Accounts</div><div class="card-sub">local Linux accounts · groups, Samba and TOTP status from <code>bloodcp-system</code></div></div>
        <div class="svc-table-wrap user-accounts-wrap"><table class="svc-table user-table">
          <thead><tr><th>User</th><th style="width:78px">UID</th><th style="width:230px">Groups</th><th style="width:170px" class="col-state">State</th><th style="width:420px;text-align:right">Actions</th></tr></thead>
          <tbody>${userRows || '<tr><td colspan="5" class="svc-empty">No local standard accounts.</td></tr>'}</tbody>
        </table></div>
      </div>
      <div class="card table-card user-sessions-card">
        <div class="card-head table-head"><div class="card-title">Sessions</div><div class="card-sub">org.freedesktop.login1 · ListSessions</div></div>
        <div class="svc-table-wrap user-sessions-wrap"><table class="svc-table sessions-table">
          <thead><tr><th>User</th><th>Session</th><th>Location</th><th>Type / Seat</th><th class="col-state">State</th><th>Actions</th></tr></thead>
          <tbody>${sessionRows || '<tr><td colspan="6" class="svc-empty">No login sessions.</td></tr>'}</tbody>
        </table></div>
      </div>
      </div>`;
    const createBtn = $('#user-create-btn');
    if (createBtn) createBtn.addEventListener('click', openUserCreateModal);
    const groupCreateBtn = $('#group-create-btn');
    if (groupCreateBtn) groupCreateBtn.addEventListener('click', openGroupCreateModal);
    const refreshBtn = $('#users-refresh-btn');
    if (refreshBtn) refreshBtn.addEventListener('click', async () => { await loadUsers(); renderUsers(); });
    view.querySelectorAll('[data-user-password]').forEach((btn) => {
      btn.addEventListener('click', () => openUserPasswordModal(btn.dataset.userPassword, btn.dataset.userSamba === '1'));
    });
    view.querySelectorAll('[data-user-groups-edit]').forEach((btn) => {
      btn.addEventListener('click', () => openUserGroupsModal(btn.dataset.userGroupsEdit));
    });
    bindResourceButtons(view);
  }

  function setUserModalError(id, message) {
    const el = $(`#${id}`);
    if (el) el.textContent = message || '';
  }
  function closeUserModals() {
    ['user-create-modal', 'user-password-modal', 'user-groups-modal', 'group-create-modal'].forEach((id) => {
      const m = $(`#${id}`);
      if (m) m.hidden = true;
    });
    ['user-create-error', 'user-password-error', 'user-groups-error', 'group-create-error'].forEach((id) => setUserModalError(id, ''));
  }
  function openUserCreateModal() {
    const form = $('#user-create-form');
    if (form) form.reset();
    const data = flattenUsers(state.users || {});
    const box = $('#user-create-groups');
    if (box) {
      box.innerHTML = data.groups.length
        ? data.groups.map((g) => `<label class="net-port-opt" data-group-label="${esc(g.name.toLowerCase())}"><input type="checkbox" value="${esc(g.name)}"><span>${esc(g.name)}</span></label>`).join('')
        : '<span class="muted small" style="padding:4px">No Linux groups reported.</span>';
    }
    const sambaField = $('#user-create-samba-field');
    const sambaCheck = $('#user-create-samba');
    if (sambaField) sambaField.hidden = !data.sambaAvailable;
    if (sambaCheck) sambaCheck.checked = data.sambaAvailable;
    setUserModalError('user-create-error', '');
    $('#user-create-modal').hidden = false;
    setTimeout(() => { const el = $('#user-create-name'); if (el) el.focus(); }, 0);
  }
  function onUserCreateSubmit(e) {
    e.preventDefault();
    const name = $('#user-create-name').value.trim();
    const real = $('#user-create-real').value.trim();
    const pass = $('#user-create-pass').value;
    const pass2 = $('#user-create-pass2').value;
    if (!/^[a-z_][a-z0-9_-]{0,31}$/.test(name)) { setUserModalError('user-create-error', 'User name must start with a lowercase letter or underscore and use lowercase letters, digits, underscores or dashes (max 32).'); return; }
    if (real.length > 128 || /[:\x00-\x1f\x7f]/.test(real)) { setUserModalError('user-create-error', 'Full name must be at most 128 printable characters without colons.'); return; }
    if (pass.length < 4 || pass.length > 256) { setUserModalError('user-create-error', 'Password must be 4-256 characters.'); return; }
    if (/[\x00-\x1f\x7f]/.test(pass)) { setUserModalError('user-create-error', 'Password cannot contain control characters.'); return; }
    if (pass !== pass2) { setUserModalError('user-create-error', 'Passwords do not match.'); return; }
    const groups = Array.from(document.querySelectorAll('#user-create-groups input[type="checkbox"]:checked')).map((el) => el.value).join(',');
    const samba = $('#user-create-samba') && !$('#user-create-samba-field').hidden && $('#user-create-samba').checked ? '1' : '0';
    closeUserModals();
    doResourceAction('user', 'user', 'create', `Create user ${name}`, {
      user_name: name, user_real_name: real, user_password: pass, user_groups: groups, user_samba: samba,
    });
  }
  function openUserPasswordModal(name, hasSamba) {
    const form = $('#user-password-form');
    if (form) form.reset();
    const data = flattenUsers(state.users || {});
    $('#user-password-target').value = name;
    $('#user-password-title').textContent = `Set password for ${name}`;
    $('#user-password-sub').textContent = `@${name} · Linux password${data.sambaAvailable ? ' and optional Samba password' : ''}`;
    const sambaField = $('#user-password-samba-field');
    const sambaCheck = $('#user-password-samba');
    if (sambaField) sambaField.hidden = !data.sambaAvailable;
    if (sambaCheck) sambaCheck.checked = !!hasSamba;
    setUserModalError('user-password-error', '');
    $('#user-password-modal').hidden = false;
    setTimeout(() => { const el = $('#user-password-new'); if (el) el.focus(); }, 0);
  }
  function onUserPasswordSubmit(e) {
    e.preventDefault();
    const target = $('#user-password-target').value.trim();
    const pass = $('#user-password-new').value;
    const pass2 = $('#user-password-confirm').value;
    if (pass.length < 4 || pass.length > 256) { setUserModalError('user-password-error', 'Password must be 4-256 characters.'); return; }
    if (/[\x00-\x1f\x7f]/.test(pass)) { setUserModalError('user-password-error', 'Password cannot contain control characters.'); return; }
    if (pass !== pass2) { setUserModalError('user-password-error', 'Passwords do not match.'); return; }
    const sambaField = $('#user-password-samba-field');
    const samba = $('#user-password-samba') && sambaField && !sambaField.hidden && $('#user-password-samba').checked ? '1' : '0';
    closeUserModals();
    doResourceAction('user', target, 'set-password', `Set password for ${target}`, { user_password: pass, user_samba: samba });
  }
  function filterUserGroupOptions(input, boxId) {
    const q = String(input.value || '').trim().toLowerCase();
    document.querySelectorAll(`#${boxId} [data-group-label]`).forEach((el) => {
      el.hidden = !!q && !el.dataset.groupLabel.includes(q);
    });
  }
  function openUserGroupsModal(name) {
    const form = $('#user-groups-form');
    if (form) form.reset();
    const data = flattenUsers(state.users || {});
    const user = data.users.find((u) => u.name === name);
    if (!user) return;
    $('#user-groups-target').value = name;
    $('#user-groups-title').textContent = `Edit groups for ${name}`;
    $('#user-groups-sub').textContent = `@${name} · supplementary group memberships`;
    const box = $('#user-groups-list');
    if (box) {
      box.innerHTML = data.groups.length
        ? data.groups.map((g) => {
          const isPrimary = g.gid === user.primaryGid;
          const checked = isPrimary || (user.groups || []).includes(g.name);
          return `<label class="net-port-opt" data-group-label="${esc(g.name.toLowerCase())}"><input type="checkbox" value="${esc(g.name)}" ${checked ? 'checked' : ''} ${isPrimary ? 'disabled' : ''}><span>${esc(g.name)}${isPrimary ? ' (primary)' : ''}</span></label>`;
        }).join('')
        : '<span class="muted small" style="padding:4px">No Linux groups reported.</span>';
    }
    const filter = $('#user-groups-filter');
    if (filter) filter.value = '';
    setUserModalError('user-groups-error', '');
    $('#user-groups-modal').hidden = false;
  }
  function onUserGroupsSubmit(e) {
    e.preventDefault();
    const target = $('#user-groups-target').value.trim();
    const groups = Array.from(document.querySelectorAll('#user-groups-list input[type="checkbox"]:checked:not(:disabled)')).map((el) => el.value).join(',');
    closeUserModals();
    doResourceAction('user', target, 'modify', `Update groups for ${target}`, { user_groups: groups });
  }
  function openGroupCreateModal() {
    const form = $('#group-create-form');
    if (form) form.reset();
    setUserModalError('group-create-error', '');
    $('#group-create-modal').hidden = false;
    setTimeout(() => { const el = $('#group-create-name'); if (el) el.focus(); }, 0);
  }
  function onGroupCreateSubmit(e) {
    e.preventDefault();
    const name = $('#group-create-name').value.trim();
    if (!/^[a-z_][a-z0-9_-]{0,31}$/.test(name)) { setUserModalError('group-create-error', 'Group name must start with a lowercase letter or underscore and use lowercase letters, digits, underscores or dashes (max 32).'); return; }
    closeUserModals();
    doResourceAction('group', 'group', 'create', `Create group ${name}`, { group_name: name });
  }

  /* ------------------------------------------------------------------- audit */
  function auditEventTone(d) {
    const event = String(d.event || '');
    if (event === 'login_fail' || event === 'elevate_fail') return 'danger';
    if (event === 'action') {
      if (d.decision === 'auth_required') return 'warn';
      if (d.decision === 'deny' || d.ok === false) return 'danger';
      return 'ok';
    }
    if (event === 'login_ok' || event === 'elevate_ok') return 'ok';
    return '';
  }
  function formatAuditTime(ts) {
    const ms = Number(ts) * 1000;
    if (!Number.isFinite(ms)) return '—';
    return new Date(ms).toLocaleString(undefined, { hour12: false });
  }
  function auditDetail(d) {
    const parts = [];
    if (d.unit) parts.push(`<span class="mono">${esc(d.unit)}</span>`);
    if (d.action) parts.push(esc(d.action));
    if (d.decision) parts.push(`<span class="badge inline ${auditEventTone(d)}"><span class="dot"></span>${esc(d.decision)}</span>`);
    if (d.auth) parts.push(`auth: ${esc(d.auth)}`);
    if (d.actor) parts.push(`actor: <span class="mono">${esc(d.actor)}</span>`);
    if (d.elevated_by) parts.push(`elevated by <span class="mono">${esc(d.elevated_by)}</span>`);
    if (d.reason) parts.push(`reason: ${esc(d.reason)}`);
    if (d.ip) parts.push(`ip: <span class="mono">${esc(d.ip)}</span>`);
    if (d.id) parts.push(`id: <span class="mono">${esc(String(d.id).slice(0, 14))}${String(d.id).length > 14 ? '…' : ''}</span>`);
    if (d.ttl_secs !== undefined) parts.push(`ttl: ${esc(d.ttl_secs)}s`);
    if (d.admin !== undefined) parts.push(`admin: ${d.admin ? 'yes' : 'no'}`);
    if (d.ok !== undefined) parts.push(d.ok ? 'ok' : 'failed');
    if (d.message) parts.push(esc(d.message));
    return parts.join(' · ');
  }
  function renderAudit() {
    const view = $('#view');
    if (state.page !== 'audit') return;
    if (state.auditError) {
      view.innerHTML = `<div class="alert danger">${icon('alert')}<div><div class="alert-title">Audit log unavailable</div><div class="alert-desc">${esc(state.auditError)}</div></div></div>`;
      return;
    }
    if (state.auditLines === null) { view.innerHTML = loadingHtml('Reading audit trail…'); return; }
    const limit = (state.settings && Number(state.settings.audit_events)) || 100;
    view.innerHTML = `
      <div class="audit-page">
        <div class="toolbar">
          <div class="log-tools">
            <label class="follow" title="Keep refreshing while this page is open"><input type="checkbox" id="audit-follow" ${state.auditFollow ? 'checked' : ''}><span>Follow</span></label>
            <span class="muted small" id="audit-count"></span>
          </div>
          <div class="muted small">newest first · configured in Settings (last ${esc(limit)} events)</div>
        </div>
        <div class="card table-card">
          <div class="card-head table-head">
            <div class="card-title">Audit trail</div>
            <div class="card-sub">/var/log/bloodcp/audit.log · newest first</div>
          </div>
          <div class="audit-table-wrap">
            <table class="svc-table audit-table">
              <thead><tr><th style="width:185px">Time</th><th style="width:150px">Event</th><th style="width:120px">User</th><th>Details</th></tr></thead>
              <tbody id="audit-body"></tbody>
            </table>
          </div>
        </div>
      </div>`;
    const follow = $('#audit-follow');
    if (follow) follow.addEventListener('change', (e) => {
      state.auditFollow = e.target.checked;
      if (state.auditFollow) {
        loadAudit().then(() => {
          if (state.page !== 'audit') return;
          if (state.auditError) renderAudit(); else fillAudit();
        });
      }
    });
    fillAudit();
  }

  function fillAudit() {
    if (state.page !== 'audit') return;
    const body = $('#audit-body');
    if (!body) return;
    const events = [];
    for (const line of (state.auditLines || [])) {
      try {
        const d = JSON.parse(line);
        if (d && typeof d === 'object') events.push(d);
      } catch (_) { /* skip malformed line */ }
    }
    events.reverse();
    const rows = events.map((d) => {
      const event = String(d.event || 'unknown');
      return `<tr>
        <td class="mono small">${esc(formatAuditTime(d.ts))}</td>
        <td><span class="badge ${auditEventTone(d)}"><span class="dot"></span>${esc(event)}</span></td>
        <td class="mono">${esc(d.user || d.actor || '—')}</td>
        <td class="audit-detail">${auditDetail(d) || '<span class="muted">—</span>'}</td>
      </tr>`;
    }).join('');
    body.innerHTML = rows || '<tr><td colspan="4" class="svc-empty">No audit events recorded yet.</td></tr>';
    const count = $('#audit-count');
    if (count) count.textContent = `${events.length} event${events.length === 1 ? '' : 's'}`;
  }

  /* -------------------------------------------------------------------- logs */
  function mountLogs() {
    $('#view').innerHTML = `
      <div class="logs-page">
      <div class="toolbar">
        <div class="log-tools">
          <div class="seg" role="tablist" aria-label="Log source">
            <button type="button" data-log-source="system" role="tab">${icon('logs')}<span>System journal</span></button>
            <button type="button" data-log-source="kernel" role="tab">${icon('terminal')}<span>Kernel</span></button>
          </div>
          <label class="follow" title="Keep refreshing while this page is open"><input type="checkbox" id="log-follow" ${state.logsFollow ? 'checked' : ''}><span>Follow</span></label>
        </div>
        <label class="search">${icon('search')}<input id="log-filter" type="search" autocomplete="off" spellcheck="false" placeholder="Filter log lines" aria-label="Filter log lines"></label>
      </div>
      <div class="card log-card"><div class="log-lines" id="log-lines"></div></div>
      </div>`;
    const input = $('#log-filter');
    input.value = state.logFilter;
    $('#log-follow').addEventListener('change', (e) => {
      state.logsFollow = e.target.checked;
      if (state.logsFollow) { loadLogs().then(() => fillLogs()); }
    });
    input.addEventListener('input', () => {
      state.logFilter = input.value;
      fillLogs();
    });
    $('#view').querySelectorAll('[data-log-source]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const source = btn.dataset.logSource;
        if (source === state.logsSource && state.logLines.length) return;
        state.logsSource = source;
        syncLogSeg();
        await loadLogs();
        fillLogs();
      });
    });
    syncLogSeg();
    fillLogs();
  }

  function syncLogSeg() {
    const view = $('#view');
    if (!view || state.page !== 'logs') return;
    view.querySelectorAll('[data-log-source]').forEach((btn) => {
      const active = btn.dataset.logSource === state.logsSource;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
  }

  function fillLogs() {
    if (state.page !== 'logs') return;
    const box = $('#log-lines');
    if (!box) return;
    const q = state.logFilter.trim().toLowerCase();
    const lines = q ? state.logLines.filter((l) => l.toLowerCase().includes(q)) : state.logLines;
    if (!lines.length) {
      box.innerHTML = `<div class="log-empty">${state.logLines.length ? 'No log lines match the filter.' : 'No log lines were returned.'}</div>`;
      return;
    }
    box.innerHTML = lines.map((l) => `<div class="log-line">${esc(l)}</div>`).join('');
    if (state.logsFollow) box.scrollTop = box.scrollHeight;
  }

  /* ---------------------------------------------------------------- terminal */
  const DESKTOP_TERM_COLS = 110;
  const DESKTOP_TERM_ROWS = 27;
  const DESKTOP_TERM_FONT = 14;
  const CLASSIC_TERM_FONT = 13;
  const termFontKey = EMBED ? 'bloodcp-term-font-desktop' : 'bloodcp-term-font';
  const initialTermFont = Number(localStorage.getItem(termFontKey));
  const termSession = {
    id: '', term: null, fit: null, pollTimer: 0, polling: false, queue: Promise.resolve(),
    host: null, resizeObs: null, disposed: false,
    fontSize: (Number.isFinite(initialTermFont) && initialTermFont >= 8 && initialTermFont <= 28) ? initialTermFont : (EMBED ? DESKTOP_TERM_FONT : CLASSIC_TERM_FONT),
  };
  function updateTermFontControls() {
    const label = $('#term-font-size');
    if (label) label.textContent = `${termSession.fontSize}px`;
    const dec = $('#term-font-dec');
    const inc = $('#term-font-inc');
    if (dec) dec.disabled = termSession.fontSize <= 8;
    if (inc) inc.disabled = termSession.fontSize >= 28;
  }
  function setTermFontSize(size) {
    const fallback = EMBED ? DESKTOP_TERM_FONT : CLASSIC_TERM_FONT;
    const next = Math.max(8, Math.min(28, Math.round(Number(size) || fallback)));
    termSession.fontSize = next;
    try { localStorage.setItem(termFontKey, String(next)); } catch (_) {}
    if (termSession.term) {
      termSession.term.options.fontSize = next;
      try { if (termSession.fit) termSession.fit.fit(); } catch (_) {}
      setTermDims();
      try { termSession.term.focus(); } catch (_) {}
    }
    updateTermFontControls();
  }

  function encodeHex(bytes) {
    let out = '';
    for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, '0');
    return out;
  }
  function decodeHex(hex) {
    const out = new Uint8Array(hex.length >> 1);
    for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
    return out;
  }
  function xtermTheme() {
    if (state.theme === 'light') {
      return {
        background: '#ffffff', foreground: '#17171f', cursor: '#dc3a42', cursorAccent: '#ffffff',
        selectionBackground: 'rgba(220, 58, 66, 0.22)',
        black: '#17171f', red: '#c9303a', green: '#12855c', yellow: '#9a620c', blue: '#2b5fbf',
        magenta: '#7c3aad', cyan: '#0e7c88', white: '#d5d6dd',
        brightBlack: '#6d7080', brightRed: '#d6454e', brightGreen: '#1a9a6c', brightYellow: '#b07210',
        brightBlue: '#3d72d6', brightMagenta: '#9149c4', brightCyan: '#13919e', brightWhite: '#8d8f9c',
      };
    }
    return {
      background: '#0b0c10', foreground: '#d9dae3', cursor: '#ef4b52', cursorAccent: '#0b0c10',
      selectionBackground: 'rgba(239, 75, 82, 0.28)',
      black: '#1a1b22', red: '#f2626a', green: '#39c98b', yellow: '#f0a43a', blue: '#7aa7ff',
      magenta: '#c792ea', cyan: '#4dd0e1', white: '#d9dae3',
      brightBlack: '#6d7080', brightRed: '#ff8a8f', brightGreen: '#6fe3b0', brightYellow: '#ffc56e',
      brightBlue: '#a3c1ff', brightMagenta: '#dcb4f5', brightCyan: '#7fe3ef', brightWhite: '#ffffff',
    };
  }
  function loadScriptOnce(src) {
    return new Promise((resolve, reject) => {
      const el = document.createElement('script');
      el.src = src;
      el.onload = () => resolve();
      el.onerror = () => reject(new Error(`Failed to load ${src}`));
      document.head.appendChild(el);
    });
  }
  async function ensureXterm() {
    if (window.Terminal && window.FitAddon) return;
    if (!document.querySelector('link[data-xterm-css]')) {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = '/vendor/xterm.css';
      link.dataset.xtermCss = '1';
      document.head.appendChild(link);
    }
    if (!window.Terminal) await loadScriptOnce('/vendor/xterm.js');
    if (!window.FitAddon) await loadScriptOnce('/vendor/addon-fit.js');
    if (!window.Terminal || !window.FitAddon) throw new Error('Terminal assets did not load');
  }
  function setTermState(text) {
    const el = $('#term-state');
    if (el) el.textContent = text;
  }
  function setTermDims() {
    const el = $('#term-dims');
    if (el && termSession.term) el.textContent = `${termSession.term.cols} × ${termSession.term.rows}`;
  }
  function sendTerminalClose(id) {
    if (!id || !state.authenticated || !state.csrf) return;
    try {
      fetch('/api/terminal/close', {
        method: 'POST', credentials: 'same-origin', keepalive: true,
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': state.csrf },
        body: JSON.stringify({ id }),
      }).catch(() => {});
    } catch (_) { /* unload path */ }
  }
  function teardownTerminal(sendClose) {
    const id = termSession.id;
    if (termSession.pollTimer) { clearInterval(termSession.pollTimer); termSession.pollTimer = 0; }
    if (termSession.resizeObs) { try { termSession.resizeObs.disconnect(); } catch (_) {} termSession.resizeObs = null; }
    if (termSession.term) { try { termSession.term.dispose(); } catch (_) {} termSession.term = null; }
    termSession.fit = null;
    termSession.host = null;
    termSession.id = '';
    termSession.polling = false;
    termSession.queue = Promise.resolve();
    if (id && sendClose && state.authenticated) sendTerminalClose(id);
  }
  window.addEventListener('pagehide', () => {
    if (state.page === 'terminal' && termSession.id) teardownTerminal(true);
  });
  function handleTermEnded(message) {
    if (termSession.pollTimer) { clearInterval(termSession.pollTimer); termSession.pollTimer = 0; }
    termSession.id = '';
    setTermState(message || 'Session ended');
  }
  async function pollTerminal() {
    const id = termSession.id;
    if (!id || termSession.polling || document.hidden || state.page !== 'terminal') return;
    termSession.polling = true;
    try {
      const r = await requestJson('/api/terminal/read', { method: 'POST', body: JSON.stringify({ id }) });
      if (termSession.id !== id) return;
      if (r.data && termSession.term) termSession.term.write(decodeHex(r.data));
      if (r.flags & 1) handleTermEnded('Session ended');
    } catch (err) {
      if (err.status === 401) return;
      if (err.status === 404 || err.status === 410) handleTermEnded('Session ended');
    } finally {
      termSession.polling = false;
    }
  }
  async function openTerminal() {
    const host = $('#term-host');
    if (!host) return;
    setTermState('Loading terminal…');
    try {
      await ensureXterm();
    } catch (err) {
      host.innerHTML = `<div class="term-placeholder"><div>${esc(err.message)}</div></div>`;
      setTermState('Terminal unavailable');
      return;
    }
    if (state.page !== 'terminal' || !$('#term-host')) return;
    termSession.disposed = false;
    const termOptions = {
      cursorBlink: true,
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, "DejaVu Sans Mono", monospace',
      fontSize: termSession.fontSize,
      lineHeight: 1.25,
      scrollback: 3000,
      theme: xtermTheme(),
    };
    if (EMBED) {
      termOptions.cols = DESKTOP_TERM_COLS;
      termOptions.rows = DESKTOP_TERM_ROWS;
    }
    const term = new window.Terminal(termOptions);
    const fit = new window.FitAddon.FitAddon();
    term.loadAddon(fit);
    term.open(host);
    if (!EMBED) { try { fit.fit(); } catch (_) {} }
    termSession.term = term;
    termSession.fit = fit;
    termSession.host = host;
    setTermDims();
    updateTermFontControls();
    host.addEventListener('mousedown', () => { if (termSession.term) termSession.term.focus(); });
    setTermState('Opening shell…');
    let reply;
    try {
      reply = await requestJson('/api/terminal/open', { method: 'POST', body: JSON.stringify({ cols: term.cols, rows: term.rows }) });
    } catch (err) {
      if (err.status === 401) return;
      if (termSession.term === term) { try { term.dispose(); } catch (_) {} termSession.term = null; }
      if (host.isConnected) {
        host.innerHTML = `<div class="term-placeholder"><div>Could not open a terminal: ${esc(err.message)}</div><button class="btn" type="button" id="term-retry">${icon('refresh')}<span>Try again</span></button></div>`;
        const retry = $('#term-retry');
        if (retry) retry.addEventListener('click', () => { host.innerHTML = ''; openTerminal(); });
      }
      setTermState('Terminal failed');
      return;
    }
    if (state.page !== 'terminal' || termSession.term !== term) {
      requestJson('/api/terminal/close', { method: 'POST', body: JSON.stringify({ id: reply.id }) }).catch(() => {});
      return;
    }
    termSession.id = reply.id;
    term.onData((data) => {
      const id = termSession.id;
      if (!id) return;
      const hex = encodeHex(new TextEncoder().encode(data));
      termSession.queue = termSession.queue
        .then(() => requestJson('/api/terminal/input', { method: 'POST', body: JSON.stringify({ id, data: hex }) }))
        .catch((err) => { if (err && (err.status === 410 || err.status === 404)) handleTermEnded('Session ended'); });
    });
    term.onResize(({ cols, rows }) => {
      setTermDims();
      const id = termSession.id;
      if (!id) return;
      requestJson('/api/terminal/resize', { method: 'POST', body: JSON.stringify({ id, cols, rows }) }).catch(() => {});
    });
    let skipFirstResize = EMBED;
    termSession.resizeObs = new ResizeObserver(() => {
      if (skipFirstResize) { skipFirstResize = false; return; }
      if (termSession.fit && termSession.term) { try { termSession.fit.fit(); } catch (_) {} setTermDims(); }
    });
    termSession.resizeObs.observe(host);
    setTermState('Connected');
    term.focus();
    if (termSession.pollTimer) clearInterval(termSession.pollTimer);
    termSession.pollTimer = setInterval(pollTerminal, 110);
    pollTerminal();
  }
  function resetTerminal() {
    teardownTerminal(true);
    const host = $('#term-host');
    if (host) host.innerHTML = '';
    openTerminal();
  }
  function closeTerminal() {
    teardownTerminal(true);
    const host = $('#term-host');
    if (host) {
      host.innerHTML = `<div class="term-placeholder"><div class="muted">Terminal closed.</div><button class="btn" type="button" id="term-open">${icon('terminal')}<span>Open terminal</span></button></div>`;
      const open = $('#term-open');
      if (open) open.addEventListener('click', () => { host.innerHTML = ''; openTerminal(); });
    }
    setTermState('Closed');
  }
  function mountTerminal() {
    $('#view').innerHTML = `
      <div class="term-page">
        <div class="term-toolbar">
          <div class="term-title">
            <span class="badge ok"><span class="dot"></span>${esc(state.user || 'shell')}@${esc(state.overview ? state.overview.hostname : 'localhost')}</span>
            <span class="muted small">Login shell as ${esc(state.user || 'the signed-in user')}</span>
          </div>
          <div class="btn-row term-actions">
            <div class="term-zoom" role="group" aria-label="Terminal font size">
              <button class="btn outline compact" type="button" id="term-font-dec" aria-label="Decrease terminal font size" data-tooltip="Decrease font size">−</button>
              <span id="term-font-size" class="term-font-size" aria-live="polite">${esc(termSession.fontSize)}px</span>
              <button class="btn outline compact" type="button" id="term-font-inc" aria-label="Increase terminal font size" data-tooltip="Increase font size">+</button>
              <button class="btn outline compact" type="button" id="term-font-reset" aria-label="Reset terminal font size" data-tooltip="Reset font size">Reset</button>
            </div>
            <button class="btn outline" type="button" id="term-reset">${icon('restart')}<span>Reset shell</span></button>
            <button class="btn outline" type="button" id="term-close">${icon('x')}<span>Close</span></button>
          </div>
        </div>
        <div class="card term-card">
          <div id="term-host" class="term-host"></div>
          <div class="term-status"><span id="term-state">Starting terminal…</span><span id="term-dims"></span></div>
        </div>
      </div>`;
    $('#term-font-dec').addEventListener('click', () => setTermFontSize(termSession.fontSize - 1));
    $('#term-font-inc').addEventListener('click', () => setTermFontSize(termSession.fontSize + 1));
    $('#term-font-reset').addEventListener('click', () => setTermFontSize(EMBED ? DESKTOP_TERM_FONT : CLASSIC_TERM_FONT));
    $('#term-reset').addEventListener('click', resetTerminal);
    $('#term-close').addEventListener('click', closeTerminal);
    updateTermFontControls();
    openTerminal();
  }

  /* --------------------------------------------- sandbox / microvm page */
  const sandboxDetails = {
    open: false,
    name: '',
    tab: 'details',
    data: null,
    error: '',
    loading: false,
    timer: 0,
    seq: 0,
  };
  const sandboxConsole = {
    open: false, name: '', term: null, fit: null, host: null,
    pollTimer: 0, polling: false, ended: false, resizeObs: null,
    inputChunks: [], inputTimer: 0, sendingInput: false, sessionId: 0,
  };
  function sandboxVmActive(st) { return st === 'running' || st === 'paused'; }
  function sandboxSetConsoleStatus(text, kind) {
    const status = $('#sandbox-console-status');
    if (status) status.textContent = text;
    const live = $('#sandbox-console-live');
    if (live) live.className = `vm-console-live ${kind || ''}`;
  }
  function sandboxUpdateConsoleFontUi() {
    const label = $('#sandbox-console-font-size');
    if (label) label.textContent = `${state.sandboxFontSize}px`;
    const dec = $('#sandbox-console-font-dec');
    const inc = $('#sandbox-console-font-inc');
    if (dec) dec.disabled = state.sandboxFontSize <= 8;
    if (inc) inc.disabled = state.sandboxFontSize >= 28;
  }
  function setSandboxConsoleFontSize(size) {
    const next = Math.max(8, Math.min(28, Math.round(Number(size) || 13)));
    state.sandboxFontSize = next;
    try { localStorage.setItem('bloodcp-term-font', String(next)); } catch (_) {}
    if (sandboxConsole.term) {
      sandboxConsole.term.options.fontSize = next;
      try { if (sandboxConsole.fit) sandboxConsole.fit.fit(); } catch (_) {}
      try { sandboxConsole.term.focus(); } catch (_) {}
    }
    sandboxUpdateConsoleFontUi();
  }
  function closeSandboxConsole() {
    sandboxConsole.sessionId += 1;
    if (sandboxConsole.inputTimer) { clearTimeout(sandboxConsole.inputTimer); sandboxConsole.inputTimer = 0; }
    sandboxConsole.inputChunks = [];
    sandboxConsole.sendingInput = false;
    if (sandboxConsole.pollTimer) { clearInterval(sandboxConsole.pollTimer); sandboxConsole.pollTimer = 0; }
    if (sandboxConsole.resizeObs) { try { sandboxConsole.resizeObs.disconnect(); } catch (_) {} sandboxConsole.resizeObs = null; }
    if (sandboxConsole.term) { try { sandboxConsole.term.dispose(); } catch (_) {} sandboxConsole.term = null; }
    sandboxConsole.fit = null;
    sandboxConsole.host = null;
    sandboxConsole.name = '';
    sandboxConsole.open = false;
    sandboxConsole.ended = false;
    sandboxConsole.polling = false;
    const host = $('#sandbox-console-host');
    if (host) host.innerHTML = '';
    const modal = $('#sandbox-console-modal');
    if (modal) modal.hidden = true;
  }
  function handleSandboxConsoleEnded(text, kind) {
    if (sandboxConsole.pollTimer) { clearInterval(sandboxConsole.pollTimer); sandboxConsole.pollTimer = 0; }
    if (sandboxConsole.inputTimer) { clearTimeout(sandboxConsole.inputTimer); sandboxConsole.inputTimer = 0; }
    sandboxConsole.inputChunks = [];
    sandboxConsole.ended = true;
    sandboxSetConsoleStatus(text || 'Console closed', kind || '');
    if (state.authenticated && state.page === 'sandbox') {
      loadSandbox().then(() => { if (state.page === 'sandbox') renderSandbox(); }).catch(() => {});
    }
  }
  function sandboxFlushInput() {
    if (sandboxConsole.inputTimer) { clearTimeout(sandboxConsole.inputTimer); sandboxConsole.inputTimer = 0; }
    if (!sandboxConsole.open || !sandboxConsole.name || sandboxConsole.ended) {
      sandboxConsole.inputChunks = [];
      return;
    }
    if (sandboxConsole.sendingInput || !sandboxConsole.inputChunks.length) return;
    const chunks = sandboxConsole.inputChunks;
    sandboxConsole.inputChunks = [];
    const bytes = [];
    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i];
      for (let j = 0; j < chunk.length; j++) bytes.push(chunk[j]);
    }
    if (!bytes.length) return;
    const first = bytes.slice(0, 3072);
    if (bytes.length > 3072) sandboxConsole.inputChunks.unshift(new Uint8Array(bytes.slice(3072)));
    const sid = sandboxConsole.sessionId;
    const name = sandboxConsole.name;
    sandboxConsole.sendingInput = true;
    requestJson('/api/sandbox/console/input', {
      method: 'POST', body: JSON.stringify({ name, data: encodeHex(new Uint8Array(first)) }),
    }).then(() => {
      if (sid === sandboxConsole.sessionId && sandboxConsole.open) pollSandboxConsole();
    }).catch((err) => {
      if (sid !== sandboxConsole.sessionId || !sandboxConsole.open) return;
      if (err && (err.status === 404 || err.status === 410)) handleSandboxConsoleEnded('MicroVM is not running', '');
      else if (err && err.status === 403) handleSandboxConsoleEnded('Administrator access required', 'error');
    }).finally(() => {
      if (sid !== sandboxConsole.sessionId) return;
      sandboxConsole.sendingInput = false;
      if (sandboxConsole.inputChunks.length) sandboxFlushInput();
    });
  }
  function sandboxQueueInput(text) {
    if (!sandboxConsole.open || !sandboxConsole.name || sandboxConsole.ended || !text) return;
    const bytes = new TextEncoder().encode(text);
    if (bytes.length) sandboxConsole.inputChunks.push(bytes);
    if (/[\r\n\x03\x04\x1a]/.test(text)) { sandboxFlushInput(); return; }
    if (!sandboxConsole.inputTimer) {
      sandboxConsole.inputTimer = setTimeout(() => {
        sandboxConsole.inputTimer = 0;
        sandboxFlushInput();
      }, 8);
    }
  }
  async function pasteSandboxConsole() {
    if (!sandboxConsole.open || !sandboxConsole.term) return;
    let text = '';
    try {
      if (navigator.clipboard && navigator.clipboard.readText) text = await navigator.clipboard.readText();
    } catch (_) { text = ''; }
    if (!text) {
      try { text = window.prompt('Text to paste into the microVM console:') || ''; } catch (_) { text = ''; }
    }
    if (!text) return;
    sandboxQueueInput(text.replace(/\r?\n/g, '\r'));
    sandboxFlushInput();
    try { sandboxConsole.term.focus(); } catch (_) {}
  }
  async function pollSandboxConsole() {
    const name = sandboxConsole.name;
    if (!sandboxConsole.open || !name || sandboxConsole.polling || sandboxConsole.ended || document.hidden) return;
    const sid = sandboxConsole.sessionId;
    sandboxConsole.polling = true;
    try {
      const r = await requestJson('/api/sandbox/console/read', {
        method: 'POST', body: JSON.stringify({ name }),
      });
      if (sid !== sandboxConsole.sessionId || !sandboxConsole.open || sandboxConsole.name !== name) return;
      if (r.data && sandboxConsole.term) sandboxConsole.term.write(decodeHex(r.data));
      if ((Number(r.flags) & 3) !== 0) handleSandboxConsoleEnded('Console closed — microVM stopped', '');
    } catch (err) {
      if (sid !== sandboxConsole.sessionId || !sandboxConsole.open || sandboxConsole.name !== name) return;
      if (err.status === 401) return;
      if (err.status === 403) { handleSandboxConsoleEnded('Administrator access required', 'error'); return; }
      if (err.status === 404 || err.status === 410) { handleSandboxConsoleEnded('MicroVM is not running', ''); return; }
      sandboxSetConsoleStatus('Connection lost — retrying…', 'connecting');
    } finally {
      if (sid === sandboxConsole.sessionId) sandboxConsole.polling = false;
    }
  }
  async function openSandboxConsole(name) {
    if (!state.admin) { toast('error', 'Administrator access required', 'MicroVM consoles are restricted to administrator accounts.'); return; }
    const vm = state.sandboxes && !state.sandboxes.error ? (state.sandboxes.vms || []).find((v) => v.name === name) : null;
    if (!vm || !sandboxVmActive(vm.state)) { toast('error', 'MicroVM is not running', 'Start the microVM before opening its serial console.'); return; }
    closeSandboxConsole();
    const sid = sandboxConsole.sessionId;
    sandboxConsole.open = true;
    sandboxConsole.name = name;
    sandboxConsole.ended = false;
    const modal = $('#sandbox-console-modal');
    if (!modal) return;
    modal.hidden = false;
    $('#sandbox-console-name').textContent = name;
    sandboxSetConsoleStatus('Connecting…', 'connecting');
    sandboxUpdateConsoleFontUi();
    try {
      await ensureXterm();
    } catch (err) {
      sandboxSetConsoleStatus(err.message || 'Terminal unavailable', 'error');
      return;
    }
    if (sid !== sandboxConsole.sessionId || !sandboxConsole.open || sandboxConsole.name !== name) return;
    const host = $('#sandbox-console-host');
    if (!host) return;
    host.innerHTML = '';
    const term = new window.Terminal({
      cursorBlink: true,
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, "DejaVu Sans Mono", monospace',
      fontSize: state.sandboxFontSize,
      lineHeight: 1.25,
      scrollback: 5000,
      theme: xtermTheme(),
    });
    const fit = new window.FitAddon.FitAddon();
    term.loadAddon(fit);
    term.open(host);
    try { fit.fit(); } catch (_) {}
    sandboxConsole.term = term;
    sandboxConsole.fit = fit;
    sandboxConsole.host = host;
    host.onmousedown = () => { if (sandboxConsole.term) sandboxConsole.term.focus(); };
    sandboxConsole.resizeObs = new ResizeObserver(() => {
      if (sandboxConsole.fit && sandboxConsole.term && sandboxConsole.open) { try { sandboxConsole.fit.fit(); } catch (_) {} }
    });
    sandboxConsole.resizeObs.observe(host);
    term.onData((data) => {
      if (sid !== sandboxConsole.sessionId || !sandboxConsole.open || sandboxConsole.name !== name || sandboxConsole.ended) return;
      sandboxQueueInput(data);
    });
    sandboxSetConsoleStatus('Connected', 'connected');
    term.focus();
    sandboxConsole.pollTimer = setInterval(pollSandboxConsole, 50);
    pollSandboxConsole();
  }
  function openSandboxResizeModal(name) {
    const vm = state.sandboxes && !state.sandboxes.error ? (state.sandboxes.vms || []).find((v) => v.name === name) : null;
    if (!vm) return;
    $('#sandbox-resize-name').value = name;
    $('#sandbox-resize-title').textContent = `Resize ${name}`;
    $('#sandbox-resize-sub').textContent = `${vm.state || 'unknown'} · currently ${vm.vcpus} vCPU · ${vm.memory_mib} MiB`;
    $('#sandbox-resize-vcpus').value = String(vm.vcpus || 1);
    const err = $('#sandbox-resize-error');
    if (err) err.textContent = '';
    const derr = $('#sandbox-resize-disk-error');
    if (derr) derr.textContent = '';
    const diskSection = $('#sandbox-resize-disk-section');
    const diskCurrent = $('#sandbox-resize-disk-current');
    const diskInput = $('#sandbox-resize-disk-mib');
    const diskSave = $('#sandbox-resize-disk-save');
    const diskBytes = Number(vm.disk_size_bytes) || 0;
    if (diskSection && diskInput && diskCurrent && diskSave) {
      if (vm.disk && diskBytes > 0) {
        const minMiB = Math.floor(diskBytes / 1048576) + 1;
        diskSection.hidden = false;
        diskInput.disabled = false;
        diskSave.disabled = false;
        diskInput.min = String(minMiB);
        diskInput.max = '16777216';
        diskInput.value = String(Math.min(16777216, minMiB + 255));
        diskCurrent.textContent = `Current: ${formatBytes(diskBytes)} (${diskBytes.toLocaleString()} bytes) · ${vm.disk_type || 'disk'}`;
      } else {
        diskSection.hidden = true;
        diskInput.disabled = true;
        diskSave.disabled = true;
        diskInput.value = '';
        diskCurrent.textContent = '';
      }
    }
    $('#sandbox-resize-modal').hidden = false;
    setTimeout(() => { const el = $('#sandbox-resize-vcpus'); if (el) { el.focus(); el.select(); } }, 0);
  }
  function closeSandboxResizeModal() {
    const modal = $('#sandbox-resize-modal');
    if (modal) modal.hidden = true;
    const err = $('#sandbox-resize-error');
    if (err) err.textContent = '';
    const derr = $('#sandbox-resize-disk-error');
    if (derr) derr.textContent = '';
  }
  function onSandboxResizeSubmit(e) {
    e.preventDefault();
    const err = $('#sandbox-resize-error');
    if (err) err.textContent = '';
    const name = $('#sandbox-resize-name').value.trim();
    const vcpus = Number($('#sandbox-resize-vcpus').value);
    if (!name) return;
    if (!Number.isInteger(vcpus) || vcpus < 1 || vcpus > 16) {
      if (err) err.textContent = 'vCPUs must be a whole number between 1 and 16.';
      return;
    }
    closeSandboxResizeModal();
    doResourceAction('sandbox', `sandbox:${name}`, 'resize', `Resize ${name} to ${vcpus} vCPU${vcpus === 1 ? '' : 's'}`, { sandbox_vcpus: String(vcpus) });
  }
  async function onSandboxDiskResizeClick() {
    const err = $('#sandbox-resize-disk-error');
    if (err) err.textContent = '';
    const name = $('#sandbox-resize-name').value.trim();
    const vm = state.sandboxes && !state.sandboxes.error ? (state.sandboxes.vms || []).find((v) => v.name === name) : null;
    if (!name || !vm) return;
    const mib = Number($('#sandbox-resize-disk-mib').value);
    if (!Number.isInteger(mib) || mib < 1 || mib > 16777216) {
      if (err) err.textContent = 'New disk size must be a whole number between 1 and 16777216 MiB.';
      return;
    }
    const current = Number(vm.disk_size_bytes) || 0;
    const desired = mib * 1048576;
    if (current > 0 && desired <= current) {
      if (err) err.textContent = `New size must be larger than the current ${formatBytes(current)}.`;
      return;
    }
    const ok = await confirmAction(
      `Resize root disk of ${name}`,
      `Grow the root disk${current > 0 ? ` from ${formatBytes(current)}` : ''} to ${formatBytes(desired)} (${mib.toLocaleString()} MiB)? Disk shrink is not supported. Running microVMs use live Cloud Hypervisor resize; stopped microVMs modify the image file with qemu-img${vm.managed ? '' : ' (this external disk file is modified in place)'}. Afterward, grow the guest partition and filesystem inside the VM. The cloud-init seed disk is never resized.`,
      'Resize disk',
    );
    if (!ok) return;
    closeSandboxResizeModal();
    doResourceAction('sandbox', `sandbox:${name}`, 'resize-disk', `Resize disk of ${name} to ${formatBytes(desired)}`, { sandbox_disk_mib: String(mib) });
  }

  function sandboxDetailsVm() {
    return state.sandboxes && !state.sandboxes.error ? (state.sandboxes.vms || []).find((v) => v.name === sandboxDetails.name) : null;
  }
  function sandboxDetailProp(label, valueHtml, wide) {
    return `<div class="esx-prop${wide ? ' wide' : ''}"><div class="k">${esc(label)}</div><div class="v">${valueHtml}</div></div>`;
  }
  function sandboxDetailCode(value) {
    return value ? `<code class="esx-mono">${esc(value)}</code>` : '<span class="muted">—</span>';
  }
  function sandboxDetailsBodyHtml() {
    const d = sandboxDetails.data;
    if (!d) {
      if (sandboxDetails.error) return `<div class="alert danger">${icon('alert')}<div><div class="alert-title">MicroVM details unavailable</div><div class="alert-desc">${esc(sandboxDetails.error)}</div></div></div>`;
      return loadingHtml('Reading microVM details…');
    }
    const tab = sandboxDetails.tab || 'details';
    let html = '';
    if (sandboxDetails.error) html += `<div class="alert danger">${icon('alert')}<div><div class="alert-title">Refresh failed</div><div class="alert-desc">${esc(sandboxDetails.error)}</div></div></div>`;
    if (tab === 'counters') html += sandboxDetailsCountersHtml(d);
    else if (tab === 'logs') html += sandboxDetailsLogsHtml(d);
    else html += sandboxDetailsSummaryHtml(d);
    return html;
  }
  function sandboxDetailsSummaryHtml(d) {
    const c = d.config || {};
    const rt = d.runtime || null;
    const disk = d.disk || {};
    const state = c.state || 'unknown';
    const tone = state === 'running' ? 'ok' : ((state === 'paused' || state === 'unknown') ? 'warn' : '');
    const parts = [];
    parts.push(sandboxDetailProp('Name', `<span class="mono">${esc(c.name || sandboxDetails.name || '—')}</span>`));
    parts.push(sandboxDetailProp('State', `<span class="badge ${tone}"><span class="dot"></span>${esc(state)}</span>`));
    parts.push(sandboxDetailProp('UUID', `<span class="mono">${esc(c.uuid || '—')}</span>`));
    parts.push(sandboxDetailProp('Created', esc(c.created_at || '—')));
    parts.push(sandboxDetailProp('Source', c.template ? `template <code>${esc(c.template)}</code>` : 'Manual kernel/disk paths'));
    parts.push(sandboxDetailProp('Managed', c.managed ? 'Private managed disk copy' : 'External files referenced in place'));
    parts.push(sandboxDetailProp('Configured vCPUs', esc(String(c.vcpus ?? '—'))));
    parts.push(sandboxDetailProp('Configured memory', `${esc(String(c.memory_mib ?? '—'))} MiB`));
    if (rt) {
      const cpus = rt.cpus || {};
      parts.push(sandboxDetailProp('Runtime CPUs', `boot ${esc(String(cpus.boot_vcpus ?? '—'))} · max ${esc(String(cpus.max_vcpus ?? '—'))}`));
      const actual = Number(rt.memory_actual_size) || 0;
      parts.push(sandboxDetailProp('Memory actual', actual ? `${formatBytes(actual)} (${Math.round(actual / 1048576)} MiB)` : '—'));
    }
    const cap = Number(disk.capacity_bytes || c.disk_size_bytes || 0);
    parts.push(sandboxDetailProp('Root disk size', cap ? `${formatBytes(cap)} <span class="muted">(${cap.toLocaleString()} bytes)</span>` : '<span class="muted">None</span>'));
    parts.push(sandboxDetailProp('Root disk file', c.disk
      ? `<code class="esx-mono">${esc(c.disk)}</code><div class="muted small">${esc(c.disk_type || 'raw')} · ${disk.exists === false ? 'missing on host' : `${formatBytes(disk.file_bytes || 0)} file`}${c.disk_resized_at ? ` · resized ${esc(c.disk_resized_at)}` : ''}</div>`
      : '<span class="muted">None</span>', true));
    parts.push(sandboxDetailProp('Network', c.tap_bridge
      ? `Linux bridge <code>${esc(c.tap_bridge)}</code> with managed TAP per start`
      : (c.tap ? `TAP <code>${esc(c.tap)}</code>` : '<span class="muted">None</span>')));
    const rnets = (rt && Array.isArray(rt.net)) ? rt.net : [];
    if (rnets.length) {
      parts.push(sandboxDetailProp('Runtime NICs', rnets.map((n) => `<code>${esc(n.id || 'net')}</code> · ${esc(n.tap || 'no tap')}${n.mac ? ` · ${esc(n.mac)}` : ''}`).join('<br>'), true));
    }
    parts.push(sandboxDetailProp('Kernel image', sandboxDetailCode(c.kernel), true));
    parts.push(sandboxDetailProp('Initrd image', c.initrd ? sandboxDetailCode(c.initrd) : '<span class="muted">None</span>', true));
    if (c.seed) parts.push(sandboxDetailProp('Cloud-init seed', sandboxDetailCode(c.seed), true));
    parts.push(sandboxDetailProp('Kernel cmdline', sandboxDetailCode(c.cmdline), true));
    const rdisks = (rt && Array.isArray(rt.disks)) ? rt.disks : [];
    if (rdisks.length) {
      parts.push(sandboxDetailProp('Cloud Hypervisor disks', rdisks.map((rd) => `<code>${esc(rd.id || 'disk')}</code> · ${esc(rd.path || '')}${rd.readonly ? ' (read-only)' : ''}`).join('<br>'), true));
    }
    return `<div class="esx-props sandbox-details-props">${parts.join('')}</div>`;
  }
  function sandboxDetailsCountersHtml(d) {
    const devices = (d.counters && typeof d.counters === 'object') ? d.counters : {};
    const ids = Object.keys(devices).sort();
    if (!ids.length) {
      if ((d.config || {}).state === 'stopped') {
        return `<div class="esx-note">${icon('info')}<div>This microVM is stopped. Start it to collect live Cloud Hypervisor counters.</div></div>`;
      }
      const extra = d.counters_error ? `: ${esc(d.counters_error)}` : '.';
      return `<div class="esx-note">${icon('info')}<div>No live counters reported yet${extra}</div></div>`;
    }
    const cards = ids.map((id) => {
      const metrics = (devices[id] && typeof devices[id] === 'object') ? devices[id] : {};
      const type = metrics.device_type || 'device';
      const rows = Object.keys(metrics).filter((key) => key !== 'device_type').sort().map((key) => {
        const value = metrics[key];
        let shown;
        if (typeof value === 'number') {
          if (key.endsWith('_bytes')) shown = `${formatBytes(value)} <span class="muted">(${value.toLocaleString()} B)</span>`;
          else if (key.includes('latency')) shown = `${value.toLocaleString()} µs`;
          else shown = value.toLocaleString();
        } else {
          shown = esc(String(value));
        }
        return `<div class="sandbox-counter-row"><span class="k">${esc(key)}</span><span class="v">${shown}</span></div>`;
      }).join('');
      return `<div class="sandbox-counter-card"><div class="sandbox-counter-head"><span class="mono">${esc(id)}</span><span class="badge">${esc(type)}</span></div><div class="sandbox-counter-rows">${rows || '<div class="muted small">No metrics</div>'}</div></div>`;
    }).join('');
    return `<div class="sandbox-details-section-note">Live Cloud Hypervisor counters since each device started; cumulative values refresh while this dialog stays open (2.5 s).</div><div class="sandbox-counters-grid">${cards}</div>`;
  }
  function sandboxDetailsLogBlock(title, info, id) {
    const i = info || {};
    const meta = i.path ? `<code class="esx-mono">${esc(i.path)}</code> · ${i.exists ? formatBytes(i.size_bytes) : 'not created yet'}${i.truncated ? ' · showing last 64 KiB' : ''}${i.error ? ` · ${esc(i.error)}` : ''}` : '';
    return `<div class="sandbox-log-block"><div class="sandbox-log-head"><div class="card-title">${esc(title)}</div><div class="card-sub">${meta}</div></div><pre class="sandbox-log-pre"${id ? ` id="${id}"` : ''}>${esc(i.tail || (i.exists ? '(empty)' : 'No log output yet.'))}</pre></div>`;
  }
  function sandboxDetailsLogsHtml(d) {
    const logs = d.logs || {};
    return `<div class="sandbox-log-list">${sandboxDetailsLogBlock('Cloud Hypervisor log', logs.hypervisor, 'sandbox-details-log')}${sandboxDetailsLogBlock('Serial console relay log', logs.console_relay)}</div>`;
  }
  function renderSandboxDetails() {
    if (!sandboxDetails.open) return;
    const modal = $('#sandbox-details-modal');
    if (!modal) return;
    const vm = sandboxDetailsVm();
    const d = sandboxDetails.data;
    const c = (d && d.config) || {};
    const stateLabel = c.state || (vm && vm.state) || 'unknown';
    const vcpus = c.vcpus ?? (vm && vm.vcpus) ?? '—';
    const memory = c.memory_mib ?? (vm && vm.memory_mib) ?? '—';
    const title = $('#sandbox-details-title');
    if (title) title.textContent = `${sandboxDetails.name} details`;
    const sub = $('#sandbox-details-sub');
    if (sub) sub.textContent = `${stateLabel} · ${vcpus} vCPU · ${memory} MiB`;
    const tab = sandboxDetails.tab || 'details';
    modal.querySelectorAll('[data-sandbox-detail-tab]').forEach((btn) => {
      const active = btn.dataset.sandboxDetailTab === tab;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    const body = $('#sandbox-details-body');
    if (!body) return;
    const prevLog = $('#sandbox-details-log');
    const prevScroll = prevLog ? prevLog.scrollTop : 0;
    const atBottom = !prevLog || (prevLog.scrollHeight - prevLog.scrollTop - prevLog.clientHeight < 8);
    body.innerHTML = sandboxDetailsBodyHtml();
    const newLog = $('#sandbox-details-log');
    if (newLog) newLog.scrollTop = atBottom ? newLog.scrollHeight : prevScroll;
    const updated = $('#sandbox-details-updated');
    if (updated) {
      updated.textContent = d && d.generated_at
        ? `Updated ${new Date(d.generated_at).toLocaleTimeString()}`
        : (sandboxDetails.loading ? 'Loading…' : '');
    }
  }
  async function loadSandboxDetails(force) {
    if (!sandboxDetails.open || !sandboxDetails.name) return;
    if (sandboxDetails.loading && !force) return;
    const seq = sandboxDetails.seq;
    const name = sandboxDetails.name;
    sandboxDetails.loading = true;
    try {
      const data = await requestJson(`/api/sandbox/details?name=${encodeURIComponent(name)}`);
      if (!sandboxDetails.open || seq !== sandboxDetails.seq || sandboxDetails.name !== name) return;
      sandboxDetails.data = data;
      sandboxDetails.error = '';
    } catch (err) {
      if (!sandboxDetails.open || seq !== sandboxDetails.seq || sandboxDetails.name !== name) return;
      if (err.status === 401) return;
      sandboxDetails.error = err.message || 'could not read microVM details';
    } finally {
      if (seq === sandboxDetails.seq) sandboxDetails.loading = false;
    }
    if (sandboxDetails.open && seq === sandboxDetails.seq && sandboxDetails.name === name) renderSandboxDetails();
  }
  function openSandboxDetails(name, tab) {
    const vm = state.sandboxes && !state.sandboxes.error ? (state.sandboxes.vms || []).find((v) => v.name === name) : null;
    if (!vm) return;
    if (sandboxDetails.timer) { clearInterval(sandboxDetails.timer); sandboxDetails.timer = 0; }
    sandboxDetails.seq += 1;
    sandboxDetails.open = true;
    sandboxDetails.name = name;
    sandboxDetails.tab = tab || 'details';
    sandboxDetails.data = null;
    sandboxDetails.error = '';
    sandboxDetails.loading = false;
    const modal = $('#sandbox-details-modal');
    if (modal) modal.hidden = false;
    renderSandboxDetails();
    loadSandboxDetails(true);
    sandboxDetails.timer = setInterval(() => {
      if (sandboxDetails.open && !document.hidden && !sandboxDetails.loading) loadSandboxDetails();
    }, 2500);
  }
  function closeSandboxDetails() {
    sandboxDetails.open = false;
    sandboxDetails.name = '';
    sandboxDetails.tab = 'details';
    sandboxDetails.data = null;
    sandboxDetails.error = '';
    sandboxDetails.loading = false;
    sandboxDetails.seq += 1;
    if (sandboxDetails.timer) { clearInterval(sandboxDetails.timer); sandboxDetails.timer = 0; }
    const modal = $('#sandbox-details-modal');
    if (modal) modal.hidden = true;
    const body = $('#sandbox-details-body');
    if (body) body.innerHTML = '';
    const updated = $('#sandbox-details-updated');
    if (updated) updated.textContent = '';
  }
  function sandboxTemplates() {
    return state.sandboxes && Array.isArray(state.sandboxes.templates) ? state.sandboxes.templates : [];
  }
  function sandboxInstalledTemplates() {
    return sandboxTemplates().filter((t) => t.installed);
  }
  function openSandboxTemplatesModal() {
    if (!state.sandboxes || !state.sandboxes.available) {
      toast('error', 'Sandbox / MicroVM is disabled', 'Cloud Hypervisor is not installed on this host.');
      return;
    }
    state.sandboxTemplatesOpen = true;
    const modal = $('#sandbox-templates-modal');
    if (modal) modal.hidden = false;
    renderSandboxTemplatesModal();
  }
  function closeSandboxTemplatesModal() {
    state.sandboxTemplatesOpen = false;
    state.sandboxTemplateBusy = '';
    const modal = $('#sandbox-templates-modal');
    if (modal) modal.hidden = true;
  }
  function renderSandboxTemplatesModal() {
    if (!state.sandboxTemplatesOpen) return;
    const modal = $('#sandbox-templates-modal');
    if (modal) modal.hidden = false;
    const body = $('#sandbox-templates-body');
    if (!body) return;
    const templates = sandboxTemplates();
    const busy = state.sandboxTemplateBusy || '';
    const vms = (state.sandboxes && state.sandboxes.vms) || [];
    const rows = templates.map((t) => {
      const used = vms.filter((v) => {
        const tid = String(v.template || '');
        return tid === t.id || tid.startsWith(`${t.id}-`);
      }).length;
      const isBusy = busy === t.id;
      const installed = !!t.installed;
      const actions = [];
      if (installed) {
        actions.push(`<button class="btn compact" type="button" data-template-use="${esc(t.id)}" ${busy ? 'disabled' : ''}>${icon('play')}<span>Create microVM</span></button>`);
        actions.push(`<button class="btn outline compact danger" type="button" data-template-remove="${esc(t.id)}" ${used || busy ? 'disabled' : ''} title="${used ? `Used by ${used} microVM${used === 1 ? '' : 's'}` : ''}">${icon('x')}<span>Remove</span></button>`);
      } else {
        actions.push(`<button class="btn compact" type="button" data-template-pull="${esc(t.id)}" ${busy ? 'disabled' : ''}>${icon('download')}<span>${isBusy ? 'Downloading…' : 'Download'}</span></button>`);
      }
      const sizeText = installed
        ? `${formatBytes(t.installed_bytes || ((Number(t.installed_mb) || 0) * 1048576))} on disk`
        : `~${esc(t.download_mb)} MB download`;
      return `<div class="sandbox-template-row">
        <div class="sandbox-template-main">
          <div class="sandbox-template-title">${esc(t.name)} <span class="badge ${installed ? 'ok' : ''}"><span class="dot"></span>${installed ? 'downloaded' : 'not downloaded'}</span>${used ? `<span class="badge warn"><span class="dot"></span>${used} microVM${used === 1 ? '' : 's'}</span>` : ''}</div>
          <div class="sandbox-template-desc">${esc(t.description)}</div>
          <div class="sandbox-template-meta"><span>Login: <code>${esc(t.login)}</code></span><span>${sizeText}</span><span>${esc(t.default_vcpus)} vCPU / ${esc(t.default_memory_mib)} MiB default</span></div>
        </div>
        <div class="sandbox-template-actions">${actions.join('')}</div>
      </div>`;
    }).join('');
    const storagePath = (state.sandboxes && state.sandboxes.storage_path) || '';
    const storageHtml = `<div class="sandbox-storage-panel">
      <div class="sandbox-storage-head">
        <div class="card-title">Storage location</div>
        <div class="card-sub">Templates, per-VM disks, logs and state · current: <code>${esc(storagePath)}</code></div>
      </div>
      <div class="sandbox-storage-form">
        <input id="sandbox-storage-input" type="text" maxlength="512" spellcheck="false" placeholder="/var/lib/bloodcp/sandbox" value="${esc(storagePath)}" aria-label="Sandbox storage path">
        <button class="btn outline compact" type="button" id="sandbox-storage-save">${icon('folder')}<span>Move storage</span></button>
      </div>
      <div class="form-hint">Move templates, disks, logs and state (all microVMs stopped). SELinux label and <code>restorecon</code> are applied before switching.</div>
    </div>`;
    body.innerHTML = (rows
      ? `<div class="sandbox-template-list">${rows}</div>`
      : `<div class="esx-placeholder">${icon('sandbox')}<b>No templates available</b></div>`) + storageHtml;
    const storageBtn = $('#sandbox-storage-save');
    if (storageBtn) {
      storageBtn.addEventListener('click', async () => {
        const input = $('#sandbox-storage-input');
        const path = input ? input.value.trim() : '';
        if (!path || !path.startsWith('/') || /[\x00-\x1f\x7f]/.test(path) || path === '/') {
          toast('error', 'Invalid storage path', 'Use an absolute directory path such as /data/bloodcp-sandbox.');
          return;
        }
        if (path === (state.sandboxes.storage_path || '')) {
          toast('error', 'Storage already there', 'Choose a different storage directory.');
          return;
        }
        const ok = await confirmAction(
          'Move sandbox storage',
          `Move sandbox templates, per-VM disks, logs and state to ${path}? All microVMs must be stopped. SELinux labels are applied to the new path and the old files are removed after a successful copy.`,
          'Move storage',
        );
        if (!ok) return;
        doResourceAction('sandbox', 'sandbox:storage', 'modify', `Move sandbox storage to ${path}`, { sandbox_storage_path: path });
      });
    }
    body.querySelectorAll('[data-template-pull]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.templatePull;
        if (state.sandboxTemplateBusy) return;
        const tpl = templates.find((t) => t.id === id);
        state.sandboxTemplateBusy = id;
        renderSandboxTemplatesModal();
        await doResourceAction('sandbox', `sandbox:template:${id}`, 'pull', `Download template ${tpl ? tpl.name : id}`);
        if (state.sandboxTemplateBusy === id) state.sandboxTemplateBusy = '';
        if (state.sandboxTemplatesOpen) renderSandboxTemplatesModal();
      });
    });
    body.querySelectorAll('[data-template-remove]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.templateRemove;
        if (state.sandboxTemplateBusy) return;
        const tpl = templates.find((t) => t.id === id);
        const ok = await confirmAction('Remove template', `Remove downloaded template files for ${tpl ? tpl.name : id}? The template kernel, initrd and root disk stored by BloodCP are deleted; microVMs using it are not allowed.`, 'Remove');
        if (!ok) return;
        state.sandboxTemplateBusy = id;
        renderSandboxTemplatesModal();
        await doResourceAction('sandbox', `sandbox:template:${id}`, 'delete', `Remove template ${tpl ? tpl.name : id}`);
        if (state.sandboxTemplateBusy === id) state.sandboxTemplateBusy = '';
        if (state.sandboxTemplatesOpen) renderSandboxTemplatesModal();
      });
    });
    body.querySelectorAll('[data-template-use]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.templateUse;
        closeSandboxTemplatesModal();
        openSandboxCreateModal(id);
      });
    });
  }
  function syncSandboxCreateTemplateFields(fillDefaults) {
    const sel = $('#sandbox-create-template');
    if (!sel) return;
    const tpl = sandboxTemplates().find((t) => t.id === sel.value && t.installed);
    const manual = !tpl;
    document.querySelectorAll('#sandbox-create-modal .sandbox-manual-field').forEach((el) => {
      el.hidden = !manual;
      el.querySelectorAll('input').forEach((inp) => { inp.disabled = !manual; });
    });
    const note = $('#sandbox-create-template-note');
    const hint = $('#sandbox-create-hint');
    if (tpl) {
      if (note) {
        note.hidden = false;
        note.innerHTML = `<b>${esc(tpl.name)}</b> · login <code>${esc(tpl.login)}</code>. A private writable copy of the template root disk is created for this microVM and deleted with it.`;
      }
      if (hint) hint.textContent = 'BloodCP creates a private root-disk copy and cloud-init seed per microVM. Network stays off unless a TAP or bridge is selected.';
      if (fillDefaults) {
        $('#sandbox-create-vcpus').value = String(tpl.default_vcpus || 1);
        $('#sandbox-create-memory').value = String(tpl.default_memory_mib || 256);
        $('#sandbox-create-cmdline').value = tpl.default_cmdline || '';
      }
    } else {
      if (note) { note.hidden = true; note.innerHTML = ''; }
      if (hint) hint.textContent = 'Existing host files are referenced in place (not copied or deleted). Network stays off unless a TAP or bridge is selected.';
    }
  }
  function sandboxNetworkOptionsHtml() {
    const net = (state.sandboxes && state.sandboxes.network) || { taps: [], bridges: [] };
    const opts = ['<option value="none">None (no network)</option>'];
    (net.taps || []).forEach((t) => {
      const detail = t.master ? ` · bridge ${t.master}` : '';
      opts.push(`<option value="tap:${esc(t.name)}">TAP ${esc(t.name)}${esc(detail)}${t.up ? '' : ' (down)'}</option>`);
    });
    (net.bridges || []).forEach((b) => {
      const addr = b.addresses && b.addresses.length ? ` · ${b.addresses.join(', ')}` : '';
      opts.push(`<option value="bridge:${esc(b.name)}">Bridge ${esc(b.name)}${esc(addr)}</option>`);
    });
    return opts.join('');
  }
  function openSandboxCreateModal(templateId) {
    if (!state.sandboxes || !state.sandboxes.available) return;
    const form = $('#sandbox-create-form');
    if (form) form.reset();
    const installed = sandboxInstalledTemplates();
    const sel = $('#sandbox-create-template');
    if (sel) {
      const wanted = templateId && installed.some((t) => t.id === templateId) ? templateId : (installed[0] ? installed[0].id : '');
      sel.innerHTML = '<option value="">Manual (enter paths)</option>' + installed.map((t) => `<option value="${esc(t.id)}">${esc(t.name)} (template)</option>`).join('');
      sel.value = wanted;
    }
    $('#sandbox-create-name').value = '';
    $('#sandbox-create-vcpus').value = '1';
    $('#sandbox-create-memory').value = '512';
    $('#sandbox-create-kernel').value = '';
    $('#sandbox-create-initrd').value = '';
    $('#sandbox-create-disk').value = '';
    const netSel = $('#sandbox-create-network');
    if (netSel) { netSel.innerHTML = sandboxNetworkOptionsHtml(); netSel.value = 'none'; }
    $('#sandbox-create-cmdline').value = 'console=ttyS0 root=/dev/vda rw';
    const err = $('#sandbox-create-error');
    if (err) err.textContent = '';
    syncSandboxCreateTemplateFields(true);
    $('#sandbox-create-modal').hidden = false;
    setTimeout(() => { const el = $('#sandbox-create-name'); if (el) el.focus(); }, 0);
  }
  function closeSandboxCreateModal() {
    const modal = $('#sandbox-create-modal');
    if (modal) modal.hidden = true;
    const err = $('#sandbox-create-error');
    if (err) err.textContent = '';
  }
  function sandboxBadPath(value, label, err, allowEmpty, noComma) {
    if (!value && allowEmpty) return true;
    if (!value) { if (err) err.textContent = `${label} path is required.`; return false; }
    if (!value.startsWith('/') || value.length > 512 || /[\x00-\x1f\x7f]/.test(value)) {
      if (err) err.textContent = `${label} path must be an absolute printable path.`;
      return false;
    }
    if (noComma && value.includes(',')) {
      if (err) err.textContent = `${label} path cannot contain a comma.`;
      return false;
    }
    return true;
  }
  function onSandboxCreateSubmit(e) {
    e.preventDefault();
    const err = $('#sandbox-create-error');
    if (err) err.textContent = '';
    const name = $('#sandbox-create-name').value.trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,47}$/.test(name)) {
      if (err) err.textContent = 'Name must be 1-48 characters (letters, digits, dot, underscore or dash) and start with a letter or digit.';
      return;
    }
    const vcpus = Number($('#sandbox-create-vcpus').value);
    if (!Number.isInteger(vcpus) || vcpus < 1 || vcpus > 16) { if (err) err.textContent = 'vCPUs must be a whole number between 1 and 16.'; return; }
    const mem = Number($('#sandbox-create-memory').value);
    if (!Number.isInteger(mem) || mem < 128 || mem > 65536) { if (err) err.textContent = 'Memory must be a whole number between 128 and 65536 MiB.'; return; }
    const templateSel = $('#sandbox-create-template');
    const template = templateSel ? templateSel.value.trim() : '';
    const manual = !template;
    let kernel = '';
    let initrd = '';
    let disk = '';
    if (manual) {
      kernel = $('#sandbox-create-kernel').value.trim();
      initrd = $('#sandbox-create-initrd').value.trim();
      disk = $('#sandbox-create-disk').value.trim();
      if (!sandboxBadPath(kernel, 'Kernel', err, false, false)) return;
      if (!sandboxBadPath(initrd, 'Initrd', err, true, false)) return;
      if (!sandboxBadPath(disk, 'Root disk', err, true, true)) return;
    }
    const cmdline = $('#sandbox-create-cmdline').value.trim();
    const netSel = $('#sandbox-create-network');
    const netVal = netSel ? netSel.value : 'none';
    let tap = '';
    let bridge = '';
    if (netVal.startsWith('tap:')) tap = netVal.slice(4);
    else if (netVal.startsWith('bridge:')) bridge = netVal.slice(7);
    if (tap && !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,14}$/.test(tap)) {
      if (err) err.textContent = 'TAP interface name must be 1-15 letters, digits, dots, dashes or underscores.';
      return;
    }
    if (bridge && !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,14}$/.test(bridge)) {
      if (err) err.textContent = 'Bridge interface name must be 1-15 letters, digits, dots, dashes or underscores.';
      return;
    }
    if (manual && (!cmdline || cmdline.length > 512 || !/^[\x20-\x7e]+$/.test(cmdline))) {
      if (err) err.textContent = 'Kernel cmdline must be 1-512 printable ASCII characters.';
      return;
    }
    if (!manual && cmdline && (cmdline.length > 512 || !/^[\x20-\x7e]+$/.test(cmdline))) {
      if (err) err.textContent = 'Kernel cmdline must be 1-512 printable ASCII characters.';
      return;
    }
    closeSandboxCreateModal();
    doResourceAction('sandbox', 'sandbox', 'create', `Create microVM ${name}`, {
      sandbox_name: name,
      sandbox_template: template,
      sandbox_vcpus: String(vcpus),
      sandbox_memory_mib: String(mem),
      sandbox_kernel: kernel,
      sandbox_initrd: initrd,
      sandbox_disk: disk,
      sandbox_cmdline: cmdline,
      sandbox_tap: tap,
      sandbox_bridge: bridge,
    });
  }
  function renderSandbox() {
    const view = $('#view');
    if (state.sandboxes && state.sandboxes.error) {
      view.innerHTML = `<div class="alert danger">${icon('alert')}<div><div class="alert-title">Sandbox / MicroVM is not available</div><div class="alert-desc">${esc(state.sandboxes.error)}</div></div></div>`;
      return;
    }
    if (!state.sandboxes) { view.innerHTML = loadingHtml('Reading Cloud Hypervisor state…'); return; }
    const sb = state.sandboxes;
    if (!sb.available) {
      if (state.sandboxTemplatesOpen) closeSandboxTemplatesModal();
      const reason = sb.reason || (sb.installed ? 'Cloud Hypervisor is not available.' : 'Cloud Hypervisor is not installed on this host.');
      const hint = sb.installed
        ? 'Ensure <code>/dev/kvm</code> is accessible to this host, then refresh.'
        : 'Place the <code>cloud-hypervisor</code> release binary in <code>/usr/local/bin</code> or another directory in PATH, then refresh.';
      view.innerHTML = `
        <div class="sandbox-page">
          <div class="toolbar">
            <div class="muted small">Sandbox / MicroVM is enabled when <code>cloud-hypervisor</code> is installed on the host.</div>
            <div class="btn-row">
              <button class="btn outline compact" type="button" id="sandbox-refresh-btn">${icon('refresh')}<span>Refresh</span></button>
              <button class="btn compact" type="button" id="sandbox-create-btn" disabled title="${esc(reason)}">${icon('plus')}<span>New microVM</span></button>
            </div>
          </div>
          <div class="card table-card sandbox-unavailable-card">
            <div class="esx-placeholder">${icon('sandbox')}<b>Sandbox / MicroVM is disabled</b><span>${esc(reason)}. ${hint}</span></div>
          </div>
        </div>`;
      const refresh = $('#sandbox-refresh-btn');
      if (refresh) refresh.addEventListener('click', async () => { await loadSandbox(); renderSandbox(); });
      return;
    }
    const vms = sb.vms || [];
    const q = state.sandboxQuery.trim().toLowerCase();
    const visible = vms.filter((vm) => {
      if (!q) return true;
      const hay = [vm.name, vm.state, vm.kernel, vm.initrd, vm.disk, vm.cmdline, vm.tap, vm.tap_bridge, vm.template, vm.uuid].join(' ').toLowerCase();
      return hay.includes(q);
    });
    const summary = sb.summary || {};
    const running = Number(summary.running) || 0;
    const paused = Number(summary.paused) || 0;
    const total = vms.length;
    const stopped = Math.max(0, total - running - paused - (Number(summary.unknown) || 0));
    const vcpuTotal = vms.reduce((n, v) => n + (Number(v.vcpus) || 0), 0);
    const memTotal = vms.reduce((n, v) => n + (Number(v.memory_mib) || 0), 0);
    const baseName = (p) => { const s = String(p || ''); const i = s.lastIndexOf('/'); return i >= 0 ? s.slice(i + 1) : s; };
    const rows = visible.map((vm) => {
      const st = vm.state || 'stopped';
      const tone = st === 'running' ? 'ok' : ((st === 'paused' || st === 'unknown') ? 'warn' : '');
      const active = sandboxVmActive(st);
      const nm = esc(vm.name);
      const actions = [];
      actions.push(`<button class="btn outline compact" type="button" data-sandbox-console="${nm}" ${active ? '' : 'disabled title="Start the microVM before opening the console"'}>${icon('terminal')}<span>Console</span></button>`);
      actions.push(`<button class="btn outline compact" type="button" data-sandbox-details="${nm}">${icon('info')}<span>Details</span></button>`);
      actions.push(`<button class="btn outline compact" type="button" data-sandbox-resize="${nm}">${icon('sliders')}<span>Resize</span></button>`);
      if (st === 'running') actions.push(`<button class="btn outline compact" type="button" data-res-kind="sandbox" data-res-target="sandbox:${nm}" data-res-action="pause" data-res-label="${esc('Pause ' + vm.name)}">${icon('pause')}<span>Pause</span></button>`);
      if (st === 'paused') actions.push(`<button class="btn outline compact" type="button" data-res-kind="sandbox" data-res-target="sandbox:${nm}" data-res-action="unpause" data-res-label="${esc('Resume ' + vm.name)}">${icon('play')}<span>Resume</span></button>`);
      if (st === 'running') actions.push(`<button class="btn outline compact" type="button" data-res-kind="sandbox" data-res-target="sandbox:${nm}" data-res-action="shutdown" data-res-label="${esc('Shut down ' + vm.name)}">${icon('power')}<span>Shut down</span></button>`);
      if (active || st === 'unknown') actions.push(`<button class="btn outline compact" type="button" data-res-kind="sandbox" data-res-target="sandbox:${nm}" data-res-action="reboot" data-res-label="${esc('Reboot ' + vm.name)}" data-confirm-title="Reboot microVM" data-confirm="${esc('Restart the Cloud Hypervisor VMM for ' + vm.name + '? The guest is reset immediately.')}" data-confirm-ok="Reboot">${icon('restart')}<span>Reboot</span></button>`);
      if (active || st === 'unknown') actions.push(`<button class="btn outline compact danger" type="button" data-res-kind="sandbox" data-res-target="sandbox:${nm}" data-res-action="force-off" data-res-label="${esc('Force off ' + vm.name)}" data-confirm-title="Force off microVM" data-confirm="${esc('Force off ' + vm.name + '? Unsaved guest data may be lost.')}" data-confirm-ok="Force off">${icon('stop')}<span>Force off</span></button>`);
      if (st === 'stopped') {
        const removeMsg = vm.template
          ? `Remove ${vm.name} and its managed disk copy? Shared template files stay installed.`
          : `Remove ${vm.name} from BloodCP? Kernel, initrd and disk files are kept.`;
        actions.push(`<button class="btn outline compact danger" type="button" data-res-kind="sandbox" data-res-target="sandbox:${nm}" data-res-action="delete" data-res-label="${esc('Remove ' + vm.name)}" data-confirm-title="Remove microVM" data-confirm="${esc(removeMsg)}" data-confirm-ok="Remove">${icon('x')}<span>Remove</span></button>`);
      }
      const startBtn = st === 'stopped' ? `<button class="btn compact" type="button" data-res-kind="sandbox" data-res-target="sandbox:${nm}" data-res-action="start" data-res-label="${esc('Start ' + vm.name)}">${icon('play')}<span>Start</span></button>` : '';
      const vmSub = `${vm.template ? `template ${vm.template} · ` : ''}${String(vm.uuid || '').slice(0, 8) || '—'}`;
      return `<tr>
        <td><div class="user-real">${nm}</div><div class="muted small mono">${esc(vmSub)}</div></td>
        <td><span class="badge ${tone}"><span class="dot"></span>${esc(st)}</span></td>
        <td><div>${esc(vm.vcpus)} vCPU · ${esc(vm.memory_mib)} MiB</div><div class="sandbox-res-sub">${vm.tap_bridge ? `bridge ${esc(vm.tap_bridge)} (auto TAP)` : (vm.tap ? `TAP ${esc(vm.tap)}` : 'no network')}</div></td>
        <td><div class="sandbox-boot-file mono small" title="${esc(vm.kernel || '')}">${esc(baseName(vm.kernel) || '—')}</div><div class="sandbox-boot-sub">${vm.initrd ? `initrd ${esc(baseName(vm.initrd))}` : 'no initrd'}${vm.disk ? ` · ${esc(baseName(vm.disk))} (${esc(vm.disk_type || 'disk')})` : ' · no disk'}</div></td>
        <td class="cell-actions"><div class="conn-actions">${startBtn}${actions.join('')}</div></td>
      </tr>`;
    }).join('');
    view.innerHTML = `
      <div class="sandbox-page">
        <div class="toolbar">
          <div class="filters-row" style="flex:1 1 auto">
            <label class="search">${icon('search')}<input id="sandbox-search" type="search" autocomplete="off" spellcheck="false" placeholder="Filter microVMs" aria-label="Filter microVMs" value="${esc(state.sandboxQuery)}"></label>
          </div>
          <div class="btn-row">
            <button class="btn outline compact" type="button" id="sandbox-templates-btn">${icon('download')}<span>Templates</span></button>
            <button class="btn compact" type="button" id="sandbox-create-btn">${icon('plus')}<span>New microVM</span></button>
            <button class="btn outline compact" type="button" id="sandbox-refresh-btn">${icon('refresh')}<span>Refresh</span></button>
          </div>
        </div>
        <div class="stat-grid net-summary">
          <div class="card stat">
            <div class="stat-label">Cloud Hypervisor</div>
            <div class="stat-value">${esc(sb.version || 'installed')}</div>
            <div class="stat-note">${esc(sb.binary || 'cloud-hypervisor')}</div>
          </div>
          <div class="card stat">
            <div class="stat-label">MicroVMs</div>
            <div class="stat-value">${running} / ${total}</div>
            <div class="stat-note">running / total${paused ? ` · ${paused} paused` : ''}${stopped ? ` · ${stopped} stopped` : ''}</div>
          </div>
          <div class="card stat">
            <div class="stat-label">Allocated</div>
            <div class="stat-value">${vcpuTotal} vCPU</div>
            <div class="stat-note">${memTotal} MiB memory · KVM ${sb.kvm_ok ? 'ready' : 'unavailable'}</div>
          </div>
        </div>
        <div class="card table-card">
          <div class="card-head table-head">
            <div>
              <div class="card-title">MicroVMs</div>
              <div class="card-sub">Cloud Hypervisor · ${visible.length} shown${vms.length !== visible.length ? ` of ${vms.length}` : ''} · ${vms.length} total</div>
            </div>
          </div>
          <div class="svc-table-wrap"><table class="svc-table sandbox-table">
            <thead><tr><th style="width:15%">Name</th><th style="width:9%">State</th><th style="width:13%">Resources</th><th>Boot files</th><th style="width:440px;text-align:right">Actions</th></tr></thead>
            <tbody>${rows || '<tr><td colspan="5" class="svc-empty">No microVMs configured. Use “New microVM” to boot a kernel, initrd and disk image with Cloud Hypervisor.</td></tr>'}</tbody>
          </table></div>
        </div>
      </div>`;
    const search = $('#sandbox-search');
    if (search) search.addEventListener('input', () => {
      state.sandboxQuery = search.value;
      renderSandbox();
      const el = $('#sandbox-search');
      if (el) { el.focus(); try { el.setSelectionRange(el.value.length, el.value.length); } catch (_) {} }
    });
    const createBtn = $('#sandbox-create-btn');
    if (createBtn) createBtn.addEventListener('click', () => openSandboxCreateModal());
    const templatesBtn = $('#sandbox-templates-btn');
    if (templatesBtn) templatesBtn.addEventListener('click', openSandboxTemplatesModal);
    const refreshBtn = $('#sandbox-refresh-btn');
    if (refreshBtn) refreshBtn.addEventListener('click', async () => { await loadSandbox(); renderSandbox(); });
    view.querySelectorAll('[data-sandbox-console]').forEach((btn) => {
      btn.addEventListener('click', () => openSandboxConsole(btn.dataset.sandboxConsole));
    });
    view.querySelectorAll('[data-sandbox-details]').forEach((btn) => {
      btn.addEventListener('click', () => openSandboxDetails(btn.dataset.sandboxDetails));
    });
    view.querySelectorAll('[data-sandbox-resize]').forEach((btn) => {
      btn.addEventListener('click', () => openSandboxResizeModal(btn.dataset.sandboxResize));
    });
    bindResourceButtons(view);
    if (state.sandboxTemplatesOpen) renderSandboxTemplatesModal();
  }

  /* ---------------------------------------------------------------- routing */
  function renderPageShell() {
    if (state.page === 'overview') renderOverview();
    else if (state.page === 'vms') renderVms();
    else if (state.page === 'sandbox') renderSandbox();
    else if (state.page === 'services') mountServices();
    else if (state.page === 'network') renderNetwork();
    else if (state.page === 'firewall') renderFirewall();
    else if (state.page === 'storage') renderStorage();
    else if (state.page === 'files') renderFiles();
    else if (state.page === 'containers') renderContainers();
    else if (state.page === 'selinux') renderSelinux();
    else if (state.page === 'users') renderUsers();
    else if (state.page === 'settings') renderSettings();
    else if (state.page === 'audit') renderAudit();
    else if (state.page === 'terminal') mountTerminal();
    else mountLogs();
  }

  async function go(page) {
    if (!PAGES[page] || page === state.page || !state.authenticated) return;
    if (EMBED) {
      if (window.parent !== window) {
        try { window.parent.postMessage({ type: 'bloodcp:open-page', page }, location.origin); } catch (_) {}
      }
      return;
    }
    if (state.page === 'terminal') teardownTerminal(true);
    if (state.page === 'vms') stopVmPolling();
    if (state.page === 'sandbox') { closeSandboxConsole(); closeSandboxDetails(); closeSandboxTemplatesModal(); closeSandboxCreateModal(); closeSandboxResizeModal(); }
    state.page = page;
    history.replaceState(null, '', `#${page}`);
    closeInfo();
    hideTooltip();
    updateChrome();
    renderPageShell();
    if (page === 'overview') {
      await Promise.all([loadNetwork(), loadFirewall(), loadSelinux(), loadShareSummary()]);
      renderOverview();
    } else if (page === 'vms') {
      await loadVms();
      renderVms();
    } else if (page === 'sandbox') {
      await loadSandbox();
      renderSandbox();
    } else if (page === 'services') {
      await loadServices();
      fillServicesTable();
    } else if (page === 'logs') {
      await loadLogs();
      fillLogs();
    } else if (page === 'network') {
      await loadNetwork();
      renderNetwork();
    } else if (page === 'firewall') {
      await loadFirewall();
      renderFirewall();
    } else if (page === 'storage') {
      await loadStorage();
      renderStorage();
    } else if (page === 'files') {
      await loadFiles(state.filesPath || '');
      if (state.admin) await Promise.all([loadShares(), loadBackup()]);
      renderFiles();
    } else if (page === 'containers') {
      await loadContainers();
      renderContainers();
    } else if (page === 'selinux') {
      await loadSelinux();
      renderSelinux();
    } else if (page === 'settings') {
      await Promise.all([loadSettings(), loadPam(), loadReport(), loadUiPref()]);
      renderSettings();
    } else if (page === 'users') {
      await loadUsers();
      renderUsers();
    } else if (page === 'audit') {
      await loadAudit();
      renderAudit();
    }
    $('#view').scrollTop = 0;
    updateBackTop();
  }

  async function refreshNow() {
    if (!state.authenticated) return;
    const btn = $('#refresh');
    if (btn) btn.disabled = true;
    try {
      await loadOverview();
      if (state.page === 'overview') { await Promise.all([loadNetwork(), loadFirewall(), loadSelinux(), loadShareSummary()]); renderOverview(); }
      else if (state.page === 'vms') { await loadVms(); renderVms(); if (state.vmStorageOpen) renderVmStorageModal(); }
      else if (state.page === 'sandbox') { await loadSandbox(); renderSandbox(); }
      else if (state.page === 'services') { await loadServices(); fillServicesTable(); }
      else if (state.page === 'logs') { await loadLogs(); fillLogs(); }
      else if (state.page === 'network') { await loadNetwork(); renderNetwork(); }
      else if (state.page === 'firewall') { await loadFirewall(); renderFirewall(); }
      else if (state.page === 'storage') { await loadStorage(); renderStorage(); }
      else if (state.page === 'files') { await loadFiles(state.filesPath || ''); if (state.admin) await Promise.all([loadShares(), loadBackup()]); renderFiles(); }
      else if (state.page === 'containers') { await loadContainers(); renderContainers(); }
      else if (state.page === 'selinux') { await loadSelinux(); renderSelinux(); }
      else if (state.page === 'settings') { await Promise.all([loadSettings(), loadPam(), loadReport(), loadUiPref()]); renderSettings(); }
      else if (state.page === 'users') { await loadUsers(); renderUsers(); }
      else if (state.page === 'audit') { await loadAudit(); renderAudit(); }
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  let pollCount = 0;
  async function poll() {
    if (!state.authenticated || document.hidden || state.loading || state.busyAction) return;
    state.loading = true;
    pollCount += 1;
    try {
      await loadOverview();
      if (!state.authenticated) return;
      if (state.page === 'overview') {
        if (pollCount % 2 === 0) await Promise.all([loadNetwork(), loadFirewall(), loadSelinux(), loadShareSummary()]);
        renderOverview();
      }
      if (state.page === 'logs' && state.logsFollow) {
        await loadLogs();
        fillLogs();
      } else if (state.page === 'audit' && state.auditFollow) {
        await loadAudit();
        if (state.auditError) renderAudit(); else fillAudit();
      } else if (pollCount % 2 === 0) {
        if (state.page === 'services') { await loadServices(); fillServicesTable(); }
        else if (state.page === 'logs') { await loadLogs(); fillLogs(); }
        else if (state.page === 'network') { await loadNetwork(); renderNetwork(); }
        else if (state.page === 'firewall') { await loadFirewall(); renderFirewall(); }
        else if (state.page === 'storage') { await loadStorage(); renderStorage(); }
        else if (state.page === 'containers') { await loadContainers(); renderContainers(); }
        else if (state.page === 'sandbox') { await loadSandbox(); renderSandbox(); }
        else if (state.page === 'users') { await loadUsers(); renderUsers(); }
        else if (state.page === 'audit') {
          await loadAudit();
          if (state.auditError) renderAudit(); else fillAudit();
        }
      }
    } finally {
      state.loading = false;
    }
  }

  async function enterApp() {
    if (window.BloodCPDesktop) window.BloodCPDesktop.leave();
    const desk = document.getElementById('desktop');
    if (desk) desk.hidden = true;
    $('#login').hidden = true;
    $('#app').hidden = false;
    const initial = (location.hash || '').replace('#', '');
    state.page = PAGES[initial] ? initial : 'overview';
    updateChrome();
    renderPageShell();
    if (state.page === 'overview') $('#view').innerHTML = loadingHtml('Loading node health…');
    await loadOverview();
    if (!state.authenticated) return;
    if (state.page === 'overview') { await Promise.all([loadNetwork(), loadFirewall(), loadSelinux(), loadShareSummary()]); renderOverview(); }
    if (state.page === 'vms') { await loadVms(); renderVms(); }
    if (state.page === 'sandbox') { await loadSandbox(); renderSandbox(); }
    if (state.page === 'services') { await loadServices(); fillServicesTable(); }
    if (state.page === 'logs') { await loadLogs(); fillLogs(); }
    if (state.page === 'network') { await loadNetwork(); renderNetwork(); }
    if (state.page === 'firewall') { await loadFirewall(); renderFirewall(); }
    if (state.page === 'storage') { await loadStorage(); renderStorage(); }
    if (state.page === 'files') { await loadFiles(state.filesPath || ''); if (state.admin) await Promise.all([loadShares(), loadBackup()]); renderFiles(); }
    if (state.page === 'containers') { await loadContainers(); renderContainers(); }
    if (state.page === 'selinux') { await loadSelinux(); renderSelinux(); }
    if (state.page === 'settings') { await Promise.all([loadSettings(), loadPam(), loadReport(), loadUiPref()]); renderSettings(); }
    if (state.page === 'users') { await loadUsers(); renderUsers(); }
    if (state.page === 'audit') { await loadAudit(); renderAudit(); }
    $('#view').scrollTop = 0;
    updateBackTop();
    closeInfo();
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(poll, 3000);
  }

  async function enterDesktop() {
    if (window.BloodCPDesktop) window.BloodCPDesktop.leave();
    if (pollTimer) { clearInterval(pollTimer); pollTimer = 0; }
    teardownTerminal(false);
    stopVmPolling();
    $('#login').hidden = true;
    $('#app').hidden = true;
    const host = (state.settings && state.settings.hostname) || (document.querySelector('#login-host') && document.querySelector('#login-host').textContent) || location.hostname;
    window.BloodCPDesktop.enter({
      user: state.user,
      theme: state.theme,
      hostname: host,
      hooks: { logout: () => logoutNow(''), toggleTheme },
    });
  }

  async function routeAfterLogin() {
    await loadUiPref();
    if (!state.authenticated) return;
    const canDesktop = state.uiMode === 'desktop' && !EMBED && window.innerWidth >= 960 && typeof window.BloodCPDesktop === 'object';
    if (canDesktop) await enterDesktop();
    else await enterApp();
  }

  let messagesBound = false;
  function bindWindowMessages() {
    if (messagesBound) return;
    messagesBound = true;
    window.addEventListener('message', async (ev) => {
      if (ev.origin !== location.origin) return;
      const d = ev.data || {};
      if (typeof d.type !== 'string') return;
      if (EMBED) {
        if (d.type === 'bloodcp:theme') {
          state.theme = d.theme === 'light' ? 'light' : 'dark';
          applyTheme();
          if (termSession && termSession.term) termSession.term.options.theme = xtermTheme();
          if (sandboxConsole && sandboxConsole.term) sandboxConsole.term.options.theme = xtermTheme();
        }
        return;
      }
      if (d.type === 'bloodcp:open-page') {
        if (window.BloodCPDesktop && window.BloodCPDesktop.isActive()) window.BloodCPDesktop.openPage(String(d.page || ''));
      } else if (d.type === 'bloodcp:relogin') {
        if (state.authenticated) await logoutNow(typeof d.message === 'string' ? d.message : '');
      } else if (d.type === 'bloodcp:unauthorized') {
        const desk = document.getElementById('desktop');
        if (desk && !desk.hidden) showLogin('Your session has expired. Sign in again.');
      }
    });
  }

  async function boot() {
    bindWindowMessages();
    await loadPublicSettings();
    applyTheme();
    buildChrome();
    bindServiceTable();
    try {
      const data = await requestJson('/api/session');
      if (data && data.authenticated) {
        applyAuth(data);
        await routeAfterLogin();
        return;
      }
    } catch (err) {
      /* treat as signed out */
    }
    showLogin('');
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
