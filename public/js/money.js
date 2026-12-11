/**
 * money.js — motor matemático de la caja.
 *
 * REGLA DE ORO: todo el dinero se maneja en CENTAVOS ENTEROS (Number entero seguro).
 * Nunca se usan decimales flotantes para sumar, restar o dividir dinero.
 * Este módulo es puro (sin DOM, sin red) y está cubierto por tests/money.test.mjs.
 */

/** Denominaciones USD en centavos, de mayor a menor. */
export const DENOMS = [
  { v: 10000, kind: 'bill', label: '$100' },
  { v: 5000,  kind: 'bill', label: '$50' },
  { v: 2000,  kind: 'bill', label: '$20' },
  { v: 1000,  kind: 'bill', label: '$10' },
  { v: 500,   kind: 'bill', label: '$5' },
  { v: 100,   kind: 'bill', label: '$1' },
  { v: 25,    kind: 'coin', label: '25¢' },
  { v: 10,    kind: 'coin', label: '10¢' },
  { v: 5,     kind: 'coin', label: '5¢' },
  { v: 1,     kind: 'coin', label: '1¢' },
];
export const DENOM_VALUES = DENOMS.map(d => d.v);
const DENOM_SET = new Set(DENOM_VALUES);

/** Máximo aceptado en cualquier monto: $9,999,999.99 */
export const MAX_CENTS = 999999999;

/* ------------------------------------------------------------------ */
/* Parseo y formato                                                    */
/* ------------------------------------------------------------------ */

/**
 * Convierte texto a centavos enteros SIN pasar por float.
 * Acepta "12", "12.5", "12.50", "$1,234.56", "12,50" (coma decimal).
 * Devuelve null si el texto no es un monto válido.
 */
export function parseMoney(input) {
  if (typeof input === 'number') {
    if (!Number.isFinite(input) || input < 0) return null;
    input = input.toFixed(2);
  }
  let s = String(input ?? '').trim().replace(/[$\s]/g, '');
  if (s === '') return null;
  const hasDot = s.includes('.');
  const hasComma = s.includes(',');
  if (hasDot && hasComma) s = s.replace(/,/g, '');              // 1,234.56
  else if (hasComma && /^\d+,\d{1,2}$/.test(s)) s = s.replace(',', '.'); // 12,50
  else if (hasComma) s = s.replace(/,/g, '');                    // 1,234
  const m = /^(\d+)(?:\.(\d{0,2}))?$/.exec(s);
  if (!m) return null;
  const whole = m[1].replace(/^0+(?=\d)/, '');
  if (whole.length > 7) return null;
  const cents = Number(whole) * 100 + Number(((m[2] || '') + '00').slice(0, 2));
  return cents > MAX_CENTS ? null : cents;
}

/** Formatea centavos: 123456 -> "$1,234.56"; -500 -> "-$5.00" */
export function fmt(cents) {
  if (!Number.isFinite(cents)) cents = 0;
  const neg = cents < 0;
  const abs = Math.abs(Math.trunc(cents));
  const whole = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const frac = String(abs % 100).padStart(2, '0');
  return (neg ? '-$' : '$') + whole + '.' + frac;
}

/** Formatea con signo explícito (+/-), útil para diferencias. */
export function fmtSigned(cents) {
  return (cents > 0 ? '+' : '') + fmt(cents);
}

/* ------------------------------------------------------------------ */
/* Conteos por denominación ({ "2000": 3, "500": 1 } = 3×$20 + 1×$5)  */
/* ------------------------------------------------------------------ */

/** Limpia un conteo: solo denominaciones válidas, enteros >= 0, sin ceros. */
export function normCounts(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw)) {
    const d = Number(k);
    const c = Math.trunc(Number(v));
    if (DENOM_SET.has(d) && Number.isSafeInteger(c) && c > 0) out[d] = c;
  }
  return out;
}

/** Suma total en centavos de un conteo (acepta conteos negativos, para deltas). */
export function countsTotal(counts) {
  let s = 0;
  for (const [k, v] of Object.entries(counts || {})) s += Number(k) * Math.trunc(Number(v) || 0);
  return s;
}

