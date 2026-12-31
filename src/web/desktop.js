/* BloodCP desktop shell: dock, launcher and window manager.
 * Pages are isolated in same-origin iframes (`/?embed=1#page`) so the
 * existing console pages stay intact while the shell provides a windowed
 * workspace. Classic mode is untouched; the backend stores the per-user mode. */
(() => {
  'use strict';

  const APPS = [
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

  const ICONS = {
    overview: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
    files: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/>',
    containers: '<path d="m12 2.5 8.5 4.8v9.4L12 21.5 3.5 16.7V7.3L12 2.5Z"/><path d="m3.5 7.3 8.5 4.8 8.5-4.8M12 12.1v9.4"/>',
    vms: '<rect x="2.5" y="3.5" width="19" height="12" rx="2"/><path d="M8 20.5h8M12 15.5v5"/><path d="M6.5 8h5M6.5 11h8"/>',
    sandbox: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M8 8h8v8H8z"/><path d="M12 3v5M12 16v5M3 12h5M16 12h5"/>',
    storage: '<rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01"/><path d="M11 7.5h5M11 16.5h5"/>',
    network: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.7 2.6 4 5.7 4 9s-1.3 6.4-4 9c-2.7-2.6-4-5.7-4-9s1.3-6.4 4-9Z"/>',
    firewall: '<path d="M15.5 16q2.5 1.5 2.5-1v-2s4 1.06 4 5c0 1.664-.649 3.338-2 4v-.25c0-.957-1.053-1.75-2-1.75s-2 .793-2 1.75v.25c-1.351-.662-2-2-2-3.5s1.5-2.5 1.5-2.5"/><path d="M9 3v13"/><path d="M3 9h18"/><path d="M6 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4"/><path d="M3 15h7"/><path d="M15 3v7"/>',
    selinux: '<path d="M12 3 4.5 6v5.5c0 4.4 3.1 8.2 7.5 9.5 4.4-1.3 7.5-5.1 7.5-9.5V6L12 3Z"/><path d="m9 12 2 2 4-4"/>',
    users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
    services: '<rect x="2.5" y="3.5" width="19" height="7" rx="2"/><rect x="2.5" y="13.5" width="19" height="7" rx="2"/><path d="M6.5 7h.01M6.5 17h.01"/>',
    logs: '<path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01"/>',
    audit: '<path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"/><rect x="9" y="3" width="6" height="4" rx="1"/><path d="M9 12h6M9 16h6"/>',
    terminal: '<path d="m5 7 5 5-5 5M12 17h7"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1-1.55 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.6 8.9a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.55 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.7 1.7 0 0 0 19.4 9c.14.4.52.68.95.7H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51.3Z"/>',
  };
  const UI = {
    launcher: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20.5 20.5-4-4"/>',
    min: '<path d="M5 12h14"/>',
    max: '<rect x="5.5" y="5.5" width="13" height="13" rx="2"/>',
    restore: '<rect x="4" y="8" width="12" height="12" rx="2"/><path d="M8 8V6a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2"/>',
    close: '<path d="M6 6l12 12M18 6 6 18"/>',
    theme: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2.5 12h2M19.5 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    moon: '<path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z"/>',
    logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5M21 12H9"/>',
  };

  const MIN_W = 420;
  const MIN_H = 260;
  const LAYOUT_PREFIX = 'bloodcp-desktop-layout:v2:';
  const APP_DEFAULT_SIZE = {
    vms: { w: 1320, h: 740 },
    terminal: { w: 1000, h: 650 },
  };

  let hooks = null;
  let userKey = '';
  let activeId = '';
  let zCounter = 20;
  let clockTimer = 0;
  let themeName = 'dark';
  let bound = false;
  let layoutCache = {};
  let launcherOpen = false;
  const windows = new Map();
  const el = {};

  function esc(v) {
    return String(v ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }
  function icon(name) {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;
  }
  function uiIcon(name, cls = '') {
    return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${UI[name] || ''}</svg>`;
  }
  function appFor(id) {
    return APPS.find((a) => a.id === id) || null;
  }
  function layoutKey() {
    return LAYOUT_PREFIX + (userKey || 'default');
  }
  function loadLayout() {
    try {
      const raw = JSON.parse(localStorage.getItem(layoutKey()) || '{}');
      return raw && typeof raw === 'object' ? raw : {};
    } catch (_) {
      return {};
    }
  }
  function persistLayout() {
    try { localStorage.setItem(layoutKey(), JSON.stringify(layoutCache)); } catch (_) { /* storage unavailable */ }
  }
  function remember(w) {
    if (!w) return;
    layoutCache[w.id] = {
      x: Math.round(w.x), y: Math.round(w.y),
      w: Math.round(w.w), h: Math.round(w.h),
      maximized: !!w.maximized,
    };
    persistLayout();
  }
  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }
  function stageSize() {
    return {
      w: (el.stage && el.stage.clientWidth) || 1280,
      h: (el.stage && el.stage.clientHeight) || 720,
    };
  }
  function normalizeGeom(g) {
    if (!g || typeof g !== 'object') return null;
    const vals = [Number(g.x), Number(g.y), Number(g.w), Number(g.h)];
    if (!vals.every((n) => Number.isFinite(n))) return null;
    const stage = stageSize();
    const minW = Math.min(MIN_W, Math.max(280, stage.w - 16));
    const minH = Math.min(MIN_H, Math.max(220, stage.h - 16));
    const w = clamp(vals[2], minW, Math.max(minW, stage.w - 16));
    const h = clamp(vals[3], minH, Math.max(minH, stage.h - 16));
    const x = clamp(vals[0], 0, Math.max(0, stage.w - w));
    const y = clamp(vals[1], 0, Math.max(0, stage.h - h));
    return { x, y, w, h, maximized: !!g.maximized };
  }
  function defaultGeom(appId) {
    const stage = stageSize();
    const count = windows.size;
    const pref = APP_DEFAULT_SIZE[appId];
    let w;
    let h;
    if (pref) {
      w = clamp(pref.w, Math.min(MIN_W, stage.w - 16), Math.max(MIN_W, stage.w - 32));
      h = clamp(pref.h, Math.min(MIN_H, stage.h - 16), Math.max(MIN_H, stage.h - 24));
    } else {
      w = clamp(stage.w - 140, Math.min(460, stage.w - 16), 1120);
      h = clamp(stage.h - 70, Math.min(360, stage.h - 16), 760);
    }
    const cascade = count === 0 ? 0 : (count % 6) * 24;
    const x = clamp(Math.round((stage.w - w) / 2 + cascade - (count === 0 ? 0 : 30)), 8, Math.max(8, stage.w - w - 8));
    const y = clamp(Math.round((stage.h - h) / 2 + cascade - (count === 0 ? 0 : 20)), 8, Math.max(8, stage.h - h - 8));
    return { x, y, w, h, maximized: false };
  }
  function applyRect(w) {
    if (!w) return;
    w.node.style.left = `${Math.round(w.x)}px`;
    w.node.style.top = `${Math.round(w.y)}px`;
    w.node.style.width = `${Math.round(w.w)}px`;
    w.node.style.height = `${Math.round(w.h)}px`;
  }
  function setLoading(w, on) {
    if (!w || !w.loading) return;
    w.loading.hidden = !on;
  }
  function updateMaxButton(w) {
    if (!w || !w.maxBtn) return;
    w.maxBtn.innerHTML = uiIcon(w.maximized ? 'restore' : 'max');
    w.maxBtn.setAttribute('aria-label', w.maximized ? 'Restore window' : 'Maximize window');
    w.maxBtn.title = w.maximized ? 'Restore' : 'Maximize';
  }
  function focusWindow(id) {
    const w = windows.get(id);
    if (!w) return;
    if (w.minimized) {
      w.minimized = false;
      w.node.classList.remove('minimized');
    }
    zCounter += 1;
    w.z = zCounter;
    w.node.style.zIndex = String(w.z);
    for (const other of windows.values()) {
      other.node.classList.toggle('focused', other.id === id);
    }
    activeId = id;
    try { w.node.focus({ preventScroll: true }); } catch (_) {}
    renderDock();
  }
  function topVisibleId() {
    let best = '';
    let bestZ = -1;
    for (const w of windows.values()) {
      if (!w.minimized && w.z > bestZ) { bestZ = w.z; best = w.id; }
    }
    return best;
  }
  function renderDock() {
    if (!el.dock) return;
    const items = APPS.map((app) => {
      const w = windows.get(app.id);
      const cls = ['desk-dock-item'];
      if (w) cls.push('open');
      if (w && w.minimized) cls.push('is-minimized');
      if (w && activeId === app.id) cls.push('active');
      return `<button class="${cls.join(' ')}" type="button" data-desk-app="${app.id}" title="${esc(app.label)}" aria-label="${esc(app.label)}">${icon(app.id)}<span class="desk-dock-label">${esc(app.label)}</span></button>`;
    }).join('');
    el.dock.innerHTML = `<button class="desk-dock-item desk-dock-launcher" type="button" data-desk-launcher title="Applications" aria-label="Applications">${uiIcon('launcher')}</button><span class="desk-dock-sep"></span>${items}`;
  }
  function renderLauncher(filter = '') {
    if (!el.launcherGrid) return;
    const q = String(filter || '').trim().toLowerCase();
    const apps = APPS.filter((a) => !q || a.label.toLowerCase().includes(q) || a.id.includes(q));
    el.launcherGrid.innerHTML = apps.length
      ? apps.map((app) => {
        const w = windows.get(app.id);
        return `<button class="desk-launcher-item${w ? ' open' : ''}" type="button" data-desk-launch-app="${app.id}" title="${esc(app.label)}">${icon(app.id)}<span>${esc(app.label)}</span></button>`;
      }).join('')
      : '<div class="desk-launcher-empty">No matching applications</div>';
  }
  function openLauncher() {
    if (!el.launcher) return;
    launcherOpen = true;
    el.launcher.hidden = false;
    renderLauncher(el.launcherSearch ? el.launcherSearch.value : '');
    if (el.launcherSearch) {
      el.launcherSearch.value = '';
      setTimeout(() => el.launcherSearch.focus(), 0);
    }
  }
  function closeLauncher() {
    if (!el.launcher) return;
    launcherOpen = false;
    el.launcher.hidden = true;
  }
  function toggleLauncher() {
    if (launcherOpen) closeLauncher(); else openLauncher();
  }
  function broadcastTheme() {
    for (const w of windows.values()) {
      if (!w.iframe || !w.iframe.contentWindow) continue;
      try { w.iframe.contentWindow.postMessage({ type: 'bloodcp:theme', theme: themeName }, location.origin); } catch (_) {}
    }
  }
  function setTheme(theme) {
    themeName = theme === 'light' ? 'light' : 'dark';
    document.documentElement.dataset.theme = themeName;
    const btn = el.themeBtn || document.getElementById('desk-theme-btn');
    if (btn) {
      const dark = themeName === 'dark';
      btn.innerHTML = uiIcon(dark ? 'theme' : 'moon');
      const label = dark ? 'Switch to light mode' : 'Switch to dark mode';
      btn.setAttribute('aria-label', label);
      btn.title = label;
    }
    broadcastTheme();
  }
  function setUser(user) {
    if (!el.userChip) return;
    const name = String(user || 'user');
    el.userChip.innerHTML = `<span class="desk-user-avatar">${esc(name.slice(0, 1).toUpperCase())}</span><span class="desk-user-name">${esc(name)}</span>`;
    el.userChip.title = name;
  }
  function updateClock() {
    if (!el.clock) return;
    const now = new Date();
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const day = String(now.getDate()).padStart(2, '0');
    const date = `${day}-${months[now.getMonth()]}-${now.getFullYear()}`;
    const time = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    el.clock.textContent = `${date} · ${time}`;
    el.clock.title = now.toLocaleDateString([], { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
  }
  function startClock() {
    updateClock();
    if (clockTimer) clearInterval(clockTimer);
    clockTimer = setInterval(updateClock, 15000);
  }
  function stopClock() {
    if (clockTimer) { clearInterval(clockTimer); clockTimer = 0; }
  }

  function updateNodeGeom(w) {
    applyRect(w);
    w.node.classList.toggle('maximized', !!w.maximized);
    updateMaxButton(w);
  }

  function bindWindowEvents(w) {
    const node = w.node;
    const head = node.querySelector('.desk-window-head');
    const closeBtn = node.querySelector('[data-desk-act="close"]');
    const minBtn = node.querySelector('[data-desk-act="min"]');
    const maxBtn = node.querySelector('[data-desk-act="max"]');
    node.addEventListener('pointerdown', () => {
      if (activeId !== w.id) focusWindow(w.id);
    }, true);
    closeBtn.addEventListener('click', (e) => { e.stopPropagation(); closeWindow(w.id); });
    minBtn.addEventListener('click', (e) => { e.stopPropagation(); minimizeWindow(w.id); });
    maxBtn.addEventListener('click', (e) => { e.stopPropagation(); toggleMaximize(w.id); });
    head.addEventListener('dblclick', (e) => {
      if (e.target.closest('button')) return;
      toggleMaximize(w.id);
    });
    head.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('button') || w.maximized) return;
      e.preventDefault();
      focusWindow(w.id);
      const stage = stageSize();
      const sx = e.clientX, sy = e.clientY, ox = w.x, oy = w.y;
      document.body.classList.add('desk-dragging');
      const move = (ev) => {
        w.x = clamp(ox + ev.clientX - sx, 0, Math.max(0, stage.w - w.w));
        w.y = clamp(oy + ev.clientY - sy, 0, Math.max(0, stage.h - w.h));
        applyRect(w);
      };
      const done = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', done);
        window.removeEventListener('pointercancel', done);
        document.body.classList.remove('desk-dragging');
        remember(w);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', done);
      window.addEventListener('pointercancel', done);
    });
    node.querySelectorAll('.desk-resize-handle').forEach((handle) => {
      handle.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        focusWindow(w.id);
        const dir = handle.dataset.dir || 'se';
        const stage = stageSize();
        const sx = e.clientX, sy = e.clientY;
        const ox = w.x, oy = w.y, ow = w.w, oh = w.h;
        document.body.classList.add('desk-resizing');
        const move = (ev) => {
          const dx = ev.clientX - sx;
          const dy = ev.clientY - sy;
          let nx = ox, ny = oy, nw = ow, nh = oh;
          if (dir.includes('e')) nw = ow + dx;
          if (dir.includes('s')) nh = oh + dy;
          if (dir.includes('w')) { nx = ox + dx; nw = ow - dx; }
          if (dir.includes('n')) { ny = oy + dy; nh = oh - dy; }
          nw = Math.max(MIN_W, nw);
          nh = Math.max(MIN_H, nh);
          if (dir.includes('w')) nx = Math.min(nx, ox + ow - MIN_W);
          if (dir.includes('n')) ny = Math.min(ny, oy + oh - MIN_H);
          if (nx < 0) { nw += nx; nx = 0; }
          if (ny < 0) { nh += ny; ny = 0; }
          if (nx + nw > stage.w) nw = stage.w - nx;
          if (ny + nh > stage.h) nh = stage.h - ny;
          nw = Math.max(Math.min(MIN_W, stage.w), nw);
          nh = Math.max(Math.min(MIN_H, stage.h), nh);
          w.x = clamp(nx, 0, Math.max(0, stage.w - nw));
          w.y = clamp(ny, 0, Math.max(0, stage.h - nh));
          w.w = nw;
          w.h = nh;
          applyRect(w);
        };
        const done = () => {
          window.removeEventListener('pointermove', move);
          window.removeEventListener('pointerup', done);
          window.removeEventListener('pointercancel', done);
          document.body.classList.remove('desk-resizing');
          remember(w);
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', done);
        window.addEventListener('pointercancel', done);
      });
    });
    w.iframe.addEventListener('load', () => {
      setLoading(w, false);
      try { w.iframe.contentWindow.postMessage({ type: 'bloodcp:theme', theme: themeName }, location.origin); } catch (_) {}
    });
  }

  function openApp(id) {
    const app = appFor(id);
    if (!app || !el.windows) return;
    if (windows.has(id)) {
      const existing = windows.get(id);
      if (existing.minimized) {
        existing.minimized = false;
        existing.node.classList.remove('minimized');
      }
      focusWindow(id);
      return;
    }
    const geom = normalizeGeom(layoutCache[id]) || defaultGeom(id);
    const node = document.createElement('section');
    node.className = 'desk-window';
    node.dataset.app = id;
    node.tabIndex = -1;
    node.setAttribute('role', 'dialog');
    node.setAttribute('aria-label', app.label);
    node.innerHTML = `
      <header class="desk-window-head">
        <span class="desk-window-icon">${icon(app.id)}</span>
        <span class="desk-window-title">${esc(app.label)}</span>
        <div class="desk-window-actions">
          <button class="desk-win-btn" type="button" data-desk-act="min" aria-label="Minimize window" title="Minimize">${uiIcon('min')}</button>
          <button class="desk-win-btn" type="button" data-desk-act="max" aria-label="Maximize window" title="Maximize">${uiIcon('max')}</button>
          <button class="desk-win-btn desk-win-close" type="button" data-desk-act="close" aria-label="Close window" title="Close">${uiIcon('close')}</button>
        </div>
      </header>
      <div class="desk-window-body">
        <iframe title="${esc(app.label)}" src="/?embed=1#${encodeURIComponent(id)}"></iframe>
        <div class="desk-window-loading"><span class="spinner"></span><span>Opening ${esc(app.label)}…</span></div>
      </div>
      <div class="desk-resize-handle" data-dir="n"></div>
      <div class="desk-resize-handle" data-dir="s"></div>
      <div class="desk-resize-handle" data-dir="e"></div>
      <div class="desk-resize-handle" data-dir="w"></div>
      <div class="desk-resize-handle" data-dir="ne"></div>
      <div class="desk-resize-handle" data-dir="nw"></div>
      <div class="desk-resize-handle" data-dir="se"></div>
      <div class="desk-resize-handle" data-dir="sw"></div>`;
    const w = {
      id, app, node,
      iframe: node.querySelector('iframe'),
      loading: node.querySelector('.desk-window-loading'),
      maxBtn: node.querySelector('[data-desk-act="max"]'),
      x: geom.x, y: geom.y, w: geom.w, h: geom.h,
      maximized: !!geom.maximized, minimized: false, z: 0,
    };
    windows.set(id, w);
    el.windows.appendChild(node);
    applyRect(w);
    node.classList.toggle('maximized', w.maximized);
    updateMaxButton(w);
    bindWindowEvents(w);
    focusWindow(id);
    setLoading(w, true);
    setTimeout(() => { if (windows.get(id) === w && w.loading) setLoading(w, false); }, 12000);
  }

  function minimizeWindow(id) {
    const w = windows.get(id);
    if (!w) return;
    w.minimized = true;
    w.node.classList.add('minimized');
    if (activeId === id) {
      activeId = '';
      focusWindow(topVisibleId());
    }
    renderDock();
  }

  function toggleMaximize(id) {
    const w = windows.get(id);
    if (!w) return;
    w.maximized = !w.maximized;
    w.node.classList.toggle('maximized', w.maximized);
    updateMaxButton(w);
    remember(w);
    focusWindow(id);
  }

  function disposeWindow(w) {
    if (!w) return;
    if (w.iframe && w.iframe.contentWindow) {
      try { w.iframe.contentWindow.dispatchEvent(new Event('pagehide')); } catch (_) {}
    }
    w.node.remove();
  }
  function closeWindow(id) {
    const w = windows.get(id);
    if (!w) return;
    remember(w);
    disposeWindow(w);
    windows.delete(id);
    if (activeId === id) {
      activeId = '';
      focusWindow(topVisibleId());
    }
    renderDock();
  }

  function closeAllWindows() {
    for (const w of windows.values()) disposeWindow(w);
    windows.clear();
    activeId = '';
    if (el.windows) el.windows.innerHTML = '';
    renderDock();
  }

  function onViewportResize() {
    if (!isActive()) return;
    for (const w of windows.values()) {
      if (w.maximized) continue;
      const g = normalizeGeom({ x: w.x, y: w.y, w: w.w, h: w.h, maximized: false });
      if (g) { w.x = g.x; w.y = g.y; w.w = g.w; w.h = g.h; applyRect(w); }
    }
  }

  function bindOnce() {
    if (bound) return;
    bound = true;
    el.desktop = document.getElementById('desktop');
    el.host = document.getElementById('desk-host');
    el.clock = document.getElementById('desk-clock');
    el.userChip = document.getElementById('desk-user');
    el.stage = document.getElementById('desk-stage');
    el.windows = document.getElementById('desk-windows');
    el.dock = document.getElementById('desk-dock');
    el.launcher = document.getElementById('desk-launcher');
    el.launcherSearch = document.getElementById('desk-launcher-search');
    el.launcherGrid = document.getElementById('desk-launcher-grid');
    el.themeBtn = document.getElementById('desk-theme-btn');
    el.logoutBtn = document.getElementById('desk-logout-btn');
    if (el.logoutBtn) el.logoutBtn.innerHTML = uiIcon('logout');
    const launchBtn = document.getElementById('desk-launcher-btn');
    if (launchBtn) launchBtn.addEventListener('click', toggleLauncher);
    if (el.dock) el.dock.addEventListener('click', (e) => {
      if (e.target.closest('[data-desk-launcher]')) { toggleLauncher(); return; }
      const btn = e.target.closest('[data-desk-app]');
      if (btn) openApp(btn.dataset.deskApp);
    });
    if (el.launcher) {
      el.launcher.addEventListener('pointerdown', (e) => {
        if (e.target === el.launcher) closeLauncher();
      });
      el.launcherGrid.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-desk-launch-app]');
        if (!btn) return;
        closeLauncher();
        openApp(btn.dataset.deskLaunchApp);
      });
    }
    if (el.launcherSearch) {
      el.launcherSearch.addEventListener('input', () => renderLauncher(el.launcherSearch.value));
      el.launcherSearch.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') { closeLauncher(); return; }
        if (e.key === 'Enter') {
          e.preventDefault();
          const first = el.launcherGrid && el.launcherGrid.querySelector('[data-desk-launch-app]');
          if (first) {
            closeLauncher();
            openApp(first.dataset.deskLaunchApp);
          }
        }
      });
    }
    if (el.themeBtn) el.themeBtn.addEventListener('click', () => {
      if (hooks && typeof hooks.toggleTheme === 'function') hooks.toggleTheme();
    });
    if (el.logoutBtn) el.logoutBtn.addEventListener('click', () => {
      if (hooks && typeof hooks.logout === 'function') hooks.logout();
    });
    document.addEventListener('keydown', (e) => {
      if (!isActive()) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        toggleLauncher();
      } else if (e.key === 'Escape' && launcherOpen) {
        closeLauncher();
      }
    });
    window.addEventListener('resize', onViewportResize);
  }

  function enter(opts = {}) {
    bindOnce();
    hooks = opts.hooks || {};
    userKey = opts.user || 'user';
    layoutCache = loadLayout();
    closeAllWindows();
    if (el.host) el.host.textContent = opts.hostname || location.hostname || 'local host';
    if (el.desktop) el.desktop.hidden = false;
    setUser(opts.user || '');
    setTheme(opts.theme || 'dark');
    startClock();
    renderDock();
    openApp('overview');
  }

  function leave() {
    closeAllWindows();
    closeLauncher();
    stopClock();
    hooks = null;
    zCounter = 20;
    if (el.desktop) el.desktop.hidden = true;
  }

  function isActive() {
    return !!(el.desktop && !el.desktop.hidden);
  }

  window.BloodCPDesktop = {
    apps: APPS,
    enter,
    leave,
    openApp,
    openPage: openApp,
    setTheme,
    isActive,
  };
})();
