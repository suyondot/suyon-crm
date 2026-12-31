// API de Pedidos y de Configuración → Pedidos y Shopify
import { cinturasDelChat } from './cintura.js';
import { Hono } from 'hono';
import { now, fail, clip, localDay, tzOffset, randomToken, windowOpen } from './util.js';
import { provinciaSiguiente, iniciarCambio, esperarCambio } from './provincia.js';
import { storeFor, chatFor, requireUser } from './auth.js';
import {
  MODOS, ESTADOS, FLUJO, VENDIDO, PERDIDO, cfgOf, DEFAULT_CFG, cleanOrder, insertOrder, getOrder, shape, draftFromChat, formText, varsFromForm, storeColors, defaultEntrega, addEvent, orderText, firstStatus, pedidoAbierto, stockAhora, cfgForChat,
} from './orders.js';
import { convOf, CONV_DEFAULT } from './conversiones.js';
import { loadAutos, saveAuto, submitTemplate, syncTemplates, setOrderStatus, onOrderCreated, AUTO_VARS, prevFrom, queueAuto, programarCobro } from './automations.js';
import { ensureDataset, backfillPurchases } from './capi.js';
import { trackOrder } from './rastreo.js';
import { loadSettings } from './bot.js';
import { provVigente } from './cobranza.js';

const r = new Hono();
const body = async (c) => {
  try {
    return await c.req.json();
  } catch {
    return {};
  }
};
const DAY = 864e5;
const bump = (env, id) => env.DB.prepare('UPDATE stores SET rev = rev + 1 WHERE id = ?').bind(id).run();
const dayStart = (s, tz) => {
  const [y, m, d] = s.split('-').map(Number);
  const g = Date.UTC(y, m - 1, d);
  return g - tzOffset(g, tz);
};
const FINAL = [...VENDIDO, ...PERDIDO];
const inList = (n) => Array(n).fill('?').join(',');

// Qué pedidos ve cada rol: despacho de provincia solo provincia y agencia
function modosFor(role) {
  return role === 'despacho_prov' ? ['ce_prov', 'agencia'] : Object.keys(MODOS);
}

async function orderFor(c, id) {
  const o = await getOrder(c.env, id);
  if (!o) fail(404, 'Ese pedido no existe.');
  const store = await storeFor(c, o.store_id, 'any');
  if (!modosFor(store.role).includes(o.modo)) fail(403, 'Tu rol no ve este tipo de pedido.');
  return { order: o, store };
}

r.get('/stores/:id/pedidos', async (c) => {
  const st = await storeFor(c, c.req.param('id'), 'any');
  const q = c.req.query();
  const tz = st.timezone || 'America/Lima';
  const today = localDay(now(), tz);
  const dia = /^\d{4}-\d{2}-\d{2}$/.test(q.dia || '') ? q.dia : today;
  const modos = modosFor(st.role).filter((m) => (q.grupo === 'lima' ? m === 'lima' : q.grupo === 'prov' ? m !== 'lima' : true));
  if (!modos.length) return c.json({ pedidos: [], estados: {}, dias: [], dia });
  const db = c.env.DB;
  const where = ['store_id = ?', `modo IN (${inList(modos.length)})`];
  const vals = [st.id, ...modos];
  if (q.vista === 'pendientes') {
    where.push(`status NOT IN (${inList(FINAL.length)})`);
    vals.push(...FINAL);
  } else if (!q.q) {
    where.push('created_at >= ? AND created_at < ?');
    vals.push(dayStart(dia, tz), dayStart(dia, tz) + DAY);
  }
  if (q.q) {
    const like = `%${String(q.q).trim().replace(/[%_]/g, '')}%`;
    const n = Number(String(q.q).replace(/\D/g, ''));
    where.push('(nombre LIKE ? OR celular LIKE ? OR dni LIKE ? OR distrito LIKE ? OR ciudad LIKE ? OR ext_name LIKE ? OR number = ?)');
    vals.push(like, like, like, like, like, like, n || -1);
  }
  const base = where.join(' AND ');
  const { results: byStatus } = await db.prepare(`SELECT status, COUNT(*) AS n, SUM(total) AS total FROM orders WHERE ${base} GROUP BY status`).bind(...vals).all();
  const sw = [...where];
  const sv = [...vals];
  if (q.estado) {
    sw.push('status = ?');
    sv.push(q.estado);
  }
  const { results } = await db.prepare(`SELECT * FROM orders WHERE ${sw.join(' AND ')} ORDER BY created_at DESC LIMIT 500`).bind(...sv).all();
  // Tira de días: pedidos de los últimos 14 días (sin el filtro de estado)
  const from = dayStart(localDay(now() - 13 * DAY, tz), tz);
  const { results: rows } = await db.prepare(
    `SELECT created_at, status FROM orders WHERE store_id = ? AND modo IN (${inList(modos.length)}) AND created_at >= ? LIMIT 20000`
  ).bind(st.id, ...modos, from).all();
  const dias = [];
  for (let i = 13; i >= 0; i--) dias.push({ dia: localDay(now() - i * DAY, tz), n: 0, perdidos: 0 });
  const idx = Object.fromEntries(dias.map((d, i) => [d.dia, i]));
  for (const x of rows) {
    const k = idx[localDay(x.created_at, tz)];
    if (k == null) continue;
    if (PERDIDO.includes(x.status)) dias[k].perdidos++;
    else dias[k].n++;
  }
  return c.json({
    dia, today,
    pedidos: results.map(shape),
    estados: Object.fromEntries(byStatus.map((x) => [x.status, { n: x.n, total: x.total || 0 }])),
    dias,
  });
});

