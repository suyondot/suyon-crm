// Guía de provincia por WhatsApp (pedido de Jordan, 8 dic 2026)
// 1) La foto de la guía que se sube se guarda y le llega a la clienta junto con el aviso «Guía enviada»
//    (con la ventana de 24 h abierta va gratis, como foto con el texto debajo).
// 2) Si la ventana estaba cerrada, el aviso sale como plantilla; apenas ella responda («OK», «hola»…) se le manda la foto sola.
// 3) Mientras espera su guía (pedido Validado sin guía), cuando a su ventana le quedan ~4 h, se le pide que escriba
//    algo: así la ventana se abre otras 24 h y la guía sale gratis. Una vez por mensaje suyo y hasta 3 veces por pedido.
import { now, windowOpen, windowEnd, titulo, sedeCorta, localParts, clip } from './util.js';
import { sendText, uploadMedia, sendMediaById } from './whatsapp.js';
import { addEvent } from './orders.js';
import { PROV_DESDE } from './cobranza.js';

const H = 3600e3;
const MIME = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const courierDe = (o) => (o.courier === 'olva' ? 'Olva' : 'Shalom');
const primerNombre = (o, chat) => titulo(String(o?.nombre || chat?.name || '').trim().split(/\s+/)[0] || '');

// Se guarda la foto de la guía en el pedido (al subirla en Provincia o en Envíos)
export async function guardarFotoGuia(env, orderId, file) {
  const mime = /^image\/(jpeg|png)$/.test(file.type) ? file.type : null;
  if (!mime) return null; // WhatsApp solo manda JPG o PNG como foto
  const key = `guias/o${orderId}/${now()}.${MIME[mime]}`;
  await env.MEDIA.put(key, await file.arrayBuffer(), { httpMetadata: { contentType: mime } });
  await env.DB.prepare('UPDATE orders SET guia_foto = ?, guia_foto_at = NULL WHERE id = ?').bind(key, orderId).run();
  return key;
}

// Guía virtual: el ticket oficial que emite Shalom Pro, como imagen lista para WhatsApp (Shalom API /track/voucher, 1 operación)
export async function fotoVirtual(env, store, order) {
  if (order.guia_foto || order.courier === 'olva') return order.guia_foto || null;
  const { shpInstanceFor, shpFile } = await import('./shalompro.js');
  const s = await shpInstanceFor(env, store.company_id).catch(() => null);
  if (!s) return null;
  const q = new URLSearchParams({ instanceId: s.instanceId, format: 'jpg' });
  if (order.guia_ose) q.set('ose_id', String(order.guia_ose));
  else if (order.guia && order.guia_codigo) {
    q.set('orderNumber', String(order.guia).trim());
    q.set('orderCode', String(order.guia_codigo).trim().toUpperCase());
  } else return null;
  const r = await shpFile(env, s.key, `/track/voucher?${q}`);
  if (!r.ok || !/^image\/(jpeg|jpg|png)$/.test(r.type) || !r.bytes?.byteLength) {
    console.error('guia virtual', order.id, r.status, r.type, r.error || '');
    return null;
  }
  const mime = r.type === 'image/png' ? 'image/png' : 'image/jpeg';
  const key = `guias/o${order.id}/virtual-${now()}.${MIME[mime]}`;
  await env.MEDIA.put(key, r.bytes, { httpMetadata: { contentType: mime } });
  await env.DB.prepare('UPDATE orders SET guia_foto = ?, guia_foto_at = NULL WHERE id = ?').bind(key, order.id).run();
  await addEvent(env, order.id, 'edicion', 'Se guardó su guía virtual (ticket oficial de Shalom)');
  return key;
}

