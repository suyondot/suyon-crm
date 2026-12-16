// 🔁 Recuperar entregas de Lima (16 dic 2026, pedido de Jordan). Cuando un pedido de Lima no se entrega, se marca el motivo:
//  · 🚫 Rechazó en puerta / ✏️ Otro → no se le escribe más.
//  · 📵 No contestó / 📅 Pidió otro día (sin fecha) → le escribimos para volver a agendar: al toque (8 a. m.–9 p. m.),
//    al día siguiente y al otro (11 a. m.); si sigue sin responder, Aviso para llamarla.
//  · 📅 Pidió otro día con la fecha → se reprograma y se le confirma el día.
// Si responde con un día («mañana», «el sábado») se agenda solo y se le confirma; si dice que ya no lo quiere, se cierra;
// cualquier otra cosa queda para la asesora (💬 Respondió).
// Además, 📞 «El motorizado te está llamando»: aviso al toque cuando el motorizado dice que no contesta.
import { now, localDay, localParts, titulo, windowOpen } from './util.js';
import { getOrder, addEvent } from './orders.js';
import { sendAuto, aLaHora, setOrderStatus } from './automations.js';
import { notify, esRechazo, loadSettings } from './bot.js';
import { fechaDicha } from './fecha.js';
import { sendText } from './whatsapp.js';
import { diaEntrega } from './motorizados.js';

