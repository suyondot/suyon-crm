// 🆘 Por resolver (16 dic 2026, pedido de Jordan): quejas, problemas y clientas que necesitan a una asesora
// (cambio de agencia o dirección, no le llegó, llegó mal, cambio de talla, quiere cancelar, reclamo, pide una persona).
// Se marcan solas y quedan arriba de la lista hasta que alguien del equipo toca «✅ Ya lo resolví».
import { addEvent } from './orders.js';
import { notify } from './bot.js';

const now = () => Date.now();
const sinTildes = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

// [clave, texto que ve el equipo, palabras] — el orden importa: gana el primero que coincide
export const MOTIVOS = [
  // (17 dic, Jordan) Después de darle la clave solo alertan estos tres: clave incorrecta, otra persona recoge, sede mal
  ['clave_mal', '🔑 La clave no funciona', /(clave|codigo|contrasena)\w* (es |esta |sale |salio |me sale |dice )?(incorrect|equivocad|errone|mal\b|invalid|no (es |esta )?(correct|valid))|(clave|codigo|contrasena) (no (me )?(sirve|funciona|vale|coincide|pasa|abre|acepta|aceptan|reconoce|figura|aparece))|no (me )?(aceptan|acepta|reconocen|reconoce|sirve|funciona|vale|valen|pasa|recibe|reciben) (la |mi |esa |esta |el )?(clave|codigo|contrasena)|(dice|dicen|me dicen|me dijeron|dijeron|dijo|indica|indican|sale|aparece) que (la |mi |esa |el )?(clave|codigo|contrasena) (es |esta |no )?|no es (esa|la|mi) (clave|contrasena)|(otra|nueva|la correcta) clave|clave correcta|(me |le )?(piden|pide|pidieron|pidio) (otra|una) clave/],
  ['otra_persona', '👥 Que recoja otra persona', /(otra persona|alguien mas|un familiar|un amigo|una amiga|mi (herman|mama|mami|madre|papa|papi|padre|hij|espos|marido|prim|ti[oa]\b|sobrin|amig|cunad|abuel|vecin|novi|pareja|suegr|nuera|yerno|compa)\w*) (va a |iria a |puede |podria |quiere |lo |la |pasara a |pasaria a |ira a |irá a )*(recog|recoj|retir|sacar|ir por|pasar por)|(recog|recoj|retir)\w* (otra persona|alguien mas|un familiar|mi (herman|mama|mami|madre|papa|padre|hij|espos|marido|prim|ti[oa]\b|sobrin|amig|cunad|abuel|vecin|novi|pareja|suegr)\w*)|(agreg|anad|aument|pon|cambi|autoriz)\w* (a )?(otra persona|otro nombre|otro dni|un autorizado|a mi (herman|mama|madre|papa|padre|hij|espos|marido|prim|ti[oa]\b|sobrin|amig|cunad|abuel|vecin|novi|pareja|suegr)\w*)|a nombre de (otra persona|mi (herman|mama|madre|papa|padre|hij|espos|marido|prim|ti[oa]\b|sobrin|amig|cunad|abuel)\w*)|(puede|podria) (recogerlo|recogerla|recoger|retirarlo|retirar) (otra|alguien)/],
  ['sede', '🔁 Cambio de agencia o dirección', /cambi\w* (de |la |mi |el |su )?(sede|agencia|direccion|distrito|destino|ciudad)|otra (sede|agencia|direccion)|(sede|agencia|direccion) (esta |es |estaba |salio |sale )?(equivocad|incorrect|mal\b|mal puest|errone)|no es (esa|mi|la) (sede|agencia|direccion)|(sede|agencia) (es|era) otra|me equivoque de (sede|agencia|direccion)|(mandaron|enviaron|llego|fue) a otra (sede|agencia|ciudad)|(pusieron|pusiste|registraron) (otra|mal la) (sede|agencia)/],
  ['mal', '⚠️ Llegó mal o incompleto', /llego (mal|rot[oa]|danad|sucio|manchad|incomplet|otr[oa]|equivocad|fallad)|me (mandaron|enviaron|llego) (otr[oa]|un[oa]? distint|el color equivocad|la talla equivocad|mal)|(me )?falt(a|o|aba) (una|un|prenda|pantalon|jean|polo)|no es (el|la) (color|talla|modelo|que pedi)|vino (rot[oa]|fallad|con falla|manchad|descosid)|tiene (una )?falla|esta descosid|esta rot[oa]/],
  ['no_llego', '📦 No le llegó', /no (me )?(ha )?llegad?o|nunca (me )?llego|todavia no (me )?llega|aun no (me )?llega|no (vino|llego) (el )?(motorizado|pedido|delivery)|el motorizado no (vino|llego|aparece)|nadie (vino|llego)/],
  ['cambio', '👕 Cambio de talla o color', /cambi\w* (de |la |el |por )?(talla|color|prenda|modelo)|no me queda|me queda (chic|grand|apretad|ajustad|suelt|pequen)|(es|esta|estan|son) (muy )?(chic|grand|pequen|apretad)|quiero (otra|otro) (talla|color)/],
  ['cancelar', '❌ Quiere cancelar o devolver', /cancel|anula|ya no (lo |la |los |las )?quiero|devolucion|devolver|reembols|devuelvan|devuelve mi|mi dinero|mi plata/],
  ['reclamo', '😡 Reclamo o queja', /reclam|queja|estaf|engan|pesim|mal servicio|denunci|indecopi|me robaron|nadie (me )?responde|no me responden|no contestan|que falta de|irresponsab|ladron/],
  // (21 dic) Lo pone el sistema al leer la captura: el mismo Yape (mismo número de operación) ya llegó en otro chat o tienda
  ['yape_dup', '⚠️ Yape repetido (ya se usó en otro pedido)', /(?!)/],
  ['persona', '🙋 Pide hablar con una persona', /(hablar|comunicar|atender)\w* con (una |alguien|la |el |un )?(persona|asesor|human|encargad|duen)|quiero (una |un |hablar con )?(persona|asesor|human)|eres (un )?(bot|robot|maquina)|me atiende (un )?(bot|robot)/],
];
const TXT = Object.fromEntries(MOTIVOS.map(([k, t]) => [k, t]));
// Con la clave ya dada, solo estos alertan (17 dic, Jordan)
export const TRAS_CLAVE = ['clave_mal', 'otra_persona', 'sede'];
// ¿Ya se le dio la clave de este pedido? (después de salir su guía)
export const claveYaDada = (chat, o) => !!(chat?.clave_dada_at && o && chat.clave_dada_at > (o.enviado_at || o.status_at || 0));
export const motivoTexto = (k) => TXT[k] || '🙋 Necesita una asesora';

