// Mensajes automáticos por estado del pedido (sirven para Shopify y para los pedidos de WhatsApp)
import { agenciaAbierta, avisoAgencia } from './dias-esp.js';
import { now, clip, windowOpen, localDay, titulo, localParts, tzOffset } from './util.js';
import { sendText, sendButtons, sendTemplate, createTemplate, templateStatus } from './whatsapp.js';
import { notify, loadSettings, addLabel, cancelJobs } from './bot.js';
import { sendPurchase } from './capi.js';
import { sendConversion, CONFIRMADOS } from './conversiones.js';
import { provinciaSiguiente, preguntarColores, limaConfirmada, quiereCambiar, iniciarCambio } from './provincia.js';
import { shape, itemsText, cfgOf, normPhone, addEvent, getOrder, ESTADOS, VENDIDO } from './orders.js';
import { pagoAntes } from './cobranza.js';
import { quitarAvisoVenta } from './resolver.js';

// (23 dic) Meta rechaza como «categoría incorrecta» un aviso de agencia que pida escribir o hable de la clave: esa nota va
// en un párrafo que empieza con ⏰ y SOLO sale en los mensajes normales (con la ventana abierta); la plantilla no la lleva.
export const TEXTO_EN_AGENCIA = 'Hola {nombre}, {saludo} 👋\n\nTu pedido #{pedido} ya te espera en la agencia *{sede}* 📦\n\nNo te olvides de llevar tu DNI 🪪 y {pago} 😊\n\n⏰ *Escríbenos con tiempo antes de ir a la agencia*, así te pasamos tu clave sin apuros y recoges tu pedido sin inconvenientes 💕';
export const AUTOS = [
  { key: 'confirmar', title: 'Confirmar pedido contra entrega (Lima)', when: 'Entra un pedido de Shopify para contraentrega. Al tocar «Sí» queda Confirmado y sube con 📌 para agendarlo; con «No» queda ATENDER PENDIENTE.', cat: 'UTILITY',
    text: 'Hola 👋 Confirma tu pedido #{pedido}:\n👤 {cliente}\n📱 {celular}\n🏠 {direccion}\n🛍️ {promo}: {colores}\n💰 Total: {total} (pagas al recibir)\n\n*¿Confirmas que te llegue {entrega} de 2 a 8 p.m.?*',
    buttons: ['Sí, confirmo', 'No'] },
  { key: 'confirmar_agencia', title: 'Confirmar pedido por Shalom (provincia)', when: 'Entra un pedido de Shopify que va por agencia. Al tocar «Sí» el bot pide DNI (si falta), la agencia Shalom y el adelanto.', cat: 'UTILITY',
    text: 'Hola 👋 Confirma tus datos del pedido #{pedido}:\n👤 {cliente}\n🪪 DNI: {dni}\n📱 {celular}\n📍 {ciudad}\n🛍️ {promo}: {colores}\n💰 Total: {total}. Adelanto: S/30 y el resto lo pagas al recoger en Shalom.\n\n*¿Tus datos están correctos?*',
    buttons: ['Sí, confirmo', 'No'] },
  { key: 'adelanto', title: 'Pedir adelanto (agencia)', when: 'Entra un pedido de Shopify que va por agencia (Shalom).', cat: 'UTILITY',
    text: 'Hola {nombre} 👋 Recibimos tu pedido #{pedido}:\n{productos}\nTotal: {total}. Para enviarlo por Shalom necesitamos un adelanto de {adelanto}.\nYape o Plin: {yape} a nombre de {titular}. Envíanos la captura por aquí 🙌' },
  { key: 'agendado', title: 'Pedido confirmado', when: 'El pedido pasa a Confirmado o Validado.', cat: 'UTILITY',
    text: '¡Listo, {nombre}! ✅ Tu pedido #{pedido} quedó agendado. {cuando}' },
  { key: 'en_ruta', title: 'En ruta', when: 'El pedido pasa a En ruta (sale con el motorizado).', cat: 'UTILITY',
    text: '{nombre}, tu pedido #{pedido} ya está en camino 🛵 Llega hoy {horario}. Ten listo {total} para pagar al recibir 💕' },
  { key: 'enviado', title: 'Guía enviada (agencia)', when: 'Se registra la guía en Envíos (el pedido pasa a Enviado). Sale desde el número de la tienda, uno por minuto (de 8 a.m. a 10 p.m.).', cat: 'UTILITY',
    text: 'Hola {nombre} 👋 ¡Tu pedido #{pedido} fue enviado con éxito por {courier}! 🚚✨\n\n📍 Destino: {sede}\n\nTe avisaremos apenas llegue a la agencia 📦, con el saldo que te falta abonar y el día en que ya puedes recogerlo.\n\n👉 Respóndeme *OK* para avisarte por aquí apenas llegue. ¡Gracias por tu compra! 💕' },
  { key: 'en_agencia', title: 'Llegó a la agencia', when: 'El rastreo de Shalom dice que llegó a la agencia de destino. Sale desde el número de la tienda, uno por minuto (de 8 a.m. a 10 p.m.).', cat: 'UTILITY',
    text: TEXTO_EN_AGENCIA },
  { key: 'recordatorio_recojo', title: 'Recordatorio para recoger · día 1', when: 'Al día siguiente de llegar a la agencia, cada 3 horas (8, 11 a. m., 2, 5 y 8 p. m.), si todavía no mandó su captura ni pidió la clave. Si ella escribió en las últimas 3 horas, ese recordatorio no sale.', cat: 'UTILITY',
    text: 'Hola {nombre}, {saludo} 👋\n\nTe recordamos que tu pedido #{pedido} ya te espera en la agencia *{sede}* 📦\n\nNo te olvides de llevar tu DNI 🪪 y {pago}' },
  { key: 'recordatorio_dia2', title: 'Recordatorio para recoger · día 2', when: 'Día 2 en la agencia: cada 3 horas (8, 11 a. m., 2, 5 y 8 p. m.) si no contesta.', cat: 'UTILITY',
    text: 'Hola {nombre}, {saludo} 😊\n\nTu pedido #{pedido} sigue esperándote en la agencia *{sede}* 📦✨ ¿Qué día podrás pasar a recogerlo? Cuéntanos y te lo anotamos 🙌\n\nRecuerda llevar tu DNI 🪪 y {pago}' },
  { key: 'recordatorio_dia3', title: 'Recordatorio para recoger · día 3', when: 'Día 3 en la agencia: cada 3 horas (8, 11 a. m., 2, 5 y 8 p. m.) si no contesta.', cat: 'UTILITY',
    text: 'Hola {nombre}, {saludo} 👋\n\nYa van 3 días que tu pedido #{pedido} está en la agencia *{sede}* 📦 ¡No te quedes sin él! 💕\n\nPara recogerlo solo necesitas tu DNI 🪪 y {pago}' },
  { key: 'recordatorio_dia4', title: 'Recordatorio para recoger · día 4', when: 'Día 4 en la agencia: cada 3 horas (8, 11 a. m., 2, 5 y 8 p. m.) si no contesta.', cat: 'UTILITY',
    text: '{nombre}, {saludo} 🙏\n\nTu pedido #{pedido} todavía no ha sido recogido de la agencia *{sede}* 📦 Pasa en cuanto puedas, las agencias no guardan los paquetes por mucho tiempo ⏳\n\nNo te olvides de llevar tu DNI 🪪 y {pago}' },
  { key: 'recordatorio_dia5', title: 'Recordatorio para recoger · día 5', when: 'Día 5 en la agencia: cada 3 horas (8, 11 a. m., 2, 5 y 8 p. m.) si no contesta.', cat: 'UTILITY',
    text: 'Hola {nombre}, {saludo} ⚠️\n\nTu pedido #{pedido} ya lleva 5 días en la agencia *{sede}* 📦 Si no se recoge pronto, la agencia lo puede devolver 😔\n\nNo te olvides de llevar tu DNI 🪪 y {pago}' },
  { key: 'recordatorio_dia6', title: 'Recordatorio para recoger · día 6', when: 'Día 6 en la agencia: cada 3 horas (8, 11 a. m., 2, 5 y 8 p. m.) si no contesta.', cat: 'UTILITY',
    text: '{nombre}, {saludo} 🚨\n\nTu pedido #{pedido} sigue en la agencia *{sede}* y está por cumplir una semana 📦 Por favor pasa a recogerlo lo antes posible para que no sea devuelto 🙏\n\nNo te olvides de llevar tu DNI 🪪 y {pago}' },
  { key: 'recordatorio_dia7', title: 'Recordatorio para recoger · día 7', when: 'Día 7 en la agencia: cada 3 horas (8, 11 a. m., 2, 5 y 8 p. m.) si no contesta. Ese día también te sale un Aviso para llamarla.', cat: 'UTILITY',
    text: '{nombre}, {saludo} 🚨 *Último aviso*\n\nTu pedido #{pedido} lleva una semana en la agencia *{sede}* 📦 Si no lo recoges pronto, será devuelto. Si tienes algún problema para ir, escríbenos y te ayudamos 💕\n\nNo te olvides de llevar tu DNI 🪪 y {pago}' },
  { key: 'recordatorio_fecha', title: 'Recordatorio el día que ella eligió', when: 'Si la clienta dijo qué día recoge («el sábado»), ese día a las 10 a. m. Antes de ese día no se le recuerda nada; después, si no recogió, siguen los recordatorios.', cat: 'UTILITY',
    text: 'Hola {nombre}, {saludo} 👋\n\nHoy es el día que nos dijiste para recoger tu pedido #{pedido} 📦 Te espera en la agencia *{sede}*.\n\nNo te olvides de llevar tu DNI 🪪 y {pago}' },
  { key: 'recordatorio_especial', title: 'Recordatorio para recoger · fiestas', when: 'Lo programa el equipo para un día especial (Navidad, feriado): a todas las que tienen su pedido en la agencia sin recoger, uno por minuto. Dice hasta qué hora atiende la agencia ese día.', cat: 'UTILITY',
    text: 'Hola {nombre}, {saludo} 👋\n\nTu pedido #{pedido} te espera en la agencia *{sede}* 📦\n\n{aviso_agencia}\n\nNo te olvides de llevar tu DNI 🪪 y {pago}' },
  { key: 'motorizado_llamando', title: 'Lima · El motorizado te está llamando', when: 'Lo mandas tú desde Motorizados (📞) cuando el motorizado dice que la clienta no contesta: para que esté atenta a su celular.', cat: 'UTILITY', defOn: true,
    text: 'Hola {nombre} 👋 Nuestro motorizado está intentando comunicarse contigo ahora mismo para entregarte tu pedido #{pedido} 🛵📦\n\nPor favor, *mantente atenta a tu celular* 📲 Si no puedes contestar, respóndeme por aquí y le aviso 🙏' },
  { key: 'recuperar_no_contesto', title: 'Lima · No contestó al motorizado', when: 'Marcas en Motorizados «No se entregó → No contestó». Le escribimos para volver a agendar (de 8 a. m. a 9 p. m.).', cat: 'UTILITY', defOn: true,
    text: 'Hola {nombre} 👋 Hoy nuestro motorizado intentó entregarte tu pedido #{pedido} 🛵 pero no pudimos comunicarnos contigo 😔\n\nTu pedido sigue separado para ti 💕 ¿Qué día te lo llevamos? Respóndeme con el día (por ejemplo «mañana») y te lo llevamos {horario} con mucho gusto 🛵💕' },
  { key: 'recuperar_otro_dia', title: 'Lima · Pidió otro día (sin fecha)', when: 'Marcas en Motorizados «No se entregó → Pidió otro día» sin poner la fecha. Le preguntamos qué día le queda mejor.', cat: 'UTILITY', defOn: true,
    text: 'Hola {nombre} 👋 Anotamos que hoy no pudiste recibir tu pedido #{pedido} 🛵\n\nTu pedido sigue separado para ti 💕 ¿Qué día te queda mejor? Respóndeme con el día y te lo llevamos {horario} con mucho gusto 🛵💕' },
  { key: 'recuperar_2', title: 'Lima · Recuperar entrega · 2.º mensaje', when: 'Al día siguiente (11 a. m.) si no respondió al primero.', cat: 'UTILITY', defOn: true,
    text: 'Hola {nombre}, {saludo} 😊\n\nTu pedido #{pedido} todavía te espera 🛍️ ¿Te lo llevamos hoy o mañana? Solo respóndeme el día y lo agendamos 🙌' },
  { key: 'recuperar_3', title: 'Lima · Recuperar entrega · último mensaje', when: 'Dos días después (11 a. m.) si sigue sin responder. Al otro día te sale un Aviso para llamarla.', cat: 'UTILITY', defOn: true,
    text: 'Hola {nombre} 👋 Te escribo por última vez por tu pedido #{pedido} 📦\n\nSi todavía lo quieres, respóndeme con el día y te lo llevamos {horario} 🛵💕 Si ya no lo necesitas, avísame por aquí, por favor 🙏' },
  { key: 'reprogramado_fecha', title: 'Lima · Pedido reprogramado', when: 'Marcas «No se entregó → Pidió otro día» con la fecha que dijo. Le confirmamos el día nuevo.', cat: 'UTILITY', defOn: true,
    text: 'Hola {nombre} 👋 Listo, tu pedido #{pedido} quedó reprogramado para *{entrega}* 🛵 {horario}.\n\nTen listo {saldo} para pagar al recibir 💕 ¡Te esperamos!' },
  { key: 'entregado', title: 'Gracias por tu compra', when: 'El pedido pasa a Entregado o Recogido.', cat: 'UTILITY',
    text: 'Gracias por tu compra, {nombre} 💕 Esperamos que te encante. Cualquier duda, escríbenos por aquí.' },
  { key: 'recompra', title: 'Volver a comprar', when: 'Días después de entregado, si no volvió a pedir.', cat: 'MARKETING', delay: 20 * 1440,
    text: 'Hola {nombre} 👋 ¿Qué tal te quedó tu pedido? Tenemos colores nuevos y te los puedo mostrar por aquí 😊' },
  { key: 'carrito', title: 'Carrito abandonado (Shopify)', when: 'Dejó sus datos en el pago de Shopify y no terminó.', cat: 'MARKETING', delay: 60,
    text: 'Hola {nombre} 👋 Vimos que dejaste tu pedido a medio camino:\n{productos}\n¿Te ayudo a terminarlo? Pagas al recibir 😊' },
];
const BY = Object.fromEntries(AUTOS.map((a) => [a.key, a]));
export const AUTO_VARS = ['saludo', 'courier', 'pago', 'nombre', 'cliente', 'celular', 'direccion', 'dni', 'promo', 'colores', 'pedido', 'tienda', 'productos', 'total', 'adelanto', 'saldo', 'entrega', 'horario', 'cuando', 'sede', 'ciudad', 'yape', 'titular', 'link', 'aviso_agencia'];

