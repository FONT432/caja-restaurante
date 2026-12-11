/**
 * Lee el texto de una foto de la pantalla de Toast (OCR) y lo convierte en
 * productos con precio. Es una función pura (sin cámara), con pruebas en tests/.
 *
 * Estrategia:
 *  1. Cada renglón con un precio al final ("2 California Roll   $20.00") es un producto.
 *  2. Renglones de totales (Subtotal, Tax, Total, Balance due) se guardan para comprobar.
 *  3. El nombre se compara con el menú (aunque el OCR lea mal alguna letra) para usar
 *     el nombre y el precio EXACTO del menú.
 *  4. Si el precio de Toast y el del menú no coinciden, gana el que cuadre con el
 *     subtotal que muestra Toast; si nada cuadra, se marca para revisar.
 */

const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const clean = s => norm(s).replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

function bigrams(s) {
  const x = ` ${s} `; const m = new Map();
  for (let i = 0; i < x.length - 1; i++) { const g = x.slice(i, i + 2); m.set(g, (m.get(g) || 0) + 1); }
  return m;
}
/** Parecido entre dos textos de 0 a 1 (coeficiente de Dice sobre pares de letras). */
export function similarity(a, b) {
  a = clean(a); b = clean(b);
  if (!a || !b) return 0;
  if (a === b) return 1;
  const A = bigrams(a), B = bigrams(b);
  let inter = 0, na = 0, nb = 0;
  for (const v of A.values()) na += v;
  for (const v of B.values()) nb += v;
  for (const [g, v] of A) inter += Math.min(v, B.get(g) || 0);
  let s = (2 * inter) / (na + nb);
  // mismas palabras en otro orden ("Nigiri Salmon" = "Salmon Nigiri")
  const ta = a.split(' ').sort().join(' '), tb = b.split(' ').sort().join(' ');
  if (ta === tb) s = Math.max(s, 0.97);
  return s;
}

/** Corrige confusiones típicas del OCR dentro de un número: O→0, l/I/|→1, S→5, B→8. */
const fixDigits = s => s.replace(/[Oo]/g, '0').replace(/[lI|]/g, '1').replace(/S/g, '5').replace(/B/g, '8');
const hasLetters = s => /[A-Za-zÀ-ÿ]{2,}/.test(s);

/**
 * Lee un precio suelto: "$4.00", "S4.00" ($ leído como S), "$400" (el punto no se vio: Toast
 * siempre muestra 2 decimales, así que son 400 centavos), "4,00". Devuelve centavos o null.
 */
export function parsePrice(tok) {
  let t = String(tok).trim().replace(/[,;:]+$/, m => (m === ',' ? '' : ''));
  const negative = /^[-—–]/.test(t); if (negative) t = t.slice(1);
  let dollar = false;
  if (/^\$/.test(t)) { dollar = true; t = t.slice(1); }
  else if (/^S(?=[\dOoIl|B])/.test(t)) { dollar = true; t = t.slice(1); }
  if (!/^[\dOoIl|SB.,]+$/.test(t) || !/\d/.test(t)) return null;
  t = fixDigits(t);
  let cents = null;
  if (/^\d{1,4}[.,]\d{2}$/.test(t)) cents = Math.round(Number(t.replace(',', '.')) * 100);
  else if (dollar && /^\d{3,6}$/.test(t)) cents = Number(t);                  // "$400" -> $4.00
  else if (dollar && /^\d{1,4}[.,]$/.test(t)) cents = Number(t.slice(0, -1)) * 100; // "$18." -> $18.00
  return cents == null ? null : { cents, negative };
}

/** Pedacitos que el OCR inventa al final o al inicio del renglón ("|", "=", "i", "¥", "©"). */
const isJunk = tok => !/[A-Za-z0-9$]/.test(tok) || (tok.length <= 2 && !/\d/.test(tok) && !/^[A-Za-z]{2}$/.test(tok));

