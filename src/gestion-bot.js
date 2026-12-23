// 🤖🛠️ El bot hace la autogestión de Shalom (23 dic 2026, pedido de Jordan).
// Cuando una clienta de provincia pide que recoja otra persona (hermana, mamá…) o cambiar su agencia, la IA de provincia
// le pide el nombre completo y el DNI de quien recoge (o qué agencia quiere) y el sistema pide el cambio a Shalom.
// Shalom manda un código al celular DEL EQUIPO (Configuración → Shalom Pro → «Celular del equipo para los códigos»):
// el equipo solo escribe ese código en el chat con 🛠️ y el bot le confirma a la clienta. Nunca da la clave.
// Si el pedido todavía no tiene guía (Validado): la agencia se cambia directo en el pedido; la otra persona queda anotada.
import { now, titulo, sedeCorta, armarSede, windowOpen } from './util.js';
import { addEvent, shape } from './orders.js';
import { guiaDeChat, iniciarGestion, estadoGestion } from './autogestion.js';
import { cfgEfectivo, agenciaDe, buscarAgenciasFlex, nombreDeDni, corregirDatos } from './crearguias.js';
import { shpInstanceFor } from './shalompro.js';
import { marcarResolver, resolver } from './resolver.js';

const dig = (x) => String(x || '').replace(/\D/g, '');
const primerNombre = (n) => titulo(String(n || '').trim().split(/\s+/)[0] || '');

// ¿Se puede hacer por el bot? (solo Shalom, pedido de agencia)
export function puedeGestionar(o) {
  return !!o && o.modo === 'agencia' && (o.courier || 'shalom') !== 'olva' && ['validado', 'enviado', 'en_camino', 'en_agencia', 'falta_abonar'].includes(o.status);
}

// Agencias que la IA puede ofrecer para cambiar: las del mismo departamento de su agencia + las que coinciden con lo que escribió
export async function agenciasParaCambio(env, o, texto = '') {
  const out = new Map();
  try {
    const a = await agenciaDe(env, o);
    let dep = null;
    if (a?.ter_id) dep = (await env.DB.prepare('SELECT dep FROM shalom_agencies WHERE ext_id = ? LIMIT 1').bind(String(a.ter_id)).first())?.dep || null;
    for (const r of texto ? await buscarAgenciasFlex(env, texto, '', 10) : []) out.set(r.id, r);
    if (dep) {
      const { results } = await env.DB.prepare('SELECT id, name, dist, prov, dep, address FROM shalom_agencies WHERE dep = ? ORDER BY prov, dist, name LIMIT 40').bind(dep).all();
      for (const r of results || []) if (out.size < 45) out.set(r.id, r);
    }
  } catch (e) {
    console.error('agencias cambio', e);
  }
  return [...out.values()].map((r) => ({ id: r.id, sede: armarSede(r.name, r.dist || r.prov, r.dep), address: titulo(r.address || ''), lugar: titulo([r.dist, r.prov, r.dep].filter(Boolean).join(', ')) }));
}

export function textoGestion(o, agencias, pend) {
  if (!puedeGestionar(o)) return '';
  if (pend) {
    return `\nYA SE PIDIÓ A SHALOM ${pend.tipo === 'cambio_destino' ? `cambiar su agencia a ${pend.sede}` : `que pueda recoger ${pend.nombre || 'otra persona'} (DNI ${pend.dni})`}: falta que su asesora termine el registro. Si pregunta, dile que en unos minutos le confirmas. No pongas caso por esto.\n`;
  }
  const lista = agencias.length
    ? agencias.map((a) => `- id ${a.id}: ${a.sede}${a.address ? ` · ${a.address}` : ''}${a.lugar ? ` (${a.lugar})` : ''}`).join('\n')
    : '(no tengo agencias guardadas cerca: si quiere cambiar de agencia, pon "caso": "asesora")';
  return `
OTRA PERSONA RECOGE O CAMBIO DE AGENCIA (esto lo haces TÚ, no lo pases a la asesora):
- Si quiere que recoja otra persona (hermana, mamá, esposo…) o guardar otro contacto: pídele el NOMBRE COMPLETO (nombres y los dos apellidos) y el DNI de esa persona. Cuando tengas los dos, pon "caso": "otra_persona", "datos": {"nombre_recoge": "...", "dni_recoge": "..."} y "mensajes": [] (el sistema le responde).
- Si quiere cambiar su agencia: ayúdala a elegir una de esta lista (dale nombre y dirección). Cuando ella elija UNA sin duda, pon "caso": "cambio_agencia", "datos": {"agencia_id": "<el id de la lista>"} y "mensajes": []. Si quiere otra ciudad que no está en la lista, pregúntale la ciudad y el distrito.
AGENCIAS SHALOM PARA CAMBIAR:
${lista}
- Esto NO cambia nada de la clave: la clave se la pasa su asesora recién cuando termine de pagar.
`;
}

