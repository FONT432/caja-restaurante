import test from 'node:test';
import assert from 'node:assert/strict';
import { parseToast, splitLine, similarity } from '../public/js/scanparse.js';
import { MENU } from '../public/js/menu.js';

const ITEMS = MENU.flatMap(c => c.items);

test('splitLine: cantidad, precio y errores típicos del OCR', () => {
  assert.deepEqual(splitLine('2 Miso Soup   $10.00'), { text: 'Miso Soup', qty: 2, cents: 1000, unit: null, negative: false });
  assert.deepEqual(splitLine('Salmon Skin Roll  S11.OO'), { text: 'Salmon Skin Roll', qty: 1, cents: 1100, unit: null, negative: false });
  assert.deepEqual(splitLine('Dragon Roll x2 $38,00'), { text: 'Dragon Roll', qty: 2, cents: 3800, unit: null, negative: false });
  assert.equal(splitLine('Server: Maria'), null);
});

test('similarity tolera letras mal leídas y orden distinto', () => {
  assert.ok(similarity('CALIFORNlA R0LL', 'california roll') > 0.7);
  assert.ok(similarity('Nigiri Salmon', 'salmon nigiri') > 0.95);
  assert.ok(similarity('Miso Soup', 'Dragon Roll') < 0.3);
});

test('parseToast: pantalla típica de Toast con totales', () => {
  const text = `Table 12   Guest 2
Server: Ana
1 Salmon Skin Roll      $11.00
2 Miso Soup             $10.00
1 Calfornia Rol         $10.00
   no cucumber
Subtotal                $31.00
Tax                      $2.17
Total                   $33.17
Balance Due             $33.17`;
  const r = parseToast(text, ITEMS);
  assert.equal(r.lines.length, 3);
  assert.deepEqual(r.lines.map(l => [l.name, l.qty, l.unit_cents, l.status]), [
    ['SALMON SKIN ROLL', 1, 1100, 'ok'],
    ['MISO SOUP', 2, 500, 'ok'],
    ['CALIFORNIA ROLL', 1, 1000, 'ok'],
  ]);
  assert.equal(r.subtotal_cents, 3100);
  assert.equal(r.tax_cents, 217);
  assert.equal(r.total_cents, 3317);
  assert.equal(r.agrees, true);
});

test('parseToast: si el OCR lee mal un precio, usa el del menú (cuadra con el subtotal)', () => {
  const r = parseToast('Salmon Skin Roll $11.08\nMiso Soup $5.00\nSubtotal $16.00', ITEMS);
  const roll = r.lines.find(l => /SALMON SKIN/.test(l.name));
  assert.equal(roll.unit_cents, 1100);
  assert.equal(r.agrees, true);
});

test('parseToast: producto que no está en el menú usa el precio de Toast', () => {
  const r = parseToast('Birthday Candle Special  $3.50\nTotal $3.50', ITEMS);
  assert.equal(r.lines[0].name, 'Birthday Candle Special');
  assert.equal(r.lines[0].unit_cents, 350);
  assert.equal(r.agrees, true);
});

test('parseToast: si Toast tiene otro precio y su subtotal lo confirma, gana Toast', () => {
  const r = parseToast('Miso Soup $6.00\nSubtotal $6.00', ITEMS);
  assert.equal(r.lines[0].name, 'MISO SOUP');
  assert.equal(r.lines[0].unit_cents, 600);
  assert.equal(r.lines[0].status, 'ok');
  assert.equal(r.agrees, true);
});

test('parseToast: quita texto de otros botones pegado al inicio y conserva la cantidad', () => {
  const r = parseToast('Desserts 2 Miso Soup $10.00\nSEEIE 1 California Roll $10.00\nSubtotal $20.00', ITEMS);
  assert.deepEqual(r.lines.map(l => [l.name, l.qty, l.unit_cents]), [['MISO SOUP', 2, 500], ['CALIFORNIA ROLL', 1, 1000]]);
  assert.equal(r.agrees, true);
});

test('rebuildRows: arma renglones con foto inclinada', async () => {
  const { rebuildRows } = await import('../public/js/scanparse.js');
  const W = (text, x, y, w = 80) => ({ text, bbox: { x0: x, y0: y - 10 + x * 0.05, x1: x + w, y1: y + 10 + x * 0.05 }, baseline: { x0: x, y0: y + 8 + x * 0.05, x1: x + w, y1: y + 8 + (x + w) * 0.05 } });
  const txt = rebuildRows([W('$11.00', 600, 100), W('1', 100, 100, 12), W('Salmon', 120, 100), W('Skin', 210, 100), W('Roll', 300, 100), W('2', 100, 150, 12), W('Miso', 120, 150), W('Soup', 210, 150), W('$10.00', 600, 150)]);
  assert.equal(txt, '1 Salmon Skin Roll $11.00\n2 Miso Soup $10.00');
});

