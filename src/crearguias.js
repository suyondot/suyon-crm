// Crear guías de Shalom desde Control Total (Shalom API → cuenta de Shalom Pro de la empresa).
// Clave de recojo: si la empresa tiene «claves por día» (Jordan: lun/mié/vie 1010 · mar/jue/sáb/dom 5050),
// todas las guías del día llevan esa clave y se crean en lote (POST /account/register-bulk = 1 operación por lote).
// Si no, cada guía lleva su clave al azar (POST /account/register = 1 operación por guía).
// La clave queda en el pedido (orders.clave) y se ve arriba del chat con un candado.
// Al crearse: linkGuide (pedido → Enviado, rastreo). El aviso «Guía enviada» con la guía virtual (ticket oficial de Shalom)
// espera a que el rastreo diga que Shalom recibió el paquete (aviso_espera = 1 → rastreo.js).
import { reniec } from './factiliza.js';
import { now, fail, armarSede, sedeCorta, localParts } from './util.js';
import { strip } from './catalogo.js';
import { matchAgency } from './shalom.js';
import { shpInstanceFor, shpCall, shpError, grupoDe } from './shalompro.js';
import { linkGuide } from './envios.js';
import { addEvent } from './orders.js';

const nrm = (s) => strip(String(s || '')).replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const dig = (s) => String(s || '').replace(/\D/g, '');

export const CONTENIDOS = ['SOBRE', 'PAQUETE XXS', 'PAQUETE XS', 'PAQUETE S', 'PAQUETE M', 'PAQUETE L'];
export const DECLARACIONES = ['Ropa (Uso personal)', 'Calzado (Uso personal)', 'Cosméticos / Bisutería (Uso personal)', 'Juguetes (Uso personal)', 'Electrodomésticos (Uso personal)', 'Herramientas / Ferretería (Uso personal)', 'Repuestos (Uso personal)', 'Documentos (Uso personal)'];
export const CFG_DEF = { origen: null, contenido: 'PAQUETE XS', declaracion: 'Ropa (Uso personal)', claves: null };

export async function cfgDe(env, companyId) {
  const r = await env.DB.prepare('SELECT shp_cfg FROM companies WHERE id = ?').bind(companyId).first();
  let c = {};
  try {
    c = JSON.parse(r?.shp_cfg || '{}');
  } catch {}
  return { ...CFG_DEF, ...c };
}

export async function guardarCfg(env, companyId, b) {
  const cur = await cfgDe(env, companyId);
  const next = { ...cur };
  if ('contenido' in b) {
    if (!CONTENIDOS.includes(b.contenido)) fail(400, 'Elige un tamaño de paquete de la lista.');
    next.contenido = b.contenido;
  }
  if ('declaracion' in b) {
    if (!DECLARACIONES.includes(b.declaracion)) fail(400, 'Elige qué contiene el paquete de la lista.');
    next.declaracion = b.declaracion;
  }
  if ('claves' in b) {
    if (!b.claves) next.claves = null;
    else {
      const c = {};
      for (const k of ['lmv', 'mjs']) {
        const v = String(b.claves[k] || '').trim();
        if (!/^\d{4}$/.test(v)) fail(400, 'Cada clave de recojo son 4 números.');
        const d = [...v].map(Number);
        if (d.every((x, i) => i === 0 || x === d[i - 1] + 1) || d.every((x, i) => i === 0 || x === d[i - 1] - 1)) fail(400, `Shalom no acepta claves seguidas como ${v}.`);
        c[k] = v;
      }
      next.claves = c;
    }
  }
  if ('tel_codigo' in b) {
    // (23 dic, Jordan) Celular del equipo donde Shalom manda el código cuando el bot pide «que recoja otra persona» o «otra agencia»
    const t = String(b.tel_codigo || '').replace(/\D/g, '').replace(/^51(?=9\d{8}$)/, '');
    if (t && !/^9\d{8}$/.test(t)) fail(400, 'El celular son 9 números y empieza con 9.');
    next.tel_codigo = t || null;
  }
  if ('origen' in b) {
    const a = b.origen ? await env.DB.prepare('SELECT ext_id, name, dist, dep FROM shalom_agencies WHERE ext_id = ?').bind(String(b.origen)).first() : null;
    if (b.origen && !a) fail(400, 'No encontré esa agencia de origen.');
    next.origen = a ? { ter_id: Number(a.ext_id), name: armarSede(a.name, a.dist, a.dep) } : null;
  }
  await env.DB.prepare('UPDATE companies SET shp_cfg = ? WHERE id = ?').bind(JSON.stringify(next), companyId).run();
  return next;
}

// La configuración que manda para una empresa: la suya o, si no tiene origen/claves, la de otra empresa del grupo de guías
export async function cfgEfectivo(env, companyId) {
  const own = await cfgDe(env, companyId);
  if (own.origen && own.claves && own.tel_codigo) return { ...own, de: companyId };
  let tel = own.tel_codigo || null;
  let base = null;
  for (const g of await grupoDe(env, companyId)) {
    if (g === Number(companyId)) continue;
    const c = await cfgDe(env, g);
    tel = tel || c.tel_codigo || null;
    if (!base && (c.origen || c.claves)) base = { c, g };
  }
  if (own.origen && own.claves) return { ...own, tel_codigo: tel, de: companyId };
  if (base) return { ...base.c, origen: own.origen || base.c.origen, claves: own.claves || base.c.claves, tel_codigo: tel, de: base.g };
  if (tel) return { ...own, tel_codigo: tel, de: companyId };
  return { ...own, de: companyId };
}

// Clave del día (hora de Lima): lun/mié/vie · mar/jue/sáb; el domingo sale como sábado (Jordan, 8 dic).
// Una clave distinta (p. ej. 2525 cuando un día no se pudo registrar) se pone a mano en esa guía (orders.clave).
export function claveDelDia(claves, t = now(), tz = 'America/Lima') {
  if (!claves) return null;
  const dow = localParts(t, tz).dow;
  return [1, 3, 5].includes(dow) ? claves.lmv : claves.mjs;
}

// Clave de una guía ya enviada: la guardada o la del día en que salió
export function claveDe(o, claves) {
  if (o?.clave) return o.clave;
  if (o?.courier === 'olva') return null; // Olva: su clave es la que se puso en la tienda Olva, no la del día de Shalom
  const t = o?.enviado_at || o?.guia_at;
  return t ? claveDelDia(claves, t) : null;
}

// Clave de recojo: 4 números, nunca seguidos (1234/4321) ni repetidos (1111), ni 8002 (la que pone Shalom por defecto)
export function claveNueva(rnd = Math.random) {
  for (;;) {
    const c = String(Math.floor(rnd() * 10000)).padStart(4, '0');
    const d = [...c].map(Number);
    const up = d.every((x, i) => i === 0 || x === d[i - 1] + 1);
    const down = d.every((x, i) => i === 0 || x === d[i - 1] - 1);
    if (up || down || new Set(d).size === 1 || c === '8002') continue;
    return c;
  }
}

// «Rosalba Molina Aragón de Luna» → nombres «ROSALBA», paterno «MOLINA», materno «ARAGON DE LUNA»
export function partirNombre(n) {
  const w = String(n || '').toUpperCase().replace(/[^A-ZÁÉÍÓÚÜÑ ]/g, ' ').split(/\s+/).filter(Boolean);
  const T = [];
  for (let i = 0; i < w.length; i++) {
    if (['DE', 'DEL', 'LA', 'LAS', 'LOS', 'Y'].includes(w[i]) && T.length && i < w.length - 1) {
      // «de Luna» se pega a la palabra siguiente
      let j = i;
      const p = [];
      while (j < w.length && ['DE', 'DEL', 'LA', 'LAS', 'LOS', 'Y'].includes(w[j])) p.push(w[j++]);
      if (j < w.length) p.push(w[j]);
      T.push(p.join(' '));
      i = j;
    } else T.push(w[i]);
  }
  if (!T.length) return null;
  if (T.length === 1) return null; // Shalom pide al menos un apellido
  if (T.length === 2) return { name: T[0], firstname: T[1], lastname: '' };
  return { name: T.slice(0, T.length - 2).join(' '), firstname: T[T.length - 2], lastname: T[T.length - 1] };
}

