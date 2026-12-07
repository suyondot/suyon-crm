// Gestión Shalom (pedido de Jordan, 7 dic 2026): la clienta con guía en camino o en agencia manda la captura del saldo
// (o pide la clave). El bot NO da la clave: le dice que una asesora se la manda enseguida, deja el chat en 🔑 amarillo
// arriba de todo y avisa al equipo. La clave la manda la asesora a mano.
import { now, windowOpen, titulo } from './util.js';
import { sendText } from './whatsapp.js';
import { notify, cancelJobs } from './bot.js';
import { addEvent } from './orders.js';

export const EN_CAMINO = ['enviado', 'en_camino', 'en_agencia', 'falta_abonar'];

export async function cobranzaInbound(env, store, chat, { type, body }) {
  const captura = type === 'image' || type === 'document';
  const clave = type === 'text' && /\bclaves?\b/i.test(String(body || ''));
  if (!captura && !clave) return false;
  const o = await env.DB.prepare(
    `SELECT * FROM orders WHERE chat_id = ? AND modo = 'agencia' AND status IN (${EN_CAMINO.map(() => '?').join(', ')}) ORDER BY id DESC LIMIT 1`
  ).bind(chat.id, ...EN_CAMINO).first();
  if (!o) return false;
  const t = now();
  await env.DB.prepare("UPDATE chats SET clave_at = ?, bot_paused = 1, unread = MAX(unread, 1), updated_at = ? WHERE id = ?").bind(t, t, chat.id).run();
  await cancelJobs(env, chat.id).catch(() => {});
  const nombre = titulo(o.nombre || '') || 'Una clienta';
  await addEvent(env, o.id, 'nota', captura ? '📸 Mandó la captura del saldo · pásale la clave' : '🔑 Pidió su clave');
  await notify(env, store.id, {
    kind: 'asesora', chatId: chat.id, dedupe: true,
    title: `🔑 ${nombre} ${captura ? 'mandó su captura' : 'pide su clave'} (pedido #${o.number})`,
    body: `Revisa el pago y pásale la clave. Pedido en ${titulo(o.sede || 'su agencia')}.`,
  });
  // Respuesta corta, una vez cada 6 h (si manda 3 fotos seguidas no se le repite)
  const ya = await env.DB.prepare(`SELECT 1 FROM messages WHERE chat_id = ? AND direction = 'out' AND extra LIKE '%"auto":"clave"%' AND created_at > ? LIMIT 1`).bind(chat.id, t - 6 * 3600e3).first();
  if (!ya && store.status === 'activo' && windowOpen({ ...chat, last_inbound_at: t })) {
    const first = String(o.nombre || '').trim().split(/\s+/)[0];
    const text = captura
      ? `¡Gracias${first ? `, ${titulo(first)}` : ''}! 🙌 Recibimos tu captura. Una asesora te mandará la clave enseguida 🔑`
      : `¡Hola${first ? `, ${titulo(first)}` : ''}! 😊 Una asesora te mandará la clave enseguida 🔑`;
    try {
      const wamid = await sendText(env, store, chat.wa_id, text);
      await env.DB.prepare(
        `INSERT INTO messages (chat_id, store_id, wamid, direction, sender, type, body, status, extra, created_at, updated_at) VALUES (?, ?, ?, 'out', 'bot', 'text', ?, 'sent', ?, ?, ?)`
      ).bind(chat.id, store.id, wamid || null, text, JSON.stringify({ auto: 'clave', order: o.id }), t + 1, t + 1).run();
      await env.DB.prepare("UPDATE chats SET last_msg_at = ?, last_preview = ?, last_dir = 'out', updated_at = ? WHERE id = ?").bind(t + 1, text.slice(0, 120), t + 1, chat.id).run();
    } catch (e) {
      console.error('clave', e);
    }
  }
  await env.DB.prepare('UPDATE stores SET rev = rev + 1 WHERE id = ?').bind(store.id).run();
  return true;
}
