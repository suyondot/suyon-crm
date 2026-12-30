// Gestión Shalom (pedido de Jordan, 7 dic 2026): la clienta con guía en camino o en agencia manda la captura del saldo
// (o pide la clave). El bot NO da la clave: le dice que una asesora se la manda enseguida, deja el chat en 🔑 amarillo
// arriba de todo y avisa al equipo. La clave la manda la asesora a mano.
import { now, windowOpen, titulo, localDay, localParts, tzOffset, sedeCorta } from './util.js';
import { fechaDicha, diaTexto } from './fecha.js';
import { sendText } from './whatsapp.js';
import { notify, cancelJobs } from './bot.js';
import { addEvent } from './orders.js';
import { cfgEfectivo, claveDelDia } from './crearguias.js';
import { anthropicKeyFor, iaAllowed } from './billetera.js';
import { addSpend } from './saldo.js';
import { motivoDe, TRAS_CLAVE, claveYaDada } from './resolver.js';

export const TRIVIAL = /^(ok+|okey|okay|oki|ok gracias|gracias|muchas gracias|mil gracias|listo|perfecto|genial|ya|ya ok|sí|si|dale|de acuerdo|entendido|bendiciones|gracias a ti|👍|👌|🙏|❤️|😊|🥰|🙌|✅|💕)[\s.!👍🙏❤️😊🥰🙌✨💕]*$/i;
export const EN_CAMINO = ['enviado', 'en_camino', 'en_agencia', 'falta_abonar'];
// Provincia empieza el 8 dic 2026 (pedido de Jordan): las guías de antes (sistema anterior, ya cobradas) y los agendados viejos
// sin guía no se muestran, no se rastrean ni reciben avisos. Guías desde el lunes 7 dic; agendados sin guía desde el sábado 5 dic.
export const PROV_DESDE = { guias: Date.parse('2026-12-07T00:00:00-05:00'), agendados: Date.parse('2026-12-05T00:00:00-05:00') };
export const provVigente = (a = 'o') => {
  const p = a ? `${a}.` : '';
  return `((${p}status IN ('validado', 'por_pagar') AND COALESCE(${p}status_at, ${p}created_at) >= ${PROV_DESDE.agendados}) OR (${p}status NOT IN ('validado', 'por_pagar') AND COALESCE(${p}enviado_at, ${p}status_at, ${p}created_at) >= ${PROV_DESDE.guias}))`;
};

// «¿Ya llegó?», «¿dónde está mi pedido?», «¿cuándo llega?»… (pedido de Jordan, 10 dic)
export const PREGUNTA_ESTADO = /(ya\s+lleg[oó]|cu[aá]ndo\s+(me\s+)?llega|cu[aá]ndo\s+sale|a[uú]n\s+no\s+(me\s+)?llega|todav[ií]a\s+no\s+(me\s+)?llega|no\s+(me\s+)?ha\s+llegado|no\s+llega|d[oó]nde\s+(est[aá]|va|se\s+encuentra)\s+mi\s+(pedido|paquete|encomienda)|estado\s+de\s+mi\s+(pedido|paquete|env[ií]o)|ya\s+(sali[oó]|enviaron|lo\s+enviaron|est[aá]\s+en\s+(la\s+)?agencia)|seguimiento|rastreo|lleg[oó]\s+mi\s+(pedido|paquete)|mi\s+pedido\s*\?)/i;
// (27 dic, Jordan) Pide su clave = sigue en 🔑 «Piden su clave» HASTA que se le dé, aunque le conteste el bot o el equipo.
// clave_at = lista para dársela (pagó o la IA avisó; frena los recordatorios) · clave_pide_at = la pidió, haya pagado o no.
// Cuenta desde que el pedido está en la agencia (si la pidió en camino, entra sola a la carpeta al llegar).
export const PIDE_CLAVE = /\b(claves?|contrase[nñ]as?|c[oó]digo\s+(de|para)\s+(el\s+)?(recojo|recoger|recojer|retirar|retiro))\b/i;
const EN_SEDE = ['en_agencia', 'falta_abonar'];
const PIDE_AT = (c) => `MAX(COALESCE(${c}.clave_at, 0), COALESCE(${c}.clave_pide_at, 0))`;
// Condición SQL (tabla de pedidos `o`, chats `c`): pedido en la agencia y clave pedida que todavía no se le dio
export const clavePendienteSql = (c, o = 'o') =>
  `${o}.modo = 'agencia' AND ${o}.status IN ('en_agencia', 'falta_abonar') AND ${provVigente(o)} AND ${PIDE_AT(c)} > MAX(COALESCE(${c}.clave_dada_at, 0), COALESCE(${o}.enviado_at, 0))`;
