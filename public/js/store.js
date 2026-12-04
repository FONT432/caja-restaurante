/**
 * store.js — capa de datos "offline-first".
 *
 * - Cada registro se guarda AL INSTANTE en el dispositivo (localStorage) y se
 *   encola en un "outbox". La caja nunca se detiene por falta de internet.
 * - Si Supabase está configurado, el outbox se sincroniza en orden. Los IDs se
 *   generan en el cliente (UUID) y el envío es idempotente (ON CONFLICT DO NOTHING),
 *   así que reintentar nunca duplica un cobro.
 * - Sin Supabase funciona en "modo local" (un solo dispositivo).
 */

const SUPABASE_JS = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm';
export const TABLES = ['employees', 'register_sessions', 'cash_transactions', 'voids', 'register_closings', 'takeout_closes'];
const HISTORY_DAYS = 120;

const LS = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
  del(k) { try { localStorage.removeItem(k); } catch { /* */ } },
};

export function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(x => x.toString(16).padStart(2, '0')).join('');
}

function emptyData() { return Object.fromEntries(TABLES.map(t => [t, []])); }

export const store = {
  mode: 'none',          // 'none' | 'local' | 'cloud'
  sb: null,              // cliente supabase
  user: null,
  restaurant: null,
  restaurants: [],
  data: emptyData(),
  outbox: [],
  failed: [],
  online: navigator.onLine,
  syncing: false,
  lastSync: null,
  listeners: new Set(),

  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); },
  emit(what) { for (const fn of this.listeners) { try { fn(what); } catch (e) { console.error(e); } } },

  config() {
    const fileCfg = window.CAJA_CONFIG || {};
    const lsCfg = LS.get('caja:config', {}) || {};
    const url = (fileCfg.supabaseUrl || lsCfg.supabaseUrl || '').trim();
    const key = (fileCfg.supabaseAnonKey || lsCfg.supabaseAnonKey || '').trim();
    return { url, key, fromFile: !!fileCfg.supabaseUrl, localOnly: !!lsCfg.localOnly };
  },
  saveConfig(cfg) { LS.set('caja:config', cfg); },

  /** Arranque. Devuelve el siguiente paso: 'setup' | 'login' | 'restaurant' | 'ready' */
  async init() {
    window.addEventListener('online', () => { this.online = true; this.emit('net'); this.flush(); });
    window.addEventListener('offline', () => { this.online = false; this.emit('net'); });
    setInterval(() => this.flush(), 15000);
    setInterval(() => { if (this.mode === 'cloud' && this.online) this.pull().catch(() => {}); }, 60000);

    const cfg = this.config();
    if (cfg.url && cfg.key && !cfg.localOnly) {
      this.mode = 'cloud';
      try {
        const { createClient } = await import(SUPABASE_JS);
        this.sb = createClient(cfg.url, cfg.key, { auth: { persistSession: true, autoRefreshToken: true, storageKey: 'caja:auth' } });
      } catch (e) {
        // Sin internet y sin la librería en caché: usar la última sesión conocida.
        console.warn('supabase-js no disponible', e);
        const last = LS.get('caja:lastRestaurant');
        if (last) { this.restaurant = last; this.loadCache(); return 'ready'; }
        throw new Error('NO_SDK');
      }
      const { data } = await this.sb.auth.getSession();
      this.user = data?.session?.user || null;
      if (!this.user) return 'login';
      return this.loadRestaurants();
    }
    if (cfg.localOnly) {
      this.mode = 'local';
      const r = LS.get('caja:localRestaurant');
      if (!r) return 'restaurant';
      this.restaurant = r; this.loadCache(); return 'ready';
    }
    return 'setup';
  },

  async signIn(email, password) {
    const { data, error } = await this.sb.auth.signInWithPassword({ email, password });
    if (error) throw error;
    this.user = data.user;
    return this.loadRestaurants();
  },
  async signUp(email, password) {
    const { data, error } = await this.sb.auth.signUp({ email, password });
    if (error) throw error;
    if (!data.session) return 'confirm_email';
    this.user = data.user;
    return this.loadRestaurants();
  },
  async signOut() {
    if (this.sb) await this.sb.auth.signOut().catch(() => {});
    LS.del('caja:lastRestaurant');
    location.reload();
  },

  async loadRestaurants() {
    const { data, error } = await this.sb.from('restaurants').select('id,name,currency,takeout_float_cents,tax_bps,created_at').order('created_at');
    if (error) {
      const last = LS.get('caja:lastRestaurant');
      if (last) { this.restaurant = last; this.loadCache(); return 'ready'; }
      throw error;
    }
    this.restaurants = data || [];
    if (!this.restaurants.length) return 'restaurant';
    const pref = LS.get('caja:lastRestaurant');
    this.selectRestaurant(this.restaurants.find(r => r.id === pref?.id) || this.restaurants[0]);
    return 'ready';
  },

  selectRestaurant(r) {
    this.restaurant = r;
    LS.set('caja:lastRestaurant', r);
    this.loadCache();
    this.pull().catch(e => console.warn('pull', e));
  },

  async createRestaurant(name) {
    if (this.mode === 'local') {
      const r = { id: uuid(), name, currency: 'USD', takeout_float_cents: 10000, created_at: new Date().toISOString() };
      LS.set('caja:localRestaurant', r);
      this.restaurant = r; this.loadCache();
      return 'ready';
    }
    const { data, error } = await this.sb.rpc('create_restaurant', { p_name: name });
    if (error) throw error;
    await this.loadRestaurants();
    const r = this.restaurants.find(x => x.id === data);
    if (r) this.selectRestaurant(r);
    return 'ready';
  },

  async updateRestaurant(patch) {
    const r = { ...this.restaurant, ...patch };
    if (this.mode === 'local') { LS.set('caja:localRestaurant', r); }
    else {
      const { error } = await this.sb.from('restaurants').update(patch).eq('id', r.id);
      if (error) throw error;
      LS.set('caja:lastRestaurant', r);
    }
    this.restaurant = r;
    this.emit('data');
  },

  /* ------------------------------ caché local ------------------------------ */
  cacheKey() { return 'caja:v1:' + this.restaurant.id; },
  loadCache() {
    const c = LS.get(this.cacheKey(), null);
    this.data = emptyData();
    if (c) for (const t of TABLES) this.data[t] = Array.isArray(c.data?.[t]) ? c.data[t] : [];
    this.outbox = c?.outbox || [];
    this.failed = c?.failed || [];
    this.lastSync = c?.lastSync || null;
    this.emit('data');
  },
  saveCache() {
    const ok = LS.set(this.cacheKey(), { data: this.data, outbox: this.outbox, failed: this.failed, lastSync: this.lastSync });
    if (!ok) {
      // almacenamiento lleno: recortar historial antiguo ya sincronizado (los pendientes nunca se tocan)
      const pending = new Set(this.outbox.map(o => o.row.id));
      const cutoff = Date.now() - 30 * 864e5;
      for (const t of TABLES) if (t !== 'employees')
        this.data[t] = this.data[t].filter(r => pending.has(r.id) || Date.parse(r.client_at) > cutoff);
      LS.set(this.cacheKey(), { data: this.data, outbox: this.outbox, failed: this.failed, lastSync: this.lastSync });
    }
  },

  /* ------------------------------ escritura -------------------------------- */
  /** Inserta un registro inmutable. Devuelve la fila guardada localmente. */
  insert(table, row) {
    const full = { id: uuid(), restaurant_id: this.restaurant.id, client_at: new Date().toISOString(), ...row };
    this.data[table].push(full);
    if (this.mode === 'cloud') this.outbox.push({ op: 'insert', table, row: full });
    this.saveCache();
    this.emit('data');
    this.flush();
    return full;
  },

  /** Solo para configuración (empleados). Queda auditado en el servidor. */
  update(table, id, patch) {
    const row = this.data[table].find(r => r.id === id);
    if (!row) return;
    Object.assign(row, patch);
    if (this.mode === 'cloud') this.outbox.push({ op: 'update', table, row: { id, ...patch } });
    this.saveCache();
    this.emit('data');
    this.flush();
  },

  pendingIds() { return new Set(this.outbox.map(o => o.row.id)); },

  async flush() {
    if (this.mode !== 'cloud' || !this.sb || this.syncing || !this.outbox.length || !navigator.onLine) return;
    this.syncing = true; this.emit('sync');
    try {
      while (this.outbox.length) {
        const item = this.outbox[0];
        let res;
        if (item.op === 'insert') {
          res = await this.sb.from(item.table).upsert(item.row, { onConflict: 'id', ignoreDuplicates: true });
        } else {
          const { id, ...patch } = item.row;
          res = await this.sb.from(item.table).update(patch).eq('id', id);
        }
        if (res.error) {
          const e = res.error;
          const network = !e.code || /fetch|network|timeout/i.test(e.message || '');
          const auth = e.code === 'PGRST301' || /JWT/i.test(e.message || '');
          if (network || auth) break;           // reintentar después
          this.failed.push({ ...item, error: `${e.code}: ${e.message}`, at: new Date().toISOString() });
        }
        this.outbox.shift();
        this.saveCache();
      }
      if (!this.outbox.length) this.lastSync = new Date().toISOString();
    } catch (e) {
      console.warn('flush', e);
    } finally {
      this.syncing = false; this.saveCache(); this.emit('sync');
    }
  },

  retryFailed() {
    this.outbox.push(...this.failed.map(({ op, table, row }) => ({ op, table, row })));
    this.failed = [];
    this.saveCache(); this.flush();
  },

  /** Descarga el historial del servidor y lo mezcla con lo pendiente local. */
  async pull() {
    if (this.mode !== 'cloud' || !this.sb || !navigator.onLine) return;
    await this.flush();
    const since = new Date(Date.now() - HISTORY_DAYS * 864e5).toISOString();
    const rid = this.restaurant.id;
    const results = await Promise.all(TABLES.map(t => {
      let q = this.sb.from(t).select('*').eq('restaurant_id', rid);
      if (t !== 'employees') q = q.gte('client_at', since).order('client_at', { ascending: true }).limit(10000);
      return q;
    }));
    const pending = this.pendingIds();
    TABLES.forEach((t, i) => {
      const { data, error } = results[i];
      if (error) { console.warn('pull', t, error); return; }
      const local = this.data[t].filter(r => pending.has(r.id));
      const ids = new Set(data.map(r => r.id));
      this.data[t] = [...data, ...local.filter(r => !ids.has(r.id))];
    });
    this.lastSync = new Date().toISOString();
    this.saveCache();
    this.emit('data');
  },
};