export async function loadAutos(env, storeId) {
  const { results } = await env.DB.prepare('SELECT * FROM automations WHERE store_id = ?').bind(storeId).all();
  const by = Object.fromEntries(results.map((r) => [r.key, r]));
  return AUTOS.map((a) => {
    const r = by[a.key] || {};
    return { key: a.key, title: a.title, when: a.when, cat: a.cat, buttons: a.buttons || [], default_text: a.text, on: r.on_ != null ? !!r.on_ : !!a.defOn, text: r.text || a.text, delay_min: r.delay_min ?? a.delay ?? null, tpl_name: r.tpl_name || null, tpl_status: r.tpl_status || null, tpl_reason: r.tpl_reason || null, tpl_vars: r.tpl_vars ? JSON.parse(r.tpl_vars) : null, tpl_prev: r.tpl_prev ? JSON.parse(r.tpl_prev) : null };
  });
}

export async function saveAuto(env, storeId, key, patch) {
  const cur = (await loadAutos(env, storeId)).find((a) => a.key === key);
  const next = { ...cur, ...patch };
  await env.DB.prepare(
    `INSERT INTO automations (store_id, key, on_, text, delay_min, tpl_name, tpl_status, tpl_vars, tpl_reason, tpl_prev, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (store_id, key) DO UPDATE SET on_ = excluded.on_, text = excluded.text, delay_min = excluded.delay_min, tpl_name = excluded.tpl_name,
       tpl_status = excluded.tpl_status, tpl_vars = excluded.tpl_vars, tpl_reason = excluded.tpl_reason, tpl_prev = excluded.tpl_prev, updated_at = excluded.updated_at`
  ).bind(storeId, key, next.on ? 1 : 0, next.text === BY[key].text ? null : next.text, next.delay_min, next.tpl_name, next.tpl_status, next.tpl_vars ? JSON.stringify(next.tpl_vars) : null, next.tpl_reason, next.tpl_prev ? JSON.stringify(next.tpl_prev) : null, now()).run();
  return (await loadAutos(env, storeId)).find((a) => a.key === key);
}

