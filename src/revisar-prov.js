// ✅ PROVINCIA solo con datos completos (14 dic 2026, pedido de Jordan): antes de agendar un pedido de provincia se revisa
// que tenga todo lo que pide la guía de Shalom/Olva: agencia real, DNI correcto, celular y nombre con sus DOS apellidos.
// Si falta algo, la etiqueta no se pone y sale una ventanita en el chat para completarlo (la asesora se lo pide a la clienta
// por el chat). Lima no se revisa. Así «Crear guías» sale sin tener que corregir uno por uno.
import { now, fail, armarSede, sedeCorta, clip } from './util.js';
import { draftFromChat, varsFromForm, addEvent } from './orders.js';
import { agenciaDe, partirNombre, numerosDelChat, buscarAgenciasFlex, agenciaCorta, corregir } from './crearguias.js';
import { matchAgency } from './shalom.js';
import { aplicarFix } from './agendar.js';

const dig = (s) => String(s || '').replace(/\D/g, '');
const nrm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const parse = (s) => {
  try {
    return JSON.parse(s || '{}') || {};
  } catch {
    return {};
  }
};

// Pedido abierto del chat (el mismo que agarra pedidoAlAgendar)
const abierto = (env, chatId) =>
  env.DB.prepare("SELECT * FROM orders WHERE chat_id = ? AND status NOT IN ('cancelado') AND created_at > ? ORDER BY id DESC LIMIT 1").bind(chatId, now() - 7 * 864e5).first();

// Lo que quedaría en el pedido si se agenda ahora (sin crear nada)
async function datosDe(env, store, chat) {
  const vars = parse(chat.bot_vars);
  const o = await abierto(env, chat.id);
  if (o) {
    if (o.guia) return { ya: true };
    return { order_id: o.id, nombre: o.nombre || '', dni: o.dni || '', celular: o.celular || '', sede: o.sede || '', ciudad: o.ciudad || '', courier: o.courier || 'shalom', un: !!vars.__un_apellido };
  }
  const f = await env.DB.prepare("SELECT body FROM messages WHERE chat_id = ? AND direction = 'out' AND body LIKE '%Pedido:%' AND (body LIKE '%Cantidad%' OR body LIKE '%Monto total%') ORDER BY id DESC LIMIT 1").bind(chat.id).first();
  const v = { ...vars };
  if (f?.body) Object.assign(v, varsFromForm(f.body));
  aplicarFix(v);
  const d = draftFromChat({ ...chat, bot_vars: JSON.stringify(v) }, store);
  return { nombre: d.nombre || '', dni: d.dni || '', celular: d.celular || '', sede: d.sede || '', ciudad: d.ciudad || v.destino || '', courier: v.courier === 'olva' ? 'olva' : 'shalom', un: !!vars.__un_apellido };
}

async function olvaDe(env, sede, ciudad) {
  const s = String(sede || '').trim();
  if (!s) return null;
  const { results } = await env.DB.prepare('SELECT id, dep, prov, dist, name, address FROM olva_agencies').all();
  const c = nrm(sedeCorta(s));
  const hit = results.find((r) => nrm(armarSede(r.name, r.dist || r.prov, r.dep)) === c || nrm(r.name) === c);
  if (hit) return hit;
  const m = await matchAgency(env, s, ciudad || '', 'olva').catch(() => null);
  return m?.agencia?.id ? results.find((r) => r.id === m.agencia.id) || m.agencia : null;
}

const palabras = (n) => String(n || '').replace(/[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ ]/g, ' ').split(/\s+/).filter((w) => w.length > 1 && !/^(de|del|la|las|los|y)$/i.test(w));

export async function faltaProv(env, d) {
  const falta = [];
  if (!/^(\d{8}|\d{9,12})$/.test(dig(d.dni))) falta.push('dni');
  if (!/^9\d{8}$/.test(dig(d.celular).slice(-9))) falta.push('celular');
  if (!partirNombre(d.nombre)) falta.push('nombre');
  else if (palabras(d.nombre).length < 3 && !d.un) falta.push('apellidos');
  const ag = d.courier === 'olva' ? await olvaDe(env, d.sede, d.ciudad) : await agenciaDe(env, { sede: d.sede, ciudad: d.ciudad });
  if (!ag) falta.push('agencia');
  return falta;
}

// ¿Se puede agendar en provincia? { ok } o { ok:false, falta, datos, sugerencias, ag_sug }
// `cour` = el courier que la asesora tiene elegido en la ventanita (para sugerir las agencias de ese)
export async function revisarProvincia(env, store, chat, cour) {
  const d = await datosDe(env, store, chat);
  if (d.ya) return { ok: true };
  const falta = await faltaProv(env, d);
  if (!falta.length) return { ok: true };
  const out = { ok: false, falta, datos: { ...d, celular: dig(d.celular).slice(-9) }, shopify: store.canal === 'shopify' };
  if (falta.includes('dni') || falta.includes('celular')) out.sugerencias = await numerosDelChat(env, chat.id, d).catch(() => null);
  if (falta.includes('agencia')) {
    out.ag_courier = cour === 'olva' || cour === 'shalom' ? cour : d.courier === 'olva' ? 'olva' : 'shalom';
    if (out.ag_courier === 'olva') {
      out.ag_sug = await buscarOlva(env, d.sede, 8).catch(() => []);
      if (!out.ag_sug.length && d.ciudad) out.ag_sug = await buscarOlva(env, d.ciudad, 8).catch(() => []);
    } else out.ag_sug = (await buscarAgenciasFlex(env, d.sede, d.ciudad, 8).catch(() => [])).map(agenciaCorta);
  }
  return out;
}

