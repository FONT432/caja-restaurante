import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseMoney, fmt, countsTotal, makeChange, cashSale, tenderSuggestions,
  drawerState, takeoutClose, recountDelta, addCounts, subCounts, splitEven,
  DENOM_VALUES, naturalCounts,
} from '../public/js/money.js';

test('parseMoney: sin errores de punto flotante', () => {
  assert.equal(parseMoney('0.1'), 10);
  assert.equal(parseMoney('0.29'), 29);       // 0.29*100 = 28.999… en float
  assert.equal(parseMoney('1.005'), null);    // más de 2 decimales: inválido
  assert.equal(parseMoney('19.99'), 1999);
  assert.equal(parseMoney('$1,234.56'), 123456);
  assert.equal(parseMoney('12,50'), 1250);
  assert.equal(parseMoney('1,234'), 123400);
  assert.equal(parseMoney('12.'), 1200);
  assert.equal(parseMoney(''), null);
  assert.equal(parseMoney('abc'), null);
  assert.equal(parseMoney('-5'), null);
  assert.equal(parseMoney(4.35), 435);
});

test('fmt', () => {
  assert.equal(fmt(0), '$0.00');
  assert.equal(fmt(5), '$0.05');
  assert.equal(fmt(123456789), '$1,234,567.89');
  assert.equal(fmt(-250), '-$2.50');
});

test('makeChange: voraz normal', () => {
  const inv = { 2000: 5, 1000: 5, 500: 5, 100: 10, 25: 10, 10: 10, 5: 10, 1: 10 };
  assert.deepEqual(makeChange(655, inv), { 500: 1, 100: 1, 25: 2, 5: 1 });
});

test('makeChange: encuentra solución cuando el voraz falla', () => {
  // dar $30 con 1×$20 y 3×$10 está bien; pero dar $60 con 1×$50 y 3×$20 → voraz toma $50 y se queda con $10 sin poder.
  assert.deepEqual(makeChange(6000, { 5000: 1, 2000: 3 }), { 2000: 3 });
  // 0.30 con 1×25¢ y 3×10¢ (sin 5¢): voraz falla, DP da 3×10¢
  assert.deepEqual(makeChange(30, { 25: 1, 10: 3 }), { 10: 3 });
});

test('makeChange: imposible devuelve null', () => {
  assert.equal(makeChange(500, { 2000: 3 }), null);
  assert.equal(makeChange(1, {}), null);
  assert.deepEqual(makeChange(0, {}), {});
});

function bruteCanMake(amount, inv) {
  const ds = Object.keys(inv).map(Number).sort((a, b) => b - a);
  const go = (i, rem) => {
    if (rem === 0) return true;
    if (i >= ds.length) return false;
    for (let k = Math.min(inv[ds[i]], Math.floor(rem / ds[i])); k >= 0; k--) if (go(i + 1, rem - k * ds[i])) return true;
    return false;
  };
  return go(0, amount);
}

test('makeChange: propiedad aleatoria vs fuerza bruta (3000 casos)', () => {
  let seed = 42;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  for (let i = 0; i < 3000; i++) {
    const inv = {};
    for (const d of DENOM_VALUES) if (rnd(3)) inv[d] = rnd(5);
    const amount = rnd(15000);
    const r = makeChange(amount, inv);
    const possible = bruteCanMake(amount, inv);
    assert.equal(r !== null, possible, `amount=${amount} inv=${JSON.stringify(inv)}`);
    if (r) {
      assert.equal(countsTotal(r), amount);
      for (const [d, c] of Object.entries(r)) assert.ok(c <= (inv[d] || 0), 'usa más piezas de las que hay');
    }
  }
});

test('tenderSuggestions estilo POS', () => {
  assert.deepEqual(tenderSuggestions(1345), [1345, 1400, 1500, 2000, 5000, 10000]);
  assert.deepEqual(tenderSuggestions(2000), [2000, 5000, 10000]);
  assert.deepEqual(tenderSuggestions(0), []);
});

test('cashSale: cambio correcto con inventario', () => {
  const drawer = { 1000: 2, 500: 2, 100: 10, 25: 8, 10: 5, 5: 5, 1: 10 };
  const r = cashSale(1345, { 2000: 1 }, drawer);
  assert.equal(r.status, 'ok');
  assert.equal(r.change, 655);
  assert.equal(countsTotal(r.changeCounts), 655);
  assert.equal(cashSale(1345, { 1000: 1 }, drawer).status, 'insufficient');
  assert.equal(cashSale(1345, { 1000: 1 }, drawer).due, 345);
  assert.equal(cashSale(1000, { 2000: 1 }, {}).status, 'no_change');
  // exacto
  const ex = cashSale(1345, naturalCounts(1345), {});
  assert.equal(ex.status, 'ok'); assert.equal(ex.change, 0);
});