export function motivoDe(text) {
  const s = sinTildes(text).replace(/\s+/g, ' ');
  if (s.length < 4) return null;
  for (const [k, , re] of MOTIVOS) if (re.test(s)) return k;
  return null;
}

// Marca el chat (si ya estaba por resolver, se queda la primera marca y se actualiza el texto)
export async function marcarResolver(env, store, chatId, { motivo, txt, orderId, nota }) {
  const t = now();
  const k = TXT[motivo] ? motivo : 'asesora';
  const ch = await env.DB.prepare('SELECT id, name, profile_name, wa_id, resolver_at, sim FROM chats WHERE id = ?').bind(chatId).first();
  if (!ch || ch.sim) return false;
  const frase = String(txt || '').replace(/\s+/g, ' ').trim().slice(0, 200) || null;
  if (ch.resolver_at) {
    await env.DB.prepare('UPDATE chats SET resolver_txt = COALESCE(?, resolver_txt), unread = MAX(unread, 1), updated_at = ? WHERE id = ?').bind(frase, t, chatId).run();
  } else {
    await env.DB.prepare('UPDATE chats SET resolver_at = ?, resolver_motivo = ?, resolver_txt = ?, unread = MAX(unread, 1), updated_at = ? WHERE id = ?').bind(t, k, frase, t, chatId).run();
    if (orderId) await addEvent(env, orderId, 'nota', `🆘 Por resolver: ${motivoTexto(k)}${frase ? ` · «${frase.slice(0, 120)}»` : ''}${nota ? ` · ${nota}` : ''}`).catch(() => {});
    const quien = ch.name || ch.profile_name || `+${ch.wa_id}`;
    await notify(env, store.id, { kind: 'asesora', chatId, dedupe: true, title: `🆘 ${quien}: ${motivoTexto(k)}`, body: frase || nota || 'Revisa el chat y resuélvelo.' }).catch(() => {});
  }
  await env.DB.prepare('UPDATE stores SET rev = rev + 1 WHERE id = ?').bind(store.id).run();
  return true;
}