const money = (n) => `S/${Number(n || 0).toLocaleString('es-PE', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

async function varsFor(env, store, { order, cart }) {
  const s = await loadSettings(env, store.id);
  const tz = s.timezone;
  const first = (n) => String(n || '').trim().split(/\s+/)[0] || 'hola';
  if (cart) {
    let items = [];
    try { items = JSON.parse(cart.items || '[]'); } catch {}
    return { nombre: first(cart.nombre), tienda: store.name, productos: itemsText(items), total: money(cart.total), link: cart.url || '', horario: s.entrega_horario };
  }
  const o = shape(order);
  // Datos cortos para las plantillas de confirmar (Meta no acepta variables vacías: «—»)
  const dash = (x) => String(x || '').trim() || '—';
  // Un mismo número puede vender varios productos (leggings cargo + pantalón formal + adicionales):
  // {promo} = «2 Leggings Cargo + 1 Pantalón formal» y {colores} se agrupa por producto y talla
  const prodDef = cfgOf(store).producto || 'prendas';
  const porProd = new Map();
  for (const it of o.items) {
    const p = String(it.producto || prodDef).trim();
    if (!porProd.has(p)) porProd.set(p, { n: 0, tallas: new Map() });
    const g = porProd.get(p);
    g.n += Number(it.cantidad) || 1;
    const k = it.talla ? `talla ${it.talla}` : '';
    if (!g.tallas.has(k)) g.tallas.set(k, []);
    for (let i = 0; i < (Number(it.cantidad) || 1); i++) if (it.color) g.tallas.get(k).push(it.color);
  }
  const varios = porProd.size > 1;
  const promo = porProd.size ? [...porProd].map(([p, g]) => `${g.n} ${p}`).join(' + ') : `${o.unidades || 0} ${prodDef}`;
  const colores = [...porProd].map(([p, g]) => {
    const t = [...g.tallas].map(([k, cs]) => [k, cs.join(', ')].filter(Boolean).join(' · ')).filter(Boolean).join(' / ');
    return varios && t ? `${p}: ${t}` : t;
  }).filter(Boolean).join(' | ');
  const cel = String(o.celular || '').replace(/\D/g, '').replace(/^51(?=9\d{8}$)/, '');
  const today = localDay(now(), tz);
  const tomorrow = localDay(now() + 864e5, tz);
  const entrega = !o.entrega ? 'pronto' : o.entrega === today ? 'HOY' : o.entrega === tomorrow ? 'MAÑANA' : `el ${o.entrega.split('-').reverse().slice(0, 2).join('/')}`;
  // Saludo según la hora de la tienda; lo que falta pagar para recoger (en una sola línea: Meta no acepta saltos en las variables)
  const hr = localParts(now(), tz).h;
  const saludo = hr >= 5 && hr < 12 ? 'buenos días' : hr < 19 && hr >= 12 ? 'buenas tardes' : 'buenas noches';
  const courier = o.courier === 'olva' ? 'Olva' : 'Shalom';
  const yapeTxt = s.pay_yape ? ` al Yape/Plin *${s.pay_yape}*${s.pay_titular ? ` a nombre de *${s.pay_titular}*` : ''}` : '';
  // Si ya mandó la captura del pago mientras venía en camino, al llegar no se le vuelve a pedir
  const yaPago = o.modo === 'agencia' && o.saldo > 0 && (await pagoAntes(env, o));
  const pago = yaPago
    ? 'ya recibimos la captura de tu pago ✅ En un momento te pasamos tu clave 🔑'
    : o.saldo > 0
    ? `abonar el monto restante de *${money(o.saldo)}*${yapeTxt} 📲 Mándanos la captura por aquí y te pasamos la clave enseguida 🔑`
    : 'escríbenos por aquí: tu pedido ya está pagado ✅ y te pasamos la clave enseguida 🔑';
  const cuando = o.modo === 'agencia' ? `Sale por Shalom hacia ${o.sede ? titulo(o.sede) : 'tu sede'} y te avisamos cuando llegue 🚚` : `Te llega ${entrega}, ${s.entrega_horario} 🛵`;
  return {
    saludo, courier, pago,
    cliente: dash(titulo(o.nombre || '')), celular: dash(cel.length === 9 ? cel.replace(/(\d{3})(\d{3})(\d{3})/, '$1 $2 $3') : cel), direccion: dash([o.direccion, o.distrito].filter(Boolean).map(titulo).join(', ')),
    dni: dash(o.dni), promo, colores: dash(colores),
    nombre: first(titulo(o.nombre || '')), pedido: String(o.number), tienda: store.name, productos: itemsText(o.items), total: money(o.total), adelanto: money(o.adelanto), saldo: money(o.saldo),
    aviso_agencia: avisoAgencia(s, now(), tz) || 'Recógelo apenas puedas 😊',
    entrega, horario: s.entrega_horario, cuando, sede: o.sede ? titulo(o.sede) : 'tu sede', ciudad: titulo(o.ciudad || o.distrito || '') || 'tu ciudad', yape: s.pay_yape || '', titular: s.pay_titular || '', link: '',
  };
}

const fill = (text, v) => String(text).replace(/\{(\w+)\}/g, (m, k) => (k in v ? v[k] : m));

async function chatForPhone(env, store, phone, name) {
  const wa = normPhone(phone);
  if (!wa) return null;
  await env.DB.prepare('INSERT OR IGNORE INTO chats (store_id, wa_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').bind(store.id, wa, clip(name || '', 60) || null, now(), now()).run();
  return env.DB.prepare('SELECT * FROM chats WHERE store_id = ? AND wa_id = ?').bind(store.id, wa).first();
}

// La plantilla que se puede usar ahora: la nueva si ya está aprobada; si Meta todavía la revisa, la anterior
export function tplUsable(a) {
  if (a.tpl_name && a.tpl_status === 'APPROVED') return { name: a.tpl_name, vars: a.tpl_vars || [] };
  if (a.tpl_prev?.name) return { name: a.tpl_prev.name, vars: a.tpl_prev.vars || [] };
  return null;
}
// Guarda la plantilla aprobada como «anterior» antes de reemplazarla (para no quedarse sin aviso mientras Meta revisa)
export function prevFrom(a) {
  if (a.tpl_name && a.tpl_status === 'APPROVED') return { name: a.tpl_name, vars: a.tpl_vars || [] };
  return a.tpl_prev || null;
}

// Manda un mensaje automático: gratis si la ventana está abierta; si no, con la plantilla aprobada
export async function sendAuto(env, store, key, ctx) {
  const a = (await loadAutos(env, store.id)).find((x) => x.key === key);
  if (!a || !a.on) return { skipped: 'apagado' };
  const order = ctx.order ? await getOrder(env, ctx.order.id) : null;
  const src = order || ctx.cart;
  let chat = order?.chat_id ? await env.DB.prepare('SELECT * FROM chats WHERE id = ?').bind(order.chat_id).first() : null;
  if (!chat) chat = await chatForPhone(env, store, src.celular, src.nombre);
  if (!chat) return { skipped: 'sin celular' };
  if (order && !order.chat_id) await env.DB.prepare('UPDATE orders SET chat_id = ? WHERE id = ?').bind(chat.id, order.id).run();
  // Ya se le dio la clave (la asesora se la mandó porque ya pagó): no se le avisa que llegó ni se le recuerda recoger
  if (order && (key === 'en_agencia' || key.startsWith('recordatorio_')) && chat.clave_dada_at && chat.clave_dada_at > (order.enviado_at || order.created_at || 0)) {
    await addEvent(env, order.id, 'mensaje', `No se mandó «${a.title}»: ya se le dio su clave de recojo`);
    return { skipped: 'clave_dada' };
  }
  const v = await varsFor(env, store, { order, cart: ctx.cart });
  const text = fill(a.text, v);
  const open = windowOpen(chat);
  let type = 'text';
  let wamid;
  let tplUsed = null;
  const label = `«${a.title}»`;
  // Guía enviada con la ventana abierta y su foto guardada: va la foto con el texto debajo (una sola burbuja)
  if (key === 'enviado' && open && order?.guia_foto && (order.courier !== 'olva' || /olva-recorte/.test(order.guia_foto)) && !order.guia_foto_at && store.status === 'activo' && text.length <= 1024) {
    try {
      const { mandarFotoGuia } = await import('./guias.js');
      await mandarFotoGuia(env, store, chat, order, text, { auto: key });
      return { ok: true, type: 'image' };
    } catch (e) {
      console.error('foto guia', e); // si falla la foto, sale el texto como siempre
    }
  }
  try {
    if (store.status !== 'activo') throw Object.assign(new Error('El número de la tienda no está conectado.'), { soft: true });
    if (open) {
      if ((key === 'confirmar' || key === 'confirmar_agencia') && order) {
        type = 'interactive';
        wamid = await sendButtons(env, store, chat.wa_id, text, [{ id: `ord:ok:${order.id}`, title: 'Sí, confirmo' }, { id: `ord:edit:${order.id}`, title: 'Cambiar algo' }]);
      } else wamid = await sendText(env, store, chat.wa_id, text);
    } else if (tplUsable(a)) {
      type = 'template';
      tplUsed = tplUsable(a).name;
      wamid = await sendTemplate(env, store, chat.wa_id, tplUsed, 'es', tplUsable(a).vars.map((k) => v[k] ?? ''));
    } else {
      throw Object.assign(new Error('Pasaron más de 24 h desde su último mensaje y la plantilla de este aviso no está aprobada por Meta. Créala en Configuración → Pedidos y Shopify.'), { soft: true });
    }
  } catch (e) {
    await notify(env, store.id, { kind: e.soft ? 'aviso' : 'error', chatId: chat.id, title: `No se mandó ${label}${order ? ` del pedido #${order.number}` : ''}`, body: e.message });
    if (order) await addEvent(env, order.id, 'mensaje', `No se mandó ${label}: ${e.message}`);
    return { ok: false, error: e.message };
  }
  const t = now();
  await env.DB.prepare(
    `INSERT INTO messages (chat_id, store_id, wamid, direction, sender, type, body, status, extra, created_at, updated_at) VALUES (?, ?, ?, 'out', 'bot', ?, ?, 'sent', ?, ?, ?)`
  ).bind(chat.id, store.id, wamid || null, type === 'template' ? 'text' : type, text, JSON.stringify({ auto: key, order: order?.id || null, template: type === 'template' ? tplUsed : undefined }), t, t).run();
  await env.DB.prepare("UPDATE chats SET last_msg_at = ?, last_preview = ?, last_dir = 'out', updated_at = ? WHERE id = ?").bind(t, clip(text.split('\n')[0], 120), t, chat.id).run();
  await env.DB.prepare('UPDATE stores SET rev = rev + 1 WHERE id = ?').bind(store.id).run();
  if (order) await addEvent(env, order.id, 'mensaje', `Se mandó ${label}${type === 'template' ? ' (plantilla)' : ''}`);
  return { ok: true, type };
}

// «Reintentar» un aviso que salió como plantilla y Meta rechazó (p. ej. problema de pago 131042): se vuelve a mandar
// la MISMA plantilla aprobada con los datos actuales del pedido (con la ventana cerrada no se puede mandar como texto)
export async function retryAutoTemplate(env, store, chat, m) {
  let x = {};
  try {
    x = JSON.parse(m.extra || '{}') || {};
  } catch {}
  if (!x.template || !x.auto) return null;
  const a = (await loadAutos(env, store.id)).find((y) => y.key === x.auto);
  const tp = a && tplUsable(a);
  if (!tp) throw new Error('La plantilla de este aviso ya no está aprobada por Meta.');
  const order = x.order ? await getOrder(env, x.order) : null;
  const v = await varsFor(env, store, { order });
  const wamid = await sendTemplate(env, store, chat.wa_id, tp.name, 'es', tp.vars.map((k) => v[k] ?? ''));
  await env.DB.prepare("UPDATE messages SET wamid = ?, status = 'sent', error = NULL, body = ?, extra = ?, updated_at = ? WHERE id = ?")
    .bind(wamid || null, fill(a.text, v), JSON.stringify({ ...x, template: tp.name }), now(), m.id).run();
  if (order) await addEvent(env, order.id, 'mensaje', `Se volvió a mandar «${a.title}» (plantilla)`);
  return true;
}

const STATUS_AUTO = { confirmado: 'agendado', validado: 'agendado', en_ruta: 'en_ruta', enviado: 'enviado', en_agencia: 'en_agencia', entregado: 'entregado', recogido: 'entregado' };

// Al crear un pedido (de Shopify sale el aviso para confirmar o pedir el adelanto)
export async function onOrderCreated(env, store, order) {
  await sendPurchase(env, store, order);
  // Pedido que nace ya confirmado (✅ LIMA / ✅ PROVINCIA o pago validado sin pedido previo)
  if (CONFIRMADOS.includes(order.status)) await sendConversion(env, store, order).catch((e) => console.error('conv', e));
  if (order.checkout_token) await env.DB.prepare('UPDATE carts SET order_id = ? WHERE store_id = ? AND token = ?').bind(order.id, store.id, order.checkout_token).run();
  if (order.source !== 'shopify') return;
  if (order.modo !== 'agencia') return sendAuto(env, store, 'confirmar', { order });
  // Provincia: confirmar con botones y, al «Sí», DNI → agencia → adelanto. Si ese aviso está apagado, el de adelanto de siempre
  const conf = (await loadAutos(env, store.id)).find((a) => a.key === 'confirmar_agencia');
  await sendAuto(env, store, conf?.on ? 'confirmar_agencia' : 'adelanto', { order });
}

// Al cambiar de estado: el aviso que toca y, si se entregó, programa la recompra
export async function onOrderStatus(env, store, order, prev) {
  if (order.status === prev) return;
  const key = STATUS_AUTO[order.status];
  // Con el mensaje de ✅ LIMA / ✅ PROVINCIA prendido, el «Pedido confirmado» no se manda (sería doble)
  if (key && EN_FILA.includes(key)) await queueAuto(env, store, order, key);
  else if (key && !(key === 'agendado' && cfgOf(store).al_agendar?.on)) await sendAuto(env, store, key, { order });
  // Llegó a la agencia: recordatorios de recojo (día 1, 3 y 5 a las 10 a.m.) y aviso al equipo el día 7
  if (order.status === 'en_agencia' && prev !== 'en_agencia') await programarCobro(env, store, { ...order, status_at: now() });
  // Agendado (✅) → Compra a Meta por WhatsApp (una vez por pedido; sendPurchase revisa el estado)
  await sendPurchase(env, store, order);
  // 100% confirmado (Lima dijo «Sí» / provincia con el adelanto validado) → compra confirmada a los píxeles
  if (CONFIRMADOS.includes(order.status)) await sendConversion(env, store, order).catch((e) => console.error('conv', e));
  if (VENDIDO.includes(order.status)) {
    const a = (await loadAutos(env, store.id)).find((x) => x.key === 'recompra');
    const min = Number(a.delay_min) || cfgOf(store).recompra_dias * 1440;
    await env.DB.prepare(`INSERT INTO order_jobs (store_id, order_id, kind, run_at, created_at) VALUES (?, ?, 'recompra', ?, ?)`).bind(store.id, order.id, now() + min * 60e3, now()).run();
  } else if (['cancelado', 'rechazado', 'no_recogido'].includes(order.status)) {
    await env.DB.prepare('UPDATE order_jobs SET canceled_at = ? WHERE order_id = ? AND done_at IS NULL AND canceled_at IS NULL').bind(now(), order.id).run();
  }
}

// Guías y «llegó a la agencia»: no salen todas de golpe (pueden ser 70 al día); van en fila, una cada 2 minutos por número
// (pedido de Jordan: si sube 50 guías, que salgan pausadas para que WhatsApp no lo tome como spam)
export const PAUSA_AVISOS = 60e3; // (17 dic, Jordan) 1 por minuto por número
const EN_FILA = ['enviado', 'en_agencia'];
export async function queueAuto(env, store, order, key) {
  const a = (await loadAutos(env, store.id)).find((x) => x.key === key);
  if (!a?.on) return;
  // Guía creada desde Control Total: todavía no se deja el paquete en Shalom → el aviso espera al rastreo
  if (key === 'enviado') {
    const o = await env.DB.prepare('SELECT aviso_espera FROM orders WHERE id = ?').bind(order.id).first();
    if (o?.aviso_espera) return;
  }
  const t = now();
  const last = await env.DB.prepare("SELECT MAX(run_at) AS m FROM order_jobs WHERE store_id = ? AND kind LIKE 'auto:%' AND canceled_at IS NULL AND run_at > ?").bind(store.id, t - PAUSA_AVISOS).first();
  const at = Math.max(t, (last?.m || 0) + PAUSA_AVISOS);
  await env.DB.prepare('INSERT INTO order_jobs (store_id, order_id, kind, run_at, created_at) VALUES (?, ?, ?, ?, ?)').bind(store.id, order.id, `auto:${key}`, at, t).run();
}

// Shalom ya recibió el paquete: ahora sí sale «Guía enviada» (en fila)
export async function soltarAvisoGuia(env, store, order) {
  const r = await env.DB.prepare('UPDATE orders SET aviso_espera = NULL WHERE id = ? AND aviso_espera = 1').bind(order.id).run();
  if (!r.meta?.changes) return false;
  await queueAuto(env, store, order, 'enviado');
  return true;
}

// Hora local de la tienda → milisegundos (día que sea + N días, a la hora h)
export function aLaHora(t, tz, dias, h) {
  const p = localParts(t + dias * 864e5, tz);
  const guess = Date.UTC(p.y, p.mo - 1, p.d, h);
  return guess - tzOffset(guess, tz);
}
// Recordatorios para recoger (pedido de Jordan, 15 dic 2026): todos los días hasta el día 7, subiendo de tono.
// Días 1 a 7 → cada 3 horas (8, 11 a. m., 2, 5 y 8 p. m.), solo si no contesta.
// Si ella dijo qué día recoge: nada antes de ese día, ese día el recordatorio de «hoy es el día» y, si no recogió,
// desde el día siguiente siguen (al menos 3 días más). El día 7 (o el último) sale un Aviso al equipo para llamarla.
// (20 dic 2026, pedido de Jordan) Cada 3 horas, de 8 a. m. a 8 p. m., los 7 días. Solo sale a quien NO contesta:
// si escribió en las últimas 3 h, mandó su captura o ya tiene su clave, ese recordatorio no sale.
export const HORAS_COBRO = () => [8, 11, 14, 17, 20];
export const KEY_COBRO = (d) => (d <= 1 ? 'recordatorio_recojo' : `recordatorio_dia${Math.min(7, d)}`);
export async function programarCobro(env, store, order) {
  const tz = store.timezone || 'America/Lima';
  const t = now();
  const base = order.status === 'en_agencia' && order.status_at ? Math.min(order.status_at, t) : t; // día en que llegó
  await env.DB.prepare("UPDATE order_jobs SET canceled_at = ? WHERE order_id = ? AND (kind IN ('cobro', 'cobro7') OR kind LIKE 'cobro:%') AND done_at IS NULL AND canceled_at IS NULL").bind(t, order.id).run();
  // Si ya dijo qué día recoge, no se le recuerda antes de ese día (ni ese mismo día, salvo el de «hoy es el día»)
  const dia = await env.DB.prepare("SELECT MIN(run_at) AS at FROM order_jobs WHERE order_id = ? AND kind = 'cobro_dia' AND done_at IS NULL AND canceled_at IS NULL").bind(order.id).first();
  const finDia = dia?.at ? aLaHora(dia.at, tz, 1, 0) : 0; // medianoche después de su día
  // Hasta qué día se insiste: el 7 o, si eligió un día más adelante, 3 días después de ese
  let ultimo = 7;
  if (finDia) {
    for (let d = 1; d <= 30; d++) if (aLaHora(base, tz, d, 10) >= finDia) { ultimo = Math.max(7, d + 2); break; }
  }
  const stmts = [];
  for (let d = 1; d <= ultimo; d++) {
    for (const h of HORAS_COBRO(d)) {
      const at = aLaHora(base, tz, d, h);
      if (at <= t || (finDia && at < finDia)) continue;
      stmts.push(env.DB.prepare('INSERT INTO order_jobs (store_id, order_id, kind, run_at, created_at) VALUES (?, ?, ?, ?, ?)').bind(store.id, order.id, `cobro:${Math.min(7, Math.max(d, finDia ? 2 : 1))}`, at, t));
    }
  }
  const aviso = aLaHora(base, tz, ultimo, 10);
  if (aviso > t) stmts.push(env.DB.prepare("INSERT INTO order_jobs (store_id, order_id, kind, run_at, created_at) VALUES (?, ?, 'cobro7', ?, ?)").bind(store.id, order.id, aviso, t));
  if (stmts.length) await env.DB.batch(stmts);
}

export async function setOrderStatus(env, store, order, status, userId, why) {
  if (order.status === status) return order;
  await env.DB.prepare('UPDATE orders SET status = ?, status_at = ?, updated_at = ? WHERE id = ?').bind(status, now(), now(), order.id).run();
  if (order.chat_id) await env.DB.prepare('UPDATE chats SET updated_at = ? WHERE id = ?').bind(now(), order.chat_id).run();
  // Venta cerrada: el 🆘 de antes de agendar ya no va
  if (order.chat_id && ['nuevo', 'por_pagar'].includes(order.status) && ['confirmado', 'validado'].includes(status)) await quitarAvisoVenta(env, order.chat_id, order.id).catch((e) => console.error('aviso venta', e));
  await addEvent(env, order.id, 'estado', `${ESTADOS[order.status]} → ${ESTADOS[status]}${why ? ` · ${why}` : ''}`, userId);
  const next = await getOrder(env, order.id);
  await onOrderStatus(env, store, next, order.status);
  await env.DB.prepare('UPDATE stores SET rev = rev + 1 WHERE id = ?').bind(store.id).run();
  return next;
}

// Respuesta de la clienta a «¿Confirmas tu pedido?» (botón del mensaje o de la plantilla)
export async function handleOrderReply(env, store, chat, msg) {
  const payload = String(msg.payload || '');
  const body = String(msg.body || '').trim();
  let kind = null;
  let id = null;
  const m = /^ord:(ok|edit):(\d+)$/.exec(payload);
  if (m) [kind, id] = [m[1], Number(m[2])];
  else if (msg.type === 'button' && /^s[ií],?\s*confirmo/i.test(body)) kind = 'ok';
  else if (msg.type === 'button' && /^(cambiar algo|no)\b/i.test(body)) kind = 'edit';
  else if (msg.type === 'text' && body.length <= 40) {
    // También escrito («sí», «si confirmo», «ok», «no»), pero solo si lo último que le mandamos fue el «¿Confirmas…?»
    const si = /^(s[ií]+|sip|ok(ey)?|okay|correcto|confirmo|dale|claro|de acuerdo|s[ií],?\s*(confirmo|correcto|est[aá]n? bien|todo bien|claro)?)[\s.!👍✅🙌😊]*$/i.test(body);
    const no = /^(no|nop|no,? .*|cambiar.*|est[aá] mal.*|corregir.*)$/i.test(body);
    if (si || no) {
      const last = await env.DB.prepare("SELECT extra FROM messages WHERE chat_id = ? AND direction = 'out' ORDER BY id DESC LIMIT 1").bind(chat.id).first();
      if (/"auto":"confirmar(_agencia)?"/.test(last?.extra || '')) kind = si ? 'ok' : 'edit';
    }
  }
  // Respondió a «¿Confirmas…?» pidiendo otro color o talla («Los 3 colores», «No, quiero negro y beige»):
  // se le cambia el pedido ahí mismo (en vez de dejarlo para la asesora)
  if ((!kind || (kind === 'edit' && msg.type === 'text' && !/^(no|nop)[\s.!]*$/i.test(body))) && msg.type === 'text' && quiereCambiar(body)) {
    const last = await env.DB.prepare("SELECT extra FROM messages WHERE chat_id = ? AND direction = 'out' ORDER BY id DESC LIMIT 1").bind(chat.id).first();
    if (/"auto":"confirmar(_agencia)?"/.test(last?.extra || '')) {
      const o = await env.DB.prepare("SELECT * FROM orders WHERE chat_id = ? AND status IN ('nuevo', 'por_pagar') ORDER BY id DESC LIMIT 1").bind(chat.id).first();
      if (o && (store.rubro || 'ropa') !== 'simple') {
        await addEvent(env, o.id, 'nota', 'La clienta respondió la confirmación pidiendo un cambio');
        await iniciarCambio(env, store, chat, shape(o), body, o.modo === 'agencia' && o.status === 'por_pagar' ? 'agencia' : 'lima');
        return true;
      }
    }
  }
  if (!kind) return false;
  const order = id
    ? await env.DB.prepare('SELECT * FROM orders WHERE id = ? AND store_id = ?').bind(id, store.id).first()
    : await env.DB.prepare("SELECT * FROM orders WHERE chat_id = ? AND status IN ('nuevo', 'por_pagar') ORDER BY id DESC LIMIT 1").bind(chat.id).first();
  if (!order) return false;
  const reply = async (text) => {
    if (store.status !== 'activo') return;
    try {
      const wamid = await sendText(env, store, chat.wa_id, text);
      const t = now();
      await env.DB.prepare(`INSERT INTO messages (chat_id, store_id, wamid, direction, sender, type, body, status, created_at, updated_at) VALUES (?, ?, ?, 'out', 'bot', 'text', ?, 'sent', ?, ?)`).bind(chat.id, store.id, wamid, text, t, t).run();
    } catch {}
  };
  const first = String(order.nombre || '').split(/\s+/)[0];
  // Si ya pidió un cambio («No») o escribió algo y el equipo todavía no la atendió, su «Sí» de después NO confirma solo:
  // queda para que el equipo lo revise (ej.: «No… quiero que llegue la otra semana» y luego «Sí, confirmo»)
  if (kind === 'ok') {
    const pend = await env.DB.prepare("SELECT 1 FROM chat_labels cl JOIN labels l ON l.id = cl.label_id WHERE cl.chat_id = ? AND l.name IN ('ATENDER PENDIENTE', 'ASESOR') LIMIT 1").bind(chat.id).first();
    const pidioCambio = await env.DB.prepare("SELECT 1 FROM order_events WHERE order_id = ? AND detail = 'La clienta quiere cambiar algo del pedido' LIMIT 1").bind(order.id).first();
    if (pend && pidioCambio) {
      await addEvent(env, order.id, 'nota', 'La clienta tocó «Sí» después de pedir un cambio: no se confirmó solo, revísalo');
      await env.DB.prepare('UPDATE chats SET unread = MAX(unread, 1), updated_at = ? WHERE id = ?').bind(now(), chat.id).run();
      await notify(env, store.id, { kind: 'asesora', chatId: chat.id, title: `${order.nombre || 'Una clienta'} tocó «Sí» después de pedir un cambio (pedido #${order.number})`, body: 'Revisa lo que pidió antes de confirmarlo.' });
      await reply('¡Gracias! 😊 Una asesora revisa tu pedido y te confirma en un momento.');
      return true;
    }
  }
  if (kind === 'ok') {
    // Pidió 2 o más y todas salieron del mismo color (suele ser el color marcado por defecto en la web):
    // antes de seguir se le pregunta si de verdad son todas de ese color (rubro ropa)
    const conColores = (store.rubro || 'ropa') !== 'simple';
    if (order.status === 'nuevo') {
      // Decisión de Jordan (11 nov): el «Sí» de la clienta NO agenda. El pedido sigue Nuevo con «👍 Dijo Sí»
      // y queda agendado (Confirmado) recién cuando el equipo pone ✅ LIMA / ✅ PROVINCIA.
      await addEvent(env, order.id, 'nota', 'La clienta confirmó por WhatsApp (dijo Sí) · falta agendar con ✅ LIMA');
      if (!(conColores && (await preguntarColores(env, store, chat, shape(order), 'lima')))) await limaConfirmada(env, store, chat, order);
    } else if (order.status === 'por_pagar' && order.modo === 'agencia') {
      await addEvent(env, order.id, 'nota', 'La clienta confirmó por WhatsApp');
      if (!(conColores && (await preguntarColores(env, store, chat, shape(order), 'agencia')))) await provinciaSiguiente(env, store, chat, order);
    } else await addEvent(env, order.id, 'nota', 'La clienta volvió a confirmar por WhatsApp');
  } else {
    // «No»: sin bot; queda para que la asesora la atienda o la llame
    await addLabel(env, store.id, chat.id, store.canal === 'shopify' ? 'ATENDER PENDIENTE' : 'ASESOR');
    await cancelJobs(env, chat.id);
    await env.DB.prepare("UPDATE chats SET bot_paused = 1, handler = 'asesora', unread = MAX(unread, 1), updated_at = ? WHERE id = ?").bind(now(), chat.id).run();
    await addEvent(env, order.id, 'nota', 'La clienta quiere cambiar algo del pedido');
    await notify(env, store.id, { kind: 'asesora', chatId: chat.id, title: `${order.nombre || 'Una clienta'} quiere cambiar su pedido #${order.number}` });
    await reply('Claro 😊 Una asesora te contacta en un momento para corregirlo.');
  }
  return true;
}