r.get('/pedidos/:id', async (c) => {
  const { order } = await orderFor(c, c.req.param('id'));
  const { results: events } = await c.env.DB.prepare(
    'SELECT e.kind, e.detail, e.created_at, u.name AS user_name FROM order_events e LEFT JOIN users u ON u.id = e.user_id WHERE e.order_id = ? ORDER BY e.id DESC LIMIT 100'
  ).bind(order.id).all();
  const s = await loadSettings(c.env, order.store_id);
  const p = shape(order);
  const store = await c.env.DB.prepare('SELECT * FROM stores WHERE id = ?').bind(order.store_id).first();
  // Pedido sin colores (los creó la IA antes de guardarlos): se sugieren los del chat para no escribirlos a mano
  let sugerido = null;
  if (order.chat_id && !p.items.some((i) => String(i.color || '').trim())) {
    const chat = await c.env.DB.prepare('SELECT * FROM chats WHERE id = ?').bind(order.chat_id).first();
    if (chat) {
      const d = draftFromChat(await chatConForm(c.env, chat), store);
      if (d.items.some((i) => i.color)) sugerido = { items: d.items, dni: d.dni, sede: d.sede, direccion: d.direccion };
    }
  }
  return c.json({ pedido: p, events, texto: orderText(order, { horario: s.entrega_horario }), sugerido, colores: storeColors(store) });
});

r.post('/stores/:id/pedidos', async (c) => {
  const st = await storeFor(c, c.req.param('id'), 'any');
  const u = await requireUser(c);
  const b = await body(c);
  if (b.chat_id) {
    const ch = await c.env.DB.prepare('SELECT id, ad_id FROM chats WHERE id = ? AND store_id = ?').bind(Number(b.chat_id), st.id).first();
    if (!ch) fail(400, 'Ese chat no es de esta tienda.');
    b.chat_id = ch.id;
    if (!b.ad_id) b.ad_id = ch.ad_id;
    // No duplicar: si el chat ya tiene un pedido en curso (por ejemplo el que creó la IA), se avisa
    const ya = b.forzar ? null : await pedidoAbierto(c.env, ch.id);
    if (ya) fail(409, `Este chat ya tiene el pedido #${ya.number} (${ESTADOS[ya.status] || ya.status}). Ábrelo y edítalo en vez de crear otro.`, { abierto: { id: ya.id, number: ya.number, status: ya.status } });
  }
  if (b.modo && !modosFor(st.role).includes(b.modo)) fail(403, 'Tu rol no puede crear ese tipo de pedido.');
  const o = await insertOrder(c.env, st, b, { userId: u.id, source: b.chat_id ? 'whatsapp' : 'manual' });
  c.executionCtx.waitUntil(onOrderCreated(c.env, st, o).catch((e) => console.error('pedido', e)));
  return c.json({ pedido: shape(o) });
});

r.get('/chats/:id/pedido-borrador', async (c) => {
  const { chat, store } = await chatFor(c, c.req.param('id'));
  const d = draftFromChat(await chatConForm(c.env, chat), store);
  const e = await defaultEntrega(c.env, store);
  return c.json({ borrador: { ...d, entrega: d.modo === 'agencia' ? null : d.entrega || e.dia }, horario: e.horario, colores: storeColors(store) });
});

// Datos del bot + lo que falte del último formulario que mandó la IA
async function chatConForm(env, chat) {
  let v = {};
  try {
    v = JSON.parse(chat.bot_vars || '{}') || {};
  } catch {}
  if (!v.colores || !v.talla || !v.nombre || !v.dni || !v.direccion) {
    const f = await env.DB.prepare("SELECT body FROM messages WHERE chat_id = ? AND direction = 'out' AND body LIKE '%Pedido:%' AND (body LIKE '%Cantidad%' OR body LIKE '%Monto total%') ORDER BY id DESC LIMIT 1").bind(chat.id).first();
    if (f?.body) for (const [k, x] of Object.entries(varsFromForm(f.body))) if (!v[k]) v[k] = x;
  }
  return { ...chat, bot_vars: JSON.stringify(v) };
}

// Formulario listo para copiar (ficha del chat): datos del bot + lo que falte del último formulario de la IA
// Si la clienta ya tiene un pedido (de Shopify, de la IA o a mano), el formulario sale de ese pedido: es lo que se acordó
r.get('/chats/:id/formulario', async (c) => {
  const { chat, store } = await chatFor(c, c.req.param('id'));
  // 23 dic 2026 (Jordan): el formulario sale SIEMPRE del pedido de la clienta (lo que se acordó: total y adelanto),
  // aunque tenga más de 7 días o ya haya salido. Antes, un pedido viejo se volvía a calcular con los precios
  // y el adelanto de hoy (ej. 50 % en vez de los S/30 que pagó).
  const o = (await pedidoAbierto(c.env, chat.id, 7)) ||
    (await c.env.DB.prepare(`SELECT * FROM orders WHERE chat_id = ? AND status NOT IN ('cancelado', 'rechazado') AND created_at > ? ORDER BY id DESC LIMIT 1`)
      .bind(chat.id, Date.now() - 60 * 864e5).first());
  const d = o ? shape(o) : draftFromChat(await chatConForm(c.env, chat), store);
  if (store.rubro !== 'simple') d.items = await cinturasDelChat(c.env, store.id, chat.id, d.items).catch(() => d.items);
  const falta = [];
  if (!d.nombre || d.nombre === chat.profile_name) falta.push('nombre');
  if (d.modo === 'agencia') {
    if (!d.dni) falta.push('DNI');
    if (!d.sede) falta.push('sede');
  } else if (!d.direccion) falta.push('dirección');
  if (!d.items.some((i) => i.color)) falta.push('colores');
  const cfgC = cfgForChat(store, chat);
  return c.json({ texto: formText(d, cfgOf(store)), falta, modo: d.modo, pedido: o ? o.number : null, total: d.total || 0, adelanto: d.adelanto || 0, adelanto_pct: Number(cfgC.adelanto_pct) || 0, adelanto_fijo: Number(cfgC.adelanto) || 0 });
});

