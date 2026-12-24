import { meToca } from './reparto.js';
// Control de guías (9 dic 2026, pedido de Jordan): una tabla con cada pedido de provincia agendado (✅) de MIS tiendas,
// por fecha: destino, DNI, nombre, pedido, producto, estado (Registrado = solo tiene el ✅ · Enviado = ya tiene su guía)
// y en qué paso está («se le mandó la plantilla, aún no contesta para mandarle la guía», «en fila», «no se pudo»…).
// Solo lectura: junta lo que ya guardan el pedido, sus eventos, la fila de avisos y los mensajes del chat.
import { tallaTxt } from './cintura.js';
import { now, windowEnd, titulo, sedeCorta, localDay } from './util.js';
import { loadAutos } from './automations.js';

const H = 3600e3;
const TZ = 'America/Lima';
const diaMs = (d) => Date.parse(`${d}T00:00:00-05:00`);
const hm = (t) => new Date(t).toLocaleTimeString('es-PE', { hour: 'numeric', minute: '2-digit', timeZone: TZ });
const cuando = (t) => {
  const hoy = localDay(now(), TZ);
  const d = localDay(t, TZ);
  if (d === hoy) return `hoy ${hm(t)}`;
  if (d === localDay(now() - 864e5, TZ)) return `ayer ${hm(t)}`;
  return `${new Date(t).toLocaleDateString('es-PE', { weekday: 'short', day: 'numeric', timeZone: TZ })} ${hm(t)}`;
};
const horas = (ms) => (ms >= H ? `${Math.floor(ms / H)} h` : `${Math.max(1, Math.round(ms / 60e3))} min`);
const parse = (s) => {
  try {
    return JSON.parse(s || '{}') || {};
  } catch {
    return {};
  }
};
const visto = (st) => (st === 'read' ? ' · ✓✓ lo vio' : st === 'delivered' ? ' · le llegó' : '');
const ENVIADOS = ['enviado', 'en_camino', 'en_agencia', 'falta_abonar', 'recogido', 'no_recogido'];
// Etapa para el tablero por día: sin guía → en camino → en agencia → (falta abonar) → recogido / devuelto
const ETAPA = { enviado: 'camino', en_camino: 'camino', en_agencia: 'agencia', falta_abonar: 'abonar', recogido: 'recogido', no_recogido: 'devuelto' };
const etapaDe = (o) => ETAPA[o.status] || (o.guia ? 'camino' : 'sin_guia');
const RASTREO = { en_agencia: '📦 Ya está en su agencia', falta_abonar: '💰 Recogió · falta abonar', recogido: '✅ Ya recogió', no_recogido: '↩️ No recogió (devuelto)' };

function producto(o) {
  let it = [];
  try {
    it = JSON.parse(o.items || '[]') || [];
  } catch {}
  if (!it.length) return '';
  const n = it.reduce((s, i) => s + (Number(i.cantidad) || 1), 0);
  const prod = it[0].producto || '';
  const det = it.map((i) => [tallaTxt(i), i.color].filter(Boolean).join(' ')).filter(Boolean);
  return `${n} ${prod}`.trim() + (det.length ? ` · ${[...new Set(det)].join(', ')}` : '');
}