/**
 * Separa un renglón de Toast:
 *   "1 CHEESE MAKI  $4.00  $4.00"  -> { text:'CHEESE MAKI', qty:1, unit:400, cents:400 }
 *   "2 Miso Soup   $10.00"         -> { text:'Miso Soup',   qty:2, unit:null, cents:1000 }
 * cents = importe del renglón (último precio). unit = precio unitario si Toast muestra los dos.
 */
export function splitLine(raw) {
  let toks = String(raw).replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  while (toks.length && isJunk(toks[toks.length - 1]) && !parsePrice(toks[toks.length - 1])) toks.pop();
  const prices = [];
  while (toks.length && prices.length < 2) {
    const p = parsePrice(toks[toks.length - 1]);
    if (!p) break;
    prices.unshift(p); toks.pop();
  }
  if (!prices.length) return null;
  while (toks.length && isJunk(toks[0]) && !/^[\[(|]?\d{1,2}[\])|]?$/.test(toks[0])) toks.shift();
  let text = toks.join(' ').replace(/[$•·*_=~]+/g, ' ').replace(/\s+/g, ' ').trim();
  let qty = 1, qtyShown = false, q;
  if ((q = text.match(/^[\[(|]?\s*(\d{1,2})\s*[\])|]?\s*[xX×]?\s+(.+)$/))) { qty = Number(q[1]); text = q[2]; qtyShown = true; }
  else if ((q = text.match(/^(.+?)\s+[xX×]\s*(\d{1,2})$/))) { text = q[1]; qty = Number(q[2]); qtyShown = true; }
  else if ((q = text.match(/^(.+?)\s+@\s*\$?[\d.,]+$/))) { text = q[1]; }
  const cents = prices[prices.length - 1].cents;
  let unit = prices.length === 2 ? prices[0].cents : null;
  if (unit) {
    // con precio unitario y total, la cantidad sale de la división (más confiable que el número leído)
    if (unit > 0 && cents % unit === 0 && cents / unit >= 1 && cents / unit <= 99) { if (!qtyShown || unit * qty !== cents) qty = cents / unit; }
    else unit = null;   // no cuadran: el primero no era un precio unitario
  }
  if (qty < 1) qty = 1;
  return { text: tidyName(text), qty, cents, unit, negative: prices[prices.length - 1].negative };
}
const tidyName = s => s.replace(/(\d)\s*[0O][Z2]\b/g, '$1 OZ').replace(/\b(\d{1,2})[0O][Z2]\)/g, '$1 OZ)').replace(/\s+/g, ' ').trim();

const RE_SUB = /\bsub\s*-?\s*tota[l1]\b/i;
const RE_TAX = /\b(tax|impuesto|iva)\b/i;
const RE_TOTAL = /\b(tota[l1]|balance\s*due|amount\s*due|total\s*due|a\s*pagar|pay|charge)\b/i;
const RE_SENT = /^\W*(sent|enviado|fired|hold)\b|\b\d{1,2}:\d{2}\s*[ap]\.?m\b/i;
const RE_HEADER = /^(share|appetizers?|entrees?|entradas?|sides?|drinks?|bebidas?|desserts?|postres?|seat\s*\d*|guest\s*\d*|table\s*\d*|mesa\s*\d*|add\s+items?|print|order|orden)$/i;
const isHeader = s => RE_HEADER.test(clean(s));
const RE_SKIP = /\b(tip|gratuity|propina|discount|descuento|payment|paid|pagado|cash|efectivo|change|cambio|visa|master\s*card|amex|discover|card|tarjeta|credit|debit|refund|void|comp|service\s*charge|cargo)\b/i;

/**
 * @param {string} text  texto del OCR
 * @param {Array<{id,name,price_cents}>} items  menú plano (para limpiar nombres y corregir lecturas dudosas)
 * @param {{taxBps?:number}} opts  impuesto configurado (para comprobar el total de Toast)
 * @returns {{lines, subtotal_cents, tax_cents, total_cents, sum_cents, agrees, tax_inferred}}
 *
 * El precio que manda es el de Toast (es lo que se le cobra al cliente). El menú solo se usa
 * para escribir bien el nombre y para corregir un número mal leído cuando el subtotal lo confirma.
 */