const TZ = 'America/Lima';
const DAY = 864e5;
export const MOTIVOS_NE = { no_contesto: '📵 No contestó', otro_dia: '📅 Pidió otro día', rechazo: '🚫 Rechazó en puerta', otro: '✏️ Otro motivo' };
const VIVOS = ['activa', 'respondio', 'sin_respuesta'];
const sinTilde = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const money = (n) => `S/${Number(n || 0).toLocaleString('es-PE', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
const primer = (n) => titulo(String(n || '').trim().split(/\s+/)[0] || '');

// «el viernes 18», «mañana», «hoy»
export function diaTexto(dia, tz = TZ) {
  const hoy = localDay(now(), tz);
  if (dia === hoy) return 'hoy';
  if (dia === localDay(now() + DAY, tz)) return 'mañana';
  const d = new Date(`${dia}T12:00:00-05:00`);
  return `el ${d.toLocaleDateString('es-PE', { timeZone: tz, weekday: 'long', day: 'numeric' })}`;
}

async function cancelarJobs(env, orderId) {
  await env.DB.prepare("UPDATE order_jobs SET canceled_at = ? WHERE order_id = ? AND kind LIKE 'recup:%' AND done_at IS NULL AND canceled_at IS NULL").bind(now(), orderId).run();
}

// Mensajes para recuperar: el 1.º ya (o 9 a. m. si es de noche), el 2.º y 3.º a las 11 a. m. de los días siguientes y el Aviso al 4.º
async function programar(env, store, o) {
  await cancelarJobs(env, o.id);
  const tz = store.timezone || TZ;
  const t = now();
  const h = localParts(t, tz).h;
  const uno = (h >= 8 && h < 21) || env.TEST_MODE ? t : aLaHora(t, tz, h >= 21 ? 1 : 0, 9);
  const base = uno === t ? t : uno - DAY; // si el 1.º sale mañana temprano, el 2.º va al día siguiente de ese
  const at = [uno, aLaHora(base, tz, 1, 11), aLaHora(base, tz, 2, 11), aLaHora(base, tz, 3, 11)];
  if (at[1] - at[0] < 6 * 3600e3) for (let i = 1; i < 4; i++) at[i] += DAY;
  const kinds = ['recup:1', 'recup:2', 'recup:3', 'recup:fin'];
  const inmediato = uno === t; // de día el 1.º sale ya mismo (no espera al cron)
  await env.DB.batch(kinds.map((k, i) => (i === 0 && inmediato ? null : env.DB.prepare('INSERT INTO order_jobs (store_id, order_id, kind, run_at, created_at) VALUES (?, ?, ?, ?, ?)').bind(store.id, o.id, k, at[i], t))).filter(Boolean));
  return { inmediato, primero: uno };
}

// Al marcar «No se entregó» con su motivo (lo llama marcarResultado). Devuelve lo que hizo.
export async function alNoEntregar(env, store, o, { motivo, para, nota, userId }) {
  const m = MOTIVOS_NE[motivo] ? motivo : 'otro';
  await cancelarJobs(env, o.id);
  const why = `No se entregó · ${MOTIVOS_NE[m]}${nota ? ` · ${nota}` : ''}`;
  if (m === 'rechazo' || m === 'otro') {
    await env.DB.prepare('UPDATE orders SET no_ent = ?, recup = NULL, recup_at = NULL WHERE id = ?').bind(m, o.id).run();
    if (o.status !== 'rechazado') await setOrderStatus(env, store, o, 'rechazado', userId, why);
    return { estado: 'rechazado', escribe: false };
  }
  const t = now();
  if (m === 'otro_dia' && para) {
    await env.DB.prepare("UPDATE orders SET no_ent = ?, recup = 'recuperada', recup_at = ?, entrega = ? WHERE id = ?").bind(m, t, para, o.id).run();
    if (o.status !== 'reprogramado') await setOrderStatus(env, store, { ...o, entrega: para }, 'reprogramado', userId, why);
    const r = await sendAuto(env, store, 'reprogramado_fecha', { order: { id: o.id } });
    await addEvent(env, o.id, 'edicion', `📅 Reprogramado para ${para}`, userId);
    return { estado: 'reprogramado', para, escribe: !!r.ok, error: r.ok ? null : r.error || (r.skipped ? 'El aviso «Pedido reprogramado» está apagado.' : null) };
  }
  // No contestó / Pidió otro día sin fecha: a recuperar
  await env.DB.prepare("UPDATE orders SET no_ent = ?, recup = 'activa', recup_at = ?, entrega = NULL WHERE id = ?").bind(m, t, o.id).run();
  if (o.status !== 'reprogramado') await setOrderStatus(env, store, o, 'reprogramado', userId, why);
  else await addEvent(env, o.id, 'edicion', why, userId);
  const p = await programar(env, store, o);
  if (!p.inmediato) return { estado: 'reprogramado', escribe: true, recup: true, primero: p.primero };
  const r = await sendAuto(env, store, m === 'otro_dia' ? 'recuperar_otro_dia' : 'recuperar_no_contesto', { order: { id: o.id } });
  return { estado: 'reprogramado', escribe: !!r.ok, recup: true, error: r.ok ? null : r.error || (r.skipped ? 'Ese aviso está apagado en Configuración → Pedidos.' : null) };
}

// Al deshacer o marcar Entregado: se apaga la recuperación
export async function limpiarRecup(env, o, entregado = false) {
  await cancelarJobs(env, o.id);
  if (entregado && o.recup) await env.DB.prepare("UPDATE orders SET recup = 'entregada' WHERE id = ?").bind(o.id).run();
  else if (!entregado) await env.DB.prepare('UPDATE orders SET no_ent = NULL, recup = NULL, recup_at = NULL WHERE id = ?').bind(o.id).run();
}

// Cron (order_jobs recup:N)
export async function runRecup(env, store, j) {
  const o = await getOrder(env, j.order_id);
  if (!o || o.recup !== 'activa' || o.modo !== 'lima' || !['reprogramado', 'confirmado'].includes(o.status)) return;
  const ch = o.chat_id ? await env.DB.prepare('SELECT last_inbound_at FROM chats WHERE id = ?').bind(o.chat_id).first() : null;
  // Si ya escribió después de marcarse, no se le sigue mandando (la maneja recuperarInbound o la asesora)
  if (j.kind !== 'recup:1' && ch?.last_inbound_at > (o.recup_at || 0)) return;
  if (j.kind === 'recup:fin') {
    await env.DB.prepare("UPDATE orders SET recup = 'sin_respuesta' WHERE id = ? AND recup = 'activa'").bind(o.id).run();
    await notify(env, store.id, { kind: 'asesora', chatId: o.chat_id, title: `📞 ${titulo(o.nombre || 'Una clienta')} no respondió por su pedido #${o.number}`, body: 'Le escribimos 3 veces para volver a entregarle su pedido de Lima. Llámala o márcalo como perdido en Motorizados.' });
    await addEvent(env, o.id, 'nota', 'No respondió a los 3 mensajes para volver a entregarle: se avisó al equipo');
    return;
  }
  const key = j.kind === 'recup:1' ? (o.no_ent === 'otro_dia' ? 'recuperar_otro_dia' : 'recuperar_no_contesto') : j.kind === 'recup:2' ? 'recuperar_2' : 'recuperar_3';
  await sendAuto(env, store, key, { order: o });
}