// Mensaje de una clienta que YA compró (pedido agendado): si suena a queja o problema, queda 🆘 Por resolver.
// Antes de comprar no se marca (cambiar color, preguntar por la agencia… es parte de la venta y lo atiende el bot).
const AGENDADOS = ['confirmado', 'en_ruta', 'reprogramado', 'entregado', 'rechazado', 'validado', 'enviado', 'en_camino', 'en_agencia', 'falta_abonar', 'recogido', 'no_recogido'];
export async function revisarQueja(env, store, chat, { type, body }) {
  if (!chat || chat.sim || !['text', 'audio', 'interactive', 'button'].includes(type)) return null;
  const k = motivoDe(body);
  if (!k) return null;
  const o = await env.DB.prepare(
    `SELECT id, modo, status, status_at, enviado_at, entrega, created_at, guia FROM orders WHERE chat_id = ? AND status IN (${AGENDADOS.map(() => '?').join(',')}) AND created_at > ? ORDER BY id DESC LIMIT 1`
  ).bind(chat.id, ...AGENDADOS, now() - 30 * 864e5).first();
  if (!o) return null;
  // Ya se le dio su clave: solo alertan la clave incorrecta, que recoja otra persona o la sede mal indicada
  if (o.modo === 'agencia' && claveYaDada(chat, o) && !TRAS_CLAVE.includes(k)) return null;
  // «¿Todavía no llega?» con la guía recién salida es una pregunta normal (la IA de provincia le dice dónde va)
  if (k === 'no_llego') {
    if (['enviado', 'en_camino'].includes(o.status) && now() - (o.enviado_at || o.status_at || 0) < 4 * 864e5) return null;
    if (o.status === 'validado' && now() - (o.status_at || 0) < 3 * 864e5) return null;
    if (o.modo === 'lima' && ['confirmado', 'reprogramado'].includes(o.status) && now() - (o.status_at || 0) < 20 * 3600e3) return null;
  }
  await marcarResolver(env, store, chat.id, { motivo: k, txt: body, orderId: o.id });
  return k;
}

// (23 dic, pedido de Jordan) Al cerrar la venta (✅ LIMA / ✅ PROVINCIA o pedido confirmado) se quita solo el aviso que quedó
// de ANTES de agendar: ya la atendieron. Si después ella escribe por un cambio, cancelación o problema, revisarQueja lo pone otra vez.
// No se quita: Yape repetido, ni un reclamo sobre otro pedido que ya estaba en curso cuando se puso el aviso.
const EN_CURSO = AGENDADOS.filter((s) => !['entregado', 'rechazado', 'recogido', 'no_recogido'].includes(s));
export async function quitarAvisoVenta(env, chatId, orderId = 0) {
  const t = now();
  const r = await env.DB.prepare(
    `UPDATE chats SET resolver_at = NULL, resuelto_at = ?, updated_at = ? WHERE id = ? AND resolver_at IS NOT NULL AND COALESCE(resolver_motivo, '') != 'yape_dup'
      AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.chat_id = chats.id AND o.id != ? AND o.created_at < chats.resolver_at AND o.status IN (${EN_CURSO.map(() => '?').join(',')}))`
  ).bind(t, t, chatId, orderId || 0, ...EN_CURSO).run();
  return !!r.meta?.changes;
}

export async function resolver(env, store, chatId, userId) {
  const t = now();
  const ch = await env.DB.prepare('SELECT resolver_at, resolver_motivo FROM chats WHERE id = ?').bind(chatId).first();
  if (!ch?.resolver_at) return false;
  await env.DB.prepare('UPDATE chats SET resolver_at = NULL, resuelto_at = ?, updated_at = ? WHERE id = ?').bind(t, t, chatId).run();
  const o = await env.DB.prepare('SELECT id FROM orders WHERE chat_id = ? ORDER BY id DESC LIMIT 1').bind(chatId).first();
  if (o) await addEvent(env, o.id, 'nota', `✅ Resuelto: ${motivoTexto(ch.resolver_motivo)}`, userId).catch(() => {});
  await env.DB.prepare('UPDATE stores SET rev = rev + 1 WHERE id = ?').bind(store.id).run();
  return true;
}