export function parseToast(text, items, opts = {}) {
  const menu = items.filter(i => i.price_cents != null).map(i => ({ ...i, key: clean(i.name.replace(/·/g, ' ')) }));
  const out = { lines: [], subtotal_cents: null, tax_cents: null, total_cents: null, tax_inferred: false };
  // Toast Go parte los nombres en varios renglones dentro del cuadro verde:
  //   "1 CHEESE   $4.00 $4.00" / "MAKI"   y   "1 STEAK(NEW  $18.00 $18.00" / "YORK STRIP" / "7 OZ)"
  // open = último plato que todavía puede recibir el resto de su nombre.
  // orphan = precio que el OCR leyó sin nombre ("$18.00" solo): el nombre suele venir abajo.
  let open = null, orphan = null, prevName = null;
  const push = line => { out.lines.push(line); return line; };
  const closeOrphan = () => {
    if (!orphan) return;
    const name = prevName && !isHeader(prevName) ? prevName : '';
    const line = name ? bestMatch({ ...orphan, text: name }, menu) : unnamed(orphan);
    push(line); orphan = null;
  };
  for (const raw of String(text).split(/\r?\n/)) {
    const p = splitLine(raw);
    const words = raw.replace(/\s+/g, ' ').trim();
    if (!p) {
      if (RE_SENT.test(words)) { closeOrphan(); open = null; prevName = null; continue; }
      const parenOpen = open && /\([^)]*$/.test(open.p.text);
      if (!hasLetters(words) && !(parenOpen && /^\W*\d[\w ]{0,6}\)/.test(words))) continue;   // "7 02)" cierra "STEAK(NEW YORK STRIP
      const extra = words.replace(/^[^A-Za-z0-9(]+/, '').replace(/[^A-Za-z0-9)]+$/, '').replace(/\).*$/, ')');
      if (orphan && !isHeader(extra) && !RE_SKIP.test(extra)) {
        const line = push(bestMatch({ ...orphan, text: tidyName(extra) }, menu));
        open = { p: line.p, line, tries: 0 }; orphan = null; prevName = null; continue;
      }
      if (open && open.tries < 3 && extra.split(' ').length <= 4) {
        const np = { ...open.p, text: tidyName(`${open.p.text} ${extra}`) };
        const nl = bestMatch(np, menu);
        // solo si el nombre completo se parece MÁS a un plato y ese plato también se parece a lo que ya teníamos
        // (así "TERIYAKI" no convierte "STEAK(...)" en "SHRIMP TERIYAKI")
        const closedParen = /\([^)]*\)/.test(open.p.text);
        const better = !closedParen && nl.menu_unit != null && similarity(open.p.text, nl.name) >= 0.5 &&
          (open.line.menu_unit == null || nl.score > open.line.score + 0.05);
        // con paréntesis abierto seguimos pegando renglones, pero no más de 3 ni algo sin ")" después del 2º
        if ((parenOpen && (open.tries < 2 || /\)/.test(extra))) || better) {
          out.lines[out.lines.indexOf(open.line)] = nl;
          open = { p: np, line: nl, tries: open.tries + 1 };
          continue;
        }
        open = null;   // es un modificador ("TERIYAKI", "MEDIUM") o algo de la pantalla
      }
      prevName = extra;
      continue;
    }
    closeOrphan(); open = null;
    const head = p.text;
    if (RE_SUB.test(head)) { out.subtotal_cents = p.cents; continue; }
    if (RE_TAX.test(head)) { out.tax_cents = (out.tax_cents || 0) + p.cents; continue; }
    if (RE_TOTAL.test(head) && head.split(' ').length <= 4) { out.total_cents = Math.max(out.total_cents || 0, p.cents); continue; }
    if (RE_SKIP.test(head) || p.negative) continue;
    if (clean(head).replace(/[0-9 ]/g, '').length < 3) {
      // solo precio: si el renglón de arriba era "Pay"/"Total", es el total; si no, un plato sin nombre
      if (prevName && RE_TOTAL.test(prevName) && prevName.split(' ').length <= 3) out.total_cents = Math.max(out.total_cents || 0, p.cents);
      else if (prevName && RE_SUB.test(prevName)) out.subtotal_cents = p.cents;
      else if (prevName && RE_TAX.test(prevName)) out.tax_cents = (out.tax_cents || 0) + p.cents;
      else if (p.cents > 0) { orphan = p; continue; }
      prevName = null; continue;
    }
    prevName = null;
    const line = push(bestMatch(p, menu));
    open = { p, line, tries: 0 };
  }
  closeOrphan();
  // un precio suelto que en realidad era el total/subtotal (el "Pay $X" partido en dos)
  out.lines = out.lines.filter(l => !(l.unnamed && [out.total_cents, out.subtotal_cents].includes(l.toast_unit * l.qty) && out.lines.length > 1));

  const sum = pick => out.lines.reduce((a, l) => a + pick(l) * l.qty, 0);
  let target = out.subtotal_cents ?? (out.total_cents != null && out.tax_cents != null ? out.total_cents - out.tax_cents : null);
  // ¿El OCR leyó mal algún número? Si con los precios del menú cuadra el subtotal y con lo leído no, corregimos.
  const fixWithMenu = target != null && sum(l => l.toast_unit) !== target && sum(l => (l.pair_ok ? l.toast_unit : l.menu_unit ?? l.toast_unit)) === target;
  for (const l of out.lines) {
    l.unit_cents = fixWithMenu && !l.pair_ok && l.menu_unit != null ? l.menu_unit : l.toast_unit;
  }
  out.sum_cents = sum(l => l.unit_cents);

  // Toast a veces solo muestra el total (botón "Pay $23.76"): el impuesto es total − platos.
  let taxOk = null;
  if (target == null && out.total_cents != null && out.lines.length) {
    const inferred = out.total_cents - out.sum_cents;
    const bps = opts.taxBps || 0;
    if (inferred >= 0 && inferred <= Math.ceil(out.sum_cents * 0.12)) {
      out.tax_cents = inferred; out.tax_inferred = true; target = out.sum_cents;
      taxOk = bps ? Math.abs(inferred - Math.floor((out.sum_cents * bps + 5000) / 10000)) <= out.lines.length
                  : inferred >= out.sum_cents * 0.05 && inferred <= out.sum_cents * 0.105 || inferred === 0;
    } else taxOk = false;
  }
  out.agrees = target != null ? out.sum_cents === target && taxOk !== false : (taxOk === false ? false : null);
  for (const l of out.lines) l.status = l.unnamed ? 'check' : l.pair_ok || l.menu_unit === l.unit_cents || out.agrees === true ? 'ok' : 'check';
  return out;
}