async function responder(env, store, chat, o, text, auto) {
  const t = now();
  if (store.status !== 'activo' || !windowOpen({ ...chat, last_inbound_at: t })) return false;
  try {
    const wamid = await sendText(env, store, chat.wa_id, text);
    await env.DB.prepare(
      `INSERT INTO messages (chat_id, store_id, wamid, direction, sender, type, body, status, extra, created_at, updated_at) VALUES (?, ?, ?, 'out', 'bot', 'text', ?, 'sent', ?, ?, ?)`
    ).bind(chat.id, store.id, wamid || null, text, JSON.stringify({ auto, order: o.id }), t + 1, t + 1).run();
    await env.DB.prepare("UPDATE chats SET last_msg_at = ?, last_preview = ?, last_dir = 'out', updated_at = ? WHERE id = ?").bind(t + 1, text.slice(0, 120), t + 1, chat.id).run();
    return true;
  } catch (e) {
    console.error(auto, e);
    return false;
  }
}

// Día de entrega válido a partir del que dijo ella (si dijo «hoy» y ya pasó el corte, o un día sin reparto, el siguiente)
async function diaValido(env, store, dia) {
  const s = (await env.DB.prepare('SELECT corte_h, entrega_sab, entrega_dom FROM bot_settings WHERE store_id = ?').bind(store.id).first()) || {};
  const minimo = diaEntrega(now(), s);
  let d = dia < minimo ? minimo : dia;
  d = diaEntrega(Date.parse(`${d}T08:00:00-05:00`), { ...s, corte_h: 24 }); // corre domingos/sábados sin reparto
  return d;
}

const SI = /^(si|sii+|sí|claro|ok|okey|okay|ya|dale|bueno|de acuerdo|si lo quiero|si quiero|lo quiero|todavia lo quiero|aun lo quiero|si por favor|si porfa)[\s.!👍🙏❤️😊]*$/;

