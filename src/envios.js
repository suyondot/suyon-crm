// Envíos a provincia (Shalom / Olva): registro desde formularios, cruce con la guía, «ya recogió», ajustes e importación
import { resolverPend } from './guias-pend.js';
import { now, fail, clip, localDay, titulo } from './util.js';
import { addSpend } from './saldo.js';
import { iaAllowed, anthropicKeyFor } from './billetera.js';
import { cfgOf, normPhone, priceFor, insertOrder, getOrder, addEvent, shape, adelantoPara } from './orders.js';
import { setOrderStatus } from './automations.js';
import { strip } from './catalogo.js';
import { PROV_DESDE } from './cobranza.js';

export const ABIERTOS = ['enviado', 'en_camino', 'en_agencia', 'falta_abonar'];
export const REGISTRO = ['por_pagar', 'validado'];

/* ---------------- Ajustes de envíos (dentro de stores.order_cfg) ---------------- */

export const DEFAULT_ENV = {
  productos: [], // [{ nombre, precios: {1,2,3,4}, colores: [], tallas: [] }]
  extras: [], // [{ nombre: 'Polo', precio: 25 }]
  remitentes: [], // [{ id, nombre, dni, cel }]
  origen: '',
  dias_aviso: 20,
  dias_devolver: 25,
};

export function envCfg(store) {
  const cfg = cfgOf(store);
  const e = { ...DEFAULT_ENV, ...(cfg.envios || {}) };
  if (!Array.isArray(e.productos) || !e.productos.length) {
    e.productos = [{ nombre: cfg.producto, precios: { ...cfg.precios }, colores: [], tallas: ['XS', 'S', 'M', 'L', 'XL'] }];
  }
  return e;
}

const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);
const list = (v, n) => (Array.isArray(v) ? v : String(v || '').split(/[,\n]/)).map((x) => clip(String(x || '').trim(), 30)).filter(Boolean).slice(0, n);

export function cleanEnvCfg(b, cur) {
  const e = { ...cur };
  if (Array.isArray(b.productos)) {
    e.productos = b.productos.slice(0, 12).map((p) => {
      const precios = {};
      for (const [k, v] of Object.entries(p?.precios || {})) if (/^\d{1,2}$/.test(k) && Number(v) > 0) precios[k] = Math.round(Number(v) * 100) / 100;
      return { nombre: clip(String(p?.nombre || '').trim(), 60), precios, colores: list(p?.colores, 20), tallas: list(p?.tallas, 12) };
    }).filter((p) => p.nombre);
    if (!e.productos.length) fail(400, 'Deja al menos un producto.');
  }
  if (Array.isArray(b.extras)) {
    e.extras = b.extras.slice(0, 10).map((x) => ({ nombre: clip(String(x?.nombre || '').trim(), 30), precio: Math.max(0, num(x?.precio)) })).filter((x) => x.nombre);
  }
  if (Array.isArray(b.remitentes)) {
    e.remitentes = b.remitentes.slice(0, 6).map((x, i) => ({
      id: clip(String(x?.id || `r${i + 1}`), 20),
      nombre: clip(String(x?.nombre || '').trim(), 80),
      dni: String(x?.dni || '').replace(/\D/g, '').slice(0, 12),
      cel: String(x?.cel || '').replace(/\D/g, '').slice(-9),
    })).filter((x) => x.nombre);
  }
  if ('origen' in b) e.origen = clip(String(b.origen || '').trim(), 200);
  if ('dias_aviso' in b) e.dias_aviso = Math.min(Math.max(Math.round(num(b.dias_aviso, 20)), 3), 60);
  if ('dias_devolver' in b) e.dias_devolver = Math.min(Math.max(Math.round(num(b.dias_devolver, 25)), e.dias_aviso + 1), 90);
  return e;
}

export async function saveEnvCfg(env, store, e) {
  const cfg = cfgOf(store);
  cfg.envios = e;
  await env.DB.prepare('UPDATE stores SET order_cfg = ?, rev = rev + 1 WHERE id = ?').bind(JSON.stringify(cfg), store.id).run();
  return e;
}

/* ---------------- Lectura de formularios pegados ---------------- */

