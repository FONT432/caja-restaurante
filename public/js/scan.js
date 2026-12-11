/**
 * Cámara + lectura de texto (OCR) de la pantalla de Toast.
 * Todo corre en el teléfono: el motor (Tesseract) está dentro de la app en /vendor/tesseract,
 * así que no se envía ninguna foto a internet.
 */
import { parseToast, rebuildRows, betterRead } from './scanparse.js';

const BASE = '/vendor/tesseract';
let workerP = null;

function loadScript(src) {
  return new Promise((ok, fail) => {
    if (window.Tesseract) return ok();
    const s = document.createElement('script');
    s.src = src; s.onload = ok; s.onerror = () => fail(new Error('No se pudo cargar el lector'));
    document.head.appendChild(s);
  });
}

/** Prepara el lector una sola vez (la primera vez descarga ~3 MB; después queda guardado). */
export function ocrReady() {
  if (!workerP) {
    workerP = (async () => {
      await loadScript(`${BASE}/tesseract.min.js`);
      const w = await window.Tesseract.createWorker('eng', 1, {
        workerPath: `${BASE}/worker.min.js`, corePath: BASE, langPath: `${BASE}/lang`,
        workerBlobURL: false, gzip: true,
      });
      await w.setParameters({ preserve_interword_spaces: '1' });
      return w;
    })();
    workerP.catch(() => { workerP = null; });
  }
  return workerP;
}

export async function startCamera(video) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('no_camera');
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
  });
  video.srcObject = stream;
  video.setAttribute('playsinline', '');
  video.muted = true;
  await video.play();
  return stream;
}
export function stopCamera(stream) { try { stream?.getTracks().forEach(t => t.stop()); } catch { /* */ } }

/**
 * Foto -> imagen en blanco y negro lista para leer.
 * Usamos el canal "más blanco" (el mínimo de R, G, B): las letras blancas de Toast quedan blancas
 * y los fondos de color (verde, azul, rojo) se vuelven oscuros. Después ponemos letras negras sobre
 * fondo claro, que es como mejor lee el motor. Sirve también para pantallas claras con letras oscuras.
 */
export function prepare(source, mode = 'auto') {
  const sw = source.videoWidth || source.naturalWidth || source.width;
  const sh = source.videoHeight || source.naturalHeight || source.height;
  const scale = Math.min(3, 1800 / Math.max(sw, sh));   // letras pequeñas: agrandar
  const w = Math.round(sw * scale), h = Math.round(sh * scale);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high';
  g.drawImage(source, 0, 0, w, h);
  const img = g.getImageData(0, 0, w, h); const d = img.data;
  const n = w * h; const v = new Uint8Array(n); const hist = new Uint32Array(256);
  for (let i = 0, j = 0; j < n; i += 4, j++) { const m = Math.min(d[i], d[i + 1], d[i + 2]); v[j] = m; hist[m]++; }
  const pct = q => { let acc = 0; for (let k = 0; k < 256; k++) { acc += hist[k]; if (acc >= n * q) return k; } return 255; };
  const lo = pct(0.01), hi = pct(0.99), mid = (lo + hi) / 2, range = Math.max(1, hi - lo);
  let bright = 0; for (let k = Math.ceil(mid); k < 256; k++) bright += hist[k];
  const invert = bright / n < 0.4;   // poco claro = letras claras sobre fondo oscuro/de color
  for (let i = 0, j = 0; j < n; i += 4, j++) {
    let y = Math.max(0, Math.min(255, ((v[j] - lo) * 255) / range));
    if (invert) y = 255 - y;
    d[i] = d[i + 1] = d[i + 2] = y;
  }
  if (mode === 'light') lighten(d);
  g.putImageData(img, 0, 0);
  return c;
}

/**
 * Aclara los grises oscuros sin tocar las letras negras: el botón "Pay $41.58" celeste con letras
 * blancas queda gris oscuro con letras negras, y el motor lo confunde con una mancha.
 */
function lighten(d) {
  const lut = new Uint8Array(256);
  for (let k = 0; k < 256; k++) lut[k] = Math.round(255 * Math.pow(k / 255, 0.4));
  for (let i = 0; i < d.length; i += 4) d[i] = d[i + 1] = d[i + 2] = lut[d[i]];
}

/**
 * Lee una imagen/video y devuelve la orden encontrada.
 * 1ª lectura: palabra por palabra y armamos los renglones por posición (aguanta fotos inclinadas
 * y botones de colores al lado). Si no cuadra con el total de Toast, 2ª lectura por renglones.
 */
export async function readOrder(source, menuItems, opts = {}) {
  const w = await ocrReady();
  const plain = prepare(source);
  let light = null;
  // 1) palabra por palabra + renglones por posición (aguanta fotos inclinadas),
  // 2) renglón por renglón, 3) con los grises aclarados (botones de colores claros).
  const passes = [
    async () => rebuildRows(await words(w, plain)),
    async () => (await recog(w, plain, '6')).text,
    async () => rebuildRows(await words(w, light ||= prepare(source, 'light'))),
  ];
  let best = null;
  for (const run of passes) {
    const text = await run();
    const cur = { text, ...parseToast(text, menuItems, opts) };
    best = best ? merge(betterRead(best, cur), best === betterRead(best, cur) ? cur : best, menuItems, opts) : cur;
    if (best.agrees === true) break;
  }
  window.__taroLastScan = best.text;   // para soporte: ver lo que leyó la cámara
  return best;
}

async function recog(w, img, psm) {
  await w.setParameters({ tessedit_pageseg_mode: psm });
  return (await w.recognize(img)).data;
}
const words = async (w, img) => (await recog(w, img, '11')).words || [];

/** Si una lectura vio los platos y la otra vio los totales, los juntamos. */
function merge(chosen, rest, menuItems, opts) {
  const extra = [];
  const $ = c => `$${(c / 100).toFixed(2)}`;
  if (chosen.subtotal_cents == null && rest.subtotal_cents != null) extra.push(`Subtotal ${$(rest.subtotal_cents)}`);
  if (chosen.tax_cents == null && rest.tax_cents != null && !rest.tax_inferred) extra.push(`Tax ${$(rest.tax_cents)}`);
  if (chosen.total_cents == null && rest.total_cents != null) extra.push(`Total ${$(rest.total_cents)}`);
  if (!extra.length) return chosen;
  const text = chosen.text + '\n' + extra.join('\n');
  return { text, ...parseToast(text, menuItems, opts) };
}

export function fileToImage(file) {
  return new Promise((ok, fail) => {
    const url = URL.createObjectURL(file);
    const im = new Image();
    im.onload = () => { ok(im); setTimeout(() => URL.revokeObjectURL(url), 1000); };
    im.onerror = () => fail(new Error('bad_image'));
    im.src = url;
  });
}
