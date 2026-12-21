// Yapes (21 dic 2026, pedido de Jordan): la IA lee cada captura de pago (monto y número de operación).
// 1) Yape repetido: el mismo número de operación ya llegó en otro chat u otra tienda (sus tiendas comparten la cuenta)
//    → no se toma como pago: 🆘 «Yape repetido» + aviso al equipo, y en Pagos no deja confirmarlo. A la clienta no se le dice nada.
// 2) Pagó menos: si lo que mandó (sumando sus capturas) no llega al adelanto (o al saldo, con el pedido en la agencia),
//    el bot le dice cuánto falta y no se agenda hasta completar.
import { now, titulo } from './util.js';
import { sendText } from './whatsapp.js';
import { notify } from './bot.js';
import { addEvent, cfgForChat, adelantoPara } from './orders.js';
import { leerPago } from './cobranza.js';
import { grupoDe } from './shalompro.js';
import { marcarResolver, claveYaDada } from './resolver.js';

const DAY = 864e5;
const money = (n) => `S/${(Math.round(Number(n) * 100) / 100).toFixed(2).replace(/\.00$/, '')}`;
// Número de operación comparable: solo letras y números, sin ceros delante; al menos 6 caracteres con 4 números
export function normOp(op) {
  const s = String(op || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^0+/, '');
  return s.length >= 6 && (s.match(/\d/g) || []).length >= 4 ? s : null;
}
const montoDe = (re, t) => {
  const m = String(t || '').match(re);
  return m ? Number(m[1].replace(/,/g, '')) || 0 : 0;
};

// ¿Vale la pena leer esta foto? Solo en chats que están por pagar algo: formulario con adelanto/monto restante,
// YAPE PENDIENTE o un pedido de provincia en curso.
async function contexto(env, chat) {
  const t = now();
  const [o, f, yp] = await env.DB.batch([
    env.DB.prepare(
      "SELECT * FROM orders WHERE chat_id = ? AND status NOT IN ('cancelado', 'rechazado', 'entregado', 'recogido', 'no_recogido') AND created_at > ? ORDER BY id DESC LIMIT 1"
    ).bind(chat.id, t - 20 * DAY),
    env.DB.prepare(
      "SELECT id, body, created_at FROM messages WHERE chat_id = ? AND direction = 'out' AND body LIKE '%Pedido:%' AND (body LIKE '%Monto restante%' OR body LIKE '%Adelanto:%') AND created_at > ? ORDER BY id DESC LIMIT 1"
    ).bind(chat.id, t - 7 * DAY),
    env.DB.prepare("SELECT 1 AS x FROM chat_labels cl JOIN labels l ON l.id = cl.label_id WHERE cl.chat_id = ? AND l.name = 'YAPE PENDIENTE' LIMIT 1").bind(chat.id),
  ]);
  const order = o.results[0] || null;
  const form = f.results[0] || null;
  if (order && order.modo === 'lima' && !form) return null; // Lima paga al recibir
  if (!order && !form && !yp.results[0]) return null;
  return { order, form };
}

// Empresas cuyas tiendas comparten la cuenta: la misma empresa y, si está en el grupo de guías, las del grupo
async function empresas(env, store) {
  const g = await grupoDe(env, store.company_id).catch(() => []);
  return g.length ? g : [Number(store.company_id)];
}

