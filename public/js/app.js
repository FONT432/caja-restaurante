import * as M from './money.js';
import { store, uuid, sha256Hex } from './store.js';
import { I18N } from './i18n.js';
import { MENU } from './menu.js';
import { ocrReady, startCamera, stopCamera, readOrder, fileToImage } from './scan.js';

const { fmt, fmtSigned, DENOMS } = M;

/* =====================================================================
   Estado de la interfaz
   ===================================================================== */
const LSget = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } };
const LSset = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* */ } };

const S = {
  step: 'loading',
  lang: LSget('caja:lang', 'es'),
  screen: 'register',
  employee: null,
  pin: '',
  authMode: 'login',
  error: '',
  counts: {},          // buffers de conteo por contexto: open, close, move, recount, takeout
  reg: newSale(),
  regMode: 'pos',      // 'pos' | 'close' | 'closeReview'
  takeout: { shift: 'day', sales: '', note: '', replaces: null },
  hist: { range: 'today', type: 'all', emp: 'all', q: '' },
  modal: null,
  menuQ: '',
  menuCat: null,
  lastActivity: Date.now(),
  autoLockMin: LSget('caja:autolock', 10),
};
function newSale() { return { lines: [], total: 0, tendered: {}, customTendered: false, ref: '', breakSugg: null }; }