test('drawerState: apertura + ventas - anuladas', () => {
  const s = { id: 's1', opening_counts: { 2000: 2, 500: 4, 100: 10 } }; // $70
  const txs = [
    { id: 'a', session_id: 's1', kind: 'sale', amount_cents: 1500, in_counts: { 2000: 1 }, out_counts: { 500: 1 } },
    { id: 'b', session_id: 's1', kind: 'sale', amount_cents: 800, in_counts: { 1000: 1 }, out_counts: { 100: 2 } },
    { id: 'c', session_id: 's1', kind: 'paid_out', amount_cents: 500, in_counts: {}, out_counts: { 500: 1 } },
    { id: 'x', session_id: 'otra', kind: 'sale', amount_cents: 999, in_counts: { 1000: 1 }, out_counts: { 1: 1 } },
  ];
  const st = drawerState(s, txs, new Set(['b']));
  assert.equal(st.opening, 7000);
  assert.equal(st.sales, 1500);
  assert.equal(st.voided, 800);
  assert.equal(st.expected, 7000 + 1500 - 500);
  assert.deepEqual(st.counts, { 2000: 3, 500: 2, 100: 10 });
});

test('recountDelta', () => {
  const d = recountDelta({ 2000: 2, 100: 5 }, { 2000: 1, 100: 25 });
  assert.deepEqual(d, { in_counts: { 100: 20 }, out_counts: { 2000: 1 }, amount: 0 });
});

test('takeoutClose: lógica original (fondo $100)', () => {
  const counts = { 10000: 1, 5000: 2, 2000: 3, 1000: 2, 500: 3, 100: 7 }; // 100+100+60+20+15+7 = 302
  const r = takeoutClose({ counts, salesCents: 15000, floatCents: 10000, shift: 'day' });
  assert.equal(r.status, 'ok');
  assert.equal(r.counted, 30200);
  assert.equal(r.withdraw, 20200);
  assert.equal(r.tips, 5200);
  assert.equal(r.tip1, 5200); assert.equal(r.tip2, 0);
  assert.ok(r.plan.ok);
  assert.equal(countsTotal(r.plan.float), 10000);
  assert.equal(countsTotal(r.plan.sales), 15000);
  assert.equal(countsTotal(r.plan.tip1), 5200);
  // las pilas reconstruyen exactamente la caja
  const all = [r.plan.float, r.plan.sales, r.plan.tip1, r.plan.tip2].reduce(addCounts, {});
  assert.deepEqual(subCounts(all, counts), {});
});

test('takeoutClose: turno noche divide exacto, centavo impar a persona 1', () => {
  const r = takeoutClose({ counts: { 10000: 1, 2000: 1, 100: 3, 1: 1 }, salesCents: 1000, floatCents: 10000, shift: 'night' });
  // contado 123.01, retirar 23.01, propina 13.01 → 6.51 / 6.50
  assert.equal(r.tips, 1301);
  assert.equal(r.tip1, 651); assert.equal(r.tip2, 650);
  assert.equal(r.tip1 + r.tip2, r.tips);
});

test('takeoutClose: estados de error', () => {
  assert.equal(takeoutClose({ counts: {}, salesCents: 0, floatCents: 10000 }).status, 'empty');
  assert.equal(takeoutClose({ counts: { 5000: 1 }, salesCents: 0, floatCents: 10000 }).status, 'low');
  assert.equal(takeoutClose({ counts: { 10000: 2 }, salesCents: 0, floatCents: 10000 }).status, 'no_sales');
  const s = takeoutClose({ counts: { 10000: 2 }, salesCents: 15000, floatCents: 10000 });
  assert.equal(s.status, 'short'); assert.equal(s.diff, 5000);
});

test('takeoutClose: propiedad aleatoria — las pilas siempre cuadran', () => {
  let seed = 7;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  let planned = 0;
  for (let i = 0; i < 1500; i++) {
    const counts = {};
    for (const d of [10000, 5000, 2000, 1000, 500, 100]) counts[d] = rnd(6);
    const counted = countsTotal(counts);
    if (counted < 10000) continue;
    const sales = rnd(Math.floor((counted - 10000) / 100) + 1) * 100;
    if (!sales) continue;
    const r = takeoutClose({ counts, salesCents: sales, floatCents: 10000, shift: rnd(2) ? 'night' : 'day' });
    assert.equal(r.status, 'ok');
    assert.equal(r.withdraw, r.sales + r.tips);
    assert.equal(r.tip1 + r.tip2, r.tips);
    if (r.plan.ok) {
      planned++;
      assert.equal(countsTotal(r.plan.float), 10000);
      assert.equal(countsTotal(r.plan.sales), r.sales);
      assert.equal(countsTotal(r.plan.tip1), r.tip1);
      assert.equal(countsTotal(r.plan.tip2), r.tip2);
      for (const p of [r.plan.float, r.plan.sales, r.plan.tip1, r.plan.tip2])
        for (const v of Object.values(p)) assert.ok(v > 0);
      const all = [r.plan.float, r.plan.sales, r.plan.tip1, r.plan.tip2].reduce(addCounts, {});
      assert.deepEqual(subCounts(all, counts), {});
    }
  }
  assert.ok(planned > 100);
});