// 💸 Botón rápido del adelanto (21 dic, Jordan): cambia el adelanto del pedido en curso (o, si todavía no hay pedido,
// lo deja guardado para cuando se agende) y el formulario se arma con ese monto
r.post('/chats/:id/adelanto', async (c) => {
  const { chat, store } = await chatFor(c, c.req.param('id'));
  const u = await requireUser(c);
  const b = await body(c);
  const monto = Math.round(Math.max(0, Number(b.monto) || 0) * 100) / 100;
  if (!(monto >= 0) || monto > 100000) fail(400, 'Monto no válido.');
  const o = await pedidoAbierto(c.env, chat.id, 7);
  if (o) {
    if (['recogido', 'entregado', 'no_recogido'].includes(o.status)) fail(409, 'Ese pedido ya terminó.');
    const adel = Math.min(monto, Number(o.total) || monto);
    await c.env.DB.prepare('UPDATE orders SET adelanto = ?, updated_at = ? WHERE id = ?').bind(adel, now(), o.id).run();
    await addEvent(c.env, o.id, 'edicion', `💸 Adelanto cambiado a S/${adel} (antes S/${Number(o.adelanto) || 0})`, u.id);
    await c.env.DB.prepare('UPDATE stores SET rev = rev + 1 WHERE id = ?').bind(store.id).run();
    return c.json({ ok: true, adelanto: adel, pedido: o.number });
  }
  const ch = await c.env.DB.prepare('SELECT bot_vars FROM chats WHERE id = ?').bind(chat.id).first();
  let v = {};
  try {
    v = JSON.parse(ch?.bot_vars || '{}') || {};
  } catch {}
  v.__fix = { ...(v.__fix || {}), adelanto: monto };
  await c.env.DB.prepare('UPDATE chats SET bot_vars = ?, updated_at = ? WHERE id = ?').bind(JSON.stringify(v), now(), chat.id).run();
  return c.json({ ok: true, adelanto: monto, pedido: null });
});

r.get('/chats/:id/pedidos', async (c) => {
  const { chat } = await chatFor(c, c.req.param('id'));
  const { results } = await c.env.DB.prepare(`SELECT o.*, EXISTS (SELECT 1 FROM order_events e WHERE e.order_id = o.id AND e.detail LIKE 'Mandó la captura%') AS captura,
    EXISTS (SELECT 1 FROM order_events e WHERE e.order_id = o.id AND e.detail LIKE 'La clienta confirmó por WhatsApp%') AS dijo_si
    FROM orders o WHERE o.chat_id = ? ORDER BY o.id DESC LIMIT 30`).bind(chat.id).all();
  return c.json({ pedidos: results.map(shape) });
});

// Provincia (Shopify): después de que la asesora corrigió el pedido, el sistema sigue solo:
// pide DNI (si falta) → lista de agencias Shalom → adelanto con Yape. Pedido de agencia en curso de 7 días.
r.post('/chats/:id/provincia-seguir', async (c) => {
  const { chat, store } = await chatFor(c, c.req.param('id'));
  const u = await requireUser(c);
  if (!windowOpen(chat)) fail(409, 'Pasaron más de 24 h desde el último mensaje de la clienta: ya no se le puede escribir gratis. Escríbele con una plantilla.');
  const o = await c.env.DB.prepare(
    `SELECT * FROM orders WHERE chat_id = ? AND modo = 'agencia' AND status IN ('nuevo', 'por_pagar') AND created_at > ? ORDER BY id DESC LIMIT 1`
  ).bind(chat.id, now() - 7 * 864e5).first();
  if (!o) fail(404, 'Este chat no tiene un pedido de agencia (Shalom) pendiente.');
  if (o.status !== 'por_pagar') await setOrderStatus(c.env, store, o, 'por_pagar', u.id, 'La asesora siguió con la sede y el adelanto');
  // ya no está «por atender»: la asesora lo revisó
  await c.env.DB.prepare(
    `DELETE FROM chat_labels WHERE chat_id = ? AND label_id IN (SELECT id FROM labels WHERE store_id = ? AND name IN ('ATENDER PENDIENTE', 'ASESOR'))`
  ).bind(chat.id, store.id).run();
  await addEvent(c.env, o.id, 'nota', 'La asesora tocó «Seguir: sede y adelanto»', u.id);
  await provinciaSiguiente(c.env, store, chat, o);
  const v = await c.env.DB.prepare('SELECT bot_vars FROM chats WHERE id = ?').bind(chat.id).first();
  let paso = null;
  try {
    paso = JSON.parse(v?.bot_vars || '{}').__shp?.paso || null;
  } catch {}
  return c.json({ ok: true, pedido: o.number, paso });
});