const nrm = (s) => strip(s).replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const dig = (s) => String(s || '').replace(/\D/g, '');
const tcase = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase().replace(/(^|[\s(\/-])\p{L}/gu, (m) => m.toUpperCase()).replace(/\b(De|Del|La|Las|Los|Y)\b/g, (w) => w.toLowerCase()).replace(/^./, (c) => c.toUpperCase());

// Sinónimos de color: el nombre final es el que use el producto (Plomo claro o Gris claro, Guinda o Vino…)
const COLOR_GROUPS = [
  ['gris claro', 'plomo claro'],
  ['gris oscuro', 'plomo oscuro', 'plomo', 'gris'],
  ['celeste bebe', 'celeste'],
  ['azul noche', 'azul marino', 'azul', 'marino'],
  ['vino', 'guinda', 'granate', 'rojo vino'],
  ['perla', 'blanco', 'hueso', 'crema'],
  ['beige', 'nude', 'camel'],
  ['marron topo', 'marron', 'topo'],
  ['negro'],
  ['aceituna', 'oliva'],
  ['rosado pastel', 'rosado', 'rosa'],
  ['verde botella', 'verde'],
  ['lila'],
  ['naranja'],
  ['cafe claro'],
  ['cafe'],
  ['rojo intenso'],
  ['rojo'],
];

export function mapColor(word, colores = []) {
  const w = nrm(word);
  if (!w) return '';
  const own = colores.map((c) => [nrm(c), c]);
  const exact = own.find(([n]) => n === w);
  if (exact) return exact[1];
  const g = COLOR_GROUPS.find((grp) => grp.some((x) => new RegExp(`(^| )${x}( |$)`).test(w)));
  if (g) {
    const hit = own.find(([n]) => g.includes(n));
    if (hit) return hit[1];
    return tcase(g[0]);
  }
  return tcase(w).slice(0, 24);
}

export function productoDe(texto, productos) {
  const t = nrm(texto);
  if (!t) return null;
  let best = null;
  let score = 0;
  for (const p of productos) {
    const toks = nrm(p.nombre).split(' ').filter((x) => x.length >= 4);
    let s = toks.reduce((a, k) => a + (t.includes(k.slice(0, Math.max(4, k.length - 1))) ? 1 : 0), 0);
    if (/\brecto\b/.test(t) && /recto/.test(nrm(p.nombre))) s += 2;
    if (s > score) [best, score] = [p, s];
  }
  return best;
}

export function splitForms(txt) {
  const parts = String(txt || '').split(/\n(?=\s*\*?\s*(?:Shalom|OLVA|Env[ií]o para)\b)/i).map((s) => s.trim()).filter((s) => /Nombre\s*:/i.test(s));
  return parts.length ? parts : [String(txt || '')];
}

export function parseForm(txt, ecfg, adelantoDef = 30) {
  const T = String(txt || '').replace(/\r/g, '');
  const L = T.split('\n').map((s) => s.trim()).filter(Boolean);
  const get = (re) => {
    for (const l of L) {
      const m = l.match(re);
      if (m) return m[1].trim();
    }
    return '';
  };
  const o = { courier: 'shalom' };
  const hd = L.find((l) => /shalom|olva|env[ií]o para/i.test(l)) || '';
  if (/olva/i.test(hd)) o.courier = 'olva';
  let dest = hd.replace(/^[^:]*:/, '').replace(/[🚚📦*]/gu, '').trim();
  const sede = get(/Sede\s*:\s*(.+)/i);
  if (!dest && sede && !/confirmar/i.test(sede)) dest = sede;
  o.destino = tcase(dest || sede || '').slice(0, 160);
  o.nombre = tcase(get(/Nombre\s*:\s*(.+)/i).split(/➡️|\bdni\b|\bcel\b/i)[0].replace(/\./g, ' ')).slice(0, 80);
  o.dni = dig(get(/DNI\s*:\s*(.+)/i).split(/cel/i)[0]).slice(0, 12);
  o.celular = dig(get(/(?:CEL|celular)[^:]*:\s*(.+)/i)).slice(-9);
  const ped = get(/Pedido\s*:\s*(.+)/i) || '';
  let cant = Number(dig(get(/Cantidad\s*:\s*(.+)/i))) || 0;
  const prod = productoDe(ped, ecfg.productos);
  o.producto = prod ? prod.nombre : tcase(ped).slice(0, 60) || ecfg.productos[0]?.nombre || 'Producto';
  if (!prod && /\d/.test(ped) && !cant) cant = Number((ped.match(/(\d+)/) || [])[1]) || 0;
  const colores = prod?.colores || [];
  const tline = get(/Talla[s]?\s*:\s*(.+)/i);
  const cline = get(/Colou?r(?:es)?\s*:\s*(.+)/i);
  const cTxt = (cline || '').replace(/\((?:XXL|XL|XS|S|M|L)\)/gi, '').replace(/\b(XXL|XL|XS|S|M|L)\b\s*[-–:/]?/g, ' ').replace(/\b\d+\s*x\b/gi, ' ');
  const cl = cTxt.split(/,|;|\/|·|\sy\s|\se\s/i).map((s) => mapColor(s, colores)).filter(Boolean);
  let tl = [];
  const rep = `${tline || ''} `.match(/(\d+)\s*x?\s*(XXL|XL|XS|S|M|L)\b/gi);
  if (rep) {
    for (const r of rep) {
      const z = r.match(/(\d+)\s*x?\s*(\S+)/i);
      for (let i = 0; i < Number(z[1]); i++) tl.push(z[2].toUpperCase());
    }
  } else {
    const R = /\b(XXL|XL|XS|S|M|L)\b/g;
    let mm;
    while ((mm = R.exec(`${tline || ''}`.toUpperCase()))) tl.push(mm[1]);
  }
  if (!tl.length && cline) {
    const R = /\b(XXL|XL|XS|S|M|L)\b/g;
    let mm;
    while ((mm = R.exec(cline))) tl.push(mm[1]);
  }
  tl = tl.map((t) => (t === 'XXL' ? 'XL' : t));
  const pr = cant || cl.length || tl.length || 1;
  if (tl.length && tl.length < pr) while (tl.length < pr) tl.push(tl[tl.length - 1]);
  if (cl.length === 1 && pr > 1) while (cl.length < pr) cl.push(cl[0]);
  o.items = unitsToItems(o.producto, pr, cl, tl);
  const money = (s) => {
    const v = String(s || '').replace(/,/g, '.').match(/\d+(\.\d+)?/);
    return v ? Number(v[0]) : undefined;
  };
  o.total = money(get(/Monto\s*total\s*:\s*(.+)/i));
  if (o.total === undefined && prod) o.total = priceFor(pr, { precios: prod.precios }) || undefined;
  o.adelanto = money(get(/Adelanto\s*:\s*(.+)/i));
  if (!o.adelanto && /pag[oó]\s*todo/i.test(T) && o.total !== undefined) o.adelanto = o.total;
  if (o.adelanto === undefined) o.adelanto = typeof adelantoDef === 'function' ? adelantoDef(o.total) : adelantoDef;
  return o;
}

// Unidades (color i, talla i) → productos agrupados
export function unitsToItems(producto, n, cl = [], tl = []) {
  const map = new Map();
  const total = Math.max(1, Math.min(Number(n) || 1, 200));
  for (let i = 0; i < total; i++) {
    const it = { producto, talla: tl[i] || tl[tl.length - 1] || '', color: cl[i] || '' };
    const k = `${it.talla}|${it.color}`;
    if (map.has(k)) map.get(k).cantidad++;
    else map.set(k, { ...it, cantidad: 1 });
  }
  return [...map.values()];
}

/* ---------------- Búsquedas ---------------- */

const OPEN_ANY = "status NOT IN ('recogido','no_recogido','cancelado')";

// ¿Ya existe un envío abierto de esta clienta? (por DNI, celular o nombre)
const openAgencia = (env, store) => env.DB.prepare(
  `SELECT id, number, nombre, dni, celular, status, guia, guia_codigo FROM orders WHERE store_id = ? AND modo = 'agencia' AND ${OPEN_ANY} ORDER BY id DESC LIMIT 3000`
).bind(store.id).all().then((r) => r.results);

function dupIn(list, o) {
  const nn = nrm(o.nombre);
  const hit = list.find((x) => (o.dni && o.dni.length >= 7 && dig(x.dni) === o.dni)
    || (o.celular && o.celular.length === 9 && dig(x.celular).slice(-9) === o.celular)
    || (nn && nn.split(' ').length >= 2 && nrm(x.nombre) === nn));
  if (!hit) return null;
  return REGISTRO.includes(hit.status) ? `ya está en Registro (pedido #${hit.number})` : `ya tiene guía ${hit.guia_codigo || hit.guia || ''} (pedido #${hit.number})`;
}

export async function dupOf(env, store, o) {
  return dupIn(await openAgencia(env, store), o);
}

/* ---------------- Registro: formularios pegados → pedidos ---------------- */

// Rápido: 2 consultas al inicio (envíos abiertos y chats) y 2 por formulario (crear + batch). Devuelve los envíos creados
// para que la pantalla los agregue sin volver a bajar toda la lista.
export async function addForms(env, store, { text, fecha, force }, userId) {
  if (!/Nombre\s*:/i.test(String(text || ''))) fail(400, 'No reconocí un formulario: falta la línea «Nombre:».');
  const ecfg = envCfg(store);
  const acfg = cfgOf(store);
  const adel = acfg.adelanto_pct ? (t) => adelantoPara(acfg, t) : Number(acfg.adelanto) || 0;
  const tz = store.timezone || 'America/Lima';
  const forms = splitForms(text).slice(0, 30).map((fx) => ({ fx, o: parseForm(fx, ecfg, adel) }));
  const was = [...new Set(forms.map((f) => normPhone(f.o.celular)).filter(Boolean))];
  const [open, chats] = await Promise.all([
    force ? [] : openAgencia(env, store),
    was.length
      ? env.DB.prepare(`SELECT id, ad_id, wa_id FROM chats WHERE store_id = ? AND sim = 0 AND wa_id IN (${was.map(() => '?').join(', ')})`).bind(store.id, ...was).all().then((r) => r.results).catch(() => [])
      : [],
  ]);
  const chatBy = Object.fromEntries(chats.map((c) => [c.wa_id, c]));
  let createdAt = null;
  if (fecha && /^\d{4}-\d{2}-\d{2}$/.test(fecha) && fecha !== localDay(now(), tz)) createdAt = Date.parse(`${fecha}T19:00:00-05:00`) || null;
  const out = [];
  for (const { fx, o } of forms) {
    if (!o.nombre) {
      out.push({ ok: false, text: 'Un formulario no tiene nombre: no se agregó.' });
      continue;
    }
    const d = force ? null : dupIn(open, o);
    if (d) {
      out.push({ ok: false, dup: true, nombre: o.nombre, text: `${o.nombre}: ${d}. No se agregó.`, form: fx });
      continue;
    }
    const ch = chatBy[normPhone(o.celular)] || null;
    const order = await insertOrder(env, store, {
      modo: 'agencia', status: 'validado', nombre: o.nombre, dni: o.dni, celular: o.celular, sede: o.destino, ciudad: o.destino.split(/[(,–-]/)[0].trim(),
      items: o.items, ...(o.total !== undefined ? { total: o.total } : {}), adelanto: o.adelanto, courier: o.courier,
      chat_id: ch?.id || null, ad_id: ch?.ad_id || null,
    }, { userId, source: 'manual', createdAt, nota: 'Registrado desde un formulario pegado' });
    if (!force) open.unshift(order); // el mismo formulario pegado dos veces en el mismo envío también es duplicado
    out.push({ ok: true, id: order.id, nombre: o.nombre, envio: compact(order), text: `${o.nombre} · ${o.items.map((i) => `${i.cantidad} ${[i.talla, i.color].filter(Boolean).join(' ')}`).join(', ')} · S/${order.total} → Registro (pedido #${order.number})` });
  }
  return out;
}

/* ---------------- Cruzar la guía con su pedido ---------------- */

const fixOrden = (s) => {
  const t = String(s || '');
  const olva = t.match(/(\d{8})\s*-\s*(\d{2})/);
  return olva ? `${olva[1]}-${olva[2]}` : dig(t).slice(0, 20);
};

// DNI o carnet de extranjería para comparar: solo números y sin ceros delante (el CE a veces viene con ceros hasta 12)
export const docKey = (s) => dig(s).replace(/^0+/, '');
// ¿El nombre de la guía es de esta clienta? Cuenta palabras iguales, pero solo vale si coincide al menos un APELLIDO
// (los nombres de pila se repiten mucho: «Carmen Rosa», «María Elena»). Con otro DNI en la guía pide 3 palabras.
// Devuelve cuántas palabras coinciden (0 = no es ella).
export function mismaPersona(nombreGuia, nombrePedido, otroDni = false) {
  const g = new Set(nrm(nombreGuia).split(' ').filter((p) => p.length > 2 && !NOM_STOP.has(p)));
  const pw = nrm(nombrePedido).split(' ').filter((p) => p.length > 2 && !NOM_STOP.has(p));
  if (pw.length < 2 || !g.size) return 0;
  // una letra distinta vale en palabras largas (González / Gonzales)
  const gs = [...g];
  const esta = (p) => g.has(p) || (p.length >= 5 && gs.some((q) => q.length === p.length && [...p].filter((ch, i) => ch !== q[i]).length === 1));
  const n = pw.filter(esta).length;
  // apellidos = las 2 últimas palabras del pedido (se escribe «nombres apellidos»); con 2 palabras, la última
  const ape = pw.length >= 3 ? pw.slice(-2) : pw.slice(-1);
  if (!ape.some(esta)) return 0;
  return n >= (otroDni ? Math.min(3, pw.length) : 2) ? n : 0;
}
const NOM_STOP = new Set(['del', 'las', 'los', 'san', 'santa', 'viuda', 'vda']);

export async function crossGuide(env, store, { codigo, dni, orden, qr, fecha, courier, nombre, destino, celular }, userId, flex = false) {
  const code = String(codigo || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
  const ord = fixOrden(orden);
  const isOlva = courier === 'olva' || /^\d{8}-\d{2}$/.test(ord);
  const ecfg = envCfg(store);
  const rems = ecfg.remitentes.map((r) => r.dni).filter(Boolean);
  const d = dig(dni).slice(0, 12);
  if (ord) {
    const ya = await env.DB.prepare("SELECT id, number, nombre, aviso_espera FROM orders WHERE store_id = ? AND modo = 'agencia' AND guia = ?").bind(store.id, ord).first();
    // Guía creada desde Control Total y esta es su foto impresa: Shalom ya tiene el paquete → sale su aviso (lo hace la ruta)
    if (ya?.aviso_espera) return { ok: true, id: ya.id, ya: true, track: false, text: `📦 Guía ${code || ord} de ${ya.nombre || `pedido #${ya.number}`}: ya estaba creada y el paquete ya está en Shalom → sale su aviso «Guía enviada» (pedido #${ya.number}).` };
    if (ya) return { ok: false, ya: true, text: `La guía ${code || ord} ya estaba registrada (pedido #${ya.number}, ${ya.nombre || ''}).` };
  }
  const { results: reg } = await env.DB.prepare(
    `SELECT * FROM orders WHERE store_id = ? AND modo = 'agencia' AND status IN ('por_pagar','validado') ORDER BY id LIMIT 2000`
  ).bind(store.id).all();
  let target = null;
  if (d && !rems.includes(d)) target = reg.find((x) => docKey(x.dni) === docKey(d));
  if (!target && d && d.length >= 8 && !rems.includes(d) && !isOlva) {
    // (9 dic) Pedido agendado como Lima / contra entrega pero llegó su guía de Shalom con ese DNI: es de agencia.
    // Solo con el DNI exacto y un único pedido abierto; se pasa a Agencia · Validado y se cruza.
    const { results: otros } = await env.DB.prepare(
      `SELECT * FROM orders WHERE store_id = ? AND modo != 'agencia' AND status IN ('nuevo','confirmado','reprogramado') AND guia IS NULL AND created_at > ? ORDER BY id DESC LIMIT 400`
    ).bind(store.id, now() - 20 * 864e5).all();
    const m = otros.filter((x) => docKey(x.dni) === docKey(d));
    if (m.length === 1) {
      await env.DB.prepare("UPDATE orders SET modo = 'agencia', status = 'validado', status_at = COALESCE(status_at, ?), courier = COALESCE(courier, 'shalom'), updated_at = ? WHERE id = ?").bind(now(), now(), m[0].id).run();
      await addEvent(env, m[0].id, 'edicion', `Estaba como ${m[0].modo === 'lima' ? 'Lima' : 'contra entrega'} pero llegó su guía de Shalom (DNI ${d}): pasó a Agencia`, userId);
      target = await getOrder(env, m[0].id);
    }
  }
  if (!target && isOlva && nombre) {
    // Olva no trae DNI: se busca por nombre (puede venir recortado) y destino
    const w = nrm(nombre).split(' ').filter(Boolean);
    const dz = nrm(destino);
    const sc = (x) => {
      const nn = nrm(x.nombre).split(' ');
      let s = 0;
      if (w[0] && nn.includes(w[0])) s += 2;
      if (w[1] && nn.some((p) => p.startsWith(w[1]))) s += 2;
      if (dz && dz.split(' ').some((p) => p.length > 3 && nrm(`${x.sede} ${x.ciudad}`).includes(p))) s += 1;
      if (x.courier === 'olva') s += 1;
      return s;
    };
    const C = reg.map((x) => [sc(x), x]).filter((a) => a[0] >= 3).sort((a, b) => b[0] - a[0]);
    if (C.length && !(C[1] && C[1][0] === C[0][0])) target = C[0][1];
  }
  // Segunda vuelta (flex): la guía está a nombre o DNI de otra persona (recoge un familiar, la registraron con otro DNI)
  let via = '';
  if (!target && flex && !isOlva && reg.length) {
    // 1) ¿la clienta escribió ese DNI en su chat? (manda el DNI de quien recoge)
    if (d && d.length >= 8 && !rems.includes(d)) {
      const { results: hit } = await env.DB.prepare(
        `SELECT DISTINCT m.chat_id FROM messages m JOIN orders o ON o.chat_id = m.chat_id
         WHERE o.store_id = ? AND o.modo = 'agencia' AND o.status IN ('por_pagar','validado') AND m.sender = 'cli'
           AND REPLACE(REPLACE(REPLACE(COALESCE(m.body,'') || ' ' || COALESCE(m.transcript,''), ' ', ''), '-', ''), '.', '') LIKE ? LIMIT 3`
      ).bind(store.id, `%${d}%`).all();
      if (hit.length === 1) { target = reg.find((x) => x.chat_id === hit[0].chat_id) || null; if (target) via = 'chat'; }
    }
    // 1b) DNI con un solo número distinto (la foto se leyó mal o se escribió mal) y nadie más empata
    if (!target && d && d.length >= 8 && !rems.includes(d)) {
      const casi = reg.filter((x) => {
        const xd = docKey(x.dni);
        const dk = docKey(d);
        if (xd.length !== dk.length) return false;
        let n = 0;
        for (let i = 0; i < dk.length && n < 2; i++) if (xd[i] !== dk[i]) n++;
        return n === 1;
      });
      if (casi.length === 1) { target = casi[0]; via = 'dni1'; }
    }
    // 1c) el celular de la guía es el del pedido (o el WhatsApp de su chat) y nadie más empata
    const cel = dig(celular).slice(-9);
    if (!target && /^9\d{8}$/.test(cel)) {
      const { results: cs } = await env.DB.prepare(
        `SELECT o.id FROM orders o LEFT JOIN chats ch ON ch.id = o.chat_id
         WHERE o.store_id = ? AND o.modo = 'agencia' AND o.status IN ('por_pagar','validado') AND (o.celular LIKE ? OR ch.wa_id LIKE ?) LIMIT 3`
      ).bind(store.id, `%${cel}`, `%${cel}`).all();
      const ids = [...new Set(cs.map((x) => x.id))];
      if (ids.length === 1) { target = reg.find((x) => x.id === ids[0]) || null; if (target) via = 'celular'; }
    }
    // 2) mismo nombre Y apellido y nadie más empata. (19 dic) Antes bastaban 2 palabras: «Carmen Rosa» Díaz Castillo
    // se cruzó con la guía de «Carmen Rosa» Solórzano Mendoza (otro DNI) y le llegó una guía ajena. Ahora tiene que
    // coincidir al menos un apellido, y si la guía trae un DNI distinto, nombre y los dos apellidos.
    if (!target && nombre) {
      const sc = (x) => mismaPersona(nombre, x.nombre, d && d.length >= 8 && docKey(d) !== docKey(x.dni));
      const C = reg.map((x) => [sc(x), x]).filter((a) => a[0] > 0).sort((a, b) => b[0] - a[0]);
      if (C.length && !(C[1] && C[1][0] === C[0][0])) { target = C[0][1]; via = 'nombre'; }
    }
  }
  if (!target) {
    // Sin documento leído igual se busca por celular, nombre o agencia (segunda vuelta); si nada, se escribe a mano
    if (!d && !isOlva) return { ok: false, nf: true, sinDoc: true, text: `Guía ${code || ord}: no se leyó el DNI ni el carnet.` };
    const g = d ? await env.DB.prepare(`SELECT * FROM orders WHERE store_id = ? AND modo = 'agencia' AND dni = ? AND ${OPEN_ANY} AND status NOT IN ('por_pagar','validado') ORDER BY id DESC`).bind(store.id, d).first() : null;
    // (14 dic) La guía la creó Control Total pero en el mostrador de Shalom hicieron OTRA (la primera no se usó):
    // la guía impresa manda → se cambia en el pedido y a la clienta se le manda la correcta.
    if (g && ord && !isOlva && ord !== g.guia && g.guia_ose && ['enviado', 'en_camino'].includes(g.status) && (!g.guia_estado || /origen|registrad/i.test(g.guia_estado))) {
      return reemplazarGuia(env, store, g, { ord, code, qr, fecha }, userId);
    }
    if (g) return { ok: false, text: `El DNI ${d} ya tiene guía ${g.guia_codigo || g.guia} (pedido #${g.number}).` };
    return { ok: false, nf: true, text: isOlva ? `Olva ${ord} (${nombre || '?'} · ${destino || '?'}): no encontré a quién corresponde. Crúzala a mano con el DNI.` : `Guía ${code || ord}${d ? ` · DNI ${d}` : ''}: no hay ningún pedido en Registro con ese DNI.` };
  }
  return linkGuide(env, store, target, { ord, code, qr, fecha, isOlva, nombre, d, via }, userId);
}

// Shalom hizo otra guía en el mostrador para un pedido cuya guía creó Control Total: se cambia por la impresa
async function reemplazarGuia(env, store, o, { ord, code, qr, fecha }, userId) {
  const antes = o.guia_codigo || o.guia;
  const nota = `🔁 Shalom hizo otra guía en el mostrador: antes ${antes}, ahora ${code || ord}. Revisa qué clave le pusieron.`;
  const t = Date.parse(fecha || '') || now();
  await env.DB.prepare(
    `UPDATE orders SET guia = ?, guia_codigo = ?, guia_qr = ?, guia_ose = NULL, guia_estado = NULL, guia_at = NULL, enviado_at = ?, aviso_espera = NULL,
       guia_foto = NULL, guia_foto_at = NULL, notas = TRIM(COALESCE(notas,'') || CASE WHEN COALESCE(notas,'') = '' THEN '' ELSE char(10) END || ?), updated_at = ? WHERE id = ?`
  ).bind(ord, code || null, qr ? clip(String(qr), 200) : null, t, nota, now(), o.id).run();
  await addEvent(env, o.id, 'edicion', nota, userId);
  if (ord) await resolverPend(env, { orden: ord, orderId: o.id, orderStoreId: store.id, userId, como: 'cambió la guía (la hicieron en el mostrador)' }).catch(() => {});
  return {
    ok: true, id: o.id, track: true, reemplazo: { antes, avisado: !o.aviso_espera },
    text: `🔁 ${o.nombre || `Pedido #${o.number}`} (#${o.number}): Shalom le hizo otra guía en el mostrador (antes ${antes}, ahora ${code || ord}). Ya la cambié${o.aviso_espera ? '' : ' y le mando la correcta'} · ⚠️ pregunta qué clave le pusieron`,
  };
}

const COMO_PEND = { dni1: 'DNI con un número distinto', chat: 'el DNI que ella mandó en su chat', nombre: 'el nombre', celular: 'el celular', mano: 'eligieron a la clienta a mano' };
const VIA_TXT = { chat: 'el DNI que ella mandó en su chat', nombre: 'el nombre', celular: 'el celular', mano: 'lo que eligió el equipo (misma agencia)' };

// Pone la guía en el pedido y lo pasa a Por cobrar
export async function linkGuide(env, store, target, { ord, code, qr, fecha, isOlva, nombre, d, via }, userId) {
  const t = Date.parse(fecha || '') || now();
  await env.DB.prepare('UPDATE orders SET guia = ?, guia_codigo = ?, guia_qr = COALESCE(?, guia_qr), courier = ?, enviado_at = ?, updated_at = ? WHERE id = ?')
    .bind(ord || null, code || null, qr ? clip(String(qr), 200) : null, isOlva ? 'olva' : 'shalom', t, now(), target.id).run();
  await addEvent(env, target.id, 'edicion', `Guía ${isOlva ? 'Olva' : 'Shalom'} registrada: ${[ord && `orden ${ord}`, code && `código ${code}`].filter(Boolean).join(' · ')}`, userId);
  let otra = '';
  const mismo = nombre && nrm(nombre).split(' ').filter((p) => p.length > 2).filter((p) => nrm(target.nombre).split(' ').includes(p)).length >= 2;
  if (via === 'dni1') {
    otra = `La guía dice DNI ${d} y el pedido ${dig(target.dni)} (un número distinto)`;
    await env.DB.prepare("UPDATE orders SET notas = TRIM(COALESCE(notas,'') || CASE WHEN COALESCE(notas,'') = '' THEN '' ELSE char(10) END || ?) WHERE id = ?").bind(otra, target.id).run();
    await addEvent(env, target.id, 'edicion', `${otra}: la crucé por el DNI casi igual`, userId);
  } else if (via && !(via === 'mano' && mismo && (!d || dig(target.dni) === d))) {
    const quien = [nombre && titulo(nombre), d && `DNI ${d}`].filter(Boolean).join(' · ');
    otra = `Guía a nombre de ${quien || 'otra persona'} (recoge ella)`;
    await env.DB.prepare("UPDATE orders SET notas = TRIM(COALESCE(notas,'') || CASE WHEN COALESCE(notas,'') = '' THEN '' ELSE char(10) END || ?) WHERE id = ?").bind(otra, target.id).run();
    await addEvent(env, target.id, 'edicion', `${otra}: la crucé por ${VIA_TXT[via] || via}`, userId);
  }
  const cur = await setOrderStatus(env, store, await getOrder(env, target.id), 'enviado', userId, 'se registró la guía');
  // Si esa guía estaba en «Guías por resolver», queda resuelta
  if (ord) await resolverPend(env, { orden: ord, orderId: cur.id, orderStoreId: store.id, userId, como: COMO_PEND[via] || (isOlva ? 'se registró con la boleta de Olva' : 'se cruzó por el DNI') }).catch(() => {});
  return { ok: true, id: cur.id, track: !!(cur.guia && (cur.guia_codigo || isOlva)), text: `Guía ${code || ord} cruzada con ${cur.nombre} → Por cobrar (pedido #${cur.number})${otra && via !== 'mano' ? ` · ⚠️ ${otra}: revisa que sea ella` : otra ? ` · ${otra}` : ''}`, via };
}

// Pedidos sin guía del mismo lugar que dice la guía (para elegir con un toque cuando el nombre y el DNI no coinciden)
const DEST_STOP = new Set(['shalom', 'olva', 'agencia', 'sede', 'calle', 'jiron', 'avenida', 'pasaje', 'mz', 'lote', 'peru', 'nro', 'numero', 'frente', 'cerca', 'altura', 'cuadra', 'centro', 'santa', 'santo', 'nueva', 'nuevo', 'norte', 'sur', 'este', 'oeste', 'alto', 'baja', 'bajo', 'puerto', 'terminal', 'plaza', 'mercado', 'principal']);
// Pedidos que pudieron salir con esa guía: agendados el día anterior al envío o ese mismo día (hora de Lima)
export function ventanaGuia(fecha, dias = 2) {
  const t = Date.parse(fecha || '');
  if (!t) return null;
  const dia = new Date(t - 5 * 3600e3).toISOString().slice(0, 10);
  const fin = Date.parse(`${dia}T23:59:59.999-05:00`);
  // con hora en la guía, el límite es esa hora exacta (no se pudo agendar después de enviarse)
  const conHora = /T\d{2}:\d{2}/.test(fecha) && !/T00:00(:00)?/.test(fecha);
  return { desde: fin + 1 - dias * 86400e3, hasta: conHora ? t : fin };
}

// Olva no sale todos los días (11 dic, Jordan): una guía de Olva puede ser de pedidos agendados en los 8 días anteriores.
// Se muestran también los de ese lugar que YA tienen guía (marcados, no se pueden elegir) para descartar con la vista.
export async function candidatosGuia(env, stores, g, ancho = false) {
  const { destino, nombre, fecha, courier, tipo, orden } = g;
  const olva = courier === 'olva' || tipo === 'olva' || /^\d{8}-\d{2}$/.test(String(orden || '').trim());
  const dz = ` ${nrm(destino)} `;
  const toks = [...new Set(nrm(destino).split(' ').filter((p) => p.length >= 4 && !DEST_STOP.has(p)))];
  if (!toks.length || !stores.length) return [];
  const ids = stores.map((s) => s.id);
  // (14 dic) Si no hay nadie de esos 2 días, se mira 10 días atrás: pedidos que esperaban stock y salieron después
  const v = ventanaGuia(fecha, olva ? 8 : ancho ? 10 : 2) || (olva ? { desde: Date.now() - 8 * 86400e3, hasta: Date.now() } : null);
  // solo pedidos AGENDADOS (pago validado / ✅ PROVINCIA): una guía no sale de un pedido que no se confirmó.
  // En Olva también los que ya salieron con guía (para verlos y descartarlos), marcados con ya_guia.
  const { results } = await env.DB.prepare(
    `SELECT id, store_id, number, nombre, dni, sede, ciudad, distrito, items, total, created_at, status_at, status, guia, courier FROM orders
     WHERE store_id IN (${ids.map(() => '?').join(',')}) AND modo = 'agencia'
       AND ${olva ? "(status = 'validado' OR (status IN ('enviado','en_camino','en_agencia','falta_abonar','recogido') AND guia IS NOT NULL))" : "status = 'validado' AND guia IS NULL"}
       ${v ? 'AND ((created_at BETWEEN ? AND ?) OR (status_at BETWEEN ? AND ?))' : ''}
     ORDER BY id DESC LIMIT 3000`
  ).bind(...ids, ...(v ? [v.desde, v.hasta, v.desde, v.hasta] : [])).all();
  const nw = [...new Set(nrm(nombre).split(' ').filter((p) => p.length > 2))];
  // ¿la agencia del pedido es exactamente la de la guía? (todas las palabras del nombre de la agencia están en el destino)
  const exacta = (x) => {
    const ag = nrm(String(x.sede || '').split(/—|\(/)[0]).split(' ').filter((p) => (p.length >= 3 || /^\d+$/.test(p)) && !['shalom', 'olva', 'agencia', 'sede'].includes(p));
    return ag.some((p) => p.length >= 4 && !DEST_STOP.has(p)) && ag.every((p) => dz.includes(` ${p} `));
  };
  let sc = results.map((x) => {
    const lugar = ` ${nrm(`${x.sede || ''} ${x.ciudad || ''} ${olva ? x.distrito || '' : ''}`)} `;
    let s = exacta(x) ? 100 : toks.filter((t) => lugar.includes(` ${t} `) || lugar.includes(t)).length * 2;
    // el nombre de Olva viene recortado («LARI RAM*****»): basta con que empiece igual
    if (s && nrm(x.nombre).split(' ').some((p) => nw.some((w) => p === w || (w.length >= 3 && p.startsWith(w))))) s += 1;
    return [s, x];
  }).filter((a) => a[0] > 0).sort((a, b) => b[0] - a[0] || (a[1].guia ? 1 : 0) - (b[1].guia ? 1 : 0) || b[1].id - a[1].id);
  if (!olva && sc.some((a) => a[0] >= 100)) sc = sc.filter((a) => a[0] >= 100);
  if (!sc.length) return !olva && !ancho && v ? candidatosGuia(env, stores, g, true) : [];
  const top = sc.find((a) => !a[1].guia)?.[0] ?? sc[0][0];
  const name = Object.fromEntries(stores.map((s) => [s.id, s.name]));
  const quedan = olva ? sc.filter((a) => a[0] >= Math.min(2, top)).slice(0, 15) : sc.filter((a) => a[0] >= top - 1).slice(0, 6);
  return quedan.map(([, x]) => {
    let it = [];
    try {
      it = JSON.parse(x.items || '[]');
    } catch {}
    const prod = it.map((i) => `${i.cantidad || 1} ${i.producto || ''}`.trim()).join(' + ');
    return { order_id: x.id, store_id: x.store_id, at: x.status_at || x.created_at, number: x.number, nombre: x.nombre, sede: x.sede || x.ciudad || '', tienda: name[x.store_id] || '', prod: clip(prod, 60), total: x.total, ya_guia: x.guia ? `${x.courier === 'olva' ? 'Olva' : 'Shalom'} ${x.guia}` : '', courier: x.courier || '' };
  });
}

/* ---------------- Leer fotos de guías con la IA ---------------- */

const READ_PROMPT = (n, rems) => `Te paso ${n} foto(s) de guías de envío peruanas, en orden (foto 1, foto 2, ...). Pueden ser tickets de SHALOM («DATOS TICKET», la guía impresa, el ticket virtual de Shalom Pro o una captura de pantalla de ellos; también fotos movidas, giradas, recortadas o reenviadas por WhatsApp) o boletas de OLVA COURIER. Si en la foto se ve CUALQUIER dato de un envío de Shalom (logo, NRO. ORDEN, código, destinatario, agencia de destino) es tipo «shalom» aunque no se lea todo: pon lo que sí se lee. Usa «otro» solo si de verdad no es una guía (una prenda, un chat, un Yape…). Para CADA foto devuelve un objeto. Responde SOLO un arreglo JSON, un objeto por foto en el mismo orden, con estas claves:
{"foto":1,"tipo":"shalom"|"olva"|"otro","orden":"","codigo":"","dni":"","nombre":"","celular":"","destino":"","fecha":"YYYY-MM-DDTHH:MM:SS"}
Shalom: orden = NRO. ORDEN (8 a 10 dígitos); codigo = CÓDIGO (4 caracteres); dni = el número de documento del DESTINATARIO: DNI (8 dígitos) o carnet de extranjería «CE» (9 dígitos; a veces viene con ceros delante hasta 12), solo los números; nombre = el del DESTINATARIO; los dos${rems ? ` (NO el remitente: nunca uses estos DNI: ${rems})` : ' (no el remitente)'}; celular = el teléfono o celular del DESTINATARIO si aparece (9 dígitos, nunca el del remitente); destino = la agencia de destino con su distrito; fecha = Fecha de emisión.
Olva: orden = el número tipo 02865940-26; codigo = ""; dni = ""; nombre = el nombre que aparece (si viene recortado con *****, ponlo sin los asteriscos); destino = la línea tipo «LA LIBERTAD, CASCAS»; fecha = fecha de emisión + hora en formato 24 h.
Si un dato no se lee, pon "". No inventes nada.`;

async function anotarError(env, p, e) {
  try {
    const row = await env.DB.prepare("SELECT value FROM platform_settings WHERE key = 'errores'").first();
    let list = [];
    try {
      list = JSON.parse(row?.value || '[]');
    } catch {}
    list.unshift({ at: Date.now(), m: 'IA', p, e: String(e).slice(0, 300) });
    await env.DB.prepare("INSERT INTO platform_settings (key, value, updated_at) VALUES ('errores', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").bind(JSON.stringify(list.slice(0, 30)), Date.now()).run();
  } catch {}
}

// Lee las guías; si la IA no devuelve nada usable para un grupo, vuelve a leerlas en grupos más chicos
export async function readGuides(env, store, files, depth = 0) {
  const r = await readGuidesLote(env, store, files, depth);
  if (depth || files.length < 2) return r;
  // Las que salieron «no parece una guía» se leen otra vez SOLAS (en grupo la IA a veces se salta una foto)
  const malas = r.map((g, k) => (g.tipo === 'otro' && !g.orden && !g.dni ? k : -1)).filter((k) => k >= 0).slice(0, 8);
  if (!malas.length) return r;
  const otra = await Promise.all(malas.map((k) => readGuidesOnce(env, store, [files[k]]).then((x) => x[0]).catch(() => null)));
  malas.forEach((k, j) => {
    const g = otra[j];
    if (g && (g.orden || g.dni || g.tipo !== 'otro')) r[k] = { ...g, foto: r[k].foto, archivo: r[k].archivo };
  });
  return r;
}
async function readGuidesLote(env, store, files, depth = 0) {
  const r = await readGuidesOnce(env, store, files);
  if (files.length < 2 || depth > 2) return r;
  if (r.filter((g) => g.tipo !== 'otro' || g.orden || g.dni).length * 2 >= files.length) return r;
  const mid = Math.ceil(files.length / 2);
  const [a, b] = await Promise.all([readGuidesLote(env, store, files.slice(0, mid), depth + 1), readGuidesLote(env, store, files.slice(mid), depth + 1)]);
  const out = [...a, ...b];
  // nos quedamos con la mejor lectura de cada foto
  return out.map((g, k) => (g.tipo === 'otro' && !g.orden && !g.dni && r[k] && (r[k].orden || r[k].dni) ? r[k] : g));
}

async function readGuidesOnce(env, store, files) {
  if (!(await iaAllowed(env, store.id)).ok) fail(400, 'Para leer fotos conecta tu IA en Configuración → Bot Suyon AI → IA Suyon. Mientras tanto, cruza con el código y el DNI.');
  const key = await anthropicKeyFor(env, store.id);
  if (!key) fail(400, 'Falta la clave de la IA para leer fotos. Mientras tanto, cruza con el código y el DNI.');
  const imgs = [];
  for (const f of files.slice(0, 10)) {
    if (!/^image\/(jpeg|png|webp|gif)$/.test(f.type)) fail(400, 'Las fotos deben ser JPG, PNG o WebP.');
    if (f.size > 4.5 * 1048576) fail(400, `La foto «${f.name}» pesa más de 4.5 MB.`);
    const bytes = new Uint8Array(await f.arrayBuffer());
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    imgs.push({ type: 'image', source: { type: 'base64', media_type: f.type, data: btoa(s) } });
  }
  const rems = envCfg(store).remitentes.map((r) => r.dni).filter(Boolean).join(', ');
  const model = 'claude-haiku-5-5';
  const res = await fetch((env.ANTHROPIC_API || 'https://api.anthropic.com') + '/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model, max_tokens: 4000, messages: [{ role: 'user', content: [...imgs, { type: 'text', text: READ_PROMPT(imgs.length, rems) }] }] }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) fail(502, `La IA no pudo leer las fotos: ${data?.error?.message || res.status}`);
  const inTok = data.usage?.input_tokens || 0;
  const outTok = data.usage?.output_tokens || 0;
  const cost = (inTok * 0.1 + outTok * 0.5) / 1e6;
  await env.DB.prepare(
    `INSERT INTO ia_usage (store_id, day, calls, in_tokens, out_tokens, cost) VALUES (?, ?, 1, ?, ?, ?)
     ON CONFLICT (store_id, day) DO UPDATE SET calls = calls + 1, in_tokens = in_tokens + excluded.in_tokens, out_tokens = out_tokens + excluded.out_tokens, cost = cost + excluded.cost`
  ).bind(store.id, localDay(now(), store.timezone || 'America/Lima'), inTok, outTok, cost).run().catch(() => {});
  await addSpend(env, 'anthropic', cost, store.timezone, store.id);
  const text = (data.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
  const a = text.indexOf('[');
  const b = text.lastIndexOf(']');
  let arr = [];
  try {
    arr = a >= 0 && b > a ? JSON.parse(text.slice(a, b + 1)) : [];
  } catch {}
  // respuesta cortada o con algo raro: se rescata cada objeto completo
  if (!Array.isArray(arr) || !arr.length) {
    arr = [];
    for (const m of text.match(/\{[^{}]*\}/g) || []) {
      try {
        arr.push(JSON.parse(m));
      } catch {}
    }
  }
  if (!arr.length || arr.every((x) => x?.tipo === 'otro')) {
    console.error('guias: lectura vacía', data.stop_reason, text.slice(0, 300));
    await anotarError(env, '/envios/fotos', `${files.length} fotos · ${data.stop_reason} · ${outTok} tok · ${text.slice(0, 260)}`);
  }
  return files.slice(0, 10).map((f, k) => {
    const x = (Array.isArray(arr) && (arr.find((y) => Number(y?.foto) === k + 1) || arr[k])) || {};
    const fecha = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(x.fecha || '') ? `${String(x.fecha).slice(0, 19)}-05:00` : '';
    return {
      archivo: f.name, tipo: x.tipo === 'olva' ? 'olva' : x.tipo === 'shalom' ? 'shalom' : 'otro',
      orden: String(x.orden || '').replace(/[^\d-]/g, ''), codigo: String(x.codigo || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8),
      dni: /^\d{8,12}$/.test(dig(x.dni)) ? dig(x.dni) : '', celular: /^9\d{8}$/.test(dig(x.celular).slice(-9)) ? dig(x.celular).slice(-9) : '', nombre: clip(String(x.nombre || '').replace(/\*+/g, ' ').trim(), 80), destino: clip(String(x.destino || ''), 120), fecha,
    };
  });
}

/* ---------------- «Ya recogió»: buscar guías por lo que se pegue ---------------- */

export function splitRecogio(txt) {
  if (/Nombre\s*:/i.test(txt)) return splitForms(txt);
  return String(txt || '').split(/\n+/).map((s) => s.trim()).filter(Boolean).slice(0, 200);
}

export async function findPicked(env, store, text) {
  const { results: all } = await env.DB.prepare(
    `SELECT id, number, nombre, dni, celular, sede, ciudad, guia, guia_codigo, total, adelanto, status FROM orders WHERE store_id = ? AND modo = 'agencia' AND status NOT IN ('por_pagar','validado','cancelado') ORDER BY id DESC LIMIT 5000`
  ).bind(store.id).all();
  const rems = envCfg(store).remitentes.map((r) => r.dni).filter(Boolean);
  const codes = new Set(all.map((x) => String(x.guia_codigo || '').toUpperCase()).filter(Boolean));
  const ecfg = envCfg(store);
  return splitRecogio(text).slice(0, 100).map((chunk) => {
    const T = chunk.toUpperCase();
    const toks = (T.match(/\b[0-9A-Z]{4}\b/g) || []).filter((k) => codes.has(k));
    const dnis = (chunk.match(/\b\d{8}\b/g) || []).filter((d) => !rems.includes(d));
    const cels = chunk.replace(/\s/g, '').match(/9\d{8}/g) || [];
    const ords = chunk.match(/\b\d{8,10}\b|\d{8}-\d{2}/g) || [];
    let nm = '';
    try {
      nm = /Nombre\s*:/i.test(chunk) ? parseForm(chunk, ecfg).nombre : '';
    } catch {}
    const label = nm || toks.join(', ') || dnis.join(', ') || chunk.slice(0, 40);
    let c = [];
    let how = '';
    if (ords.length) [c, how] = [all.filter((x) => ords.includes(String(x.guia))), 'orden'];
    if (!c.length && toks.length) {
      [c, how] = [all.filter((x) => toks.includes(String(x.guia_codigo || '').toUpperCase())), 'código'];
      if (c.length > 1 && dnis.length) {
        const f = c.filter((x) => dnis.includes(dig(x.dni)));
        if (f.length) c = f;
      }
    }
    if (!c.length && dnis.length) [c, how] = [all.filter((x) => dnis.includes(dig(x.dni))), 'DNI'];
    if (!c.length && cels.length) [c, how] = [all.filter((x) => cels.includes(dig(x.celular).slice(-9))), 'celular'];
    if (!c.length && nm) {
      const w = nrm(nm).split(' ').filter((z) => z.length > 2);
      const sc = all.map((x) => [x, w.filter((z) => nrm(x.nombre).includes(z)).length]).filter((a) => a[1] >= 2);
      const mx = Math.max(0, ...sc.map((a) => a[1]));
      [c, how] = [sc.filter((a) => a[1] === mx).map((a) => a[0]), 'nombre'];
    }
    c = c.slice(0, 8);
    const open = c.filter((x) => x.status !== 'recogido');
    return { label: clip(label, 80), how, items: c.map((x) => ({ id: x.id, number: x.number, nombre: x.nombre, sede: x.sede || x.ciudad || '', codigo: x.guia_codigo || x.guia || '', total: x.total, status: x.status, ck: x.status !== 'recogido' && open.length === 1 })) };
  });
}

/* ---------------- Importar desde el artifact «Guías Shalom» ---------------- */

const ST_ART = { pend: 'enviado', cam: 'en_camino', age: 'en_agencia', rfa: 'falta_abonar', rec: 'recogido', pro: 'no_recogido' };

function artItems(x, ecfg) {
  const prod = x.p || ecfg.productos[0]?.nombre || 'Producto';
  const n = Number(x.pr) || (Array.isArray(x.cl) ? x.cl.filter(Boolean).length : 0) || 1;
  const items = unitsToItems(prod, n, (x.cl || []).map((c) => String(c || '')), (x.tl || []).map((t) => String(t || '')));
  for (const q of Array.isArray(x.po) ? x.po : []) items.push({ producto: clip(q.k || 'Polo', 40), talla: clip(String(q.t || ''), 20), color: clip(String(q.c || ''), 30), cantidad: 1, ...(Number.isFinite(Number(q.v)) ? { precio: Number(q.v) } : {}) });
  return items;
}

export async function importArtifact(env, store, data, userId) {
  const ecfg = envCfg(store);
  if (data.pr && typeof data.pr === 'object' && !(store.order_cfg && JSON.parse(store.order_cfg || '{}').envios?.productos?.length)) {
    ecfg.productos = Object.entries(data.pr).slice(0, 12).map(([nombre, precios]) => ({ nombre, precios, colores: (data.colores || {})[nombre] || [], tallas: (data.tallas || {})[nombre] || [] }));
  }
  if (Array.isArray(data.extras) && !ecfg.extras.length) ecfg.extras = data.extras;
  if (Array.isArray(data.remitentes) && !ecfg.remitentes.length) ecfg.remitentes = cleanEnvCfg({ remitentes: data.remitentes }, ecfg).remitentes;
  if (data.origen && !ecfg.origen) ecfg.origen = clip(String(data.origen), 200);
  await saveEnvCfg(env, store, ecfg);

  const rows = [];
  for (const x of Array.isArray(data.g) ? data.g : []) {
    if (!x?.o) continue;
    const e = Date.parse(x.e) || now();
    const notas = [x.ped && `N° pedido ${x.ped}`, x.rv && '♻ Recuperado del seguimiento'].filter(Boolean).join(' · ') || null;
    rows.push({
      ext: `g:${x.o}`, status: ST_ART[x.s] || 'enviado', created: e, enviado_at: e,
      nombre: x.n, dni: dig(x.dni) || null, celular: normPhone(x.wf || x.cel) || null, sede: x.d, ciudad: String(x.d || '').split(/[(,]/)[0].trim(),
      guia: String(x.o), guia_codigo: x.c ? String(x.c).toUpperCase() : null, guia_qr: x.q || null, courier: x.cu === 'olva' ? 'olva' : 'shalom',
      items: artItems(x, ecfg), total: Number(x.t) || 0, adelanto: Number(x.a) || 0, notas,
      seg: Array.isArray(x.sg) && x.sg.length ? JSON.stringify(x.sg.map((s) => Date.parse(s)).filter(Boolean)) : null, no_quiere: x.nq ? 1 : 0, rem: x.rm || null,
    });
  }
  for (const x of Array.isArray(data.r) ? data.r : []) {
    if (!x?.id) continue;
    rows.push({
      ext: `r:${x.id}`, status: 'validado', created: Date.parse(x.f) || now(), enviado_at: null,
      nombre: x.n, dni: dig(x.dni) || null, celular: normPhone(x.cel) || null, sede: x.d, ciudad: String(x.d || '').split(/[(,]/)[0].trim(),
      guia: null, guia_codigo: null, guia_qr: null, courier: x.cu === 'olva' ? 'olva' : 'shalom',
      items: artItems(x, ecfg), total: Number(x.t) || 0, adelanto: Number(x.a) || 0, notas: null, seg: null, no_quiere: 0, rem: null,
    });
  }
  const { results: have } = await env.DB.prepare("SELECT ext_id, status FROM orders WHERE store_id = ? AND source = 'artifact'").bind(store.id).all();
  const had = new Map(have.map((h) => [h.ext_id, h.status]));
  // Los del Registro que ya tienen guía en el artifact no se vuelven a crear
  const fresh = rows.filter((r) => !had.has(r.ext));
  const { results: chats } = await env.DB.prepare('SELECT id, wa_id, ad_id FROM chats WHERE store_id = ? AND sim = 0').bind(store.id).all();
  const byWa = new Map(chats.map((c) => [c.wa_id, c]));
  let next = ((await env.DB.prepare('SELECT COALESCE(MAX(number), 0) AS n FROM orders WHERE store_id = ?').bind(store.id).first())?.n || 0) + 1;
  fresh.sort((a, b) => a.created - b.created);
  const stmts = [];
  for (const r of fresh) {
    const ch = r.celular ? byWa.get(r.celular) : null;
    const items = JSON.stringify(r.items);
    const u = r.items.reduce((a, i) => a + i.cantidad, 0);
    stmts.push(env.DB.prepare(
      `INSERT INTO orders (store_id, number, chat_id, source, ext_id, modo, status, nombre, celular, dni, ciudad, sede, items, unidades, total, adelanto, notas, ad_id,
        guia, guia_codigo, guia_qr, courier, enviado_at, seg, no_quiere, rem, created_by, created_at, updated_at, status_at)
       VALUES (?, ?, ?, 'artifact', ?, 'agencia', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(store.id, next++, ch?.id || null, r.ext, r.status, clip(r.nombre || '', 80), r.celular, r.dni, clip(r.ciudad || '', 60) || null, clip(r.sede || '', 160) || null,
      items, u, r.total, r.adelanto, r.notas, ch?.ad_id || null, r.guia, r.guia_codigo, r.guia_qr ? clip(r.guia_qr, 200) : null, r.courier, r.enviado_at,
      r.seg, r.no_quiere, r.rem, userId, r.created, now(), r.created));
  }
  // Estados que cambiaron en el artifact desde la importación anterior (solo los que siguen abiertos aquí)
  let updated = 0;
  for (const r of rows) {
    const st = had.get(r.ext);
    if (st && st !== r.status && !['recogido', 'no_recogido', 'cancelado'].includes(st)) {
      stmts.push(env.DB.prepare("UPDATE orders SET status = ?, status_at = ?, updated_at = ?, seg = COALESCE(?, seg), no_quiere = ? WHERE store_id = ? AND source = 'artifact' AND ext_id = ?")
        .bind(r.status, now(), now(), r.seg, r.no_quiere, store.id, r.ext));
      updated++;
    }
  }
  // Registros del artifact que ya recibieron guía allá: desaparecen de su lista r (solo si se mandó la lista completa)
  const regGone = Array.isArray(data.r) ? [...had.keys()].filter((k) => k.startsWith('r:') && !rows.some((r) => r.ext === k)) : [];
  for (const k of regGone) stmts.push(env.DB.prepare("DELETE FROM orders WHERE store_id = ? AND source = 'artifact' AND ext_id = ? AND status = 'validado'").bind(store.id, k));
  for (let i = 0; i < stmts.length; i += 80) await env.DB.batch(stmts.slice(i, i + 80));
  await env.DB.prepare('UPDATE stores SET rev = rev + 1 WHERE id = ?').bind(store.id).run();
  return { nuevos: fresh.length, guias: fresh.filter((r) => r.ext.startsWith('g:')).length, registro: fresh.filter((r) => r.ext.startsWith('r:')).length, actualizados: updated, quitados: regGone.length, con_chat: fresh.filter((r) => r.celular && byWa.has(r.celular)).length };
}

/* ---------------- Lista compacta para la pantalla ---------------- */

// Columnas que usa la pantalla de Envíos (no bajar todo el pedido)
export const ENVIO_COLS = 'id, number, status, modo, nombre, celular, dni, ciudad, sede, items, total, adelanto, guia, guia_codigo, guia_qr, guia_estado, guia_at, courier, enviado_at, created_at, status_at, seg, no_quiere, rem, chat_id, notas, source';
export function compact(o) {
  const s = shape(o);
  let seg = [];
  try {
    seg = JSON.parse(o.seg || '[]') || [];
  } catch {}
  return {
    id: s.id, number: s.number, status: s.status, nombre: s.nombre, celular: s.celular, dni: s.dni, ciudad: s.ciudad, sede: s.sede, items: s.items,
    total: s.total, adelanto: s.adelanto, guia: s.guia, guia_codigo: s.guia_codigo, guia_qr: s.guia_qr, guia_estado: s.guia_estado, guia_at: s.guia_at,
    courier: s.courier || 'shalom', enviado_at: s.enviado_at, created_at: s.created_at, status_at: s.status_at, seg, no_quiere: !!s.no_quiere, rem: s.rem,
    chat_id: s.chat_id, notas: s.notas, source: s.source,
    // Antes de que empiece Provincia (sistema anterior, ya cobrado): no va en Por cobrar ni en Registro
    viejo: ['por_pagar', 'validado'].includes(s.status) ? (s.status_at || s.created_at) < PROV_DESDE.agendados
      : ['enviado', 'en_camino', 'en_agencia', 'falta_abonar'].includes(s.status) ? (s.enviado_at || s.status_at || s.created_at) < PROV_DESDE.guias : false,
  };
}

/* ---------------- Guía que el equipo manda por el chat (15 dic 2026, pedido de Jordan) ---------------- */
// Si la asesora le manda a la clienta la FOTO de su guía (desde la app o desde el celular con coexistencia), esa guía
// física manda: se registra en el pedido, o reemplaza a la guía virtual que Control Total creó y Shalom nunca recibió.
// Así el pedido pasa a «enviado» con la guía de verdad y nadie lo vuelve a mandar otro día (sería un envío repetido).
// No se le vuelve a mandar nada a la clienta: la foto ya se la mandó la asesora.
const GCHK_MIN = 3 * 3600e3;
export async function guiasPorChat(env, { max = 8 } = {}) {
  const { results: stores } = await env.DB.prepare("SELECT * FROM stores WHERE status = 'activo'").all();
  const out = [];
  for (const store of stores) {
    if (out.length >= max) break;
    const { results: ms } = await env.DB.prepare(
      `SELECT m.id, m.chat_id, m.media_key, m.media_mime, m.created_at FROM messages m
       WHERE m.store_id = ? AND m.created_at > ? AND m.direction = 'out' AND m.sender IN ('ase', 'cel') AND m.type = 'image'
         AND m.media_key IS NOT NULL AND (m.extra IS NULL OR json_extract(m.extra, '$.gchk') IS NULL)
         AND EXISTS (SELECT 1 FROM orders o WHERE o.chat_id = m.chat_id AND o.modo = 'agencia' AND o.status IN ('validado', 'enviado', 'en_camino') AND o.created_at > ?)
       ORDER BY m.id LIMIT ?`
    ).bind(store.id, now() - GCHK_MIN, now() - 20 * 864e5, max - out.length).all();
    for (const m of ms) {
      await env.DB.prepare("UPDATE messages SET extra = json_set(COALESCE(extra, '{}'), '$.gchk', 1) WHERE id = ?").bind(m.id).run();
      out.push(await guiaDelChat(env, store, m).catch((e) => ({ ok: false, text: e.message })));
    }
  }
  return out;
}

async function guiaDelChat(env, store, m) {
  const o = await env.DB.prepare("SELECT * FROM orders WHERE chat_id = ? AND modo = 'agencia' AND status IN ('validado', 'enviado', 'en_camino') ORDER BY id DESC LIMIT 1").bind(m.chat_id).first();
  if (!o || !/^image\/(jpeg|png|webp)$/.test(m.media_mime || '')) return { ok: false, text: 'sin pedido' };
  const obj = await env.MEDIA.get(m.media_key);
  if (!obj) return { ok: false, text: 'sin foto' };
  const buf = await obj.arrayBuffer();
  if (buf.byteLength > 4.5 * 1048576) return { ok: false, text: 'foto grande' };
  const [g] = await readGuides(env, store, [{ type: m.media_mime, size: buf.byteLength, name: 'chat.jpg', arrayBuffer: async () => buf }]);
  const ord = fixOrden(g?.orden);
  if (!g || !ord || g.tipo === 'otro') return { ok: false, text: 'no es guía' };
  const isOlva = g.courier === 'olva' || /^\d{8}-\d{2}$/.test(ord);
  const code = String(g.codigo || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
  // ¿Es de ella? DNI, celular o nombre (dos palabras). Olva no trae DNI: basta su nombre recortado o que sea su único pedido
  const mismoDoc = g.dni && docKey(g.dni) === docKey(o.dni);
  const mismoCel = dig(g.celular).slice(-9) && dig(g.celular).slice(-9) === dig(o.celular).slice(-9);
  const pal = new Set(nrm(g.nombre).split(' ').filter((p) => p.length > 2));
  // Olva trae el nombre recortado: basta 1 palabra. Shalom: tiene que coincidir un apellido (19 dic)
  const mismoNom = isOlva ? nrm(o.nombre).split(' ').some((p) => p.length > 2 && pal.has(p)) : mismaPersona(g.nombre, o.nombre, !!(g.dni && !mismoDoc)) > 0;
  const { addEvent: ev } = await import('./orders.js');
  if (!mismoDoc && !mismoCel && !mismoNom) {
    await ev(env, o.id, 'edicion', `Mandaron por el chat la foto de una guía (${code || ord}${g.dni ? ` · DNI ${g.dni}` : ''}) que no coincide con este pedido: revísala`, null);
    return { ok: false, text: 'no coincide' };
  }
  const fotoKey = `guias/o${o.id}/chat-${m.id}.${m.media_mime === 'image/png' ? 'png' : 'jpg'}`;
  await env.MEDIA.put(fotoKey, buf, { httpMetadata: { contentType: m.media_mime } });
  // La asesora ya le mandó la foto: el aviso «Guía enviada» que esté en fila no sale (no se manda doble)
  const yaAvisada = async () => {
    await env.DB.prepare("UPDATE order_jobs SET canceled_at = ? WHERE order_id = ? AND kind = 'auto:enviado' AND done_at IS NULL AND canceled_at IS NULL").bind(now(), o.id).run();
    await env.DB.prepare('UPDATE orders SET guia_foto = ?, guia_foto_at = ?, aviso_espera = NULL WHERE id = ?').bind(fotoKey, now(), o.id).run();
  };
  let res;
  if (o.guia && o.guia === ord) {
    // La misma guía (la virtual impresa): el paquete ya está en Shalom
    if (!o.aviso_espera) return { ok: true, text: 'misma guía' };
    await yaAvisada();
    await ev(env, o.id, 'edicion', `La asesora mandó por el chat la foto de su guía ${code || ord}: el paquete ya está en ${isOlva ? 'Olva' : 'Shalom'}`, null);
    res = { ok: true, id: o.id, track: true };
  } else if (o.guia) {
    if (o.guia_ose && !isOlva && (!o.guia_estado || /origen|registrad/i.test(o.guia_estado))) {
      // La guía virtual no se usó: Shalom hizo otra en el mostrador y esa es la que vale
      res = await reemplazarGuia(env, store, o, { ord, code, qr: g.qr, fecha: g.fecha }, null);
      await yaAvisada();
      await ev(env, o.id, 'edicion', `La asesora mandó por el chat la guía física ${code || ord}: reemplaza a la virtual ${o.guia_codigo || o.guia} (esa no se usó)`, null);
    } else {
      await ev(env, o.id, 'edicion', `⚠️ Mandaron por el chat otra guía (${code || ord}) distinta a la registrada (${o.guia_codigo || o.guia}): revisa que no sea un envío repetido`, null);
      const { notify } = await import('./bot.js');
      await notify(env, store.id, { kind: 'error', chatId: o.chat_id, title: `⚠️ Pedido #${o.number}: dos guías distintas`, body: `Tenía ${o.guia_codigo || o.guia} y en el chat mandaron ${code || ord}. Revisa que no se haya mandado dos veces.` }).catch(() => {});
      return { ok: false, text: 'otra guía' };
    }
  } else {
    // Sin guía todavía: esta foto es su guía (aviso_espera = 1 un momento para que no se encole «Guía enviada»)
    await env.DB.prepare('UPDATE orders SET aviso_espera = 1 WHERE id = ?').bind(o.id).run();
    res = await linkGuide(env, store, o, { ord, code, qr: g.qr, fecha: g.fecha, isOlva, nombre: g.nombre, d: dig(g.dni) }, null);
    await yaAvisada();
    await ev(env, o.id, 'edicion', 'La asesora ya le mandó la foto de su guía por el chat: no sale el aviso «Guía enviada»', null);
  }
  if (res?.ok) {
    const { trackOrder } = await import('./rastreo.js');
    const cur = await getOrder(env, o.id);
    if (cur?.guia) await trackOrder(env, store, cur, null).catch(() => {});
    await env.DB.prepare('UPDATE stores SET rev = rev + 1 WHERE id = ?').bind(store.id).run();
  }
  return { ...(res || {}), order_id: o.id, guia: ord };
}