// Agencias de Shalom guardadas (con su ter_id = ext_id), en memoria por un rato
let CAT = null;
async function catalogo(env) {
  // Antes contaba la tabla en CADA pedido de la lista (cientos de lecturas): ahora se revisa cada 5 minutos
  if (CAT && CAT.rows.length && !env.TEST_MODE && Date.now() - CAT.visto < 5 * 60e3) return CAT.rows;
  const st = await env.DB.prepare('SELECT COUNT(*) AS n, MAX(updated_at) AS at FROM shalom_agencies').first();
  if (CAT && CAT.n === st?.n && CAT.at === st?.at) {
    CAT.visto = Date.now();
    return CAT.rows;
  }
  const { results } = await env.DB.prepare('SELECT id, ext_id, dep, prov, dist, name, address FROM shalom_agencies').all();
  CAT = { visto: Date.now(), n: st?.n, at: st?.at, rows: results.map((r) => ({ ...r, corta: nrm(armarSede(r.name, r.dist || r.prov, r.dep)), nn: nrm(r.name) })) };
  return CAT.rows;
}

// ✈️ (26 dic, Jordan) A la selva y a Arequipa las guías van SOLO por aéreo (por tierra demoran ~10 días). La clave es la del día.
// Shalom API marca aéreo cuando el destino lleva un 0 delante (ter_id 460 → «0460»); una por una, además aereo: 1.
export const AEREO_DEPS = new Set(['loreto', 'ucayali', 'san martin', 'madre de dios', 'amazonas', 'arequipa']);
export const vaAereo = (o, ag) => !o?.por_tierra && AEREO_DEPS.has(nrm(ag?.dep));
const destinoDe = (x) => `${x.aereo ? '0' : ''}${x.ag.ter_id}`;
export const SIN_AEREO = 'Shalom no aceptó el envío aéreo a esta agencia. Elige otra agencia de su ciudad o toca «🚛 Registrar por tierra».';
// (26 dic, Jordan) Primero aéreo; si Shalom no lo acepta en esa agencia, sale por TIERRA en el mismo registro: un paquete nunca
// se queda sin guía (en la agencia casi no hay señal para resolverlo). por_tierra = 2 → lo decidió el sistema; 1 → el equipo.
async function aTierra(env, x, userId) {
  x.aereo = false;
  x.cayoTierra = true;
  await env.DB.prepare('UPDATE orders SET por_tierra = 2 WHERE id = ?').bind(x.o.id).run();
  await addEvent(env, x.o.id, 'edicion', '🚛 Shalom no aceptó el envío aéreo a esta agencia: su guía sale por TIERRA', userId).catch(() => {});
}
const noAereo = (d) => /air_route|a[eé]re[oa]/i.test(typeof d === 'string' ? d : JSON.stringify(d || ''));

// A qué agencia de Shalom va el pedido (por la sede guardada)
export async function agenciaDe(env, o) {
  const sede = String(o.sede || '').trim();
  if (!sede) return null;
  const rows = await catalogo(env);
  const out = (r) => (r?.ext_id ? { ter_id: Number(r.ext_id), name: armarSede(r.name, r.dist || r.prov, r.dep), dist: r.dist, dep: r.dep } : null);
  const corta = nrm(sedeCorta(sede));
  let m = rows.filter((r) => r.corta === corta);
  if (m.length === 1) return out(m[0]);
  // formato viejo «NOMBRE — dirección (DIST, PROV, DEP)»
  const pre = nrm(sede.split('—')[0]);
  const lugar = nrm(sede);
  m = rows.filter((r) => r.nn === pre);
  if (m.length > 1) m = m.filter((r) => !r.dist || lugar.includes(nrm(r.dist)));
  if (m.length === 1) return out(m[0]);
  const x = await matchAgency(env, sede, o.ciudad || '').catch(() => null);
  if (x?.agencia?.id) return out(rows.find((r) => r.id === x.agencia.id));
  return null;
}

const ESTADOS_OK = ['validado'];

// Pedidos de agencia (Shalom) agendados sin guía, listos para crear guía, en estas tiendas
const COLS_CREAR = 'id, store_id, chat_id, number, nombre, dni, celular, sede, ciudad, distrito, items, total, adelanto, courier, status, status_at, created_at, guia_creando, por_tierra';
export async function porCrear(env, stores) {
  if (!stores.length) return [];
  const ids = stores.map((s) => s.id);
  const { results } = await env.DB.prepare(
    `SELECT ${COLS_CREAR}
     FROM orders WHERE store_id IN (${ids.map(() => '?').join(',')}) AND modo = 'agencia' AND status IN ('validado') AND guia IS NULL
       AND COALESCE(courier, 'shalom') = 'shalom' AND COALESCE(status_at, created_at) > ? ORDER BY COALESCE(status_at, created_at) DESC LIMIT 300`
  ).bind(...ids, now() - 7 * 864e5).all();
  const name = Object.fromEntries(stores.map((s) => [s.id, s.name]));
  const out = [];
  for (const o of results) out.push(await filaCrear(env, o, name[o.store_id] || ''));
  return out;
}

// Lo que le falta a un pedido para crear su guía
function faltaDe(o, ag) {
  const falta = [];
  if (!/^(\d{8}|\d{9,12})$/.test(dig(o.dni))) falta.push('DNI');
  if (!/^9\d{8}$/.test(dig(o.celular).slice(-9))) falta.push('celular');
  if (!partirNombre(o.nombre)) falta.push('nombre');
  if (!ag) falta.push('agencia');
  return falta;
}

// Una fila de «Crear guías». Si le falta el DNI o el celular, se buscan en lo que ella escribió en su chat.
export async function filaCrear(env, o, tienda) {
  const ag = (await agenciaDe(env, o)) || (await resolverAgencia(env, o, { ia: false }).catch(() => null));
  const falta = faltaDe(o, ag);
  let it = [];
  try {
    it = JSON.parse(o.items || '[]');
  } catch {}
  const row = {
    order_id: o.id, store_id: o.store_id, tienda, number: o.number, nombre: o.nombre, dni: o.dni, celular: o.celular, sede: o.sede,
    agendado_at: o.status_at || o.created_at, agencia: ag, aereo: vaAereo(o, ag), por_tierra: !!o.por_tierra, falta, prendas: it.reduce((s, i) => s + (Number(i.cantidad) || 1), 0) || 1, creando: o.guia_creando && now() - o.guia_creando < 3 * 60e3,
  };
  if ((falta.includes('DNI') || falta.includes('celular')) && o.chat_id) row.sugerencias = await numerosDelChat(env, o.chat_id, o).catch(() => null);
  if (falta.includes('agencia')) {
    row.ciudad = o.ciudad || '';
    row.ag_sug = await sugerirAgencias(env, o).catch(() => []);
  }
  return row;
}

// Agencias posibles para un pedido cuya sede no se reconoce («Belén 102»): por lo que escribió + su ciudad
const AG_STOP = new Set(['shalom', 'olva', 'agencia', 'sede', 'av', 'avenida', 'jr', 'jiron', 'calle', 'psje', 'pasaje', 'mz', 'lt', 'nro', 'frente', 'cerca', 'altura', 'de', 'del', 'la', 'el', 'los', 'las', 'y', 'en']);
export async function sugerirAgencias(env, o) {
  return (await buscarAgenciasFlex(env, o.sede, o.ciudad, 8)).map(agenciaCorta);
}

