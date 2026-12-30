// API de Envíos (provincia: Shalom / Olva)
import { recordar } from './dbwrap.js';
import { Hono } from 'hono';
import { anthropicKeyFor } from './billetera.js';
import { now, fail, localDay } from './util.js';
import { storeFor, requireUser, loadAccess } from './auth.js';
import { getOrder, addEvent, shape } from './orders.js';
import { setOrderStatus, loadAutos, soltarAvisoGuia, queueAuto } from './automations.js';
import { trackOrder } from './rastreo.js';
import { listaCobranzas } from './cobranza.js';
import { repartoDe, filtrarReparto } from './reparto.js';
import { controlGuias } from './control-guias.js';
import { misTiendas } from './api-reportes.js';
import { guardarFotoGuia, mandarFotoGuia } from './guias.js';
import { windowOpen, titulo } from './util.js';
import { agenciaDe, puedePasarAereo, pasarAereo, porCrear, crearGuias, cfgEfectivo, claveDelDia, filaCrear, nombreDeDni, cuantasCoinciden, corregirDatos, pedidoParaGuia, agenciaCorta, buscarAgenciasFlex, dniParecidos, numerosDelChat } from './crearguias.js';
import { shpInstanceFor, shpKeyFor, shpCall, shpFile } from './shalompro.js';
import { leerBoleta, cruzarOlva } from './olva-boleta.js';
import { planillaKey, scriptSheet, asignarPedido } from './planilla-sheet.js';
import { guardarPend, resolverPend, marcarPend, listaPend } from './guias-pend.js';
import { anotarLuego } from './productividad.js';
import { tableroProv, empacar, quitarEmpacados, paraRegistrar } from './empaque-prov.js';
import { loteLima, tasaMotos, listaMotos, guardarMoto, asignarMoto, quitarMoto, marcarResultado, empaqueLima, buscarLima, impresasLima, retornoQR, porRetornar } from './motorizados.js';
import { listaRecup, recupManual, avisarLlamada } from './recuperar.js';
import { buscarDespacho, listarDespacho, porImprimir, prepararEtiquetas, pedidoPorQR, marcarDespacho, diasDespacho, listaFotos, guardarFoto } from './despacho.js';
import { envCfg, cleanEnvCfg, saveEnvCfg, addForms, crossGuide, linkGuide, candidatosGuia, readGuides, findPicked, importArtifact, compact, ENVIO_COLS } from './envios.js';

const r = new Hono();
const body = async (c) => {
  try {
    return await c.req.json();
  } catch {
    return {};
  }
};
const bump = (env, id) => env.DB.prepare('UPDATE stores SET rev = rev + 1 WHERE id = ?').bind(id).run();

// Las guías llegan en manada (de todas las tiendas juntas): si no es de esta tienda, se busca en las demás tiendas
// de la misma empresa a las que tiene acceso quien sube la foto
// Grupo de guías (8 dic, Jordan + Angelo): empresas que suben sus guías juntas. Las guías se cruzan con las tiendas de
// todas las empresas del grupo (nunca tiendas de alumnos: ia_ajena), pero cada quien ve sus propias cobranzas.
async function grupoDe(env, companyId) {
  const row = await env.DB.prepare("SELECT value FROM platform_settings WHERE key = 'grupo_guias'").first();
  let g = [];
  try {
    g = (JSON.parse(row?.value || '{}').companies || []).map(Number);
  } catch {}
  return g.includes(Number(companyId)) ? g : [];
}

// Tiendas donde se busca a quién es una guía: la actual, las demás que ve la persona y las del grupo de guías
async function guiaStores(c, st) {
  const { stores } = await loadAccess(c);
  const vis = stores.filter((x) => x.id !== st.id && !x.company_blocked);
  const out = [st, ...vis.filter((x) => x.company_id === st.company_id), ...vis.filter((x) => x.company_id !== st.company_id)];
  const g = await grupoDe(c.env, st.company_id);
  if (g.length) {
    const ids = out.map((x) => x.id);
    const { results } = await c.env.DB.prepare(
      `SELECT * FROM stores WHERE company_id IN (${g.map(() => '?').join(',')}) AND COALESCE(ia_ajena, 0) = 0 AND id NOT IN (${ids.map(() => '?').join(',')})`
    ).bind(...g, ...ids).all();
    out.push(...results.map((x) => ({ ...x, extra: true })));
  }
  return out;
}

// 🔎 (26 dic, Jordan) La clienta no está en esta tienda: ¿en cuál está? Busca en sus demás tiendas y en las del grupo de
// guías. De las tiendas que esta cuenta no puede abrir solo se dice el nombre de la tienda, no los datos de la clienta.
r.get('/stores/:id/buscar-otras', async (c) => {
  const st = await storeFor(c, c.req.param('id'));
  const q = String(c.req.query('q') || '').slice(0, 80);
  const plano = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const digits = q.replace(/\D/g, '');
  const words = plano(q).replace(/[%_]/g, '').split(/\s+/).filter((w) => w.length >= 2 && !/^\d+$/.test(w)).slice(0, 5);
  if (digits.length < 6 && !words.some((w) => w.length >= 3)) return c.json({ otras: [] });
  const stores = (await guiaStores(c, st)).filter((x) => x.id !== st.id);
  if (!stores.length) return c.json({ otras: [] });
  const inS = stores.map((x) => Number(x.id)).join(',');
  const wild = (w) => `%${w.replace(/[aeioun]/g, '_')}%`;
  const cond = (cols, nombres) => {
    const w = [], v = [];
    if (digits.length >= 6) w.push(`(${cols.map((k) => `${k} LIKE ?`).join(' OR ')})`), v.push(...cols.map(() => `%${digits}%`));
    for (const x of words) w.push(`(${nombres.map((k) => `${k} LIKE ?`).join(' OR ')})`), v.push(...nombres.map(() => wild(x)));
    return [w.join(' AND '), v];
  };
  const [w1, v1] = cond(['wa_id'], ['name', 'profile_name']);
  const [w2, v2] = cond(['o.celular', 'o.dni'], ['o.nombre']);
  const [a, b] = await c.env.DB.batch([
    c.env.DB.prepare(`SELECT id, store_id, COALESCE(name, profile_name, wa_id) AS nombre, COALESCE(name, '') || ' ' || COALESCE(profile_name, '') AS txt, COALESCE(last_msg_at, created_at) AS t FROM chats WHERE store_id IN (${inS}) AND sim = 0 AND ${w1} ORDER BY t DESC LIMIT 60`).bind(...v1),
    c.env.DB.prepare(`SELECT ch.id, ch.store_id, o.nombre, o.nombre AS txt, COALESCE(ch.last_msg_at, ch.created_at) AS t FROM orders o JOIN chats ch ON ch.id = o.chat_id WHERE o.store_id IN (${inS}) AND ${w2} ORDER BY o.id DESC LIMIT 60`).bind(...v2),
  ]);
  const by = new Map(stores.map((x) => [x.id, x]));
  const seen = new Set();
  const otras = [];
  for (const x of [...b.results, ...a.results].sort((m, n) => n.t - m.t)) {
    const s2 = by.get(x.store_id);
    if (!s2 || !words.every((w) => plano(x.txt).includes(w))) continue;
    const acceso = !s2.extra;
    const k = acceso ? `c${x.id}` : `s${s2.id}`;
    if (seen.has(k)) continue;
    seen.add(k);
    otras.push(acceso ? { acceso, store_id: s2.id, tienda: s2.name, chat_id: x.id, nombre: x.nombre } : { acceso, tienda: s2.name });
    if (otras.length >= 8) break;
  }
  return c.json({ otras });
});