// Guarda lo que completó la asesora: en el pedido abierto (si hay) y en el chat (para cuando se cree el pedido)
export async function guardarDatosProv(env, store, chat, b, userId) {
  const set = {};
  if (b.dni != null && String(b.dni).trim()) {
    const x = dig(b.dni);
    if (!/^(\d{8}|\d{9,12})$/.test(x)) fail(400, 'El DNI tiene 8 números (el carnet de extranjería 9 o 12).');
    set.dni = x;
  }
  if (b.celular != null && String(b.celular).trim()) {
    const x = dig(b.celular).slice(-9);
    if (!/^9\d{8}$/.test(x)) fail(400, 'El celular tiene 9 números y empieza con 9.');
    set.celular = x;
  }
  if (b.nombre != null && String(b.nombre).trim()) {
    const x = clip(String(b.nombre).replace(/\s+/g, ' ').trim(), 80);
    if (!partirNombre(x)) fail(400, 'Escribe el nombre y los apellidos.');
    if (palabras(x).length < 3 && !b.un_apellido) fail(400, 'Faltan los dos apellidos. Si de verdad tiene uno solo, marca «Tiene un solo apellido».');
    set.nombre = x;
  }
  if (b.agencia) {
    const ag = await env.DB.prepare('SELECT id, ext_id, dep, prov, dist, name FROM shalom_agencies WHERE id = ?').bind(Number(b.agencia)).first();
    if (!ag) fail(400, 'No encontré esa agencia de Shalom. Búscala otra vez.');
    set.sede = armarSede(ag.name, ag.dist || ag.prov, ag.dep);
    set.courier = 'shalom';
  } else if (b.olva) {
    const ag = await env.DB.prepare('SELECT id, dep, prov, dist, name FROM olva_agencies WHERE id = ?').bind(Number(b.olva)).first();
    if (!ag) fail(400, 'No encontré esa agencia de Olva. Búscala otra vez.');
    set.sede = armarSede(ag.name, ag.dist || ag.prov, ag.dep);
    set.courier = 'olva';
  }
  const vars = parse(chat.bot_vars);
  const fix = { ...(vars.__fix || {}) };
  for (const [k, v] of Object.entries(set)) fix[k === 'sede' ? 'sede_shalom' : k] = v;
  vars.__fix = fix;
  if (b.un_apellido) vars.__un_apellido = 1;
  await env.DB.prepare('UPDATE chats SET bot_vars = ?, updated_at = ? WHERE id = ?').bind(JSON.stringify(vars), now(), chat.id).run();
  const o = await abierto(env, chat.id);
  if (o && !o.guia) {
    const keys = Object.keys(set).filter((k) => set[k] !== o[k]);
    if (keys.length) {
      await env.DB.prepare(`UPDATE orders SET ${keys.map((k) => `${k} = ?`).join(', ')}, modo = CASE WHEN modo = 'lima' THEN 'agencia' ELSE modo END, updated_at = ? WHERE id = ?`)
        .bind(...keys.map((k) => set[k]), now(), o.id).run();
      const nom = { dni: 'DNI', celular: 'celular', nombre: 'nombre', sede: 'agencia', courier: 'courier' };
      await addEvent(env, o.id, 'edicion', `Completó antes de agendar: ${keys.map((k) => `${nom[k]} (${o[k] || 'vacío'} → ${set[k]})`).join(', ')}`, userId);
    }
  }
  return revisarProvincia(env, store, { ...chat, bot_vars: JSON.stringify(vars) }, b.courier);
}

// Buscar agencias de Olva por texto (la de Shalom usa buscarAgenciasFlex). Primero las que tienen todas las palabras; si
// ninguna las tiene todas («Bagua Capital»: Olva la llama «Bagua Chica»), las que más se parecen, con faltas corregidas.
const APODOS = [[/\bbagua\s+(la\s+)?capital\b/g, 'bagua chica']]; // cómo le dice la gente → cómo figura en Olva
export async function buscarOlva(env, q, limit = 30) {
  let t = nrm(q);
  let apodo = false;
  for (const [re, x] of APODOS) t = t.replace(re, () => ((apodo = true), x));
  const w = [...new Set(t.split(/[^a-z0-9]+/).filter((x) => x.length >= 3 && x !== 'olva'))];
  if (!w.length) return [];
  const { results } = await env.DB.prepare('SELECT id, dep, prov, dist, name, address, search FROM olva_agencies').all();
  const filas = results.map((r) => ({ r, s: nrm(r.search), lugar: nrm(`${r.name} ${r.dist} ${r.prov}`) }));
  let hits = filas.filter((f) => w.every((x) => f.s.includes(x)));
  if (!hits.length || apodo) {
    const vocab = [...new Set(filas.flatMap((f) => f.lugar.split(/[^a-z0-9]+/)).filter((x) => x.length >= 4))];
    const ws = w.map((x) => corregir(x, { vocab }));
    const punt = (f) => ws.reduce((a, x) => a + (new RegExp(`\\b${x}\\b`).test(f.lugar) ? 3 : 0), 0);
    hits = filas.map((f) => ({ ...f, p: punt(f) })).filter((f) => f.p).sort((a, b) => b.p - a.p);
  }
  return hits.slice(0, limit).map(({ r }) => ({ id: r.id, sede: armarSede(r.name, r.dist || r.prov, r.dep), lugar: [r.dist, r.prov, r.dep].filter(Boolean).join(', '), address: r.address || '' }));
}
