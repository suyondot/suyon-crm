// Reportes: mensajes, conversaciones, ventas y de dónde vienen (por tienda y rango de días)
import { Hono } from 'hono';
import { now, fail, tzOffset, localDay, localParts } from './util.js';
import { storeFor } from './auth.js';
import { gastoKpi } from './api-ganancia.js';

const r = new Hono();
const DAY = 864e5;
export const SALE_LABELS = ['COMPRÓ', '✅ LIMA', '✅ PROVINCIA'];

// Inicio del día local (YYYY-MM-DD) en milisegundos UTC
function dayStart(s, tz) {
  const [y, m, d] = s.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d);
  return guess - tzOffset(guess, tz);
}

import { colorsOf, tallaOf, strip, title } from './catalogo.js';
export { colorsOf, tallaOf };

function destinoOf(v, labels) {
  if (labels.includes('✅ PROVINCIA') || v.sede_shalom) return 'Provincia';
  if (labels.includes('✅ LIMA')) return 'Lima';
  const d = strip(v.destino);
  if (d.includes('provincia') || d.includes('shalom')) return 'Provincia';
  if (d.includes('lima') || v.distrito) return 'Lima';
  return 'Sin dato';
}

const count = (map, k, n = 1) => map.set(k, (map.get(k) || 0) + n);
const top = (map, n = 12) => [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([name, value]) => ({ name, value }));

r.get('/stores/:id/reporte', async (c) => {
  const st = await storeFor(c, c.req.param('id'));
  const tz = st.timezone || 'America/Lima';
  const q = c.req.query();
  const today = localDay(now(), tz);
  const re = /^\d{4}-\d{2}-\d{2}$/;
  const desde = re.test(q.desde || '') ? q.desde : today;
  const hasta = re.test(q.hasta || '') ? q.hasta : desde;
  if (hasta < desde) fail(400, 'La fecha final es antes que la inicial.');
  const t0 = dayStart(desde, tz);
  const t1 = dayStart(hasta, tz) + DAY; // hasta el final de ese día
  if (t1 - t0 > 93 * DAY) fail(400, 'Elige como máximo 3 meses.');
  const oneDay = t1 - t0 <= DAY + 3600e3;
  const db = c.env.DB;

  // Cubetas: por hora si es un solo día, si no por día
  const buckets = [];
  if (oneDay) for (let h = 0; h < 24; h++) buckets.push({ key: String(h), label: `${h}h` });
  else for (let t = t0; t < t1; t += DAY) {
    const d = localDay(t + 3600e3, tz);
    buckets.push({ key: d, label: d.slice(8) + '/' + d.slice(5, 7) });
  }
  const bucketOf = (t) => (oneDay ? String(localParts(t, tz).h) : localDay(t, tz));

  // Si la tienda ya usa Pedidos, las ventas salen de los pedidos; si no, de las etiquetas COMPRÓ / ✅ LIMA / ✅ PROVINCIA
  const usaPedidos = !!(await db.prepare('SELECT 1 AS x FROM orders WHERE store_id = ? LIMIT 1').bind(st.id).first());
  const [msgs, chats, sales, calls] = await Promise.all([
    db.prepare(`SELECT m.created_at FROM messages m JOIN chats c ON c.id = m.chat_id
      WHERE m.store_id = ? AND c.sim = 0 AND m.direction = 'in' AND m.created_at >= ? AND m.created_at < ? LIMIT 50000`).bind(st.id, t0, t1).all(),
    db.prepare(`SELECT id, ad_id, ad_headline, created_at, first_reply_at FROM chats
      WHERE store_id = ? AND sim = 0 AND created_at >= ? AND created_at < ? LIMIT 20000`).bind(st.id, t0, t1).all(),
    usaPedidos
      ? db.prepare(`SELECT o.id, o.modo, o.status, o.items, o.unidades, o.total, o.distrito, o.ciudad, o.created_at AS sold_at,
          COALESCE(o.ad_id, c.ad_id) AS ad_id, c.ad_headline
        FROM orders o LEFT JOIN chats c ON c.id = o.chat_id
        WHERE o.store_id = ? AND o.status != 'cancelado' AND o.created_at >= ? AND o.created_at < ? LIMIT 20000`).bind(st.id, t0, t1).all()
      : db.prepare(`SELECT c.id, c.ad_id, c.ad_headline, c.bot_vars, MIN(cl.created_at) AS sold_at,
        (SELECT GROUP_CONCAT(l2.name, '|') FROM chat_labels x JOIN labels l2 ON l2.id = x.label_id WHERE x.chat_id = c.id) AS labels
      FROM chat_labels cl JOIN labels l ON l.id = cl.label_id JOIN chats c ON c.id = cl.chat_id
      WHERE c.store_id = ? AND c.sim = 0 AND l.name IN (?, ?, ?) AND cl.created_at >= ? AND cl.created_at < ?
      GROUP BY c.id LIMIT 20000`).bind(st.id, ...SALE_LABELS, t0, t1).all(),
    db.prepare(`SELECT result, COUNT(*) AS n FROM calls WHERE store_id = ? AND created_at >= ? AND created_at < ? GROUP BY result`).bind(st.id, t0, t1).all(),
  ]);

  const series = new Map(buckets.map((b) => [b.key, { chats: 0, ventas: 0, mensajes: 0 }]));
  for (const m of msgs.results) { const s = series.get(bucketOf(m.created_at)); if (s) s.mensajes++; }
  for (const ch of chats.results) { const s = series.get(bucketOf(ch.created_at)); if (s) s.chats++; }

  const tallas = new Map();
  const colores = new Map();
  const promos = new Map();
  const lugares = new Map();
  const destino = { Lima: 0, Provincia: 0, 'Sin dato': 0 };
  let unidades = 0;
  const ads = new Map();
  const ad = (id, head) => {
    const k = id || 'directo';
    if (!ads.has(k)) ads.set(k, { id: id || null, name: id ? head || `Anuncio ${id}` : 'Escribieron directo (sin anuncio)', chats: 0, ventas: 0, entregadas: 0, monto: 0 });
    return ads.get(k);
  };
  for (const ch of chats.results) ad(ch.ad_id, ch.ad_headline).chats++;

  let monto = 0;
  let entregados = 0;
  let perdidos = 0;
  if (usaPedidos) for (const o of sales.results) {
    const b = series.get(bucketOf(o.sold_at));
    if (b) b.ventas++;
    const A = ad(o.ad_id, o.ad_headline);
    A.ventas++;
    A.monto += Number(o.total) || 0;
    if (['entregado', 'recogido'].includes(o.status)) A.entregadas++;
    const dest = o.modo === 'lima' ? 'Lima' : 'Provincia';
    destino[dest]++;
    monto += Number(o.total) || 0;
    if (['entregado', 'recogido'].includes(o.status)) entregados++;
    if (['rechazado', 'no_recogido'].includes(o.status)) perdidos++;
    let items = [];
    try { items = JSON.parse(o.items || '[]') || []; } catch {}
    const qty = o.unidades || items.reduce((a, it) => a + (Number(it.cantidad) || 0), 0) || 1;
    unidades += qty;
    count(promos, qty >= 5 ? '5 o más (por mayor)' : `${qty} ${qty === 1 ? 'pantalón' : 'pantalones'}`);
    if (items.length) for (const it of items) {
      const n = Number(it.cantidad) || 1;
      count(tallas, tallaOf(it.talla) || 'Sin dato', n);
      count(colores, colorsOf(it.color)[0] || (it.color ? title(it.color) : 'Sin dato'), n);
    } else {
      count(tallas, 'Sin dato', qty);
      count(colores, 'Sin dato', qty);
    }
    const lugar = title(dest === 'Lima' ? o.distrito || '' : o.ciudad || o.distrito || '');
    count(lugares, lugar ? `${lugar}${dest === 'Provincia' ? ' (prov.)' : ''}` : 'Sin dato');
  }
  else for (const s of sales.results) {
    let v = {};
    try { v = JSON.parse(s.bot_vars || '{}') || {}; } catch {}
    const labels = String(s.labels || '').split('|');
    const b = series.get(bucketOf(s.sold_at));
    if (b) b.ventas++;
    ad(s.ad_id, s.ad_headline).ventas++;
    const dest = destinoOf(v, labels);
    destino[dest]++;
    const cols = colorsOf(v.colores);
    let qty = parseInt(String(v.cantidad || '').replace(/\D/g, ''), 10);
    if (!qty || qty > 50) qty = cols.length || 1;
    unidades += qty;
    count(promos, qty >= 5 ? '5 o más (por mayor)' : `${qty} ${qty === 1 ? 'pantalón' : 'pantalones'}`);
    const talla = tallaOf(v.talla);
    count(tallas, talla || 'Sin dato', qty);
    if (cols.length) {
      // Si pidió 3 y dijo 3 colores, 1 de cada uno; si dijo menos, se reparte lo que queda en el primero
      const each = cols.map(() => 1);
      each[0] += Math.max(0, qty - cols.length);
      cols.forEach((col, i) => count(colores, col, each[i]));
    } else count(colores, 'Sin dato', qty);
    const lugar = dest === 'Provincia' ? title(v.destino || v.distrito || 'Provincia') : title(v.distrito || v.destino || '');
    count(lugares, lugar ? `${lugar}${dest === 'Provincia' && !/provincia/i.test(lugar) ? ' (prov.)' : ''}` : 'Sin dato');
  }

  const ORDER_T = ['XS', 'S', 'M', 'L', 'XL', 'Sin dato'];
  const nChats = chats.results.length;
  const nSales = sales.results.length;
  const callMap = Object.fromEntries(calls.results.map((x) => [x.result, x.n]));
  const fromAd = chats.results.filter((x) => x.ad_id).length;
  const replied = chats.results.filter((x) => x.first_reply_at).length;

  return c.json({
    desde, hasta, oneDay, tz, store: st.name, fuente: usaPedidos ? 'pedidos' : 'etiquetas',
    totales: {
      monto: usaPedidos ? Math.round(monto * 100) / 100 : null,
      entregados: usaPedidos ? entregados : null,
      perdidos: usaPedidos ? perdidos : null,
      mensajes: msgs.results.length,
      chats: nChats,
      chats_anuncio: fromAd,
      ventas: nSales,
      unidades,
      tasa: nChats ? nSales / nChats : null,
      lima: destino.Lima,
      provincia: destino.Provincia,
      sin_destino: destino['Sin dato'],
      respondidas_anuncio: replied,
    },
    series: buckets.map((b) => ({ label: b.label, ...series.get(b.key) })),
    tallas: ORDER_T.filter((t) => tallas.has(t)).map((t) => ({ name: t, value: tallas.get(t) })),
    colores: top(colores, 10),
    promos: [...promos.entries()].sort((a, b) => parseInt(a[0]) - parseInt(b[0])).map(([name, value]) => ({ name, value })),
    lugares: top(lugares, 10),
    anuncios: [...ads.values()].sort((a, b) => b.ventas - a.ventas || b.chats - a.chats).slice(0, 15).map((a) => ({ ...a, tasa: a.chats ? a.ventas / a.chats : null })),
    llamadas: { cerro: callMap.cerro || 0, lo_piensa: callMap.lo_piensa || 0, no_contesto: callMap.no_contesto || 0 },
  });
});

