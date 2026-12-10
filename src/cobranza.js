// Gestión Shalom (pedido de Jordan, 7 dic 2026): la clienta con guía en camino o en agencia manda la captura del saldo
// (o pide la clave). El bot NO da la clave: le dice que una asesora se la manda enseguida, deja el chat en 🔑 amarillo
// arriba de todo y avisa al equipo. La clave la manda la asesora a mano.
import { now, windowOpen, titulo, localDay, localParts, tzOffset } from './util.js';
import { fechaDicha, diaTexto } from './fecha.js';
import { sendText } from './whatsapp.js';
import { notify, cancelJobs } from './bot.js';
import { addEvent } from './orders.js';
import { cfgEfectivo, claveDelDia } from './crearguias.js';

export const TRIVIAL = /^(ok+|okey|okay|oki|ok gracias|gracias|muchas gracias|mil gracias|listo|perfecto|genial|ya|ya ok|sí|si|dale|de acuerdo|entendido|bendiciones|gracias a ti|👍|👌|🙏|❤️|😊|🥰|🙌|✅|💕)[\s.!👍🙏❤️😊🥰🙌✨💕]*$/i;
export const EN_CAMINO = ['enviado', 'en_camino', 'en_agencia', 'falta_abonar'];
// Provincia empieza el 8 dic 2026 (pedido de Jordan): las guías de antes (sistema anterior, ya cobradas) y los agendados viejos
// sin guía no se muestran, no se rastrean ni reciben avisos. Guías desde el lunes 7 dic; agendados sin guía desde el sábado 5 dic.
export const PROV_DESDE = { guias: Date.parse('2026-12-07T00:00:00-05:00'), agendados: Date.parse('2026-12-05T00:00:00-05:00') };
export const provVigente = (a = 'o') => {
  const p = a ? `${a}.` : '';
  return `((${p}status IN ('validado', 'por_pagar') AND COALESCE(${p}status_at, ${p}created_at) >= ${PROV_DESDE.agendados}) OR (${p}status NOT IN ('validado', 'por_pagar') AND COALESCE(${p}enviado_at, ${p}status_at, ${p}created_at) >= ${PROV_DESDE.guias}))`;
};