test('splitEven', () => {
  assert.deepEqual(splitEven(1001, 2), [501, 500]);
  assert.deepEqual(splitEven(1000, 3), [334, 333, 333]);
});

import { suggestBreak, countUpSteps, orderTotals, taxFor, BREAKS } from '../public/js/money.js';

test('BREAKS: cada cambio de billete conserva el valor', () => {
  for (const [d, list] of Object.entries(BREAKS)) for (const into of list) assert.equal(countsTotal(into), Number(d));
});

test('suggestBreak: sin monedas, sugiere cambiar un $1 por monedas', () => {
  // caja: 2×$20, 3×$1, sin monedas. Cobro $13.45, paga $20 -> cambio $6.55
  const drawer = { 2000: 2, 500: 1, 100: 3 };
  assert.equal(cashSale(1345, { 2000: 1 }, drawer).status, 'no_change');
  const s = suggestBreak(655, drawer, { 2000: 1 });
  assert.equal(s.give, 100);
  assert.equal(countsTotal(s.changeCounts), 655);
  const after = addCounts(subCounts(addCounts(drawer, { 2000: 1 }), { 100: 1 }), s.into);
  for (const [d, c] of Object.entries(s.changeCounts)) assert.ok(c <= after[d]);
});

test('suggestBreak: solo billetes grandes, sugiere romper un $20', () => {
  const s = suggestBreak(1500, { 2000: 3 }, { 2000: 1 });
  assert.equal(s.give, 2000);
  assert.equal(countsTotal(s.changeCounts), 1500);
});

test('suggestBreak: propiedad — si sugiere, el cambio es posible tras el cambio de billete', () => {
  let seed = 99; const rnd = n => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  for (let i = 0; i < 800; i++) {
    const inv = {}; for (const d of DENOM_VALUES) if (rnd(2)) inv[d] = rnd(4);
    const change = 1 + rnd(9999);
    const s = suggestBreak(change, inv);
    if (!s) continue;
    const after = addCounts(subCounts(inv, { [s.give]: 1 }), s.into);
    assert.equal(countsTotal(s.changeCounts), change);
    for (const [d, c] of Object.entries(s.changeCounts)) assert.ok(c <= (after[d] || 0));
  }
});

test('countUpSteps', () => {
  assert.deepEqual(countUpSteps({ 500: 1, 100: 1, 25: 2, 5: 1 }).map(s => s.acc), [500, 600, 625, 650, 655]);
});

test('orderTotals + impuesto half-up', () => {
  assert.equal(taxFor(1000, 700), 70);
  assert.equal(taxFor(1050, 700), 74);   // 73.5 -> 74
  assert.equal(taxFor(1007, 700), 70);   // 70.49 -> 70
  const o = orderTotals([{ price_cents: 1295, qty: 2 }, { price_cents: 450, qty: 1 }], 700);
  assert.deepEqual(o, { subtotal: 3040, tax: 213, total: 3253, count: 3 });
  assert.deepEqual(orderTotals([], 700), { subtotal: 0, tax: 0, total: 0, count: 0 });
});

test('floatPlan: deja el fondo fijo exacto y retira con billetes grandes', async () => {
  const { floatPlan, countsTotal } = await import('../public/js/money.js');
  const p = floatPlan({ 5000: 2, 2000: 3, 500: 4, 100: 10, 25: 4 }, 10000);
  assert.equal(p.ok, true);
  assert.equal(countsTotal(p.keep), 10000);
  assert.equal(p.withdrawCents, countsTotal({ 5000: 2, 2000: 3, 500: 4, 100: 10, 25: 4 }) - 10000);
  assert.equal(countsTotal(p.withdraw), p.withdrawCents);
  assert.ok((p.keep[100] || 0) >= 1, 'los billetes chicos se quedan');
  assert.deepEqual(floatPlan({ 2000: 4 }, 10000).short, 2000);
  assert.equal(floatPlan({ 2000: 6 }, 10000).ok, true);
  assert.equal(floatPlan({ 5000: 1, 2000: 1 }, 6000).ok, false);
});