/** Cantidad total de piezas (billetes + monedas). */
export function countsPieces(counts) {
  let s = 0;
  for (const v of Object.values(counts || {})) s += Math.trunc(Number(v) || 0);
  return s;
}

export function addCounts(a, b) {
  const out = { ...(a || {}) };
  for (const [k, v] of Object.entries(b || {})) out[k] = (out[k] || 0) + v;
  return clean(out);
}

export function subCounts(a, b) {
  const out = { ...(a || {}) };
  for (const [k, v] of Object.entries(b || {})) out[k] = (out[k] || 0) - v;
  return clean(out);
}

function clean(c) {
  const out = {};
  for (const [k, v] of Object.entries(c)) if (v) out[k] = v;
  return out;
}

/** true si ninguna denominación queda negativa. */
export function countsNonNegative(c) {
  return Object.values(c || {}).every(v => v >= 0);
}

/* ------------------------------------------------------------------ */
/* Cambio exacto con inventario limitado                               */
/* ------------------------------------------------------------------ */

/**
 * Forma `amount` centavos usando SOLO lo que hay en `inventory`,
 * con la menor cantidad de piezas posible.
 * Devuelve el conteo a entregar, o null si es físicamente imposible.
 *
 * 1) Intento voraz (óptimo para USD cuando hay suficientes piezas).
 * 2) Si falla, programación dinámica acotada (exacta) — encuentra solución
 *    aunque el voraz no pueda (ej. dar $30 con 3×$10 y 1×$20 sin $5).
 */
export function makeChange(amount, inventory, denoms = DENOM_VALUES) {
  if (!Number.isSafeInteger(amount) || amount < 0) return null;
  if (amount === 0) return {};
  const inv = {};
  for (const d of denoms) inv[d] = Math.max(0, Math.trunc((inventory || {})[d] || 0));

  // 1) voraz
  let rem = amount;
  const greedy = {};
  for (const d of denoms) {
    if (rem <= 0) break;
    const take = Math.min(Math.floor(rem / d), inv[d]);
    if (take > 0) { greedy[d] = take; rem -= take * d; }
  }
  if (rem === 0) return greedy;

  // 2) DP acotada (mochila 0/1 con división binaria), mínimo de piezas
  if (amount > 200000) return null; // > $2,000 de cambio: no es un caso real
  const items = [];
  for (const d of denoms) {
    let c = Math.min(inv[d], Math.floor(amount / d));
    let k = 1;
    while (c > 0) {
      const n = Math.min(k, c);
      items.push({ d, n, w: d * n });
      c -= n; k *= 2;
    }
  }
  const INF = 0x3fffffff;
  const dp = new Int32Array(amount + 1).fill(INF);
  dp[0] = 0;
  const took = items.map(() => new Uint8Array(amount + 1));
  for (let i = 0; i < items.length; i++) {
    const { n, w } = items[i];
    const t = took[i];
    for (let a = amount; a >= w; a--) {
      const cand = dp[a - w] + n;
      if (cand < dp[a]) { dp[a] = cand; t[a] = 1; }
    }
  }
  if (dp[amount] >= INF) return null;
  const out = {};
  let a = amount;
  for (let i = items.length - 1; i >= 0 && a > 0; i--) {
    if (took[i][a]) { out[items[i].d] = (out[items[i].d] || 0) + items[i].n; a -= items[i].w; }
  }
  return a === 0 ? out : null;
}