// Mensaje de la clienta con un pedido de Lima por recuperar. true = ya se atendió (el bot no sigue)
export async function recuperarInbound(env, store, chat, { type, body }) {
  if (store.canal !== 'mensajes' && store.canal !== 'shopify') return false;
  const o = await env.DB.prepare(
    `SELECT * FROM orders WHERE chat_id = ? AND recup IN ('activa','respondio','sin_respuesta') AND recup_at > ? AND modo = 'lima' ORDER BY id DESC LIMIT 1`
  ).bind(chat.id, now() - 10 * DAY).first();
  if (!o || !['reprogramado', 'confirmado'].includes(o.status)) return false;
  const txt = String(body || '').trim();
  const esTexto = ['text', 'audio', 'button', 'interactive'].includes(type) && !!txt;
  if (!esTexto) {
    if (type === 'reaction' || type === 'sticker') return false;
    await env.DB.prepare("UPDATE orders SET recup = 'respondio' WHERE id = ?").bind(o.id).run();
    await cancelarJobs(env, o.id);
    return false;
  }
  const tz = store.timezone || TZ;
  const nombre = primer(o.nombre);
  // Ya no lo quiere
  if (esRechazo(txt) || /\b(ya no (lo |la )?(quiero|necesito|deseo)|cancel(a|o|ar|en)|no lo voy a recibir|no voy a poder recibir(lo)?)\b/.test(sinTilde(txt))) {
    await cancelarJobs(env, o.id);
    await env.DB.prepare("UPDATE orders SET recup = 'perdida' WHERE id = ?").bind(o.id).run();
    await setOrderStatus(env, store, o, 'rechazado', null, `Ya no quiere su pedido (respondió: «${txt.slice(0, 80)}»)`);
    await responder(env, store, chat, o, `Entendido${nombre ? `, ${nombre}` : ''} 🙏 Gracias por avisarnos. Si más adelante lo quieres, escríbenos por aquí 💕`, 'recup_no');
    await notify(env, store.id, { kind: 'aviso', chatId: chat.id, title: `❌ ${titulo(o.nombre || 'La clienta')} ya no quiere su pedido #${o.number}`, body: `Respondió: «${txt.slice(0, 120)}»` });
    return true;
  }
  // Dijo un día → se agenda solo
  const dicho = fechaDicha(txt, tz);
  if (dicho) {
    const dia = await diaValido(env, store, dicho);
    await cancelarJobs(env, o.id);
    await env.DB.prepare("UPDATE orders SET recup = 'recuperada', entrega = ?, updated_at = ? WHERE id = ?").bind(dia, now(), o.id).run();
    await addEvent(env, o.id, 'edicion', `🔁 Recuperado: respondió «${txt.slice(0, 60)}» → se entrega ${dia}`);
    const s = await loadSettings(env, store.id).catch(() => ({}));
    const cobrar = Math.max(0, (Number(o.total) || 0) - (Number(o.adelanto) || 0));
    const cambio = dia !== dicho ? (dicho === localDay(now(), tz) ? ' (hoy nuestro motorizado ya salió a repartir)' : '') : '';
    const msg = `¡Listo${nombre ? `, ${nombre}` : ''}! ✅ Te llevamos tu pedido #${o.number} *${diaTexto(dia, tz)}*${cambio} 🛵 ${s.entrega_horario || 'entre 2 y 8 p.m.'}.\n\nTen listo ${money(cobrar)} para pagar al recibir 💕 ¡Te esperamos!`;
    await responder(env, store, chat, o, msg, 'recup_ok');
    await notify(env, store.id, { kind: 'aviso', chatId: chat.id, title: `✅ Recuperado: ${titulo(o.nombre || 'la clienta')} recibe su pedido #${o.number} ${diaTexto(dia, tz)}`, body: `Respondió: «${txt.slice(0, 120)}». Ya está en los pedidos de ese día en Motorizados.` });
    return true;
  }
  // «Sí» sin día → se le pregunta el día (una vez)
  if (SI.test(sinTilde(txt))) {
    const ya = await env.DB.prepare(`SELECT 1 FROM messages WHERE chat_id = ? AND direction = 'out' AND extra LIKE '%"auto":"recup_dia"%' AND created_at > ? LIMIT 1`).bind(chat.id, o.recup_at || 0).first();
    if (!ya) {
      await responder(env, store, chat, o, `¡Genial${nombre ? `, ${nombre}` : ''}! 🙌 ¿Qué día te lo llevamos? Puede ser hoy (si es antes de la 1 p. m.), mañana o el día que prefieras 🛵`, 'recup_dia');
      return true;
    }
  }
  // Otra cosa (una duda, una dirección nueva…): para la asesora
  await cancelarJobs(env, o.id);
  await env.DB.prepare("UPDATE orders SET recup = 'respondio' WHERE id = ?").bind(o.id).run();
  await notify(env, store.id, { kind: 'asesora', chatId: chat.id, title: `💬 ${titulo(o.nombre || 'Una clienta')} respondió por su pedido no entregado #${o.number}`, body: `«${txt.slice(0, 140)}». Respóndele y ponle el día en Motorizados → 🔁 Recuperar.` });
  return false;
}