// Plantilla de Meta para cuando la ventana de 24 h está cerrada
export function templateFrom(a, example) {
  const vars = [];
  // Los párrafos que empiezan con ⏰ solo van en los mensajes normales (Meta los rechaza en plantillas de utilidad)
  const base = String(a.text || '').split(/\n{2,}/).filter((p) => !/^\s*⏰/.test(p)).join('\n\n').trim() || a.text;
  let body = base.replace(/\{(\w+)\}/g, (m, k) => {
    if (!AUTO_VARS.includes(k)) return m;
    let i = vars.indexOf(k);
    if (i < 0) i = vars.push(k) - 1;
    return `{{${i + 1}}}`;
  });
  // Meta no acepta que el texto empiece o termine con una variable
  if (/^\s*\{\{/.test(body)) body = 'Hola, ' + body;
  if (/\}\}\s*$/.test(body)) body = body + ' 😊';
  return { body, vars, example: vars.map((k) => example[k] || k) };
}

const SAMPLE = { aviso_agencia: 'Hoy jueves 24 la agencia atiende solo hasta las 4 p. m. y mañana está cerrada (abre el sábado 26) 🎄', saludo: 'buenas tardes', courier: 'Shalom', pago: 'abonar el monto restante de S/109 al Yape 999 999 999 a nombre de Porte Perú. Mándanos la captura y te pasamos la clave enseguida', nombre: 'María', pedido: '128', tienda: 'Porte Perú', productos: '2 × Pantalón formal · talla M · Negro', total: 'S/139', adelanto: 'S/30', saldo: 'S/109', entrega: 'HOY', horario: 'entre 2 y 8 p.m.', cuando: 'Te llega HOY, entre 2 y 8 p.m.', sede: 'Arequipa Av. Ejército', ciudad: 'Arequipa', cliente: 'María López', celular: '987 654 321', direccion: 'Av. Perú 123, Los Olivos', dni: '41085894', promo: '3 Leggings Cargo', colores: 'talla M · Negro, Beige, Azul noche', yape: '999 999 999', titular: 'Porte Perú', link: 'https://porte.pe' };