// La asesora deja que el bot termine un cambio de colores/talla: con `colores` («negro, beige y azul») lo cambia ya;
// sin `colores` solo deja al bot esperando su respuesta (ej.: la asesora ya le preguntó «¿cuáles te cambio?»)
r.post('/chats/:id/cambio', async (c) => {
  const { chat, store } = await chatFor(c, c.req.param('id'));
  const u = await requireUser(c);
  const b = await c.req.json().catch(() => ({}));
  if (!windowOpen(chat)) fail(409, 'Pasaron más de 24 h desde el último mensaje de la clienta: ya no se le puede escribir gratis.');
  const o = await c.env.DB.prepare("SELECT * FROM orders WHERE chat_id = ? AND status IN ('nuevo', 'por_pagar', 'confirmado', 'validado', 'reprogramado') AND created_at > ? ORDER BY id DESC LIMIT 1")
    .bind(chat.id, now() - 7 * 864e5).first();
  if (!o) fail(404, 'Este chat no tiene un pedido abierto.');
  await c.env.DB.prepare(
    `DELETE FROM chat_labels WHERE chat_id = ? AND label_id IN (SELECT id FROM labels WHERE store_id = ? AND name IN ('ATENDER PENDIENTE', 'ASESOR'))`
  ).bind(chat.id, store.id).run();
  const sig = o.modo === 'agencia' ? 'agencia' : 'lima';
  const v = await c.env.DB.prepare('SELECT bot_vars FROM chats WHERE id = ?').bind(chat.id).first();
  let paso = null;
  try {
    paso = JSON.parse(v?.bot_vars || '{}').__shp?.paso || null;
  } catch {}
  const volver = o.status === 'por_pagar' && paso === 'pago' ? 'pago' : ['confirmado', 'validado', 'reprogramado'].includes(o.status) ? 'fin' : null;
  const colores = String(b.colores || '').trim();
  await addEvent(c.env, o.id, 'nota', colores ? `La asesora cambió los colores por el bot: ${colores}` : 'La asesora dejó al bot esperando los colores nuevos', u.id);
  if (colores) await iniciarCambio(c.env, store, chat, shape(o), colores, sig, volver);
  else await esperarCambio(c.env, store, chat, o, sig, volver);
  return c.json({ ok: true, pedido: o.number });
});

r.patch('/pedidos/:id', async (c) => {
  const { order, store } = await orderFor(c, c.req.param('id'));
  const u = await requireUser(c);
  const b = await body(c);
  const cfg = cfgOf(store);
  const patch = cleanOrder(b, cfg, order);
  if (patch.modo && !modosFor(store.role).includes(patch.modo)) fail(403, 'Tu rol no puede pasar el pedido a ese tipo.');
  const status = patch.status;
  delete patch.status;
  const keys = Object.keys(patch).filter((k) => String(patch[k] ?? '') !== String(order[k] ?? ''));
  if (keys.length) {
    await c.env.DB.prepare(`UPDATE orders SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).bind(...keys.map((k) => patch[k]), now(), order.id).run();
    const names = { items: 'productos', modo: 'tipo de envío', total: 'total', adelanto: 'adelanto', entrega: 'día de entrega', guia: 'nro. de orden Shalom', guia_codigo: 'código Shalom' };
    await addEvent(c.env, order.id, 'edicion', `Cambió ${keys.map((k) => names[k] || k).join(', ')}`, u.id);
  }
  let cur = await getOrder(c.env, order.id);
  // Guía nueva: rastrear de una vez (en segundo plano)
  if ((keys.includes('guia') || keys.includes('guia_codigo') || keys.includes('courier')) && cur.guia && (cur.guia_codigo || cur.courier === 'olva')) {
    c.executionCtx.waitUntil(trackOrder(c.env, store, cur, u.id).catch((e) => console.error('rastreo', e)));
  }
  if (patch.modo && !FLUJO[cur.modo].includes(cur.status)) cur = await setOrderStatus(c.env, store, cur, firstStatus(cur.modo), u.id, 'Cambió el tipo de envío');
  if (status && status !== cur.status) cur = await setOrderStatus(c.env, store, cur, status, u.id);
  await bump(c.env, store.id);
  const s = await loadSettings(c.env, store.id);
  return c.json({ pedido: shape(cur), texto: orderText(cur, { horario: s.entrega_horario }) });
});

// Rastrear la guía de Shalom ahora
r.post('/pedidos/:id/rastrear', async (c) => {
  const { order, store } = await orderFor(c, c.req.param('id'));
  const u = await requireUser(c);
  const r2 = await trackOrder(c.env, store, order, u.id);
  return c.json({ ok: r2.ok, error: r2.error || null, summary: r2.summary, pedido: shape(r2.order) });
});

// Recompra: el mismo pedido otra vez, con los mismos datos de entrega
r.post('/pedidos/:id/duplicar', async (c) => {
  const { order, store } = await orderFor(c, c.req.param('id'));
  const u = await requireUser(c);
  const s = shape(order);
  const o = await insertOrder(c.env, store, {
    chat_id: s.chat_id, modo: s.modo, nombre: s.nombre, celular: s.celular, dni: s.dni, distrito: s.distrito, direccion: s.direccion, referencia: s.referencia,
    ciudad: s.ciudad, sede: s.sede, items: s.items, ad_id: s.ad_id, notas: `Recompra del pedido #${s.number}`,
  }, { userId: u.id, source: s.chat_id ? 'whatsapp' : 'manual' });
  await addEvent(c.env, order.id, 'nota', `Se duplicó como pedido #${o.number} (recompra)`, u.id);
  c.executionCtx.waitUntil(onOrderCreated(c.env, store, o).catch((e) => console.error('pedido', e)));
  return c.json({ pedido: shape(o) });
});

r.delete('/pedidos/:id', async (c) => {
  const { order } = await orderFor(c, c.req.param('id'));
  const store = await storeFor(c, order.store_id, 'config');
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM order_jobs WHERE order_id = ?').bind(order.id),
    c.env.DB.prepare('DELETE FROM order_events WHERE order_id = ?').bind(order.id),
    c.env.DB.prepare('DELETE FROM orders WHERE id = ?').bind(order.id),
    c.env.DB.prepare('UPDATE chats SET updated_at = ? WHERE id = ?').bind(now(), order.chat_id || 0),
  ]);
  await bump(c.env, store.id);
  return c.json({ ok: true });
});

/* ---------- Configuración → Pedidos y Shopify ---------- */

function shopifyInfo(c, st) {
  const origin = new URL(c.req.url).origin;
  const secret = st.shopify_secret || 'SHOPIFY_SECRET';
  return { url: st.shopify_key ? `${origin}/shopify/${st.id}/${st.shopify_key}` : null, secret_name: secret, secret_ok: !!c.env[secret], last_at: st.shopify_last_at || null };
}