// La asesora o el dueño eligen el día a mano (o «ya no») desde la lista de recuperar
export async function recupManual(env, store, o, { accion, dia }, userId) {
  if (accion === 'perdida') {
    await cancelarJobs(env, o.id);
    await env.DB.prepare("UPDATE orders SET recup = 'perdida' WHERE id = ?").bind(o.id).run();
    if (o.status !== 'rechazado') await setOrderStatus(env, store, o, 'rechazado', userId, 'Recuperar: se dio por perdido');
    return { ok: true };
  }
  if (accion === 'dia' && /^\d{4}-\d{2}-\d{2}$/.test(dia || '')) {
    await cancelarJobs(env, o.id);
    await env.DB.prepare("UPDATE orders SET recup = 'recuperada', entrega = ? WHERE id = ?").bind(dia, o.id).run();
    if (o.status !== 'reprogramado') await setOrderStatus(env, store, { ...o, entrega: dia }, 'reprogramado', userId, 'Recuperar: se puso el día');
    await addEvent(env, o.id, 'edicion', `🔁 Recuperado: se entrega ${dia}`, userId);
    const r = await sendAuto(env, store, 'reprogramado_fecha', { order: { id: o.id } });
    return { ok: true, escribe: !!r.ok, error: r.ok ? null : r.error || null };
  }
  return { error: 'Elige el día o «ya no».' };
}

// Lista de recuperar (pedidos de Lima no entregados de los últimos 10 días que todavía se pueden salvar, y los recientes cerrados)
export async function listaRecup(env, stores) {
  const ids = stores.map((s) => s.id);
  if (!ids.length) return [];
  const byId = Object.fromEntries(stores.map((s) => [s.id, s]));
  const { results } = await env.DB.prepare(
    `SELECT o.id, o.store_id, o.number, o.nombre, o.celular, o.distrito, o.total, o.adelanto, o.status, o.entrega, o.no_ent, o.recup, o.recup_at, o.chat_id,
       c.last_inbound_at, c.last_preview, c.last_dir, c.unread
     FROM orders o LEFT JOIN chats c ON c.id = o.chat_id
     WHERE o.store_id IN (${ids.map(() => '?').join(',')}) AND o.recup IS NOT NULL AND o.recup_at > ? ORDER BY o.recup_at DESC LIMIT 200`
  ).bind(...ids, now() - 10 * DAY).all();
  return results.map((r) => ({
    order_id: r.id,
    store_id: r.store_id,
    tienda: byId[r.store_id]?.name || '',
    number: r.number,
    nombre: titulo(r.nombre || ''),
    celular: String(r.celular || '').replace(/\D/g, '').slice(-9),
    distrito: titulo(r.distrito || ''),
    cobrar: Math.max(0, (Number(r.total) || 0) - (Number(r.adelanto) || 0)),
    status: r.status,
    entrega: r.entrega,
    motivo: r.no_ent,
    recup: r.recup,
    recup_at: r.recup_at,
    chat_id: r.chat_id,
    respondio: !!(r.last_inbound_at && r.last_inbound_at > r.recup_at),
    ultimo: r.last_dir === 'in' ? r.last_preview || '' : '',
  }));
}

// 📞 «El motorizado te está llamando»
export async function avisarLlamada(env, store, o, userId) {
  if (!o || o.modo !== 'lima') return { error: 'Ese pedido no es de Lima.' };
  if (['entregado', 'rechazado', 'cancelado'].includes(o.status)) return { error: 'Ese pedido ya se cerró.' };
  if (o.moto_aviso_at && o.moto_aviso_at > now() - 10 * 60e3) return { ya: Math.max(1, Math.round((now() - o.moto_aviso_at) / 60e3)) };
  const r = await sendAuto(env, store, 'motorizado_llamando', { order: { id: o.id } });
  if (!r.ok) return { error: r.error || (r.skipped === 'apagado' ? 'El aviso «El motorizado te está llamando» está apagado en Configuración → Pedidos.' : 'No se pudo mandar.') };
  await env.DB.prepare('UPDATE orders SET moto_aviso_at = ? WHERE id = ?').bind(now(), o.id).run();
  await addEvent(env, o.id, 'mensaje', '📞 Se le avisó que el motorizado la está llamando', userId);
  return { ok: true, tipo: r.type };
}