export async function submitTemplate(env, store, key) {
  const a = (await loadAutos(env, store.id)).find((x) => x.key === key);
  const { body, vars, example } = templateFrom(a, { ...SAMPLE, tienda: store.name });
  const name = `suyon_${key}_${store.id}_${Date.now().toString(36)}`.toLowerCase();
  const r = await createTemplate(env, store, { name, category: a.cat, body, example, buttons: a.buttons });
  const st = r.status || 'PENDING';
  return saveAuto(env, store.id, key, { tpl_name: name, tpl_status: st, tpl_vars: vars, tpl_reason: null, tpl_prev: st === 'APPROVED' ? null : prevFrom(a) });
}

// (17 dic) Cron: plantillas «en revisión» se revisan solas cada 15 min (por si el aviso de Meta no llegó)
export async function syncPendientes(env) {
  const { results } = await env.DB.prepare(
    "SELECT DISTINCT a.store_id FROM automations a JOIN stores s ON s.id = a.store_id WHERE a.tpl_name IS NOT NULL AND a.tpl_status = 'PENDING' AND s.status = 'activo' AND s.waba_id IS NOT NULL LIMIT 20"
  ).all();
  for (const r of results) {
    const st = await env.DB.prepare('SELECT * FROM stores WHERE id = ?').bind(r.store_id).first();
    if (st) await syncTemplates(env, st).catch(() => {});
  }
  return results.length;
}