r.get('/stores/:id/pedidos-config', async (c) => {
  const st = await storeFor(c, c.req.param('id'), 'config');
  return c.json({
    cfg: cfgOf(st), defaults: DEFAULT_CFG, modos: MODOS, estados: ESTADOS, flujo: FLUJO,
    shopify: shopifyInfo(c, st), autos: await loadAutos(c.env, st.id), vars: AUTO_VARS,
    plantillas_ok: !!st.waba_id && st.status === 'activo',
    capi: capiInfo(st),
    conv: convInfo(c, st),
    stock_ahora: await stockAhora(c.env, st.id, cfgOf(st)).catch(() => null),
  });
});

/* ---------- Compra confirmada a los píxeles de la web (Meta y TikTok) ---------- */
function convInfo(c, st) {
  let last = null;
  try {
    last = st.conv_last ? JSON.parse(st.conv_last) : null;
  } catch {}
  return { cfg: convOf(st), meta_token: !!c.env.META_PIXEL_TOKEN, tiktok_token: !!(c.env.TIKTOK_EVENTS_TOKEN || c.env.TIKTOK_EVENTS_TOKEN_2), last };
}

r.patch('/stores/:id/conversiones', async (c) => {
  const st = await storeFor(c, c.req.param('id'), 'config');
  const b = await body(c);
  const cfg = convOf(st);
  if ('meta_pixel' in b) {
    const v = String(b.meta_pixel || '').replace(/\s/g, '');
    if (v && !/^\d{10,20}$/.test(v)) fail(400, 'El ID del píxel de Meta son solo números (15 o 16).');
    cfg.meta_pixel = v;
  }
  if ('tiktok_pixel' in b) {
    const v = String(b.tiktok_pixel || '').replace(/\s/g, '');
    if (v && !/^[A-Za-z0-9]{10,40}$/.test(v)) fail(400, 'El código del píxel de TikTok son letras y números (unos 20).');
    cfg.tiktok_pixel = v;
  }
  if ('tiktok_map' in b) {
    // «cargo = DBPBUC3C77U4J2JR6IMG» una línea por producto
    const lines = Array.isArray(b.tiktok_map) ? b.tiktok_map : String(b.tiktok_map || '').split(/\n/);
    cfg.tiktok_map = lines.map((l) => (typeof l === 'string' ? l.split(/[=:]/) : [l.p, l.id])).map(([p, id]) => ({ p: clip(String(p || '').trim(), 40), id: String(id || '').replace(/\s/g, '') })).filter((m) => m.p && m.id);
    for (const m of cfg.tiktok_map) if (!/^[A-Za-z0-9]{10,40}$/.test(m.id)) fail(400, `El código del píxel para «${m.p}» no parece de TikTok (letras y números, unos 20).`);
  }
  for (const k of ['meta_event', 'tiktok_event']) if (k in b) cfg[k] = clip(String(b[k] || '').replace(/[^\w]/g, ''), 40) || CONV_DEFAULT[k];
  await c.env.DB.prepare('UPDATE stores SET conv = ?, rev = rev + 1 WHERE id = ?').bind(JSON.stringify(cfg), st.id).run();
  const fresh = await c.env.DB.prepare('SELECT * FROM stores WHERE id = ?').bind(st.id).first();
  return c.json({ conv: convInfo(c, fresh) });
});

/* ---------- Compra a Meta (CAPI) ---------- */

function capiInfo(st) {
  let last = null;
  try {
    last = st.capi_last ? JSON.parse(st.capi_last) : null;
  } catch {}
  return { on: !!st.capi_on, dataset: st.capi_dataset || null, last, conectado: !!st.waba_id && st.status === 'activo', propio: !!st.token_enc };
}

r.patch('/stores/:id/capi', async (c) => {
  const st = await storeFor(c, c.req.param('id'), 'config');
  const b = await body(c);
  const on = !!b.on;
  let error = null;
  if (on) {
    if (!st.waba_id || st.status !== 'activo') fail(400, 'Primero conecta el número de WhatsApp de esta tienda.');
    try {
      await ensureDataset(c.env, st);
    } catch (e) {
      error = e.message;
    }
  }
  await c.env.DB.prepare('UPDATE stores SET capi_on = ?, capi_auto = 2, capi_last = COALESCE(?, capi_last), rev = rev + 1 WHERE id = ?')
    .bind(on && !error ? 1 : 0, error ? JSON.stringify({ at: now(), ok: false, msg: clip(error, 300) }) : null, st.id).run();
  let fresh = await c.env.DB.prepare('SELECT * FROM stores WHERE id = ?').bind(st.id).first();
  // Recién prendida: manda también los pedidos de los últimos días que no se avisaron
  const reenvio = fresh.capi_on && (b.reenviar !== false) ? await backfillPurchases(c.env, fresh) : null;
  if (reenvio?.revisados) fresh = await c.env.DB.prepare('SELECT * FROM stores WHERE id = ?').bind(st.id).first();
  return c.json({ capi: capiInfo(fresh), error, reenvio });
});