// Busca agencias por lo que escribió la clienta, aunque tenga faltas («Pacuarpata» = Paucarpata, «Belen» = Belén):
// cada palabra se compara con el nombre, la dirección y el lugar de las 565 agencias guardadas (en memoria).
const pal = (t) => nrm(t).split(' ').filter((w) => w.length > 2 && !AG_STOP.has(w) && !/^\d+$/.test(w));
function casi(a, b) {
  // distancia de edición con cambio de 2 letras vecinas (Damerau), cortando apenas pasa de 2
  if (Math.abs(a.length - b.length) > 2) return 9;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const c = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + c);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}
let IDX = null;
async function indiceAgencias(env) {
  const rows = await catalogo(env);
  if (IDX?.rows === rows) return IDX;
  const items = rows.map((r) => ({ r, lugar: new Set(pal(`${r.dist} ${r.prov} ${r.dep}`)), nom: new Set(pal(r.name)), dir: new Set(pal(r.address)) }));
  const vocab = new Set();
  for (const x of items) for (const set of [x.lugar, x.nom, x.dir]) for (const w of set) if (w.length >= 4) vocab.add(w);
  IDX = { rows, items, vocab: [...vocab] };
  return IDX;
}
export function corregir(w, I) {
  if (w.length < 4 || I.vocab.includes(w)) return w;
  let best = null;
  let bd = w.length >= 7 ? 2 : 1;
  for (const v of I.vocab) {
    const dd = casi(w, v);
    if (dd <= bd) (best = v), (bd = dd);
  }
  return best || w;
}
export async function buscarAgenciasFlex(env, texto, ciudad = '', limit = 12) {
  const I = await indiceAgencias(env);
  const ws = [...new Set(pal(texto).map((w) => corregir(w, I)))];
  const cs = [...new Set(pal(ciudad).map((w) => corregir(w, I)))];
  if (!ws.length && !cs.length) return [];
  const out = [];
  for (const x of I.items) {
    let s = 0;
    let hit = 0;
    for (const w of ws) {
      if (x.lugar.has(w)) (s += 4), hit++;
      else if (x.nom.has(w)) (s += 4), hit++;
      else if (x.dir.has(w)) (s += 3), hit++;
    }
    let enCiudad = 0;
    for (const c of cs) if (x.lugar.has(c) || x.nom.has(c)) enCiudad = 1;
    if (ws.length && !hit) continue;
    if (!ws.length && !enCiudad) continue;
    s += enCiudad * 2;
    out.push({ s, x });
  }
  out.sort((a, b) => b.s - a.s || String(a.x.r.name).localeCompare(String(b.x.r.name)));
  return out.slice(0, limit).map((o) => o.x.r);
}
export const agenciaCorta = (a) => ({ id: a.id, sede: armarSede(a.name, a.dist || a.prov, a.dep), lugar: [a.dist, a.prov, a.dep].filter(Boolean).join(', '), address: a.address || '' });

// Números que la clienta escribió en su chat: DNI (8), carnet (9 que no empieza con 9, o 12) y celular (9 con 9)
export async function numerosDelChat(env, chatId, o = {}) {
  const { results } = await env.DB.prepare("SELECT body FROM messages WHERE chat_id = ? AND direction = 'in' AND body IS NOT NULL ORDER BY id DESC LIMIT 60").bind(chatId).all();
  const dnis = [];
  const cels = [];
  const tiene = new Set([dig(o.dni), dig(o.celular).slice(-9)]);
  for (const m of results) {
    const t = String(m.body || '').replace(/(\d)[\s.\-]+(?=\d)/g, '$1');
    for (const n of t.match(/\d{8,12}/g) || []) {
      if (tiene.has(n)) continue;
      if (n.length === 9 && n[0] === '9') {
        if (!cels.includes(n)) cels.push(n);
      } else if (n.length === 8 || (n.length >= 9 && n.length <= 12 && !(n.length === 11 && n.startsWith('51')))) {
        if (!dnis.includes(n)) dnis.push(n);
      }
    }
  }
  const s = { dni: dnis.slice(0, 3), celular: cels.slice(0, 2) };
  return s.dni.length || s.celular.length ? s : null;
}

// ¿De quién es este DNI? Se pregunta a Shalom API (consulta de su plan). Devuelve { nombre } o { error }.
export async function nombreDeDni(env, companyId, dni) {
  // Primero Factiliza (RENIEC; también carnet de extranjería). Si no está o falla, Shalom API (solo DNI de 8).
  const f = await reniec(env, dni).catch(() => null);
  if (f?.nombre) return { nombre: f.nombre, fuente: 'reniec' };
  if (!/^\d{8}$/.test(dig(dni))) return { error: f?.error || 'Solo puedo revisar un DNI de 8 números.' };
  const s = await shpInstanceFor(env, companyId);
  if (!s) return { error: 'Falta conectar Shalom Pro para revisar el DNI.' };
  const r = await shpCall(env, s.key, 'GET', `/account/dni/${encodeURIComponent(dni)}?${new URLSearchParams({ instanceId: s.instanceId })}`);
  if (!r.ok) return { error: r.status === 404 ? 'Shalom no encontró ese DNI.' : shpError(r) };
  const d = r.data?.data ?? r.data?.result ?? r.data ?? {};
  const x = Array.isArray(d) ? d[0] || {} : d;
  const v = (...ks) => ks.map((k) => x[k]).find((y) => typeof y === 'string' && y.trim());
  let nombre = v('nombre_completo', 'nombreCompleto', 'fullName', 'full_name', 'nombreCompletoPersona', 'name', 'razon_social', 'razonSocial');
  if (!nombre) {
    const partes = [v('nombres', 'names', 'firstname', 'first_name', 'nombre'), v('apellidoPaterno', 'apellido_paterno', 'paterno', 'lastname', 'last_name'), v('apellidoMaterno', 'apellido_materno', 'materno')].filter(Boolean);
    if (v('apellidos', 'surnames')) partes.splice(1, 2, v('apellidos', 'surnames'));
    nombre = partes.join(' ');
  }
  nombre = String(nombre || '').replace(/\s+/g, ' ').trim();
  return nombre ? { nombre } : { error: 'Shalom no devolvió un nombre para ese DNI.' };
}

// Cuántas palabras del nombre del pedido están en el nombre del DNI
export function cuantasCoinciden(a, b) {
  const A = nrm(a).split(' ').filter((w) => w.length > 2);
  const B = new Set(nrm(b).split(' ').filter((w) => w.length > 2));
  return A.filter((w) => B.has(w)).length;
}