export async function cobranzaInbound(env, store, chat, { type, body }) {
  const captura = type === 'image' || type === 'document';
  const clave = type === 'text' && /\bclaves?\b/i.test(String(body || ''));
  // «OK», «gracias», 👍 a la guía: abre la ventana de 24 h (los avisos que siguen salen gratis) y no necesita respuesta
  const okSolo = type === 'sticker' || (type === 'text' && TRIVIAL.test(String(body || '').trim()));
  const dia = !captura && !clave && type === 'text' ? fechaDicha(body, store.timezone || 'America/Lima') : null;
  if (!captura && !clave && !okSolo && !dia) return false;
  const o = await env.DB.prepare(
    `SELECT * FROM orders WHERE chat_id = ? AND modo = 'agencia' AND status IN (${EN_CAMINO.map(() => '?').join(', ')}) AND ${provVigente('')} ORDER BY id DESC LIMIT 1`
  ).bind(chat.id, ...EN_CAMINO).first();
  if (!o) return false;
  const t = now();
  if (dia && !captura && !clave) return await anotarDia(env, store, chat, o, dia);
  // Ya le dieron la clave (botón «Enviar clave» o escrita a mano): su foto del pedido o un «gracias por la clave» no vuelve a
  // ponerla en 🔑 ni salta el aviso; queda como mensaje sin leer para el equipo
  if (!okSolo && chat.clave_dada_at && chat.clave_dada_at > (o.enviado_at || o.status_at || 0)) {
    await env.DB.prepare('UPDATE chats SET bot_paused = 1, unread = MAX(unread, 1), updated_at = ? WHERE id = ?').bind(t, chat.id).run();
    await env.DB.prepare('UPDATE stores SET rev = rev + 1 WHERE id = ?').bind(store.id).run();
    return true;
  }
  if (okSolo) {
    await env.DB.prepare('UPDATE chats SET bot_paused = 1, unread = 0, updated_at = ? WHERE id = ?').bind(t, chat.id).run();
    await env.DB.prepare('UPDATE stores SET rev = rev + 1 WHERE id = ?').bind(store.id).run();
    return true;
  }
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

// «Lo recojo el sábado» (pedido de Jordan): se anota ese día, no se le recuerda antes y ese día a las 10 a.m.
// le llega el recordatorio para recoger. Se le responde una vez: «Anotado…».
async function anotarDia(env, store, chat, o, dia) {
  const tz = store.timezone || 'America/Lima';
  const t = now();
  const [y, m, d] = dia.split('-').map(Number);
  const g = Date.UTC(y, m - 1, d, 10);
  let at = g - tzOffset(g, tz);
  const hoy = dia === localDay(t, tz);
  if (hoy) at = Math.max(at, t + 2 * 3600e3);
  if (hoy && localParts(at, tz).h >= 21) at = 0; // hoy ya tarde: no hace falta recordarle
  const stmts = [
    env.DB.prepare("UPDATE order_jobs SET canceled_at = ? WHERE order_id = ? AND kind = 'cobro_dia' AND done_at IS NULL AND canceled_at IS NULL").bind(t, o.id),
    env.DB.prepare('UPDATE chats SET bot_paused = 1, unread = 0, updated_at = ? WHERE id = ?').bind(t, chat.id),
    env.DB.prepare("INSERT INTO order_events (order_id, kind, detail, created_at) VALUES (?, 'nota', ?, ?)").bind(o.id, `📅 Dijo que recoge ${diaTexto(dia)}${at ? ' · se le recuerda ese día' : ''}`, t),
    env.DB.prepare('UPDATE stores SET rev = rev + 1 WHERE id = ?').bind(store.id),
  ];
  if (at) {
    // No se le insiste antes de su día
    stmts.push(env.DB.prepare("UPDATE order_jobs SET canceled_at = ? WHERE order_id = ? AND kind = 'cobro' AND done_at IS NULL AND canceled_at IS NULL AND run_at < ?").bind(t, o.id, at));
    stmts.push(env.DB.prepare("INSERT INTO order_jobs (store_id, order_id, kind, run_at, created_at) VALUES (?, ?, 'cobro_dia', ?, ?)").bind(store.id, o.id, at, t));
  }
  await env.DB.batch(stmts);
  const ya = await env.DB.prepare(`SELECT 1 FROM messages WHERE chat_id = ? AND direction = 'out' AND extra LIKE ? AND created_at > ? LIMIT 1`).bind(chat.id, `%"dia":"${dia}"%`, t - 2 * 864e5).first();
  if (!ya && store.status === 'activo') {
    const first = titulo(String(o.nombre || '').trim().split(/\s+/)[0] || '');
    const llego = o.status === 'en_agencia';
    const text = hoy
      ? `¡Perfecto${first ? `, ${first}` : ''}! 🙌 Te esperamos hoy en la agencia 📦`
      : `¡Perfecto${first ? `, ${first}` : ''}! 🙌 Anotado: ${diaTexto(dia)} te escribo para recordarte${llego ? ' que tu pedido te espera en la agencia 📦' : '. Y apenas llegue a la agencia te aviso 📦'}`;
    try {
      const wamid = await sendText(env, store, chat.wa_id, text);
      await env.DB.prepare(
        `INSERT INTO messages (chat_id, store_id, wamid, direction, sender, type, body, status, extra, created_at, updated_at) VALUES (?, ?, ?, 'out', 'bot', 'text', ?, 'sent', ?, ?, ?)`
      ).bind(chat.id, store.id, wamid || null, text, JSON.stringify({ auto: 'recoge_dia', dia, order: o.id }), t + 1, t + 1).run();
      await env.DB.prepare("UPDATE chats SET last_msg_at = ?, last_preview = ?, last_dir = 'out', updated_at = ? WHERE id = ?").bind(t + 1, text.slice(0, 120), t + 1, chat.id).run();
    } catch (e) {
      console.error('recoge_dia', e);
    }
  }
  return true;
}

// Cobranzas: TODOS los WhatsApp juntos (las tiendas a las que tiene acceso quien entra): las clientas con guía
// en camino, en agencia o que falta abonar. Primero las que mandaron captura o piden su clave (🔑).
export async function listaCobranzas(env, stores) {
  const ids = stores.map((s) => s.id);
  if (!ids.length) return [];
  const q = ids.map(() => '?').join(', ');
  const st = EN_CAMINO.map(() => '?').join(', ');
  const { results } = await env.DB.prepare(
    `SELECT o.id, o.number, o.store_id, o.chat_id, o.nombre, o.celular, o.dni, o.sede, o.ciudad, o.status, o.status_at, o.enviado_at, o.created_at,
            o.total, o.adelanto, o.guia, o.guia_codigo, o.guia_estado, o.courier, o.clave, o.guia_at,
            c.name AS chat_name, c.wa_id, c.last_msg_at, c.last_preview, c.last_dir, c.unread, c.clave_at, c.clave_dada_at,
            (SELECT m.sender FROM messages m WHERE m.chat_id = c.id ORDER BY m.id DESC LIMIT 1) AS last_sender,
            (SELECT MIN(j.run_at) FROM order_jobs j WHERE j.order_id = o.id AND j.kind = 'cobro_dia' AND j.done_at IS NULL AND j.canceled_at IS NULL) AS recoge_at
     FROM orders o LEFT JOIN chats c ON c.id = o.chat_id
     WHERE o.store_id IN (${q}) AND o.modo = 'agencia'
       AND (o.status IN (${st}, 'validado') OR (o.status IN ('recogido', 'no_recogido') AND o.status_at > ?)) AND ${provVigente('o')}
     ORDER BY o.id DESC LIMIT 3000`
  ).bind(...ids, ...EN_CAMINO, now() - 15 * 864e5).all();
  return results.map((x) => ({
    ...x,
    saldo: Math.max(0, (x.total || 0) - (x.adelanto || 0)),
    pide_clave: EN_CAMINO.includes(x.status) && !!(x.clave_at && x.clave_at > (x.clave_dada_at || 0) && !['ase', 'cel'].includes(x.last_sender) && now() - x.clave_at < 7 * 864e5),
  }));
}

// 🔑 La clave ya se entregó (pedido de Jordan, 9 dic): cuando alguien del equipo le manda un mensaje con la palabra «clave»
// o con los 4 números de su clave (botón «📤 Enviar clave», escrito a mano en la app o desde el celular) se marca
// `chats.clave_dada_at` y ya no sale como «🔑 Pide su clave» ni en el aviso flotante, aunque ella vuelva a escribir.
export async function claveEntregada(env, store, chat, text) {
  const s = String(text || '');
  if (!chat?.id || !s) return false;
  const palabra = /\bclaves?\b/i.test(s);
  const nums = s.match(/\b\d{4}\b/g);
  if (!palabra && !nums) return false;
  const o = await env.DB.prepare(
    `SELECT id, clave, enviado_at, status_at FROM orders WHERE chat_id = ? AND modo = 'agencia' AND status IN (${EN_CAMINO.map(() => '?').join(', ')}) ORDER BY id DESC LIMIT 1`
  ).bind(chat.id, ...EN_CAMINO).first();
  if (!o) return false;
  if (!palabra) {
    let clave = o.clave;
    if (!clave) {
      const cfg = await cfgEfectivo(env, store.company_id).catch(() => null);
      clave = claveDelDia(cfg?.claves, o.enviado_at || o.status_at || now());
    }
    if (!clave || !nums.includes(String(clave))) return false;
  }
  const t = now();
  await env.DB.prepare('UPDATE chats SET clave_dada_at = ?, updated_at = ? WHERE id = ?').bind(t, t, chat.id).run();
  await addEvent(env, o.id, 'nota', '🔑 Se le dio la clave de recojo').catch(() => {});
  return true;
}