r.patch('/stores/:id/pedidos-config', async (c) => {
  const st = await storeFor(c, c.req.param('id'), 'config');
  const b = await body(c);
  const cfg = cfgOf(st);
  const n = (v, d) => (Number.isFinite(Number(v)) ? Math.max(0, Number(v)) : d);
  if ('producto' in b) cfg.producto = clip(String(b.producto || '').trim(), 80) || DEFAULT_CFG.producto;
  if ('colores' in b) {
    const l = (Array.isArray(b.colores) ? b.colores : String(b.colores || '').split(/,|\n|;/)).map((x) => clip(String(x).trim(), 30)).filter(Boolean).slice(0, 40);
    if (l.length) cfg.colores = l;
    else delete cfg.colores;
  }
  if (b.precios && typeof b.precios === 'object') {
    const p = {};
    for (const [k, v] of Object.entries(b.precios)) if (/^\d{1,2}$/.test(k) && Number(v) > 0) p[k] = Math.round(Number(v) * 100) / 100;
    if (!Object.keys(p).length) fail(400, 'Pon al menos el precio de 1 unidad.');
    cfg.precios = p;
  }
  if ('mayor_desde' in b) cfg.mayor_desde = Math.round(n(b.mayor_desde, 0));
  if ('mayor_unit' in b) cfg.mayor_unit = n(b.mayor_unit, 0);
  if ('adelanto' in b) cfg.adelanto = n(b.adelanto, 30);
  if ('adelanto_pct' in b) cfg.adelanto_pct = Math.min(100, Math.max(0, Math.round(n(b.adelanto_pct, 0))));
  if ('prov_modo' in b) cfg.prov_modo = b.prov_modo === 'ce_prov' ? 'ce_prov' : 'agencia';
  if ('sin_cobertura' in b) cfg.sin_cobertura = clip(String(b.sin_cobertura || ''), 2000);
  if ('recompra_dias' in b) cfg.recompra_dias = Math.min(Math.max(Math.round(n(b.recompra_dias, 20)), 1), 365);
  // Precios viejos para clientas que ya escribían antes del cambio (null = quitar)
  if ('precios_antes' in b) {
    if (b.precios_antes && typeof b.precios_antes === 'object') {
      const pa = {};
      for (const [k, v] of Object.entries(b.precios_antes)) if (Number(k) > 0 && Number(v) > 0) pa[Number(k)] = Math.round(Number(v) * 100) / 100;
      cfg.precios_antes = pa;
    } else delete cfg.precios_antes;
  }
  // Varios cambios de precio seguidos: [{ hasta: timestamp, precios: {1: 109, …} }]
  if ('precios_tramos' in b) {
    if (Array.isArray(b.precios_tramos) && b.precios_tramos.length) {
      cfg.precios_tramos = b.precios_tramos
        .map((t) => {
          const pr = {};
          for (const [k, v] of Object.entries(t?.precios || {})) if (Number(k) > 0 && Number(v) > 0) pr[Number(k)] = Math.round(Number(v) * 100) / 100;
          const x = { hasta: Math.round(Number(t?.hasta) || 0), precios: pr };
          if (t?.adelanto != null && t.adelanto !== '') x.adelanto = Math.max(0, Number(t.adelanto) || 0);
          if (t?.adelanto_pct != null && t.adelanto_pct !== '') x.adelanto_pct = Math.min(100, Math.max(0, Number(t.adelanto_pct) || 0));
          if (t?.mayor_desde != null && t.mayor_desde !== '') { x.mayor_desde = Math.max(0, Math.round(Number(t.mayor_desde) || 0)); x.mayor_unit = Math.max(0, Number(t.mayor_unit) || 0); }
          return x;
        })
        .filter((t) => t.hasta > 0 && Object.keys(t.precios).length)
        .slice(0, 10);
      delete cfg.precios_antes;
      delete cfg.precios_desde;
    } else delete cfg.precios_tramos;
  }
  // Stock por color: { desde: timestamp, colores: { Malva: 4, … }, alias: { rosado: 'Malva' } } = lo que quedaba libre en «desde»;
  // cada venta nueva se descuenta sola (stockAhora en bot.js). null = quitar
  if ('stock' in b) {
    if (b.stock && typeof b.stock === 'object' && b.stock.colores) {
      const col = {};
      for (const [k, v] of Object.entries(b.stock.colores)) if (String(k).trim() && Number(v) >= 0) col[clip(String(k).trim(), 40)] = Math.round(Number(v));
      const alias = {};
      for (const [k, v] of Object.entries(b.stock.alias || {})) if (String(k).trim() && String(v).trim()) alias[clip(String(k).trim().toLowerCase(), 40)] = clip(String(v).trim(), 40);
      cfg.stock = { desde: Math.round(Number(b.stock.desde) || now()), colores: col, alias };
    } else delete cfg.stock;
  }
  if ('precios_desde' in b) {
    if (Number(b.precios_desde) > 0) cfg.precios_desde = Math.round(Number(b.precios_desde));
    else delete cfg.precios_desde;
  }
  if (b.al_agendar && typeof b.al_agendar === 'object') {
    const a = b.al_agendar;
    const x = cfg.al_agendar;
    if ('on' in a) x.on = a.on ? 1 : 0;
    if ('prov_corte_h' in a) x.prov_corte_h = Math.min(Math.max(Math.round(n(a.prov_corte_h, 14)), 0), 23);
    for (const k of ['lima_hoy', 'lima_manana', 'prov_hoy', 'prov_manana']) if (k in a) x[k] = clip(String(a[k] || '').trim(), 1500) || DEFAULT_CFG.al_agendar[k];
  }
  if ('carrito_min' in b) cfg.carrito_min = Math.min(Math.max(Math.round(n(b.carrito_min, 60)), 15), 1440);
  const sets = ['order_cfg = ?'];
  const vals = [JSON.stringify(cfg)];
  if ('shopify_secret' in b) {
    const v = String(b.shopify_secret || 'SHOPIFY_SECRET').trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9_]{1,40}$/.test(v)) fail(400, 'El nombre del secreto solo puede tener letras, números y _.');
    sets.push('shopify_secret = ?');
    vals.push(v);
  }
  await c.env.DB.prepare(`UPDATE stores SET ${sets.join(', ')}, rev = rev + 1 WHERE id = ?`).bind(...vals, st.id).run();
  const fresh = await c.env.DB.prepare('SELECT * FROM stores WHERE id = ?').bind(st.id).first();
  return c.json({ cfg: cfgOf(fresh), shopify: shopifyInfo(c, fresh) });
});