// Corregir DNI / celular / nombre desde «Crear guías» (solo pedidos de agencia Validado sin guía)
export async function corregirDatos(env, o, b, userId) {
  const set = {};
  if (b.dni != null && String(b.dni).trim() !== '') {
    const d = dig(b.dni);
    if (!/^(\d{8}|\d{9,12})$/.test(d)) fail(400, 'El DNI tiene 8 números (el carnet de extranjería 9 o 12).');
    if (d !== dig(o.dni)) set.dni = d;
  }
  if (b.celular != null && String(b.celular).trim() !== '') {
    const c = dig(b.celular).slice(-9);
    if (!/^9\d{8}$/.test(c)) fail(400, 'El celular tiene 9 números y empieza con 9.');
    if (c !== dig(o.celular).slice(-9)) set.celular = c;
  }
  if (b.nombre != null && String(b.nombre).trim() !== '') {
    const n = String(b.nombre).replace(/\s+/g, ' ').trim().slice(0, 80);
    if (!partirNombre(n)) fail(400, 'Escribe el nombre y el apellido.');
    if (n !== o.nombre) set.nombre = n;
  }
  if (b.agencia) {
    const ag = await env.DB.prepare('SELECT id, ext_id, dep, prov, dist, name FROM shalom_agencies WHERE id = ?').bind(Number(b.agencia)).first();
    if (!ag?.ext_id) fail(400, 'No encontré esa agencia de Shalom. Búscala otra vez.');
    const sede = armarSede(ag.name, ag.dist || ag.prov, ag.dep);
    if (sede !== o.sede) set.sede = sede;
    if (sede !== o.sede && o.por_tierra === 2) set.por_tierra = null; // otra agencia: se vuelve a probar por aéreo
    if (o.courier && o.courier !== 'shalom') set.courier = 'shalom';
  }
  const keys = Object.keys(set);
  if (!keys.length) return false;
  // Ya cambió algo: el error de Shalom de antes ya no vale (se vuelve a intentar)
  set.guia_error = null;
  const ks = Object.keys(set);
  await env.DB.prepare(`UPDATE orders SET ${ks.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).bind(...ks.map((k) => set[k]), now(), o.id).run();
  const nom = { dni: 'DNI', celular: 'celular', nombre: 'nombre', sede: 'agencia', courier: 'courier' };
  await addEvent(env, o.id, 'edicion', `Corrigió ${keys.filter((k) => nom[k]).map((k) => `${nom[k]} (${o[k] || 'vacío'} → ${set[k]})`).join(', ')} para crear la guía${b.verificado ? ` · DNI revisado en Shalom: ${b.verificado}` : ''}`, userId);
  return true;
}

export async function pedidoParaGuia(env, orderId, storeId) {
  return env.DB.prepare(`SELECT ${COLS_CREAR}, modo, guia FROM orders WHERE id = ? AND store_id = ?`).bind(orderId, storeId).first();
}

function datosDe(o) {
  const doc = dig(o.dni);
  const cel = dig(o.celular).slice(-9);
  const nm = partirNombre(o.nombre);
  if (!/^(\d{8}|\d{9,12})$/.test(doc)) return { error: `Al pedido #${o.number} le falta el DNI.` };
  if (!/^9\d{8}$/.test(cel)) return { error: `Al pedido #${o.number} le falta el celular.` };
  if (!nm) return { error: `Al pedido #${o.number} le falta el nombre.` };
  return { doc, cel, nm };
}

async function guardarCreada(env, store, o, d, clave, doc, userId, aereo = false) {
  // El aviso «Guía enviada» (con la guía virtual) sale recién cuando Shalom reciba el paquete en la agencia de origen (rastreo)
  await env.DB.prepare("UPDATE orders SET clave = ?, guia_ose = ?, guia_creando = NULL, guia_error = NULL, guia_error_at = NULL, guia_aerea = ?, aviso_espera = 1, notas = TRIM(COALESCE(notas,'') || CASE WHEN COALESCE(notas,'') = '' THEN '' ELSE char(10) END || ?) WHERE id = ?")
    .bind(clave, d.ose_id ? String(d.ose_id) : null, aereo ? 1 : null, `🔒 Clave de recojo: ${clave}`, o.id).run();
  const res = await linkGuide(env, store, o, { ord: String(d.guia), code: String(d.codigo || ''), fecha: new Date().toISOString(), isOlva: false, nombre: o.nombre, d: doc, via: '' }, userId);
  await addEvent(env, o.id, 'edicion', `Guía creada desde Control Total en Shalom Pro${aereo ? ' ✈️ por AÉREO' : ''}${d.precio != null ? ` (S/${d.precio})` : ''} · clave ${clave}`, userId).catch(() => {});
  return { order_id: o.id, store_id: store.id, ok: true, aereo, guia: String(d.guia), codigo: d.codigo || null, clave, track: res.track, text: `#${o.number} ${o.nombre || ''}: guía ${d.codigo || d.guia} · 🔒 ${clave}` };
}

// Crea las guías de varios pedidos. items: [{ order_id, store, ter_id? }]. Devuelve un resultado por pedido.
export async function crearGuias(env, items, userId, opts = {}) {
  const out = [];
  // 1) revisar cada pedido y poner el candado (que no se cree dos veces)
  const listos = [];
  for (const it of items) {
    const o = await env.DB.prepare('SELECT * FROM orders WHERE id = ? AND store_id = ?').bind(it.order_id, it.store.id).first();
    const no = (error) => out.push({ order_id: it.order_id, store_id: it.store.id, ok: false, error });
    if (!o || o.modo !== 'agencia') { no('No encontré ese pedido de agencia.'); continue; }
    if (o.guia) { no(`El pedido #${o.number} ya tiene guía (${o.guia}).`); continue; }
    if (!ESTADOS_OK.includes(o.status)) { no(`El pedido #${o.number} no está agendado (Validado).`); continue; }
    const dat = datosDe(o);
    if (dat.error) { no(dat.error); continue; }
    const ag = it.ter_id ? { ter_id: Number(it.ter_id), dep: (await catalogo(env)).find((r) => Number(r.ext_id) === Number(it.ter_id))?.dep } : (await agenciaDe(env, o)) || (await resolverAgencia(env, o, { userId }));
    if (!ag?.ter_id) { no(`No sé a qué agencia va el pedido #${o.number} («${o.sede || 'sin agencia'}»). Corrige la agencia en el pedido.`); continue; }
    const s = await shpInstanceFor(env, it.store.company_id);
    if (!s) { no('Falta conectar Shalom Pro (Configuración → Shalom Pro).'); continue; }
    const cfg = await cfgEfectivo(env, s.de);
    if (!cfg.origen?.ter_id) { no('Falta elegir la agencia de origen (Configuración → Shalom Pro).'); continue; }
    // La que viene de la fila (reintento del sistema) ya tenía el candado puesto hasta su hora
    const lock = it.fila
      ? await env.DB.prepare('UPDATE orders SET guia_creando = ? WHERE id = ? AND guia IS NULL').bind(now(), o.id).run()
      : await env.DB.prepare('UPDATE orders SET guia_creando = ? WHERE id = ? AND guia IS NULL AND (guia_creando IS NULL OR guia_creando < ?)').bind(now(), o.id, now() - 3 * 60e3).run();
    if (!lock.meta?.changes) { no(`La guía del pedido #${o.number} ya se está creando. Espera 3 minutos y revísala en Shalom Pro antes de volver a intentar.`); continue; }
    listos.push({ o, store: it.store, ...dat, ag, s, cfg, aereo: vaAereo(o, ag), dudosa: !!it.fila || incierta(o.guia_error) });
  }
  const soltar = (o) => env.DB.prepare('UPDATE orders SET guia_creando = NULL WHERE id = ?').bind(o.id).run();
  const fallo = async (x, msg) => {
    await soltar(x.o);
    await env.DB.prepare('UPDATE orders SET guia_error = ?, guia_error_at = ? WHERE id = ?').bind(limpiarError(msg).slice(0, 300), now(), x.o.id).run().catch(() => {});
    await addEvent(env, x.o.id, 'edicion', `No se pudo crear la guía en Shalom: ${msg}`, userId).catch(() => {});
    out.push({ order_id: x.o.id, store_id: x.store.id, ok: false, error: `Pedido #${x.o.number}: ${limpiarError(msg)}` });
  };
  const TEST = !!env.TEST_MODE;
  // Shalom pidió esperar (429): la guía no se creó y el SISTEMA la vuelve a intentar solo (cron, cada pocos minutos)
  let enCola = 0;
  const aFila = async (x, msg) => {
    const prev = await env.DB.prepare("SELECT COUNT(*) AS n FROM order_jobs WHERE order_id = ? AND kind = 'crear_guia' AND created_at > ?").bind(x.o.id, now() - 864e5).first();
    if ((prev?.n || 0) >= FILA_MAX) return fallo(x, `Shalom no contestó bien después de ${FILA_MAX} intentos. Vuelve a crearla más tarde. (${String(msg || '').slice(0, 100)})`);
    const at = now() + FILA_MIN * 60e3 + enCola++ * 20e3;
    await env.DB.batch([
      env.DB.prepare("UPDATE order_jobs SET canceled_at = ? WHERE order_id = ? AND kind = 'crear_guia' AND done_at IS NULL AND canceled_at IS NULL").bind(now(), x.o.id),
      env.DB.prepare("INSERT INTO order_jobs (store_id, order_id, kind, run_at, created_at) VALUES (?, ?, 'crear_guia', ?, ?)").bind(x.store.id, x.o.id, at, now()),
      env.DB.prepare('UPDATE orders SET guia_creando = ? WHERE id = ?').bind(at, x.o.id),
    ]);
    const hora = new Date(at).toLocaleTimeString('es-PE', { timeZone: 'America/Lima', hour: 'numeric', minute: '2-digit' });
    await addEvent(env, x.o.id, 'edicion', `⏳ ${incierta(msg) ? 'Se cortó la conexión con Shalom' : 'Shalom pidió esperar'}: el sistema vuelve a crear la guía solo a las ${hora}`, userId).catch(() => {});
    out.push({ order_id: x.o.id, store_id: x.store.id, ok: false, fila: true, error: `Pedido #${x.o.number} ${x.o.nombre || ''}: en fila, el sistema la crea solo a las ${hora}` });
  };
  // Si la conexión se cortó antes, primero se mira si Shalom ya la había creado (nunca dos guías). Devuelve las que faltan crear.
  const rescatar = async (xs, s, clave) => {
    const b = await buscarCreadas(env, s, xs);
    const faltan = [];
    for (const x of xs) {
      if (b.error) { await aFila(x, 'Shalom API no responde'); continue; }
      const g = b.hallo.get(x.o.id);
      x.dudosa = false;
      if (!g) { faltan.push(x); continue; }
      const res = await guardarCreada(env, x.store, x.o, g, x.clavePrueba || x.o.clave || clave, x.doc, userId, g.aereo);
      await addEvent(env, x.o.id, 'edicion', '🔎 Se había cortado la conexión, pero Shalom sí creó la guía: se puso en el pedido', userId).catch(() => {});
      out.push({ ...res, rescatada: true });
    }
    return faltan;
  };
  // Queda anotada la clave con la que se intentó, por si la guía sí se creó
  const dudar = async (x, clave) => {
    x.dudosa = true;
    x.cortes = (x.cortes || 0) + 1;
    x.clavePrueba = clave;
    x.ultimo = 'Se cortó la conexión con Shalom';
    await env.DB.prepare('UPDATE orders SET clave = ? WHERE id = ? AND guia IS NULL').bind(clave, x.o.id).run().catch(() => {});
  };
  // 2) con clave del día: en lote por cuenta de Shalom Pro (1 operación por lote); sin clave del día: una por una
  const grupos = new Map();
  for (const x of listos) {
    const k = x.cfg.claves ? `${x.s.instanceId}` : `uno:${x.o.id}`;
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push(x);
  }
  for (const [k, xs] of grupos) {
    const { s, cfg } = xs[0];
    if (!k.startsWith('uno:')) {
      // (16 dic) Shalom no deja repetir la clave del último día en que se registró («No puede usar la clave del día anterior…
      // excepto la de ayer»): si pasa, se usa la clave de reserva (2525, la que Jordan usa cuando un día no se pudo
      // registrar) y si no, la del otro día. La clave usada queda guardada en cada pedido (🔒 y «Enviar clave» la muestran).
      // (18 dic) Clave elegida a mano para todo el lote (ej. 1515): solo esa, sin cambiar a otra
      const candidatas = /^\d{4}$/.test(String(opts.clave || '')) ? [String(opts.clave)]
        : [...new Set([claveDelDia(cfg.claves), cfg.claves.extra || '2525', cfg.claves.lmv, cfg.claves.mjs].filter((c) => /^\d{4}$/.test(String(c || ''))))];
      let ci = 0;
      let clave = candidatas[0];
      // 14 dic 2026: Shalom responde «429 Demasiadas solicitudes» si van muchas seguidas (de 101 solo salieron 29).
      // Ahora van de 5 en 5 con pausa, las que chocan con el 429 se reintentan solas (2 vueltas, esperando más cada vez)
      // y la clienta que Shalom no tiene registrada («El nombre es obligatorio») se crea sola con su nombre y la misma clave.
      let pend = xs;
      for (let vuelta = 0; vuelta < 3 && pend.length; vuelta++) {
        // Las que solo cambian de aéreo a tierra no esperan; las que chocaron con el 429 sí
        if (vuelta) await pausa(TEST ? 0 : pend.some((x) => x.ultimo) ? 15000 * vuelta : 1500);
        const reintentar = [];
        const dud = pend.filter((x) => x.dudosa);
        if (dud.length) {
          const faltan = await rescatar(dud, s, clave);
          pend = pend.filter((x) => !dud.includes(x) || faltan.includes(x));
        }
        for (let i = 0; i < pend.length; i += 5) {
          if (i) await pausa(TEST ? 0 : 3000);
          const parte = pend.slice(i, i + 5);
          const r = await shpCall(env, s.key, 'POST', '/account/register-bulk', {
            instanceId: s.instanceId,
            securityCode: clave,
            shipments: parte.map((x) => ({ recipientDoc: x.doc, recipientPhone: x.cel, origin: String(cfg.origen.ter_id), destination: destinoDe(x), content: cfg.contenido, quantity: '1', declaracion_jurada: cfg.declaracion })),
          });
          const res = Array.isArray(r.data?.results) ? r.data.results : [];
          // Clave rechazada por ser la del día anterior → se cambia de clave y se repite esta parte
          const txt = JSON.stringify(r.data || r.error || '');
          if (CLAVE_AYER.test(txt) && !res.some((y) => y?.success && y.data?.guia) && ci + 1 < candidatas.length) {
            clave = candidatas[++ci];
            i -= 5;
            continue;
          }
          for (let j = 0; j < parte.length; j++) {
            const x = parte[j];
            const rr = res.find((y) => Number(y.index) === j);
            if (rr?.success && rr.data?.guia) { out.push(await guardarCreada(env, x.store, x.o, rr.data, clave, x.doc, userId, x.aereo)); if (x.cayoTierra) out[out.length - 1].cayo_tierra = true; continue; }
            // Ojo (16 dic): Shalom puede responder success:true por fuera y data.success:false con el motivo adentro
            const det = rr?.error || rr?.data?.message || rr?.message || rr?.errors;
            const msg = String(typeof det === 'string' ? det : det ? JSON.stringify(det) : !res.length ? shpError(r) : `Shalom no la creó (${JSON.stringify(rr || {}).slice(0, 200)})`);
            if (esLimite(msg) || (!res.length && r.status === 429)) { reintentar.push(x); x.ultimo = msg; continue; }
            if (incierta(msg, res.length ? undefined : r.status)) { await dudar(x, clave); reintentar.push(x); continue; }
            if (x.aereo && noAereo(rr)) { await aTierra(env, x, userId); reintentar.push(x); continue; }
            if (sinPersona(msg)) {
              await pausa(TEST ? 0 : 2000);
              const u = await crearUna(env, x, s, cfg, clave, userId);
              if (u.ok) { out.push(u); continue; }
              if (esLimite(u.error)) { reintentar.push(x); x.ultimo = u.error; continue; }
              if (incierta(u.error)) { await dudar(x, clave); reintentar.push(x); continue; }
              await fallo(x, u.error);
              continue;
            }
            await fallo(x, msg);
          }
        }
        pend = reintentar;
      }
      for (const x of pend) await aFila(x, x.ultimo);
      continue;
    }
    const x = xs[0];
    if (x.dudosa && !(await rescatar([x], s, x.o.clave || claveNueva())).length) continue;
    const nueva = claveNueva();
    const u = await crearUna(env, x, s, cfg, nueva, userId);
    if (u.ok) out.push(u);
    else if (incierta(u.error)) { await dudar(x, nueva); await aFila(x, x.ultimo); }
    else if (esLimite(u.error)) await aFila(x, u.error);
    else await fallo(x, u.error);
  }
  return out;
}

// ✈️ (26 dic, Jordan) Guía que salió por tierra y va a la selva o Arequipa → por aéreo. Shalom no deja cambiar el tipo de una
// guía ya creada: PRIMERO se crea la aérea y solo si salió se anula la terrestre (así el pedido nunca se queda sin guía).
// Solo mientras Shalom no recibió el paquete. El empacado y la etiqueta (con su QR) no cambian.
export const puedePasarAereo = (o, ag) => !!(o?.guia && o.guia_ose && o.aviso_espera && !o.guia_aerea && (o.courier || 'shalom') === 'shalom' && ['enviado', 'en_camino'].includes(o.status) && vaAereo(o, ag));
const guiasPendientes = async (env, s, desde) => {
  const r = await shpCall(env, s.key, 'POST', '/account/pending-shipments', { instanceId: s.instanceId, solo_guias: true, desde });
  if (!r.ok) return { error: shpError(r) };
  const d = r.data?.data || r.data || {};
  const arr = Array.isArray(d.guias) ? d.guias : Object.values(d).filter((x) => x && typeof x === 'object');
  return { set: new Set(arr.map((x) => String(x.guia || x.service_order_guia_empresarial || '')).filter(Boolean)) };
};
export async function pasarAereo(env, store, orderId, userId) {
  const o = await env.DB.prepare('SELECT * FROM orders WHERE id = ? AND store_id = ?').bind(orderId, store.id).first();
  if (!o) return { ok: false, error: 'No encontré ese pedido.' };
  const base = { order_id: o.id, store_id: store.id, number: o.number, nombre: o.nombre, antes: o.guia };
  const no = (error) => ({ ...base, ok: false, error });
  const ag = await agenciaDe(env, o);
  if (!puedePasarAereo(o, ag)) return no(o.guia_aerea ? 'Su guía ya es aérea.' : 'Esta guía no se puede pasar a aéreo (ya se movió, no la creó Control Total o no va a la selva ni a Arequipa).');
  const dat = datosDe(o);
  if (dat.error) return no(dat.error);
  const s = await shpInstanceFor(env, store.company_id);
  if (!s) return no('Falta conectar Shalom Pro.');
  const cfg = await cfgEfectivo(env, s.de);
  const desde = new Date((o.enviado_at || now()) - 29 * 3600e3).toISOString().slice(0, 10);
  const pend = await guiasPendientes(env, s, desde);
  if (pend.error) return no(pend.error);
  if (!pend.set.has(String(o.guia))) return no('Shalom ya recibió ese paquete (o la guía ya se anuló): ya no se puede cambiar.');
  const lock = await env.DB.prepare('UPDATE orders SET guia_creando = ? WHERE id = ? AND guia = ? AND (guia_creando IS NULL OR guia_creando < ?)').bind(now(), o.id, o.guia, now() - 3 * 60e3).run();
  if (!lock.meta?.changes) return no('Ya se está cambiando. Espera 3 minutos.');
  const soltar = async (error) => {
    await env.DB.prepare('UPDATE orders SET guia_creando = NULL WHERE id = ?').bind(o.id).run();
    await addEvent(env, o.id, 'edicion', `No se pudo pasar a aéreo: ${error} (sigue con su guía ${o.guia} por tierra)`, userId).catch(() => {});
    return no(error);
  };
  const x = { o, store, ...dat, ag, aereo: true, soloAereo: true };
  // la nueva guardarCreada vuelve a anotar la clave: se quita la línea vieja y la foto de la guía anterior
  const limpiar = () => env.DB.prepare('UPDATE orders SET guia_estado = NULL, guia_foto = NULL, guia_foto_at = NULL, guia_qr = NULL, guia_anulada = ?, notas = ? WHERE id = ?')
    .bind(o.guia, String(o.notas || '').split('\n').filter((l) => !/^🔒 Clave de recojo:/.test(l.trim())).join('\n').trim() || null, o.id).run();
  const claves = [...new Set([o.clave, cfg.claves ? claveDelDia(cfg.claves) : null, cfg.claves?.extra || '2525'].filter((c) => /^\d{4}$/.test(String(c || ''))).map(String))];
  let nueva = null;
  let error = '';
  let ci = 0;
  for (let i = 0; i < 4 && !nueva; i++) {
    if (i) await pausa(env.TEST_MODE ? 0 : 4000);
    const r = await shpCall(env, s.key, 'POST', '/account/register-bulk', {
      instanceId: s.instanceId,
      securityCode: claves[ci],
      shipments: [{ recipientDoc: x.doc, recipientPhone: x.cel, origin: String(cfg.origen.ter_id), destination: destinoDe(x), content: cfg.contenido, quantity: '1', declaracion_jurada: cfg.declaracion }],
    });
    const rr = Array.isArray(r.data?.results) ? r.data.results[0] : null;
    if (rr?.success && rr.data?.guia) {
      await limpiar();
      nueva = await guardarCreada(env, store, o, rr.data, claves[ci], x.doc, userId, true);
      break;
    }
    const det = rr?.error || rr?.data?.message || rr?.message;
    error = String(typeof det === 'string' ? det : det ? JSON.stringify(det) : shpError(r));
    if (CLAVE_AYER.test(JSON.stringify(r.data || '')) && ci + 1 < claves.length) { ci++; continue; }
    if (esLimite(error) || r.status === 429) continue;
    if (noAereo(rr)) return soltar('Shalom no acepta envío aéreo a esta agencia.');
    if (sinPersona(error)) {
      await limpiar();
      const u = await crearUna(env, x, s, cfg, claves[ci], userId);
      if (u.ok) nueva = u;
      else error = u.error;
    }
    break;
  }
  if (!nueva) return soltar(limpiarError(error));
  // La aérea ya está en el pedido: ahora se anula la terrestre
  let anulada = false;
  for (let i = 0; i < 2 && !anulada; i++) {
    if (i) await pausa(env.TEST_MODE ? 0 : 3000);
    const d = await shpCall(env, s.key, 'DELETE', '/account/pending-shipments', { instanceId: s.instanceId, guia: String(o.guia) });
    anulada = d.ok;
    if (!d.ok) error = shpError(d);
  }
  await addEvent(env, o.id, 'edicion', anulada ? `✈️ Pasó de tierra a AÉREO: la guía ${o.guia} se anuló en Shalom` : `✈️ Pasó de tierra a AÉREO, pero la guía ${o.guia} NO se pudo anular (${error}): anúlala en Shalom Pro`, userId).catch(() => {});
  return { ...nueva, ...base, anulada, ...(anulada ? {} : { aviso: `Anula a mano la guía ${o.guia} en Shalom Pro (${error}).` }) };
}

const pausa = (ms) => new Promise((r) => setTimeout(r, ms));
const CLAVE_AYER = /clave del d[ií]a anterior|excepto la de ayer/i;
const esLimite = (m) => /\b429\b|demasiadas solicitudes|too many requests/i.test(String(m || ''));
const sinPersona = (m) => /saveperson|nombre es obligatorio|first_?name|no existe en shalom|faltan datos/i.test(String(m || ''));
// (26 dic, caso Miriam #594) Se cortó la conexión al crear: no se sabe si Shalom la hizo. Antes de repetir se busca en Shalom.
export const incierta = (m, status) => status === 0 || status >= 500 || /no sabemos si|se cort[oó]|unconfirmed|no responde|timeout|timed out/i.test(String(m || ''));
// Guías pendientes de la cuenta que todavía no son de ningún pedido → las pone en su pedido (por DNI). Devuelve
// { error } si Shalom no contesta, o el Map pedido → guía encontrada.
async function buscarCreadas(env, s, xs) {
  const r = await shpCall(env, s.key, 'POST', '/account/pending-shipments', { instanceId: s.instanceId, desde: new Date(now() - 29 * 3600e3).toISOString().slice(0, 10) });
  if (!r.ok) return { error: shpError(r) };
  const d = r.data?.data || r.data || {};
  const todas = (Array.isArray(d.guias) ? d.guias : Object.values(d)).filter((g) => g && typeof g === 'object' && g.receiver?.document);
  const docK = (v) => dig(v).replace(/^0+/, '');
  const hallo = new Map();
  const usadas = new Set();
  for (const x of xs) {
    for (const g of todas) {
      const n = String(g.service_order_guia_empresarial || g.guideNumber || g.guia || '');
      const cod = String(g.code_service_order_empresarial || g.code || '');
      if (!n || !cod || usadas.has(n) || docK(g.receiver.document) !== docK(x.doc)) continue;
      if (/eliminad/i.test(String(g.msg || '')) || g.wasDeletedOfEmpresarial) continue;
      // Ni de otro pedido, ni una guía vieja de este mismo (reiniciada, reemplazada o anulada)
      const ya = await env.DB.prepare('SELECT 1 AS n FROM orders WHERE guia = ? OR guia_anulada = ? LIMIT 1').bind(n, n).first();
      const ev = ya ? null : await env.DB.prepare("SELECT 1 AS n FROM order_events WHERE order_id = ? AND (detail LIKE ? OR detail LIKE ?) LIMIT 1").bind(x.o.id, `%${n}%`, `%${cod}%`).first();
      if (ya || ev) continue;
      usadas.add(n);
      hallo.set(x.o.id, { guia: n, codigo: cod, ose_id: g.service_order_id_empresarial || g.serviceOrderIdEmpresarial || null, aereo: Number(g.airShipment) === 1 });
      break;
    }
  }
  return { hallo };
}
const FILA_MIN = 3; // minutos entre reintentos del sistema
const FILA_MAX = 10; // intentos en 24 h
// El error de Shalom viene en inglés técnico + JSON: se deja solo la frase que se entiende
function limpiarError(m) {
  const t = String(m || '');
  if (esLimite(t)) return 'Shalom recibió demasiadas guías seguidas. Espera unos minutos y vuelve a crearla.';
  if (sinPersona(t)) return 'Shalom no tiene registrada a esta clienta y no encontré su nombre completo (con sus 2 apellidos) ni por su DNI. Escríbelo en ✏️ y vuelve a crearla.';
  const msg = t.match(/"message"\s*:\s*"([^"]+)"/);
  return (msg ? msg[1] : t).slice(0, 200);
}
// Una guía sola (manda nombre y apellido: sirve cuando Shalom no tiene registrada a la clienta)
async function crearUna(env, x, s, cfg, clave, userId) {
  const enviar = (nm) => shpCall(env, s.key, 'POST', '/account/register', {
    instanceId: s.instanceId, origen: cfg.origen.ter_id, destino: x.aereo ? destinoDe(x) : x.ag.ter_id, ...(x.aereo ? { aereo: 1 } : {}), content: cfg.contenido, cantidad: 1,
    documento: x.doc, ...nm, phone: Number(x.cel), clave, declaracion_jurada: cfg.declaracion,
  });
  // Shalom pide nombres + apellido paterno + materno. Si el pedido trae solo un apellido, el nombre completo sale del DNI o carnet (RENIEC/Factiliza; Shalom solo DNI).
  const porDni = async () => {
    if (!/^\d{8,12}$/.test(x.doc)) return null; // DNI de 8 o carnet de extranjería (Factiliza los dos)
    const d = await nombreDeDni(env, x.store.company_id, x.doc).catch(() => null);
    const nm = d?.nombre ? partirNombre(d.nombre) : null;
    return nm?.lastname ? { nm, nombre: d.nombre } : null;
  };
  let nm = x.nm;
  let dni = null;
  if (!nm.lastname) dni = await porDni();
  if (dni) nm = dni.nm;
  let r = await enviar(nm);
  if (!(r.ok && r.data?.data?.guia) && !dni && sinPersona(shpError(r))) {
    dni = await porDni();
    if (dni) r = await enviar((nm = dni.nm));
  }
  const d = r.data?.data || {};
  if (r.ok && d.guia) {
    if (dni) await addEvent(env, x.o.id, 'edicion', `Nombre para Shalom tomado de su DNI: ${dni.nombre}`, userId).catch(() => {});
    return guardarCreada(env, x.store, x.o, d, clave, x.doc, userId, x.aereo);
  }
  if (x.aereo && !x.soloAereo && noAereo(r.data)) {
    await aTierra(env, x, userId);
    return crearUna(env, x, s, cfg, clave, userId);
  }
  if (x.aereo && noAereo(r.data)) return { ok: false, error: SIN_AEREO };
  return { ok: false, error: shpError(r) };
}