/* ---------- Reporte de tiendas que venden por Shopify (su web) ---------- */
// Lo que importa: pedidos que entran de la web, cuántos se confirman por WhatsApp, carritos abandonados y recuperados.
const CONFIRMADOS = ['confirmado', 'en_ruta', 'reprogramado', 'entregado', 'rechazado', 'validado', 'enviado', 'en_camino', 'en_agencia', 'falta_abonar', 'recogido', 'no_recogido'];
const AUTO_NAMES = { confirmar: 'Confirmar pedido', adelanto: 'Pedir adelanto', agendado: 'Agendado', en_ruta: 'En ruta', enviado: 'Enviado', en_agencia: 'Llegó a la agencia', entregado: 'Entregado', recompra: 'Volver a comprar', carrito: 'Carrito olvidado' };

r.get('/stores/:id/reporte-web', async (c) => {
  const st = await storeFor(c, c.req.param('id'));
  const tz = st.timezone || 'America/Lima';
  const q = c.req.query();
  const today = localDay(now(), tz);
  const re = /^\d{4}-\d{2}-\d{2}$/;
  const desde = re.test(q.desde || '') ? q.desde : today;
  const hasta = re.test(q.hasta || '') ? q.hasta : desde;
  if (hasta < desde) fail(400, 'La fecha final es antes que la inicial.');
  const t0 = dayStart(desde, tz);
  const t1 = dayStart(hasta, tz) + DAY;
  if (t1 - t0 > 93 * DAY) fail(400, 'Elige como máximo 3 meses.');
  const oneDay = t1 - t0 <= DAY + 3600e3;
  const db = c.env.DB;
  const buckets = [];
  if (oneDay) for (let h = 0; h < 24; h++) buckets.push({ key: String(h), label: `${h}h` });
  else for (let t = t0; t < t1; t += DAY) {
    const d = localDay(t + 3600e3, tz);
    buckets.push({ key: d, label: d.slice(8) + '/' + d.slice(5, 7) });
  }
  const bucketOf = (t) => (oneDay ? String(localParts(t, tz).h) : localDay(t, tz));
  const [orders, carts, autos] = await Promise.all([
    db.prepare(`SELECT id, source, modo, status, items, unidades, total, distrito, ciudad, created_at FROM orders
      WHERE store_id = ? AND created_at >= ? AND created_at < ? LIMIT 20000`).bind(st.id, t0, t1).all(),
    db.prepare(`SELECT k.id, k.total, k.sent_at, k.order_id, k.created_at, o.total AS order_total FROM carts k LEFT JOIN orders o ON o.id = k.order_id
      WHERE k.store_id = ? AND k.created_at >= ? AND k.created_at < ? LIMIT 20000`).bind(st.id, t0, t1).all(),
    db.prepare(`SELECT json_extract(extra, '$.auto') AS k, COUNT(*) AS n FROM messages
      WHERE store_id = ? AND direction = 'out' AND created_at >= ? AND created_at < ? AND extra LIKE '%"auto":%' GROUP BY k`).bind(st.id, t0, t1).all(),
  ]);
  const series = new Map(buckets.map((b) => [b.key, { pedidos: 0, confirmados: 0, carritos: 0 }]));
  const T = { pedidos: 0, web: 0, manual: 0, confirmados: 0, por_confirmar: 0, cancelados: 0, entregados: 0, perdidos: 0, monto: 0, unidades: 0, lima: 0, provincia: 0 };
  const productos = new Map();
  const tallas = new Map();
  const colores = new Map();
  const promos = new Map();
  const lugares = new Map();
  for (const o of orders.results) {
    const b = series.get(bucketOf(o.created_at));
    T.pedidos++;
    if (o.source === 'shopify') T.web++;
    else T.manual++;
    if (b) b.pedidos++;
    if (o.status === 'cancelado') {
      T.cancelados++;
      continue;
    }
    if (['nuevo', 'por_pagar'].includes(o.status)) T.por_confirmar++;
    if (CONFIRMADOS.includes(o.status)) {
      T.confirmados++;
      if (b) b.confirmados++;
    }
    if (['entregado', 'recogido'].includes(o.status)) T.entregados++;
    if (['rechazado', 'no_recogido'].includes(o.status)) T.perdidos++;
    T.monto += Number(o.total) || 0;
    const dest = o.modo === 'lima' ? 'Lima' : 'Provincia';
    T[dest === 'Lima' ? 'lima' : 'provincia']++;
    let items = [];
    try { items = JSON.parse(o.items || '[]') || []; } catch {}
    const qty = o.unidades || items.reduce((a, it) => a + (Number(it.cantidad) || 0), 0) || 1;
    T.unidades += qty;
    count(promos, qty >= 5 ? '5 o más' : `${qty} ${qty === 1 ? 'unidad' : 'unidades'}`);
    for (const it of items) {
      const n = Number(it.cantidad) || 1;
      count(productos, title(it.producto || '') || 'Sin nombre', n);
      if (it.talla) count(tallas, tallaOf(it.talla) || String(it.talla).toUpperCase(), n);
      if (it.color) count(colores, colorsOf(it.color)[0] || title(it.color), n);
    }
    const lugar = title(dest === 'Lima' ? o.distrito || '' : o.ciudad || o.distrito || '');
    count(lugares, lugar ? `${lugar}${dest === 'Provincia' ? ' (prov.)' : ''}` : 'Sin dato');
  }
  const K = { abandonados: carts.results.length, avisados: 0, recuperados: 0, recuperados_aviso: 0, monto_recuperado: 0, monto_perdido: 0 };
  for (const k of carts.results) {
    const b = series.get(bucketOf(k.created_at));
    if (b) b.carritos++;
    if (k.sent_at) K.avisados++;
    if (k.order_id) {
      K.recuperados++;
      if (k.sent_at) K.recuperados_aviso++;
      K.monto_recuperado += Number(k.order_total ?? k.total) || 0;
    } else K.monto_perdido += Number(k.total) || 0;
  }
  const vivos = T.pedidos - T.cancelados;
  return c.json({
    desde, hasta, oneDay, tz, store: st.name,
    totales: {
      ...T, monto: Math.round(T.monto * 100) / 100,
      ticket: vivos ? Math.round((T.monto / vivos) * 100) / 100 : null,
      tasa_confirma: vivos ? T.confirmados / vivos : null,
      tasa_entrega: T.confirmados ? T.entregados / T.confirmados : null,
    },
    carritos: { ...K, monto_recuperado: Math.round(K.monto_recuperado * 100) / 100, monto_perdido: Math.round(K.monto_perdido * 100) / 100, tasa: K.abandonados ? K.recuperados / K.abandonados : null },
    avisos: autos.results.filter((x) => x.k).map((x) => ({ name: AUTO_NAMES[x.k] || x.k, value: x.n })).sort((a, b) => b.value - a.value),
    series: buckets.map((b) => ({ label: b.label, ...series.get(b.key) })),
    productos: top(productos, 10),
    tallas: ['XS', 'S', 'M', 'L', 'XL'].filter((t) => tallas.has(t)).map((t) => ({ name: t, value: tallas.get(t) })).concat(top(tallas, 10).filter((x) => !['XS', 'S', 'M', 'L', 'XL'].includes(x.name))),
    colores: top(colores, 10),
    promos: [...promos.entries()].sort((a, b) => parseInt(a[0]) - parseInt(b[0])).map(([name, value]) => ({ name, value })),
    lugares: top(lugares, 10),
  });
});