// En qué paso está: {txt, tono: ok | espera | mal}
function proceso(o, x) {
  const t = now();
  const fin = x.chat ? windowEnd(x.chat) : 0;
  const abierta = fin > t;
  if (!o.guia) {
    if (o.guia_creando && t - o.guia_creando < 3 * 60e3) return { txt: '⏳ Creando su guía en Shalom…', tono: 'espera' };
    const pv = x.pide;
    if (pv && !(x.chat?.last_inbound_at > pv.created_at)) return { txt: `🙋 Le pedimos que escriba para mandarle su guía (${cuando(pv.created_at)}) · aún no contesta${abierta ? ` · ventana abierta ${horas(fin - t)} más` : ' · ventana cerrada'}`, tono: 'espera' };
    if (pv) return { txt: `👍 Respondió a «escríbeme algo» · ventana abierta${abierta ? ` ${horas(fin - t)} más` : ''}: la guía le sale gratis`, tono: 'ok' };
    return abierta
      ? { txt: `📝 Falta la guía · su ventana está abierta ${horas(fin - t)} más (le sale gratis)`, tono: 'espera' }
      : { txt: '📝 Falta la guía · ventana cerrada: el aviso le saldrá con plantilla', tono: 'espera' };
  }
  // Ya tiene guía: ¿le llegó el aviso?
  const rastreo = RASTREO[o.status] || (o.guia_estado ? `🚚 ${o.guia_estado}` : o.status === 'en_camino' ? '🚚 En camino' : '');
  const av = x.aviso;
  let paso;
  // Guía creada desde Control Total que Shalom no movió en 30 h: quizá no se dejó el paquete o en el mostrador hicieron otra guía
  if (o.guia_ose && ['enviado', 'en_camino'].includes(o.status) && (!o.guia_estado || /origen|registrad/i.test(o.guia_estado)) && t - (o.enviado_at || t) > 30 * 3600e3) {
    return { txt: '⚠️ Shalom no movió esta guía en 30 h: ¿se dejó el paquete? Si en el mostrador le hicieron otra guía, sube la foto de la impresa y se cambia sola', tono: 'mal' };
  }
  if (!av && o.aviso_espera) return { txt: `📦 Guía creada · falta que el paquete salga de Shalom (o que subas la foto de la guía impresa): recién ahí le sale su guía${o.guia_estado ? ` · Shalom: ${o.guia_estado}` : ''}`, tono: 'espera' };
  if (!av) {
    if (x.fila) paso = { txt: `🕐 En fila para avisarle · sale ${cuando(x.fila)}`, tono: 'espera' };
    else if (x.fallo) paso = { txt: `❌ No se le pudo avisar: ${x.fallo.replace(/^No se mandó «[^»]*»:\s*/, '')}`, tono: 'mal' };
    else if (!x.avisoOn) paso = { txt: '⚠️ Aviso «Guía enviada» apagado en esta tienda: no se le mandó nada', tono: 'mal' };
    else paso = { txt: '⚠️ Tiene guía pero no se le mandó el aviso', tono: 'mal' };
  } else {
    const m = av;
    const ex = parse(m.extra);
    if (m.status === 'failed') paso = { txt: `❌ WhatsApp no entregó el aviso${m.error ? `: ${m.error}` : ''}`, tono: 'mal' };
    else if (ex.template) {
      if (o.guia_foto && !o.guia_foto_at) paso = { txt: `📨 Se le envió la plantilla (${cuando(m.created_at)})${visto(m.status)} · aún no contesta para mandarle la foto de su guía`, tono: 'espera' };
      else if (o.guia_foto_at) paso = { txt: `✅ Plantilla + foto de su guía enviadas${visto(x.fotoSt || m.status)}`, tono: 'ok' };
      else paso = { txt: `✅ Aviso enviado con plantilla (${cuando(m.created_at)})${visto(m.status)} · sin foto de guía`, tono: 'ok' };
    } else if (m.type === 'image' || o.guia_foto_at) paso = { txt: `✅ Guía enviada con foto (${cuando(m.created_at)})${visto(m.status)}`, tono: 'ok' };
    else paso = { txt: `✅ Aviso de guía enviado (${cuando(m.created_at)})${visto(m.status)}${o.guia_foto ? '' : ' · sin foto'}`, tono: 'ok' };
  }
  if (rastreo) paso.txt += ` · ${rastreo}`;
  return paso;
}