// Cron (cada minuto): guías que Shalom hizo esperar (429). Se crean de nuevo solas, de a pocas.
export async function guiasEnFila(env) {
  const { results } = await env.DB.prepare("SELECT * FROM order_jobs WHERE kind = 'crear_guia' AND done_at IS NULL AND canceled_at IS NULL AND run_at <= ? ORDER BY run_at LIMIT 10").bind(now()).all();
  if (!results.length) return [];
  const items = [];
  const tiendas = new Map();
  for (const j of results) {
    const claim = await env.DB.prepare('UPDATE order_jobs SET done_at = ? WHERE id = ? AND done_at IS NULL').bind(now(), j.id).run();
    if (!claim.meta?.changes) continue;
    if (!tiendas.has(j.store_id)) tiendas.set(j.store_id, await env.DB.prepare('SELECT * FROM stores WHERE id = ?').bind(j.store_id).first());
    const store = tiendas.get(j.store_id);
    if (store) items.push({ order_id: j.order_id, store, fila: true });
  }
  if (!items.length) return [];
  const res = await crearGuias(env, items, null);
  const { notify } = await import('./bot.js');
  for (const x of res) {
    if (x.ok || x.fila) continue;
    const st = tiendas.get(x.store_id);
    if (st) await notify(env, st.id, { kind: 'error', title: 'No se pudo crear una guía en Shalom', body: x.error }).catch(() => {});
  }
  return res;
}

