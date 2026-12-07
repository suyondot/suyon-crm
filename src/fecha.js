// Entrega en un día que elige la clienta (pedido de Jordan, Salvia 2 dic 2026):
// «lo quiero para el sábado» → la IA pregunta la fecha exacta, la guarda en bot_vars.fecha_entrega (AAAA-MM-DD)
// y el sistema le escribe cada día a las 11 a.m. hasta la víspera (solo si la ventana de WhatsApp sigue abierta,
// así sale gratis y no se le insiste si ya no contesta). La víspera le pide confirmar.
import { now, clip, localParts, localDay, tzOffset, windowOpen } from './util.js';

const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const DIAS3 = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const DIA_MS = 864e5;
const HORA_REC = 11; // a las 11 a.m. de la tienda
const MAX_DIAS = 45;

const partes = (f) => {
  const [y, m, d] = String(f).split('-').map(Number);
  return { y, m, d, dow: new Date(Date.UTC(y, m - 1, d)).getUTCDay() };
};
const sumar = (f, n) => new Date(Date.UTC(...(({ y, m, d }) => [y, m - 1, d + n])(partes(f)))).toISOString().slice(0, 10);
const diasEntre = (a, b) => Math.round((Date.UTC(...(({ y, m, d }) => [y, m - 1, d])(partes(b))) - Date.UTC(...(({ y, m, d }) => [y, m - 1, d])(partes(a)))) / DIA_MS);

// «el sábado 5 de diciembre»
export function diaTexto(f) {
  const p = partes(f);
  return `el ${DIAS[p.dow]} ${p.d} de ${MESES[p.m - 1]}`;
}
// «sábado 5»
const diaCorto = (f) => {
  const p = partes(f);
  return `${DIAS[p.dow]} ${p.d}`;
};

// Fecha válida: AAAA-MM-DD, desde hoy hasta 45 días; domingo solo si la tienda entrega domingos
export function fechaValida(v, tz, settings = {}) {
  const f = String(v || '').trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!f) return null;
  const s = `${f[1]}-${f[2].padStart(2, '0')}-${f[3].padStart(2, '0')}`;
  const p = partes(s);
  if (!(p.m >= 1 && p.m <= 12 && p.d >= 1 && p.d <= 31) || sumar(s, 0) !== s) return null;
  const hoy = localDay(now(), tz);
  const n = diasEntre(hoy, s);
  if (n < 0 || n > MAX_DIAS) return null;
  if (p.dow === 0 && !settings.entrega_dom) return null;
  return s;
}

// Para la IA: los próximos días con su fecha, así «el sábado» o «el 24» se vuelve una fecha exacta sin errores
export function proximosDias(tz, n = 14) {
  const hoy = localDay(now(), tz);
  return Array.from({ length: n }, (_, i) => {
    const f = sumar(hoy, i);
    const p = partes(f);
    return `${i === 0 ? 'hoy ' : i === 1 ? 'mañana ' : ''}${DIAS3[p.dow]} ${p.d} ${MESES[p.m - 1].slice(0, 3)} = ${f}`;
  }).join(' · ');
}

