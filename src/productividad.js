// ⏱ Mi equipo (29 dic 2026, pedido de Jordan): ver por ACCIONES dentro de Control Total cuándo trabaja cada persona
// (asesoras y almacén) y dónde hay tiempos muertos. Solo lo ve el dueño de la empresa (o el admin).
// Acción = algo que hizo en la app: mandar un mensaje, abrir un chat, marcar una llamada, poner una etiqueta, cambiar
// un pedido, pasar un QR, imprimir etiquetas. «Latido» = la app abierta y la persona movió el mouse o tocó la pantalla
// (no es acción: solo dice que estaba frente a la laptop). Abrir un chat y hacer algo en ESE chat hasta 20 min después
// cuenta como «en un chat» (atendiendo o llamando), no como tiempo muerto.
import { Hono } from 'hono';
import { now, fail, localDay, tzOffset } from './util.js';
import { requireUser, loadAccess } from './auth.js';
import { recordar } from './dbwrap.js';

const r = new Hono();
const TZ = 'America/Lima';
const UMBRAL = 5 * 60e3; // menos de 5 min sin acción no cuenta como tiempo muerto
const EN_CHAT = 20 * 60e3; // abrió un chat y actuó en él dentro de 20 min = estaba atendiendo o llamando
const body = async (c) => {
  try {
    return await c.req.json();
  } catch {
    return {};
  }
};

// Guarda una acción. Nunca rompe lo que se estaba haciendo.
export async function anotar(env, userId, kind, x = {}) {
  if (!userId) return;
  try {
    await env.DB.prepare('INSERT INTO actividad (user_id, store_id, chat_id, kind, n, at) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(userId, x.store_id || null, x.chat_id || null, kind, x.n || null, now()).run();
  } catch {}
}
export function anotarLuego(c, userId, kind, x) {
  const p = anotar(c.env, userId, kind, x);
  try {
    c.executionCtx.waitUntil(p);
  } catch {}
}

function inicioDia(dia) {
  const [y, m, d] = dia.split('-').map(Number);
  const g = Date.UTC(y, m - 1, d, 12);
  return Date.UTC(y, m - 1, d) - tzOffset(g, TZ);
}
const aHora = (t0, hhmm) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || ''));
  return m ? t0 + (Number(m[1]) * 60 + Number(m[2])) * 60e3 : null;
};