// 🔁 DNI parecido (15 dic): cuando el DNI está mal escrito (un número de más, de menos o dos números al revés), se prueban
// las variaciones con RENIEC (vía Shalom API; más adelante Factiliza) y se devuelven las que salen a nombre de la clienta.
export function variacionesDni(dni) {
  const d = dig(dni);
  const out = new Set();
  if (d.length === 9) for (let i = 0; i < 9; i++) out.add(d.slice(0, i) + d.slice(i + 1)); // un número de más
  if (d.length === 7) for (let i = 0; i < 7; i++) out.add(d.slice(0, i + 1) + d[i] + d.slice(i + 1)); // se comió un número repetido
  if (d.length === 8) {
    for (let i = 0; i < 7; i++) out.add(d.slice(0, i) + d[i + 1] + d[i] + d.slice(i + 2)); // dos números al revés
  }
  out.delete(d);
  return [...out].filter((x) => /^\d{8}$/.test(x)).slice(0, 12);
}
export async function dniParecidos(env, companyId, o, extra = []) {
  const prueba = [...new Set([...extra.map(dig).filter((x) => /^\d{8}$/.test(x)), ...variacionesDni(o.dni)])].slice(0, 14);
  const hallados = [];
  let error = '';
  for (const d of prueba) {
    const r = await nombreDeDni(env, companyId, d).catch((e) => ({ error: e.message }));
    if (r.nombre) {
      const n = cuantasCoinciden(o.nombre, r.nombre);
      if (n >= 1) hallados.push({ dni: d, nombre: r.nombre, coinciden: n });
    } else if (r.error && /conectar|429|demasiadas|token|acabaron/i.test(r.error)) {
      error = r.error;
      break;
    }
    if (!env.TEST_MODE && !env.FACTILIZA_TOKEN) await new Promise((ok) => setTimeout(ok, 350));
  }
  hallados.sort((a, b) => b.coinciden - a.coinciden);
  return { probados: prueba.length, hallados, error };
}