// El día que la clienta dice en un mensaje («lo recojo el sábado», «mañana paso», «pasado mañana», «el 12»).
// Devuelve AAAA-MM-DD (hoy a 21 días) o null. Sin texto de día claro → null (mejor no adivinar).
const SEM = { domingo: 0, lunes: 1, martes: 2, miercoles: 3, jueves: 4, viernes: 5, sabado: 6 };
export function fechaDicha(texto, tz) {
  const t = String(texto || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const hoy = localDay(now(), tz);
  if (/\bpasado\s+manana\b/.test(t)) return sumar(hoy, 2);
  // «mañana» = el día siguiente; «en la mañana / por la mañana» = parte del día (no cuenta)
  if (/(^|[^a-z])manana\b/.test(t) && !/\b(la|esta|en la|por la|de la)\s+manana\b/.test(t)) return sumar(hoy, 1);
  if (/\b(hoy|ahorita|ahora mismo|en un rato)\b/.test(t)) return hoy;
  const w = t.match(/\b(domingo|lunes|martes|miercoles|jueves|viernes|sabado)\b/);
  if (w) {
    const dow = partes(hoy).dow;
    return sumar(hoy, (SEM[w[1]] - dow + 7) % 7);
  }
  const n = t.match(/\b(?:el|para el|dia)\s+(\d{1,2})\b(?!\s*(?:soles|s\/|lucas|prendas|unidades))/);
  if (n) {
    const d = Number(n[1]);
    const p = partes(hoy);
    if (d >= 1 && d <= 31) {
      for (let i = 0; i <= 21; i++) if (partes(sumar(hoy, i)).d === d) return sumar(hoy, i);
    }
    void p;
  }
  return null;
}
export { sumar as sumarDias };

// Hora UTC de las 11 a.m. (hora de la tienda) del día f
function a11(f, tz) {
  const p = partes(f);
  const guess = Date.UTC(p.y, p.m - 1, p.d, HORA_REC);
  return guess - tzOffset(guess, tz);
}

// Programa los recordatorios (uno por día, hasta la víspera). Si cambia la fecha, se reemplazan.
export async function programarFecha(env, store, chat, fecha) {
  const tz = store.timezone || 'America/Lima';
  await env.DB.prepare("UPDATE bot_jobs SET canceled_at = ? WHERE chat_id = ? AND kind = 'fecha_rec' AND done_at IS NULL AND canceled_at IS NULL").bind(now(), chat.id).run();
  if (!fecha) return 0;
  const hoy = localDay(now(), tz);
  const stmts = [];
  for (let i = 1; i < diasEntre(hoy, fecha); i++) {
    const t = a11(sumar(hoy, i), tz);
    if (t <= now()) continue;
    stmts.push(
      env.DB.prepare(`INSERT INTO bot_jobs (store_id, chat_id, flow_id, kind, node_id, run_at, created_at) VALUES (?, ?, ?, 'fecha_rec', ?, ?, ?)`)
        .bind(store.id, chat.id, chat.bot_flow_id || null, fecha, t, now())
    );
  }
  if (stmts.length) await env.DB.batch(stmts);
  return stmts.length;
}

// Pedido en curso del chat (para saber si ya está agendado)
async function pedidoDe(env, chatId) {
  return env.DB.prepare(
    "SELECT id, number, modo, status, entrega FROM orders WHERE chat_id = ? AND status NOT IN ('cancelado','rechazado','entregado','recogido','no_recogido') AND created_at > ? ORDER BY id DESC LIMIT 1"
  ).bind(chatId, now() - 30 * DIA_MS).first();
}

// Cada día a las 11 a.m.: un mensajito (sin molestar). La víspera: le pide confirmar.
export async function fechaRecordar(env, j) {
  const { botSend, loadSettings, notify, addLabel, esDistritoLima } = await import('./bot.js');
  const store = await env.DB.prepare('SELECT * FROM stores WHERE id = ?').bind(j.store_id).first();
  const chat = await env.DB.prepare('SELECT * FROM chats WHERE id = ?').bind(j.chat_id).first();
  if (!store || !chat) return;
  const sim = !!chat.sim;
  const settings = await loadSettings(env, store.id);
  if (!sim && (!settings.bot_on || store.status !== 'activo')) return;
  let vars = {};
  try {
    vars = JSON.parse(chat.bot_vars || '{}') || {};
  } catch {}
  const fecha = j.node_id;
  if (vars.fecha_entrega !== fecha || vars.__no) return; // cambió de fecha o dijo que no
  const tz = store.timezone || 'America/Lima';
  const hoy = localDay(now(), tz);
  const falta = diasEntre(hoy, fecha);
  if (falta < 1) return;
  const vispera = falta === 1;
  const o = await pedidoDe(env, chat.id);
  const lima = o ? o.modo !== 'agencia' : !vars.sede_shalom && (esDistritoLima(vars.distrito || '') || /\blima\b/i.test(vars.destino || ''));
  const nombre = String(vars.nombre || chat.name || chat.profile_name || '').trim().split(/\s+/)[0] || '';
  const hola = nombre ? `¡Hola, ${nombre}!` : '¡Hola!';
  // Lo último del chat: si escribió hace poco, no se le manda el mensajito del día (ya están conversando)
  const last = await env.DB.prepare("SELECT direction, sender, created_at FROM messages WHERE chat_id = ? AND sender != 'sys' ORDER BY id DESC LIMIT 1").bind(chat.id).first();
  const reciente = last && now() - last.created_at < 18 * 3600e3;
  if (!vispera) {
    // Días intermedios: solo si todavía no está agendado, el bot la atiende y no conversaron hace poco
    if (o || chat.bot_paused || reciente) return;
    const text = `${hola} 😊 Sigo separándote tu pedido para ${diaTexto(fecha)} 🛍️💕\n\nCuando puedas, confírmame tus datos y te lo dejo agendado${lima ? ' 🛵' : ' 📦'}`;
    await botSend(env, store, chat, { kind: 'text', text }, { flowId: chat.bot_flow_id, node: 'fecha', sender: 'ia', vars });
    return;
  }
  // Víspera: si el equipo le escribió hace poco, ya la están atendiendo
  if (reciente && ['ase', 'cel'].includes(last.sender)) return;
  // Ya agendada: el bot no le escribe (lo coordina el equipo); solo se avisa al equipo
  if (o && !['nuevo', 'por_pagar'].includes(o.status)) {
    if (!sim) await notify(env, store.id, { kind: 'aviso', chatId: chat.id, title: `${chat.name || chat.profile_name || '+' + chat.wa_id}: entrega mañana ${diaCorto(fecha)}`, body: `Pedido #${o.number}. Confírmale la entrega tú (el bot ya no le escribe porque está agendada).` });
    return;
  }
  const horario = String(settings.entrega_horario || 'entre 2 y 8 p.m.').replace(/\.+$/, '');
  const text = o
    ? lima
      ? `${hola} 👋 Mañana ${diaCorto(fecha)} te llevamos tu pedido 🛵 ${horario}.\n\n¿Sigue en pie? Confírmame con un *SÍ* 💕`
      : `${hola} 👋 Mañana ${diaCorto(fecha)} enviamos tu pedido a tu agencia Shalom 📦\n\n¿Sigue en pie? Confírmame con un *SÍ* 💕`
    : `${hola} 👋 Mañana ${diaCorto(fecha)} es el día que me dijiste para tu pedido 🛍️\n\n¿Te lo agendo? Confírmame tus datos y ${lima ? 'te lo llevamos 🛵' : 'te lo enviamos 📦'}💕`;
  const r = windowOpen(chat) || sim ? await botSend(env, store, chat, { kind: 'text', text }, { flowId: chat.bot_flow_id, node: 'fecha', sender: 'ia', vars }) : { ok: false, reason: 'ventana' };
  const quien = chat.name || chat.profile_name || '+' + chat.wa_id;
  if (r.ok) {
    if (o && !sim) await notify(env, store.id, { kind: 'aviso', chatId: chat.id, title: `${quien}: entrega mañana ${diaCorto(fecha)}`, body: `Pedido #${o.number}. Se le pidió confirmar con un SÍ.` });
    return;
  }
  // Ventana cerrada: WhatsApp no deja escribirle gratis → que el equipo la llame
  if (!sim) {
    if (lima && !o) await addLabel(env, store.id, chat.id, 'LIMA PENDIENTE').catch(() => {});
    await notify(env, store.id, { kind: 'aviso', chatId: chat.id, title: `${quien}: quería su pedido para mañana ${diaCorto(fecha)}`, body: clip(`No se le pudo escribir (pasaron más de 24 h desde su último mensaje). Llámala para confirmar${o ? ` el pedido #${o.number}` : ''}.`, 300) });
  }
}