async function avisoEquipo(env, store, chat, o, title, body, motivo, txt) {
  const { notify } = await import('./bot.js');
  await notify(env, store.id, { kind: 'asesora', chatId: chat.id, dedupe: true, title, body }).catch(() => {});
  await marcarResolver(env, store, chat.id, { motivo, txt, orderId: o.id }).catch(() => {});
  await env.DB.prepare('UPDATE chats SET resolver_txt = ?, unread = MAX(unread, 1), updated_at = ? WHERE id = ?').bind(String(txt).slice(0, 200), now(), chat.id).run();
}

// La IA ya tiene los datos: se pide el cambio. Devuelve el texto que se le manda a la clienta.
export async function hacerGestion(env, store, chat, o, caso, datos) {
  const x = shape(o);
  if (caso === 'otra_persona') {
    const dni = dig(datos.dni_recoge || datos.dni);
    let nombre = String(datos.nombre_recoge || datos.nombre || '').replace(/\s+/g, ' ').trim().slice(0, 80);
    if (!/^(\d{8}|\d{9,12})$/.test(dni)) return '¿Me pasas el DNI de la persona que va a recoger? 🪪 Son 8 números 🙏';
    const ren = dni.length === 8 ? await nombreDeDni(env, store.company_id, dni).catch(() => null) : null;
    if (ren?.nombre) nombre = titulo(ren.nombre);
    if (nombre.split(' ').length < 2) return `¿Me pasas el nombre completo (con los dos apellidos) de la persona que va a recoger? 🙏`;
    const quien = `*${titulo(nombre)}* (DNI ${dni})`;
    const g = await guiaDeChat(env, chat.id);
    if (!g) {
      // Todavía sin guía: queda anotado y se registra cuando salga
      const nota = `👥 Que recoja: ${titulo(nombre)} · DNI ${dni} (lo pidió la clienta; autorízala con 🛠️ cuando salga la guía)`;
      await env.DB.prepare("UPDATE orders SET notas = TRIM(COALESCE(notas, '') || char(10) || ?), updated_at = ? WHERE id = ?").bind(nota, now(), o.id).run();
      await addEvent(env, o.id, 'nota', nota).catch(() => {});
      await avisoEquipo(env, store, chat, o, `👥 Pedido #${x.number}: que recoja ${titulo(nombre)}`, 'Su guía todavía no sale: cuando salga, autorízala en el chat con 🛠️.', 'otra_persona', `👥 Cuando salga la guía: autoriza a ${titulo(nombre)} (DNI ${dni}) con 🛠️`);
      return `¡Anotado! 🙌 ${quien} podrá recoger tu pedido. Apenas salga tu guía la registramos en Shalom y te confirmo por aquí 💕`;
    }
    return pedirAShalom(env, store, chat, g, { tipo: 'cambiar_contacto', dni, nombre: titulo(nombre) }, `¡Perfecto! 🙌 Ya estoy registrando a ${quien} en Shalom para que pueda recoger tu pedido. En unos minutos te confirmo por aquí 💕`);
  }
  if (caso === 'cambio_agencia') {
    const a = await env.DB.prepare('SELECT * FROM shalom_agencies WHERE id = ?').bind(Number(datos.agencia_id) || 0).first();
    if (!a?.ext_id) return null;
    const sede = armarSede(a.name, a.dist || a.prov, a.dep);
    const g = await guiaDeChat(env, chat.id);
    if (!g) {
      await corregirDatos(env, o, { agencia: a.id }, null).catch((e) => console.error('cambio agencia', e));
      await addEvent(env, o.id, 'nota', `📍 La clienta cambió su agencia por el chat → ${sede} (lo hizo el bot; la guía todavía no salía)`).catch(() => {});
      await resolver(env, store, chat.id, null).catch(() => {});
      return `¡Listo! ✅ Tu pedido irá a la agencia Shalom *${titulo(sede)}*${a.address ? ` (${titulo(a.address)})` : ''} 📍 Apenas salga te mando tu guía por aquí 💕`;
    }
    if (sedeCorta(g.sede || '') === sede) return `Tu pedido ya va a la agencia Shalom *${titulo(sede)}* 😊`;
    return pedirAShalom(env, store, chat, g, { tipo: 'cambio_destino', agencia_id: a.id }, `¡Perfecto! 🙌 Ya estoy pidiendo a Shalom que tu pedido vaya a la agencia *${titulo(sede)}*. En unos minutos te confirmo por aquí 💕`);
  }
  return null;
}

