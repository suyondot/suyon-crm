// Talla con su número de jean / cintura (24 dic 2026, pedido de Jordan): «S (28)». La S va de 28 a 30 y la empaquetadora no
// sabía cuál poner. El número sale de lo que la clienta escribió en su chat y viaja en cada prenda del pedido (item.cintura);
// item.talla sigue siendo solo «S» (stock, reportes y tallas no cambian).
import { recognize } from './bot.js';
import { tallaOf } from './catalogo.js';
import { now } from './util.js';

const LETRA = '(?:XXL|XL|XS|S|M|L)';
const NUM = '\\d{2}(?:\\s*[\\/-]\\s*\\d{2})?';
const vale = (n) => n >= 24 && n <= 46;
export const limpiaCintura = (x) => {
  const m = String(x ?? '').match(/\d{2}/g) || [];
  return [...new Set(m.map(Number).filter(vale))].slice(0, 2).join('/');
};

export const tallaTxt = (it) => [String(it?.talla || '').trim(), it?.talla && it?.cintura ? `(${it.cintura})` : ''].filter(Boolean).join(' ');

// «S (28): Negro · M (32): Vino» → texto sin los números + { S: '28', M: '32' }
export function separarCintura(texto) {
  const mapa = {};
  const limpio = String(texto || '').replace(new RegExp(`(^|[^\\p{L}])(${LETRA})\\s*\\((${NUM})\\)`, 'giu'), (all, a, t, n) => {
    const c = limpiaCintura(n);
    if (!c) return all;
    mapa[t.toUpperCase() === 'XXL' ? 'XL' : t.toUpperCase()] = c;
    return `${a}${t}`;
  });
  return { limpio, mapa };
}

const plano = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[*_¿¡]/g, '');
const PAR = '(\\d{2})(?:\\s*(?:o|u|y|a|al|-|\\/|,)\\s*(\\d{2}))?(?!\\d)';
const NO_ES = '(?!\\s*(?:anos|ano|kilos?|kg|k\\b|cm|metros?|soles|%|:|\\.\\d|de (?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|set|sep|oct|nov|dic)))';
// Solo el número (con o sin la letra): «28», «S 28», «28 S», «30 o 32», «28 de jean»
const SOLO = new RegExp(`^\\s*(?:(?:hola|buenas|mejor|si|ok|mi|seria|una|un|talla|la|es|soy|uso|en|jean|de|xs|s|m|l|xl)\\b[\\s,.():/-]*)*${PAR}[\\s,.():/-]*(?:(?:de|en|jean|cintura|talla|la|o|xs|s|m|l|xl|gracias|por favor)\\b[\\s,.():/-]*)*[!?]*\\s*$`, 'i');
const ANTES = new RegExp(`\\b(?:talla|jeans?|cintura|pantalon(?:es)?|uso|soy|numero)\\b([^\\d\\n]{0,18})${PAR}${NO_ES}`, 'gi');
const DESPUES = new RegExp(`(?:^|[^\\d])${PAR}\\s*(?:de|en)\\s+(?:jean|cintura|pantalon|talla)`, 'gi');
const LUGAR = /\b(?:mz|mza|manzana|lt|lote|av|avenida|jr|jiron|calle|cdra|cuadra|psje|pasaje|km|urb|dpto|piso|block|edad|peso|pago|cuesta|precio)\b|s\/|#/;

// Números de jean que la clienta dijo en un mensaje: [28] o [28, 30]
export function numerosDeJean(texto) {
  const out = [];
  for (const linea of plano(texto).split('\n')) {
    if (linea.length > 300) continue;
    const mete = (a, b) => [a, b].forEach((x) => x && vale(Number(x)) && !out.includes(Number(x)) && out.push(Number(x)));
    const s = linea.match(SOLO);
    if (s) {
      mete(s[1], s[2]);
      continue;
    }
    for (const m of linea.matchAll(ANTES)) if (!LUGAR.test(m[1])) mete(m[2], m[3]);
    for (const m of linea.matchAll(DESPUES)) mete(m[1], m[2]);
  }
  return out;
}