/**
 * El OCR a veces pega al inicio texto de otros botones de la pantalla ("Desserts 1 California Roll").
 * Probamos quitando las primeras palabras y nos quedamos con la versión que mejor coincide con el menú.
 */
function bestMatch(p, menu) {
  const tokens = p.text.split(' ');
  let best = matchLine(p, menu);
  for (let k = 1; k < Math.min(tokens.length, 5); k++) {
    const qTok = tokens[k - 1];
    if (/\([^)]*$/.test(tokens.slice(0, k).join(' '))) break;   // no cortar dentro de un paréntesis
    const sub = { ...p, text: tokens.slice(k).join(' '), qty: /^\d{1,2}$/.test(qTok) && Number(qTok) > 0 && !p.unit ? Number(qTok) : p.qty };
    if (clean(sub.text).replace(/[0-9 ]/g, '').length < 3) break;
    const c = matchLine(sub, menu);
    if (c.menu_unit != null && (best.menu_unit == null || c.score > best.score + 0.05)) best = c;
    else if (best.menu_unit == null && /^\d{1,2}$/.test(qTok) && k <= 3) best = c;   // "basura 2 Plato raro": quedarnos con lo de después del número
  }
  best.p = p;
  return best;
}

/** Precio que se leyó sin nombre: se agrega igual (para que la cuenta cuadre) y se marca para revisar. */
function unnamed(p) {
  const unit = p.unit ?? (p.qty > 1 && p.cents % p.qty === 0 ? p.cents / p.qty : p.cents);
  return { id: null, name: '', raw: '', unnamed: true, qty: p.unit ? p.qty : (unit === p.cents ? 1 : p.qty), toast_unit: unit, menu_unit: null,
           pair_ok: !!p.unit && p.unit * p.qty === p.cents, score: 0, p };
}