// 🔬 Diagnóstico (solo admin): manda UN pedido a Shalom con la clave que se le diga y devuelve la respuesta tal cual.
// Si Shalom la crea, se guarda como cualquier guía creada.
export async function probarClave(env, store, orderId, clave, userId) {
  const o = await env.DB.prepare('SELECT * FROM orders WHERE id = ? AND store_id = ?').bind(orderId, store.id).first();
  if (!o || o.guia) return { error: 'Pedido sin guía no encontrado' };
  const dat = datosDe(o);
  if (dat.error) return { error: dat.error };
  const ag = await agenciaDe(env, o);
  const aereo = vaAereo(o, ag);
  const s = await shpInstanceFor(env, store.company_id);
  const cfg = await cfgEfectivo(env, s.de);
  const r = await shpCall(env, s.key, 'POST', '/account/register-bulk', {
    instanceId: s.instanceId,
    securityCode: String(clave),
    shipments: [{ recipientDoc: dat.doc, recipientPhone: dat.cel, origin: String(cfg.origen.ter_id), destination: destinoDe({ ag, aereo }), content: cfg.contenido, quantity: '1', declaracion_jurada: cfg.declaracion }],
  });
  const rr = Array.isArray(r.data?.results) ? r.data.results[0] : null;
  let guardada = null;
  if (rr?.success && rr.data?.guia) guardada = await guardarCreada(env, store, o, rr.data, String(clave), dat.doc, userId, aereo);
  return { status: r.status, data: r.data, error: r.error, guardada };
}