/* ---------- Franja de arriba: leads de hoy, confirmados y tasa (pedido de Jordan) ---------- */
// Shopify: lead = pedido que entró (web o a mano); confirmado = ese pedido ya pasó a confirmado/validado o más allá.
// Mensajes: lead = conversación nueva; confirmado = pedido creado en el periodo que ya está confirmado/validado o más allá.
const KPI_CACHE = new Map();
async function kpiOf(db, st, t0, t1) {
  const ord = await db.prepare(
    `SELECT status, modo, COUNT(*) AS n FROM orders WHERE store_id = ? AND created_at >= ? AND created_at < ? GROUP BY status, modo`
  ).bind(st.id, t0, t1).all();
  const K = { leads: 0, confirmados: 0, por_confirmar: 0, cancelados: 0, lima: 0, provincia: 0, pedidos: 0 };
  for (const o of ord.results) {
    K.pedidos += o.n;
    if (o.status === 'cancelado') K.cancelados += o.n;
    else if (['nuevo', 'por_pagar'].includes(o.status)) K.por_confirmar += o.n;
    if (CONFIRMADOS.includes(o.status)) {
      K.confirmados += o.n;
      K[o.modo === 'lima' ? 'lima' : 'provincia'] += o.n;
    }
  }
  const si = await db.prepare(
    `SELECT COUNT(*) AS n FROM orders o WHERE o.store_id = ? AND o.created_at >= ? AND o.created_at < ? AND o.status IN ('nuevo', 'por_pagar')
       AND EXISTS (SELECT 1 FROM order_events e WHERE e.order_id = o.id AND e.detail LIKE 'La clienta confirmó por WhatsApp%')`
  ).bind(st.id, t0, t1).first();
  K.dijo_si = si?.n || 0;
  if (st.canal === 'shopify') K.leads = K.pedidos;
  else {
    const ch = await db.prepare('SELECT COUNT(*) AS n FROM chats WHERE store_id = ? AND sim = 0 AND created_at >= ? AND created_at < ?').bind(st.id, t0, t1).first();
    K.leads = ch?.n || 0;
  }
  K.tasa = K.leads ? K.confirmados / K.leads : null;
  return K;
}