export async function controlGuias(env, tiendas, q = {}, user = null) {
  const re = /^\d{4}-\d{2}-\d{2}$/;
  const hoy = localDay(now(), TZ);
  // Por defecto la última semana (antes desde el 6 dic: cada día leía más mensajes)
  const semana = localDay(now() - 6 * 864e5, TZ);
  const desde = re.test(q.desde || '') ? q.desde : semana > '2026-12-06' ? semana : '2026-12-06';
  const hasta = re.test(q.hasta || '') ? q.hasta : hoy;
  const ini = diaMs(desde);
  const fin = diaMs(hasta) + 864e5;
  const ids = tiendas.map((s) => s.id);
  if (!ids.length) return { desde, hasta, filas: [], tiendas: [] };
  const ph = ids.map(() => '?').join(', ');
  const t0 = ini - 10 * 864e5; // los pedidos se agendan después de crearse
  const [{ results: ords }, { results: evs }, { results: msgs }, { results: jobs }] = await env.DB.batch([
    env.DB.prepare(
      `SELECT o.id, o.number, o.store_id, o.chat_id, o.nombre, o.dni, o.celular, o.sede, o.ciudad, o.courier, o.items, o.status, o.status_at, o.created_at,
              o.total, o.adelanto, o.guia, o.guia_codigo, o.guia_estado, o.enviado_at, o.guia_foto, o.guia_foto_at, o.guia_creando, o.clave, o.aviso_espera, o.guia_ose,
              c.last_inbound_at, c.referral_at, c.first_reply_at, c.name AS chat_name
         FROM orders o LEFT JOIN chats c ON c.id = o.chat_id
        WHERE o.store_id IN (${ph}) AND o.modo = 'agencia' AND o.created_at > ?
          AND o.status NOT IN ('nuevo', 'por_pagar', 'cancelado', 'rechazado')`
    ).bind(...ids, t0),
    env.DB.prepare(
      `SELECT e.order_id, e.detail, e.created_at FROM order_events e JOIN orders o ON o.id = e.order_id
        WHERE o.store_id IN (${ph}) AND o.modo = 'agencia' AND o.created_at > ?
          AND ((e.kind = 'estado' AND e.detail LIKE '%→ Validado%') OR (e.kind = 'mensaje' AND e.detail LIKE 'No se mandó «Guía enviada»%'))`
    ).bind(...ids, t0),
    env.DB.prepare(
      `SELECT m.chat_id, m.type, m.status, m.error, m.extra, m.created_at FROM messages m
        WHERE m.chat_id IN (SELECT o.chat_id FROM orders o WHERE o.store_id IN (${ph}) AND o.modo = 'agencia' AND o.created_at > ?
                              AND o.chat_id IS NOT NULL AND o.status NOT IN ('nuevo', 'por_pagar', 'cancelado', 'rechazado'))
          AND m.direction = 'out' AND m.created_at > ?
          AND (m.extra LIKE '%"auto":"enviado"%' OR m.extra LIKE '%"auto":"guia_foto"%' OR m.extra LIKE '%"auto":"pide_ventana"%')`
    ).bind(...ids, t0, t0),
    env.DB.prepare(`SELECT order_id, run_at FROM order_jobs WHERE store_id IN (${ph}) AND kind = 'auto:enviado' AND done_at IS NULL AND canceled_at IS NULL`).bind(...ids),
  ]);
  const autos = await Promise.all(tiendas.map((s) => loadAutos(env, s.id).then((a) => [s.id, !!a.find((x) => x.key === 'enviado')?.on])));
  const avisoOn = Object.fromEntries(autos);
  const valid = new Map();
  const fallo = new Map();
  for (const e of evs) {
    if (/Validado/.test(e.detail)) { if (!valid.has(e.order_id) || e.created_at < valid.get(e.order_id)) valid.set(e.order_id, e.created_at); }
    else fallo.set(e.order_id, e.detail);
  }
  const fila = new Map(jobs.map((j) => [j.order_id, j.run_at]));
  // Mensajes por pedido (extra.order) y, si no lo traen, por chat
  const porOrden = new Map();
  for (const m of msgs) {
    const ex = parse(m.extra);
    const k = ex.order || `c${m.chat_id}`;
    const l = porOrden.get(k) || [];
    l.push({ ...m, auto: ex.auto });
    porOrden.set(k, l);
  }
  const nombreT = Object.fromEntries(tiendas.map((s) => [s.id, s]));
  const filas = [];
  for (const o of ords) {
    // Tienda repartida por fecha (Falda Cargo: lo de antes es de Angelo): cada quien ve solo lo suyo
    if (user && !meToca(user, nombreT[o.store_id], o.created_at)) continue;
    const agendado = valid.get(o.id) || o.created_at;
    if (agendado < ini || agendado >= fin) continue;
    const ms = [...(porOrden.get(o.id) || []), ...(porOrden.get(`c${o.chat_id}`) || [])].sort((a, b) => b.created_at - a.created_at);
    const aviso = ms.find((m) => m.auto === 'enviado');
    const foto = ms.find((m) => m.auto === 'guia_foto');
    const pide = ms.find((m) => m.auto === 'pide_ventana' && m.created_at >= agendado);
    const chat = o.chat_id ? { last_inbound_at: o.last_inbound_at, referral_at: o.referral_at, first_reply_at: o.first_reply_at } : null;
    const p = proceso(o, { chat, aviso, fotoSt: foto?.status, pide, fila: fila.get(o.id), fallo: fallo.get(o.id), avisoOn: avisoOn[o.store_id] });
    filas.push({
      id: o.id, number: o.number, store_id: o.store_id, tienda: nombreT[o.store_id]?.name || '', color: nombreT[o.store_id]?.color || '',
      chat_id: o.chat_id, agendado, enviado_at: o.enviado_at || null,
      nombre: titulo(o.nombre || o.chat_name || ''), dni: o.dni || '', celular: o.celular || '',
      destino: titulo(sedeCorta(o.sede || '')) || titulo(o.ciudad || ''), courier: o.courier === 'olva' ? 'Olva' : 'Shalom',
      producto: producto(o), estado: o.guia || ENVIADOS.includes(o.status) ? 'enviado' : 'registrado',
      guia: o.guia || '', guia_codigo: o.guia_codigo || '', status: o.status, proceso: p.txt, tono: p.tono,
      etapa: etapaDe(o), total: o.total || 0, adelanto: o.adelanto || 0,
      saldo: ['recogido', 'no_recogido'].includes(o.status) ? 0 : Math.max(0, (o.total || 0) - (o.adelanto || 0)),
      dias_sin_guia: o.guia ? 0 : Math.floor((now() - agendado) / 864e5),
    });
  }
  filas.sort((a, b) => b.agendado - a.agendado);
  const res = { total: filas.length, registrados: filas.filter((f) => f.estado === 'registrado').length };
  res.enviados = res.total - res.registrados;
  res.sin_aviso = filas.filter((f) => f.estado === 'enviado' && f.tono === 'mal').length;
  res.esperan = filas.filter((f) => f.estado === 'enviado' && f.tono === 'espera').length;
  return { desde, hasta, filas, resumen: res, tiendas: tiendas.map((s) => ({ id: s.id, name: s.name, color: s.color })) };
}