// Manda la foto de la guía (con texto debajo) y la deja en el chat
export async function mandarFotoGuia(env, store, chat, order, caption, extra = {}) {
  // Olva: con el enlace a su rastreo (la página pública de Olva con su número)
  if (order.courier === 'olva' && order.guia) {
    const { olvaNro, OLVA_TRACK } = await import('./olva.js');
    const q = olvaNro(order.guia, order.enviado_at);
    if (q && !String(caption || '').includes('olvacourier')) caption = `${caption || ''}\n\n🔎 Sigue tu envío aquí: ${OLVA_TRACK}?q=${q}`.trim().slice(0, 1024);
  }
  const obj = await env.MEDIA.get(order.guia_foto);
  if (!obj) throw new Error('La foto de la guía ya no está guardada.');
  const mime = obj.httpMetadata?.contentType || 'image/jpeg';
  const bytes = await obj.arrayBuffer();
  const mediaId = await uploadMedia(env, store, bytes, mime, `guia-${order.number}.${MIME[mime] || 'jpg'}`);
  const wamid = await sendMediaById(env, store, chat.wa_id, 'image', mediaId, { caption });
  const t = now();
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO messages (chat_id, store_id, wamid, direction, sender, type, body, media_key, media_mime, media_name, media_size, media_status, status, extra, created_at, updated_at)
       VALUES (?, ?, ?, 'out', 'bot', 'image', ?, ?, ?, ?, ?, 'ok', 'sent', ?, ?, ?)`
    ).bind(chat.id, store.id, wamid || null, caption || null, order.guia_foto, mime, `guia-${order.number}`, bytes.byteLength, JSON.stringify({ ...extra, order: order.id, guia: 1 }), t, t),
    env.DB.prepare("UPDATE chats SET last_msg_at = ?, last_preview = ?, last_dir = 'out', updated_at = ? WHERE id = ?").bind(t, clip(`📷 ${String(caption || 'Guía').split('\n')[0]}`, 120), t, chat.id),
    env.DB.prepare('UPDATE orders SET guia_foto_at = ? WHERE id = ?').bind(t, order.id),
    env.DB.prepare('UPDATE stores SET rev = rev + 1 WHERE id = ?').bind(store.id),
  ]);
  await addEvent(env, order.id, 'mensaje', 'Se mandó la foto de la guía por WhatsApp');
  return true;
}

// Al llegar un mensaje suyo: si tiene la foto de su guía guardada y todavía no se le mandó (el aviso salió como plantilla), va ahora
export async function guiaPendiente(env, store, chat) {
  if (store.status !== 'activo' || chat.sim) return false;
  const o = await env.DB.prepare(
    `SELECT * FROM orders WHERE chat_id = ? AND modo = 'agencia' AND guia_foto IS NOT NULL AND guia_foto_at IS NULL AND (COALESCE(courier, 'shalom') != 'olva' OR guia_foto LIKE '%olva-recorte%')
       AND status IN ('enviado', 'en_camino') AND COALESCE(enviado_at, 0) > ? ORDER BY id DESC LIMIT 1`
  ).bind(chat.id, now() - 4 * 864e5).first();
  // (19 dic) Solo guías recientes y que todavía van en camino: una guía de hace semanas ya no se manda sola
  if (!o) return false;
  const c = courierDe(o);
  const caption = `📄 Aquí tienes tu guía de ${c} 👇\nCon el número de orden puedes seguir tu pedido en la web de ${c}. Apenas llegue a tu agencia te aviso por aquí 📦`;
  try {
    await mandarFotoGuia(env, store, chat, o, caption, { auto: 'guia_foto' });
    return true;
  } catch (e) {
    console.error('guia pendiente', e);
    return false;
  }
}

// ¿Respondió a «escríbeme algo para mandarte tu guía»? Un «hola» / «ok» no necesita a la asesora: se le agradece y listo
const SALUDO = /^(hola+|holi+s?|ola|buenas?( tardes| noches| d[ií]as)?|buen d[ií]a|hey|ok+|okey|okay|oki|ya|s[ií]|listo|dale|gracias|muchas gracias|perfecto|genial|aqu[ií] (estoy|toy)|presente|👋|👍|👌|🙏|❤️|😊|🥰|🙌|✅|💕)[\s.!,👋👍🙏❤️😊🥰🙌✨💕]*$/i;
export async function respuestaVentana(env, store, chat, { type, body }) {
  const corto = type === 'sticker' || type === 'reaction' || (type === 'text' && SALUDO.test(String(body || '').trim()));
  if (!corto) return false;
  const pidio = await env.DB.prepare(
    `SELECT m.extra FROM messages m WHERE m.chat_id = ? AND m.direction = 'out' ORDER BY m.id DESC LIMIT 1`
  ).bind(chat.id).first();
  if (!String(pidio?.extra || '').includes('"auto":"pide_ventana"')) return false;
  const t = now();
  const o = await env.DB.prepare("SELECT * FROM orders WHERE chat_id = ? AND modo = 'agencia' ORDER BY id DESC LIMIT 1").bind(chat.id).first();
  const first = primerNombre(o, chat);
  const text = o?.guia
    ? `¡Gracias${first ? `, ${first}` : ''}! 🙌 Apenas llegue a tu agencia te aviso por aquí 📦`
    : `¡Gracias${first ? `, ${first}` : ''}! 🙌 Apenas salga tu pedido te mando tu guía por aquí 📦`;
  await env.DB.prepare('UPDATE chats SET bot_paused = 1, unread = 0, updated_at = ? WHERE id = ?').bind(t, chat.id).run();
  if (store.status === 'activo') {
    try {
      const wamid = await sendText(env, store, chat.wa_id, text);
      await env.DB.batch([
        env.DB.prepare(
          `INSERT INTO messages (chat_id, store_id, wamid, direction, sender, type, body, status, extra, created_at, updated_at) VALUES (?, ?, ?, 'out', 'bot', 'text', ?, 'sent', ?, ?, ?)`
        ).bind(chat.id, store.id, wamid || null, text, JSON.stringify({ auto: 'ventana_ok', order: o?.id || null }), t + 1, t + 1),
        env.DB.prepare("UPDATE chats SET last_msg_at = ?, last_preview = ?, last_dir = 'out', updated_at = ? WHERE id = ?").bind(t + 1, clip(text, 120), t + 1, chat.id),
      ]);
    } catch (e) {
      console.error('ventana ok', e);
    }
  }
  await env.DB.prepare('UPDATE stores SET rev = rev + 1 WHERE id = ?').bind(store.id).run();
  return true;
}

// Cron (cada 2 min, uno por número para no parecer spam): clientas de provincia esperando su guía con la ventana por cerrarse
export async function pedirVentanas(env) {
  const t = now();
  const { results } = await env.DB.prepare(
    `SELECT o.id AS oid, o.number, o.nombre, o.courier, o.nudges, o.store_id, o.status AS ostatus, o.aviso_espera, o.sede, o.ciudad, c.*
     FROM orders o JOIN chats c ON c.id = o.chat_id
     WHERE o.modo = 'agencia' AND o.created_at > ? AND c.sim = 0
       AND ((o.status = 'validado' AND o.guia IS NULL AND o.nudges < 3 AND COALESCE(o.status_at, o.created_at) >= ${PROV_DESDE.agendados})
         OR (o.status IN ('enviado', 'en_camino') AND o.guia IS NOT NULL AND o.nudges < 5 AND COALESCE(o.enviado_at, o.status_at) >= ${PROV_DESDE.guias}))
       AND ((c.last_inbound_at BETWEEN ? AND ?) OR c.referral_at > ?)
       AND (c.nudge_at IS NULL OR c.nudge_at < COALESCE(c.last_inbound_at, 0))
     ORDER BY COALESCE(c.last_inbound_at, 0) LIMIT 400`
  ).bind(t - 12 * 864e5, t - 24 * H, t - 12 * H, t - 72 * H).all();
  const stores = new Map();
  const autos = new Map();
  const yaSalio = new Map(); // hasta 3 mensajes por número en cada vuelta (la más próxima a cerrarse primero)
  let n = 0;
  for (const r of results) {
    if (!stores.has(r.store_id)) stores.set(r.store_id, await env.DB.prepare('SELECT * FROM stores WHERE id = ?').bind(r.store_id).first());
    const store = stores.get(r.store_id);
    if (!store || store.status !== 'activo' || (yaSalio.get(store.id) || 0) >= 3) continue;
    // Solo donde el aviso que sigue sale solo: «Guía enviada» (esperando guía) o «Llegó a la agencia» (guía en camino)
    if (!autos.has(store.id)) {
      const { loadAutos } = await import('./automations.js');
      const l = await loadAutos(env, store.id);
      autos.set(store.id, { guia: !!l.find((a) => a.key === 'enviado')?.on, agencia: !!l.find((a) => a.key === 'en_agencia')?.on });
    }
    const enCamino = r.ostatus !== 'validado' && !r.aviso_espera;
    if (!autos.get(store.id)[enCamino ? 'agencia' : 'guia']) continue;
    const chat = { ...r, id: r.id };
    if (!windowOpen(chat)) continue;
    const left = windowEnd(chat) - t;
    const h = localParts(t, store.timezone || 'America/Lima').h;
    if (((h < 8 || h >= 22) && !env.TEST_MODE) || left < 15 * 60e3) continue;
    // Normal: cuando le quedan 4 h (guía en camino: 2 h y media). De noche no se le escribe: si se va a cerrar antes de las 8 a.m., se le pide desde las 9 p.m.
    if (!(left <= (enCamino ? 2.5 : 4) * H || (h >= 21 && left <= 12 * H))) continue;
    const claim = await env.DB.prepare('UPDATE chats SET nudge_at = ? WHERE id = ? AND (nudge_at IS NULL OR nudge_at < COALESCE(last_inbound_at, 0))').bind(t, chat.id).run();
    if (!claim.meta.changes) continue;
    const first = primerNombre(r, chat);
    const destino = sedeCorta(r.sede || '') || titulo(r.ciudad || '');
    const text = enCamino
      ? `Hola${first ? ` ${first}` : ''} 😊 Tu pedido va en camino${destino ? ` a ${destino}` : ''} 🚚📦\nRespóndeme cualquier cosita (un «ok» basta 🙌) y te aviso por aquí apenas llegue a tu agencia.`
      : `Hola${first ? ` ${first}` : ''} 😊 Tu pedido ya está por salir por ${courierDe(r)} 📦\nEscríbeme cualquier cosita (un «hola» basta 🙌) para poder enviarte tu guía por aquí apenas la tengamos.`;
    try {
      const wamid = await sendText(env, store, chat.wa_id, text);
      await env.DB.batch([
        env.DB.prepare(
          `INSERT INTO messages (chat_id, store_id, wamid, direction, sender, type, body, status, extra, created_at, updated_at) VALUES (?, ?, ?, 'out', 'bot', 'text', ?, 'sent', ?, ?, ?)`
        ).bind(chat.id, store.id, wamid || null, text, JSON.stringify({ auto: 'pide_ventana', order: r.oid }), t, t),
        env.DB.prepare("UPDATE chats SET last_msg_at = ?, last_preview = ?, last_dir = 'out', updated_at = ? WHERE id = ?").bind(t, clip(text.split('\n')[0], 120), t, chat.id),
        env.DB.prepare('UPDATE orders SET nudges = nudges + 1 WHERE id = ?').bind(r.oid),
        env.DB.prepare("INSERT INTO order_events (order_id, kind, detail, created_at) VALUES (?, 'mensaje', ?, ?)").bind(r.oid, enCamino ? 'Se le pidió que escriba algo para avisarle gratis cuando llegue a la agencia (la ventana estaba por cerrarse)' : 'Se le pidió que escriba algo para mandarle su guía gratis (la ventana de 24 h estaba por cerrarse)', t),
        env.DB.prepare('UPDATE stores SET rev = rev + 1 WHERE id = ?').bind(store.id),
      ]);
      n++;
      yaSalio.set(store.id, (yaSalio.get(store.id) || 0) + 1);
    } catch (e) {
      console.error('pide ventana', e);
    }
  }
  return n;
}

// 🚚 Retrasados en camino (30 dic, pedido de Jordan): a los 3 días en tránsito el sistema le escribe solo, una vez,
// para que no se preocupe ni reclame, y le pide un «ok» para que la ventana de 24 h siga abierta (así el aviso
// «Llegó a la agencia» sale gratis). Solo con la ventana abierta (gratis); de 9 a. m. a 8 p. m.; hasta 2 por número por vuelta.
export async function avisarDemoras(env) {
  const t = now();
  const { results } = await env.DB.prepare(
    `SELECT o.id AS oid, o.number, o.nombre, o.courier, o.store_id, o.sede, o.ciudad, o.guia_estado, c.*
     FROM orders o JOIN chats c ON c.id = o.chat_id
     WHERE o.modo = 'agencia' AND o.status IN ('enviado', 'en_camino') AND o.guia IS NOT NULL AND o.demora_at IS NULL
       AND o.aviso_espera IS NULL AND c.sim = 0 AND COALESCE(o.enviado_at, o.status_at) BETWEEN ? AND ?
       AND COALESCE(o.enviado_at, o.status_at) >= ${PROV_DESDE.guias}
     ORDER BY COALESCE(o.enviado_at, o.status_at) LIMIT 200`
  ).bind(t - 15 * 864e5, t - 3 * 864e5).all();
  const stores = new Map();
  const salio = new Map();
  let n = 0;
  for (const r of results) {
    if (/destino|reparto|entregad|devuel/i.test(r.guia_estado || '')) continue;
    if (!stores.has(r.store_id)) stores.set(r.store_id, await env.DB.prepare('SELECT * FROM stores WHERE id = ?').bind(r.store_id).first());
    const store = stores.get(r.store_id);
    if (!store || store.status !== 'activo' || (salio.get(store.id) || 0) >= 2) continue;
    const h = localParts(t, store.timezone || 'America/Lima').h;
    if ((h < 9 || h >= 20) && !env.TEST_MODE) continue;
    const chat = { ...r, id: r.id };
    if (!windowOpen(chat) || windowEnd(chat) - t < 10 * 60e3) continue;
    const claim = await env.DB.prepare('UPDATE orders SET demora_at = ? WHERE id = ? AND demora_at IS NULL').bind(t, r.oid).run();
    if (!claim.meta.changes) continue;
    const first = primerNombre(r, chat);
    const destino = sedeCorta(r.sede || '') || titulo(r.ciudad || '');
    const text = `Hola${first ? ` ${first}` : ''} 😊 Tu pedido #${r.number} sigue en camino${destino ? ` a ${destino}` : ''} por ${courierDe(r)} 🚚\nEstá demorando un poquito más de lo normal, pero ya está en ruta. Apenas llegue a tu agencia te aviso por aquí 💕\n👉 Respóndeme *ok* para tenerte al tanto 🙌`;
    try {
      const wamid = await sendText(env, store, chat.wa_id, text);
      await env.DB.batch([
        env.DB.prepare(
          `INSERT INTO messages (chat_id, store_id, wamid, direction, sender, type, body, status, extra, created_at, updated_at) VALUES (?, ?, ?, 'out', 'bot', 'text', ?, 'sent', ?, ?, ?)`
        ).bind(chat.id, store.id, wamid || null, text, JSON.stringify({ auto: 'demora', order: r.oid }), t, t),
        env.DB.prepare("UPDATE chats SET last_msg_at = ?, last_preview = ?, last_dir = 'out', nudge_at = ?, updated_at = ? WHERE id = ?").bind(t, clip(text.split('\n')[0], 120), t, t, chat.id),
        env.DB.prepare("INSERT INTO order_events (order_id, kind, detail, created_at) VALUES (?, 'mensaje', ?, ?)").bind(r.oid, '🚚 Se le avisó sola que su pedido viene con demora (3+ días en camino)', t),
        env.DB.prepare('UPDATE stores SET rev = rev + 1 WHERE id = ?').bind(store.id),
      ]);
      n++;
      salio.set(store.id, (salio.get(store.id) || 0) + 1);
    } catch (e) {
      await env.DB.prepare('UPDATE orders SET demora_at = NULL WHERE id = ?').bind(r.oid).run().catch(() => {});
      console.error('demora', e);
    }
  }
  return n;
}