r.get('/stores/:id/kpi', async (c) => {
  const st = await storeFor(c, c.req.param('id'), 'any');
  const tz = st.timezone || 'America/Lima';
  const p = ['hoy', 'ayer', '7d'].includes(c.req.query('p')) ? c.req.query('p') : 'hoy';
  const key = `${st.id}:${p}:${st.role === 'dueno' || st.role === 'tienda' ? 'o' : 'a'}`;
  const hit = KPI_CACHE.get(key);
  if (hit && hit.t > Date.now() - 30e3) return c.json(hit.v);
  const today = dayStart(localDay(now(), tz), tz);
  const len = p === '7d' ? 7 * DAY : DAY;
  const t1 = p === 'ayer' ? today : p === '7d' ? today + DAY : now() + 1;
  const t0 = p === 'ayer' ? today - DAY : p === '7d' ? today - 6 * DAY : today;
  const [cur, prev] = await Promise.all([kpiOf(c.env.DB, st, t0, t1), kpiOf(c.env.DB, st, t0 - len, t0 - len + (t1 - t0))]);
  const v = { p, canal: st.canal || 'mensajes', ...cur, antes: { leads: prev.leads, confirmados: prev.confirmados, tasa: prev.tasa } };
  // Gasto publicitario anotado y CPA por agendado: solo para quien maneja la tienda (la asesora no ve gastos)
  if (st.role === 'dueno' || st.role === 'tienda') {
    const d1 = localDay(p === 'ayer' ? today - DAY + 3600e3 : today + 3600e3, tz);
    const d0 = p === '7d' ? localDay(today - 6 * DAY + 3600e3, tz) : d1;
    const gasto = await gastoKpi(c.env.DB, st, d0, d1);
    if (gasto > 0) {
      v.gasto = gasto;
      v.cpa = cur.confirmados ? Math.round((gasto / cur.confirmados) * 100) / 100 : null;
    }
  }
  KPI_CACHE.set(key, { t: Date.now(), v });
  if (KPI_CACHE.size > 500) KPI_CACHE.clear();
  return c.json(v);
});

/* ---------- Dinero: cuánto entró (bruto), ticket medio, promociones, adelantos y proyección (pedido de Jordan) ---------- */
// Bruto = total completo de los pedidos agendados (Confirmado/Validado o más adelante), aunque solo hayan pagado el adelanto.
// Cobrado = entregados/recogidos completos + adelantos de los que aún no se cobran. Por cobrar = bruto − cobrado.
const PERDIDOS = ['rechazado', 'no_recogido', 'cancelado'];
const AGENDADOS = CONFIRMADOS.filter((s) => !PERDIDOS.includes(s));
const unidadesDe = (o) => {
  let items = [];
  try { items = JSON.parse(o.items || '[]') || []; } catch {}
  return { items, qty: o.unidades || items.reduce((a, it) => a + (Number(it.cantidad) || 0), 0) || 1 };
};

