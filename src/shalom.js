// Conector con «Shalom API Peru» (servicio de un tercero, no oficial de Shalom).
// La clave va como secreto SHALOM_API_KEY en Cloudflare. Base cambiable con la variable SHALOM_API_BASE.
import { zonasSin } from './orders.js';
import { now, fail, titulo, armarSede } from './util.js';

const KEY = 'shalom';
export const DEFAULT_SHALOM = {
  agencies_path: '/v1/agencies',
  track_path: '/v1/tracking?numero={guia}&codigo={codigo}', // {guia} = nro. de orden, {codigo} = código del ticket
};

export const baseOf = (env) => String(env.SHALOM_API_BASE || 'https://api.shalom-api-peru.com').replace(/\/+$/, '');

export async function loadShalom(env) {
  const r = await env.DB.prepare('SELECT value FROM platform_settings WHERE key = ?').bind(KEY).first().catch(() => null);
  let v = {};
  try {
    v = r ? JSON.parse(r.value) : {};
  } catch {}
  const out = { ...DEFAULT_SHALOM, ...v };
  if (out.track_path === '/v1/tracking/{guia}') out.track_path = DEFAULT_SHALOM.track_path; // la ruta vieja no existía
  return out;
}

export async function saveShalom(env, patch) {
  const cur = await loadShalom(env);
  const next = { ...cur };
  for (const k of ['agencies_path', 'track_path']) {
    if (k in patch) {
      const p = String(patch[k] || '').trim();
      if (!/^\/[\w\-/{}.?=&]*$/.test(p)) fail(400, 'La ruta debe empezar con / (ej. /v1/agencies).');
      next[k] = p;
    }
  }
  await env.DB.prepare('INSERT INTO platform_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
    .bind(KEY, JSON.stringify(next), now()).run();
  return next;
}

// Llamada GET al servicio. Nunca devuelve la clave.
export async function shalomGet(env, path) {
  if (!env.SHALOM_API_KEY) fail(400, 'Falta el secreto SHALOM_API_KEY en Cloudflare.');
  if (!String(path).startsWith('/') || path.includes('//') || path.includes('..')) fail(400, 'Ruta no válida.');
  const t0 = Date.now();
  let res;
  try {
    res = await fetch(baseOf(env) + path, { headers: { 'X-API-Key': env.SHALOM_API_KEY, accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
  } catch (e) {
    return { ok: false, status: 0, ms: Date.now() - t0, data: null, text: `No se pudo conectar: ${e.message || e}` };
  }
  const text = await res.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {}
  return { ok: res.ok, status: res.status, ms: Date.now() - t0, data, text: data ? null : text.slice(0, 2000) };
}

const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const pick = (o, keys) => {
  for (const k of keys) {
    const v = k.split('.').reduce((a, x) => (a == null ? a : a[x]), o);
    if (v != null && v !== '' && typeof v !== 'object') return String(v).trim();
  }
  return '';
};

// Encuentra la lista dentro de la respuesta: [..] o {data:[..]} o {agencies:[..]} …
export function listOf(data) {
  if (Array.isArray(data)) return data;
  if (data && typeof data === 'object') {
    for (const k of ['data', 'agencies', 'agencias', 'results', 'items', 'rows']) if (Array.isArray(data[k])) return data[k];
    for (const v of Object.values(data)) if (Array.isArray(v) && v.length && typeof v[0] === 'object') return v;
    for (const v of Object.values(data)) if (v && typeof v === 'object') { const l = listOf(v); if (l.length) return l; }
  }
  return [];
}

export function toAgency(a) {
  // Shalom API Peru: nombre = «DEPARTAMENTO / PROVINCIA / DISTRITO / LUGAR», lugar_over = nombre corto de la agencia
  const parts = String(a.nombre || '').split('/').map((x) => x.trim()).filter(Boolean);
  const dep = pick(a, ['departamento', 'department', 'dep', 'region']) || parts[0] || '';
  const prov = pick(a, ['provincia', 'province', 'prov']) || parts[1] || '';
  const dist = pick(a, ['distrito', 'district', 'dist']) || (parts.length >= 4 ? parts[2] : '') || pick(a, ['zona']);
  const name = pick(a, ['lugar_over', 'agencia', 'agency', 'name']) || parts[parts.length - 1] || pick(a, ['nombre']);
  const address = pick(a, ['direccion', 'address']);
  const ext = pick(a, ['id', 'code', 'codigo', 'abrebiatura']);
  const extra = [pick(a, ['abrebiatura']), pick(a, ['zona']), pick(a, ['nombre'])].join(' ');
  return { ext_id: ext || null, dep, prov, dist, name, address, search: norm([dep, prov, dist, name, address, extra].join(' ')) };
}

// Trae todas las páginas (?page=1, 2, …) hasta que no lleguen más
async function fetchAllAgencies(env, base) {
  const all = [];
  const seen = new Set();
  for (let page = 1; page <= 40; page++) {
    const r = await shalomGet(env, `${base}${base.includes('?') ? '&' : '?'}page=${page}`);
    if (!r.ok) {
      if (page === 1) fail(502, `El servicio respondió ${r.status || 'sin conexión'}: ${(r.data && (r.data.error || r.data.message)) || r.text || ''}`.slice(0, 300));
      break;
    }
    const list = listOf(r.data);
    const fresh = list.filter((a) => {
      const k = String(a.id ?? JSON.stringify(a));
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    if (!fresh.length) break;
    all.push(...fresh);
    const d = r.data || {};
    const pages = Number(d.total_pages ?? d.totalPages ?? d.pages ?? d.last_page ?? d.meta?.total_pages ?? 0);
    if (pages && page >= pages) break;
    if (d.has_more === false || d.hasMore === false || d.next === null) break;
  }
  return all;
}

export async function syncAgencies(env) {
  const cfg = await loadShalom(env);
  const items = await fetchAllAgencies(env, cfg.agencies_path);
  const list = items.map((a) => ({ ...toAgency(a), raw: JSON.stringify(a).slice(0, 3000) })).filter((a) => a.name);
  if (!list.length) fail(502, 'El servicio respondió, pero no encontré la lista de agencias. Revisa «Probar» para ver qué devuelve.');
  const t = now();
  const db = env.DB;
  const stmts = [db.prepare('DELETE FROM shalom_agencies')];
  for (const a of list) stmts.push(db.prepare('INSERT INTO shalom_agencies (ext_id, dep, prov, dist, name, address, search, raw, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').bind(a.ext_id, a.dep, a.prov, a.dist, a.name, a.address, a.search, a.raw, t));
  for (let i = 0; i < stmts.length; i += 80) await db.batch(stmts.slice(i, i + 80));
  return { total: list.length, sample: list.slice(0, 3).map(({ raw, search, ...x }) => x) };
}

// Olva: su página pública «Ubícanos» (olvacourier.com/ubicanos) carga tiendas y agentes desde admin-ajax (get_olva_stores)
export const OLVA_URL = 'https://www.olvacourier.com/wp-admin/admin-ajax.php?action=get_olva_stores';
const DIAS_H = [['monday', 'Lun'], ['tuesday', 'Mar'], ['wednesday', 'Mié'], ['thursday', 'Jue'], ['friday', 'Vie'], ['saturday', 'Sáb'], ['sunday', 'Dom']];
function horarioOlva(h) {
  if (!h || typeof h !== 'object') return null;
  const grupos = [];
  for (const [k, lbl] of DIAS_H) {
    const d = h[k];
    const v = d && d.open && d.close ? `${d.open}–${d.close}` : null;
    const last = grupos[grupos.length - 1];
    if (last && last.v === v) last.to = lbl;
    else grupos.push({ from: lbl, to: lbl, v });
  }
  const txt = grupos.filter((g) => g.v).map((g) => `${g.from === g.to ? g.from : `${g.from}–${g.to}`} ${g.v}`).join(' · ');
  return txt || null;
}
export function toOlva(a) {
  const tc = (x) => String(x || '').trim();
  // «TIENDA CHACHAPOYAS - JR. ORTIZ…» → «CHACHAPOYAS»; «AGENTE OLVA INDEPENDENCIA - BOTICA…» → «INDEPENDENCIA»
  let name = tc(a.nombres).split(/\s+-\s+/)[0].replace(/^(TIENDA|AGENTE)(\s+OLVA)?\s+/i, '').trim() || tc(a.nombres);
  if (/^AGENTE/i.test(tc(a.nombres)) || /AGENTE/i.test(tc(a.tipo))) name = `${name} (agente)`;
  const dep = tc(a.department), prov = tc(a.province), dist = tc(a.district), address = tc(a.direccion);
  const raw = { latitud: Number(a.lat) || null, longitud: Number(a.lng) || null, horario: { hora_atencion: horarioOlva(a.horario) }, tipo: tc(a.tipo), nombre: [dep, prov, dist, tc(a.nombres)].join(' / ') };
  return { ext_id: tc(a.office_id) || null, dep, prov, dist, name: name.slice(0, 120), address, search: norm([dep, prov, dist, name, address].join(' ')), raw: JSON.stringify(raw) };
}
export async function saveOlva(env, items) {
  const list = (Array.isArray(items) ? items : []).map(toOlva).filter((a) => a.name && a.dep);
  if (list.length < 20) fail(502, `Olva devolvió muy pocas agencias (${list.length}). No cambié nada.`);
  const t = now();
  const db = env.DB;
  const stmts = [db.prepare('DELETE FROM olva_agencies')];
  for (const a of list) stmts.push(db.prepare('INSERT INTO olva_agencies (ext_id, dep, prov, dist, name, address, search, raw, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').bind(a.ext_id, a.dep, a.prov, a.dist, a.name, a.address, a.search, a.raw, t));
  for (let i = 0; i < stmts.length; i += 80) await db.batch(stmts.slice(i, i + 80));
  return { total: list.length, departamentos: new Set(list.map((a) => a.dep)).size };
}
export async function syncOlva(env) {
  let r;
  try {
    r = await fetch(env.OLVA_URL || OLVA_URL, { headers: { accept: 'application/json', 'user-agent': 'Mozilla/5.0 (ControlTotal)' } });
  } catch (e) {
    fail(502, `No pude conectar con Olva: ${e.message}`);
  }
  const j = await r.json().catch(() => null);
  if (!r.ok || !j?.success) fail(502, `Olva respondió ${r.status}. Intenta más tarde.`);
  let d = j.data;
  if (d && Array.isArray(d.data)) d = d.data;
  return saveOlva(env, d);
}
export async function olvaStats(env) {
  const r = await env.DB.prepare('SELECT COUNT(*) AS n, MAX(updated_at) AS at, COUNT(DISTINCT dep) AS deps FROM olva_agencies').first().catch(() => null);
  return { total: r?.n || 0, departamentos: r?.deps || 0, at: r?.at || null };
}

// Buscar agencias por departamento, provincia, distrito o nombre (sin IA)
export async function findAgencies(env, q, limit = 10) {
  const words = norm(q).split(' ').filter((w) => w.length > 1).slice(0, 5);
  if (!words.length) return [];
  const where = words.map(() => 'search LIKE ?').join(' AND ');
  const { results } = await env.DB.prepare(`SELECT id, ext_id, dep, prov, dist, name, address, raw FROM shalom_agencies WHERE ${where} ORDER BY dep, prov, dist, name LIMIT 300`)
    .bind(...words.map((w) => `%${w}%`)).all();
  // Primero las que coinciden en distrito/nombre/provincia/departamento; las que solo lo mencionan en la dirección van al final
  const score = (a) => words.reduce((t, w) => t + (norm(a.dist).includes(w) ? 4 : 0) + (norm(a.name).includes(w) ? 3 : 0) + (norm(a.prov).includes(w) ? 2 : 0) + (norm(a.dep).includes(w) ? 1 : 0), 0);
  results.sort((a, b) => score(b) - score(a));
  return results.slice(0, limit).map(({ raw, ...a }) => {
    let x = {};
    try {
      x = JSON.parse(raw || '{}');
    } catch {}
    return { ...a, horario: x.horario?.hora_atencion || null, telefono: x.telefono || null, habilitado: x.habilitado !== false };
  });
}

export async function agencyStats(env) {
  const r = await env.DB.prepare('SELECT COUNT(*) AS n, MAX(updated_at) AS at, COUNT(DISTINCT dep) AS deps FROM shalom_agencies').first().catch(() => null);
  return { total: r?.n || 0, departamentos: r?.deps || 0, at: r?.at || null };
}

// Pasos del rastreo de Shalom API Peru: status.{registrado, origen, transito, destino, reparto, entregado} + demora
export const PASOS = [
  ['registrado', 'Registrado'],
  ['origen', 'En agencia de origen'],
  ['transito', 'En tránsito'],
  ['destino', 'Llegó a la agencia de destino'],
  ['reparto', 'En reparto'],
  ['entregado', 'Entregado a la clienta'],
];
export function trackSummary(data) {
  const st = data?.status && typeof data.status === 'object' ? data.status : null;
  if (!st) return null;
  const pasos = PASOS.map(([k, label]) => ({ k, label, fecha: st[k]?.fecha || null, ok: !!st[k] && st[k].completo !== false }));
  const last = [...pasos].reverse().find((p) => p.fecha || p.ok);
  return { key: last?.k || null, estado: last?.label || 'Sin movimientos', fecha: last?.fecha || null, demora: st.demora ? (typeof st.demora === 'object' ? st.demora.motivo || st.demora.detalle || 'Con demora' : String(st.demora)) : null, pasos };
}

// Rastrear una guía (nro. de orden + código del ticket)
export async function track(env, guia, codigo = '') {
  const g = String(guia || '').trim();
  if (!/^[\w-]{3,40}$/.test(g)) fail(400, 'Escribe el número de orden de la guía.');
  const c = String(codigo || '').trim().toUpperCase();
  if (c && !/^[\w-]{1,40}$/.test(c)) fail(400, 'Código no válido.');
  const cfg = await loadShalom(env);
  let path = cfg.track_path.replace('{guia}', encodeURIComponent(g)).replace('{codigo}', encodeURIComponent(c));
  if (c && !cfg.track_path.includes('{codigo}')) path += (path.includes('?') ? '&' : '?') + `codigo=${encodeURIComponent(c)}`;
  const r = await shalomGet(env, path);
  const sum = r.ok ? trackSummary(r.data) : null;
  const err = !r.ok ? (r.data?.error?.message || r.data?.error || r.text || `Error ${r.status}`) : null;
  return { ...r, path, estado: sum?.estado || null, summary: sum, error: err ? String(err).slice(0, 300) : null };
}

/* ---------- Agencias para el bot (sin IA) ---------- */
const IDXS = {}; // copia en memoria por courier: { at, rows, places }
const TABLA = { shalom: 'shalom_agencies', olva: 'olva_agencies' };

async function index(env, courier = 'shalom') {
  const tabla = TABLA[courier] || TABLA.shalom;
  const st = await env.DB.prepare(`SELECT COUNT(*) AS n, MAX(updated_at) AS at FROM ${tabla}`).first().catch(() => null);
  if (!st?.n) return null;
  const IDX = IDXS[courier];
  if (IDX && IDX.at === st.at && IDX.n === st.n) return IDX;
  const { results } = await env.DB.prepare(`SELECT id, dep, prov, dist, name, address, raw FROM ${tabla}`).all();
  const rows = results.map((r) => {
    let x = {};
    try {
      x = JSON.parse(r.raw || '{}');
    } catch {}
    // Palabras propias del nombre de la agencia («QUILLABAMBA», «HUAYCAN»): sirven para encontrar pueblos que no son distrito
    const lw = norm([r.name, String(x.nombre || '').split('/').pop()].join(' ')).split(/[^a-z0-9]+/).filter((w) => w.length >= 6 && !LUGAR_STOP.has(w));
    return { id: r.id, dep: r.dep, prov: r.prov, dist: r.dist, name: r.name, address: r.address, ok: x.habilitado !== false, horario: x.horario?.hora_atencion || null, lat: Number(x.latitud ?? x.lat) || null, lng: Number(x.longitud ?? x.lng) || null, n: { dep: norm(r.dep), prov: norm(r.prov), dist: norm(r.dist) }, lw: [...new Set(lw)] };
  });
  // Lugares conocidos (distrito, provincia, departamento) para encontrarlos dentro del texto
  const places = new Map();
  for (const r of rows) {
    for (const lv of ['dist', 'prov', 'dep']) {
      const full = r.n[lv];
      if (!full || full.length <= 2) continue;
      places.set(`${lv}:${full}`, { lv, name: full, full });
      // «ATE-VITARTE» también se encuentra si la clienta escribe solo «Ate» o «Vitarte»
      if (/[-/]/.test(full)) for (const part of full.split(/\s*[-/]\s*/)) if (part.length > 2 && !places.has(`${lv}:${part}`)) places.set(`${lv}:${part}`, { lv, name: part, full });
    }
  }
  // Ciudades que la gente dice y que en las agencias figuran con otro nombre (19 dic: «soy de Pucallpa» no encontraba
  // las agencias Shalom de Coronel Portillo y el bot ofrecía solo Olva). Solo si existe ese lugar en las agencias.
  const sinSig = (x) => String(x || '').replace(/[^a-z0-9]/g, '');
  for (const [alias, lv, destino] of CIUDAD_ALIAS) {
    if (places.has(`${lv}:${alias}`) || places.has(`dist:${alias}`) || places.has(`prov:${alias}`)) continue;
    const r = rows.find((x) => sinSig(x.n[lv]) === sinSig(destino));
    if (r) places.set(`${lv}:${alias}`, { lv, name: alias, full: r.n[lv] });
  }
  // Palabras que son parte del nombre de un distrito/provincia/departamento («martin» de San Martín) no son un pueblo aparte
  const placeWords = new Set([...places.values()].flatMap((p) => p.name.split(/[^a-z0-9]+/)));
  for (const r of rows) for (const w of r.lw) if (!placeWords.has(w)) places.set(`lugar:${w}`, { lv: 'lugar', name: w, full: w });
  IDXS[courier] = { at: st.at, n: st.n, rows: rows.map((r) => ({ ...r, courier })), places: [...places.values()].sort((a, b) => b.name.length - a.name.length) };
  return IDXS[courier];
}

const isLimaDep = (d) => d === 'lima' || d === 'callao';
// [como lo dice la gente, nivel, cómo figura en las agencias]
const CIUDAD_ALIAS = [
  ['pucallpa', 'prov', 'coronel portillo'],
  ['puerto maldonado', 'prov', 'tambopata'],
  ['tingo maria', 'dist', 'rupa-rupa'],
  ['la merced', 'dist', 'chanchamayo'],
];
// Palabras de nombres de agencia que no son un lugar
const LUGAR_STOP = new Set(['terminal', 'centro', 'mercado', 'avenida', 'principal', 'paradero', 'estacion', 'agencia', 'sucursal', 'express', 'oficina', 'carretera', 'panamericana', 'grande', 'hospital', 'colegio', 'municipalidad', 'aeropuerto', 'universidad', 'universitaria', 'parque', 'mercedes', 'plazuela', 'cercado', 'urbanizacion', 'esquina', 'puente', 'antigua', 'antiguo', 'segunda', 'primera', 'tercera', 'frente', 'cuadra', 'interior', 'galeria', 'comercial', 'industrial', 'santa', 'santo']);
const W = (name) => new RegExp(`(^|[^a-z0-9])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`);

// Busca un lugar de provincia en el texto y devuelve sus agencias. Lima con cobertura → null (el bot no se mete).
export async function agenciesNear(env, text, sinCobertura = '', quiereAgencia = false, courier = 'shalom') {
  const t = norm(text);
  if (!t) return null;
  const ix = await index(env, courier);
  if (!ix) return null;
  const hits = ix.places.filter((p) => W(p.name).test(t));
  if (!hits.length) return null;
  // Zonas de Lima sin cobertura completa; las parciales («Ate (después del Real Plaza…)») solo si eligió agencia
  const sin = zonasSin(sinCobertura).filter((z) => !z.parcial || quiereAgencia).map((z) => z.name);
  // Lugares de los que hay agencias según lo encontrado (distrito primero)
  const matchRows = (p) => ix.rows.filter((r) => r.ok && (p.lv === 'lugar' ? r.lw.includes(p.name) : r.n[p.lv] === (p.full || p.name)));
  const deps = new Set(hits.filter((h) => h.lv === 'dep').map((h) => h.name));
  // «Cusco», «Arequipa», «Piura» son a la vez departamento, provincia y distrito: se toma el más grande
  // (así se pregunta la zona y no se manda solo la agencia del distrito). Lima y Callao: la provincia (sus distritos).
  const RANK = { lugar: 0, dist: 1, prov: 2, dep: 3 };
  const best = new Map();
  for (const h of hits) {
    const cap = isLimaDep(h.name) ? RANK.prov : RANK.dep;
    if (RANK[h.lv] > cap) continue;
    if (!best.has(h.name) || RANK[best.get(h.name)] < RANK[h.lv]) best.set(h.name, h.lv);
  }
  const usable = hits.filter((h) => best.get(h.name) === h.lv);
  // El distrito manda («Tarapoto San Martín» → agencias de Tarapoto); luego pueblos (Quillabamba), provincia y departamento
  for (const lv of ['dist', 'lugar', 'prov', 'dep']) {
    for (const p of usable.filter((h) => h.lv === lv)) {
      let rows = matchRows(p);
      // Si dijo también un departamento, quedarse con ese (Miraflores de Arequipa ≠ Miraflores de Lima)
      const nonLimaDeps = [...deps].filter((d) => !isLimaDep(d));
      if (nonLimaDeps.length) rows = rows.filter((r) => nonLimaDeps.includes(r.n.dep));
      if (!rows.length) continue;
      const lima = rows.filter((r) => isLimaDep(r.n.dep));
      if (lima.length) {
        // Lima o Callao: solo si es una zona sin cobertura o si la clienta pidió Shalom; si hay duda, el bot no ofrece nada
        // Una palabra suelta («Flores», un apellido) que coincide con una agencia de Lima no frena la búsqueda:
        // se sigue con los demás lugares (Trujillo). Un distrito o provincia de Lima sí: el bot no se mete con Lima.
        if (lima.length !== rows.length) {
          if (lv === 'lugar') continue;
          return null;
        }
        if (!quiereAgencia && !sin.some((z) => lima.some((r) => r.n.dist.includes(z) || z.includes(r.n.dist)))) {
          if (lv === 'lugar') continue;
          return null;
        }
      }
      const title = (r, k) => r[k];
      // Muchas agencias (dijo solo «Piura» o «La Libertad»): primero se pregunta la provincia o el distrito
      if (rows.length > 10 && lv !== 'dist' && lv !== 'lugar') {
        const next = lv === 'dep' ? 'prov' : 'dist';
        const groups = new Map();
        for (const r of rows) groups.set(title(r, next), (groups.get(title(r, next)) || 0) + 1);
        const zonas = [...groups.entries()].sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count }));
        const lugar = titulo(lv === 'dep' ? rows[0].dep : `${rows[0].prov} (${rows[0].dep})`);
        return { kind: 'zonas', courier, nivel: next === 'prov' ? 'provincia' : 'distrito', lugar, dep: rows[0].dep, total: rows.length, zonas: zonas.slice(0, 10), mas: zonas.length > 10 };
      }
      const pick = rows.slice(0, 10);
      const lugar = titulo(lv === 'dep' ? pick[0].dep : lv === 'prov' ? `${pick[0].prov} (${pick[0].dep})` : lv === 'lugar' ? `${p.name.toUpperCase()} (${pick[0].dep})` : `${pick[0].dist} (${pick[0].dep})`);
      return { kind: 'agencias', courier, lugar, total: rows.length, agencias: pick.map(({ n, lw, ...r }) => r) };
    }
  }
  return null;
}

// La clienta escribió su agencia («Shalom Av grau», «Shalon Tambopata av Ucayali»): se busca UNA agencia real que coincida,
// dentro de su zona (destino/distrito/lo que dijo). Devuelve null si no hay agencias o no se sabe su zona,
// { agencia } si hay una clara, o { ninguna: true } si no coincide o hay varias parecidas.
const SEDE_STOP = new Set(['shalom', 'shalon', 'salom', 'chalom', 'agencia', 'agencias', 'sede', 'sucursal', 'recojo', 'recoger', 'recogo', 'recojer', 'oficina', 'avenida', 'jiron', 'calle', 'los', 'las', 'del', 'por', 'para', 'quiero', 'queda', 'cerca', 'frente', 'nro', 'numero', 'dni', 'con', 'que', 'una', 'uno', 'esta', 'este', 'seria', 'mejor', 'envio', 'envia', 'enviar', 'manden', 'mande', 'gracias', 'hola', 'porfavor', 'favor', 'nombre', 'celular',
  // genéricas de dirección: «Barrio Santa Elena» no es la agencia «Barrio San José» (caso real Cajamarca, 14 dic)
  'barrio', 'urb', 'urbanizacion', 'psje', 'pasaje', 'esquina', 'altura', 'cuadra', 'cdra', 'referencia', 'ref', 'lote', 'manzana', 'sector', 'centro', 'plaza']);
export async function matchAgency(env, sedeText, zonaText = '', courier = 'shalom') {
  const ix = await index(env, courier);
  if (!ix) return null;
  const words = [...new Set(norm(sedeText).split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !/^\d+$/.test(w) && !SEDE_STOP.has(w)))];
  if (!words.length) return null;
  const zHits = (t) => ix.places.filter((p) => p.lv !== 'lugar' && W(p.name).test(norm(t)));
  const inHits = (r, hs) => hs.some((p) => r.n[p.lv] === (p.full || p.name));
  const zona = zHits(zonaText);
  const all = [...zona, ...zHits(sedeText)];
  if (!all.length) return null; // sin zona no se puede saber cuál es
  const rows = ix.rows.filter((r) => r.ok && inHits(r, all));
  if (!rows.length) return null;
  const has = (txt, w) => W(w).test(norm(txt));
  const scored = rows.map((r) => {
    // El nombre de su propia ciudad no cuenta («Shalom Piura» no es «AEROPUERTO PIURA»; «Tambopata» no elige entre las de Tambopata)
    const esLugar = (w) => [r.n.dist, r.n.prov, r.n.dep].some((x) => x && W(w).test(x));
    let pal = 0; // por palabras del nombre o la dirección
    for (const w of words) if (!esLugar(w)) pal += (has(r.name, w) ? 3 : 0) + (has(r.address, w) ? 1 : 0);
    // Dos palabras seguidas que están igual en la dirección («Santa Elena», «Av Independencia») valen más
    const seq = norm(sedeText).split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !/^\d+$/.test(w));
    for (let i = 0; i + 1 < seq.length; i++) if (!SEDE_STOP.has(seq[i]) && !SEDE_STOP.has(seq[i + 1]) && W(`${seq[i]} ${seq[i + 1]}`).test(norm(r.address || ''))) pal += 1;
    const lugar = words.filter(esLugar).length;
    return { r, pal, total: pal + lugar + (zona.length && inHits(r, zona) ? 2 : 0) };
  }).sort((a, b) => b.total - a.total);
  const [a, b] = scored;
  // Tiene que coincidir por el nombre (o 2+ palabras de la dirección) y ganarle claro a la siguiente
  if (!a || a.pal < 2 || (b && a.total - b.total < 2)) return { ninguna: true };
  const { n, lw, ...ag } = a.r;
  return { agencia: { ...ag, full: agencyOptions([ag])[0].full } };
}

// Agencias de una zona que la clienta tocó de la lista (provincia o distrito de un departamento)
export async function agenciesIn(env, nivel, name, dep, courier = 'shalom') {
  const ix = await index(env, courier);
  if (!ix) return null;
  const lv = nivel === 'provincia' ? 'prov' : 'dist';
  const rows = ix.rows.filter((r) => r.ok && r.n[lv] === norm(name) && (!dep || r.n.dep === norm(dep)));
  if (!rows.length) return null;
  const pick = rows.slice(0, 10);
  const lugar = titulo(lv === 'prov' ? `${pick[0].prov} (${pick[0].dep})` : `${pick[0].dist} (${pick[0].dep})`);
  return { kind: 'agencias', courier, lugar, total: rows.length, agencias: pick.map(({ n, lw, ...r }) => r) };
}

// Opciones para tocar en WhatsApp: título ≤ 24 y descripción ≤ 72, títulos sin repetir
// La clienta mandó su ubicación de WhatsApp: las agencias Shalom más cercanas (en línea recta)
export async function agenciesByPoint(env, lat, lng, n = 3, courier = 'shalom') {
  lat = Number(lat);
  lng = Number(lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || (!lat && !lng)) return null;
  const ix = await index(env, courier);
  if (!ix) return null;
  const R = 6371;
  const rad = (x) => (x * Math.PI) / 180;
  const km = (a) => {
    const dLat = rad(a.lat - lat);
    const dLng = rad(a.lng - lng);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat)) * Math.cos(rad(a.lat)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  };
  const conPunto = ix.rows.filter((r) => r.ok && r.lat && r.lng && Math.abs(r.lat) <= 20 && Math.abs(r.lng) <= 85).map((r) => ({ r, d: km(r) })).sort((a, b) => a.d - b.d);
  if (!conPunto.length || conPunto[0].d > 60) return null; // lejos de toda agencia (o ubicación fuera del Perú)
  const top = conPunto[0].r;
  // Las cercanas (hasta 25 km) y, como no todas las agencias tienen su punto en el mapa, las de su misma provincia
  const cerca = conPunto.filter((x) => x.d <= 25);
  const ids = new Set(cerca.map((x) => x.r.id));
  const misma = ix.rows.filter((r) => r.ok && !ids.has(r.id) && r.n.dep === top.n.dep && r.n.prov === top.n.prov).map((r) => ({ r, d: r.lat && r.lng ? km(r) : null }))
    .filter((x) => x.d == null || x.d <= 60)
    .sort((a, b) => (a.r.n.dist === top.n.dist ? 0 : 1) - (b.r.n.dist === top.n.dist ? 0 : 1) || (a.d ?? 99) - (b.d ?? 99));
  const near = [...cerca, ...misma].slice(0, n);
  return {
    kind: 'agencias',
    courier,
    lugar: `cerca de tu ubicación (${titulo(top.dist || top.prov)}, ${titulo(top.dep)})`,
    total: near.length,
    agencias: near.map(({ r, d }) => {
      const { n: _n, lw: _lw, ...a } = r;
      return { ...a, km: d == null ? null : Math.round(d * 10) / 10 };
    }),
    zona: { dep: top.dep, prov: top.prov, dist: top.dist, lima: isLimaDep(top.n.dep) && /^(lima|callao)$/.test(top.n.prov), km: conPunto[0].d },
  };
}

export function agencyOptions(list) {
  const used = new Set();
  const max = list.length <= 3 ? 20 : 24; // botones: 20 letras; lista: 24
  return list.map((a) => {
    const nm = titulo(a.name);
    let title = nm.length > max ? `${nm.slice(0, max - 1)}…` : nm;
    for (let i = 2; used.has(title.toLowerCase()); i++) title = `${nm.slice(0, max - 4)} ${i}`;
    used.add(title.toLowerCase());
    const desc = [a.km != null ? `a ${a.km} km` : null, titulo(a.address), titulo(a.dist)].filter(Boolean).join(' · ');
    // full = lo que se guarda como sede y va al formulario: corto, «ciudad + agencia» (la dirección va en desc)
    return { title, desc: desc.length > 72 ? `${desc.slice(0, 71)}…` : desc, full: armarSede(a.name, a.dist || a.prov, a.dep) };
  });
}