async function pedirAShalom(env, store, chat, g, b, textoOk) {
  const x = shape(g);
  const que = b.tipo === 'cambio_destino' ? 'cambiar la agencia' : `que recoja ${b.nombre} (DNI ${b.dni})`;
  const motivo = b.tipo === 'cambio_destino' ? 'sede' : 'otra_persona';
  if (estadoGestion(g)) return textoOk;
  const cfg = await cfgEfectivo(env, store.company_id);
  const inst = await shpInstanceFor(env, store.company_id).catch(() => null);
  const fallo = async (por) => {
    await addEvent(env, g.id, 'nota', `La clienta pidió ${que}. No se pudo pedir a Shalom solo: ${por}`).catch(() => {});
    await avisoEquipo(env, store, chat, g, `🛠️ Pedido #${x.number}: ${que}`, `Hazlo en el chat con 🛠️ (${por}).`, motivo, `🛠️ Hazlo con 🛠️: ${que} · ${por}`);
    return b.tipo === 'cambio_destino'
      ? '¡Anotado! 🙌 Le paso el cambio de agencia a tu asesora para que lo registre en Shalom y te confirma por aquí 💕'
      : `¡Anotado! 🙌 Le paso los datos a tu asesora para que registre a *${b.nombre}* en Shalom y te confirma por aquí 💕`;
  };
  if (!inst) return fallo('falta conectar Shalom Pro');
  if (!cfg.tel_codigo) return fallo('falta poner el celular del equipo para los códigos en Configuración → Shalom Pro');
  try {
    await iniciarGestion(env, store, g, { ...b, telefono: cfg.tel_codigo }, null);
  } catch (e) {
    return fallo(e.message || 'Shalom no respondió');
  }
  // Se marca que lo pidió el bot: al confirmar el código, el bot le avisa a la clienta
  const row = await env.DB.prepare('SELECT autog FROM orders WHERE id = ?').bind(g.id).first();
  try {
    const p = JSON.parse(row?.autog || '{}');
    p.bot = chat.id;
    await env.DB.prepare('UPDATE orders SET autog = ? WHERE id = ?').bind(JSON.stringify(p), g.id).run();
  } catch {}
  const cel = `${cfg.tel_codigo.slice(0, 3)} ${cfg.tel_codigo.slice(3, 6)} ${cfg.tel_codigo.slice(6)}`;
  await avisoEquipo(env, store, chat, g, `📲 Código de Shalom al ${cel} · pedido #${x.number}`, `Para ${que}. Abre el chat de ${primerNombre(g.nombre) || 'la clienta'} → 🛠️ y escribe el código (dura 10 minutos).`, motivo, `📲 Escribe con 🛠️ el código que Shalom mandó al ${cel} (${que})`);
  return textoOk;
}

// El equipo escribió el código en 🛠️: si lo había pedido el bot, se le confirma a la clienta y se quita el 🆘
export async function trasConfirmar(env, store, o, pendPrev, r, userId) {
  if (!pendPrev?.bot) return;
  const chat = await env.DB.prepare('SELECT * FROM chats WHERE id = ?').bind(pendPrev.bot).first();
  if (!chat) return;
  await resolver(env, store, chat.id, userId).catch(() => {});
  if (!windowOpen(chat)) return;
  const x = shape(o);
  const saldo = Math.max(0, Number(x.total || 0) - Number(x.adelanto || 0));
  let texto;
  if (r.tipo === 'cambio_destino') texto = `¡Listo! ✅ Tu pedido ahora va a la agencia Shalom *${titulo(r.sede)}* 📍 Apenas llegue te avisamos por aquí 💕`;
  else texto = `¡Listo! ✅ *${titulo(r.nombre || 'La persona')}* ya puede recoger tu pedido en la agencia con su DNI 🪪${saldo > 0 ? ` Recuerda que la clave te la pasamos apenas termines de abonar el saldo de S/${saldo} 💕` : ' La clave te la pasamos por aquí cuando tu pedido llegue 💕'}`;
  try {
    const { botSend } = await import('./bot.js');
    await botSend(env, store, chat, { kind: 'text', text: texto }, { flowId: null, node: 'postventa_prov', sender: 'ia', vars: {} });
  } catch (e) {
    console.error('confirmar gestion', e);
  }
}