function matchLine(p, menu) {
  // precio por unidad según Toast: si muestra los dos precios, el primero es el unitario;
  // si muestra uno solo y hay cantidad, suele ser el total del renglón
  const unitCands = p.unit ? [p.unit] : p.qty > 1 && p.cents % p.qty === 0 ? [p.cents / p.qty, p.cents] : [p.cents];
  let best = null, bestScore = 0, bestPriced = null, bestPricedScore = 0;
  for (const it of menu) {
    const s = similarity(p.text, it.key);
    if (s > bestScore) { best = it; bestScore = s; }
    if (unitCands.includes(it.price_cents) && s > bestPricedScore) { bestPriced = it; bestPricedScore = s; }
  }
  let m = null;
  if (bestPriced && bestPricedScore >= 0.45 && bestPricedScore >= bestScore - 0.15) m = bestPriced;
  else if (best && bestScore >= 0.62) m = best;
  const toastUnit = p.unit ?? (m && unitCands.includes(m.price_cents) ? m.price_cents : unitCands[0]);
  return {
    id: m ? m.id : null,
    name: m ? m.name : p.text,
    raw: p.text,
    qty: p.qty,
    toast_unit: toastUnit,
    menu_unit: m ? m.price_cents : null,
    pair_ok: !!p.unit && p.unit * p.qty === p.cents,
    score: Math.round((m ? (m === bestPriced ? bestPricedScore : bestScore) : bestScore) * 100) / 100,
  };
}

/**
 * Reconstruye los renglones a partir de la posición de cada palabra (aunque la foto esté inclinada).
 * words: [{ text, bbox:{x0,y0,x1,y1}, baseline:{x0,y0,x1,y1} }] tal como los da Tesseract.
 */
export function rebuildRows(words) {
  const ws = words.filter(w => w && String(w.text || '').trim() && w.bbox);
  if (!ws.length) return '';
  const med = a => { const b = [...a].sort((x, y) => x - y); return b.length ? b[b.length >> 1] : 0; };
  const slopes = ws.filter(w => w.baseline && w.baseline.x1 - w.baseline.x0 > 40).map(w => (w.baseline.y1 - w.baseline.y0) / (w.baseline.x1 - w.baseline.x0));
  const slope = Math.max(-0.2, Math.min(0.2, med(slopes)));
  const h = Math.max(4, med(ws.map(w => w.bbox.y1 - w.bbox.y0)));
  const pts = ws.map(w => {
    const cx = (w.bbox.x0 + w.bbox.x1) / 2, cy = (w.bbox.y0 + w.bbox.y1) / 2;
    return { text: String(w.text).trim(), x: w.bbox.x0, y: cy - slope * cx };
  }).sort((a, b) => a.y - b.y);
  const rows = [];
  for (const p of pts) {
    const r = rows[rows.length - 1];
    if (r && Math.abs(p.y - r.y) <= 0.6 * h) { r.items.push(p); r.y = r.items.reduce((a, q) => a + q.y, 0) / r.items.length; }
    else rows.push({ y: p.y, items: [p] });
  }
  return rows.map(r => r.items.sort((a, b) => a.x - b.x).map(q => q.text).join(' ')).join('\n');
}

/** Cuál lectura es mejor: la que cuadra con Toast, luego la que reconoce más platos del menú. */
export function betterRead(a, b) {
  const rank = r => [r.agrees === true ? 1 : 0, r.lines.filter(l => l.status !== 'unknown').length, r.lines.length, r.total_cents ? 1 : 0];
  const ra = rank(a), rb = rank(b);
  for (let i = 0; i < ra.length; i++) if (ra[i] !== rb[i]) return ra[i] > rb[i] ? a : b;
  return a;
}