// Texto real leído de una foto de Toast Go (pantalla con renglones verdes y letras blancas)
const TOAST_GO = `Pay $23.76 ——
1 CHEESE MAKI    $400 $4.00  i   =
© 1 STEAK(NEW YORK      $18.00 $18.00    ¥       i
STRIP 7 02)                pa—      ol        =
TERIYAKI
MEDIUM
Sent 6:48 PM
FRIED RICE SOUPS OR SALADS`;

test('splitLine: dos precios (unitario y total), "$400" sin punto y basura al final', () => {
  assert.deepEqual(splitLine('1 CHEESE MAKI    $400 $4.00  i   ='), { text: 'CHEESE MAKI', qty: 1, cents: 400, unit: 400, negative: false });
  assert.deepEqual(splitLine('2 MISO SOUP $5.00 $10.00'), { text: 'MISO SOUP', qty: 2, cents: 1000, unit: 500, negative: false });
  assert.deepEqual(splitLine('MISO SOUP $5.00 $10.00'), { text: 'MISO SOUP', qty: 2, cents: 1000, unit: 500, negative: false });
  assert.equal(splitLine('Pay $23.76 ——').cents, 2376);
});

test('parseToast: pantalla real de Toast Go — precio de Toast, nombre en 2 renglones, total del botón Pay', () => {
  const r = parseToast(TOAST_GO, ITEMS);
  assert.deepEqual(r.lines.map(l => [l.name, l.qty, l.unit_cents, l.status]), [
    ['CHEESE MAKI', 1, 400, 'ok'],                       // en Toast cuesta $4.00 (en la web $8.00): gana Toast
    ['STEAK(NEW YORK STRIP 7 OZ)', 1, 1800, 'ok'],
  ]);
  assert.equal(r.total_cents, 2376);
  assert.equal(r.tax_cents, 176);
  assert.equal(r.tax_inferred, true);
  assert.equal(r.agrees, true);
  assert.equal(parseToast(TOAST_GO, ITEMS, { taxBps: 800 }).agrees, true);
  assert.equal(parseToast(TOAST_GO, ITEMS, { taxBps: 700 }).agrees, false);   // con 7 % no cuadra: revisar
});

test('parseToast: si falta un plato, el total de Toast no cuadra', () => {
  const r = parseToast('Pay $23.76\n1 CHEESE MAKI $4.00 $4.00', ITEMS);
  assert.equal(r.agrees, false);
});

// Toast Go parte los nombres largos en 2-3 renglones y a veces el OCR pierde el nombre de un plato.
const TOAST_GO_WRAP = `Pay
$41.58
1 CHEESE $4.00 $4.00
MAKI
Sent 6:48 PM
2 MISO $10.00
6:48 PM
$18.00
YORK STRIP
TERIYAKI
Sent 6:48 PM
1 CALIFORNIA $650 $650
ROLL
Sent 6:48 PM`;

test('parseToast: nombres partidos en varios renglones, precio sin nombre y "Pay" partido', () => {
  const r = parseToast(TOAST_GO_WRAP, ITEMS, { taxBps: 800 });
  assert.deepEqual(r.lines.map(l => [l.name, l.qty, l.unit_cents]), [
    ['CHEESE MAKI', 1, 400], ['MISO SOUP', 2, 500], ['YORK STRIP', 1, 1800], ['CALIFORNIA ROLL', 1, 650],
  ]);
  assert.equal(r.total_cents, 4158);
  assert.equal(r.tax_cents, 308);
  assert.equal(r.agrees, true);
  // si no se leyó ningún nombre para $18.00, el precio igual se agrega (marcado para revisar)
  const r2 = parseToast(TOAST_GO_WRAP.replace('YORK STRIP\nTERIYAKI\n', ''), ITEMS, { taxBps: 800 });
  const u = r2.lines.find(l => l.unnamed);
  assert.equal(u.unit_cents, 1800);
  assert.equal(u.status, 'check');
  assert.equal(r2.agrees, true);
});

test('parseToast: un modificador no cambia el plato', () => {
  const r = parseToast(`1 CALIFORNIA ROLL $10.00\nTERIYAKI\nMEDIUM\nSent 6:48 PM\nTotal $10.80`, ITEMS);
  assert.deepEqual(r.lines.map(l => [l.name, l.unit_cents]), [['CALIFORNIA ROLL', 1000]]);
});

test('parseToast: paréntesis en 3 renglones ("702)") y modificadores debajo', () => {
  const r = parseToast(`Print Pay $41.58
1 STEAK(NEW $18.00 $18.00
YORK STRIP
702)
TERIYAKI
MEDIUM
Sent 6:48 PM
CALIFORNIA $650 $6.50
ROLL`, ITEMS);
  assert.deepEqual(r.lines.map(l => [l.name, l.unit_cents]), [['STEAK(NEW YORK STRIP 7 OZ)', 1800], ['CALIFORNIA ROLL', 650]]);
  assert.equal(r.total_cents, 4158);
});