// Horarios por persona: platform_settings 'horarios:{empresa}' = {userId: {entra, sale, descansos:[{nombre, de, a}]}}
async function leerHorarios(env, companyId) {
  const row = await env.DB.prepare('SELECT value FROM platform_settings WHERE key = ?').bind(`horarios:${companyId}`).first().catch(() => null);
  try {
    return JSON.parse(row?.value || '{}') || {};
  } catch {
    return {};
  }
}
async function guardarHorarios(env, companyId, val) {
  await env.DB.prepare("INSERT INTO platform_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
    .bind(`horarios:${companyId}`, JSON.stringify(val), now()).run();
}

// Empresas donde quien entra es dueño (o todas sus empresas si es admin)
async function misEmpresas(c) {
  const u = await requireUser(c);
  const { companies, stores } = await loadAccess(c);
  const cos = companies.filter((x) => x.role === 'dueno' || u.is_admin);
  if (!cos.length) fail(403, 'Solo el dueño puede ver esto.');
  return { u, cos, stores };
}

const ETIQ = {
  msg: 'Mandó un mensaje', abre: 'Abrió un chat', call: 'Marcó una llamada', label: 'Puso una etiqueta',
  pedido: 'Cambió un pedido', empaca: 'Pasó un QR', imprime: 'Imprimió etiquetas', desp: 'Marcó en despacho', entra: 'Abrió la app',
};

async function eventosDe(env, ids, storeIds, t0, t1) {
  const ph = ids.map(() => '?').join(',');
  const sp = storeIds.length ? storeIds.map(() => '?').join(',') : 'NULL';
  const db = env.DB;
  const [act, msg, calls, labs, evs, desp] = await Promise.all([
    db.prepare(`SELECT user_id, kind, store_id, chat_id, n, at FROM actividad WHERE user_id IN (${ph}) AND at >= ? AND at < ? ORDER BY at`).bind(...ids, t0, t1).all(),
    db.prepare(`SELECT user_id, store_id, chat_id, created_at AS at FROM messages WHERE store_id IN (${sp}) AND created_at >= ? AND created_at < ? AND user_id IN (${ph}) AND direction = 'out'`).bind(...storeIds, t0, t1, ...ids).all(),
    db.prepare(`SELECT user_id, store_id, chat_id, created_at AS at FROM calls WHERE user_id IN (${ph}) AND created_at >= ? AND created_at < ?`).bind(...ids, t0, t1).all(),
    db.prepare(`SELECT cl.user_id, l.store_id, cl.chat_id, cl.created_at AS at, l.name FROM chat_labels cl JOIN labels l ON l.id = cl.label_id
      WHERE cl.user_id IN (${ph}) AND cl.created_at >= ? AND cl.created_at < ?`).bind(...ids, t0, t1).all(),
    db.prepare(`SELECT e.user_id, o.store_id, o.chat_id, e.created_at AS at FROM order_events e JOIN orders o ON o.id = e.order_id
      WHERE e.user_id IN (${ph}) AND e.created_at >= ? AND e.created_at < ?`).bind(...ids, t0, t1).all(),
    db.prepare(`SELECT desp_by AS user_id, store_id, chat_id, desp_at AS at FROM orders WHERE store_id IN (${sp}) AND desp_by IN (${ph}) AND desp_at >= ? AND desp_at < ?`)
      .bind(...storeIds, ...ids, t0, t1).all(),
  ]);
  const ev = [];
  for (const x of act.results) ev.push({ u: x.user_id, k: x.kind, s: x.store_id, c: x.chat_id, n: x.n, t: x.at });
  for (const x of msg.results) ev.push({ u: x.user_id, k: 'msg', s: x.store_id, c: x.chat_id, t: x.at });
  for (const x of calls.results) ev.push({ u: x.user_id, k: 'call', s: x.store_id, c: x.chat_id, t: x.at });
  for (const x of labs.results) ev.push({ u: x.user_id, k: 'label', s: x.store_id, c: x.chat_id, t: x.at, x: x.name });
  for (const x of evs.results) ev.push({ u: x.user_id, k: 'pedido', s: x.store_id, c: x.chat_id, t: x.at });
  // Despacho: la marca guardada en el pedido solo sirve si no hay ya un «Pasó un QR» de ese momento (los viejos)
  for (const x of desp.results) ev.push({ u: x.user_id, k: 'desp', s: x.store_id, c: x.chat_id, t: x.at });
  ev.sort((a, b) => a.t - b.t);
  return ev;
}

// Arma el día de una persona: horario, primera acción, tiempos muertos, conteos
export function analizar(evs, h, t0, ahora) {
  const acc = evs.filter((e) => e.k !== 'latido');
  const lat = evs.filter((e) => e.k === 'latido').map((e) => e.t);
  const conteo = {};
  for (const e of acc) conteo[e.k] = (conteo[e.k] || 0) + 1;
  const ini = aHora(t0, h?.entra);
  const fin = aHora(t0, h?.sale);
  const descansos = (h?.descansos || []).map((d) => ({ nombre: d.nombre || 'Descanso', de: aHora(t0, d.de), a: aHora(t0, d.a) })).filter((d) => d.de && d.a && d.a > d.de);
  const primera = acc[0]?.t || null;
  const ultima = acc[acc.length - 1]?.t || null;
  const presencia = lat[0] || null;
  const primerMsg = acc.find((e) => e.k === 'msg')?.t || null;
  // Ventana a revisar: su horario; sin horario, de su primera a su última acción
  const desde = ini || primera;
  let hasta = fin || ultima;
  if (hasta && ahora < hasta) hasta = ahora;
  const huecos = [];
  let muerto = 0;
  let enChat = 0;
  const quitaDescanso = (a, b) => {
    let m = b - a;
    for (const d of descansos) m -= Math.max(0, Math.min(b, d.a) - Math.max(a, d.de));
    return Math.max(0, m);
  };
  if (desde && hasta && hasta > desde) {
    const pts = acc.filter((e) => e.t >= desde && e.t <= hasta);
    const marcas = [{ t: desde, k: 'inicio' }, ...pts, { t: hasta, k: 'fin' }];
    for (let i = 1; i < marcas.length; i++) {
      const a = marcas[i - 1];
      const b = marcas[i];
      const min = quitaDescanso(a.t, b.t);
      if (min < UMBRAL) continue;
      const vio = lat.filter((t) => t > a.t && t < b.t).length; // minutos con la app abierta y moviendo el mouse
      let tipo = 'muerto';
      if (a.k === 'abre' && b.c && b.c === a.c && b.t - a.t <= EN_CHAT) tipo = 'chat';
      if (a.k === 'inicio' && !pts.length && ahora < (fin || hasta)) tipo = 'muerto';
      if (tipo === 'chat') enChat += min;
      else muerto += min;
      huecos.push({ de: a.t, a: b.t, min: Math.round(min / 60e3), tipo, inicio: a.k === 'inicio', final: b.k === 'fin', antes: ETIQ[a.k] || '', despues: ETIQ[b.k] || '', app: vio });
    }
  }
  const total = desde && hasta && hasta > desde ? quitaDescanso(desde, hasta) : 0;
  // Acciones por hora (local)
  const porHora = {};
  for (const e of acc) {
    const hh = Math.floor((e.t - t0) / 3600e3);
    porHora[hh] = (porHora[hh] || 0) + 1;
  }
  // Ritmo de QR: tiempo entre un paquete y el siguiente (solo saltos menores a 10 min)
  const qrs = acc.filter((e) => e.k === 'empaca').map((e) => e.t);
  const saltos = [];
  for (let i = 1; i < qrs.length; i++) if (qrs[i] - qrs[i - 1] < 10 * 60e3) saltos.push(qrs[i] - qrs[i - 1]);
  saltos.sort((a, b) => a - b);
  return {
    horario: h || null, descansos, desde, hasta, primera, ultima, presencia, primer_msg: primerMsg,
    tarde: ini && primera ? Math.round((primera - ini) / 60e3) : null,
    se_fue: fin && ultima && ahora > fin ? Math.round((fin - ultima) / 60e3) : null,
    total_min: Math.round(total / 60e3), muerto_min: Math.round(muerto / 60e3), chat_min: Math.round(enChat / 60e3),
    activo_min: Math.max(0, Math.round((total - muerto - enChat) / 60e3)),
    huecos, conteo, por_hora: porHora, acciones: acc.length,
    qr_seg: saltos.length ? Math.round(saltos[Math.floor(saltos.length / 2)] / 1000) : null,
    linea: acc.map((e) => ({ t: e.t, k: e.k })),
  };
}

r.post('/me/latido', async (c) => {
  const u = await requireUser(c);
  const b = await body(c);
  // Uno por minuto basta
  const ult = await c.env.DB.prepare("SELECT at FROM actividad WHERE user_id = ? AND kind = 'latido' ORDER BY id DESC LIMIT 1").bind(u.id).first().catch(() => null);
  if (!ult || now() - ult.at > 50e3) await anotar(c.env, u.id, 'latido', { store_id: Number(b.store_id) || null });
  return c.json({ ok: true });
});

r.get('/equipo/horarios', async (c) => {
  const { cos } = await misEmpresas(c);
  const out = {};
  for (const co of cos) out[co.id] = await leerHorarios(c.env, co.id);
  return c.json({ horarios: out });
});
r.put('/equipo/horarios', async (c) => {
  const { cos } = await misEmpresas(c);
  const b = await body(c);
  const co = cos.find((x) => x.id === Number(b.company_id)) || cos[0];
  const hh = /^\d{1,2}:\d{2}$/;
  const val = await leerHorarios(c.env, co.id);
  const uid = String(Number(b.user_id) || '');
  if (!uid) fail(400, 'Falta la persona.');
  if (b.borrar) delete val[uid];
  else {
    if (!hh.test(b.entra || '') || !hh.test(b.sale || '')) fail(400, 'Escribe la hora de entrada y de salida (ej. 07:00 y 15:00).');
    const descansos = (Array.isArray(b.descansos) ? b.descansos : []).filter((d) => hh.test(d.de || '') && hh.test(d.a || '')).slice(0, 4)
      .map((d) => ({ nombre: String(d.nombre || 'Descanso').slice(0, 30), de: d.de, a: d.a }));
    val[uid] = { entra: b.entra, sale: b.sale, descansos, dias: Array.isArray(b.dias) ? b.dias.filter((x) => x >= 0 && x <= 6) : [1, 2, 3, 4, 5, 6] };
  }
  await guardarHorarios(c.env, co.id, val);
  return c.json({ ok: true, horarios: val });
});

r.get('/equipo/productividad', async (c) => {
  const { u, cos, stores } = await misEmpresas(c);
  const dia = /^\d{4}-\d{2}-\d{2}$/.test(c.req.query('dia') || '') ? c.req.query('dia') : localDay(now(), TZ);
  const t0 = inicioDia(dia);
  const t1 = t0 + 864e5;
  const coIds = cos.map((x) => x.id);
  const ph = coIds.map(() => '?').join(',');
  const { results: miembros } = await c.env.DB.prepare(
    `SELECT m.user_id, m.company_id, m.role, us.name, us.email FROM memberships m JOIN users us ON us.id = m.user_id WHERE m.company_id IN (${ph}) ORDER BY us.name`
  ).bind(...coIds).all();
  // El equipo: todos menos el dueño que mira (si quiere verse, que entre otro)
  const gente = [];
  const vistos = new Set();
  for (const m of miembros) {
    if (vistos.has(m.user_id) || m.user_id === u.id) continue;
    vistos.add(m.user_id);
    gente.push(m);
  }
  const storeIds = stores.filter((s) => coIds.includes(s.company_id)).map((s) => s.id);
  const ev = gente.length ? await recordar(`prod:${u.id}:${dia}`, 45, () => eventosDe(c.env, gente.map((g) => g.user_id), storeIds, t0, t1)) : [];
  const hor = {};
  for (const co of cos) hor[co.id] = await leerHorarios(c.env, co.id);
  const ahora = now();
  const wd = new Date(t0 + 12 * 3600e3).getUTCDay();
  const ROL = { asesora: 'Asesora', despacho: 'Despacho', despacho_prov: 'Despacho provincia', tienda: 'Dueño de tienda', dueno: 'Dueño' };
  const personas = gente.map((g) => {
    const h = hor[g.company_id]?.[String(g.user_id)] || null;
    const trabaja = !h || !h.dias || h.dias.includes(wd);
    const a = analizar(ev.filter((e) => e.u === g.user_id), trabaja ? h : null, t0, ahora);
    return { user_id: g.user_id, company_id: g.company_id, nombre: g.name || g.email, rol: ROL[g.role] || g.role, libre: !trabaja, ...a };
  }).filter((p) => p.acciones || p.horario);
  // Lima: a qué hora quedó todo empacado (para que la ruta salga 11–12)
  let lima = null;
  if (storeIds.length) {
    const sp = storeIds.map(() => '?').join(',');
    const l = await c.env.DB.prepare(`SELECT COUNT(*) n, MIN(desp_at) desde, MAX(desp_at) hasta FROM orders WHERE store_id IN (${sp}) AND modo = 'lima' AND desp = 'salio' AND desp_at >= ? AND desp_at < ?`)
      .bind(...storeIds, t0, t1).first().catch(() => null);
    const m = await c.env.DB.prepare(`SELECT COUNT(*) n, MIN(v.created_at) desde, MAX(v.created_at) hasta FROM moto_viajes v WHERE v.store_id IN (${sp}) AND v.dia = ?`)
      .bind(...storeIds, dia).first().catch(() => null);
    lima = { empacados: l?.n || 0, primero: l?.desde || null, ultimo: l?.hasta || null, motos: m?.n || 0, moto_primero: m?.desde || null, moto_ultimo: m?.hasta || null };
  }
  return c.json({ dia, t0, ahora, personas, lima, empresas: cos.map((x) => ({ id: x.id, name: x.name })) });
});

export default r;