// Cambió el texto de un aviso para todas las tiendas (una migración deja tpl_status 'RENOVAR'): se pide sola la plantilla nueva a Meta.
// Mientras la revisan sigue saliendo la anterior (tpl_prev). Un solo intento: si Meta no la recibe, queda el motivo en Configuración.
export async function renovarPlantillas(env, max = 4) {
  const { results } = await env.DB.prepare(
    "SELECT a.store_id, a.key FROM automations a JOIN stores s ON s.id = a.store_id WHERE a.tpl_status = 'RENOVAR' AND a.tpl_name IS NULL AND a.on_ = 1 AND s.status = 'activo' AND s.waba_id IS NOT NULL LIMIT ?"
  ).bind(max).all();
  for (const r of results) {
    const st = await env.DB.prepare('SELECT * FROM stores WHERE id = ?').bind(r.store_id).first();
    try {
      await submitTemplate(env, st, r.key);
    } catch (e) {
      console.error('renovar plantilla', r.store_id, r.key, e);
      await saveAuto(env, r.store_id, r.key, { tpl_status: null, tpl_reason: clip(e.message, 300) });
      await notify(env, r.store_id, { kind: 'aviso', title: 'No se pudo pedir la plantilla nueva de un aviso', body: `«${BY[r.key]?.title || r.key}»: ${clip(e.message, 200)}. Sigue saliendo la anterior; pídela en Configuración → Pedidos.` }).catch(() => {});
    }
  }
  return results.length;
}