r.get('/stores/:id/dinero', async (c) => {
  const st = await storeFor(c, c.req.param('id'), 'config');
  const tz = st.timezone || 'America/Lima';
  const q = c.req.query();
  const today = localDay(now(), tz);
  const re = /^\d{4}-\d{2}-\d{2}$/;
  const desde = re.test(q.desde || '') ? q.desde : today;
  const hasta = re.test(q.hasta || '') ? q.hasta : desde;
  if (hasta < desde) fail(400, 'La fecha final es antes que la inicial.');
  const t0 = dayStart(desde, tz);
  const t1 = dayStart(hasta, tz) + DAY;
  if (t1 - t0 > 93 * DAY) fail(400, 'Elige como máximo 3 meses.');
  const oneDay = t1 - t0 <= DAY + 3600e3;
  const db = c.env.DB;
  const hoy0 = dayStart(today, tz);
  // Para la curva y la proyección: las últimas 8 semanas, siempre (no depende del periodo elegido)
  const w0 = hoy0 - 55 * DAY;
  const lo = Math.min(t0, w0);
  const hi = Math.max(t1, hoy0 + DAY);
  const { results } = await db.prepare(
    `SELECT id, modo, status, items, unidades, total, adelanto, created_at FROM orders WHERE store_id = ? AND created_at >= ? AND created_at < ? LIMIT 50000`
  ).bind(st.id, lo, hi).all();

  const buckets = [];
  if (oneDay) for (let h = 0; h < 24; h++) buckets.push({ key: String(h), label: `${h}h` });
  else for (let t = t0; t < t1; t += DAY) {
    const d = localDay(t + 3600e3, tz);
    buckets.push({ key: d, label: d.slice(8) + '/' + d.slice(5, 7) });
  }
  const bucketOf = (t) => (oneDay ? String(localParts(t, tz).h) : localDay(t, tz));
  const series = new Map(buckets.map((b) => [b.key, { monto: 0, ventas: 0 }]));
  const T = { ventas: 0, bruto: 0, unidades: 0, cobrado: 0, por_cobrar: 0, lima: { n: 0, monto: 0 }, provincia: { n: 0, monto: 0 },
    adelantos: { n: 0, monto: 0 }, entregados: { n: 0, monto: 0 }, cayeron: { n: 0, monto: 0 }, sin_agendar: { n: 0, monto: 0 } };
  const promos = new Map();
  const productos = new Map();
  const r2 = (x) => Math.round(x * 100) / 100;
  for (const o of results) {
    if (o.created_at < t0 || o.created_at >= t1) continue;
    const total = Number(o.total) || 0;
    if (PERDIDOS.includes(o.status)) {
      // Rechazado en Lima / no recogido en agencia: ya estaban agendados y se cayeron (cancelado = nunca se agendó)
      if (o.status !== 'cancelado') { T.cayeron.n++; T.cayeron.monto += total; }
      continue;
    }
    if (!AGENDADOS.includes(o.status)) { T.sin_agendar.n++; T.sin_agendar.monto += total; continue; }
    const { items, qty } = unidadesDe(o);
    T.ventas++;
    T.bruto += total;
    T.unidades += qty;
    const z = o.modo === 'lima' ? T.lima : T.provincia;
    z.n++; z.monto += total;
    const adel = Math.min(Number(o.adelanto) || 0, total);
    if (adel > 0) { T.adelantos.n++; T.adelantos.monto += adel; }
    if (['entregado', 'recogido'].includes(o.status)) { T.entregados.n++; T.entregados.monto += total; T.cobrado += total; }
    else T.cobrado += adel;
    const pk = qty >= 5 ? 5 : qty;
    const p = promos.get(pk) || { qty: pk, n: 0, monto: 0 };
    p.n++; p.monto += total;
    promos.set(pk, p);
    for (const it of items) {
      const name = title(it.producto || '') || 'Sin nombre';
      const x = productos.get(name) || { name, unidades: 0, monto: 0 };
      const n = Number(it.cantidad) || 1;
      x.unidades += n;
      x.monto += total * (n / qty);
      productos.set(name, x);
    }
    const b = series.get(bucketOf(o.created_at));
    if (b) { b.ventas++; b.monto += total; }
  }
  T.por_cobrar = Math.max(0, T.bruto - T.cobrado);
  T.ticket = T.ventas ? T.bruto / T.ventas : 0;
  T.prendas = T.ventas ? T.unidades / T.ventas : 0;
  for (const k of ['bruto', 'cobrado', 'por_cobrar', 'ticket']) T[k] = r2(T[k]);
  for (const k of ['lima', 'provincia', 'adelantos', 'entregados', 'cayeron', 'sin_agendar']) T[k].monto = r2(T[k].monto);
  const promoList = [...promos.values()].sort((a, b) => a.qty - b.qty).map((p) => ({
    ...p, monto: r2(p.monto), name: p.qty >= 5 ? '5 o más (por mayor)' : `Promo de ${p.qty}`, share: T.ventas ? p.n / T.ventas : 0,
  }));
  const top = [...promoList].sort((a, b) => b.n - a.n || b.monto - a.monto)[0] || null;

  // Semanas (lunes a domingo) de las últimas 8: cuánto se vendió en cada una
  const p0 = localParts(hoy0 + 3600e3, tz);
  const lunes = hoy0 - ((p0.dow + 6) % 7) * DAY;
  const semanas = [];
  for (let i = 7; i >= 0; i--) {
    const a = lunes - i * 7 * DAY;
    const d = localDay(a + 3600e3, tz);
    semanas.push({ desde: a, label: `${d.slice(8)}/${d.slice(5, 7)}`, monto: 0, ventas: 0, actual: i === 0 });
  }
  let u7 = 0, u7n = 0, p7 = 0;
  for (const o of results) {
    if (!AGENDADOS.includes(o.status)) continue;
    const total = Number(o.total) || 0;
    const w = semanas.find((s) => o.created_at >= s.desde && o.created_at < s.desde + 7 * DAY);
    if (w) { w.monto += total; w.ventas++; }
    if (o.created_at >= hoy0 - 6 * DAY && o.created_at < hoy0 + DAY) { u7 += total; u7n++; }
    else if (o.created_at >= hoy0 - 13 * DAY && o.created_at < hoy0 - 6 * DAY) p7 += total;
  }
  for (const s of semanas) { s.monto = r2(s.monto); delete s.desde; }
  const diasSemana = ((p0.dow + 6) % 7) + 1; // días que van de esta semana (lunes = 1)
  const actual = semanas[semanas.length - 1];
  const anterior = semanas[semanas.length - 2];
  const proyeccion = {
    promedio_dia: r2(u7 / 7),
    ventas_dia: u7n / 7,
    ultimos7: r2(u7),
    previos7: r2(p7),
    cambio: p7 ? (u7 - p7) / p7 : null,
    semana_actual: actual.monto,
    semana_dias: diasSemana,
    semana_ritmo: r2((actual.monto / diasSemana) * 7),
    semana_anterior: anterior.monto,
    proxima: r2(u7),
    x2: r2(u7 * 2),
    x3: r2(u7 * 3),
    ticket7: u7n ? r2(u7 / u7n) : 0,
  };
  return c.json({
    desde, hasta, oneDay, totales: T, promos: promoList, top_promo: top,
    productos: [...productos.values()].map((x) => ({ ...x, monto: r2(x.monto) })).sort((a, b) => b.monto - a.monto).slice(0, 10),
    series: buckets.map((b) => ({ label: b.label, ...series.get(b.key), monto: r2(series.get(b.key).monto) })),
    semanas, proyeccion,
  });
});

export default r;

/* ---------------- Embudo: hasta qué paso llega cada conversación ---------------- */
// Cohorte = conversaciones que empezaron en el periodo. Cada chat cuenta hasta el paso más alto que alcanzó
// (sale de lo que guardó el bot, el formulario enviado y sus pedidos). «Se quedaron» = llegaron hasta ese paso y no pasaron.
const EMBUDO_ROPA = [
  ['llegaron', 'Llegaron'],
  ['respondieron', 'Respondieron algo'],
  ['talla', 'Dieron su talla'],
  ['colores', 'Eligieron colores'],
  ['destino', 'Dijeron su distrito o ciudad'],
  ['datos', 'Dieron sus datos'],
  ['formulario', 'Recibieron el formulario'],
  ['compra', 'Confirmaron o pagaron (pedido)'],
  ['entregado', 'Entregado o recogido'],
];
const EMBUDO_SIMPLE = EMBUDO_ROPA.filter(([k]) => !['talla', 'colores'].includes(k));