/* =====================================================================
   Utilidades
   ===================================================================== */
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function t(k, vars) {
  let s = (I18N[S.lang] && I18N[S.lang][k]) ?? I18N.es[k] ?? k;
  if (vars) s = s.replace(/\{(\w+)\}/g, (_, x) => (x in vars ? vars[x] : ''));
  return s;
}
const locale = () => (S.lang === 'en' ? 'en-US' : 'es-US');
const fmtTime = iso => new Date(iso).toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' });
const fmtDate = iso => new Date(iso).toLocaleDateString(locale(), { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
const fmtDT = iso => `${fmtDate(iso)} · ${fmtTime(iso)}`;
const initials = n => String(n || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase();

function toast(msg, kind = 'ok') {
  const el = document.createElement('div');
  el.className = 'toast ' + kind; el.textContent = msg;
  const box = $('toasts');
  box.appendChild(el);
  while (box.children.length > 3) box.firstChild.remove();
  setTimeout(() => el.remove(), kind === 'err' ? 5000 : 2600);
}
function buzz() { try { navigator.vibrate && navigator.vibrate(30); } catch { /* */ } }

const ICON = {
  register: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="9" width="20" height="12" rx="2"/><path d="M6 9V5a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v4"/><path d="M2 14h20"/><path d="M9 6.5h6"/></svg>',
  takeout: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 8h14l-1.5 12a2 2 0 0 1-2 1.8h-7a2 2 0 0 1-2-1.8z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/></svg>',
  history: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v5h5"/><path d="M3.05 13A9 9 0 1 0 6 5.3L3 8"/><path d="M12 7v5l4 2"/></svg>',
  settings: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
  lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>',
  back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 4H8l-7 8 7 8h13a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2z"/><path d="m18 9-6 6M12 9l6 6"/></svg>',
  x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>',
  plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  minus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M5 12h14"/></svg>',
  swap: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m17 3 4 4-4 4"/><path d="M3 7h18"/><path d="m7 21-4-4 4-4"/><path d="M21 17H3"/></svg>',
  close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 11V7a3 3 0 0 1 6 0"/><rect x="3" y="11" width="18" height="10" rx="2"/><path d="M12 15v2"/></svg>',
  sale: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/></svg>',
  in: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M5 12l7 7 7-7"/></svg>',
  out: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M5 12l7-7 7 7"/></svg>',
  print: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9V2h12v7"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg>',
  copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
  download: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/></svg>',
  sun: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
  moon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>',
  cloud: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.5 19H9a7 7 0 1 1 6.7-9h1.8a4.5 4.5 0 1 1 0 9Z"/></svg>',
  device: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="2" width="16" height="20" rx="2"/><path d="M12 18h.01"/></svg>',
};

/* =====================================================================
   Selectores de datos
   ===================================================================== */
const D = () => store.data;
const rid = () => store.restaurant?.id;
const sessionKey = () => 'caja:session:' + rid();
function empName(id) { return D().employees.find(e => e.id === id)?.name || '—'; }
function activeEmployees() { return D().employees.filter(e => e.active !== false); }
function voidedIds() { return new Set(D().voids.map(v => v.transaction_id)); }
function closingFor(sid) { return D().register_closings.find(c => c.session_id === sid); }
function openSessions() {
  const closed = new Set(D().register_closings.map(c => c.session_id));
  return D().register_sessions.filter(s => !closed.has(s.id)).sort((a, b) => a.client_at.localeCompare(b.client_at));
}
function currentSession() {
  const id = LSget(sessionKey(), null);
  return id ? openSessions().find(s => s.id === id) || null : null;
}
function drawerNow() {
  const s = currentSession();
  return s ? M.drawerState(s, D().cash_transactions, voidedIds()) : null;
}
const isManager = () => S.employee?.role === 'manager';

/* =====================================================================
   Componentes
   ===================================================================== */
function money(v, sm = false) {
  const d = DENOMS.find(x => x.v === Number(v));
  const txt = d.kind === 'bill' ? String(v / 100) : String(v);
  return `<span class="money ${d.kind} ${sm ? 'sm' : ''} d-${v}">${txt}</span>`;
}
function chips(counts, lg = false) {
  const parts = [];
  for (const d of DENOMS) {
    const c = counts?.[d.v];
    if (!c) continue;
    parts.push(`<div class="chip ${lg ? 'lg' : ''}">${money(d.v, !lg)}<b>${c}</b><span class="x">× ${d.label}</span></div>`);
  }
  return parts.length ? `<div class="chips">${parts.join('')}</div>` : '';
}
function keypad(scope) {
  const k = (v, label = v, cls = '') => `<button class="key ${cls}" data-act="key" data-scope="${scope}" data-k="${v}">${label}</button>`;
  return `<div class="keypad">${['1','2','3','4','5','6','7','8','9'].map(n => k(n)).join('')}
    ${k('00', '00', 'fn')}${k('0')}${k('back', ICON.back, 'fn')}</div>`;
}

/** Grilla de conteo por denominación. expected: conteo esperado (opcional, muestra referencia). */
function countGrid(ctx, { expected = null, coins = true } = {}) {
  const c = S.counts[ctx] || (S.counts[ctx] = {});
  const row = d => `
    <div class="cg-row ${c[d.v] ? '' : 'zero'}" id="cgr-${ctx}-${d.v}">
      ${money(d.v)}
      <button class="cg-btn" data-act="cnt" data-ctx="${ctx}" data-d="${d.v}" data-delta="-1" aria-label="-">−</button>
      <input class="cg-input" type="text" inputmode="numeric" pattern="[0-9]*" autocomplete="off" maxlength="5"
        data-cnt="${ctx}" data-d="${d.v}" value="${c[d.v] || ''}" placeholder="0" aria-label="${d.label}">
      <button class="cg-btn plus" data-act="cnt" data-ctx="${ctx}" data-d="${d.v}" data-delta="1" aria-label="+">+</button>
      <div class="cg-sub" id="cgs-${ctx}-${d.v}">${fmt(d.v * (c[d.v] || 0))}</div>
      ${expected ? `<div class="exp" id="cge-${ctx}-${d.v}"></div>` : ''}
    </div>`;
  const bills = DENOMS.filter(d => d.kind === 'bill').map(row).join('');
  const coinRows = coins ? DENOMS.filter(d => d.kind === 'coin').map(row).join('') : '';
  return `<div class="count-grid">
      <div class="cg-col"><div class="cg-head">${t('bills')}</div>${bills}</div>
      ${coins ? `<div class="cg-col"><div class="cg-head">${t('coins')}</div>${coinRows}</div>` : ''}
      <div class="cg-total"><span class="label">${t('total_counted')}</span><b id="cgt-${ctx}">${fmt(M.countsTotal(c))}</b></div>
    </div>`;
}
const countHooks = {};
function refreshCount(ctx) {
  const c = S.counts[ctx] || {};
  for (const d of DENOMS) {
    const sub = $(`cgs-${ctx}-${d.v}`);
    if (sub) sub.textContent = fmt(d.v * (c[d.v] || 0));
    const r = $(`cgr-${ctx}-${d.v}`);
    if (r) r.classList.toggle('zero', !c[d.v]);
  }
  const tot = $(`cgt-${ctx}`);
  if (tot) tot.textContent = fmt(M.countsTotal(c));
  countHooks[ctx]?.();
}
function setCount(ctx, d, v, syncInput = true) {
  const c = S.counts[ctx] || (S.counts[ctx] = {});
  v = Math.max(0, Math.min(99999, Math.trunc(Number(v) || 0)));
  if (v) c[d] = v; else delete c[d];
  if (syncInput) {
    const inp = document.querySelector(`input[data-cnt="${ctx}"][data-d="${d}"]`);
    if (inp) inp.value = v || '';
  }
  refreshCount(ctx);
}

/* =====================================================================
   Render raíz
   ===================================================================== */
function render() {
  document.documentElement.lang = S.lang;
  const app = $('app');
  switch (S.step) {
    case 'loading': app.innerHTML = `<div class="center-screen"><img class="logo-full" src="/logo.svg" alt="Taro"></div>`; break;
    case 'error': app.innerHTML = viewFatal(); break;
    case 'setup': app.innerHTML = viewSetup(); break;
    case 'login': app.innerHTML = viewLogin(); break;
    case 'confirm_email': app.innerHTML = viewConfirmEmail(); break;
    case 'restaurant': app.innerHTML = viewCreateRestaurant(); break;
    case 'first_employee': app.innerHTML = viewFirstEmployee(); break;
    case 'lock': app.innerHTML = viewLock(); S.tick?.(); break;
    case 'app': app.innerHTML = viewShell(); renderScreen(); S.tick?.(); break;
  }
  renderModal();
}

function goAfterReady() {
  if (!activeEmployees().length) S.step = 'first_employee';
  else S.step = S.employee ? 'app' : 'lock';
  render();
}

/* ---------------------------- Acceso ---------------------------- */
function authCard(body) {
  return `<div class="center-screen"><div class="auth-card"><img class="logo-full" src="/logo.svg" alt="Taro">${body}
    <div class="row" style="margin-top:18px;justify-content:center">${langSwitch()}</div></div></div>`;
}
function langSwitch() {
  return `<div class="chips-sel">${['es', 'en'].map(l => `<button data-act="lang" data-l="${l}" class="${S.lang === l ? 'on' : ''}">${l.toUpperCase()}</button>`).join('')}</div>`;
}
const errBox = () => (S.error ? `<div class="err-box">${esc(S.error)}</div>` : '');

function viewFatal() {
  return authCard(`<h1>${t('fatal_title')}</h1><p class="lead">${esc(S.error)}</p>
    <button class="btn primary block xl" data-act="reload">${t('retry')}</button>`);
}
function viewSetup() {
  return authCard(`<h1>${t('setup_title')}</h1><p class="lead">${t('setup_lead')}</p>
    <button class="choice" data-act="setup-cloud"><span class="ci">${ICON.cloud}</span><span><b>${t('setup_cloud')}</b><span>${t('setup_cloud_d')}</span></span></button>
    <div id="cloudForm" class="${S.showCloudForm ? '' : 'hidden'}" style="margin:6px 0 14px">
      ${errBox()}
      <div class="field"><label>Supabase URL</label><input id="sbUrl" placeholder="https://xxxx.supabase.co" autocomplete="off"></div>
      <div class="field"><label>Supabase anon key</label><input id="sbKey" placeholder="eyJhbGciOi…" autocomplete="off"></div>
      <button class="btn primary block" data-act="setup-cloud-save">${t('connect')}</button>
    </div>
    <button class="choice" data-act="setup-local"><span class="ci">${ICON.device}</span><span><b>${t('setup_local')}</b><span>${t('setup_local_d')}</span></span></button>`);
}
function viewLogin() {
  const signup = S.authMode === 'signup';
  return authCard(`<h1>${signup ? t('signup_title') : t('login_title')}</h1><p class="lead">${t('login_lead')}</p>
    ${errBox()}
    <form data-form="auth">
      <div class="field"><label>${t('email')}</label><input id="authEmail" type="email" autocomplete="username" required></div>
      <div class="field"><label>${t('password')}</label><input id="authPass" type="password" autocomplete="${signup ? 'new-password' : 'current-password'}" minlength="8" required></div>
      <button class="btn primary block xl" type="submit">${signup ? t('create_account') : t('sign_in')}</button>
    </form>
    <button class="btn ghost block" style="margin-top:10px" data-act="auth-toggle">${signup ? t('have_account') : t('no_account')}</button>
    ${store.config().fromFile ? '' : `<button class="btn ghost block sm" data-act="reset-config">${t('change_connection')}</button>`}`);
}
function viewConfirmEmail() {
  return authCard(`<h1>${t('confirm_title')}</h1><p class="lead">${t('confirm_lead')}</p>
    <button class="btn primary block xl" data-act="to-login">${t('sign_in')}</button>`);
}
function viewCreateRestaurant() {
  return authCard(`<h1>${t('rest_title')}</h1><p class="lead">${t('rest_lead')}</p>${errBox()}
    <form data-form="restaurant">
      <div class="field"><label>${t('rest_name')}</label><input id="restName" maxlength="120" required placeholder="${t('rest_name_ph')}"></div>
      <button class="btn primary block xl" type="submit">${t('continue')}</button>
    </form>`);
}
function viewFirstEmployee() {
  return authCard(`<h1>${t('first_emp_title')}</h1><p class="lead">${t('first_emp_lead')}</p>${errBox()}
    <form data-form="first-employee">
      <div class="field"><label>${t('emp_name')}</label><input id="empName" maxlength="60" required></div>
      <div class="field"><label>${t('pin_new')}</label><input id="empPin" type="password" inputmode="numeric" pattern="[0-9]{4,6}" maxlength="6" required></div>
      <div class="field"><label>${t('pin_repeat')}</label><input id="empPin2" type="password" inputmode="numeric" pattern="[0-9]{4,6}" maxlength="6" required></div>
      <button class="btn primary block xl" type="submit">${t('create_manager')}</button>
    </form>`);
}
function viewLock() {
  return `<div class="center-screen"><div class="pin-wrap">
    <img class="logo-full" src="/logo.svg" alt="Taro">
    <h1>${esc(store.restaurant?.name || '')}</h1>
    <div class="when" id="lockClock"></div>
    <div class="label">${t('enter_pin')}</div>
    <div class="pin-dots" id="pinDots">${pinDots()}</div>
    <div class="pin-msg" id="pinMsg"></div>
    ${keypad('pin').replace('data-k="00"', 'data-k="clear"').replace('>00<', '>' + t('clear_short') + '<')}
    <div class="row" style="justify-content:center;margin-top:18px">${langSwitch()}</div>
  </div></div>`;
}
const pinDots = () => Array.from({ length: Math.max(4, S.pin.length) }, (_, i) => `<i class="${i < S.pin.length ? 'f' : ''}"></i>`).join('');

async function pinKey(k) {
  if (k === 'back') S.pin = S.pin.slice(0, -1);
  else if (k === 'clear') S.pin = '';
  else if (S.pin.length < 6) S.pin += k;
  $('pinDots').innerHTML = pinDots();
  $('pinMsg').textContent = '';
  if (S.pin.length >= 4) {
    const h = await sha256Hex(rid() + ':' + S.pin);
    const emp = activeEmployees().find(e => e.pin_hash === h);
    if (emp) { S.employee = emp; S.pin = ''; S.lastActivity = Date.now(); S.step = 'app'; render(); toast(t('hello', { name: emp.name })); return; }
    if (S.pin.length === 6) {
      $('pinDots').classList.add('shake'); buzz();
      $('pinMsg').textContent = t('pin_wrong');
      setTimeout(() => { S.pin = ''; const el = $('pinDots'); if (el) { el.classList.remove('shake'); el.innerHTML = pinDots(); } }, 380);
    }
  }
}
function lock() { S.employee = null; S.pin = ''; S.modal = null; S.step = 'lock'; render(); }

/* ---------------------------- Shell ---------------------------- */
function viewShell() {
  const nav = [['register', t('nav_register')], ['takeout', t('nav_takeout')], ['history', t('nav_history')], ['settings', t('nav_settings')]];
  return `<div class="shell">
    <nav class="rail">
      <div class="logo"><img class="logo-mark" src="/icon.svg" alt="Taro"></div>
      ${nav.map(([k, l]) => `<button class="rail-btn ${S.screen === k ? 'active' : ''}" data-act="nav" data-s="${k}">${ICON[k]}<span>${l}</span>${k === 'settings' && store.failed.length ? `<span class="badge">${store.failed.length}</span>` : ''}</button>`).join('')}
      <div class="spacer"></div>
    </nav>
    <header class="topbar">
      <div class="title"><b>${esc(store.restaurant?.name || '')}</b><span id="topSub">${screenTitle()}</span></div>
      <span id="syncPill">${syncPill()}</span>
      <div class="emp-chip"><span class="avatar">${esc(initials(S.employee?.name))}</span><span class="nm">${esc(S.employee?.name)}</span>
        <button class="lock" data-act="lock" title="${t('lock')}" aria-label="${t('lock')}">${ICON.lock}</button></div>
      <div class="clock" id="clock"></div>
    </header>
    <main class="main" id="main"><div class="page" id="screen"></div></main>
  </div>`;
}
function screenTitle() {
  return { register: t('nav_register'), takeout: t('takeout_title'), history: t('history_title'), settings: t('nav_settings') }[S.screen];
}
function syncPill() {
  if (store.mode === 'local') return `<span class="pill local"><span class="dot"></span><span class="txt">${t('sync_local')}</span></span>`;
  const pending = store.outbox.length;
  if (store.failed.length) return `<span class="pill err"><span class="dot"></span><span class="txt">${t('sync_error', { n: store.failed.length })}</span></span>`;
  if (!navigator.onLine) return `<span class="pill off"><span class="dot"></span><span class="txt">${t('sync_offline', { n: pending })}</span></span>`;
  if (pending) return `<span class="pill off"><span class="dot"></span><span class="txt">${t('sync_pending', { n: pending })}</span></span>`;
  return `<span class="pill"><span class="dot"></span><span class="txt">${t('sync_ok')}</span></span>`;
}
function renderScreen() {
  const el = $('screen'); if (!el) return;
  ({ register: screenRegister, takeout: screenTakeout, history: screenHistory, settings: screenSettings })[S.screen](el);
  const sub = $('topSub'); if (sub) sub.textContent = screenTitle();
}

/* =====================================================================
   CAJA REGISTRADORA
   ===================================================================== */
function screenRegister(el) {
  const s = currentSession();
  if (!s) return registerOpen(el);
  if (S.regMode === 'close') return registerClose(el, s);
  return registerPOS(el, s);
}

/* ---------- Fondo fijo de cada caja ---------- */
const FLOAT_LABEL = 'Fondo fijo';
const FLOAT_RE = /Fondo fijo:\s*\$?([\d,]+\.\d{2})/i;
function drawersConfig() {
  const r = store.restaurant;
  if (Array.isArray(r?.drawers) && r.drawers.length) return r.drawers;
  return LSget('caja:drawers:' + rid(), []);
}
function configFloat(name) {
  const d = drawersConfig().find(x => norm(x.name) === norm(name));
  return d ? d.float_cents : null;
}
/** Cuánto debe quedar fijo en esta sesión: lo que se anotó al abrir; si no, lo configurado para esa caja. */
function sessionFloat(s) {
  const m = s?.note && String(s.note).match(FLOAT_RE);
  if (m) return M.parseMoney(m[1]);
  return s ? configFloat(s.drawer_name) : null;
}
function readFloat(id) {
  const v = ($(id)?.value || '').trim();
  if (!v) return null;
  const c = M.parseMoney(v);
  return c == null || c < 0 ? null : c;
}
/** Dibujo de "saca esto / deja esto" para dejar la caja con su fondo fijo. */
function floatPlanHTML(plan, float) {
  if (!plan) return '';
  let body;
  if (plan.short) body = `<div class="kid-msg">${t('fp_short', { amount: `<b>${fmt(plan.short)}</b>` })}</div>`;
  else if (!plan.ok) body = `<div class="kid-msg">${t('fp_cant')}</div>`;
  else body = `
    <div class="fp-step"><span class="step-n">1</span><div class="grow"><div class="kid-msg">${plan.withdrawCents ? t('fp_take', { amount: `<b>${fmt(plan.withdrawCents)}</b>` }) : t('fp_nothing')}</div>${plan.withdrawCents ? giveSteps(plan.withdraw) : ''}</div></div>
    <div class="fp-step"><span class="step-n">2</span><div class="grow"><div class="kid-msg">${t('fp_keep', { amount: `<b>${fmt(float)}</b>` })}</div>${giveSteps(plan.keep, false, { verb: t('leave'), count: false })}</div></div>`;
  return `<div class="float-box"><div class="label accent">${t('fp_title', { amount: fmt(float) })}</div>${body}</div>`;
}

/* ---------- Apertura ---------- */
function registerOpen(el) {
  const others = openSessions();
  const openName = LSget('caja:drawerName', t('drawer_default'));
  const openFloat = configFloat(openName) ?? LSget('caja:float:' + openName, null);
  const last = [...D().register_sessions].sort((a, b) => b.client_at.localeCompare(a.client_at))[0];
  el.innerHTML = `
    ${others.length ? `<div class="panel"><div class="panel-head"><div><div class="label accent">${t('open_drawers')}</div><div class="muted small">${t('open_drawers_d')}</div></div></div>
      <div class="stack">${others.map(s => `<div class="row between" style="padding:6px 0;border-bottom:1px solid var(--border)">
        <div><b>${esc(s.drawer_name)}</b><div class="muted small">${t('opened_by', { name: esc(empName(s.opened_by)), when: fmtDT(s.client_at) })}</div></div>
        <button class="btn outline" data-act="join-session" data-id="${s.id}">${t('continue_drawer')}</button></div>`).join('')}</div></div>` : ''}
    <div class="panel">
      <div class="panel-head">
        <div><div class="h2">${t('open_title')}</div><div class="muted">${t('open_lead')}</div></div>
        <div class="row wrap">
          ${last ? `<button class="btn" data-act="open-fill-last">${t('use_last_float')} · ${fmt(last.opening_cents)}</button>` : ''}
          <button class="btn ghost" data-act="count-clear" data-ctx="open">${t('clear')}</button>
        </div>
      </div>
      ${drawersConfig().length ? `<div class="chips-sel" style="margin-bottom:12px">${drawersConfig().map(d => `<button data-act="pick-drawer" data-name="${esc(d.name)}" data-float="${d.float_cents}">${esc(d.name)} · ${fmt(d.float_cents)}</button>`).join('')}</div>` : ''}
      <div class="row wrap" style="gap:14px;align-items:flex-start">
        <div class="field" style="flex:1 1 220px;max-width:320px"><label>${t('drawer_name')}</label><input id="drawerName" maxlength="40" value="${esc(openName)}"></div>
        <div class="field" style="flex:1 1 220px;max-width:300px"><label>${t('fixed_float')}</label><input id="drawerFloat" inputmode="decimal" autocomplete="off" placeholder="$0.00" value="${openFloat == null ? '' : (openFloat / 100).toFixed(2)}"><div class="muted small" style="margin-top:4px">${t('fixed_float_d')}</div></div>
      </div>
      <div class="kid-msg" id="openFloatMsg" style="margin:0 0 12px"></div>
      ${countGrid('open')}
      <button class="btn primary block xl" style="margin-top:16px" data-act="open-session" id="openBtn">${t('open_btn')}</button>
    </div>`;
  countHooks.open = () => {
    const total = M.countsTotal(S.counts.open || {});
    const b = $('openBtn'); if (b) b.textContent = `${t('open_btn')} · ${fmt(total)}`;
    const msg = $('openFloatMsg'); if (!msg) return;
    const f = readFloat('drawerFloat');
    msg.innerHTML = f == null ? '' : total === f ? `<span class="ok-t">${t('float_exact', { amount: fmt(f) })}</span>`
      : total < f ? t('float_missing', { amount: `<b>${fmt(f - total)}</b>`, float: fmt(f) }) : t('float_extra', { amount: `<b>${fmt(total - f)}</b>`, float: fmt(f) });
  };
  countHooks.open();
}
function openSession() {
  const counts = M.normCounts(S.counts.open);
  const total = M.countsTotal(counts);
  const name = ($('drawerName')?.value || '').trim() || t('drawer_default');
  const go = () => {
    LSset('caja:drawerName', name);
    const f = readFloat('drawerFloat');
    if (f != null) LSset('caja:float:' + name, f);
    const s = store.insert('register_sessions', { drawer_name: name, opened_by: S.employee.id, opening_counts: counts, opening_cents: total, note: f != null ? `${FLOAT_LABEL}: ${fmt(f)}` : null });
    LSset(sessionKey(), s.id);
    S.counts.open = {}; S.reg = newSale(); S.regMode = 'pos';
    toast(t('opened_ok', { amount: fmt(total) }));
    renderScreen();
  };
  if (total === 0) return confirmModal(t('open_zero_q'), t('open_zero_d'), go);
  go();
}

/* ---------- Cobro (POS) con menú ---------- */
const ICON_SEARCH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>';
const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const MENU_INDEX = MENU.flatMap(c => c.items.map(i => ({ ...i, cat: c.id, catLabel: c.label, hay: norm(`${i.name} ${i.desc} ${c.label} ${i.group}`) })));
const taxBps = () => store.restaurant?.tax_bps || 0;

function regTotals() {
  const o = S.reg.taxOverride;
  if (o == null) return M.orderTotals(S.reg.lines, taxBps());
  const b = M.orderTotals(S.reg.lines, 0);           // impuesto tal cual lo cobró Toast
  return { ...b, tax: o, total: b.subtotal + o };
}

function registerPOS(el, s) {
  el.innerHTML = `
  <div class="drawer-bar" id="drawerBar"></div>
  <div class="pos2">
    <section class="panel menu-panel">
      <div class="search">${ICON_SEARCH}
        <input id="menuQ" type="search" autocomplete="off" placeholder="${t('menu_search_ph')}" value="${esc(S.menuQ || '')}">
        <button class="x-btn sm ${S.menuQ ? '' : 'hidden'}" id="menuQx" data-act="menu-q-clear" aria-label="${t('clear')}">${ICON.x}</button>
      </div>
      <div class="cat-chips" id="catChips">
        ${MENU.map(c => `<button data-act="menu-cat" data-v="${c.id}" class="${S.menuCat === c.id ? 'on' : ''}">${esc(c.label)}</button>`).join('')}
      </div>
      <div class="menu-grid" id="menuGrid"></div>
    </section>

    <section class="panel pay-panel">
      <div class="row between">
        <div class="label accent">${t('order')}</div>
        <div class="row" style="gap:6px">
          <button class="btn sm scan-btn" data-act="scan-open">${ICON_CAM}${t('scan_btn')}</button>
          <button class="btn sm" data-act="amount-modal" data-purpose="manual">${ICON.plus}${t('other_amount')}</button>
          <button class="btn sm ghost" data-act="pos-clear">${t('new_sale')}</button>
        </div>
      </div>
      <input id="posRef" maxlength="60" placeholder="${t('ref_ph')}" value="${esc(S.reg.ref)}" autocomplete="off" style="margin:8px 0">
      <div class="ticket" id="ticket"></div>
      <div class="totals" id="totals"></div>

      <div class="step-title"><span class="step-n">2</span>${t('how_pays')}</div>
      <div class="quick" id="quick"></div>
      <div class="row between" style="margin:10px 0 6px"><div class="label">${t('tap_bills')}</div>
        <div class="row" style="gap:6px"><button class="btn ghost sm" data-act="amount-modal" data-purpose="tendered">${t('type_amount')}</button>
        <button class="btn ghost sm" data-act="tend-clear">${t('clear')}</button></div></div>
      <div class="tap-grid">${DENOMS.map(d => `<button class="tap ${d.kind}" data-act="tap" data-d="${d.v}">${d.label}<span class="n hidden" id="tapn-${d.v}"></span></button>`).join('')}</div>
      <div class="received-line" id="receivedLine"></div>

      <div class="step-title"><span class="step-n">3</span>${t('give_back_title')}</div>
      <div class="change-box" id="changeBox"></div>
      <button class="btn primary block xl" id="chargeBtn" data-act="charge"></button>
    </section>
  </div>`;
  renderMenuGrid();
  refreshPOS();
}

function renderMenuGrid() {
  const grid = $('menuGrid'); if (!grid) return;
  const q = norm(S.menuQ || '').trim();
  let list;
  if (q) {
    const words = q.split(/\s+/);
    list = MENU_INDEX.filter(i => words.every(w => i.hay.includes(w))).slice(0, 120);
  } else {
    const cat = S.menuCat || MENU[0].id;
    list = MENU_INDEX.filter(i => i.cat === cat);
  }
  document.querySelectorAll('#catChips button').forEach(b => b.classList.toggle('on', !q && b.dataset.v === (S.menuCat || MENU[0].id)));
  const qty = Object.fromEntries(S.reg.lines.map(l => [l.id, l.qty]));
  let html = '', lastGroup = null;
  for (const i of list) {
    if (!q && i.group && i.group !== lastGroup) { html += `<div class="menu-group">${esc(i.group)}</div>`; lastGroup = i.group; }
    html += `<button class="menu-item ${qty[i.id] ? 'in' : ''}" data-act="menu-add" data-id="${i.id}">
      <span class="mi-name">${esc(i.name)}</span>
      ${q ? `<span class="mi-cat">${esc(i.catLabel)}</span>` : ''}
      <span class="mi-price">${i.price_cents == null ? t('ask_price') : fmt(i.price_cents)}</span>
      ${qty[i.id] ? `<span class="mi-qty">${qty[i.id]}</span>` : ''}
    </button>`;
  }
  grid.innerHTML = html || `<div class="empty" style="grid-column:1/-1">${t('menu_no_results', { q: esc(S.menuQ) })}</div>`;
}

function addLine(item, price) {
  const R = S.reg;
  R.taxOverride = null;
  const line = R.lines.find(l => l.id === item.id && l.price_cents === price);
  if (line) line.qty++;
  else R.lines.push({ id: item.id, name: item.name, price_cents: price, qty: 1 });
  buzz();
  onOrderChanged();
}
function onOrderChanged() {
  // si cambia la cuenta, lo recibido ya no aplica
  S.reg.total = regTotals().total;
  renderMenuGrid();
  refreshPOS();
}

function posState() {
  const st = drawerNow();
  const r = M.cashSale(S.reg.total, S.reg.tendered, st.counts);
  return { st, r };
}

function refreshPOS() {
  if (!$('ticket')) return;
  const R = S.reg;
  const tot = regTotals();
  R.total = tot.total;
  const { st, r } = posState();

  // Cuenta
  $('ticket').innerHTML = R.lines.length
    ? R.lines.map((l, idx) => `<div class="tline">
        <div class="tl-name">${esc(l.name)}<span class="dim small"> · ${fmt(l.price_cents)}</span></div>
        <div class="tl-qty">
          <button class="qbtn" data-act="line-qty" data-i="${idx}" data-delta="-1" aria-label="-">−</button>
          <b>${l.qty}</b>
          <button class="qbtn plus" data-act="line-qty" data-i="${idx}" data-delta="1" aria-label="+">+</button>
        </div>
        <div class="tl-sum">${fmt(l.price_cents * l.qty)}</div>
      </div>`).join('')
    : `<div class="ticket-empty"><span class="step-n">1</span><div>${t('tap_menu_hint')}<br><button class="link-btn" data-act="scan-open">${t('scan_or')}</button></div></div>`;
  $('totals').innerHTML = `
    ${tot.tax ? `<div class="trow"><span>${t('subtotal')}</span><b>${fmt(tot.subtotal)}</b></div>
    <div class="trow"><span>${t('tax')} (${S.reg.taxOverride != null ? 'Toast' : (taxBps() / 100).toFixed(2).replace(/\.?0+$/, '') + '%'})</span><b>${fmt(tot.tax)}</b></div>` : ''}
    <div class="trow big"><span>${t('total_due')}${tot.count ? ` <span class="dim small">· ${t(tot.count === 1 ? 'n_item' : 'n_items', { n: tot.count })}</span>` : ''}</span><b>${fmt(tot.total)}</b></div>`;

  // Pago rápido
  const sugg = M.tenderSuggestions(R.total);
  $('quick').innerHTML = sugg.length
    ? sugg.map((v, i) => `<button class="btn ${i === 0 ? 'exact' : ''}" data-act="quick" data-v="${v}"><small>${i === 0 ? t('exact') : t('pays_with')}</small>${fmt(v)}</button>`).join('')
    : `<div class="muted small" style="grid-column:1/-1;padding:8px 0">${t('enter_total_first')}</div>`;
  for (const d of DENOMS) {
    const n = $('tapn-' + d.v); const c = R.tendered[d.v] || 0;
    n.textContent = c; n.classList.toggle('hidden', !c);
  }
  $('receivedLine').innerHTML = r.tendered ? `${t('received')}: <b>${fmt(r.tendered)}</b>${R.customTendered ? ` <span class="dim small">(${t('typed')})</span>` : ''}` : '';

  // Cambio
  const box = $('changeBox'); const btn = $('chargeBtn');
  box.className = 'change-box';
  btn.disabled = true; btn.textContent = t('charge');
  S.reg.breakSugg = null;
  if (r.status === 'empty') {
    box.innerHTML = `<div class="kid-msg">${t('kid_wait_order')}</div>`;
  } else if (r.status === 'insufficient') {
    box.innerHTML = r.tendered
      ? `<div class="label">${t('missing')}</div><div class="big">${fmt(r.due)}</div><div class="kid-msg">${t('kid_missing', { amount: fmt(r.due) })}</div>`
      : `<div class="kid-msg">${t('kid_choose_tender', { total: fmt(R.total) })}</div>`;
  } else if (r.status === 'no_change') {
    box.classList.add('bad');
    const sg = M.suggestBreak(r.change, st.counts, R.tendered);
    S.reg.breakSugg = sg;
    box.innerHTML = `<div class="label danger-t">${t('kid_no_change_title')}</div>
      <div class="kid-msg">${t('kid_no_change', { amount: fmt(r.change) })}</div>
      ${sg ? breakSteps(sg) : `<div class="kid-msg"><b>${t('kid_no_break')}</b></div>`}`;
  } else {
    box.classList.add('ok');
    box.innerHTML = r.change
      ? `<div class="label accent">${t('give_change')}</div><div class="big">${fmt(r.change)}</div>${giveSteps(r.changeCounts, true)}`
      : `<div class="label ok-t">${t('exact_paid')}</div><div class="kid-msg">${t('no_change_needed')}</div>`;
    btn.disabled = false;
    btn.textContent = `${t('charge')} ${fmt(R.total)} · Enter`;
  }
  refreshDrawerMini(st);
}

/* --- Gráficos del dinero, para que cualquiera lo entienda --- */
function moneyName(v, n = 1) {
  const d = DENOMS.find(x => x.v === Number(v));
  return t(d.kind === 'bill' ? (n === 1 ? 'bill_one' : 'bill_many') : (n === 1 ? 'coin_one' : 'coin_many'), { label: d.label, n, nick: t('nick_' + v) });
}
function bigMoney(v) {
  const d = DENOMS.find(x => x.v === Number(v));
  if (d.kind === 'bill') return `<span class="bigbill d-${v}"><i>${v / 100}</i><b>$${v / 100}</b><em>${v / 100}</em></span>`;
  return `<span class="bigcoin c-${v}">${v}¢</span>`;
}
function moneyPile(v, n) {
  const show = Math.min(n, DENOMS.find(x => x.v === Number(v)).kind === 'bill' ? 3 : 4);
  return `<span class="pile-pics">${Array.from({ length: show }, () => bigMoney(v)).join('')}${n > show ? `<span class="more">+${n - show}</span>` : ''}</span>`;
}
/** Instrucciones paso a paso: "Toma 1 billete de $5" con dibujo. */
function giveSteps(counts, compact = false, { verb = t('take'), count: showCount = true } = {}) {
  const rows = DENOMS.filter(d => counts?.[d.v]).map((d, i) => `
    <div class="give-row ${compact ? 'compact' : ''}">
      <span class="give-n">${i + 1}</span>
      ${moneyPile(d.v, counts[d.v])}
      <span class="give-txt">${verb} <b>${moneyName(d.v, counts[d.v])}</b></span>
    </div>`).join('');
  const steps = M.countUpSteps(counts);
  const count = showCount && steps.length > 1 ? `<div class="count-up"><span class="label">${t('count_aloud')}</span>
    ${steps.map((s, i) => `<span class="cu ${i === steps.length - 1 ? 'last' : ''}">${fmt(s.acc)}</span>`).join('<span class="cu-arrow">→</span>')}
    <span class="cu-ok">✓</span></div>` : '';
  return `<div class="give-list">${rows}</div>${count}`;
}
/** Instrucciones para cambiar un billete y poder dar el cambio exacto. */
function breakSteps(sg) {
  const intoTxt = DENOMS.filter(d => sg.into[d.v]).map(d => `<b>${moneyName(d.v, sg.into[d.v])}</b>`).join(` ${t('and')} `);
  return `<div class="break-box">
    <div class="label accent">${t('kid_do_this')}</div>
    <div class="break-step"><span class="give-n">1</span>${moneyPile(sg.give, 1)}<span>${t('kid_break_take', { what: `<b>${moneyName(sg.give, 1)}</b>` })}</span></div>
    <div class="break-step"><span class="give-n">2</span><span class="arrow-big">⇄</span><span>${t('kid_break_swap', { into: intoTxt })}</span></div>
    <div class="break-pics">${DENOMS.filter(d => sg.into[d.v]).map(d => moneyPile(d.v, sg.into[d.v])).join('')}</div>
    <div class="break-step"><span class="give-n">3</span><span>${t('kid_break_done')}</span></div>
    <button class="btn primary block" data-act="break-done">${t('break_done_btn')}</button>
  </div>`;
}
function applyBreak() {
  const sg = S.reg.breakSugg; const s = currentSession();
  if (!sg || !s) return;
  store.insert('cash_transactions', {
    session_id: s.id, employee_id: S.employee.id, kind: 'adjust', amount_cents: 0,
    in_counts: M.normCounts(sg.into), out_counts: { [sg.give]: 1 },
    in_cents: M.countsTotal(sg.into), out_cents: sg.give,
    reference: null, reason: t('r_break', { from: moneyName(sg.give, 1) }), note: null,
  });
  toast(t('break_ok'));
  refreshPOS();
}

function refreshDrawerMini(st = drawerNow()) {
  const el = $('drawerBar'); if (!el || !st) return;
  const s = currentSession();
  el.innerHTML = `
    <div class="db-main"><span class="label accent">${esc(s.drawer_name)}</span>
      <span class="db-amt">${fmt(st.expected)}</span><span class="muted small">${t('expected_in_drawer')}</span></div>
    ${sessionFloat(s) != null ? `<div class="db-stat"><span class="muted small">${t('fixed_float_short')}</span><b>${fmt(sessionFloat(s))}</b></div>` : ''}
    <div class="db-stat"><span class="muted small">${t('cash_sales')}</span><b class="accent-t">${fmt(st.sales)}</b><span class="dim small">${t('n_sales', { n: st.salesCount })}</span></div>
    ${!st.consistent ? `<div class="err-box" style="margin:0">${t('inconsistent')}</div>` : ''}
    <div class="db-actions">
      <button class="btn sm" data-act="show-inventory">${t('see_bills')}</button>
      <button class="btn sm" data-act="move" data-kind="paid_in">${ICON.in}${t('paid_in')}</button>
      <button class="btn sm" data-act="move" data-kind="paid_out">${ICON.out}${t('paid_out')}</button>
      <button class="btn sm" data-act="recount">${ICON.swap}${t('recount')}</button>
      <button class="btn sm outline" data-act="start-close">${ICON.close}${t('close_drawer')}</button>
    </div>`;
}

/** Lleva la vista a las instrucciones del cambio (para no tener que bajar a buscarlas). */
function showChange() {
  const box = $('changeBox'); if (!box) return;
  const r = box.getBoundingClientRect();
  if (r.bottom > innerHeight || r.top < 0) box.scrollIntoView({ behavior: 'smooth', block: 'center' });
}
function quickPay(v) {
  S.reg.tendered = M.naturalCounts(v);
  S.reg.customTendered = false;
  const { r } = posState();
  if (r.status === 'ok') return completeSale();   // un toque = venta completa (estilo POS)
  refreshPOS();
  showChange();
}
function tapBill(d) {
  const R = S.reg;
  if (R.customTendered) { R.tendered = {}; R.customTendered = false; }
  R.tendered[d] = (R.tendered[d] || 0) + 1;
  refreshPOS();
  showChange();
}
function completeSale() {
  const s = currentSession(); if (!s) return;
  const { r } = posState();
  if (r.status !== 'ok') { buzz(); return; }
  const R = S.reg;
  R.ref = ($('posRef')?.value || '').trim();
  const tot = regTotals();
  const items = R.lines.length ? R.lines.map(l => ({ n: l.name, p: l.price_cents, q: l.qty })) : null;
  const tx = store.insert('cash_transactions', {
    session_id: s.id, employee_id: S.employee.id, kind: 'sale',
    amount_cents: R.total,
    in_counts: M.normCounts(R.tendered), out_counts: M.normCounts(r.changeCounts),
    in_cents: r.tendered, out_cents: r.change,
    reference: R.ref || null, reason: null, note: R.fromToast ? 'Escaneado de Toast' : null,
    items, subtotal_cents: items ? tot.subtotal : null, tax_cents: items ? tot.tax : null,
  });
  S.reg = newSale();
  S.modal = { type: 'done', tx, change: r.change, changeCounts: r.changeCounts, tendered: r.tendered };
  renderModal();
  renderMenuGrid();
  refreshPOS();
  const ref = $('posRef'); if (ref) ref.value = '';
}

/* --- Escanear la pantalla de Toast con la cámara --- */
const ICON_CAM = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13.5" r="3.6"/></svg>';
const ICON_IMG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/></svg>';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let scanStream = null, scanRun = 0;
function setScanStatus(msg, bad = false) {
  if (S.modal?.type === 'scan') S.modal.status = msg;
  const el = $('scanStatus'); if (el) { el.textContent = msg; el.classList.toggle('bad', bad); }
}
function scanClose() { scanRun++; stopCamera(scanStream); scanStream = null; }
async function scanOpen() {
  scanClose();
  const run = scanRun;
  S.modal = { type: 'scan', status: t('scan_starting') };
  renderModal();
  const ready = ocrReady();
  try {
    scanStream = await startCamera($('scanVideo'));
    if (run !== scanRun) return stopCamera(scanStream);
  } catch (e) {
    $('scanVideoWrap')?.classList.add('off');
    return setScanStatus(e?.name === 'NotAllowedError' ? t('scan_denied') : t('scan_no_camera'), true);
  }
  setScanStatus(t('scan_loading'));
  try { await ready; } catch { return setScanStatus(t('scan_error'), true); }
  setScanStatus(t('scan_point'));
  let lastSig = null;
  while (run === scanRun && S.modal?.type === 'scan') {
    const v = $('scanVideo');
    if (!v || v.readyState < 2) { await sleep(300); continue; }
    try {
      const force = S.modal.force; S.modal.force = false;
      const r = await readOrder(v, MENU_INDEX, { taxBps: taxBps() });
      if (run !== scanRun || S.modal?.type !== 'scan') return;
      const found = r.lines.length || r.total_cents;
      const sig = r.lines.map(l => `${l.name}${l.qty}${l.unit_cents}`).join('|') + '#' + r.total_cents;
      if (found && (force || r.agrees === true || sig === lastSig)) { buzz(); return scanFound(r); }
      if (force && !found) setScanStatus(t('scan_nothing'), true);
      else setScanStatus(found ? t('scan_seeing', { n: r.lines.length }) : t('scan_point'));
      lastSig = found ? sig : null;
    } catch { setScanStatus(t('scan_error'), true); await sleep(1200); }
    await sleep(200);
  }
}
async function scanFromFile(file) {
  scanClose();
  setScanStatus(t('scan_reading'));
  try {
    const img = await fileToImage(file);
    const r = await readOrder(img, MENU_INDEX, { taxBps: taxBps() });
    if (!r.lines.length && !r.total_cents) return setScanStatus(t('scan_nothing'), true);
    scanFound(r);
  } catch { setScanStatus(t('scan_error'), true); }
}
function scanFound(r) {
  scanClose();
  S.modal = { type: 'scanReview', r, lines: r.lines.map(l => ({ ...l, name: l.unnamed ? t('scan_unnamed') : l.name })), useTax: r.tax_cents != null };
  renderModal();
}
function scanAdd(totalOnly) {
  const m = S.modal; const R = S.reg;
  const before = M.orderTotals(R.lines, taxBps());
  let n = 0;
  if (totalOnly) {
    R.lines.push({ id: 'toast-total', name: t('toast_total_line'), price_cents: m.r.total_cents, qty: 1 }); n = 1;
    R.taxOverride = R.lines.length > 1 ? before.tax : 0;
  } else {
    for (const l of m.lines.filter(x => x.qty > 0)) {
      const id = l.id || 'toast-' + norm(l.name).replace(/[^a-z0-9]+/g, '-');
      const ex = R.lines.find(x => x.id === id && x.price_cents === l.unit_cents);
      if (ex) ex.qty += l.qty; else R.lines.push({ id, name: l.name, price_cents: l.unit_cents, qty: l.qty });
      n += l.qty;
    }
    const sub = m.lines.reduce((a, l) => a + l.unit_cents * l.qty, 0);
    const typed = M.parseMoney($('scanToastTotal')?.value || '');
    let toastTax = null;
    if (typed != null && typed > 0) {                       // el cajero escribió el total del botón Pay
      if (typed < sub || typed - sub > sub * 0.3) return toast(t('scan_total_bad', { total: fmt(typed), sub: fmt(sub) }), 'warn');
      toastTax = typed - sub;
    } else if (m.useTax && m.r.tax_cents != null) {
      toastTax = m.r.tax_inferred ? m.r.total_cents - sub : m.r.tax_cents;   // impuesto = total de Toast − platos
      if (toastTax < 0) toastTax = null;
    }
    R.taxOverride = toastTax != null ? before.tax + toastTax : null;
  }
  R.fromToast = true;
  S.modal = null; renderModal();
  onOrderChanged();
  toast(t('scan_added', { n }));
  $('quick')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

/* --- Teclado en ventana: monto manual, precio de un plato o lo recibido --- */
function amountModal(purpose, item = null) {
  S.modal = { type: 'amount', purpose, item, typed: 0 };
  renderModal();
}
function amountKey(k) {
  const m = S.modal;
  if (k === 'back') m.typed = Math.floor(m.typed / 10);
  else { const next = Number(String(m.typed) + k); if (next <= 9999999) m.typed = next; }
  const el = $('amountV'); if (el) el.textContent = fmt(m.typed);
}
function amountOk() {
  const m = S.modal; const v = m.typed;
  if (!v) return toast(t('enter_amount_short'), 'warn');
  S.modal = null; renderModal();
  if (m.purpose === 'tendered') { S.reg.tendered = M.naturalCounts(v); S.reg.customTendered = true; refreshPOS(); showChange(); }
  else if (m.purpose === 'price') addLine(m.item, v);
  else addLine({ id: 'manual-' + v, name: t('manual_line') }, v);
}

/* ---------- Entradas / salidas ---------- */
function moveModal(kind) {
  S.counts.move = {};
  S.modal = { type: 'move', kind, reason: '' };
  renderModal();
}
function saveMove() {
  const m = S.modal; const s = currentSession();
  const counts = M.normCounts(S.counts.move);
  const amount = M.countsTotal(counts);
  const reason = ($('moveReason')?.value || m.reason || '').trim();
  if (!amount) return toast(t('enter_amount'), 'warn');
  if (!reason) return toast(t('reason_required'), 'warn');
  if (m.kind === 'paid_out') {
    const st = drawerNow();
    const lacking = DENOMS.filter(d => (counts[d.v] || 0) > (st.counts[d.v] || 0));
    if (lacking.length) return toast(t('not_in_drawer', { list: lacking.map(d => d.label).join(', ') }), 'err');
  }
  store.insert('cash_transactions', {
    session_id: s.id, employee_id: S.employee.id, kind: m.kind, amount_cents: amount,
    in_counts: m.kind === 'paid_in' ? counts : {}, out_counts: m.kind === 'paid_out' ? counts : {},
    in_cents: m.kind === 'paid_in' ? amount : 0, out_cents: m.kind === 'paid_out' ? amount : 0,
    reference: null, reason, note: null,
  });
  S.modal = null; renderModal(); refreshPOS();
  toast(t(m.kind === 'paid_in' ? 'paid_in_ok' : 'paid_out_ok', { amount: fmt(amount) }));
}

/* ---------- Recuento / cambio de billetes ---------- */
function recountModal() {
  S.counts.recount = { ...drawerNow().counts };
  for (const k of Object.keys(S.counts.recount)) if (S.counts.recount[k] < 0) delete S.counts.recount[k];
  S.modal = { type: 'recount' };
  renderModal();
}
function saveRecount() {
  const st = drawerNow(); const s = currentSession();
  const counted = M.normCounts(S.counts.recount);
  const d = M.recountDelta(st.counts, counted);
  const reason = ($('recountReason')?.value || '').trim();
  if (!Object.keys(d.in_counts).length && !Object.keys(d.out_counts).length) { S.modal = null; renderModal(); return toast(t('recount_same')); }
  if (!reason) return toast(t('reason_required'), 'warn');
  store.insert('cash_transactions', {
    session_id: s.id, employee_id: S.employee.id, kind: 'adjust', amount_cents: d.amount,
    in_counts: d.in_counts, out_counts: d.out_counts,
    in_cents: M.countsTotal(d.in_counts), out_cents: M.countsTotal(d.out_counts),
    reference: null, reason, note: null,
  });
  S.modal = null; renderModal(); refreshPOS();
  toast(d.amount === 0 ? t('recount_ok_zero') : t('recount_ok', { amount: fmtSigned(d.amount) }), d.amount === 0 ? 'ok' : 'warn');
}

/* ---------- Cierre de caja (conteo a ciegas) ---------- */
function registerClose(el, s) {
  el.innerHTML = `<div class="panel">
    <div class="panel-head">
      <div><div class="h2">${t('close_title')} · ${esc(s.drawer_name)}</div><div class="muted">${t('close_lead')}</div></div>
      <div class="row"><button class="btn ghost" data-act="cancel-close">${t('cancel')}</button></div>
    </div>
    ${countGrid('close')}
    <div class="field" style="margin-top:14px;max-width:300px"><label>${t('fixed_float')}</label><input id="closeFloat" inputmode="decimal" autocomplete="off" placeholder="$0.00" value="${sessionFloat(s) == null ? '' : (sessionFloat(s) / 100).toFixed(2)}"><div class="muted small" style="margin-top:4px">${t('fixed_float_close_d')}</div></div>
    <div class="field" style="margin-top:14px"><label>${t('note_optional')}</label><textarea id="closeNote" rows="2" maxlength="500"></textarea></div>
    <button class="btn primary block xl" data-act="close-review">${t('close_review')}</button>
  </div>`;
}
function closeReviewModal() {
  const s = currentSession(); const st = drawerNow();
  const counted = M.normCounts(S.counts.close);
  const countedCents = M.countsTotal(counted);
  const float = readFloat('closeFloat');
  const plan = float != null ? M.floatPlan(counted, float) : null;
  S.modal = { type: 'closeReview', s, st, counted, countedCents, variance: countedCents - st.expected, note: ($('closeNote')?.value || '').trim(), float, plan };
  renderModal();
}
function confirmClose() {
  const m = S.modal;
  const c = store.insert('register_closings', {
    session_id: m.s.id, employee_id: S.employee.id, counted_counts: m.counted, counted_cents: m.countedCents,
    expected_cents: m.st.expected, variance_cents: m.variance, sales_cents: m.st.sales, sales_count: m.st.salesCount,
    note: [m.note, m.plan?.ok ? `${FLOAT_LABEL}: ${fmt(m.float)} · Retirar: ${fmt(m.plan.withdrawCents)}` : null].filter(Boolean).join(' · ') || null,
  });
  localStorage.removeItem(sessionKey());
  S.counts.close = {}; S.regMode = 'pos';
  S.modal = { type: 'closingReport', closing: c, plan: m.plan, float: m.float };
  renderScreen(); renderModal();
}

/* =====================================================================
   CIERRE DE TAKE OUT
   ===================================================================== */
function takeoutCalc() {
  const sales = M.parseMoney(S.takeout.sales) ?? 0;
  return M.takeoutClose({ counts: S.counts.takeout || {}, salesCents: sales, floatCents: store.restaurant.takeout_float_cents ?? 10000, shift: S.takeout.shift });
}
function screenTakeout(el) {
  const T = S.takeout;
  const float = store.restaurant.takeout_float_cents ?? 10000;
  el.innerHTML = `
    ${T.replaces ? `<div class="info-box" style="margin-bottom:14px">${t('editing_close', { when: fmtDT(D().takeout_closes.find(x => x.id === T.replaces)?.client_at || new Date().toISOString()) })}
      <button class="btn sm ghost" data-act="to-cancel-edit">${t('cancel')}</button></div>` : ''}
    <div class="grid-2" style="margin-bottom:14px">
      <div class="panel">
        <div class="label" style="margin-bottom:10px">${t('shift')}</div>
        <div class="seg">
          <button class="${T.shift === 'day' ? 'on' : ''}" data-act="to-shift" data-v="day">${ICON.sun}${t('shift_day')}</button>
          <button class="${T.shift === 'night' ? 'on' : ''}" data-act="to-shift" data-v="night">${ICON.moon}${t('shift_night')}</button>
        </div>
        <div class="muted small" style="margin-top:10px">${T.shift === 'night' ? t('shift_night_d') : t('shift_day_d')}</div>
      </div>
      <div class="panel">
        <div class="label accent" style="margin-bottom:10px">${t('to_sales')}</div>
        <input id="toSales" inputmode="decimal" autocomplete="off" placeholder="$0.00" value="${esc(T.sales)}" style="font-size:30px;font-weight:900;color:var(--accent);padding:10px 14px">
        <div class="muted small" style="margin-top:8px">${t('to_sales_d')} · ${t('float_is', { amount: fmt(float) })}</div>
      </div>
    </div>
    <div class="tiles" id="toTiles" style="margin-bottom:14px"></div>
    <div class="grid-2" style="align-items:start">
      <div class="panel">
        <div class="panel-head"><div class="label">${t('to_count')}</div><button class="btn ghost sm" data-act="count-clear" data-ctx="takeout">${t('clear')}</button></div>
        ${countGrid('takeout')}
      </div>
      <div class="stack">
        <div id="toStatus"></div>
        <div class="panel"><div class="label" style="margin-bottom:12px">${t('to_what')}</div><div id="toPlan"></div></div>
        <div class="panel">
          <div class="field"><label>${t('note_optional')}</label><textarea id="toNote" rows="2" maxlength="500">${esc(T.note)}</textarea></div>
          <button class="btn primary block xl" id="toSave" data-act="to-save">${T.replaces ? t('save_changes') : t('save_close')}</button>
        </div>
      </div>
    </div>`;
  countHooks.takeout = refreshTakeout;
  refreshTakeout();
}
function refreshTakeout() {
  if (!$('toTiles')) return;
  const r = takeoutCalc();
  const night = S.takeout.shift === 'night';
  $('toTiles').innerHTML = `
    <div class="tile"><div class="label">${t('counted')}</div><div class="v">${fmt(r.counted)}</div></div>
    <div class="tile"><div class="label">${t('sales')}</div><div class="v accent-t">${fmt(r.sales)}</div></div>
    <div class="tile hi"><div class="label">${t('tips')}</div><div class="v">${fmt(Math.max(0, r.tips))}</div>${night && r.tips > 0 ? `<div class="s">${t('each')}: ${fmt(r.tip1)}${r.tip1 !== r.tip2 ? ' / ' + fmt(r.tip2) : ''}</div>` : ''}</div>
    <div class="tile"><div class="label">${t('withdraw')}</div><div class="v">${fmt(r.withdraw)}</div></div>`;
  const vars = { cash: fmt(r.counted), sales: fmt(r.sales), tips: fmt(Math.max(0, r.tips)), withdraw: fmt(r.withdraw), target: fmt(r.float), need: fmt(r.sales + r.float), diff: fmt(r.diff || 0), each: fmt(r.tip1) };
  const st = {
    empty: ['', '…', t('st_empty'), t('st_empty_d')],
    low: ['bad', '✕', t('st_low'), t('st_low_d', vars)],
    no_sales: ['warn', '?', t('st_no_sales'), t('st_no_sales_d', { available: fmt(r.withdraw) })],
    short: ['bad', '✕', t('st_short'), t('st_short_d', vars)],
    ok: ['ok', '✓', t('st_ok'), r.tips === 0 ? t('st_ok_no_tips', vars) : night ? t('st_ok_split', vars) : t('st_ok_d', vars)],
  }[r.status];
  $('toStatus').innerHTML = `<div class="status ${st[0]}"><div class="ic">${st[1]}</div><div><b>${st[2]}</b><p>${st[3]}</p></div></div>`;
  $('toSave').disabled = r.status !== 'ok';

  const plan = $('toPlan');
  if (r.status !== 'ok') { plan.innerHTML = `<div class="muted">${t('to_wait')}</div>`; return; }
  if (!r.plan.ok) { plan.innerHTML = `<div class="status bad"><div class="ic">!</div><div><b>${t('plan_impossible')}</b><p>${t('plan_impossible_d')}</p></div></div>`; return; }
  const pile = (cls, label, amt, counts) => `<div class="pile ${cls}"><div class="row between"><span class="label">${label}</span><span class="amt">${fmt(amt)}</span></div>${chips(counts) || `<div class="muted small" style="margin-top:8px">—</div>`}</div>`;
  plan.innerHTML = `<div class="piles">
    ${pile('accent', t('pile_sales'), r.sales, r.plan.sales)}
    ${night
      ? pile('', t('pile_person', { n: 1 }), r.tip1, r.plan.tip1) + pile('', t('pile_person', { n: 2 }), r.tip2, r.plan.tip2)
      : pile('', t('pile_tips'), r.tips, r.plan.tip1)}
    ${pile('ok', t('pile_float'), r.float, r.plan.float)}
  </div>`;
}
function saveTakeout() {
  const r = takeoutCalc();
  if (r.status !== 'ok') return;
  const row = store.insert('takeout_closes', {
    employee_id: S.employee.id, shift: S.takeout.shift, counts: M.normCounts(S.counts.takeout),
    counted_cents: r.counted, sales_cents: r.sales, float_cents: r.float, withdraw_cents: r.withdraw,
    tips_cents: r.tips, tip1_cents: r.tip1, tip2_cents: r.tip2,
    replaces_id: S.takeout.replaces || null, note: ($('toNote')?.value || '').trim() || null,
  });
  S.takeout = { shift: S.takeout.shift, sales: '', note: '', replaces: null };
  S.counts.takeout = {};
  S.modal = { type: 'takeoutReport', row };
  renderScreen(); renderModal();
}

/* =====================================================================
   HISTORIAL
   ===================================================================== */
function rangeBounds(range) {
  const now = new Date(); const sod = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const day = 864e5;
  switch (range) {
    case 'today': return [sod.getTime(), Infinity];
    case 'yesterday': return [sod.getTime() - day, sod.getTime()];
    case '7d': return [sod.getTime() - 6 * day, Infinity];
    case '30d': return [sod.getTime() - 29 * day, Infinity];
    default: return [0, Infinity];
  }
}
function historyEvents() {
  const voids = new Map(D().voids.map(v => [v.transaction_id, v]));
  const replaced = new Set(D().takeout_closes.map(c => c.replaces_id).filter(Boolean));
  const pending = store.pendingIds();
  const sessions = new Map(D().register_sessions.map(s => [s.id, s]));
  const ev = [];
  for (const x of D().cash_transactions) ev.push({ type: x.kind === 'sale' ? 'sale' : 'move', at: x.client_at, row: x, voided: voids.get(x.id), emp: x.employee_id, drawer: sessions.get(x.session_id)?.drawer_name });
  for (const x of D().register_sessions) ev.push({ type: 'open', at: x.client_at, row: x, emp: x.opened_by, drawer: x.drawer_name });
  for (const x of D().register_closings) ev.push({ type: 'closing', at: x.client_at, row: x, emp: x.employee_id, drawer: sessions.get(x.session_id)?.drawer_name });
  for (const x of D().takeout_closes) ev.push({ type: 'takeout', at: x.client_at, row: x, emp: x.employee_id, replaced: replaced.has(x.id) });
  for (const x of D().voids) ev.push({ type: 'void', at: x.client_at, row: x, emp: x.employee_id });
  for (const e of ev) e.pending = pending.has(e.row.id);
  return ev;
}
function filteredHistory() {
  const H = S.hist; const [a, b] = rangeBounds(H.range); const q = H.q.trim().toLowerCase();
  const typeOk = e => H.type === 'all' || (H.type === 'sale' && e.type === 'sale') || (H.type === 'move' && e.type === 'move')
    || (H.type === 'register' && (e.type === 'open' || e.type === 'closing')) || (H.type === 'takeout' && e.type === 'takeout') || (H.type === 'void' && (e.type === 'void' || e.voided));
  return historyEvents().filter(e => {
    const ts = Date.parse(e.at);
    if (ts < a || ts >= b || !typeOk(e)) return false;
    if (H.emp !== 'all' && e.emp !== H.emp) return false;
    if (q) {
      const hay = [e.row.reference, e.row.reason, e.row.note, (e.row.items || []).map(i => i.n).join(' '), empName(e.emp), e.drawer, fmt(e.row.amount_cents ?? e.row.sales_cents ?? e.row.counted_cents ?? e.row.opening_cents ?? 0)].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  }).sort((x, y) => y.at.localeCompare(x.at));
}
function evView(e) {
  const r = e.row;
  switch (e.type) {
    case 'sale': return { cls: 'sale', ico: ICON.sale, title: t('ev_sale') + (r.reference ? ` · ${esc(r.reference)}` : ''), desc: `${r.items?.length ? esc(r.items.map(i => `${i.q}× ${i.n}`).join(', ')) + ' · ' : ''}${t('received')} ${fmt(r.in_cents)} · ${t('change')} ${fmt(r.out_cents)}`, amt: fmt(r.amount_cents) };
    case 'move': {
      const k = r.kind;
      return { cls: k === 'paid_in' ? 'in' : k === 'paid_out' ? 'out' : '', ico: k === 'paid_in' ? ICON.in : k === 'paid_out' ? ICON.out : ICON.swap,
        title: t('ev_' + k), desc: esc(r.reason || ''), amt: k === 'paid_out' ? '-' + fmt(r.amount_cents) : k === 'adjust' ? fmtSigned(r.amount_cents) : '+' + fmt(r.amount_cents) };
    }
    case 'open': return { cls: 'reg', ico: ICON.register, title: t('ev_open') + ` · ${esc(r.drawer_name)}`, desc: t('opening'), amt: fmt(r.opening_cents) };
    case 'closing': return { cls: 'reg', ico: ICON.close, title: t('ev_closing') + (e.drawer ? ` · ${esc(e.drawer)}` : ''), desc: `${t('variance')} ${fmtSigned(r.variance_cents)}`, amt: fmt(r.counted_cents), varCls: r.variance_cents === 0 ? 'ok-t' : 'danger-t' };
    case 'takeout': return { cls: 'sale', ico: ICON.takeout, title: t('ev_takeout') + ` · ${r.shift === 'night' ? t('shift_night') : t('shift_day')}`, desc: `${t('sales')} ${fmt(r.sales_cents)} · ${t('tips')} ${fmt(r.tips_cents)}`, amt: fmt(r.withdraw_cents) };
    case 'void': {
      const tx = D().cash_transactions.find(x => x.id === r.transaction_id);
      return { cls: 'out', ico: ICON.x, title: t('ev_void'), desc: esc(r.reason), amt: tx ? '-' + fmt(tx.amount_cents) : '' };
    }
  }
}
function historySummary(list) {
  let sales = 0, salesN = 0, voided = 0, pin = 0, pout = 0, tips = 0, variance = 0, toSales = 0;
  for (const e of list) {
    const r = e.row;
    if (e.type === 'sale') { if (e.voided) voided += r.amount_cents; else { sales += r.amount_cents; salesN++; } }
    else if (e.type === 'move' && r.kind === 'paid_in') pin += r.amount_cents;
    else if (e.type === 'move' && r.kind === 'paid_out') pout += r.amount_cents;
    else if (e.type === 'takeout' && !e.replaced) { tips += r.tips_cents; toSales += r.sales_cents; }
    else if (e.type === 'closing') variance += r.variance_cents;
  }
  return { sales, salesN, voided, pin, pout, tips, variance, toSales };
}
function screenHistory(el) {
  const H = S.hist;
  const emps = D().employees;
  el.innerHTML = `
    <div class="filters">
      <div class="chips-sel">${['today', 'yesterday', '7d', '30d', 'all'].map(r => `<button data-act="h-range" data-v="${r}" class="${H.range === r ? 'on' : ''}">${t('r_' + r)}</button>`).join('')}</div>
      <select id="hType">${['all', 'sale', 'move', 'register', 'takeout', 'void'].map(v => `<option value="${v}" ${H.type === v ? 'selected' : ''}>${t('ht_' + v)}</option>`).join('')}</select>
      <select id="hEmp"><option value="all">${t('all_staff')}</option>${emps.map(e => `<option value="${e.id}" ${H.emp === e.id ? 'selected' : ''}>${esc(e.name)}</option>`).join('')}</select>
      <input id="hQ" type="search" placeholder="${t('search_ph')}" value="${esc(H.q)}">
      <button class="btn" data-act="h-csv">${ICON.download}CSV</button>
      <button class="btn" data-act="h-print">${ICON.print}${t('print')}</button>
    </div>
    <div class="tiles" id="hTiles"></div>
    <div id="hList"></div>`;
  refreshHistory();
}
function refreshHistory() {
  if (!$('hList')) return;
  const list = filteredHistory();
  const sm = historySummary(list);
  $('hTiles').innerHTML = `
    <div class="tile hi"><div class="label">${t('cash_sales')}</div><div class="v">${fmt(sm.sales)}</div><div class="s">${t('n_sales', { n: sm.salesN })}</div></div>
    <div class="tile"><div class="label">${t('voided')}</div><div class="v ${sm.voided ? 'danger-t' : ''}">${fmt(sm.voided)}</div></div>
    <div class="tile"><div class="label">${t('paid_in')} / ${t('paid_out')}</div><div class="v" style="font-size:20px"><span class="ok-t">+${fmt(sm.pin)}</span> <span class="danger-t">-${fmt(sm.pout)}</span></div></div>
    <div class="tile"><div class="label">${t('variance_total')}</div><div class="v ${sm.variance === 0 ? '' : 'danger-t'}">${fmtSigned(sm.variance)}</div></div>
    <div class="tile"><div class="label">${t('takeout_tips')}</div><div class="v">${fmt(sm.tips)}</div><div class="s">${t('sales')}: ${fmt(sm.toSales)}</div></div>`;
  if (!list.length) { $('hList').innerHTML = `<div class="empty" style="margin-top:14px">${t('history_empty')}</div>`; return; }
  const groups = new Map();
  for (const e of list) { const k = new Date(e.at).toDateString(); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(e); }
  let html = '';
  for (const [, evs] of groups) {
    html += `<div class="day-head"><span>${fmtDate(evs[0].at)}</span><span>${evs.length}</span></div><div class="hlist">`;
    for (const e of evs) {
      const v = evView(e);
      const tags = (e.voided ? `<span class="tag void">${t('tag_void')}</span>` : '') + (e.replaced ? `<span class="tag rev">${t('tag_replaced')}</span>` : '')
        + (e.row.replaces_id ? `<span class="tag rev">${t('tag_edited')}</span>` : '') + (e.pending ? `<span class="tag pend">${t('tag_pending')}</span>` : '');
      html += `<button class="hrow ${e.voided || e.replaced ? 'voided' : ''}" data-act="h-open" data-type="${e.type}" data-id="${e.row.id}">
        <span class="time">${fmtTime(e.at)}</span><span class="ico ${v.cls}">${v.ico}</span>
        <span style="min-width:0"><div class="t">${v.title}${tags}</div><div class="d">${esc(empName(e.emp))}${v.desc ? ' · ' + v.desc : ''}</div></span>
        <span class="a ${v.varCls || ''}">${v.amt}</span></button>`;
    }
    html += '</div>';
  }
  $('hList').innerHTML = html;
}
function exportCSV() {
  const list = filteredHistory();
  const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const c = v => (v == null ? '' : (v / 100).toFixed(2));
  const lines = [['fecha', 'hora', 'tipo', 'empleado', 'caja', 'monto', 'recibido', 'cambio', 'referencia', 'motivo/nota', 'productos', 'estado', 'id'].join(',')];
  for (const e of list) {
    const r = e.row; const d = new Date(e.at);
    const amount = r.amount_cents ?? (e.type === 'takeout' ? r.withdraw_cents : e.type === 'open' ? r.opening_cents : e.type === 'closing' ? r.counted_cents : null);
    lines.push([q(d.toLocaleDateString('en-CA')), q(d.toLocaleTimeString('en-GB')), q(e.type === 'move' ? r.kind : e.type), q(empName(e.emp)), q(e.drawer || ''),
      c(amount), c(r.in_cents), c(r.out_cents), q(r.reference), q(r.reason || r.note), q((r.items || []).map(i => `${i.q}x ${i.n}`).join('; ')), q(e.voided ? 'ANULADA' : e.replaced ? 'REEMPLAZADO' : 'OK'), q(r.id)].join(','));
  }
  const blob = new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `caja-${(store.restaurant.name || 'historial').replace(/\W+/g, '-').toLowerCase()}-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/* =====================================================================
   AJUSTES
   ===================================================================== */
function screenSettings(el) {
  const r = store.restaurant;
  const mgr = isManager();
  el.innerHTML = `<div class="grid-2" style="align-items:start">
    <div class="stack">
      <div class="panel">
        <div class="label accent" style="margin-bottom:12px">${t('set_restaurant')}</div>
        <div class="field"><label>${t('rest_name')}</label><input id="setName" maxlength="120" value="${esc(r.name)}" ${mgr ? '' : 'disabled'}></div>
        <div class="field"><label>${t('takeout_float')}</label><input id="setFloat" inputmode="decimal" value="${(r.takeout_float_cents / 100).toFixed(2)}" ${mgr ? '' : 'disabled'}></div>
        <div class="field"><label>${t('tax_rate')}</label><input id="setTax" inputmode="decimal" value="${((r.tax_bps || 0) / 100).toFixed(2)}" ${mgr ? '' : 'disabled'}><div class="muted small" style="margin-top:4px">${t('tax_rate_d')}</div></div>
        ${mgr ? `<button class="btn primary" data-act="set-save">${t('save')}</button>` : `<div class="muted small">${t('manager_only')}</div>`}
      </div>
      ${mgr ? `<div class="panel">
        <div class="label accent">${t('set_drawers')}</div>
        <div class="muted small" style="margin:4px 0 12px">${t('set_drawers_d')}</div>
        <div id="drawerRows" class="stack" style="gap:8px">${(drawersConfig().length ? drawersConfig() : [{ name: t('drawer_default'), float_cents: 10000 }]).map(drawerRow).join('')}</div>
        <div class="row wrap" style="margin-top:12px">
          <button class="btn" data-act="drawer-add">${ICON.plus}${t('add_drawer')}</button>
          <button class="btn primary" data-act="drawers-save">${t('save')}</button>
        </div>
      </div>` : ''}
      <div class="panel">
        <div class="label accent" style="margin-bottom:12px">${t('set_device')}</div>
        <div class="field"><label>${t('language')}</label>${langSwitch()}</div>
        <div class="field"><label>${t('autolock')}</label>
          <div class="chips-sel">${[0, 2, 5, 10, 30].map(m => `<button data-act="autolock" data-v="${m}" class="${S.autoLockMin === m ? 'on' : ''}">${m ? m + ' min' : t('never')}</button>`).join('')}</div></div>
      </div>
      <div class="panel">
        <div class="label accent" style="margin-bottom:12px">${t('set_sync')}</div>
        <div class="kv">
          <div>${t('mode')}</div><div>${store.mode === 'cloud' ? 'Supabase' : t('mode_local')}</div>
          <div>${t('pending')}</div><div>${store.outbox.length}</div>
          <div>${t('last_sync')}</div><div>${store.lastSync ? fmtDT(store.lastSync) : '—'}</div>
          ${store.user ? `<div>${t('account')}</div><div class="selectable">${esc(store.user.email)}</div>` : ''}
        </div>
        ${store.failed.length ? `<div class="err-box" style="margin-top:12px">${t('failed_n', { n: store.failed.length })}<br><span class="small">${/PGRST204|column|schema cache/i.test(store.failed[0].error) ? t('need_schema') : esc(store.failed[0].error)}</span></div>
          <button class="btn" data-act="retry-failed">${t('retry')}</button>` : ''}
        <div class="row wrap" style="margin-top:12px">
          ${store.mode === 'cloud' ? `<button class="btn" data-act="sync-now">${t('sync_now')}</button><button class="btn danger" data-act="sign-out">${t('sign_out')}</button>` : ''}
          ${store.mode === 'local' && mgr ? `<button class="btn" data-act="reset-config">${t('connect_cloud')}</button>` : ''}
        </div>
      </div>
    </div>
    <div class="panel">
      <div class="panel-head"><div class="label accent">${t('staff')}</div>${mgr ? `<button class="btn primary sm" data-act="emp-add">${ICON.plus}${t('add')}</button>` : ''}</div>
      ${mgr ? `<div class="stack">${D().employees.map(e => `
        <div class="row" style="padding:8px 0;border-bottom:1px solid var(--border)">
          <span class="avatar" style="${e.active === false ? 'background:var(--surface-3)' : ''}">${esc(initials(e.name))}</span>
          <div class="grow"><b>${esc(e.name)}</b><div class="muted small">${e.role === 'manager' ? t('role_manager') : t('role_cashier')}${e.active === false ? ' · ' + t('inactive') : ''}</div></div>
          <button class="btn sm" data-act="emp-edit" data-id="${e.id}">${t('edit')}</button>
        </div>`).join('')}</div>` : `<div class="muted">${t('manager_only')}</div>`}
    </div>
  </div>`;
}
function drawerRow(d) {
  return `<div class="row drawer-row" style="gap:8px">
    <input class="dr-name grow" maxlength="40" placeholder="${t('drawer_name')}" value="${esc(d.name)}">
    <input class="dr-float" inputmode="decimal" placeholder="$100.00" style="width:130px" value="${d.float_cents == null ? '' : (d.float_cents / 100).toFixed(2)}">
    <button class="x-btn sm" data-act="drawer-del" aria-label="${t('remove')}">${ICON.x}</button>
  </div>`;
}
async function saveDrawers() {
  const list = [...document.querySelectorAll('.drawer-row')].map(r => ({ name: r.querySelector('.dr-name').value.trim(), float_cents: M.parseMoney(r.querySelector('.dr-float').value || '0') })).filter(x => x.name);
  if (list.some(x => x.float_cents == null) || new Set(list.map(x => norm(x.name))).size !== list.length) return toast(t('invalid_value'), 'warn');
  LSset('caja:drawers:' + rid(), list);
  try { await store.updateRestaurant({ drawers: list }); toast(t('saved')); }
  catch { toast(t('drawers_local'), 'warn'); }
  renderScreen();
}
function empModal(id = null) {
  const e = id ? D().employees.find(x => x.id === id) : null;
  S.modal = { type: 'emp', id, name: e?.name || '', role: e?.role || 'cashier', active: e ? e.active !== false : true };
  renderModal();
}
async function saveEmployee() {
  const m = S.modal;
  const name = $('meName').value.trim();
  const pin = $('mePin').value.trim();
  const role = m.role;
  if (!name) return toast(t('name_required'), 'warn');
  if ((!m.id || pin) && !/^\d{4,6}$/.test(pin)) return toast(t('pin_rule'), 'warn');
  let pin_hash;
  if (pin) {
    pin_hash = await sha256Hex(rid() + ':' + pin);
    if (D().employees.some(e => e.pin_hash === pin_hash && e.id !== m.id)) return toast(t('pin_taken'), 'err');
  }
  if (m.id) {
    if (m.id === S.employee.id && (!m.active || role !== 'manager') && !activeEmployees().some(e => e.role === 'manager' && e.id !== m.id))
      return toast(t('need_one_manager'), 'err');
    store.update('employees', m.id, { name, role, active: m.active, ...(pin_hash ? { pin_hash } : {}) });
    if (m.id === S.employee.id) S.employee = D().employees.find(e => e.id === m.id);
  } else {
    store.insert('employees', { name, role, active: true, pin_hash });
  }
  S.modal = null; renderModal(); renderScreen(); toast(t('saved'));
}

/* =====================================================================
   Modales
   ===================================================================== */
function confirmModal(title, body, onOk, okLabel) {
  S.modal = { type: 'confirm', title, body, onOk, okLabel };
  renderModal();
}
/** Pide PIN de gerente si el usuario actual no lo es. */
function withManager(cb) {
  if (isManager()) return cb(S.employee.id);
  S.modal = { type: 'mgrPin', pin: '', cb, prev: S.modal };
  renderModal();
}
function modalFrame(title, body, foot = '', wide = false) {
  return `<div class="backdrop" data-act="modal-bg"><div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true">
    <div class="modal-head"><h2>${title}</h2><button class="x-btn" data-act="modal-close" aria-label="${t('close')}">${ICON.x}</button></div>
    ${body}${foot ? `<div class="modal-foot">${foot}</div>` : ''}</div></div>`;
}
function renderModal() {
  const el = $('modal'); const m = S.modal;
  if (!m) { el.innerHTML = ''; return; }
  switch (m.type) {
    case 'confirm':
      el.innerHTML = modalFrame(esc(m.title), `<p class="muted">${esc(m.body)}</p>`,
        `<button class="btn" data-act="modal-close">${t('cancel')}</button><button class="btn primary" data-act="confirm-ok">${esc(m.okLabel || t('confirm'))}</button>`);
      break;
    case 'done': {
      const zero = m.change === 0;
      el.innerHTML = `<div class="backdrop"><div class="modal done">
        <div class="lbl">${zero ? t('exact_paid') : t('give_change')}</div>
        <div class="huge ${zero ? 'zero' : ''}">${zero ? '✓ ' + fmt(m.tx.amount_cents) : fmt(m.change)}</div>
        ${zero ? `<div class="kid-msg">${t('no_change_needed')}</div>` : giveSteps(m.changeCounts)}
        <div class="sub">${t('sale_summary', { total: fmt(m.tx.amount_cents), paid: fmt(m.tendered) })}</div>
        <div class="modal-foot">
          <button class="btn danger" data-act="void-last">${t('undo')}</button>
          <button class="btn primary xl" style="flex:2" data-act="next-customer" autofocus>${t('next_customer')} · Enter</button>
        </div></div></div>`;
      break;
    }
    case 'amount': {
      const title = m.purpose === 'tendered' ? t('amount_tendered_title') : m.purpose === 'price' ? t('amount_price_title', { name: m.item.name }) : t('amount_manual_title');
      el.innerHTML = modalFrame(esc(title), `
        <div class="amount-display active"><span class="cap">${m.purpose === 'tendered' ? t('received') : t('price')}</span><span id="amountV">${fmt(m.typed)}</span></div>
        <div class="muted small" style="margin:8px 0">${t('amount_hint')}</div>
        ${keypad('amount')}`,
        `<button class="btn" data-act="modal-close">${t('cancel')}</button><button class="btn primary" data-act="amount-ok">${t('confirm')} · Enter</button>`);
      break;
    }
    case 'scan': {
      el.innerHTML = modalFrame(t('scan_title'), `
        <div class="scan-view" id="scanVideoWrap"><video id="scanVideo" playsinline muted autoplay></video><div class="scan-frame"></div></div>
        <div class="scan-status" id="scanStatus">${esc(m.status || '')}</div>
        <div class="muted small">${t('scan_tip')}</div>`,
        `<label class="btn" for="scanFile">${ICON_IMG}${t('scan_file')}<input type="file" id="scanFile" accept="image/*" capture="environment" hidden></label>
         <button class="btn" data-act="modal-close">${t('cancel')}</button>
         <button class="btn primary" data-act="scan-now">${ICON_CAM}${t('scan_now')}</button>`, true);
      break;
    }
    case 'scanReview': {
      const r = m.r; const keep = m.lines.filter(l => l.qty > 0);
      const sub = keep.reduce((a, l) => a + l.unit_cents * l.qty, 0);
      const target = r.subtotal_cents ?? (r.total_cents != null && r.tax_cents != null ? r.total_cents - r.tax_cents : null);
      const agrees = r.agrees === false && sub === r.sum_cents ? false : target != null ? sub === target : null;
      const badge = st => `<span class="badge ${st}">${t('st_' + st)}</span>`;
      el.innerHTML = modalFrame(t('scan_review_title'), `
        <div class="muted" style="margin-bottom:10px">${t('scan_review_d')}</div>
        ${m.lines.length ? `<div class="ticket static">${m.lines.map((l, i) => `<div class="tline ${l.qty ? '' : 'off'}">
          <div class="tl-name">${esc(l.name)}${l.raw && norm(l.raw) !== norm(l.name) ? `<div class="dim small">${t('read_as')}: “${esc(l.raw)}”</div>` : ''}<div>${badge(l.status)} <span class="dim small">${fmt(l.unit_cents)}${l.status === 'check' && l.menu_unit != null && l.menu_unit !== l.unit_cents ? ` · Toast ${fmt(l.toast_unit)} / ${t('menu_word')} ${fmt(l.menu_unit)}` : ''}</span></div></div>
          <div class="tl-qty"><button class="qbtn" data-act="scan-qty" data-i="${i}" data-delta="-1">−</button><b>${l.qty}</b><button class="qbtn plus" data-act="scan-qty" data-i="${i}" data-delta="1">+</button></div>
          <div class="tl-sum">${fmt(l.unit_cents * l.qty)}</div></div>`).join('')}</div>` : `<div class="kid-msg">${t('scan_no_items')}</div>`}
        <div class="toast-sum">
          <div class="trow"><span>${t('our_sum')}</span><b>${fmt(sub)}</b></div>
          ${r.subtotal_cents != null || r.tax_cents != null || r.total_cents != null ? `<div class="trow dim"><span>${t('toast_says')}</span><span>${[r.subtotal_cents != null ? `${t('subtotal')} ${fmt(r.subtotal_cents)}` : '', r.tax_cents != null ? `${t('tax')} ${fmt(r.tax_cents)}` : '', r.total_cents != null ? `${t('total_word')} ${fmt(r.total_cents)}` : ''].filter(Boolean).join(' · ')}</span></div>` : ''}
          ${agrees === true ? `<div class="kid-msg ok-t">${t('scan_agrees')}</div>`
            : agrees === false && r.tax_inferred && sub === r.sum_cents ? `<div class="kid-msg warn-t">${t('scan_tax_mismatch', { tax: fmt(r.tax_cents), pct: (r.tax_cents * 100 / Math.max(1, sub)).toFixed(1) })}</div>`
            : agrees === false ? `<div class="kid-msg warn-t">${t('scan_disagrees', { diff: fmt(Math.abs(target - sub)) })}</div>` : ''}
          ${r.total_cents == null ? `<div class="kid-msg" style="margin-top:8px">${t('scan_no_total')}</div>
            <input id="scanToastTotal" inputmode="decimal" autocomplete="off" placeholder="${t('scan_toast_total_ph')}" style="margin-top:6px">` : ''}
          ${r.tax_cents != null ? `<label class="check-row"><input type="checkbox" data-act="scan-tax" ${m.useTax ? 'checked' : ''}> ${r.tax_inferred ? t('scan_use_total', { total: fmt(r.total_cents), amount: fmt(r.tax_cents) }) : t('scan_use_tax', { amount: fmt(r.tax_cents) })}</label>` : ''}
          ${r.total_cents ? `<button class="btn block" style="margin-top:10px" data-act="scan-total-only">${t('scan_total_only', { amount: fmt(r.total_cents) })}</button>` : ''}
        </div>`,
        `<button class="btn" data-act="scan-again">${ICON_CAM}${t('scan_again')}</button>
         <button class="btn primary" data-act="scan-add" ${keep.length ? '' : 'disabled'}>${t('scan_add', { n: keep.reduce((a, l) => a + l.qty, 0) })}</button>`, true);
      break;
    }
    case 'inventory': {
      const st = drawerNow();
      el.innerHTML = modalFrame(t('see_bills'), `
        <div class="muted small" style="margin-bottom:10px">${t('inventory_d', { total: fmt(st.expected) })}</div>
        <div class="inv-list">${DENOMS.map(d => `<div class="inv-row ${(st.counts[d.v] || 0) < 0 ? 'neg' : ''}">${bigMoney(d.v)}<span>${esc(moneyName(d.v, 2))}</span><b>× ${st.counts[d.v] || 0}</b><span class="dim">${fmt((st.counts[d.v] || 0) * d.v)}</span></div>`).join('')}</div>
        <div class="line" style="margin-top:10px"><span class="muted">${t('opening')}</span><b>${fmt(st.opening)}</b></div>
        <div class="line"><span class="muted">${t('cash_sales')} (${st.salesCount})</span><b class="accent-t">${fmt(st.sales)}</b></div>
        ${st.paidIn ? `<div class="line"><span class="muted">${t('paid_in')}</span><b class="ok-t">+${fmt(st.paidIn)}</b></div>` : ''}
        ${st.paidOut ? `<div class="line"><span class="muted">${t('paid_out')}</span><b class="danger-t">-${fmt(st.paidOut)}</b></div>` : ''}
        ${st.adjust ? `<div class="line"><span class="muted">${t('adjustments')}</span><b>${fmtSigned(st.adjust)}</b></div>` : ''}
        ${st.voidedCount ? `<div class="line"><span class="muted">${t('voided')} (${st.voidedCount})</span><b class="dim">${fmt(st.voided)}</b></div>` : ''}`,
        `<button class="btn primary" data-act="modal-close">${t('done')}</button>`);
      break;
    }
    case 'move': {
      const reasons = m.kind === 'paid_in' ? ['r_bank_change', 'r_owner_cash', 'r_other'] : ['r_supplier', 'r_tip_payout', 'r_owner_withdraw', 'r_other'];
      el.innerHTML = modalFrame(t(m.kind === 'paid_in' ? 'paid_in_title' : 'paid_out_title'), `
        <div class="field"><label>${t('reason')}</label>
          <div class="chips-sel" style="margin-bottom:8px">${reasons.map(r => `<button data-act="move-reason" data-v="${t(r)}" class="${m.reason === t(r) ? 'on' : ''}">${t(r)}</button>`).join('')}</div>
          <input id="moveReason" maxlength="200" value="${esc(m.reason)}" placeholder="${t('reason_ph')}"></div>
        <div class="label" style="margin:6px 0 4px">${t('which_bills')}</div>
        ${countGrid('move')}`,
        `<button class="btn" data-act="modal-close">${t('cancel')}</button><button class="btn primary" data-act="move-save">${t('save')}</button>`, true);
      break;
    }
    case 'recount': {
      const st = drawerNow();
      el.innerHTML = modalFrame(t('recount_title'), `<p class="muted" style="margin-bottom:12px">${t('recount_lead')}</p>
        ${countGrid('recount', { expected: st.counts })}
        <div id="recountDiff" style="margin-top:12px"></div>
        <div class="field" style="margin-top:12px"><label>${t('reason')}</label><input id="recountReason" maxlength="200" value="${t('r_recount')}"></div>`,
        `<button class="btn" data-act="modal-close">${t('cancel')}</button><button class="btn primary" data-act="recount-save">${t('save')}</button>`, true);
      countHooks.recount = () => {
        const counted = S.counts.recount || {};
        for (const d of DENOMS) {
          const e = $(`cge-recount-${d.v}`); if (!e) continue;
          const exp = st.counts[d.v] || 0; const diff = (counted[d.v] || 0) - exp;
          e.innerHTML = `${t('system')}: ${exp}${diff ? ` · <b class="${diff > 0 ? 'ok-t' : 'danger-t'}">${diff > 0 ? '+' : ''}${diff}</b>` : ''}`;
        }
        const delta = M.countsTotal(counted) - st.expected;
        const box = $('recountDiff');
        if (box) box.innerHTML = `<div class="status ${delta === 0 ? 'ok' : 'warn'}"><div class="ic">${delta === 0 ? '✓' : '!'}</div><div><b>${delta === 0 ? t('recount_match') : t('recount_diff', { amount: fmtSigned(delta) })}</b><p>${t('system')}: ${fmt(st.expected)} · ${t('counted')}: ${fmt(M.countsTotal(counted))}</p></div></div>`;
      };
      countHooks.recount();
      break;
    }
    case 'closeReview': {
      const v = m.variance;
      const rows = DENOMS.filter(d => (m.st.counts[d.v] || 0) || (m.counted[d.v] || 0)).map(d => {
        const e = m.st.counts[d.v] || 0, c = m.counted[d.v] || 0;
        return `<tr><td>${d.label}</td><td>${e}</td><td>${c}</td><td class="${c - e ? (c > e ? 'ok-t' : 'danger-t') : ''}">${c - e ? (c > e ? '+' : '') + (c - e) : '—'}</td></tr>`;
      }).join('');
      el.innerHTML = modalFrame(t('close_result'), `
        <div class="status ${v === 0 ? 'ok' : Math.abs(v) <= 100 ? 'warn' : 'bad'}" style="margin-bottom:14px"><div class="ic">${v === 0 ? '✓' : '!'}</div>
          <div><b>${v === 0 ? t('close_exact') : v > 0 ? t('close_over', { amount: fmt(v) }) : t('close_short', { amount: fmt(-v) })}</b><p>${t('close_vs', { counted: fmt(m.countedCents), expected: fmt(m.st.expected) })}</p></div></div>
        <div class="kv">
          <div>${t('opening')}</div><div>${fmt(m.st.opening)}</div>
          <div>${t('cash_sales')} (${m.st.salesCount})</div><div>${fmt(m.st.sales)}</div>
          <div>${t('paid_in')}</div><div>+${fmt(m.st.paidIn)}</div>
          <div>${t('paid_out')}</div><div>-${fmt(m.st.paidOut)}</div>
          ${m.st.adjust ? `<div>${t('adjustments')}</div><div>${fmtSigned(m.st.adjust)}</div>` : ''}
          <div class="big">${t('expected')}</div><div class="big">${fmt(m.st.expected)}</div>
          <div class="big">${t('counted')}</div><div class="big">${fmt(m.countedCents)}</div>
          <div class="big">${t('variance')}</div><div class="big ${v === 0 ? 'ok-t' : 'danger-t'}">${fmtSigned(v)}</div>
        </div>
        ${floatPlanHTML(m.plan, m.float)}
        ${rows ? `<table class="tbl" style="margin-top:14px"><thead><tr><th>${t('denom')}</th><th>${t('system')}</th><th>${t('counted')}</th><th>${t('diff')}</th></tr></thead><tbody>${rows}</tbody></table>` : ''}`,
        `<button class="btn" data-act="modal-close">${t('recount_again')}</button><button class="btn primary" data-act="close-confirm">${t('close_confirm')}</button>`, true);
      break;
    }
    case 'closingReport': {
      el.innerHTML = modalFrame(t('closing_saved'), closingDetail(m.closing) + floatPlanHTML(m.plan, m.float),
        `<button class="btn" data-act="print-closing" data-id="${m.closing.id}">${ICON.print}${t('print')}</button><button class="btn primary" data-act="modal-close">${t('done')}</button>`);
      break;
    }
    case 'takeoutReport': {
      el.innerHTML = modalFrame(t('takeout_saved'), takeoutDetail(m.row),
        `<button class="btn" data-act="copy-takeout" data-id="${m.row.id}">${ICON.copy}${t('copy')}</button><button class="btn" data-act="print-takeout" data-id="${m.row.id}">${ICON.print}${t('print')}</button><button class="btn primary" data-act="modal-close">${t('done')}</button>`);
      break;
    }
    case 'detail': el.innerHTML = detailModal(m); break;
    case 'void': {
      el.innerHTML = modalFrame(t('void_title'), `<p class="muted" style="margin-bottom:12px">${t('void_lead', { amount: fmt(m.tx.amount_cents) })}</p>
        <div class="chips-sel" style="margin-bottom:10px">${['v_wrong_amount', 'v_customer_left', 'v_test', 'v_other'].map(r => `<button data-act="void-reason" data-v="${t(r)}" class="${m.reason === t(r) ? 'on' : ''}">${t(r)}</button>`).join('')}</div>
        <input id="voidReason" maxlength="200" value="${esc(m.reason || '')}" placeholder="${t('reason_ph')}">
        <div class="info-box" style="margin-top:12px">${t('void_cash_note', { inn: fmt(m.tx.in_cents), out: fmt(m.tx.out_cents) })}</div>`,
        `<button class="btn" data-act="modal-close">${t('cancel')}</button><button class="btn danger" data-act="void-confirm">${t('void_btn')}</button>`);
      break;
    }
    case 'mgrPin': {
      el.innerHTML = modalFrame(t('mgr_required'), `<div class="pin-wrap" style="margin:0 auto">
        <p class="muted">${t('mgr_required_d')}</p>
        <div class="pin-dots" id="mgrDots">${Array.from({ length: Math.max(4, m.pin.length) }, (_, i) => `<i class="${i < m.pin.length ? 'f' : ''}"></i>`).join('')}</div>
        <div class="pin-msg" id="mgrMsg"></div>
        ${keypad('mgr').replace('data-k="00"', 'data-k="clear"').replace('>00<', '>' + t('clear_short') + '<')}</div>`);
      break;
    }
    case 'emp': {
      el.innerHTML = modalFrame(m.id ? t('emp_edit') : t('emp_add'), `
        <div class="field"><label>${t('emp_name')}</label><input id="meName" maxlength="60" value="${esc(m.name)}"></div>
        <div class="field"><label>${t('role')}</label><div class="seg">
          <button data-act="emp-role" data-v="cashier" class="${m.role === 'cashier' ? 'on' : ''}">${t('role_cashier')}</button>
          <button data-act="emp-role" data-v="manager" class="${m.role === 'manager' ? 'on' : ''}">${t('role_manager')}</button></div>
          <div class="muted small">${t('role_d')}</div></div>
        <div class="field"><label>${m.id ? t('pin_change') : t('pin_new')}</label><input id="mePin" type="password" inputmode="numeric" maxlength="6" autocomplete="new-password" placeholder="${m.id ? t('pin_keep') : '4-6'}"></div>
        ${m.id ? `<div class="field"><label>${t('status')}</label><div class="seg">
          <button data-act="emp-active" data-v="1" class="${m.active ? 'on' : ''}">${t('active')}</button>
          <button data-act="emp-active" data-v="0" class="${!m.active ? 'on' : ''}">${t('inactive')}</button></div></div>` : ''}`,
        `<button class="btn" data-act="modal-close">${t('cancel')}</button><button class="btn primary" data-act="emp-save">${t('save')}</button>`);
      break;
    }
  }
}

function closingDetail(c) {
  const s = D().register_sessions.find(x => x.id === c.session_id);
  return `<div class="status ${c.variance_cents === 0 ? 'ok' : 'bad'}" style="margin-bottom:12px"><div class="ic">${c.variance_cents === 0 ? '✓' : '!'}</div>
    <div><b>${c.variance_cents === 0 ? t('close_exact') : c.variance_cents > 0 ? t('close_over', { amount: fmt(c.variance_cents) }) : t('close_short', { amount: fmt(-c.variance_cents) })}</b><p>${esc(s?.drawer_name || '')}</p></div></div>
    <div class="kv">
      <div>${t('opened')}</div><div>${s ? fmtDT(s.client_at) + ' · ' + esc(empName(s.opened_by)) : '—'}</div>
      <div>${t('closed')}</div><div>${fmtDT(c.client_at)} · ${esc(empName(c.employee_id))}</div>
      <div>${t('opening')}</div><div>${fmt(s?.opening_cents || 0)}</div>
      <div>${t('cash_sales')} (${c.sales_count})</div><div>${fmt(c.sales_cents)}</div>
      <div>${t('expected')}</div><div>${fmt(c.expected_cents)}</div>
      <div class="big">${t('counted')}</div><div class="big">${fmt(c.counted_cents)}</div>
      <div class="big">${t('variance')}</div><div class="big ${c.variance_cents === 0 ? 'ok-t' : 'danger-t'}">${fmtSigned(c.variance_cents)}</div>
    </div>${chips(c.counted_counts)}${c.note ? `<p class="muted" style="margin-top:10px">${esc(c.note)}</p>` : ''}`;
}
function takeoutDetail(r) {
  const night = r.shift === 'night';
  return `<div class="kv">
    <div>${t('shift')}</div><div>${night ? t('shift_night') : t('shift_day')}</div>
    <div>${t('when')}</div><div>${fmtDT(r.client_at)}</div>
    <div>${t('employee')}</div><div>${esc(empName(r.employee_id))}</div>
    <div>${t('counted')}</div><div>${fmt(r.counted_cents)}</div>
    <div>${t('sales')}</div><div class="accent-t">${fmt(r.sales_cents)}</div>
    <div>${t('float')}</div><div>-${fmt(r.float_cents)}</div>
    <div class="big">${t('tips')}</div><div class="big">${fmt(r.tips_cents)}</div>
    ${night ? `<div>${t('pile_person', { n: 1 })}</div><div>${fmt(r.tip1_cents)}</div><div>${t('pile_person', { n: 2 })}</div><div>${fmt(r.tip2_cents)}</div>` : ''}
    <div>${t('withdraw')}</div><div>${fmt(r.withdraw_cents)}</div>
    <div>${t('stays')}</div><div class="ok-t">${fmt(r.float_cents)}</div>
  </div>${chips(r.counts)}${r.note ? `<p class="muted" style="margin-top:10px">${esc(r.note)}</p>` : ''}`;
}
function txDetail(x) {
  const v = D().voids.find(z => z.transaction_id === x.id);
  const s = D().register_sessions.find(z => z.id === x.session_id);
  return `${v ? `<div class="err-box">${t('voided_by', { name: esc(empName(v.employee_id)), when: fmtDT(v.client_at), reason: esc(v.reason) })}${v.approved_by && v.approved_by !== v.employee_id ? ' · ' + t('approved_by', { name: esc(empName(v.approved_by)) }) : ''}</div>` : ''}
    <div class="kv">
      <div>${t('when')}</div><div>${fmtDT(x.client_at)}</div>
      <div>${t('employee')}</div><div>${esc(empName(x.employee_id))}</div>
      <div>${t('drawer')}</div><div>${esc(s?.drawer_name || '—')}</div>
      ${x.reference ? `<div>${t('reference')}</div><div>${esc(x.reference)}</div>` : ''}
      ${x.reason ? `<div>${t('reason')}</div><div>${esc(x.reason)}</div>` : ''}
      <div class="big">${t('amount')}</div><div class="big">${x.kind === 'adjust' ? fmtSigned(x.amount_cents) : fmt(x.amount_cents)}</div>
      ${x.kind === 'sale' ? `<div>${t('received')}</div><div>${fmt(x.in_cents)}</div><div>${t('change')}</div><div>${fmt(x.out_cents)}</div>` : ''}
    </div>
    ${x.items?.length ? `<div class="label" style="margin-top:14px">${t('order')}</div><div class="ticket static">${x.items.map(i => `<div class="tline"><div class="tl-name">${esc(i.n)}<span class="dim small"> · ${fmt(i.p)}</span></div><div class="tl-qty"><b>${i.q}</b></div><div class="tl-sum">${fmt(i.p * i.q)}</div></div>`).join('')}</div>
      ${x.tax_cents ? `<div class="line"><span class="muted">${t('subtotal')}</span><b>${fmt(x.subtotal_cents)}</b></div><div class="line"><span class="muted">${t('tax')}</span><b>${fmt(x.tax_cents)}</b></div>` : ''}` : ''}
    ${Object.keys(x.in_counts || {}).length ? `<div class="label" style="margin-top:14px">${t('in_drawer')}</div>${chips(x.in_counts)}` : ''}
    ${Object.keys(x.out_counts || {}).length ? `<div class="label" style="margin-top:14px">${t('out_drawer')}</div>${chips(x.out_counts)}` : ''}
    <div class="dim small selectable" style="margin-top:14px">ID ${x.id}${x.created_at ? ' · ' + t('synced_at', { when: fmtDT(x.created_at) }) : ''}</div>`;
}
function detailModal(m) {
  const find = (tbl) => D()[tbl].find(x => x.id === m.id);
  let title = '', body = '', foot = '';
  if (m.etype === 'sale' || m.etype === 'move') {
    const x = find('cash_transactions'); title = t(x.kind === 'sale' ? 'ev_sale' : 'ev_' + x.kind); body = txDetail(x);
    const voided = D().voids.some(v => v.transaction_id === x.id);
    const sessionOpen = openSessions().some(s => s.id === x.session_id);
    if (x.kind === 'sale' && !voided && sessionOpen) foot = `<button class="btn danger" data-act="void-open" data-id="${x.id}">${t('void_btn')}</button>`;
  } else if (m.etype === 'void') {
    const v = find('voids'); const x = D().cash_transactions.find(z => z.id === v.transaction_id);
    title = t('ev_void'); body = x ? txDetail(x) : '';
  } else if (m.etype === 'open') {
    const s = find('register_sessions'); title = t('ev_open') + ' · ' + esc(s.drawer_name);
    body = `<div class="kv"><div>${t('when')}</div><div>${fmtDT(s.client_at)}</div><div>${t('employee')}</div><div>${esc(empName(s.opened_by))}</div>
      <div class="big">${t('opening')}</div><div class="big">${fmt(s.opening_cents)}</div></div>${chips(s.opening_counts)}`;
  } else if (m.etype === 'closing') {
    const c = find('register_closings'); title = t('ev_closing'); body = closingDetail(c);
    foot = `<button class="btn" data-act="print-closing" data-id="${c.id}">${ICON.print}${t('print')}</button>`;
  } else if (m.etype === 'takeout') {
    const r = find('takeout_closes'); title = t('ev_takeout'); body = takeoutDetail(r);
    const replaced = D().takeout_closes.some(c => c.replaces_id === r.id);
    foot = `<button class="btn" data-act="copy-takeout" data-id="${r.id}">${ICON.copy}${t('copy')}</button><button class="btn" data-act="print-takeout" data-id="${r.id}">${ICON.print}${t('print')}</button>`
      + (replaced ? '' : `<button class="btn outline" data-act="to-edit" data-id="${r.id}">${t('edit')}</button>`);
  }
  return modalFrame(title, body, foot ? foot + `<button class="btn primary" data-act="modal-close">${t('close')}</button>` : '');
}

/* ---------- Anulación ---------- */
function voidTx(tx, reason, approvedBy) {
  if (D().voids.some(v => v.transaction_id === tx.id)) return;
  store.insert('voids', { transaction_id: tx.id, employee_id: S.employee.id, approved_by: approvedBy || null, reason });
  toast(t('voided_ok', { amount: fmt(tx.amount_cents) }), 'warn');
}

/* ---------- Impresión / copia ---------- */
function printHTML(html) { $('print').innerHTML = html; window.print(); }
function printHead(title) {
  return `<h1>${esc(store.restaurant.name)}</h1><div class="c">${esc(title)}</div><div class="c">${fmtDT(new Date().toISOString())}</div><hr>`;
}
const pl = (k, v, b) => `<div class="l ${b ? 'b' : ''}"><span>${esc(k)}</span><span>${esc(v)}</span></div>`;
function printClosing(c) {
  const s = D().register_sessions.find(x => x.id === c.session_id);
  printHTML(printHead(t('ev_closing') + ' · ' + (s?.drawer_name || '')) +
    pl(t('opened'), s ? fmtDT(s.client_at) : '') + pl(t('closed'), fmtDT(c.client_at)) + pl(t('employee'), empName(c.employee_id)) + '<hr>' +
    pl(t('opening'), fmt(s?.opening_cents || 0)) + pl(`${t('cash_sales')} (${c.sales_count})`, fmt(c.sales_cents)) + pl(t('expected'), fmt(c.expected_cents), 1) +
    pl(t('counted'), fmt(c.counted_cents), 1) + pl(t('variance'), fmtSigned(c.variance_cents), 1) + '<hr>' +
    DENOMS.filter(d => c.counted_counts[d.v]).map(d => pl(`${c.counted_counts[d.v]} × ${d.label}`, fmt(c.counted_counts[d.v] * d.v))).join('') +
    (c.note ? `<hr><div>${esc(c.note)}</div>` : '') + `<hr><div class="c">${t('signature')}: ____________</div>`);
}
function takeoutText(r) {
  const night = r.shift === 'night';
  const L = [t('ev_takeout').toUpperCase(), `${store.restaurant.name}`, `${t('shift')}: ${night ? t('shift_night') : t('shift_day')}`, `${t('when')}: ${fmtDT(r.client_at)}`, `${t('employee')}: ${empName(r.employee_id)}`, '------------------------------',
    `${t('counted')}: ${fmt(r.counted_cents)}`, `${t('sales')}: ${fmt(r.sales_cents)}`, `${t('float')}: -${fmt(r.float_cents)}`, `${t('tips')}: ${fmt(r.tips_cents)}`];
  if (night) L.push(`${t('pile_person', { n: 1 })}: ${fmt(r.tip1_cents)}`, `${t('pile_person', { n: 2 })}: ${fmt(r.tip2_cents)}`);
  L.push(`${t('withdraw')}: ${fmt(r.withdraw_cents)}`, `${t('stays')}: ${fmt(r.float_cents)}`);
  if (r.note) L.push('------------------------------', r.note);
  L.push(`ID ${r.id.slice(0, 8)}`);
  return L.join('\n');
}
async function copyText(txt) {
  try { await navigator.clipboard.writeText(txt); }
  catch { const ta = document.createElement('textarea'); ta.value = txt; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); } catch { /* */ } ta.remove(); }
  toast(t('copied'));
}
function printDay() {
  const list = filteredHistory(); const sm = historySummary(list);
  printHTML(printHead(t('day_report') + ' · ' + t('r_' + S.hist.range)) +
    pl(t('cash_sales'), fmt(sm.sales), 1) + pl(t('n_sales', { n: sm.salesN }), '') + pl(t('voided'), fmt(sm.voided)) +
    pl(t('paid_in'), fmt(sm.pin)) + pl(t('paid_out'), fmt(sm.pout)) + pl(t('variance_total'), fmtSigned(sm.variance), 1) +
    pl(t('takeout_tips'), fmt(sm.tips)) + '<hr>' +
    list.slice(0, 300).map(e => { const v = evView(e); return pl(`${fmtTime(e.at)} ${v.title.replace(/<[^>]+>/g, '')}${e.voided ? ' [X]' : ''}`, v.amt); }).join(''));
}

/* =====================================================================
   Eventos
   ===================================================================== */
async function onAct(act, el) {
  const ds = el.dataset;
  switch (act) {
    /* --- acceso --- */
    case 'reload': location.reload(); break;
    case 'lang': S.lang = ds.l; LSset('caja:lang', ds.l); render(); break;
    case 'setup-cloud': S.showCloudForm = !S.showCloudForm; render(); break;
    case 'setup-cloud-save': {
      const url = $('sbUrl').value.trim().replace(/\/+$/, ''); const key = $('sbKey').value.trim();
      if (!/^https:\/\/[a-z0-9-]+\.supabase\.(co|in)$/i.test(url) && !/^https:\/\//.test(url)) { S.error = t('bad_url'); render(); return; }
      if (key.length < 30) { S.error = t('bad_key'); render(); return; }
      store.saveConfig({ supabaseUrl: url, supabaseAnonKey: key }); location.reload(); break;
    }
    case 'setup-local': store.saveConfig({ localOnly: true }); location.reload(); break;
    case 'reset-config': confirmModal(t('change_connection'), t('change_connection_d'), () => { store.saveConfig({}); localStorage.removeItem('caja:lastRestaurant'); location.reload(); }); break;
    case 'auth-toggle': S.authMode = S.authMode === 'login' ? 'signup' : 'login'; S.error = ''; render(); break;
    case 'to-login': S.step = 'login'; S.authMode = 'login'; render(); break;
    case 'lock': lock(); break;
    case 'nav':
      if (S.screen === ds.s) { renderScreen(); break; }
      S.screen = ds.s; render(); $('main').scrollTop = 0; break;

    /* --- teclados --- */
    case 'key':
      if (ds.scope === 'pin') pinKey(ds.k);
      else if (ds.scope === 'amount') amountKey(ds.k);
      else if (ds.scope === 'mgr') mgrKey(ds.k);
      break;

    /* --- conteos --- */
    case 'cnt': { const c = S.counts[ds.ctx] || {}; setCount(ds.ctx, ds.d, (c[ds.d] || 0) + Number(ds.delta)); break; }
    case 'count-clear': S.counts[ds.ctx] = {}; renderScreen(); break;

    /* --- caja --- */
    case 'open-fill-last': {
      const last = [...D().register_sessions].sort((a, b) => b.client_at.localeCompare(a.client_at))[0];
      if (last) { S.counts.open = { ...last.opening_counts }; renderScreen(); }
      break;
    }
    case 'open-session': openSession(); break;
    case 'join-session': LSset(sessionKey(), ds.id); S.regMode = 'pos'; renderScreen(); break;
    case 'menu-cat': S.menuCat = ds.v; S.menuQ = ''; if ($('menuQ')) $('menuQ').value = ''; $('menuQx')?.classList.add('hidden'); renderMenuGrid(); $('menuGrid').scrollTop = 0; break;
    case 'menu-q-clear': S.menuQ = ''; $('menuQ').value = ''; $('menuQx').classList.add('hidden'); renderMenuGrid(); $('menuQ').focus(); break;
    case 'menu-add': {
      const item = MENU_INDEX.find(i => i.id === ds.id); if (!item) break;
      if (item.price_cents == null) amountModal('price', item); else addLine(item, item.price_cents);
      break;
    }
    case 'line-qty': {
      const l = S.reg.lines[Number(ds.i)]; if (!l) break;
      l.qty += Number(ds.delta);
      S.reg.taxOverride = null;
      if (l.qty <= 0) S.reg.lines.splice(Number(ds.i), 1);
      onOrderChanged(); break;
    }
    case 'amount-modal': amountModal(ds.purpose); break;
    case 'scan-open': scanOpen(); break;
    case 'scan-now': if (S.modal?.type === 'scan') { S.modal.force = true; setScanStatus(t('scan_reading')); } break;
    case 'scan-qty': { const l = S.modal.lines[Number(ds.i)]; l.qty = Math.max(0, l.qty + Number(ds.delta)); const tv = $('scanToastTotal')?.value; renderModal(); if (tv && $('scanToastTotal')) $('scanToastTotal').value = tv; break; }
    case 'scan-del': S.modal.lines[Number(ds.i)].qty = 0; renderModal(); break;
    case 'scan-tax': S.modal.useTax = !S.modal.useTax; renderModal(); break;
    case 'scan-again': scanOpen(); break;
    case 'scan-add': scanAdd(false); break;
    case 'scan-total-only': scanAdd(true); break;
    case 'pick-drawer': $('drawerName').value = ds.name; $('drawerFloat').value = (Number(ds.float) / 100).toFixed(2); el.parentElement.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === el)); countHooks.open(); break;
    case 'drawer-add': $('drawerRows').insertAdjacentHTML('beforeend', drawerRow({ name: '', float_cents: null })); $('drawerRows').lastElementChild.querySelector('input').focus(); break;
    case 'drawer-del': el.closest('.drawer-row').remove(); break;
    case 'drawers-save': saveDrawers(); break;
    case 'amount-ok': amountOk(); break;
    case 'show-inventory': S.modal = { type: 'inventory' }; renderModal(); break;
    case 'break-done': applyBreak(); break;
    case 'quick': quickPay(Number(ds.v)); break;
    case 'tap': tapBill(Number(ds.d)); break;
    case 'tend-clear': S.reg.tendered = {}; S.reg.customTendered = false; refreshPOS(); break;
    case 'pos-clear': S.reg = newSale(); if ($('posRef')) $('posRef').value = ''; renderMenuGrid(); refreshPOS(); break;
    case 'charge': completeSale(); break;
    case 'next-customer': S.modal = null; renderModal(); refreshPOS(); break;
    case 'void-last': {
      const tx = S.modal.tx;
      withManager(approver => { voidTx(tx, t('v_immediate'), approver); S.modal = null; renderModal(); refreshPOS(); });
      break;
    }
    case 'move': moveModal(ds.kind); break;
    case 'move-reason': S.modal.reason = ds.v; $('moveReason').value = ds.v; el.parentElement.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === el)); break;
    case 'move-save': saveMove(); break;
    case 'recount': recountModal(); break;
    case 'recount-save': saveRecount(); break;
    case 'start-close': S.regMode = 'close'; S.counts.close = {}; renderScreen(); $('main').scrollTop = 0; break;
    case 'cancel-close': S.regMode = 'pos'; renderScreen(); break;
    case 'close-review': closeReviewModal(); break;
    case 'close-confirm': confirmClose(); break;

    /* --- take out --- */
    case 'to-shift': S.takeout.shift = ds.v; S.takeout.sales = $('toSales').value; S.takeout.note = $('toNote').value; renderScreen(); break;
    case 'to-save': saveTakeout(); break;
    case 'to-edit': {
      const r = D().takeout_closes.find(x => x.id === ds.id);
      S.takeout = { shift: r.shift, sales: (r.sales_cents / 100).toFixed(2), note: r.note || '', replaces: r.id };
      S.counts.takeout = { ...r.counts };
      S.modal = null; S.screen = 'takeout'; render(); break;
    }
    case 'to-cancel-edit': S.takeout = { shift: 'day', sales: '', note: '', replaces: null }; S.counts.takeout = {}; renderScreen(); break;
    case 'copy-takeout': copyText(takeoutText(D().takeout_closes.find(x => x.id === ds.id))); break;
    case 'print-takeout': {
      const r = D().takeout_closes.find(x => x.id === ds.id);
      printHTML(`<pre style="font-family:inherit;white-space:pre-wrap">${esc(takeoutText(r))}</pre><hr><div class="c">${t('signature')}: ____________</div>`); break;
    }
    case 'print-closing': printClosing(D().register_closings.find(x => x.id === ds.id)); break;

    /* --- historial --- */
    case 'h-range': S.hist.range = ds.v; renderScreen(); break;
    case 'h-open': S.modal = { type: 'detail', etype: ds.type, id: ds.id }; renderModal(); break;
    case 'h-csv': exportCSV(); break;
    case 'h-print': printDay(); break;
    case 'void-open': {
      const tx = D().cash_transactions.find(x => x.id === ds.id);
      S.modal = { type: 'void', tx, reason: '' }; renderModal(); break;
    }
    case 'void-reason': S.modal.reason = ds.v; $('voidReason').value = ds.v; el.parentElement.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === el)); break;
    case 'void-confirm': {
      const reason = $('voidReason').value.trim(); const tx = S.modal.tx;
      if (!reason) return toast(t('reason_required'), 'warn');
      withManager(approver => { voidTx(tx, reason, approver); S.modal = null; renderModal(); renderScreen(); });
      break;
    }

    /* --- ajustes --- */
    case 'set-save': {
      const name = $('setName').value.trim(); const fl = M.parseMoney($('setFloat').value);
      const tax = M.parseMoney($('setTax').value || '0');   // 7.00 % -> 700 (puntos básicos)
      if (!name || fl == null || tax == null || tax > 3000) return toast(t('invalid_value'), 'warn');
      try { await store.updateRestaurant({ name, takeout_float_cents: fl, tax_bps: tax }); toast(t('saved')); render(); }
      catch (e) { toast(e.message || String(e), 'err'); }
      break;
    }
    case 'autolock': S.autoLockMin = Number(ds.v); LSset('caja:autolock', S.autoLockMin); renderScreen(); break;
    case 'emp-add': empModal(); break;
    case 'emp-edit': empModal(ds.id); break;
    case 'emp-role': S.modal.role = ds.v; S.modal.name = $('meName').value; el.parentElement.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === el)); break;
    case 'emp-active': S.modal.active = ds.v === '1'; el.parentElement.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === el)); break;
    case 'emp-save': saveEmployee(); break;
    case 'retry-failed': store.retryFailed(); renderScreen(); break;
    case 'sync-now': await store.pull().catch(e => toast(e.message, 'err')); toast(t('synced')); renderScreen(); break;
    case 'sign-out': confirmModal(t('sign_out'), t('sign_out_d'), () => store.signOut()); break;

    /* --- modales --- */
    case 'modal-close': if (S.modal?.type === 'scan') scanClose();
      if (S.modal?.type === 'mgrPin' && S.modal.prev) { S.modal = S.modal.prev; } else S.modal = null; renderModal(); break;
    case 'modal-bg': break;
    case 'confirm-ok': { const fn = S.modal.onOk; S.modal = null; renderModal(); fn(); break; }
  }
}

async function mgrKey(k) {
  const m = S.modal;
  if (k === 'back') m.pin = m.pin.slice(0, -1);
  else if (k === 'clear') m.pin = '';
  else if (m.pin.length < 6) m.pin += k;
  const dots = () => { const el = $('mgrDots'); if (el) el.innerHTML = Array.from({ length: Math.max(4, m.pin.length) }, (_, i) => `<i class="${i < m.pin.length ? 'f' : ''}"></i>`).join(''); };
  dots();
  if (m.pin.length >= 4) {
    const h = await sha256Hex(rid() + ':' + m.pin);
    const mgr = activeEmployees().find(e => e.pin_hash === h && e.role === 'manager');
    if (mgr) { const cb = m.cb; S.modal = m.prev; cb(mgr.id); return; }
    if (m.pin.length === 6) { $('mgrMsg').textContent = t('pin_wrong'); buzz(); m.pin = ''; setTimeout(dots, 300); }
  }
}

async function onSubmit(form, e) {
  e.preventDefault();
  S.error = '';
  const btn = form.querySelector('button[type=submit]'); if (btn) btn.disabled = true;
  try {
    if (form.dataset.form === 'auth') {
      const email = $('authEmail').value.trim(); const pass = $('authPass').value;
      S.step = S.authMode === 'signup' ? await store.signUp(email, pass) : await store.signIn(email, pass);
      if (S.step === 'ready') return goAfterReady();
    } else if (form.dataset.form === 'restaurant') {
      const name = $('restName').value.trim(); if (!name) return;
      await store.createRestaurant(name);
      return goAfterReady();
    } else if (form.dataset.form === 'first-employee') {
      const name = $('empName').value.trim(); const p1 = $('empPin').value; const p2 = $('empPin2').value;
      if (!/^\d{4,6}$/.test(p1)) throw new Error(t('pin_rule'));
      if (p1 !== p2) throw new Error(t('pin_mismatch'));
      const emp = store.insert('employees', { name, role: 'manager', active: true, pin_hash: await sha256Hex(rid() + ':' + p1) });
      S.employee = emp; S.step = 'app'; render(); toast(t('hello', { name })); return;
    }
  } catch (err) {
    S.error = translateErr(err);
  }
  render();
}
function translateErr(err) {
  const m = err?.message || String(err);
  if (/Invalid login credentials/i.test(m)) return t('err_login');
  if (/already registered/i.test(m)) return t('err_exists');
  if (/Password should be/i.test(m)) return t('err_password');
  if (/fetch/i.test(m)) return t('err_network');
  return m;
}

/* ---------- Teclado físico (velocidad en caja) ---------- */
function onKeyDown(e) {
  S.lastActivity = Date.now();
  const tag = (e.target.tagName || '').toLowerCase();
  const typing = tag === 'input' || tag === 'textarea' || tag === 'select';
  if (S.step === 'lock' && /^\d$/.test(e.key)) { pinKey(e.key); return; }
  if (S.step === 'lock' && e.key === 'Backspace') { pinKey('back'); return; }
  if (S.modal?.type === 'mgrPin' && (/^\d$/.test(e.key) || e.key === 'Backspace')) { mgrKey(e.key === 'Backspace' ? 'back' : e.key); e.preventDefault(); return; }
  if (S.modal?.type === 'done' && (e.key === 'Enter' || e.key === 'Escape')) { e.preventDefault(); onAct('next-customer', document.body); return; }
  if (S.modal?.type === 'amount') {
    if (/^\d$/.test(e.key)) { amountKey(e.key); e.preventDefault(); return; }
    if (e.key === 'Backspace') { amountKey('back'); e.preventDefault(); return; }
    if (e.key === 'Enter') { amountOk(); e.preventDefault(); return; }
  }
  if (e.key === 'Escape' && S.modal) { onAct('modal-close', document.body); return; }
  if (S.step !== 'app' || S.screen !== 'register' || !$('menuQ') || S.modal) return;
  const q = $('menuQ');
  if (e.target === q) {
    if (e.key === 'Escape') { onAct('menu-q-clear', document.body); q.blur(); e.preventDefault(); }
    else if (e.key === 'Enter') {   // Enter en la lupa = agregar el primer resultado
      e.preventDefault();
      const first = document.querySelector('#menuGrid .menu-item'); if (first && S.menuQ) first.click();
    }
    return;
  }
  if (typing && e.target.id !== 'posRef') return;
  if (e.target.id === 'posRef' && e.key !== 'Enter') return;
  if (e.key === '/') { q.focus(); q.select(); e.preventDefault(); }
  else if (/^\d$/.test(e.key)) { amountModal('tendered'); amountKey(e.key); e.preventDefault(); }
  else if (/^[a-zA-ZñÑáéíóú]$/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) { q.focus(); }  // escribir = buscar
  else if (e.key === 'Enter') { e.preventDefault(); completeSale(); }
  else if (e.key === 'Escape') onAct('pos-clear', document.body);
}

function bind() {
  document.addEventListener('click', e => {
    S.lastActivity = Date.now();
    const el = e.target.closest('[data-act]');
    if (!el || el.disabled) return;
    if (el.dataset.act === 'modal-bg' && e.target !== el) return;
    onAct(el.dataset.act, el);
  });
  document.addEventListener('input', e => {
    const el = e.target;
    if (el.dataset.cnt) { el.value = el.value.replace(/\D/g, '').slice(0, 5); setCount(el.dataset.cnt, el.dataset.d, el.value, false); }
    else if (el.id === 'toSales') { S.takeout.sales = el.value; refreshTakeout(); }
    else if (el.id === 'toNote') S.takeout.note = el.value;
    else if (el.id === 'posRef') S.reg.ref = el.value;
    else if (el.id === 'drawerFloat') countHooks.open?.();
    else if (el.id === 'drawerName') { const f = configFloat(el.value.trim()); if (f != null) { $('drawerFloat').value = (f / 100).toFixed(2); countHooks.open?.(); } }
    else if (el.id === 'menuQ') { S.menuQ = el.value; $('menuQx').classList.toggle('hidden', !el.value); renderMenuGrid(); $('menuGrid').scrollTop = 0; }
    else if (el.id === 'hQ') { S.hist.q = el.value; refreshHistory(); }
    else if (el.id === 'moveReason' && S.modal) S.modal.reason = el.value;
  });
  document.addEventListener('change', e => {
    if (e.target.id === 'scanFile' && e.target.files?.[0]) scanFromFile(e.target.files[0]);
    if (e.target.id === 'hType') { S.hist.type = e.target.value; refreshHistory(); }
    if (e.target.id === 'hEmp') { S.hist.emp = e.target.value; refreshHistory(); }
  });
  // Seleccionar el número al tocar la casilla (para sobrescribir rápido).
  // Solo si sigue enfocada: input.select() roba el foco en Chrome y podría escribir en otra casilla.
  document.addEventListener('focusin', e => {
    const el = e.target;
    if (el.classList?.contains('cg-input')) setTimeout(() => { if (document.activeElement === el) el.select(); }, 0);
  });
  document.addEventListener('submit', e => { const f = e.target.closest('[data-form]'); if (f) onSubmit(f, e); });
  document.addEventListener('keydown', onKeyDown);
  document.addEventListener('pointerdown', () => { S.lastActivity = Date.now(); }, { passive: true });
  // evitar zoom por gesto en tablets
  document.addEventListener('gesturestart', e => e.preventDefault());

  store.on(what => {
    if (S.step !== 'app') return;
    const pill = $('syncPill'); if (pill) pill.innerHTML = syncPill();
    if (what === 'data' && !S.modal) {
      if (S.screen === 'history') refreshHistory();
      else if (S.screen === 'register' && $('drawerBar')) refreshDrawerMini();
    }
  });

  const tick = () => {
    const now = new Date();
    const c = $('clock'); if (c) c.textContent = now.toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' });
    const lc = $('lockClock'); if (lc) lc.textContent = now.toLocaleString(locale(), { weekday: 'long', hour: 'numeric', minute: '2-digit' });
    if (S.step === 'app' && S.autoLockMin && !S.modal && Date.now() - S.lastActivity > S.autoLockMin * 60000) lock();
  };
  setInterval(tick, 1000);
  S.tick = tick;
}

/* =====================================================================
   Arranque
   ===================================================================== */
async function boot() {
  bind();
  render();
  try {
    const step = await store.init();
    if (step === 'ready') return goAfterReady();
    S.step = step;
  } catch (e) {
    S.step = 'error';
    S.error = e.message === 'NO_SDK' ? t('err_no_sdk') : translateErr(e);
  }
  render();
}
boot();

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}