r.post('/stores/:id/shopify/enlace', async (c) => {
  const st = await storeFor(c, c.req.param('id'), 'config');
  if ((st.canal || 'mensajes') !== 'shopify') fail(400, 'Esta tienda vende por mensajes. Para conectar tu web, cámbiala a «Por Shopify» en Configuración → General.');
  const key = randomToken(18);
  await c.env.DB.prepare('UPDATE stores SET shopify_key = ? WHERE id = ?').bind(key, st.id).run();
  const fresh = await c.env.DB.prepare('SELECT * FROM stores WHERE id = ?').bind(st.id).first();
  return c.json({ shopify: shopifyInfo(c, fresh) });
});

r.patch('/stores/:id/autos/:key', async (c) => {
  const st = await storeFor(c, c.req.param('id'), 'config');
  const key = c.req.param('key');
  const cur = (await loadAutos(c.env, st.id)).find((a) => a.key === key);
  if (!cur) fail(404, 'Ese mensaje automático no existe.');
  const b = await body(c);
  const patch = {};
  if ('on' in b) patch.on = !!b.on;
  if ('text' in b) {
    const t = String(b.text || '').trim();
    if (!t) fail(400, 'El mensaje no puede quedar vacío.');
    if (t.length > 900) fail(400, 'El mensaje puede tener hasta 900 letras.');
    patch.text = t;
    if (t !== cur.text && cur.tpl_name) Object.assign(patch, { tpl_name: null, tpl_status: null, tpl_vars: null, tpl_reason: null, tpl_prev: prevFrom(cur) }); // cambió el texto: hay que pedir otra plantilla (la aprobada se sigue usando mientras tanto)
  }
  if ('delay_min' in b) patch.delay_min = Math.min(Math.max(Math.round(Number(b.delay_min) || 0), 15), 365 * 1440);
  return c.json({ auto: await saveAuto(c.env, st.id, key, patch) });
});

r.post('/stores/:id/autos/:key/plantilla', async (c) => {
  const st = await storeFor(c, c.req.param('id'), 'config');
  if (st.status !== 'activo' || !st.waba_id) fail(409, 'Primero conecta el número de WhatsApp de esta tienda.');
  return c.json({ auto: await submitTemplate(c.env, st, c.req.param('key')) });
});

// Admin (23 dic 2026, pedido de Jordan): recordatorio de fiestas a todas las que tienen su pedido en la agencia sin recoger
// (sin clave dada ni captura). Sale «Recordatorio para recoger · fiestas», uno por minuto por número desde «desde» (ms);
// los recordatorios de siempre de las 3 horas siguientes se cancelan para no repetir. Sin run solo cuenta.
r.post('/admin/recordatorio-especial', async (c) => {
  const u = await requireUser(c);
  if (!u.is_admin) fail(403, 'Solo el administrador de Control Total puede hacer esto.');
  const b = await c.req.json().catch(() => ({}));
  const ids = (b.stores || []).map(Number).filter(Boolean);
  const desde = Math.max(Number(b.desde) || now(), now());
  const out = [];
  for (const sid of ids) {
    const st = await c.env.DB.prepare('SELECT * FROM stores WHERE id = ?').bind(sid).first();
    if (!st) continue;
    const { results } = await c.env.DB.prepare(
      `SELECT o.id, o.number FROM orders o LEFT JOIN chats ch ON ch.id = o.chat_id
       WHERE o.store_id = ? AND o.status = 'en_agencia' AND ${provVigente('o')}
         AND NOT (COALESCE(ch.clave_dada_at, 0) > COALESCE(o.enviado_at, o.created_at, 0))
         AND NOT (COALESCE(ch.clave_at, 0) > COALESCE(o.status_at, 0))
         AND NOT EXISTS (SELECT 1 FROM order_jobs j WHERE j.order_id = o.id AND j.kind = 'auto:recordatorio_especial' AND j.canceled_at IS NULL AND j.created_at > ?)
       ORDER BY o.status_at`
    ).bind(sid, now() - 2 * 864e5).all();
    const a = (await loadAutos(c.env, sid)).find((x) => x.key === 'recordatorio_especial');
    out.push({ store: sid, name: st.name, pedidos: results.length, on: !!a?.on, plantilla: a?.tpl_status || null });
    if (!b.run || !results.length) continue;
    const t = now();
    const stmts = [];
    results.forEach((o, i) => {
      stmts.push(c.env.DB.prepare('INSERT INTO order_jobs (store_id, order_id, kind, run_at, created_at) VALUES (?, ?, ?, ?, ?)').bind(sid, o.id, 'auto:recordatorio_especial', desde + i * 60e3, t));
      stmts.push(c.env.DB.prepare("UPDATE order_jobs SET canceled_at = ? WHERE order_id = ? AND kind LIKE 'cobro:%' AND done_at IS NULL AND canceled_at IS NULL AND run_at BETWEEN ? AND ?").bind(t, o.id, desde - 3600e3, desde + 3.5 * 3600e3));
    });
    for (let i = 0; i < stmts.length; i += 50) await c.env.DB.batch(stmts.slice(i, i + 50));
  }
  return c.json({ ok: true, desde, tiendas: out });
});