export async function syncTemplates(env, store) {
  for (const a of await loadAutos(env, store.id)) {
    if (!a.tpl_name) continue;
    try {
      const t = await templateStatus(env, store, a.tpl_name);
      if (t) await saveAuto(env, store.id, a.key, { tpl_status: t.status, tpl_reason: t.rejected_reason && t.rejected_reason !== 'NONE' ? t.rejected_reason : null, ...(t.status === 'APPROVED' ? { tpl_prev: null } : {}) });
    } catch {}
  }
  return loadAutos(env, store.id);
}

// Cron: recompra y carritos abandonados
export async function runOrderJobs(env) {
  const { results } = await env.DB.prepare("SELECT * FROM order_jobs WHERE done_at IS NULL AND canceled_at IS NULL AND run_at <= ? AND kind != 'crear_guia' ORDER BY run_at LIMIT 40").bind(now()).all();
  for (const j of results) {
    const claim = await env.DB.prepare('UPDATE order_jobs SET done_at = ? WHERE id = ? AND done_at IS NULL').bind(now(), j.id).run();
    if (!claim.meta.changes) continue;
    try {
      const store = await env.DB.prepare('SELECT * FROM stores WHERE id = ?').bind(j.store_id).first();
      if (!store) continue;
      if (j.kind.startsWith('auto:')) {
        // Aviso en fila: solo si el pedido sigue en ese paso (si ya avanzó, ese aviso ya no tiene sentido)
        const key = j.kind.slice(5);
        // De noche no: pasa a las 8 a.m. (hora de la tienda)
        const tz = store.timezone || 'America/Lima';
        const hr = localParts(now(), tz).h;
        if ((hr < 8 || hr >= 22) && !env.TEST_MODE) {
          // A las 8 a.m., en fila detrás de las que ya esperan (cada 2 min)
          const ocho = aLaHora(now(), tz, hr >= 22 ? 1 : 0, 8);
          const fila = await env.DB.prepare("SELECT MAX(run_at) AS m FROM order_jobs WHERE store_id = ? AND kind LIKE 'auto:%' AND done_at IS NULL AND canceled_at IS NULL AND run_at >= ?").bind(store.id, ocho).first();
          await env.DB.prepare('UPDATE order_jobs SET done_at = NULL, run_at = ? WHERE id = ?').bind(fila?.m ? fila.m + PAUSA_AVISOS : ocho, j.id).run();
          continue;
        }
        // Si en esta misma tienda salió otro aviso hace menos de 2 min (p. ej. se juntaron), este espera su turno
        if (!env.TEST_MODE) {
          const reciente = await env.DB.prepare("SELECT MAX(done_at) AS m FROM order_jobs WHERE store_id = ? AND kind LIKE 'auto:%' AND id != ? AND done_at > ?").bind(store.id, j.id, now() - PAUSA_AVISOS + 5e3).first();
          if (reciente?.m) {
            await env.DB.prepare('UPDATE order_jobs SET done_at = NULL, run_at = ? WHERE id = ?').bind(reciente.m + PAUSA_AVISOS, j.id).run();
            continue;
          }
        }
        const o = await getOrder(env, j.order_id);
        const ok = key === 'enviado' ? ['enviado', 'en_camino'] : key === 'en_agencia' || key === 'recordatorio_especial' ? ['en_agencia'] : [];
        if (key === 'recordatorio_especial' && o) {
          // Ya mandó su captura o pidió la clave: no se le recuerda. Plantilla aún no aprobada y chat cerrado → el del día 1
          const ch = o.chat_id ? await env.DB.prepare('SELECT * FROM chats WHERE id = ?').bind(o.chat_id).first() : null;
          if (ch?.clave_at && ch.clave_at > (o.status_at || 0)) continue;
          const ax = (await loadAutos(env, store.id)).find((x) => x.key === key);
          const k2 = ax?.on && (tplUsable(ax) || (ch && windowOpen(ch))) ? key : 'recordatorio_recojo';
          if (ok.includes(o.status)) await sendAuto(env, store, k2, { order: o });
          continue;
        }
        if (o && ok.includes(o.status)) await sendAuto(env, store, key, { order: o });
      } else if (j.kind.startsWith('recup:')) {
        // Pedido de Lima que no se entregó: mensajes para volver a agendar
        const { runRecup } = await import('./recuperar.js');
        await runRecup(env, store, j);
      } else if (j.kind.startsWith('al_agendar:')) {
        // El mensaje de agendado no salió (WhatsApp caído, etc.): se vuelve a intentar con el texto de esta hora
        const { reintentoAlAgendar } = await import('./agendar.js');
        await reintentoAlAgendar(env, store, j);
      } else if (j.kind === 'cobro' || j.kind === 'cobro7' || j.kind === 'cobro_dia' || j.kind.startsWith('cobro:')) {
        const o = await getOrder(env, j.order_id);
        if (!o || o.status !== 'en_agencia') continue;
        // Día especial: agencia cerrada o ya pasó su hora de atención → este recordatorio no sale
        if (j.kind !== 'cobro7') {
          const sx = await loadSettings(env, store.id).catch(() => ({}));
          if (!agenciaAbierta(sx || {}, now(), store.timezone || 'America/Lima')) continue;
        }
        // Ya mandó su captura o pidió la clave desde que llegó: no se le recuerda
        const ch = o.chat_id ? await env.DB.prepare('SELECT clave_at, clave_dada_at, last_inbound_at FROM chats WHERE id = ?').bind(o.chat_id).first() : null;
        if (ch?.clave_at && ch.clave_at > (o.status_at || 0)) continue;
        if (ch?.clave_dada_at && ch.clave_dada_at > (o.status_at || 0)) continue;
        if (j.kind !== 'cobro7') {
          // Si ella escribió en las últimas 3 horas, ya está conversando: este recordatorio no sale
          if (ch?.last_inbound_at && ch.last_inbound_at > now() - 3 * 3600e3 && j.kind !== 'cobro_dia') continue;
          const autos = await loadAutos(env, store.id);
          let key = j.kind === 'cobro_dia' ? 'recordatorio_fecha' : j.kind.startsWith('cobro:') ? KEY_COBRO(Number(j.kind.slice(6)) || 1) : 'recordatorio_recojo';
          // Si el texto de ese día está apagado (o su plantilla aún no está), sale el del día 1
          const ax = autos.find((x) => x.key === key);
          if (!ax?.on) key = 'recordatorio_recojo';
          else if (!tplUsable(ax) && o.chat_id) {
            // (17 dic) Plantilla de ese día todavía no aprobada y la ventana cerrada: sale el del día 1 (sí aprobado)
            const chx = await env.DB.prepare('SELECT * FROM chats WHERE id = ?').bind(o.chat_id).first();
            if (chx && !windowOpen(chx)) key = 'recordatorio_recojo';
          }
          await sendAuto(env, store, key, { order: o });
        } else {
          await notify(env, store.id, { kind: 'asesora', chatId: o.chat_id, title: `📞 ${o.nombre || 'Una clienta'} lleva 7 días sin recoger (pedido #${o.number})`, body: `Está en la agencia ${titulo(o.sede || '')}. Llámala para que recoja.` });
          await addEvent(env, o.id, 'nota', 'Lleva 7 días en la agencia sin recoger: se avisó al equipo para llamarla');
        }
      } else if (j.kind === 'recompra') {
        const o = await getOrder(env, j.order_id);
        if (!o || !VENDIDO.includes(o.status)) continue;
        const newer = await env.DB.prepare('SELECT id FROM orders WHERE store_id = ? AND celular = ? AND id > ? LIMIT 1').bind(store.id, o.celular, o.id).first();
        if (!newer) await sendAuto(env, store, 'recompra', { order: o });
      } else if (j.kind === 'carrito') {
        const cart = await env.DB.prepare('SELECT * FROM carts WHERE id = ?').bind(j.cart_id).first();
        if (!cart || cart.order_id || cart.sent_at) continue;
        const r = await sendAuto(env, store, 'carrito', { cart });
        if (r.ok) await env.DB.prepare('UPDATE carts SET sent_at = ? WHERE id = ?').bind(now(), cart.id).run();
      }
    } catch (e) {
      console.error('order job', j.id, e);
    }
  }
}