export const pideClaveAtSql = (c) => `(SELECT ${PIDE_AT(c)} FROM orders o WHERE o.chat_id = ${c}.id AND ${clavePendienteSql(c)} LIMIT 1)`;
const ANTES = ['enviado', 'en_camino']; // guía hecha, todavía no llega a la agencia

// ¿La foto o el PDF es la captura de un pago (Yape, Plin, banco, depósito) o es otra cosa (sus prendas, su paquete, una
// boleta o factura de compra, el ticket o la guía de Shalom/Olva)? Lo decide la IA mirando el archivo y el resultado queda
// en messages.extra.img. Si no se puede saber (sin IA, sin archivo, error) → se trata como pago (mejor revisar de más).
export async function tipoImagen(env, store, msgId) {
  return (await leerPago(env, store, msgId)).tipo;
}

// (21 dic) Lee la captura: ¿es un pago? y si lo es, monto, número de operación, fecha y a quién se pagó.
// Se guarda en messages.extra.pago (y extra.img = tipo) y se lee una sola vez por mensaje.
export async function leerPago(env, store, msgId) {
  const guardar = async (info) => {
    if (msgId) await env.DB.prepare("UPDATE messages SET extra = json_set(json_set(COALESCE(extra, '{}'), '$.img', ?), '$.pago', json(?)), updated_at = ? WHERE id = ?").bind(info.tipo, JSON.stringify(info), now(), msgId).run().catch(() => {});
    return info;
  };
  try {
    if (!msgId) return { tipo: 'pago' };
    const m = await env.DB.prepare('SELECT media_key, media_mime, extra FROM messages WHERE id = ?').bind(msgId).first();
    try {
      const ya = JSON.parse(m?.extra || '{}');
      if (ya.pago?.tipo) return ya.pago;
      if (ya.img) return { tipo: ya.img };
    } catch {}
    const mime = String(m?.media_mime || '').split(';')[0].trim();
    const esImg = /^image\/(jpeg|png|webp|gif)$/.test(mime);
    const esPdf = mime === 'application/pdf';
    if (m?.media_key && !esImg && !esPdf) return await guardar({ tipo: 'otro' }); // Word, Excel, audio…: no es la captura de un pago
    // Sin forma de mirarla (sin archivo, sin IA): se toma como pago y se guarda así, para que el equipo la revise
    if (!m?.media_key) return await guardar({ tipo: 'pago' });
    if (!(await iaAllowed(env, store.id)).ok) return await guardar({ tipo: 'pago' });
    const key = await anthropicKeyFor(env, store.id);
    if (!key) return await guardar({ tipo: 'pago' });
    const obj = await env.MEDIA.get(m.media_key);
    if (!obj) return await guardar({ tipo: 'pago' });
    const bytes = new Uint8Array(await obj.arrayBuffer());
    if (bytes.length > 4.5 * 1048576) return await guardar({ tipo: 'pago' });
    let b = '';
    for (let i = 0; i < bytes.length; i += 0x8000) b += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    const archivo = esPdf
      ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: btoa(b) } }
      : { type: 'image', source: { type: 'base64', media_type: mime, data: btoa(b) } };
    const res = await fetch((env.ANTHROPIC_API || 'https://api.anthropic.com') + '/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'claude-haiku-5-5', max_tokens: 200,
        system: 'CLASIFICA EL ARCHIVO que mandó una clienta de una tienda de ropa en Perú. Responde SOLO un JSON: {"tipo":"pago"|"pedido"|"otro","monto":número o null,"op":"texto o null","fecha":"AAAA-MM-DD HH:MM o null","destino":"texto o null"}. "pago" = SOLO la constancia de que ELLA envió dinero: captura de Yape o Plin («¡Yapeaste!», «Pago exitoso»), transferencia o pago desde la app de un banco (Interbank, BCP, BBVA, Scotiabank…), voucher de depósito o de agente, con monto, fecha y número de operación. "pedido" = foto de prendas, ropa, su paquete o la caja. "otro" = todo lo demás, AUNQUE tenga montos: boleta o factura de compra, comprobante de la tienda, ticket, guía o constancia de envío de Shalom u Olva, rótulo, captura del rastreo, captura de un chat o de la web, sticker, selfie. Si dudas entre pago y otro, elige "otro". Si es "pago": "monto" = el monto que pagó en soles (solo el número), "op" = el número o código de operación tal como aparece (Nro. de operación, Código de operación, N° de transacción), "fecha" = fecha y hora del pago, "destino" = el nombre de a quién le pagó. Lo que no se vea, null.',
        messages: [{ role: 'user', content: [archivo, { type: 'text', text: '¿Qué es este archivo?' }] }],
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return await guardar({ tipo: 'pago' });
    const cost = ((data.usage?.input_tokens || 0) * 0.1 + (data.usage?.output_tokens || 0) * 0.5) / 1e6;
    await addSpend(env, 'anthropic', cost, store.timezone, store.id).catch(() => {});
    const txt = (data.content || []).map((c) => c.text || '').join('');
    const j = JSON.parse(txt.slice(txt.indexOf('{'), txt.lastIndexOf('}') + 1));
    const tipo = ['pago', 'pedido', 'otro'].includes(j.tipo) ? j.tipo : 'pago';
    const info = { tipo };
    if (tipo === 'pago') {
      const monto = Number(String(j.monto ?? '').replace(/[^\d.]/g, ''));
      if (monto > 0 && monto < 100000) info.monto = Math.round(monto * 100) / 100;
      const op = String(j.op || '').trim().slice(0, 40);
      if (op) info.op = op;
      if (j.fecha) info.fecha = String(j.fecha).slice(0, 20);
      if (j.destino) info.destino = String(j.destino).slice(0, 80);
    }
    return await guardar(info);
  } catch (e) {
    console.error('leerPago', e);
    return { tipo: 'pago' };
  }
}