// A cada prenda sin número le pone el que la clienta dijo. textos = del más nuevo al más viejo; de(n) = talla de ese número.
// Si el número no va con la talla del pedido (dijo 28 y lleva L) no se pone nada: no se adivina.
export function ponerCintura(items, textos, de) {
  const tallas = [...new Set((items || []).map((i) => String(i.talla || '').toUpperCase()).filter((t) => new RegExp(`^${LETRA}$`).test(t)))];
  if (!tallas.length) return items;
  const dichos = textos.map(numerosDeJean).filter((x) => x.length);
  const mapa = {};
  for (const t of tallas) {
    const exacto = (n) => de(n) === t;
    // En el límite (30 = S o M) vale la talla que eligió; con varias tallas en el pedido solo el número exacto
    const cerca = (n) => [n, n - 1, n + 1, n - 2, n + 2].some(exacto);
    const ok = tallas.length === 1 ? cerca : exacto;
    const d = dichos.find((ns) => ns.some(ok));
    if (d) mapa[t] = limpiaCintura(d.filter(ok).join('/'));
  }
  return items.map((i) => (i.cintura != null || !mapa[String(i.talla || '').toUpperCase()] ? i : { ...i, cintura: mapa[String(i.talla).toUpperCase()] }));
}

// Lo que ella escribió en 21 días (también sus notas de voz) y los rangos de talla de su tienda (los del flujo del bot)
export async function cinturasDelChat(env, storeId, chatId, items) {
  if (!chatId || !(items || []).some((i) => i.talla && i.cintura == null)) return items;
  const [ms, fl] = await Promise.all([
    env.DB.prepare("SELECT body, transcript FROM messages WHERE chat_id = ? AND direction = 'in' AND created_at > ? ORDER BY id DESC LIMIT 150").bind(chatId, now() - 21 * 864e5).all(),
    env.DB.prepare('SELECT graph FROM bot_flows WHERE store_id = ? ORDER BY active DESC, id DESC LIMIT 1').bind(storeId).first(),
  ]);
  let ops = null;
  try {
    ops = Object.values(JSON.parse(fl?.graph || '{}').nodes || {}).find((n) => n.type === 'recognize' && (n.var || 'talla') === 'talla')?.options || null;
  } catch {}
  const de = (n) => String((ops && recognize(String(n), ops)) || tallaOf(String(n)) || '').toUpperCase();
  return ponerCintura(items, ms.results.map((m) => m.transcript || m.body || ''), de);
}

// Pedido ya creado sin el número: se completa (al agendar y al imprimir su etiqueta). Devuelve el pedido como quedó.
export async function completarCintura(env, o) {
  try {
    const items = JSON.parse(o?.items || '[]');
    const nuevos = await cinturasDelChat(env, o.store_id, o.chat_id, items);
    const txt = JSON.stringify(nuevos);
    if (nuevos === items || txt === JSON.stringify(items)) return o;
    await env.DB.prepare('UPDATE orders SET items = ? WHERE id = ? AND items = ?').bind(txt, o.id, o.items).run();
    return { ...o, items: txt };
  } catch (e) {
    console.error('cintura', e);
    return o;
  }
}

// Formulario que escribió la IA: «✅ Talla: S» → «✅ Talla: S (28)»
export function formConCintura(texto, items) {
  const mapa = Object.fromEntries((items || []).filter((i) => i.cintura).map((i) => [String(i.talla).toUpperCase(), i.cintura]));
  if (!Object.keys(mapa).length) return texto;
  return String(texto).replace(/^([^\n]*\btalla\s*:)([^\n]*)$/gim, (all, a, b) => a + b.replace(new RegExp(`(^|[^\\p{L}])(${LETRA})(?![\\p{L}])(?!\\s*\\()`, 'gu'), (x, p, t) => (mapa[t] ? `${p}${t} (${mapa[t]})` : x)));
}