// Admin: copiar y prender avisos automáticos en una tienda de otra empresa (p. ej. guía/agencia/recojo en Orión de Angelo).
// Sin run solo muestra cómo están. Con run: copia el texto de «from» (si se da), prende y pide la plantilla a Meta si no hay.
r.post('/admin/avisos', async (c) => {
  const u = await requireUser(c);
  if (!u.is_admin) fail(403, 'Solo el administrador de Control Total puede hacer esto.');
  const b = await c.req.json().catch(() => ({}));
  const st = await c.env.DB.prepare('SELECT * FROM stores WHERE id = ?').bind(Number(b.store) || 0).first();
  if (!st) fail(404, 'No existe esa tienda.');
  const keys = (b.keys || []).map(String);
  const from = b.from ? await loadAutos(c.env, Number(b.from)) : null;
  // sync: trae de Meta el estado de sus plantillas (aprobada / en revisión) antes de responder
  if (b.sync && st.status === 'activo' && st.waba_id) await syncTemplates(c.env, st).catch(() => {});
  const out = [];
  for (const key of keys) {
    let a = (await loadAutos(c.env, st.id)).find((x) => x.key === key);
    if (!a) {
      out.push({ key, error: 'no existe' });
      continue;
    }
    if (b.run) {
      const src = from?.find((x) => x.key === key);
      const patch = { on: true };
      // renovar: el texto cambió en el código (p. ej. el recordatorio del día 1) → se pide la plantilla nueva;
      // mientras Meta la aprueba sigue saliendo la anterior
      if ((b.renovar || []).includes(key) && a.tpl_name) Object.assign(patch, { tpl_name: null, tpl_status: null, tpl_vars: null, tpl_reason: null, tpl_prev: prevFrom(a) });
      if (src && src.text !== a.text) Object.assign(patch, { text: src.text, ...(a.tpl_name ? { tpl_name: null, tpl_status: null, tpl_vars: null, tpl_reason: null, tpl_prev: prevFrom(a) } : {}) });
      a = await saveAuto(c.env, st.id, key, patch);
      if (!a.tpl_name && st.status === 'activo' && st.waba_id) {
        try {
          a = await submitTemplate(c.env, st, key);
        } catch (e) {
          out.push({ key, on: a.on, error: String(e.message || e).slice(0, 200) });
          continue;
        }
      }
    }
    out.push({ key, on: a.on, tpl: a.tpl_name, estado: a.tpl_status, anterior: a.tpl_prev?.name || null });
  }
  // pendientes: pedidos que avanzaron con el aviso apagado (últimos 3 días) → se les manda ahora el aviso de su paso,
  // en fila (1 cada 2 min por número, de 8 a. m. a 10 p. m.). «Guía enviada» si siguen en camino; «Llegó a la agencia»
  // (+ recordatorios para recoger) si ya están en la agencia. Nunca dos veces al mismo pedido.
  let pendientes = null;
  if (b.pendientes) {
    pendientes = [];
    const autos = await loadAutos(c.env, st.id);
    for (const [key, estados] of [['enviado', ['enviado', 'en_camino']], ['en_agencia', ['en_agencia']]]) {
      if (!keys.includes(key)) continue;
      const { results } = await c.env.DB.prepare(
        `SELECT o.* FROM orders o
          WHERE o.store_id = ? AND o.modo = 'agencia' AND o.status IN (${estados.map(() => '?').join(', ')})
            AND COALESCE(o.aviso_espera, 0) = 0 AND COALESCE(o.status_at, o.enviado_at) > ?
            AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.chat_id = o.chat_id AND m.direction = 'out' AND m.extra LIKE ? AND m.created_at > COALESCE(o.enviado_at, o.status_at) - 86400000)
            AND NOT EXISTS (SELECT 1 FROM order_jobs j WHERE j.order_id = o.id AND j.kind = ? AND j.canceled_at IS NULL)
          ORDER BY o.id`
      ).bind(st.id, ...estados, now() - 3 * 864e5, `%"auto":"${key}"%`, `auto:${key}`).all();
      for (const o of results) pendientes.push({ key, id: o.id, n: o.number, nombre: o.nombre, estado: o.status });
      if (!b.run || !autos.find((x) => x.key === key)?.on) continue;
      for (const o of results) {
        await queueAuto(c.env, st, o, key);
        if (key === 'en_agencia') await programarCobro(c.env, st, o).catch(() => {});
      }
    }
  }
  // reprogramar: los pedidos que ya están en la agencia toman el calendario nuevo de recordatorios
  let reprogramados = null;
  if (b.reprogramar && b.run) {
    const { results } = await c.env.DB.prepare("SELECT * FROM orders WHERE store_id = ? AND modo = 'agencia' AND status = 'en_agencia' AND COALESCE(enviado_at, status_at) > ?").bind(st.id, now() - 20 * 864e5).all();
    for (const o of results) await programarCobro(c.env, st, o).catch(() => {});
    reprogramados = results.length;
  }
  // ver_fila: cómo va la fila de avisos de esta tienda (últimas 24 h) y sus últimos avisos al equipo
  let fila = null;
  if (b.ver_fila) {
    const { results: jobs } = await c.env.DB.prepare("SELECT j.order_id, o.number, j.kind, j.run_at, j.done_at, j.canceled_at FROM order_jobs j LEFT JOIN orders o ON o.id = j.order_id WHERE j.store_id = ? AND j.kind LIKE 'auto:%' AND j.created_at > ? ORDER BY j.id DESC LIMIT 30").bind(st.id, now() - 864e5).all();
    const { results: avisos } = await c.env.DB.prepare('SELECT title, body, created_at FROM notifications WHERE store_id = ? ORDER BY id DESC LIMIT 10').bind(st.id).all();
    fila = { jobs, avisos };
  }
  return c.json({ store: st.name, avisos: out, pendientes, fila, reprogramados });
});

r.post('/stores/:id/autos/sync', async (c) => {
  const st = await storeFor(c, c.req.param('id'), 'config');
  if (st.status !== 'activo' || !st.waba_id) return c.json({ autos: await loadAutos(c.env, st.id) });
  return c.json({ autos: await syncTemplates(c.env, st) });
});

export default r;