// ¿Ya mandó la captura de un pago después de que salió su guía? (la IA la marcó como pago)
export async function pagoAntes(env, o) {
  if (!o?.chat_id) return false;
  const r = await env.DB.prepare(
    "SELECT 1 FROM messages WHERE chat_id = ? AND direction = 'in' AND json_extract(extra, '$.img') = 'pago' AND created_at > ? LIMIT 1"
  ).bind(o.chat_id, o.enviado_at || o.created_at || 0).first().catch(() => null);
  return !!r;
}

async function responder(env, store, chat, o, text, auto) {
  const t = now();
  // Una vez cada 6 h por tipo de respuesta (si manda 3 mensajes seguidos no se le repite)
  const ya = await env.DB.prepare(`SELECT 1 FROM messages WHERE chat_id = ? AND direction = 'out' AND extra LIKE ? AND created_at > ? LIMIT 1`).bind(chat.id, `%"auto":"${auto}"%`, t - 6 * 3600e3).first();
  if (ya || store.status !== 'activo' || !windowOpen({ ...chat, last_inbound_at: t })) return false;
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

export async function cobranzaInbound(env, store, chat, { type, body, msgId }) {
  let captura = type === 'image' || type === 'document';
  const txt = String(body || '').trim();
  const esTexto = (type === 'text' || type === 'audio' || type === 'button' || type === 'interactive') && !!txt;
  const clave = esTexto && PIDE_CLAVE.test(txt);
  // «OK», «gracias», 👍 a la guía: abre la ventana de 24 h (los avisos que siguen salen gratis) y no necesita respuesta
  const okSolo = type === 'sticker' || (esTexto && TRIVIAL.test(txt));
  const dia = !captura && !clave && esTexto ? fechaDicha(body, store.timezone || 'America/Lima') : null;
  // Cualquier otra pregunta (¿ya llegó?, ¿dónde queda la agencia?, ¿el envío se paga?, ¿me mandan foto?…) la responde la IA
  const pregunta = esTexto && !okSolo && !dia;
  if (!captura && !okSolo && !pregunta && !dia) return false;
  const ST = ['validado', ...EN_CAMINO];
  const o = await env.DB.prepare(
    `SELECT * FROM orders WHERE chat_id = ? AND modo = 'agencia' AND status IN (${ST.map(() => '?').join(', ')}) AND ${provVigente('')}
     ORDER BY ${clave ? "status IN ('en_agencia', 'falta_abonar') DESC, " : ''}id DESC LIMIT 1` // la clave es del pedido que ya llegó, no de una compra nueva
  ).bind(chat.id, ...ST).first();
  if (!o) return false;
  const t = now();
  const aLaIA = async () => {
    await env.DB.prepare('UPDATE chats SET bot_paused = 1, bot_wait = 0, unread = MAX(unread, 1), updated_at = ? WHERE id = ?').bind(t, chat.id).run();
    await env.DB.prepare('UPDATE stores SET rev = rev + 1 WHERE id = ?').bind(store.id).run();
    const { provIaQueue } = await import('./bot.js');
    await provIaQueue(env, store, { ...chat, bot_paused: 1 });
    return true;
  };
  // Separado sin guía todavía: solo sus preguntas (las fotos y lo demás siguen como siempre: Pagos, equipo)
  if (o.status === 'validado') return pregunta || dia ? aLaIA() : false;
  if (dia) return await anotarDia(env, store, chat, o, dia);
  // (17 dic, Jordan) Ya se le dio la clave: el chat no se vuelve a abrir. Solo alertan tres quejas (las marca revisarQueja
  // como 🆘): la clave es incorrecta, quiere que recoja otra persona o la sede está mal. Fotos (también capturas), «gracias»
  // y lo demás no ponen 🔑 ni 💸 ni quedan sin leer. Si pregunta algo, responde la IA de provincia (sin alertar).
  if (claveYaDada(chat, o)) {
    const k = esTexto ? motivoDe(txt) : null;
    if (k && TRAS_CLAVE.includes(k)) {
      const first = titulo(String(o.nombre || '').trim().split(/\s+/)[0] || '');
      await responder(env, store, chat, o, `¡Entendido${first ? `, ${first}` : ''}! 🙌 Ya le aviso a tu asesora para que lo revise enseguida.`, 'tras_clave');
      await env.DB.prepare('UPDATE chats SET bot_paused = 1, bot_wait = 0, unread = MAX(unread, 1), updated_at = ? WHERE id = ?').bind(t, chat.id).run();
      await env.DB.prepare('UPDATE stores SET rev = rev + 1 WHERE id = ?').bind(store.id).run();
      return true;
    }
    if (pregunta) {
      await aLaIA();
      await env.DB.prepare('UPDATE chats SET unread = 0 WHERE id = ?').bind(chat.id).run();
      return true;
    }
    await env.DB.prepare('UPDATE chats SET bot_paused = 1, bot_wait = 0, unread = 0, updated_at = ? WHERE id = ?').bind(t, chat.id).run();
    await env.DB.prepare('UPDATE stores SET rev = rev + 1 WHERE id = ?').bind(store.id).run();
    return true;
  }
  // Pidió su clave: queda en 🔑 hasta que se la den, responda quien responda (se guarda desde cuándo espera)
  if (clave) {
    await env.DB.prepare('UPDATE chats SET clave_pide_at = ? WHERE id = ? AND COALESCE(clave_pide_at, 0) <= MAX(COALESCE(clave_dada_at, 0), ?)').bind(t, chat.id, o.enviado_at || 0).run();
  }
  // ¿Es de verdad la captura de un pago? (se mira primero: un pago siempre se avisa al equipo, aunque ya tenga su clave)
  let tipo = null;
  if (type === 'image' || type === 'document') {
    tipo = await tipoImagen(env, store, msgId);
    if (tipo !== 'pago') captura = false;
    else await env.DB.prepare('UPDATE chats SET pago_at = ? WHERE id = ?').bind(t, chat.id).run().catch(() => {});
  }
  // Ya le dieron la clave (botón «Enviar clave» o escrita a mano): su foto del pedido o un «gracias por la clave» no vuelve
  // a ponerla en 🔑 ni salta el aviso; queda sin leer para el equipo (Provincia → 🔑✅ Clave enviada). Si pregunta algo, responde la IA.
  if (!okSolo && !captura && chat.clave_dada_at && chat.clave_dada_at > (o.enviado_at || o.status_at || 0)) {
    if (pregunta) return aLaIA();
    await env.DB.prepare('UPDATE chats SET bot_paused = 1, unread = MAX(unread, 1), updated_at = ? WHERE id = ?').bind(t, chat.id).run();
    await env.DB.prepare('UPDATE stores SET rev = rev + 1 WHERE id = ?').bind(store.id).run();
    return true;
  }
  const first = titulo(String(o.nombre || '').trim().split(/\s+/)[0] || '');
  const sede = titulo(sedeCorta(o.sede || o.ciudad || '')) || 'tu agencia';
  const courier = o.courier === 'olva' ? 'Olva' : 'Shalom';
  const llego = !ANTES.includes(o.status);
  const saldo = Math.max(0, (o.total || 0) - (o.adelanto || 0));
  // Pide la clave con el pedido ya en la agencia y ya pagado (o pagado antes): 🔑 para la asesora, como con la captura.
  // En cualquier otro caso (todavía no llega, falta pagar) la que responde es la IA: no promete la clave antes de tiempo.
  const listoClave = clave && llego && o.status === 'en_agencia' && (saldo <= 0 || (await pagoAntes(env, o)));
  if (pregunta && !listoClave) return aLaIA();
  const noEsPago = (type === 'image' || type === 'document') && tipo !== 'pago';
  // Todavía no llega a la agencia y manda una foto que no es un pago: va para el equipo, sin 🔑
  if (!llego && noEsPago) {
    await env.DB.prepare('UPDATE chats SET bot_paused = 1, unread = MAX(unread, 1), updated_at = ? WHERE id = ?').bind(t, chat.id).run();
    await env.DB.prepare('UPDATE stores SET rev = rev + 1 WHERE id = ?').bind(store.id).run();
    return true;
  }
  // Pagó (captura de verdad) pero el paquete todavía no llega a la agencia: no se le promete la clave «enseguida».
  // Se le agradece, se le dice que apenas llegue le avisamos y le pasamos la clave, y el equipo revisa el pago.
  // Cuando el rastreo marque «en agencia», recién sale el 🔑 para la asesora (ver rastreo.js).
  if (!llego && captura) {
    const text = `¡Gracias${first ? `, ${first}` : ''}! 🙌 Recibimos tu captura ✅ Tu pedido todavía va en camino a ${sede} por ${courier} 🚚 Apenas llegue a tu agencia te avisamos por aquí y te pasamos tu clave 🔑`;
    await responder(env, store, chat, o, text, 'pago_antes');
    await env.DB.prepare('UPDATE chats SET bot_paused = 1, unread = MAX(unread, 1), updated_at = ? WHERE id = ?').bind(t, chat.id).run();
    await cancelJobs(env, chat.id).catch(() => {});
    await addEvent(env, o.id, 'nota', '📸 Mandó la captura del pago antes de que llegue · revisa el pago; al llegar a la agencia sale el 🔑');
    // Aviso al equipo (pedido de Jordan, 16 dic): cada captura de pago se avisa, aunque el paquete todavía no llegue
    await notify(env, store.id, {
      kind: 'asesora', chatId: chat.id, dedupe: true,
      title: `💸 ${titulo(o.nombre || '') || 'Una clienta'} mandó su pago (pedido #${o.number})`,
      body: `Revisa el pago${saldo ? ` del saldo de S/${saldo}` : ''}. Su pedido todavía va en camino a ${sede}: cuando llegue sale el 🔑 para pasarle la clave.`,
    }).catch(() => {});
    await env.DB.prepare('UPDATE stores SET rev = rev + 1 WHERE id = ?').bind(store.id).run();
    return true;
  }
  // Foto que no es un pago con el pedido ya en la agencia (por ejemplo, la foto de su paquete): para el equipo, sin 🔑
  if (noEsPago) {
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
  await responder(env, store, chat, o, captura
    ? `¡Gracias${first ? `, ${first}` : ''}! 🙌 Recibimos tu captura. Una asesora te mandará la clave enseguida 🔑`
    : `¡Hola${first ? `, ${first}` : ''}! 😊 Una asesora te mandará la clave enseguida 🔑`, 'clave');
  await env.DB.prepare('UPDATE stores SET rev = rev + 1 WHERE id = ?').bind(store.id).run();
  return true;
}

// «Lo recojo el sábado» (pedido de Jordan): se anota ese día, no se le recuerda antes y ese día a las 10 a.m.
// le llega el recordatorio para recoger. Se le responde una vez: «Anotado…».
export async function anotarDia(env, store, chat, o, dia) {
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
    stmts.push(env.DB.prepare("INSERT INTO order_jobs (store_id, order_id, kind, run_at, created_at) VALUES (?, ?, 'cobro_dia', ?, ?)").bind(store.id, o.id, at, t));
  }
  await env.DB.batch(stmts);
  // Los recordatorios se rearman: nada antes de su día, ese día «hoy es el día» y después siguen si no recogió
  if (o.status === 'en_agencia') {
    const { programarCobro } = await import('./automations.js');
    await programarCobro(env, store, o).catch((e) => console.error('cobro', e));
  }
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
            o.total, o.adelanto, o.guia, o.guia_codigo, o.guia_estado, o.courier, o.clave, o.guia_at, o.aviso_espera,
            o.guia_error, o.etiqueta_at, o.desp, o.desp_at, o.demora_at, c.resuelto_at,
            c.name AS chat_name, c.wa_id, c.last_msg_at, c.last_preview, c.last_dir, c.unread, c.clave_at, c.clave_pide_at, c.clave_dada_at, c.pago_at, c.resolver_at, c.resolver_motivo, c.resolver_txt,
            (SELECT m.sender FROM messages m WHERE m.chat_id = c.id ORDER BY m.id DESC LIMIT 1) AS last_sender,
            (SELECT MIN(j.run_at) FROM order_jobs j WHERE j.order_id = o.id AND j.kind = 'cobro_dia' AND j.done_at IS NULL AND j.canceled_at IS NULL) AS recoge_at,
            (SELECT k.result || '|' || k.created_at || '|' || COALESCE(u.name, '') FROM calls k LEFT JOIN users u ON u.id = k.user_id WHERE k.chat_id = c.id AND k.label = 'PROVINCIA' ORDER BY k.id DESC LIMIT 1) AS llamada
     FROM orders o LEFT JOIN chats c ON c.id = o.chat_id
     WHERE o.store_id IN (${q}) AND o.modo = 'agencia'
       AND (o.status IN (${st}, 'validado') OR (o.status IN ('recogido', 'no_recogido') AND o.status_at > ?)) AND ${provVigente('o')}
     ORDER BY o.id DESC LIMIT 3000`
  ).bind(...ids, ...EN_CAMINO, now() - 15 * 864e5).all();
  return results.map(({ clave_pide_at, llamada, ...x }) => {
    const [llamada_res, llamada_at, llamada_por] = String(llamada || '').split('|');
    const saldo = Math.max(0, (x.total || 0) - (x.adelanto || 0));
    const dada = Math.max(x.clave_dada_at || 0, x.enviado_at || 0);
    const at = Math.max(x.clave_at || 0, clave_pide_at || 0);
    const pide = EN_SEDE.includes(x.status) && at > dada;
    return {
    ...x,
    saldo,
    llamada_res: llamada_res || null, llamada_at: Number(llamada_at) || null, llamada_por: (llamada_por || '').split(' ')[0] || null,
    clave_at: at || null,
    // Sigue en la carpeta hasta que se le dé la clave (o recoja), aunque el bot o el equipo ya le haya contestado
    pide_clave: pide,
    // ¿Se le puede dar? Pagado completo o ya mandó la captura del saldo
    clave_pagado: pide && (saldo <= 0 || !!(x.pago_at && x.pago_at > (x.enviado_at || 0))),
    // Aviso flotante: solo las listas para darles la clave y a las que el equipo todavía no les escribe
    clave_avisa: pide && (x.clave_at || 0) > dada && !['ase', 'cel'].includes(x.last_sender),
    // 💸 Mandó la captura de su pago con el pedido todavía en camino: se avisa hasta que alguien del equipo le escriba
    pago_antes: ['enviado', 'en_camino'].includes(x.status) && !!(x.pago_at && x.pago_at > (x.enviado_at || 0) && !['ase', 'cel'].includes(x.last_sender) && now() - x.pago_at < 4 * 864e5),
    // Guía creada desde Control Total y Shalom todavía no recibe el paquete (el aviso a la clienta espera)
    falta_dejar: !!x.aviso_espera,
    // 🔑✅ Ya se le dio la clave: pasa a su propia bandeja hasta que recoja (pedido de Jordan, 10 dic)
    clave_dada: EN_CAMINO.includes(x.status) && !!(x.clave_dada_at && x.clave_dada_at > (x.enviado_at || 0) && !pide),
    // …y volvió a escribir después (¿ya recogió?, ¿una queja?)
    // (17 dic) Con la clave dada, solo «escribió» si es una de las 3 quejas (🆘)
    escribio: !!(x.clave_dada_at && x.resolver_at && x.resolver_at > x.clave_dada_at),
    };
  });
}

// 🔑 La clave ya se entregó (pedido de Jordan, 9 dic): cuando alguien del equipo le manda un mensaje con la palabra «clave»
// o con los 4 números de su clave (botón «📤 Enviar clave», escrito a mano en la app o desde el celular) se marca
// `chats.clave_dada_at` y ya no sale como «🔑 Pide su clave» ni en el aviso flotante, aunque ella vuelva a escribir.
export async function claveEntregada(env, store, chat, text) {
  const s = String(text || '');
  if (!chat?.id || !s) return false;
  // Solo cuenta si de verdad le pasaron la clave: el mensaje trae su clave (4 números) o «clave» junto a 4 números.
  // «Te paso la clave cuando abones» NO es darle la clave (antes eso la marcaba y su captura ya no avisaba; 16 dic)
  const nums = s.match(/\b\d{4}\b/g);
  if (!nums) return false;
  const palabra = /\bclaves?\b[^\n]{0,70}\b\d{4}\b|\b\d{4}\b[^\n]{0,20}\bclaves?\b/i.test(s);
  const o = await env.DB.prepare(
    `SELECT id, clave, courier, enviado_at, status_at FROM orders WHERE chat_id = ? AND modo = 'agencia' AND status IN (${EN_CAMINO.map(() => '?').join(', ')}) ORDER BY id DESC LIMIT 1`
  ).bind(chat.id, ...EN_CAMINO).first();
  if (!o) return false;
  if (!palabra) {
    let clave = o.clave;
    if (!clave && o.courier !== 'olva') {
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