/** Descomposición "natural" de un monto con piezas ilimitadas (cómo suele pagar un cliente). */
export function naturalCounts(amount) {
  const out = {};
  let rem = amount;
  for (const d of DENOM_VALUES) {
    const c = Math.floor(rem / d);
    if (c > 0) { out[d] = c; rem -= c * d; }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Cobro en efectivo                                                   */
/* ------------------------------------------------------------------ */

/**
 * Botones rápidos de "recibido" estilo POS.
 * total 1345 ($13.45) -> [1345, 1400, 1500, 2000, 5000, 10000]
 */
export function tenderSuggestions(total) {
  if (!Number.isSafeInteger(total) || total <= 0) return [];
  const set = new Set([total]);
  for (const step of [100, 500, 1000, 2000, 5000, 10000]) {
    const v = Math.ceil(total / step) * step;
    if (v > total) set.add(v);
  }
  return [...set].sort((a, b) => a - b).slice(0, 6);
}

/**
 * Calcula una venta en efectivo.
 * @param total          monto a cobrar (centavos)
 * @param tenderedCounts piezas que entregó el cliente
 * @param drawerCounts   inventario actual de la caja (antes de la venta)
 * @returns {status, tendered, due, change, changeCounts, usedTendered}
 *   status: 'empty' | 'insufficient' | 'no_change' | 'ok'
 */
export function cashSale(total, tenderedCounts, drawerCounts) {
  const tendered = countsTotal(tenderedCounts);
  if (!total || total <= 0) return { status: 'empty', tendered, due: 0, change: 0, changeCounts: null };
  if (tendered < total) return { status: 'insufficient', tendered, due: total - tendered, change: 0, changeCounts: null };
  const change = tendered - total;
  if (change === 0) return { status: 'ok', tendered, due: 0, change: 0, changeCounts: {}, usedTendered: false };
  // Primero sin tocar lo que acaba de dar el cliente (lo normal en caja);
  // si no alcanza, se permite usar sus piezas (siguen estando físicamente en la caja).
  let cc = makeChange(change, drawerCounts);
  let usedTendered = false;
  if (!cc) { cc = makeChange(change, addCounts(drawerCounts, tenderedCounts)); usedTendered = !!cc; }
  return { status: cc ? 'ok' : 'no_change', tendered, due: 0, change, changeCounts: cc, usedTendered };
}

/* ------------------------------------------------------------------ */
/* Estado de una sesión de caja                                        */
/* ------------------------------------------------------------------ */

/**
 * Reconstruye el inventario esperado de la caja a partir de los eventos.
 * Cada transacción tiene in_counts (entra a la caja) y out_counts (sale).
 * Las transacciones anuladas no cuentan.
 */
export function drawerState(session, txs, voidedIds = new Set()) {
  let counts = { ...(session?.opening_counts || {}) };
  const sum = { sales: 0, salesCount: 0, paidIn: 0, paidOut: 0, adjust: 0, voided: 0, voidedCount: 0 };
  for (const tx of txs) {
    if (session && tx.session_id !== session.id) continue;
    if (voidedIds.has(tx.id)) {
      if (tx.kind === 'sale') { sum.voided += tx.amount_cents; sum.voidedCount++; }
      continue;
    }
    counts = subCounts(addCounts(counts, tx.in_counts || {}), tx.out_counts || {});
    if (tx.kind === 'sale') { sum.sales += tx.amount_cents; sum.salesCount++; }
    else if (tx.kind === 'paid_in') sum.paidIn += tx.amount_cents;
    else if (tx.kind === 'paid_out') sum.paidOut += tx.amount_cents;
    else if (tx.kind === 'adjust') sum.adjust += tx.amount_cents;
  }
  const opening = countsTotal(session?.opening_counts || {});
  const expected = countsTotal(counts);
  return { counts, expected, opening, consistent: countsNonNegative(counts), ...sum };
}

/** Delta de un recuento: qué entra y qué sale para pasar de `expected` a `counted`. */
export function recountDelta(expectedCounts, countedCounts) {
  const inC = {}, outC = {};
  for (const d of DENOM_VALUES) {
    const diff = (countedCounts[d] || 0) - (expectedCounts[d] || 0);
    if (diff > 0) inC[d] = diff;
    else if (diff < 0) outC[d] = -diff;
  }
  return { in_counts: inC, out_counts: outC, amount: countsTotal(inC) - countsTotal(outC) };
}

/* ------------------------------------------------------------------ */
/* Cierre de Take Out                                                  */
/* ------------------------------------------------------------------ */

/**
 * Lógica original del cierre:
 *   contado  = suma de la caja
 *   retirar  = contado - fondo
 *   propina  = retirar - ventas
 *   queda    = fondo
 * Turno noche: propina / 2 (el centavo impar va a la persona 1).
 *
 * Además arma el PLAN FÍSICO: qué piezas quedan de fondo, cuáles van a
 * Take Out y cuáles son la propina de cada persona. Todas las pilas
 * suman exactamente su monto, o se indica que hay que cambiar billetes.
 */
export function takeoutClose({ counts, salesCents, floatCents, shift }) {
  const c = normCounts(counts);
  const counted = countsTotal(c);
  const sales = Math.max(0, Math.trunc(salesCents || 0));
  const float = Math.max(0, Math.trunc(floatCents || 0));
  const base = { counted, sales, float, withdraw: 0, tips: 0, tip1: 0, tip2: 0, plan: null, shift };

  if (counted === 0) return { ...base, status: 'empty' };
  if (counted < float) return { ...base, status: 'low', diff: float - counted };
  const withdraw = counted - float;
  if (sales === 0) return { ...base, withdraw, status: 'no_sales' };
  const tips = withdraw - sales;
  if (tips < 0) return { ...base, withdraw, tips, status: 'short', diff: -tips };

  const night = shift === 'night';
  const tip2 = night ? Math.floor(tips / 2) : 0;
  const tip1 = tips - tip2;
  const res = { ...base, withdraw, tips, tip1, tip2, status: 'ok' };
  res.plan = planTakeout(c, { float, sales, tip1, tip2 });
  return res;
}

function planTakeout(counts, { float, sales, tip1, tip2 }) {
  const tryOrder = (order) => {
    let rest = { ...counts };
    const piles = {};
    for (const key of order) {
      const amt = { tip1, tip2, sales, float }[key];
      const pile = makeChange(amt, rest);
      if (!pile) return null;
      piles[key] = pile;
      rest = subCounts(rest, pile);
    }
    return piles;
  };
  // A) Sacar el retiro con billetes grandes (deja billetes chicos de fondo = cambio útil),
  //    luego separar propinas del retiro; lo que sobra es exactamente la venta.
  const wd = makeChange(sales + tip1 + tip2, counts);
  if (wd) {
    const t1 = makeChange(tip1, wd);
    if (t1) {
      const r1 = subCounts(wd, t1);
      const t2 = makeChange(tip2, r1);
      if (t2) return { ok: true, float: subCounts(counts, wd), sales: subCounts(r1, t2), tip1: t1, tip2: t2 };
    }
  }
  // B) Respaldo: formar propinas primero desde toda la caja, luego el fondo.
  for (const order of [['tip1', 'tip2', 'sales'], ['tip2', 'tip1', 'sales'], ['tip1', 'tip2', 'float']]) {
    const p = tryOrder(order);
    if (p) {
      const used = Object.values(p).reduce((acc, x) => addCounts(acc, x), {});
      const rest = subCounts(counts, used); // la pila que no se formó es exactamente lo que sobra
      return { ok: true, float: p.float || rest, sales: p.sales || rest, tip1: p.tip1, tip2: p.tip2 };
    }
  }
  return { ok: false };
}

/* ------------------------------------------------------------------ */
/* Utilidades                                                          */
/* ------------------------------------------------------------------ */

/** Divide centavos entre n personas de forma exacta (los centavos sobrantes van a las primeras). */
export function splitEven(cents, n) {
  const base = Math.floor(cents / n);
  let extra = cents - base * n;
  return Array.from({ length: n }, () => base + (extra-- > 0 ? 1 : 0));
}

/* ------------------------------------------------------------------ */
/* Sugerir qué billete cambiar cuando NO hay cambio exacto             */
/* ------------------------------------------------------------------ */

/** Formas comunes de "romper" una pieza en piezas más chicas (lo que te da un banco o el gerente). */
export const BREAKS = {
  10000: [{ 2000: 5 }, { 5000: 1, 2000: 2, 1000: 1 }],
  5000:  [{ 2000: 2, 1000: 1 }, { 2000: 2, 500: 2 }, { 1000: 5 }],
  2000:  [{ 1000: 1, 500: 2 }, { 1000: 2 }, { 1000: 1, 500: 1, 100: 5 }, { 500: 4 }],
  1000:  [{ 500: 2 }, { 500: 1, 100: 5 }, { 100: 10 }],
  500:   [{ 100: 5 }],
  100:   [{ 25: 4 }, { 25: 3, 10: 2, 5: 1 }, { 25: 2, 10: 4, 5: 2 }],
  25:    [{ 10: 2, 5: 1 }, { 5: 5 }, { 10: 2, 1: 5 }],
  10:    [{ 5: 2 }, { 5: 1, 1: 5 }, { 1: 10 }],
  5:     [{ 1: 5 }],
};

/**
 * Cuando no se puede dar el cambio exacto, busca UN billete/moneda de la caja
 * (o de lo que entregó el cliente) que, cambiado por piezas más chicas, permita
 * dar el cambio exacto. Prueba primero las piezas más chicas (el cambio más fácil de conseguir).
 * @returns {{give:number, into:object, changeCounts:object}|null}
 */
export function suggestBreak(change, drawerCounts, tenderedCounts = {}) {
  if (!Number.isSafeInteger(change) || change <= 0) return null;
  const pool = addCounts(drawerCounts, tenderedCounts);
  for (const d of [...DENOM_VALUES].reverse()) {
    if (!((pool[d] || 0) > 0) || !BREAKS[d]) continue;
    for (const into of BREAKS[d]) {
      const after = addCounts(subCounts(pool, { [d]: 1 }), into);
      const cc = makeChange(change, after);
      if (cc) return { give: d, into, changeCounts: cc };
    }
  }
  return null;
}

/** Pasos para contar el cambio en voz alta: [655 -> 500, 600, 625, 650, 655] */
export function countUpSteps(changeCounts) {
  const steps = [];
  let acc = 0;
  for (const d of DENOM_VALUES) {
    for (let i = 0; i < (changeCounts?.[d] || 0); i++) { acc += d; steps.push({ d, acc }); }
  }
  return steps;
}

/* ------------------------------------------------------------------ */
/* Pedido por menú                                                     */
/* ------------------------------------------------------------------ */

/** Impuesto en centavos, redondeo comercial (half-up). bps = puntos base (700 = 7%). */
export function taxFor(subtotal, bps) {
  if (!bps) return 0;
  return Math.floor((subtotal * bps + 5000) / 10000);
}

/** lines: [{price_cents, qty}] -> {subtotal, tax, total, count} */
export function orderTotals(lines, bps = 0) {
  let subtotal = 0, count = 0;
  for (const l of lines || []) {
    const q = Math.max(0, Math.trunc(l.qty || 0));
    subtotal += Math.trunc(l.price_cents) * q;
    count += q;
  }
  const tax = taxFor(subtotal, bps);
  return { subtotal, tax, total: subtotal + tax, count };
}

/* ------------------------------------------------------------------ */
/* Fondo fijo de cada caja (ej. siempre deja $100 o $200)               */
/* ------------------------------------------------------------------ */
/**
 * Divide lo contado en: lo que se queda en la caja (fondo fijo exacto) y lo que se retira.
 * Retira con billetes grandes para que en la caja queden billetes chicos (sirven para dar cambio).
 * Devuelve { ok, keep, withdraw, withdrawCents, short } — short > 0 si no alcanza para el fondo.
 */
export function floatPlan(counts, floatCents) {
  const c = normCounts(counts);
  const total = countsTotal(c);
  if (total < floatCents) return { ok: false, short: floatCents - total, keep: c, withdraw: {}, withdrawCents: 0 };
  const w = makeChange(total - floatCents, c);
  if (w) return { ok: true, short: 0, keep: subCounts(c, w), withdraw: w, withdrawCents: total - floatCents };
  const k = makeChange(floatCents, c);
  if (k) return { ok: true, short: 0, keep: k, withdraw: subCounts(c, k), withdrawCents: total - floatCents };
  return { ok: false, short: 0, keep: c, withdraw: {}, withdrawCents: total - floatCents };
}