// Diagnóstico (17 dic): cruzar envíos de una boleta de Olva escritos a mano (sin foto) — solo mira, no registra
r.post('/admin/olva/cruzar', async (c) => {
  const u = await requireUser(c);
  if (!u.is_admin) fail(403, 'Solo el administrador de Control Total puede hacer esto.');
  const b = await c.req.json().catch(() => ({}));
  const st = await storeFor(c, b.store_id, 'any');
  const stores = await guiaStores(c, st);
  const out = [];
  for (const e of b.envios || []) out.push({ ...e, ...(await cruzarOlva(c.env, stores, e, b.fecha || '')) });
  return c.json({ envios: out });
});
r.get('/admin/grupo-guias', async (c) => {
  const u = await requireUser(c);
  if (!u.is_admin) fail(403, 'Solo el administrador de Control Total puede hacer esto.');
  const row = await c.env.DB.prepare("SELECT value FROM platform_settings WHERE key = 'grupo_guias'").first();
  return c.json(JSON.parse(row?.value || '{"companies":[]}'));
});
r.put('/admin/grupo-guias', async (c) => {
  const u = await requireUser(c);
  if (!u.is_admin) fail(403, 'Solo el administrador de Control Total puede hacer esto.');
  const b = await c.req.json().catch(() => ({}));
  const companies = [...new Set((b.companies || []).map(Number).filter((x) => x > 0))];
  await c.env.DB.prepare("INSERT INTO platform_settings (key, value, updated_at) VALUES ('grupo_guias', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
    .bind(JSON.stringify({ companies }), now()).run();
  return c.json({ companies });
});

async function crossAny(c, st, g, userId) {
  const res = await crossGuide(c.env, st, g, userId);
  if (res.ok || !res.nf) return { ...res, store: st };
  const todas = await guiaStores(c, st);
  const otras = todas.slice(1);
  for (const o of otras) {
    const r2 = await crossGuide(c.env, o, g, userId);
    if (r2.ok) return { ...r2, store: o, text: `${r2.text} · tienda ${o.name}`, otra: o.name };
    if (!r2.nf) return { ...r2, store: o, text: `${r2.text} (tienda ${o.name})` };
  }
  // Segunda vuelta: DNI casi igual, DNI que mandó en su chat, celular o nombre (solo si en ninguna tienda coincidió el DNI exacto)
  for (const o of todas) {
    const r3 = await crossGuide(c.env, o, g, userId, true);
    if (r3.ok) return { ...r3, store: o, text: o.id === st.id ? r3.text : `${r3.text} · tienda ${o.name}`, otra: o.id === st.id ? undefined : o.name };
  }
  // Tercera: pedidos agendados sin guía de la misma agencia → se eligen con un toque (no se cruza solo: podría ser otra clienta)
  const candidatos = res.nf && !g.order_id ? await candidatosGuia(c.env, todas, g).catch(() => []) : [];
  return { ...res, store: st, candidatos, text: `${res.text} Busqué en todas tus tiendas.${candidatos.length ? ' ¿Es alguna de estas?' : ''}` };
}
const sinStore = ({ store, ...x }) => x;

// Control de guías: cada pedido de provincia agendado de MIS tiendas, por fecha, con su estado y en qué paso está
r.get('/control-guias', async (c) => {
  const { user, stores } = await loadAccess(c);
  const q = c.req.query();
  return c.json(await recordar(`cg:${user.id}:${JSON.stringify(q)}`, 30, () => controlGuias(c.env, misTiendas(stores, user), q, user)));
});

// Cobranzas: todas las tiendas juntas (quien puede ver chats)
r.get('/cobranzas', async (c) => {
  const { user, stores } = await loadAccess(c);
  return c.json(await recordar(`cob:${user.id}`, 15, () => armarCobranzas(c, user, stores)));
});
async function armarCobranzas(c, user, stores) {
  // Cada quien ve SUS cobranzas: el dueño no ve las tiendas que tiene a cargo otra persona («dueño de tienda»)
  const ajenas = new Set();
  const duenoDe = [...new Set(stores.filter((s) => s.role === 'dueno').map((s) => s.company_id))];
  if (duenoDe.length) {
    const { results } = await c.env.DB.prepare(
      `SELECT DISTINCT ms.store_id FROM member_stores ms JOIN memberships m ON m.user_id = ms.user_id
       WHERE m.role = 'tienda' AND ms.user_id != ? AND m.company_id IN (${duenoDe.map(() => '?').join(',')})`
    ).bind(user.id, ...duenoDe).all();
    for (const x of results) ajenas.add(x.store_id);
  }
  // Una tienda repartida por fecha (21 dic: Falda Cargo, antes del vestido de Angelo) no es ajena: el dueño ve lo nuevo
  for (const s of stores) if (repartoDe(s)) ajenas.delete(s.id);
  const mias = stores.filter((s) => !s.company_blocked && ['dueno', 'asesora', 'tienda'].includes(s.role) && !(s.role === 'dueno' && ajenas.has(s.id)));
  const lista = filtrarReparto(user, mias, await listaCobranzas(c.env, mias));
  // 🔒 clave de recojo de cada guía (la guardada o la del día en que salió)
  const cfgs = new Map();
  for (const s of mias) if (!cfgs.has(s.company_id)) cfgs.set(s.company_id, await cfgEfectivo(c.env, s.company_id).catch(() => null));
  const coDe = Object.fromEntries(mias.map((s) => [s.id, s.company_id]));
  for (const x of lista) {
    const t = x.enviado_at || x.guia_at;
    x.clave_recojo = x.guia ? x.clave || (t && x.courier !== 'olva' ? claveDelDia(cfgs.get(coDe[x.store_id])?.claves, t) : null) || null : null;
  }
  return { lista, tiendas: mias.map((s) => ({ id: s.id, name: s.name, color: s.color })), t: Date.now(), yo: String(user.name || '').split(' ')[0], interno: !!user.is_admin || mias.some((s) => ['dueno', 'tienda'].includes(s.role)) };
}

r.get('/stores/:id/envios', async (c) => {
  const st = await storeFor(c, c.req.param('id'), 'any');
  const { results } = await c.env.DB.prepare(
    `SELECT ${ENVIO_COLS} FROM orders WHERE store_id = ? AND modo = 'agencia' AND status != 'cancelado' ORDER BY COALESCE(enviado_at, created_at) DESC LIMIT 6000`
  ).bind(st.id).all();
  const e = envCfg(st);
  return c.json({
    envios: results.map(compact),
    cfg: { ...e, adelanto: Number(JSON.parse(st.order_cfg || '{}').adelanto ?? 30) },
    hoy: localDay(now(), st.timezone || 'America/Lima'),
    shalom: !!c.env.SHALOM_API_KEY || !!(await shpKeyFor(c.env, st.company_id).catch(() => null)),
    ia: !!(await anthropicKeyFor(c.env, st.id).catch(() => null)),
  });
});

r.patch('/stores/:id/envios-config', async (c) => {
  const st = await storeFor(c, c.req.param('id'), 'config');
  const e = cleanEnvCfg(await body(c), envCfg(st));
  return c.json({ cfg: await saveEnvCfg(c.env, st, e) });
});

// Registro: pegar uno o varios formularios
r.post('/stores/:id/envios/formularios', async (c) => {
  const st = await storeFor(c, c.req.param('id'), 'any');
  const u = await requireUser(c);
  const b = await body(c);
  return c.json({ resultados: await addForms(c.env, st, b, u.id) });
});

// Cruzar la guía (código + DNI + nro. de orden) con su pedido del Registro
r.post('/stores/:id/envios/cruzar', async (c) => {
  const st = await storeFor(c, c.req.param('id'), 'any');
  const u = await requireUser(c);
  const b = await body(c);
  const res = await crossAny(c, st, b, u.id);
  if (res.ok && res.track) {
    c.executionCtx.waitUntil(getOrder(c.env, res.id).then((o) => trackOrder(c.env, res.store, o, u.id)).catch((e) => console.error('rastreo', e)));
  }
  if (res.ok) {
    const fk = await fotoTmpAlPedido(c.env, b.foto_key, res.id);
    await trasCruce(c.env, res, u.id).catch((e) => console.error('tras cruce', e));
    if (b.pend_id) await resolverPend(c.env, { id: b.pend_id, orderId: res.id, orderStoreId: res.store.id, userId: u.id, como: 'escribieron el DNI o celular a mano', fotoKey: fk });
    if (res.otra) await bump(c.env, res.store.id);
    return c.json({ ...sinStore(res), tienda: res.store.name, store_id: res.store.id, aviso: !!(await loadAutos(c.env, res.store.id)).find((a) => a.key === 'enviado')?.on });
  }
  if (b.pend_id && (res.nf || res.candidatos)) {
    await c.env.DB.prepare('UPDATE guias_pend SET guia = ?, candidatos = ?, motivo = ?, updated_at = ? WHERE id = ? AND estado = ?')
      .bind(JSON.stringify({ ...b, foto_key: undefined, pend_id: undefined }), JSON.stringify(res.candidatos || []), String(res.text || '').slice(0, 400), now(), Number(b.pend_id), 'pendiente').run();
  }
  return c.json(sinStore(res));
});

// Después de cruzar una foto de guía impresa (ya guardada en el pedido):
// · la guía la creó Control Total y esperaba → Shalom ya tiene el paquete: sale «Guía enviada» con esta foto
// · Shalom hizo otra guía en el mostrador → a la clienta se le manda la correcta (si ya le había llegado la otra)
async function trasCruce(env, res, userId) {
  if (!res?.ok || !res.id || !(res.ya || res.reemplazo)) return;
  const st = res.store;
  const o = await getOrder(env, res.id);
  if (!o) return;
  if (res.ya) {
    if (await soltarAvisoGuia(env, st, o)) await addEvent(env, o.id, 'mensaje', 'Subieron la foto de la guía impresa: Shalom ya tiene el paquete → sale el aviso «Guía enviada»', userId);
    return;
  }
  if (!res.reemplazo.avisado) return queueAuto(env, st, o, 'enviado');
  const chat = o.chat_id ? await env.DB.prepare('SELECT * FROM chats WHERE id = ?').bind(o.chat_id).first() : null;
  if (!chat) return;
  if (windowOpen(chat) && o.guia_foto) {
    const n = titulo(String(o.nombre || chat.name || '').trim().split(/\s+/)[0] || '');
    const cap = `Hola${n ? ` ${n}` : ''} 😊 Te mando tu guía correcta de Shalom 📦\nLa que te llegó antes no se usó: esta es la que vale para tu pedido #${o.number} 🙌 Apenas llegue a tu agencia te aviso por aquí.`;
    await mandarFotoGuia(env, st, chat, o, cap, { auto: 'guia_corregida' }).catch((e) => console.error('guia corregida', e));
  } else {
    // ventana cerrada: sale otra vez «Guía enviada» (plantilla) y la foto nueva apenas responda
    await queueAuto(env, st, o, 'enviado');
  }
}

// La foto de una guía que no cruzó sola (guardada aparte) pasa al pedido cuando se cruza a mano, para mandársela gratis
async function fotoTmpAlPedido(env, fotoKey, orderId) {
  const fk = String(fotoKey || '');
  // la foto entera de una boleta de Olva nunca va al pedido (trae a otras clientas)
  if (!fk.startsWith('guias/tmp/') || fk.startsWith('guias/tmp/boleta-') || !orderId || fk.endsWith('.webp')) return null;
  const obj = await env.MEDIA.get(fk);
  if (!obj) return null;
  const k = `guias/o${orderId}/${now()}.${fk.endsWith('.png') ? 'png' : 'jpg'}`;
  await env.MEDIA.put(k, await obj.arrayBuffer(), { httpMetadata: obj.httpMetadata });
  await env.MEDIA.delete(fk).catch(() => {});
  await env.DB.prepare('UPDATE orders SET guia_foto = ?, guia_foto_at = NULL WHERE id = ?').bind(k, orderId).run();
  return k;
}

// «Es esta»: el equipo elige el pedido de una guía que no cruzó sola (otro nombre y otro DNI)
r.post('/stores/:id/envios/asignar', async (c) => {
  const b = await body(c);
  const cur = await storeFor(c, c.req.param('id'), 'any');
  const st = (await guiaStores(c, cur)).find((x) => x.id === Number(b.store_id || cur.id));
  if (!st) fail(404, 'No tienes acceso a esa tienda.');
  const u = await requireUser(c);
  const o = await c.env.DB.prepare("SELECT * FROM orders WHERE id = ? AND store_id = ? AND modo = 'agencia'").bind(Number(b.order_id) || 0, st.id).first();
  if (!o) fail(404, 'No encontré ese pedido.');
  if (!['por_pagar', 'validado'].includes(o.status) || o.guia) fail(409, `El pedido #${o.number} ya tiene guía o ya salió.`);
  const g = b.guia || {};
  const ord = String(g.orden || '').replace(/[^\d-]/g, '');
  if (ord) {
    const ya = await c.env.DB.prepare("SELECT number FROM orders WHERE store_id = ? AND modo = 'agencia' AND guia = ?").bind(st.id, ord).first();
    if (ya) fail(409, `Esa guía ya está en el pedido #${ya.number}.`);
  }
  const code = String(g.codigo || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
  const isOlva = g.courier === 'olva' || /^\d{8}-\d{2}$/.test(ord);
  const res = await linkGuide(c.env, st, o, { ord, code, qr: g.qr, fecha: g.fecha, isOlva, nombre: g.nombre, d: String(g.dni || '').replace(/\D/g, '').slice(0, 12), via: 'mano' }, u.id);
  const fk = await fotoTmpAlPedido(c.env, b.foto_key, o.id);
  if (b.pend_id) await resolverPend(c.env, { id: b.pend_id, orderId: o.id, orderStoreId: st.id, userId: u.id, como: 'eligieron a la clienta a mano', fotoKey: fk });
  if (res.track) c.executionCtx.waitUntil(getOrder(c.env, res.id).then((x) => trackOrder(c.env, st, x, u.id)).catch(() => {}));
  await bump(c.env, st.id);
  const aviso = !!(await loadAutos(c.env, st.id)).find((a) => a.key === 'enviado')?.on;
  return c.json({ ...res, tienda: st.name, store_id: st.id, aviso });
});

// ⚠️ Guías por resolver: las que no se cruzaron solas, de todas las empresas que ve (y su grupo de guías)
async function empresasPend(c) {
  const { stores } = await loadAccess(c);
  const ids = new Set();
  for (const s of stores) {
    if (s.company_blocked) continue;
    ids.add(s.company_id);
    for (const g of await grupoDe(c.env, s.company_id)) ids.add(g);
  }
  return [...ids];
}
async function pendDe(c, id) {
  const p = await c.env.DB.prepare('SELECT * FROM guias_pend WHERE id = ?').bind(Number(id) || 0).first();
  if (!p || !(await empresasPend(c)).includes(p.company_id)) fail(404, 'No encontré esa guía.');
  return p;
}
r.get('/guias-pend', async (c) => {
  await requireUser(c);
  const estado = ['pendiente', 'resuelta', 'descartada'].includes(c.req.query('estado')) ? c.req.query('estado') : 'pendiente';
  return c.json(await listaPend(c.env, await empresasPend(c), estado));
});
r.get('/guias-pend/:id/foto', async (c) => {
  const p = await pendDe(c, c.req.param('id'));
  let key = p.foto_key;
  if (!key) fail(404, 'Esta guía no tiene foto.');
  const obj = await c.env.MEDIA.get(key);
  if (!obj) fail(404, 'La foto ya no está.');
  return new Response(obj.body, { headers: { 'content-type': obj.httpMetadata?.contentType || 'image/jpeg', 'cache-control': 'private, max-age=86400' } });
});
r.post('/guias-pend/:id/descartar', async (c) => {
  const p = await pendDe(c, c.req.param('id'));
  const u = await requireUser(c);
  const b = await body(c);
  await marcarPend(c.env, p.id, 'descartada', u.id, b.nota);
  return c.json({ ok: true });
});
r.post('/guias-pend/:id/reabrir', async (c) => {
  const p = await pendDe(c, c.req.param('id'));
  await marcarPend(c.env, p.id, 'pendiente');
  return c.json({ ok: true });
});
// Leer la foto otra vez con la IA y volver a buscar a la clienta
r.post('/guias-pend/:id/leer', async (c) => {
  const p = await pendDe(c, c.req.param('id'));
  if (p.estado !== 'pendiente') fail(409, 'Esta guía ya no está pendiente.');
  const u = await requireUser(c);
  const st = await c.env.DB.prepare('SELECT * FROM stores WHERE id = ?').bind(p.store_id).first();
  const obj = p.foto_key && (await c.env.MEDIA.get(p.foto_key));
  if (!st || !obj) fail(404, 'La foto ya no está.');
  const type = obj.httpMetadata?.contentType || 'image/jpeg';
  const file = new File([await obj.arrayBuffer()], 'guia.' + type.split('/')[1], { type });
  const [g] = await readGuides(c.env, st, [file]);
  if (!g || (g.tipo === 'otro' && !g.orden && !g.dni)) return c.json({ ok: false, text: 'La IA tampoco pudo leerla esta vez. Escribe el DNI o el celular que sale en la guía.' });
  const guia = { codigo: g.codigo, dni: g.dni, orden: g.orden, fecha: g.fecha, courier: g.tipo === 'olva' ? 'olva' : 'shalom', nombre: g.nombre, destino: g.destino, celular: g.celular };
  const res = await crossAny(c, st, guia, u.id);
  if (res.ok) {
    const fk = await fotoTmpAlPedido(c.env, p.foto_key, res.id);
    await resolverPend(c.env, { id: p.id, orderId: res.id, orderStoreId: res.store.id, userId: u.id, como: 'se leyó otra vez y se cruzó sola', fotoKey: fk });
    if (res.track) c.executionCtx.waitUntil(getOrder(c.env, res.id).then((o) => trackOrder(c.env, res.store, o, u.id)).catch(() => {}));
    await bump(c.env, res.store.id);
    return c.json({ ...sinStore(res), tienda: res.store.name, aviso: !!(await loadAutos(c.env, res.store.id)).find((a) => a.key === 'enviado')?.on });
  }
  const orden = String(guia.orden || '').replace(/[^\d-]/g, '').slice(0, 20) || null;
  await c.env.DB.prepare("UPDATE guias_pend SET guia = ?, orden = COALESCE(?, orden), candidatos = ?, motivo = ?, updated_at = ? WHERE id = ? AND estado = 'pendiente'")
    .bind(JSON.stringify(guia), orden, JSON.stringify(res.candidatos || []), String(res.text || '').slice(0, 400), now(), p.id).run();
  return c.json({ ...sinStore(res), guia });
});

// Boleta de Olva: la IA lee cada envío (número, destino, nombre recortado, dónde está en la foto) y lo cruza con su pedido
r.post('/stores/:id/envios/olva', async (c) => {
  const st = await storeFor(c, c.req.param('id'), 'any');
  const u = await requireUser(c);
  const form = await c.req.formData();
  const f = form.get('foto');
  if (!f || typeof f === 'string' || !f.size) fail(400, 'Elige la foto de la boleta de Olva.');
  const b = await leerBoleta(c.env, st, f);
  if (!b.envios.length) fail(400, 'No encontré envíos de Olva en esa foto. Tómala de frente, con buena luz y que se vean todos los números.');
  const stores = await guiaStores(c, st);
  const ya = new Set();
  for (const e of b.envios) {
    const d = await c.env.DB.prepare(`SELECT number, store_id FROM orders WHERE guia = ? AND store_id IN (${stores.map(() => '?').join(',')}) LIMIT 1`).bind(e.tracking, ...stores.map((s) => s.id)).first();
    if (d) {
      e.ya = `ya está en el pedido #${d.number}`;
      continue;
    }
    Object.assign(e, await cruzarOlva(c.env, stores, e, b.fecha));
    // Dos envíos de la boleta no pueden ir al mismo pedido
    if (e.match && ya.has(e.match.order_id)) {
      e.candidatos = [e.match];
      e.match = null;
    }
    if (e.match) ya.add(e.match.order_id);
  }
  // Los envíos que no se cruzaron quedan en «⚠️ Guías por resolver» (con la boleta y la franja de cada una)
  const sueltos = b.envios.filter((e) => !e.ya && !e.match);
  if (sueltos.length) {
    const k = `guias/tmp/boleta-${now()}.${f.type === 'image/png' ? 'png' : 'jpg'}`;
    const ok = await c.env.MEDIA.put(k, await f.arrayBuffer(), { httpMetadata: { contentType: f.type || 'image/jpeg' } }).then(() => true).catch(() => false);
    for (const e of sueltos) {
      const guia = { orden: e.tracking, courier: 'olva', boleta: true, nombre: e.nombre, destino: e.destino, fecha: b.fecha, y0: e.y0, y1: e.y1, entrega: e.entrega };
      e.pend_id = await guardarPend(c.env, { st, userId: u.id, fotoKey: ok ? k : null, guia, motivo: e.doble ? `⚠️ Boleta de Olva ${e.tracking} (${e.nombre || '?'} · ${e.destino || '?'}): ${e.doble.nombre} (#${e.doble.number}, ${e.doble.tienda}) YA salió con su guía ${e.doble.guia} · ${e.doble.estado}. Este paquete puede ser REPETIDO: revísalo.` : `Boleta de Olva ${e.tracking}: no encontré con seguridad a quién corresponde (${e.nombre || '?'} · ${e.destino || '?'}).`, candidatos: e.candidatos }).catch(() => null);
    }
  }
  return c.json({ fecha: b.fecha, envios: b.envios });
});

// Registrar un envío de la boleta de Olva en su pedido, con el recorte de SU parte de la boleta (o su tarjeta)
r.post('/stores/:id/envios/olva/asignar', async (c) => {
  const cur = await storeFor(c, c.req.param('id'), 'any');
  const u = await requireUser(c);
  const form = await c.req.formData();
  const st = (await guiaStores(c, cur)).find((x) => x.id === Number(form.get('store_id') || cur.id));
  if (!st) fail(404, 'No tienes acceso a esa tienda.');
  const o = await c.env.DB.prepare("SELECT * FROM orders WHERE id = ? AND store_id = ? AND modo = 'agencia'").bind(Number(form.get('order_id')) || 0, st.id).first();
  if (!o) fail(404, 'No encontré ese pedido.');
  if (!['por_pagar', 'validado'].includes(o.status) || o.guia) fail(409, `El pedido #${o.number} ya tiene guía o ya salió.`);
  const m = String(form.get('tracking') || '').match(/(\d{6,10})-(\d{2})/);
  if (!m) fail(400, 'Falta el número de seguimiento de Olva.');
  const ord = `${m[1]}-${m[2]}`;
  const dup = await c.env.DB.prepare("SELECT number FROM orders WHERE guia = ? AND modo = 'agencia' LIMIT 1").bind(ord).first();
  if (dup) fail(409, `Ese número de Olva ya está en el pedido #${dup.number}.`);
  // (23 dic, Jordan) La clave de recojo que se puso en la tienda Olva para esta boleta
  const clave = String(form.get('clave') || '').trim();
  if (clave && !/^\d{4}$/.test(clave)) fail(400, 'La clave de recojo son 4 números.');
  const res = await linkGuide(c.env, st, o, { ord, code: '', fecha: String(form.get('fecha') || '') || null, isOlva: true, nombre: '', d: '', via: '' }, u.id);
  if (clave) {
    await c.env.DB.prepare('UPDATE orders SET clave = ? WHERE id = ?').bind(clave, o.id).run();
    await addEvent(c.env, o.id, 'edicion', `🔒 Clave de recojo en Olva: ${clave}`, u.id).catch(() => {});
  }
  // Solo SU parte de la boleta (las demás clientas no se ven): se guarda como recorte para mandárselo
  const f = form.get('foto');
  if (f && typeof f !== 'string' && f.size && /^image\/(jpeg|png)$/.test(f.type) && f.size < 3 * 1048576) {
    const key = `guias/o${o.id}/olva-recorte-${now()}.${f.type === 'image/png' ? 'png' : 'jpg'}`;
    await c.env.MEDIA.put(key, await f.arrayBuffer(), { httpMetadata: { contentType: f.type } });
    await c.env.DB.prepare('UPDATE orders SET guia_foto = ?, guia_foto_at = NULL WHERE id = ?').bind(key, o.id).run();
  }
  c.executionCtx.waitUntil(getOrder(c.env, o.id).then((x) => trackOrder(c.env, st, x, u.id)).catch(() => {}));
  await bump(c.env, st.id);
  const aviso = !!(await loadAutos(c.env, st.id)).find((a) => a.key === 'enviado')?.on;
  return c.json({ ...res, tienda: st.name, store_id: st.id, aviso });
});

// Crear guías en Shalom Pro desde Control Total (Shalom API). Tiendas = las que ve + las del grupo de guías.
async function tiendasGuias(c) {
  const { stores } = await loadAccess(c);
  // (15 dic) La de despacho también registra en Shalom lo que empacó y arregla lo que no pasó
  const st = stores.find((x) => !x.company_blocked && ['dueno', 'tienda', 'asesora', 'despacho', 'despacho_prov'].includes(x.role));
  if (!st) fail(404, 'No tienes tiendas.');
  const todas = await guiaStores(c, st);
  // Las tiendas que maneja otra persona (alumnos, p. ej. Nuvora) no entran en el registro masivo de las suyas
  return st.ia_ajena ? todas : todas.filter((x) => !x.ia_ajena);
}
// Cuentas (empresas) de esas tiendas, con el nombre de su dueño: «Jordan Suyon», «Angelo Suyon»
async function cuentasDe(env, stores) {
  const ids = [...new Set(stores.map((s) => s.company_id))];
  if (!ids.length) return [];
  const { results } = await env.DB.prepare(
    `SELECT co.id, co.name, u.name AS dueno FROM companies co LEFT JOIN users u ON u.id = co.owner_user_id WHERE co.id IN (${ids.map(() => '?').join(',')})`
  ).bind(...ids).all();
  return ids.map((id) => {
    const r = results.find((x) => x.id === id) || {};
    return { id, nombre: r.dueno || r.name || `Cuenta ${id}`, empresa: r.name || '', tiendas: stores.filter((s) => s.company_id === id).map((s) => s.name) };
  });
}
/* ---------- 📦 Despacho: etiquetas con QR, escanear y control de qué salió (Lima y provincia) ---------- */
// Mismas tiendas que «Crear guías» (las suyas + su grupo de guías), y también la empaquetadora (rol despacho)
async function tiendasDespacho(c) {
  const { stores } = await loadAccess(c);
  const st = stores.find((x) => !x.company_blocked && ['dueno', 'tienda', 'asesora', 'despacho', 'despacho_prov'].includes(x.role));
  if (!st) fail(404, 'No tienes tiendas.');
  const todas = await guiaStores(c, st);
  const lista = st.ia_ajena ? todas : todas.filter((x) => !x.ia_ajena);
  // Entregas de Lima: solo los dueños (Jordan y Angelo), nunca asesoras ni empaque
  const dueno = stores.some((x) => x.role === 'dueno' && !x.ia_ajena);
  return { stores: lista, dueno };
}
r.get('/despacho', async (c) => {
  await requireUser(c);
  const { stores, dueno } = await tiendasDespacho(c);
  const q = c.req.query();
  const modo = q.modo === 'lima' ? 'lima' : 'prov';
  const [d, dias, pend] = await Promise.all([listarDespacho(c.env, stores, { modo, desde: q.desde, hasta: q.hasta }), diasDespacho(c.env, stores, modo, 7), porImprimir(c.env, stores)]);
  return c.json({ ...d, dias, modo, dueno, por_imprimir: pend });
});
r.get('/despacho/buscar', async (c) => {
  await requireUser(c);
  const { stores } = await tiendasDespacho(c);
  return c.json({ lista: await buscarDespacho(c.env, stores, c.req.query('q'), c.req.query('modo') === 'lima' ? 'lima' : 'prov') });
});
r.post('/despacho/etiquetas', async (c) => {
  await requireUser(c);
  const { stores } = await tiendasDespacho(c);
  const b = await body(c);
  const pedidos = await prepararEtiquetas(c.env, stores, Array.isArray(b.pedidos) ? b.pedidos : []);
  if (!pedidos.length) fail(400, 'Elige al menos un pedido.');
  anotarLuego(c, (await requireUser(c)).id, 'imprime', { n: pedidos.length });
  return c.json({ pedidos });
});
r.get('/despacho/qr/:code', async (c) => {
  await requireUser(c);
  const { stores } = await tiendasDespacho(c);
  const p = await pedidoPorQR(c.env, stores, c.req.param('code'));
  if (!p) fail(404, 'Ese código no es de un pedido de tus tiendas.');
  return c.json({ pedido: p });
});
r.post('/despacho/marcar', async (c) => {
  const u = await requireUser(c);
  const { stores } = await tiendasDespacho(c);
  const res = await marcarDespacho(c.env, stores, await body(c), u.id);
  if (res.error) fail(400, res.error);
  anotarLuego(c, u.id, 'desp');
  return c.json(res);
});
// 📦 Empaque de provincia (15 dic): escanear = empacado; tablero del día; registrar en Shalom SOLO lo empacado
const hoyLima = () => localDay(Date.now(), 'America/Lima');
r.post('/despacho/empacar', async (c) => {
  const u = await requireUser(c);
  const { stores } = await tiendasDespacho(c);
  const b = await body(c);
  const res = await empacar(c.env, stores, b.code, u.id, /^\d{4}-\d{2}-\d{2}$/.test(b.dia || '') ? b.dia : hoyLima());
  if (res.error) fail(404, res.error);
  anotarLuego(c, u.id, 'empaca', { store_id: res.store_id || res.pedido?.store_id || null });
  return c.json(res);
});
r.get('/despacho/tablero', async (c) => {
  await requireUser(c);
  const { stores } = await tiendasDespacho(c);
  const dia = /^\d{4}-\d{2}-\d{2}$/.test(c.req.query('dia') || '') ? c.req.query('dia') : hoyLima();
  const t = await tableroProv(c.env, stores, dia);
  // Registrar en Shalom: solo quien puede crear guías (no la empaquetadora)
  let puede = false;
  try {
    puede = (await tiendasGuias(c)).length > 0;
  } catch {}
  return c.json({ ...t, puede_registrar: puede });
});
r.post('/despacho/quitar-empacados', async (c) => {
  const u = await requireUser(c);
  const { stores } = await tiendasDespacho(c);
  const b = await body(c);
  const res = await quitarEmpacados(c.env, stores, /^\d{4}-\d{2}-\d{2}$/.test(b.dia || '') ? b.dia : hoyLima(), u.id);
  for (const s of stores) await bump(c.env, s.id);
  return c.json(res);
});
// 🚚 Cámara de registrar: cada QR escaneado se registra en Shalom al toque (solo Shalom, ni Lima ni Olva)
// Cámara 2: solo revisa el paquete y lo junta en la lista; se registra al final con el botón
r.post('/despacho/registrar-qr', async (c) => {
  const uq = await requireUser(c);
  const todas = await tiendasGuias(c);
  const b = await body(c);
  const p = await paraRegistrar(c.env, todas, b.code);
  if (p.error) fail(404, p.error);
  anotarLuego(c, uq.id, 'empaca');
  return c.json(p);
});
r.post('/despacho/registrar', async (c) => {
  const u = await requireUser(c);
  const todas = await tiendasGuias(c);
  const b = await body(c);
  const ids = (Array.isArray(b.items) ? b.items : []).slice(0, 20);
  const items = [];
  for (const x of ids) {
    const st = todas.find((s) => s.id === Number(x.store_id));
    if (!st) continue;
    const o = await c.env.DB.prepare("SELECT id, desp FROM orders WHERE id = ? AND store_id = ? AND modo = 'agencia'").bind(Number(x.order_id), st.id).first();
    // Candado de Jordan: solo lo que se empacó (escaneado) se registra en Shalom
    if (o?.desp === 'salio') items.push({ order_id: o.id, store: st });
  }
  if (!items.length) fail(400, 'No hay paquetes empacados para registrar.');
  const res = await crearGuias(c.env, items, u.id);
  const tocadas = new Set();
  for (const x of res) {
    if (!x.ok) continue;
    tocadas.add(x.store_id);
    const st = todas.find((s) => s.id === x.store_id);
    if (x.track && st) c.executionCtx.waitUntil(getOrder(c.env, x.order_id).then((o) => trackOrder(c.env, st, o, u.id)).catch(() => {}));
  }
  for (const id of tocadas) await bump(c.env, id);
  return c.json({ resultados: res.map((x) => ({ ...x, tienda: todas.find((s) => s.id === x.store_id)?.name || '' })) });
});
// 🖼 Fotos de referencia de los productos (las suben dueños y dueños de tienda; las ve todo el equipo de despacho)
r.get('/despacho/fotos', async (c) => {
  await requireUser(c);
  const { stores } = await tiendasDespacho(c);
  return c.json({ productos: await listaFotos(c.env, stores) });
});
r.post('/despacho/fotos', async (c) => {
  await requireUser(c);
  const { stores } = await tiendasDespacho(c);
  const { stores: mias } = await loadAccess(c);
  const form = await c.req.formData();
  const sid = Number(form.get('store_id'));
  const st = stores.find((s) => s.id === sid);
  if (!st) fail(404, 'No encontré esa tienda.');
  if (!mias.some((x) => x.role === 'dueno' || x.role === 'tienda')) fail(403, 'Solo los dueños suben las fotos de los productos.');
  const res = await guardarFoto(c.env, sid, form.get('producto'), form.get('color') || '', form.get('foto'));
  if (res.error) fail(400, res.error);
  return c.json(res);
});
r.delete('/despacho/fotos/:id', async (c) => {
  await requireUser(c);
  const { stores } = await tiendasDespacho(c);
  const f = await c.env.DB.prepare('SELECT * FROM desp_fotos WHERE id = ?').bind(Number(c.req.param('id'))).first();
  if (!f || !stores.some((s) => s.id === f.store_id)) fail(404, 'No encontré esa foto.');
  await c.env.DB.prepare('DELETE FROM desp_fotos WHERE id = ?').bind(f.id).run();
  return c.json({ ok: true });
});
r.get('/despacho/foto/:id', async (c) => {
  await requireUser(c);
  const { stores } = await tiendasDespacho(c);
  const f = await c.env.DB.prepare('SELECT * FROM desp_fotos WHERE id = ?').bind(Number(c.req.param('id'))).first();
  if (!f || !stores.some((s) => s.id === f.store_id)) fail(404, 'No encontré esa foto.');
  const obj = await c.env.MEDIA.get(f.r2_key);
  if (!obj) fail(404, 'La foto ya no está.');
  return new Response(obj.body, { headers: { 'content-type': f.mime || 'image/jpeg', 'cache-control': 'private, max-age=86400' } });
});
// Sin foto propia: la imagen de colores (o de precios) del bot de esa tienda
r.get('/despacho/ref/:id', async (c) => {
  await requireUser(c);
  const { stores } = await tiendasDespacho(c);
  const a = await c.env.DB.prepare('SELECT * FROM bot_assets WHERE id = ?').bind(Number(c.req.param('id'))).first();
  if (!a || !stores.some((s) => s.id === a.store_id) || !/^image\//.test(a.mime || '')) fail(404, 'No encontré esa imagen.');
  const obj = await c.env.MEDIA.get(a.r2_key);
  if (!obj) fail(404, 'La imagen ya no está.');
  return new Response(obj.body, { headers: { 'content-type': a.mime, 'cache-control': 'private, max-age=86400' } });
});
// Entregas de Lima (solo dueños): Entregado / No entregado / Reprogramado = estado del pedido
r.post('/despacho/entrega', async (c) => {
  const u = await requireUser(c);
  const { stores, dueno } = await tiendasDespacho(c);
  if (!dueno) fail(403, 'Solo los dueños pueden marcar las entregas de Lima.');
  const b = await body(c);
  const st = stores.find((s) => s.id === Number(b.store_id));
  if (!st) fail(404, 'No encontré esa tienda.');
  const o = await getOrder(c.env, Number(b.order_id));
  if (!o || o.store_id !== st.id || o.modo !== 'lima') fail(404, 'No encontré ese pedido de Lima.');
  if (!['entregado', 'no_entregado', 'reprogramado'].includes(b.estado)) fail(400, 'Elige Entregado, No entregado o Reprogramado.');
  const res = await marcarResultado(c.env, stores, { ...b, nota: b.nota || 'Desde Despacho' }, u.id);
  if (res.error) fail(400, res.error);
  return c.json({ ...res, status: (await getOrder(c.env, o.id))?.status });
});
/* ---------- 🛵 Motorizados de Lima (16 dic): solo dueños (Jordan, Angelo) ---------- */
async function tiendasMotos(c) {
  const u = await requireUser(c);
  const { stores: todas } = await loadAccess(c);
  const { stores } = await tiendasDespacho(c);
  const duenas = todas.filter((x) => x.role === 'dueno' && !x.company_blocked);
  if (!duenas.length && !u.is_admin) fail(403, 'Solo el dueño ve la gestión de motorizados.');
  const companyId = (duenas.find((x) => !x.ia_ajena) || duenas[0] || stores[0])?.company_id;
  return { u, stores, companyId };
}
const diaQ = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(s || '') ? s : hoyLima());
r.get('/motos', async (c) => {
  const { stores } = await tiendasMotos(c);
  return c.json({ motos: await listaMotos(c.env, stores, true) });
});
r.post('/motos', async (c) => {
  const { stores, companyId } = await tiendasMotos(c);
  const res = await guardarMoto(c.env, stores, await body(c), companyId);
  if (res.error) fail(400, res.error);
  return c.json(res);
});
r.get('/motos/tablero', async (c) => {
  const { stores } = await tiendasMotos(c);
  const dia = diaQ(c.req.query('dia'));
  const hasta = dia;
  const desde = localDay(Date.parse(`${dia}T12:00:00-05:00`) - (Number(c.req.query('dias')) || 7) * 864e5 + 864e5, 'America/Lima');
  const [lote, motos, tasa, impresas] = await Promise.all([loteLima(c.env, stores, dia), listaMotos(c.env, stores, true), tasaMotos(c.env, stores, desde, hasta), impresasLima(c.env, stores, dia)]);
  const [recup, retornos] = await Promise.all([listaRecup(c.env, stores), porRetornar(c.env, stores)]);
  return c.json({ ...lote, motos, tasa, tasa_desde: desde, recup, impresas, retornos });
});
// 📋 Planilla de Lima en Google Sheets: enlace secreto de la empresa + el Apps Script para pegar en la hoja
async function sheetResp(c, renovar) {
  const { companyId } = await tiendasMotos(c);
  const key = await planillaKey(c.env, companyId, renovar);
  const url = `${(c.env.PUBLIC_URL || new URL(c.req.url).origin).replace(/\/$/, '')}/planilla/${companyId}/${key}`;
  return c.json({ url, script: scriptSheet(url) });
}
r.get('/motos/sheet', (c) => sheetResp(c, false));
r.post('/motos/sheet/renovar', (c) => sheetResp(c, true));
// 🔎 Buscar una clienta de Lima para marcar que no recibió o avisarle que el motorizado la llama
r.get('/motos/buscar', async (c) => {
  const { stores } = await tiendasMotos(c);
  return c.json({ lista: await buscarLima(c.env, stores, c.req.query('q') || '') });
});
// 🔁 Recuperar: poner el día a mano o darlo por perdido
r.post('/motos/recuperar', async (c) => {
  const { stores, u } = await tiendasMotos(c);
  const b = await body(c);
  const st = stores.find((s) => s.id === Number(b.store_id));
  const o = st && (await getOrder(c.env, Number(b.order_id)));
  if (!o || o.store_id !== st.id) fail(404, 'No encontré ese pedido.');
  const res = await recupManual(c.env, st, o, b, u.id);
  if (res.error) fail(400, res.error);
  return c.json(res);
});
// 📞 El motorizado no la ubica: se le escribe al toque que esté atenta a su celular
r.post('/motos/llamada', async (c) => {
  const { stores, u } = await tiendasMotos(c);
  const b = await body(c);
  const st = stores.find((s) => s.id === Number(b.store_id));
  const o = st && (await getOrder(c.env, Number(b.order_id)));
  if (!o || o.store_id !== st.id) fail(404, 'No encontré ese pedido.');
  const res = await avisarLlamada(c.env, st, o, u.id);
  if (res.error) fail(400, res.error);
  return c.json(res);
});
r.post('/motos/asignar', async (c) => {
  const { stores, u } = await tiendasMotos(c);
  const b = await body(c);
  const res = await asignarMoto(c.env, stores, { ...b, dia: diaQ(b.dia) }, u.id);
  if (res.error) fail(404, res.error);
  return c.json(res);
});
// (21 dic) Elegir el motorizado de un pedido desde «📋 Agendados» (sin pasar el QR)
r.post('/motos/asignar-pedido', async (c) => {
  const { stores, u } = await tiendasMotos(c);
  const b = await body(c);
  const res = await asignarPedido(c.env, stores, { order_id: b.order_id, moto_id: b.moto_id, dia: diaQ(b.dia) }, u.id);
  if (res.error) fail(400, res.error);
  return c.json(res);
});
r.post('/motos/quitar', async (c) => {
  const { stores, u } = await tiendasMotos(c);
  const b = await body(c);
  const res = await quitarMoto(c.env, stores, { order_id: b.order_id, dia: diaQ(b.dia) }, u.id);
  if (res.error) fail(400, res.error);
  return c.json(res);
});
r.post('/motos/resultado', async (c) => {
  const { stores, u } = await tiendasMotos(c);
  const res = await marcarResultado(c.env, stores, await body(c), u.id);
  if (res.error) fail(400, res.error);
  return c.json(res);
});
// ↩️ Retornos: pasar el QR del paquete que el motorizado trajo de vuelta (lo hace también la de despacho)
r.post('/despacho/retorno', async (c) => {
  const u = await requireUser(c);
  const { stores } = await tiendasDespacho(c);
  const res = await retornoQR(c.env, stores, await body(c), u.id);
  if (res.error && !res.pedido) fail(404, res.error);
  anotarLuego(c, u.id, 'desp');
  return c.json(res);
});
r.get('/despacho/retornos', async (c) => {
  await requireUser(c);
  const { stores } = await tiendasDespacho(c);
  return c.json({ retornos: await porRetornar(c.env, stores) });
});
// Empaque de Lima (lo ve también la de despacho): el lote del día con lo empacado y lo que falta
r.get('/despacho/lima-empaque', async (c) => {
  await requireUser(c);
  const { stores } = await tiendasDespacho(c);
  return c.json(await empaqueLima(c.env, stores, diaQ(c.req.query('dia'))));
});
r.get('/guias-pro', async (c) => {
  const todas = await tiendasGuias(c);
  const lista = await porCrear(c.env, todas);
  const cia = Object.fromEntries(todas.map((t) => [t.id, t.company_id]));
  for (const x of lista) x.company_id = cia[x.store_id];
  const cuentas = await cuentasDe(c.env, todas);
  const s = await shpInstanceFor(c.env, todas[0].company_id);
  const cfg = s ? await cfgEfectivo(c.env, s.de) : null;
  return c.json({
    lista,
    cuentas,
    conectado: !!s,
    cuenta: s ? { empresa: s.empresa, usuario: s.usuario } : null,
    origen: cfg?.origen || null,
    contenido: cfg?.contenido || null,
    clave_hoy: cfg?.claves ? claveDelDia(cfg.claves) : null,
  });
});
// Arreglar el DNI (o celular / nombre) de un pedido sin salir de «Crear guías».
// guardar: false → solo revisa el DNI con Shalom y dice de quién es; guardar: true → lo pone en el pedido.
r.post('/guias-pro/datos', async (c) => {
  const u = await requireUser(c);
  const todas = await tiendasGuias(c);
  const b = await body(c);
  const st = todas.find((s) => s.id === Number(b.store_id));
  if (!st) fail(404, 'No encontré esa tienda.');
  let o = await pedidoParaGuia(c.env, Number(b.order_id), st.id);
  if (!o || o.modo !== 'agencia') fail(404, 'No encontré ese pedido de agencia.');
  if (o.guia) fail(400, `El pedido #${o.number} ya tiene guía.`);
  const dni = String(b.dni || '').replace(/\D/g, '');
  if (dni && !/^(\d{8}|\d{9,12})$/.test(dni)) fail(400, 'El DNI tiene 8 números (el carnet de extranjería 9 o 12).');
  // De quién es el DNI (solo DNI peruano de 8)
  let reniec = null;
  if ((dni.length === 8 || (c.env.FACTILIZA_TOKEN && dni.length >= 9)) && !b.guardar) {
    reniec = await nombreDeDni(c.env, st.company_id, dni);
    if (reniec.nombre) reniec.coinciden = cuantasCoinciden(o.nombre, reniec.nombre);
  }
  if (!b.guardar) return c.json({ ok: true, reniec });
  await corregirDatos(c.env, o, { dni, celular: b.celular, nombre: b.nombre, verificado: b.verificado, agencia: b.agencia }, u.id);
  o = await pedidoParaGuia(c.env, o.id, st.id);
  await bump(c.env, st.id);
  return c.json({ ok: true, fila: { ...(await filaCrear(c.env, o, st.name)), company_id: st.company_id } });
});
// 🔁 Probar DNIs parecidos (un número de más, dos al revés, o los que ella escribió en su chat)
r.post('/guias-pro/dni-parecido', async (c) => {
  await requireUser(c);
  const todas = await tiendasGuias(c);
  const b = await body(c);
  const st = todas.find((s) => s.id === Number(b.store_id));
  if (!st) fail(404, 'No encontré esa tienda.');
  const o = await pedidoParaGuia(c.env, Number(b.order_id), st.id);
  if (!o) fail(404, 'No encontré ese pedido.');
  const sug = o.chat_id ? await numerosDelChat(c.env, o.chat_id, o).catch(() => null) : null;
  return c.json(await dniParecidos(c.env, st.company_id, o, sug?.dni || []));
});
// ✈️/🚛 Pedido de la selva o Arequipa que alguien decide mandar por tierra (o de vuelta por aéreo)
r.post('/guias-pro/tierra', async (c) => {
  const u = await requireUser(c);
  const todas = await tiendasGuias(c);
  const b = await body(c);
  const st = todas.find((s) => s.id === Number(b.store_id));
  if (!st) fail(404, 'No encontré esa tienda.');
  let o = await pedidoParaGuia(c.env, Number(b.order_id), st.id);
  if (!o || o.modo !== 'agencia') fail(404, 'No encontré ese pedido de agencia.');
  if (o.guia) fail(400, `El pedido #${o.number} ya tiene guía.`);
  await c.env.DB.prepare('UPDATE orders SET por_tierra = ?, guia_error = NULL, guia_error_at = NULL WHERE id = ?').bind(b.tierra ? 1 : null, o.id).run();
  await addEvent(c.env, o.id, 'edicion', b.tierra ? '🚛 Su guía sale por TIERRA (lo eligió el equipo)' : '✈️ Su guía sale por AÉREO', u.id);
  o = await pedidoParaGuia(c.env, o.id, st.id);
  await bump(c.env, st.id);
  return c.json({ ok: true, fila: { ...(await filaCrear(c.env, o, st.name)), company_id: st.company_id } });
});
// Ticket oficial de Shalom de una guía creada aquí (sin mandarlo a la clienta). datos=1: lo que Shalom tiene de esa guía pendiente
r.get('/guias-pro/ticket', async (c) => {
  await requireUser(c);
  const st = (await tiendasGuias(c)).find((s) => s.id === Number(c.req.query('store_id')));
  if (!st) fail(404, 'No encontré esa tienda.');
  const o = await c.env.DB.prepare('SELECT id, guia, guia_ose, enviado_at FROM orders WHERE id = ? AND store_id = ?').bind(Number(c.req.query('order_id')), st.id).first();
  if (!o?.guia_ose) fail(404, 'Ese pedido no tiene una guía creada desde aquí.');
  const s = await shpInstanceFor(c.env, st.company_id);
  if (!s) fail(400, 'Falta conectar Shalom Pro.');
  if (c.req.query('datos')) {
    const p = await shpCall(c.env, s.key, 'POST', '/account/pending-shipments', { instanceId: s.instanceId, desde: new Date(o.enviado_at - 29 * 3600e3).toISOString().slice(0, 10) });
    const d = p.data?.data || p.data || {};
    return c.json({ ok: p.ok, guia: Object.values(d).find((x) => x && typeof x === 'object' && String(x.service_order_guia_empresarial || x.guia || '') === String(o.guia)) || null });
  }
  const f = await shpFile(c.env, s.key, `/track/voucher?${new URLSearchParams({ instanceId: s.instanceId, format: 'jpg', ose_id: String(o.guia_ose) })}`);
  if (!f.ok) fail(502, 'Shalom todavía no da el ticket de esa guía. Prueba en unos minutos.');
  return new Response(f.bytes, { headers: { 'content-type': f.type || 'image/jpeg', 'cache-control': 'private, no-store' } });
});
// ✈️ Pasar a aéreo guías que salieron por tierra (selva y Arequipa). Sin items solo dice cuáles se pueden cambiar.
r.post('/guias-pro/aereo', async (c) => {
  const u = await requireUser(c);
  const todas = await tiendasGuias(c);
  const b = await body(c);
  if (!Array.isArray(b.items)) {
    const ids = todas.map((s) => s.id);
    const { results } = await c.env.DB.prepare(
      `SELECT * FROM orders WHERE store_id IN (${ids.map(() => '?').join(',')}) AND modo = 'agencia' AND guia_ose IS NOT NULL AND aviso_espera = 1 AND guia_aerea IS NULL AND enviado_at > ? ORDER BY id DESC LIMIT 300`
    ).bind(...ids, Date.now() - 3 * 864e5).all();
    const lista = [];
    for (const o of results) {
      const ag = await agenciaDe(c.env, o);
      if (puedePasarAereo(o, ag)) lista.push({ order_id: o.id, store_id: o.store_id, tienda: todas.find((s) => s.id === o.store_id)?.name || '', number: o.number, nombre: o.nombre, agencia: ag.name, dep: ag.dep, guia: o.guia, clave: o.clave, enviado_at: o.enviado_at });
    }
    return c.json({ lista });
  }
  const res = [];
  for (const it of b.items.slice(0, 5)) {
    const st = todas.find((s) => s.id === Number(it.store_id));
    if (!st) continue;
    res.push(await pasarAereo(c.env, st, Number(it.order_id), u.id));
    await bump(c.env, st.id);
  }
  return c.json({ resultados: res });
});
// Buscar agencias de Shalom para arreglar la sede de un pedido (✏️ en Crear guías)
r.get('/guias-pro/agencias', async (c) => {
  await requireUser(c);
  const q = String(c.req.query('q') || '').slice(0, 80);
  return c.json({ agencias: (await buscarAgenciasFlex(c.env, q, '', 40)).map(agenciaCorta) });
});
r.post('/guias-pro/crear', async (c) => {
  const u = await requireUser(c);
  const todas = await tiendasGuias(c);
  const b = await body(c);
  const items = (Array.isArray(b.items) ? b.items : []).slice(0, 30).map((x) => ({ order_id: Number(x.order_id), store: todas.find((s) => s.id === Number(x.store_id)), ter_id: x.ter_id || null })).filter((x) => x.order_id && x.store);
  if (!items.length) fail(400, 'Elige al menos un pedido.');
  const res = await crearGuias(c.env, items, u.id);
  const tocadas = new Set();
  for (const x of res) {
    if (!x.ok) continue;
    tocadas.add(x.store_id);
    const st = todas.find((s) => s.id === x.store_id);
    if (x.track && st) c.executionCtx.waitUntil(getOrder(c.env, x.order_id).then((o) => trackOrder(c.env, st, o, u.id)).catch(() => {}));
  }
  for (const id of tocadas) await bump(c.env, id);
  return c.json({ resultados: res.map((x) => ({ ...x, tienda: todas.find((s) => s.id === x.store_id)?.name || '' })) });
});

// Fotos de guías: la IA lee orden, código, DNI y fecha; luego se cruzan solas
r.post('/stores/:id/envios/fotos', async (c) => {
  const st = await storeFor(c, c.req.param('id'), 'any');
  const u = await requireUser(c);
  const form = await c.req.formData();
  const files = form.getAll('fotos').filter((f) => f && typeof f !== 'string' && f.size);
  if (!files.length) fail(400, 'Elige al menos una foto.');
  if (files.length > 10) fail(400, 'Máximo 10 fotos por vez.');
  const qrs = files.map((_, i) => String(form.get(`qr${i}`) || '').slice(0, 200));
  const leidas = await readGuides(c.env, st, files);
  const out = [];
  // ¿Le sale sola a la clienta «Tu pedido fue enviado»? (aviso «Guía enviada» de su tienda)
  const avisos = new Map();
  const avisoOn = async (s) => {
    if (!avisos.has(s.id)) avisos.set(s.id, !!(await loadAutos(c.env, s.id)).find((a) => a.key === 'enviado')?.on);
    return avisos.get(s.id);
  };
  for (const [i, g] of leidas.entries()) {
    if (g.tipo === 'otro' && !g.orden && !g.dni) {
      const x = { ok: false, text: `${g.archivo}: no parece una guía de Shalom u Olva.` };
      // Se guarda igual en «Guías por resolver» (a veces la IA no la lee bien: se puede leer otra vez o escribir el DNI)
      if (/^image\/(jpeg|png|webp)$/.test(files[i].type)) {
        const k = `guias/tmp/${now()}-${i}.${files[i].type.split('/')[1].replace('jpeg', 'jpg')}`;
        if (await c.env.MEDIA.put(k, await files[i].arrayBuffer(), { httpMetadata: { contentType: files[i].type } }).then(() => true).catch(() => false)) {
          x.pend_id = await guardarPend(c.env, { st, userId: u.id, fotoKey: k, guia: { nombre: '', archivo: g.archivo }, motivo: 'La IA no pudo leer la foto (no parece una guía).', candidatos: [] }).catch(() => null);
          x.foto_key = k;
          x.guia = {};
        }
      }
      out.push(x);
      continue;
    }
    const res = await crossAny(c, st, { codigo: g.codigo, dni: g.dni, orden: g.orden, qr: qrs[i] || null, fecha: g.fecha, courier: g.tipo === 'olva' ? 'olva' : 'shalom', nombre: g.nombre, destino: g.destino, celular: g.celular }, u.id);
    if (res.ok) {
      await guardarFotoGuia(c.env, res.id, files[i]).catch((e) => console.error('foto guia', e));
      await trasCruce(c.env, res, u.id).catch((e) => console.error('tras cruce', e));
    }
    if (!res.ok && (res.candidatos?.length || res.nf) && /^image\/(jpeg|png)$/.test(files[i].type)) {
      const k = `guias/tmp/${now()}-${i}.${files[i].type === 'image/png' ? 'png' : 'jpg'}`;
      await c.env.MEDIA.put(k, await files[i].arrayBuffer(), { httpMetadata: { contentType: files[i].type } }).catch(() => {});
      res.foto_key = k;
    }
    if (!res.ok && (res.candidatos?.length || res.nf)) {
      res.guia = { codigo: g.codigo, dni: g.dni, orden: g.orden, qr: qrs[i] || null, fecha: g.fecha, courier: g.tipo === 'olva' ? 'olva' : 'shalom', nombre: g.nombre, destino: g.destino, celular: g.celular };
      // Queda guardada en «Guías por resolver» hasta que alguien la resuelva
      res.pend_id = await guardarPend(c.env, { st, userId: u.id, fotoKey: res.foto_key, guia: res.guia, motivo: res.text, candidatos: res.candidatos }).catch((e) => (console.error('pend', e), null));
    }
    if (res.ok && res.track) c.executionCtx.waitUntil(getOrder(c.env, res.id).then((o) => trackOrder(c.env, res.store, o, u.id)).catch(() => {}));
    if (res.otra) await bump(c.env, res.store.id);
    out.push({ ...sinStore(res), leido: g, ...(res.ok ? { tienda: res.store.name, store_id: res.store.id, aviso: await avisoOn(res.store) } : {}) });
  }
  return c.json({ resultados: out });
});

// «Ya recogió»: buscar y luego marcar
r.post('/stores/:id/envios/buscar', async (c) => {
  const st = await storeFor(c, c.req.param('id'), 'any');
  const b = await body(c);
  if (!String(b.text || '').trim()) fail(400, 'Pega primero los formularios, códigos o DNI.');
  return c.json({ resultados: await findPicked(c.env, st, b.text) });
});

r.post('/stores/:id/envios/recogido', async (c) => {
  const st = await storeFor(c, c.req.param('id'), 'any');
  const u = await requireUser(c);
  const b = await body(c);
  const ids = (Array.isArray(b.ids) ? b.ids : []).map(Number).filter(Boolean).slice(0, 200);
  let n = 0;
  for (const id of ids) {
    const o = await getOrder(c.env, id);
    if (!o || o.store_id !== st.id || o.modo !== 'agencia' || ['recogido', 'cancelado'].includes(o.status)) continue;
    await setOrderStatus(c.env, st, o, 'recogido', u.id, 'marcado en «Ya recogió»');
    n++;
  }
  await bump(c.env, st.id);
  return c.json({ marcados: n });
});

// Acciones rápidas de la tarjeta: seguimiento del día, no quiere recoger, remitente
r.post('/pedidos/:id/envio', async (c) => {
  const o = await getOrder(c.env, c.req.param('id'));
  if (!o || o.modo !== 'agencia') fail(404, 'Ese envío no existe.');
  const st = await storeFor(c, o.store_id, 'any');
  const u = await requireUser(c);
  const b = await body(c);
  let seg = [];
  try {
    seg = JSON.parse(o.seg || '[]') || [];
  } catch {}
  const sets = {};
  if (b.accion === 'seg_add') {
    seg.push(now());
    sets.seg = JSON.stringify(seg.slice(-30));
    await addEvent(c.env, o.id, 'nota', `Seguimiento día ${seg.length}`, u.id);
  } else if (b.accion === 'seg_pop') {
    seg.pop();
    sets.seg = seg.length ? JSON.stringify(seg) : null;
  } else if (b.accion === 'no_quiere') {
    sets.no_quiere = o.no_quiere ? 0 : 1;
    await addEvent(c.env, o.id, 'nota', sets.no_quiere ? 'La clienta no quiere recoger' : 'Se quitó «no quiere recoger»', u.id);
  } else if (b.accion === 'rem') {
    sets.rem = String(b.rem || '').slice(0, 20) || null;
  } else if (b.accion === 'datos') {
    if ('dni' in b) sets.dni = String(b.dni || '').replace(/\D/g, '').slice(0, 12) || null;
    if ('celular' in b) sets.celular = String(b.celular || '').replace(/\D/g, '').slice(-11) || null;
  } else fail(400, 'Acción desconocida.');
  const keys = Object.keys(sets);
  await c.env.DB.prepare(`UPDATE orders SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).bind(...keys.map((k) => sets[k]), now(), o.id).run();
  await bump(c.env, st.id);
  return c.json({ envio: compact(await getOrder(c.env, o.id)) });
});

// Cambio rápido de estado desde la tarjeta
r.post('/pedidos/:id/envio-estado', async (c) => {
  const o = await getOrder(c.env, c.req.param('id'));
  if (!o || o.modo !== 'agencia') fail(404, 'Ese envío no existe.');
  const st = await storeFor(c, o.store_id, 'any');
  const u = await requireUser(c);
  const b = await body(c);
  const ok = ['por_pagar', 'validado', 'enviado', 'en_camino', 'en_agencia', 'falta_abonar', 'recogido', 'no_recogido', 'cancelado'];
  if (!ok.includes(b.status)) fail(400, 'Ese estado no existe.');
  const cur = await setOrderStatus(c.env, st, o, b.status, u.id);
  return c.json({ envio: compact(cur), pedido: shape(cur) });
});

// Pasar los datos del artifact «Guías Shalom» (se puede repetir: no duplica)
r.post('/stores/:id/envios/importar', async (c) => {
  const st = await storeFor(c, c.req.param('id'), 'config');
  const u = await requireUser(c);
  let data = await body(c);
  if (typeof data.gz === 'string') {
    const bin = Uint8Array.from(atob(data.gz), (ch) => ch.charCodeAt(0));
    const txt = await new Response(new Blob([bin]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
    data = JSON.parse(txt);
  }
  if (!Array.isArray(data.g) && !Array.isArray(data.r)) fail(400, 'Ese archivo no tiene guías del artifact.');
  return c.json(await importArtifact(c.env, st, data, u.id));
});

export default r;