// Busca el mismo número de operación en otro chat (de la misma empresa o grupo) y guarda este
async function repetido(env, store, chat, msgId, info) {
  const op = normOp(info.op);
  if (!op) return null;
  const comp = await empresas(env, store);
  const dup = await env.DB.prepare(
    `SELECT y.chat_id, y.store_id, y.monto, y.created_at, s.name AS tienda, c.name, c.profile_name, c.wa_id,
            (SELECT number FROM orders o WHERE o.chat_id = y.chat_id ORDER BY o.id DESC LIMIT 1) AS pedido
       FROM yapes y JOIN stores s ON s.id = y.store_id JOIN chats c ON c.id = y.chat_id
      WHERE y.op = ? AND y.chat_id != ? AND y.msg_id != ? AND s.company_id IN (${comp.map(() => '?').join(',')})
      ORDER BY y.id LIMIT 1`
  ).bind(op, chat.id, msgId, ...comp).first();
  await env.DB.prepare('INSERT OR IGNORE INTO yapes (company_id, store_id, chat_id, msg_id, op, monto, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(store.company_id, store.id, chat.id, msgId, op, info.monto || null, now()).run();
  if (!dup) return null;
  return {
    chat_id: dup.chat_id, store_id: dup.store_id, tienda: dup.tienda, pedido: dup.pedido || null,
    nombre: dup.name || dup.profile_name || `+${dup.wa_id}`, at: dup.created_at, mismo_numero: dup.wa_id === chat.wa_id,
  };
}

// Lo que tiene que pagar ahora y desde cuándo se suman sus capturas
function esperadoDe(store, chat, ctx) {
  const { order: o, form: f } = ctx;
  // Con la guía ya en camino o en la agencia: el saldo (si no se le dio la clave todavía)
  if (o && o.modo !== 'lima' && ['enviado', 'en_camino', 'en_agencia', 'falta_abonar'].includes(o.status)) {
    if (claveYaDada(chat, o)) return null;
    const saldo = Math.max(0, (Number(o.total) || 0) - (Number(o.adelanto) || 0));
    return saldo > 0 ? { tipo: 'saldo', monto: saldo, desde: o.enviado_at || o.status_at || o.created_at, desdeId: 0, order: o } : null;
  }
  // Ya agendado por el equipo: lo revisa el equipo en Pagos
  if (o && !['nuevo', 'por_pagar'].includes(o.status)) return null;
  if (o && o.status === 'por_pagar' && Number(o.adelanto) > 0) return { tipo: 'adelanto', monto: Number(o.adelanto), desde: f ? f.created_at : o.created_at, desdeId: f ? f.id : 0, order: o };
  if (!f) return null;
  const cfg = cfgForChat(store, chat);
  const adel = montoDe(/adelanto\s*:\s*\**\s*S\/\s*([\d.,]+)/i, f.body) || adelantoPara(cfg, montoDe(/monto total\s*:\s*\**\s*S\/\s*([\d.,]+)/i, f.body));
  return adel > 0 ? { tipo: 'adelanto', monto: adel, desde: f.created_at, desdeId: f.id, order: o } : null;
}

async function decir(env, store, chat, text, extra) {
  const t = now();
  try {
    const wamid = await sendText(env, store, chat.wa_id, text);
    await env.DB.prepare(
      `INSERT INTO messages (chat_id, store_id, wamid, direction, sender, type, body, status, extra, created_at, updated_at) VALUES (?, ?, ?, 'out', 'bot', 'text', ?, 'sent', ?, ?, ?)`
    ).bind(chat.id, store.id, wamid || null, text, JSON.stringify(extra), t + 1, t + 1).run();
    await env.DB.prepare("UPDATE chats SET last_msg_at = ?, last_preview = ?, last_dir = 'out', updated_at = ? WHERE id = ?").bind(t + 1, text.slice(0, 120), t + 1, chat.id).run();
  } catch (e) {
    console.error('yape falta', e);
  }
}

// Se llama al llegar una foto o PDF de la clienta. Devuelve { cortar: true } si ya se atendió (repetido o falta pagar)
// y no hay que seguir con el bot (no se agenda solo ni pasa a la asesora como «pagó»).
export async function revisarYape(env, store, chat, msgId) {
  if (!msgId || chat.sim) return null;
  const ctx = await contexto(env, chat);
  if (!ctx) return null;
  const info = await leerPago(env, store, msgId);
  if (info.tipo !== 'pago') return null;
  const t = now();
  // 1) ¿Repetido?
  const dup = await repetido(env, store, chat, msgId, info).catch((e) => (console.error('yape dup', e), null));
  if (dup) {
    const pago = { ...info, dup };
    await env.DB.prepare("UPDATE messages SET extra = json_set(COALESCE(extra, '{}'), '$.pago', json(?)), updated_at = ? WHERE id = ?").bind(JSON.stringify(pago), t, msgId).run();
    const quien = chat.name || chat.profile_name || `+${chat.wa_id}`;
    const donde = `${dup.nombre}${dup.pedido ? ` (pedido #${dup.pedido})` : ''} · ${dup.tienda}`;
    const txt = `Mandó un Yape${info.monto ? ` de ${money(info.monto)}` : ''} (operación ${info.op}) que YA se usó en el chat de ${donde}. No lo confirmes sin revisar.`;
    await marcarResolver(env, store, chat.id, { motivo: 'yape_dup', txt, orderId: ctx.order?.id }).catch(() => {});
    if (dup.store_id !== store.id) await notify(env, dup.store_id, { kind: 'error', chatId: dup.chat_id, title: `⚠️ Yape repetido: ${dup.nombre}`, body: `El mismo Yape (operación ${info.op}) lo mandó ${quien} en ${store.name}.` }).catch(() => {});
    await env.DB.prepare('UPDATE chats SET bot_paused = 1, bot_wait = 0, updated_at = ? WHERE id = ?').bind(t, chat.id).run();
    return { cortar: true, dup };
  }
  // 2) ¿Pagó menos?
  const esp = esperadoDe(store, chat, ctx);
  if (!esp || !(info.monto > 0)) return null;
  const { results } = await env.DB.prepare(
    `SELECT id, json_extract(extra, '$.pago.monto') AS monto, json_extract(extra, '$.pago.op') AS op, json_extract(extra, '$.pago.dup') AS dup FROM messages WHERE chat_id = ? AND direction = 'in' AND json_extract(extra, '$.pago.tipo') = 'pago' AND id <= ? AND (id = ? OR ${esp.desdeId ? 'id > ?' : 'created_at >= ?'})`
  ).bind(chat.id, msgId, msgId, esp.desdeId || esp.desde).all();
  // La misma captura mandada dos veces (mismo número de operación) cuenta una sola vez
  const vistos = new Set();
  const unicos = results.filter((r) => {
    if (r.dup) return false;
    const k = normOp(r.op);
    if (!k) return true;
    if (vistos.has(k)) return false;
    vistos.add(k);
    return true;
  });
  const pagado = Math.round(unicos.reduce((s, r) => s + (Number(r.monto) || 0), 0) * 100) / 100;
  await env.DB.prepare("UPDATE messages SET extra = json_set(json_set(COALESCE(extra, '{}'), '$.pago.esperado', ?), '$.pago.pagado', ?), updated_at = ? WHERE id = ?").bind(esp.monto, pagado, t, msgId).run();
  if (pagado >= esp.monto - 0.5) return null;
  const falta = Math.round((esp.monto - pagado) * 100) / 100;
  const first = titulo(String(chat.name || chat.profile_name || '').trim().split(/\s+/)[0] || '');
  const recibido = unicos.length > 1 ? `Hasta ahora recibimos ${money(pagado)}` : `Recibimos tu pago de ${money(info.monto)}`;
  const text = esp.tipo === 'saldo'
    ? `¡Gracias${first ? `, ${first}` : ''}! 🙌 ${recibido}. El saldo de tu pedido es *${money(esp.monto)}*: te faltan *${money(falta)}* 💸\nApenas completes, envíame la captura y te pasamos tu clave 🔑`
    : `¡Gracias${first ? `, ${first}` : ''}! 🙌 ${recibido}. Tu adelanto es *${money(esp.monto)}*: te faltan *${money(falta)}* 💸\nEnvíame la captura cuando completes y separamos tu pedido 📸`;
  await decir(env, store, chat, text, { auto: 'falta_pago', falta, esperado: esp.monto, pagado });
  if (esp.order) await addEvent(env, esp.order.id, 'nota', `💸 Mandó ${money(info.monto)} (lleva ${money(pagado)} de ${money(esp.monto)}): se le pidió el resto (${money(falta)})`).catch(() => {});
  await env.DB.prepare('UPDATE stores SET rev = rev + 1 WHERE id = ?').bind(store.id).run();
  return { cortar: true, falta, pagado, esperado: esp.monto };
}