export function etapaDe(x, simple) {
  let v = {};
  try {
    v = JSON.parse(x.bot_vars || '{}') || {};
  } catch {}
  const labels = String(x.labels || '').split('|');
  const ok = {
    llegaron: true,
    respondieron: x.n_in >= 2,
    talla: !!v.talla || labels.some((l) => /^talla /i.test(l)),
    colores: !!v.colores,
    destino: !!(v.distrito || v.destino || v.sede_shalom || v.ciudad),
    datos: !!(v.nombre && (v.direccion || v.dni)),
    formulario: !!x.n_form,
    compra: !!x.o_status || labels.some((l) => SALE_LABELS.includes(l)),
    entregado: ['entregado', 'recogido', 'falta_abonar'].includes(x.o_status),
  };
  const pasos = simple ? EMBUDO_SIMPLE : EMBUDO_ROPA;
  let i = 0;
  pasos.forEach(([k], j) => {
    if (ok[k]) i = j;
  });
  const zona = x.o_modo ? (x.o_modo === 'lima' ? 'lima' : 'provincia') : (() => {
    const d = destinoOf(v, labels);
    return d === 'Lima' ? 'lima' : d === 'Provincia' ? 'provincia' : 'sin';
  })();
  return { i, zona, vars: v };
}

r.get('/stores/:id/embudo', async (c) => {
  const st = await storeFor(c, c.req.param('id'));
  const tz = st.timezone || 'America/Lima';
  const q = c.req.query();
  const today = localDay(now(), tz);
  const re = /^\d{4}-\d{2}-\d{2}$/;
  const desde = re.test(q.desde || '') ? q.desde : today;
  const hasta = re.test(q.hasta || '') ? q.hasta : desde;
  if (hasta < desde) fail(400, 'La fecha final es antes que la inicial.');
  const t0 = dayStart(desde, tz);
  const t1 = dayStart(hasta, tz) + DAY;
  if (t1 - t0 > 93 * DAY) fail(400, 'Elige como máximo 3 meses.');
  const db = c.env.DB;
  const simple = st.rubro === 'simple';
  const pasos = simple ? EMBUDO_SIMPLE : EMBUDO_ROPA;
  const { results } = await db.prepare(`SELECT c.id, c.wa_id, c.profile_name, c.ad_id, c.ad_headline, c.bot_vars, c.last_preview, c.last_msg_at, c.bot_paused,
      (SELECT COUNT(*) FROM messages m WHERE m.chat_id = c.id AND m.direction = 'in') AS n_in,
      (SELECT COUNT(*) FROM messages m WHERE m.chat_id = c.id AND m.direction = 'out' AND m.body LIKE '%Pedido:%') AS n_form,
      (SELECT o.status FROM orders o WHERE o.chat_id = c.id AND o.status != 'cancelado' ORDER BY o.id DESC LIMIT 1) AS o_status,
      (SELECT o.modo FROM orders o WHERE o.chat_id = c.id AND o.status != 'cancelado' ORDER BY o.id DESC LIMIT 1) AS o_modo,
      (SELECT GROUP_CONCAT(l.name, '|') FROM chat_labels x JOIN labels l ON l.id = x.label_id WHERE x.chat_id = c.id) AS labels
    FROM chats c WHERE c.store_id = ? AND c.sim = 0 AND c.created_at >= ? AND c.created_at < ? LIMIT 5000`).bind(st.id, t0, t1).all();

  // Anuncios del periodo (para el filtro)
  const ads = new Map();
  for (const x of results) if (x.ad_id) ads.set(x.ad_id, ads.get(x.ad_id) || { id: x.ad_id, name: x.ad_headline || 'Anuncio sin título', n: 0 }), ads.get(x.ad_id).n++;
  const zonaQ = ['lima', 'provincia'].includes(q.zona) ? q.zona : '';
  const rows = results.filter((x) => (!q.ad ? true : q.ad === 'sin' ? !x.ad_id : q.ad === 'con' ? !!x.ad_id : x.ad_id === q.ad));
  const n = pasos.map(() => 0);
  const quedaron = pasos.map(() => []);
  for (const x of rows) {
    const { i, zona, vars } = etapaDe(x, simple);
    if (zonaQ && zona !== zonaQ) continue;
    for (let j = 0; j <= i; j++) n[j]++;
    quedaron[i].push({
      id: x.id,
      nombre: vars.nombre || x.profile_name || '',
      wa: x.wa_id,
      ultimo: x.last_preview || '',
      at: x.last_msg_at,
      pausa: !!x.bot_paused,
    });
  }
  const etapas = pasos.map(([key, label], j) => ({
    key,
    label,
    n: n[j],
    de_arriba: j ? (n[j - 1] ? n[j] / n[j - 1] : null) : null,
    del_total: n[0] ? n[j] / n[0] : null,
    quedaron: j === pasos.length - 1 ? 0 : quedaron[j].length,
    chats: j === pasos.length - 1 ? [] : quedaron[j].sort((a, b) => (b.at || 0) - (a.at || 0)).slice(0, 60),
  }));
  // La caída más grande (sin contar el último paso): ahí conviene cambiar el texto
  let peor = null;
  etapas.slice(0, -1).forEach((e, j) => {
    if (e.quedaron && (!peor || e.quedaron > peor.quedaron)) peor = { key: e.key, label: e.label, quedaron: e.quedaron, sig: etapas[j + 1].label };
  });

  // Seguimientos: cuántas recibieron cada mensaje y cuántas respondieron después (revivieron)
  const { results: flows } = await db.prepare('SELECT id, name, graph FROM bot_flows WHERE store_id = ?').bind(st.id).all();
  const segName = new Map();
  for (const f of flows) {
    let g = {};
    try {
      g = JSON.parse(f.graph || '{}');
    } catch {}
    for (const s of g.sequences || []) (s.steps || []).forEach((p, k) => {
      const m = Number(p.after_min) || 0;
      const cuando = m < 60 ? `${m} min` : m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`;
      const que = (p.items || []).map((it) => ({ image: 'foto', video: 'video', audio: 'audio', document: 'PDF' }[it.kind] || 'texto')).join(' + ');
      segName.set(`seq:${s.id}:${k}`, { flow: f.name, seq: s.name || s.id, paso: k + 1, cuando, que });
    });
  }
  const { results: segs } = await db.prepare(`SELECT m.bot_node AS node, COUNT(DISTINCT m.chat_id) AS enviados,
      COUNT(DISTINCT CASE WHEN m.replied = 1 THEN m.chat_id END) AS revivieron,
      COUNT(DISTINCT CASE WHEN m.status = 'failed' THEN m.chat_id END) AS fallidos
    FROM messages m JOIN chats c ON c.id = m.chat_id
    WHERE m.store_id = ? AND c.sim = 0 AND m.bot_node LIKE 'seq:%' AND m.created_at >= ? AND m.created_at < ?
    GROUP BY m.bot_node`).bind(st.id, t0, t1).all();
  const seguimientos = segs.map((s) => ({ ...s, ...(segName.get(s.node) || { seq: s.node, paso: '', cuando: '', que: '' }), tasa: s.enviados ? s.revivieron / s.enviados : null }))
    .sort((a, b) => String(a.seq).localeCompare(String(b.seq)) || a.paso - b.paso);

  return c.json({ desde, hasta, etapas, peor, total: n[0], anuncios: [...ads.values()].sort((a, b) => b.n - a.n), seguimientos });
});

/* ---------------- Reportes de todas MIS tiendas juntas (7 dic 2026, pedido de Jordan) ---------------- */
// Cada persona ve sumadas SOLO sus tiendas: el dueño de la empresa, las suyas (sin las de otras personas, ia_ajena);
// el dueño de tienda, las que le asignaron; el alumno, las de su empresa. Se arma pidiendo el reporte de cada tienda
// (el mismo de «Esta tienda», con los mismos permisos) y sumándolos.
// (9 dic, Jordan) Si la persona eligió a mano cuáles son suyas (users.mis_tiendas), cuentan solo esas.
export function elegidasDe(user) {
  try {
    const a = JSON.parse(user?.mis_tiendas || 'null');
    return Array.isArray(a) ? a.map(Number).filter(Boolean) : null;
  } catch {
    return null;
  }
}
export function misTiendas(stores, user) {
  const base = stores.filter((s) => !s.company_blocked && (s.role === 'tienda' || s.role === 'dueno'));
  const el = elegidasDe(user);
  if (el?.length) return base.filter((s) => el.includes(s.id));
  return base.filter((s) => s.role === 'tienda' || !s.ia_ajena);
}

async function deCadaTienda(c, tiendas, pathOf) {
  const cookie = c.req.header('cookie') || '';
  const out = [];
  for (let i = 0; i < tiendas.length; i += 4) {
    const parte = await Promise.all(tiendas.slice(i, i + 4).map(async (st) => {
      try {
        const res = await r.request(pathOf(st), { headers: { cookie } }, c.env, c.executionCtx);
        return res.ok ? { st, d: await res.json() } : { st, error: res.status };
      } catch (er) {
        return { st, error: er.message };
      }
    }));
    out.push(...parte);
  }
  return out;
}

const r2 = (x) => Math.round((Number(x) || 0) * 100) / 100;
// Suma series de varias tiendas por su etiqueta (todas usan las mismas fechas)
function sumarSeries(listas, keys) {
  const m = new Map();
  for (const l of listas) for (const s of l || []) {
    const x = m.get(s.label) || Object.fromEntries([['label', s.label], ...keys.map((k) => [k, 0])]);
    for (const k of keys) x[k] += Number(s[k]) || 0;
    m.set(s.label, x);
  }
  return [...m.values()];
}
const sumarTop = (listas, n = 10) => {
  const m = new Map();
  for (const l of listas) for (const x of l || []) m.set(x.name, (m.get(x.name) || 0) + (Number(x.value) || 0));
  return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([name, value]) => ({ name, value }));
};

r.get('/reportes-total', async (c) => {
  const { loadAccess } = await import('./auth.js');
  const { stores, user } = await loadAccess(c);
  const tiendas = misTiendas(stores, user);
  const q = c.req.query();
  const re = /^\d{4}-\d{2}-\d{2}$/;
  const desde = re.test(q.desde || '') ? q.desde : localDay(now(), 'America/Lima');
  const hasta = re.test(q.hasta || '') ? q.hasta : desde;
  const tipo = ['resumen', 'dinero', 'embudo'].includes(q.tipo) ? q.tipo : 'resumen';
  const qs = `desde=${desde}&hasta=${hasta}`;
  const base = { desde, hasta, tipo, total_tiendas: tiendas.length };

  if (tipo === 'resumen') {
    const res = await deCadaTienda(c, tiendas, (st) => `/stores/${st.id}/${st.canal === 'shopify' ? 'reporte-web' : 'reporte'}?${qs}`);
    const filas = [];
    const series = [];
    const lugares = [];
    let oneDay = false;
    for (const { st, d, error } of res) {
      if (!d) { filas.push({ id: st.id, name: st.name, color: st.color, error: true }); continue; }
      oneDay = d.oneDay;
      const t = d.totales;
      const web = st.canal === 'shopify';
      const f = {
        id: st.id, name: st.name, color: st.color, canal: web ? 'shopify' : 'mensajes',
        leads: web ? t.pedidos : t.chats,
        ventas: web ? t.confirmados : t.ventas,
        monto: r2(t.monto),
        lima: t.lima || 0, provincia: t.provincia || 0,
        entregados: t.entregados || 0,
        mensajes: web ? null : t.mensajes,
      };
      f.tasa = f.leads ? f.ventas / f.leads : null;
      filas.push(f);
      series.push((d.series || []).map((s) => ({ label: s.label, leads: web ? s.pedidos : s.chats, ventas: web ? s.confirmados : s.ventas, mensajes: web ? 0 : s.mensajes })));
      lugares.push(d.lugares);
    }
    const ok = filas.filter((f) => !f.error);
    const T = { leads: 0, ventas: 0, monto: 0, lima: 0, provincia: 0, entregados: 0, mensajes: 0 };
    for (const f of ok) for (const k of Object.keys(T)) T[k] += Number(f[k]) || 0;
    T.monto = r2(T.monto);
    T.tasa = T.leads ? T.ventas / T.leads : null;
    return c.json({ ...base, oneDay, totales: T, tiendas: filas.sort((a, b) => (b.ventas || 0) - (a.ventas || 0)), series: sumarSeries(series, ['leads', 'ventas', 'mensajes']), lugares: sumarTop(lugares) });
  }

  if (tipo === 'dinero') {
    const res = await deCadaTienda(c, tiendas, (st) => `/stores/${st.id}/dinero?${qs}`);
    const T = { ventas: 0, bruto: 0, unidades: 0, cobrado: 0, por_cobrar: 0, lima: { n: 0, monto: 0 }, provincia: { n: 0, monto: 0 },
      adelantos: { n: 0, monto: 0 }, entregados: { n: 0, monto: 0 }, cayeron: { n: 0, monto: 0 }, sin_agendar: { n: 0, monto: 0 } };
    const filas = [];
    const series = [];
    const semanas = [];
    const productos = new Map();
    const promos = new Map();
    const P = { ultimos7: 0, previos7: 0, semana_actual: 0, semana_anterior: 0, semana_ritmo: 0, proxima: 0, x2: 0, x3: 0, ventas7: 0 };
    let oneDay = false;
    let semanaDias = 1;
    for (const { st, d } of res) {
      if (!d) { filas.push({ id: st.id, name: st.name, color: st.color, error: true }); continue; }
      oneDay = d.oneDay;
      const t = d.totales;
      for (const k of ['ventas', 'bruto', 'unidades', 'cobrado', 'por_cobrar']) T[k] += Number(t[k]) || 0;
      for (const k of ['lima', 'provincia', 'adelantos', 'entregados', 'cayeron', 'sin_agendar']) { T[k].n += t[k].n; T[k].monto += t[k].monto; }
      filas.push({ id: st.id, name: st.name, color: st.color, ventas: t.ventas, bruto: t.bruto, ticket: t.ticket, cobrado: t.cobrado, por_cobrar: t.por_cobrar, cayeron: t.cayeron.n, top: d.top_promo?.name || null });
      series.push(d.series);
      semanas.push(d.semanas);
      for (const x of d.productos || []) {
        const y = productos.get(x.name) || { name: x.name, unidades: 0, monto: 0 };
        y.unidades += x.unidades; y.monto += x.monto;
        productos.set(x.name, y);
      }
      for (const x of d.promos || []) {
        const y = promos.get(x.qty) || { qty: x.qty, name: x.name, n: 0, monto: 0 };
        y.n += x.n; y.monto += x.monto;
        promos.set(x.qty, y);
      }
      const p = d.proyeccion;
      for (const k of ['ultimos7', 'previos7', 'semana_actual', 'semana_anterior', 'semana_ritmo', 'proxima', 'x2', 'x3']) P[k] += Number(p[k]) || 0;
      P.ventas7 += (p.ventas_dia || 0) * 7;
      semanaDias = p.semana_dias;
    }
    T.ticket = T.ventas ? r2(T.bruto / T.ventas) : 0;
    T.prendas = T.ventas ? T.unidades / T.ventas : 0;
    for (const k of ['bruto', 'cobrado', 'por_cobrar']) T[k] = r2(T[k]);
    for (const k of ['lima', 'provincia', 'adelantos', 'entregados', 'cayeron', 'sin_agendar']) T[k].monto = r2(T[k].monto);
    const promoList = [...promos.values()].sort((a, b) => a.qty - b.qty).map((p) => ({ ...p, monto: r2(p.monto), share: T.ventas ? p.n / T.ventas : 0 }));
    const sem = [];
    for (const l of semanas) (l || []).forEach((s, i) => {
      sem[i] ||= { label: s.label, monto: 0, ventas: 0, actual: s.actual };
      sem[i].monto += s.monto; sem[i].ventas += s.ventas;
    });
    for (const s of sem) s.monto = r2(s.monto);
    return c.json({
      ...base, oneDay, totales: T, tiendas: filas.sort((a, b) => (b.bruto || 0) - (a.bruto || 0)),
      promos: promoList, top_promo: [...promoList].sort((a, b) => b.n - a.n || b.monto - a.monto)[0] || null,
      productos: [...productos.values()].map((x) => ({ ...x, monto: r2(x.monto) })).sort((a, b) => b.monto - a.monto).slice(0, 10),
      series: sumarSeries(series, ['monto', 'ventas']).map((s) => ({ ...s, monto: r2(s.monto) })),
      semanas: sem,
      proyeccion: {
        ...Object.fromEntries(Object.entries(P).map(([k, v]) => [k, r2(v)])),
        promedio_dia: r2(P.ultimos7 / 7), ventas_dia: P.ventas7 / 7, semana_dias: semanaDias,
        cambio: P.previos7 ? (P.ultimos7 - P.previos7) / P.previos7 : null,
        ticket7: P.ventas7 ? r2(P.ultimos7 / P.ventas7) : 0,
      },
    });
  }

  // Embudo: solo tiendas que venden por mensajes (Shopify no tiene embudo de conversación)
  const msj = tiendas.filter((s) => s.canal !== 'shopify');
  const res = await deCadaTienda(c, msj, (st) => `/stores/${st.id}/embudo?${qs}`);
  const orden = [];
  const suma = new Map();
  const filas = [];
  for (const { st, d } of res) {
    if (!d) { filas.push({ id: st.id, name: st.name, color: st.color, error: true }); continue; }
    for (const e of d.etapas) {
      if (!suma.has(e.key)) { suma.set(e.key, { key: e.key, label: e.label, n: 0 }); orden.push(e.key); }
      suma.get(e.key).n += e.n;
    }
    const by = Object.fromEntries(d.etapas.map((e) => [e.key, e.n]));
    const ult = d.etapas[d.etapas.length - 1];
    filas.push({ id: st.id, name: st.name, color: st.color, llegaron: d.total, respondieron: by.respondieron || 0, datos: by.datos || 0, venta: by.compra || 0, final: ult?.n || 0, peor: d.peor ? `${d.peor.label} → ${d.peor.sig}` : null });
  }
  const etapas = orden.map((k) => suma.get(k));
  etapas.forEach((e, j) => {
    e.de_arriba = j ? (etapas[j - 1].n ? e.n / etapas[j - 1].n : null) : null;
    e.del_total = etapas[0]?.n ? e.n / etapas[0].n : null;
    e.quedaron = j < etapas.length - 1 ? Math.max(0, e.n - etapas[j + 1].n) : 0;
  });
  return c.json({ ...base, etapas, total: etapas[0]?.n || 0, tiendas: filas, sin_shopify: tiendas.length - msj.length });
});