// 🤖 (16 dic, pedido de Jordan) Agencia que no se reconoce («circunvalacion» en Puerto Maldonado): el sistema la resuelve
// solo. 1) Busca la zona de la clienta (su ciudad o distrito en el nombre, dirección o lugar de las agencias → su
// departamento). 2) Si en esa zona UNA sola agencia tiene lo que ella escribió, es esa. 3) Si no, la IA elige entre las
// agencias de su zona (solo si está segura). Lo que elige se guarda en el pedido con un evento. Si no puede, no inventa.
const RESUELVE = new Map();
const zonaDe = (rows, texto) => {
  const ws = pal(texto).filter((w) => w.length >= 4);
  if (!ws.length) return [];
  const txt = (r) => ` ${nrm(`${r.name} ${r.address} ${r.dist} ${r.prov} ${r.dep}`)} `;
  let m = rows.filter((r) => ws.every((w) => txt(r).includes(` ${w} `)));
  if (!m.length) {
    const largo = [...ws].sort((a, b) => b.length - a.length)[0];
    m = rows.filter((r) => txt(r).includes(` ${largo} `));
  }
  const deps = new Set(m.map((r) => r.dep));
  return deps.size && deps.size <= 2 ? rows.filter((r) => deps.has(r.dep)) : [];
};
export async function resolverAgencia(env, o, { userId = null, ia = true } = {}) {
  if (!o?.id || (o.courier && o.courier !== 'shalom') || !String(o.sede || '').trim()) return null;
  const visto = RESUELVE.get(o.id);
  if (visto && Date.now() - visto.t < 30 * 60e3 && (!ia || visto.ia)) return null;
  const rows = await catalogo(env);
  const zona = zonaDe(rows, [o.ciudad, o.distrito].filter(Boolean).join(' ')).length
    ? zonaDe(rows, [o.ciudad, o.distrito].filter(Boolean).join(' '))
    : zonaDe(rows, o.sede);
  let elegida = null;
  let como = '';
  if (zona.length) {
    const I = await indiceAgencias(env);
    const zonaW = new Set(pal(`${o.ciudad || ''} ${o.distrito || ''}`));
    const ws = [...new Set(pal(o.sede).map((w) => corregir(w, I)))].filter((w) => !zonaW.has(w));
    if (ws.length) {
      const txt = (r) => ` ${nrm(`${r.name} ${r.address} ${r.dist}`)} `;
      const m = zona.filter((r) => ws.every((w) => txt(r).includes(` ${w} `)));
      if (m.length === 1) (elegida = m[0]), (como = 'por lo que escribió');
    }
    if (!elegida && ia && zona.length <= 90) {
      const r = await agenciaConIA(env, o, zona).catch((e) => (console.error('agenciaConIA', e), null));
      if (r) (elegida = r), (como = 'la IA la eligió');
    }
  }
  if (!elegida?.ext_id) {
    RESUELVE.set(o.id, { t: Date.now(), ia });
    return null;
  }
  const sede = armarSede(elegida.name, elegida.dist || elegida.prov, elegida.dep);
  await env.DB.prepare("UPDATE orders SET sede = ?, courier = 'shalom', guia_error = NULL, updated_at = ? WHERE id = ?").bind(sede, now(), o.id).run();
  await addEvent(env, o.id, 'edicion', `🤖 Agencia corregida sola (${como}): «${o.sede}» → ${sede}`, userId).catch(() => {});
  o.sede = sede;
  RESUELVE.delete(o.id);
  return { ter_id: Number(elegida.ext_id), name: sede, dist: elegida.dist, dep: elegida.dep };
}
async function agenciaConIA(env, o, zona) {
  const { anthropicKeyFor, iaAllowed } = await import('./billetera.js');
  if (!o.store_id || !(await iaAllowed(env, o.store_id)).ok) return null;
  const key = await anthropicKeyFor(env, o.store_id);
  if (!key) return null;
  let charla = '';
  if (o.chat_id) {
    const { results } = await env.DB.prepare("SELECT body FROM messages WHERE chat_id = ? AND direction = 'in' AND body IS NOT NULL ORDER BY id DESC LIMIT 12").bind(o.chat_id).all();
    charla = results.map((m) => String(m.body).slice(0, 200)).reverse().join('\n');
  }
  const lista = zona.map((r) => `${r.id} | ${armarSede(r.name, r.dist || r.prov, r.dep)} | ${r.dist}, ${r.prov}, ${r.dep} | ${String(r.address || '').slice(0, 120)}`).join('\n');
  const res = await fetch((env.ANTHROPIC_API || 'https://api.anthropic.com') + '/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({
      model: 'claude-haiku-5-5', max_tokens: 80,
      system: 'Eliges la AGENCIA DE SHALOM donde una clienta de Perú recoge su pedido. Te doy lo que escribió como agencia, su ciudad, sus últimos mensajes y la lista de agencias de su zona (id | nombre | lugar | dirección). Elige SOLO si una coincide claramente (mismo nombre, misma avenida/calle o misma referencia en su ciudad). Si dudas entre dos o ninguna encaja, responde null. Responde SOLO un JSON: {"id": número o null}.',
      messages: [{ role: 'user', content: `Escribió como agencia: «${o.sede}»\nCiudad: ${o.ciudad || '—'}\nDistrito: ${o.distrito || '—'}\nSus mensajes:\n${charla || '—'}\n\nAgencias de su zona:\n${lista}` }],
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) return null;
  const cost = ((data.usage?.input_tokens || 0) * 0.1 + (data.usage?.output_tokens || 0) * 0.5) / 1e6;
  const { addSpend } = await import('./saldo.js');
  await addSpend(env, 'anthropic', cost, 'America/Lima', o.store_id).catch(() => {});
  const txt = (data.content || []).map((c) => c.text || '').join('');
  const j = JSON.parse(txt.slice(txt.indexOf('{'), txt.lastIndexOf('}') + 1) || '{}');
  return zona.find((r) => r.id === Number(j.id)) || null;
}
