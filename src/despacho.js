// 📦 Despacho (14 dic 2026, pedido de Jordan): etiquetas con QR para TODOS los pedidos agendados (Lima y provincia),
// impresas de una vez en la etiquetera (PDF de 76 × 100 mm), y control de qué salió cada día.
// El QR solo lleva un código suelto (p. ej. «M9EPXB»): sin enlace ni nombre de la marca. Solo Control Total
// (con sesión del equipo) lo convierte en el pedido.
import { tallaTxt, completarCintura } from './cintura.js';
import { now, sedeCorta, titulo, localDay } from './util.js';
import { addEvent, cfgOf, formText, shape } from './orders.js';
import { codigoEmpaque } from './empaque.js';
import { ajustes, diaEntrega } from './motorizados.js';

const DAY = 864e5;
// Agendado = pasó por ✅ (Lima: Confirmado; provincia: Validado) y estados siguientes
export const AGENDADO = {
  prov: ['validado', 'enviado', 'en_camino', 'en_agencia', 'falta_abonar', 'recogido', 'no_recogido'],
  lima: ['confirmado', 'en_ruta', 'reprogramado', 'entregado', 'rechazado'],
};
// Todavía en el almacén (si no salió, pasa a la tanda siguiente)
const EN_ALMACEN = { prov: ['validado'], lima: ['confirmado', 'reprogramado'] };
export const DESP = { salio: '✅ Salió', stock: '❌ Falta stock', cancelo: '🚫 Canceló', reprog: '📅 Reprogramado' };

const ALFA = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function codigoNuevo() {
  const b = crypto.getRandomValues(new Uint8Array(6));
  return [...b].map((x) => ALFA[x % ALFA.length]).join('');
}
export const limpiarQR = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);

const parse = (s) => {
  try {
    return JSON.parse(s || '[]') || [];
  } catch {
    return [];
  }
};

// Fila para la pantalla y para la etiqueta
function fila(o, store, agendadoAt) {
  const items = parse(o.items);
  const prov = o.modo === 'agencia';
  return {
    order_id: o.id,
    store_id: o.store_id,
    tienda: store?.name || '',
    number: o.number,
    modo: prov ? 'prov' : 'lima',
    nombre: titulo(o.nombre || ''),
    dni: o.dni || '',
    celular: String(o.celular || '').replace(/\D/g, '').slice(-9),
    sede: prov ? sedeCorta(o.sede || '') || titulo(o.ciudad || '') : '',
    courier: o.courier || 'shalom',
    distrito: titulo(o.distrito || ''),
    direccion: o.direccion || '',
    referencia: o.referencia || '',
    items: items.map((it) => ({ producto: it.producto || (store ? cfgOf(store).producto : '') || '', talla: tallaTxt(it), color: it.color || '', cantidad: Number(it.cantidad) || 1 })),
    prendas: items.reduce((s, it) => s + (Number(it.cantidad) || 1), 0),
    empaque: codigoEmpaque(items, store ? cfgOf(store) : {}),
    total: o.total,
    adelanto: o.adelanto,
    status: o.status,
    guia: o.guia_codigo || o.guia || '',
    guia_estado: o.guia_estado || '',
    enviado_at: o.enviado_at || null,
    guia_creada: !!o.guia_ose,
    agendado_at: agendadoAt || o.created_at,
    entrega: prov ? null : o.entrega || null,
    qr: o.qr || '',
    etiqueta_at: o.etiqueta_at || null,
    desp: o.desp || '',
    desp_at: o.desp_at || null,
    desp_nota: o.desp_nota || '',
  };
}

// Pedidos agendados de esas tiendas, por día en que se agendó (hora de Lima) + los que quedaron sin salir de días antes
export async function listarDespacho(env, stores, { modo = 'prov', desde, hasta } = {}) {
  if (!stores.length) return { lista: [], atras: [] };
  const tz = 'America/Lima';
  const hoy = localDay(now(), tz);
  const d0 = /^\d{4}-\d{2}-\d{2}$/.test(desde || '') ? desde : hoy;
  const d1 = /^\d{4}-\d{2}-\d{2}$/.test(hasta || '') ? hasta : d0;
  const ini = Date.parse(`${d0}T00:00:00-05:00`);
  const fin = Date.parse(`${d1}T00:00:00-05:00`) + DAY;
  const atrasDesde = ini - 3 * DAY; // solo los 3 días anteriores: lo de hace una semana ya no se muestra
  const ids = stores.map((s) => s.id);
  const sts = AGENDADO[modo] || AGENDADO.prov;
  const modos = modo === 'lima' ? ['lima'] : ['agencia'];
  const { results } = await env.DB.prepare(
    `SELECT o.*, COALESCE(o.reagendado_at, (SELECT MIN(e.created_at) FROM order_events e WHERE e.order_id = o.id AND (
        (e.kind = 'estado' AND (e.detail LIKE '%→ Confirmado%' OR e.detail LIKE '%→ Validado%'))
        OR (e.kind = 'creado' AND (e.detail LIKE '%Confirmado%' OR e.detail LIKE '%Validado%'))))) AS ag_at
     FROM orders o
     WHERE o.store_id IN (${ids.map(() => '?').join(',')}) AND o.modo IN (${modos.map(() => '?').join(',')})
       AND o.status IN (${sts.map(() => '?').join(',')}) AND o.created_at >= ? AND o.created_at < ?
       AND (o.created_at >= ? OR COALESCE(o.entrega, '') >= ?)
     ORDER BY o.created_at DESC LIMIT 1500`
  ).bind(...ids, ...modos, ...sts, atrasDesde - (modo === 'lima' ? 25 : 10) * DAY, fin, atrasDesde - 10 * DAY, d0).all();
  const byId = Object.fromEntries(stores.map((s) => [s.id, s]));
  const aj = modo === 'lima' ? await ajustes(env, ids) : {};
  const lista = [];
  const atras = [];
  const luego = [];
  const diaAtras = localDay(atrasDesde, tz);
  const enAlmacen = (o) => EN_ALMACEN[modo]?.includes(o.status) && !['salio', 'cancelo'].includes(o.desp || '');
  for (const o of results) {
    // (15 dic) Sin evento de agendado se usa cuándo se creó, NO status_at: status_at cambia al registrar la guía
    // o avanzar el rastreo, y un pedido del 11 dic salía como «agendado hoy» (caso #114 Noemi, Jean Sirena)
    const ag = o.ag_at || o.created_at;
    // (21 dic, pedido de Jordan) Lima: si la clienta pidió otro día (o se reprogramó desde el escáner), el pedido sale en
    // la lista de ESE día y no en la del día en que se agendó. Antes se imprimía el mismo día y se mezclaba.
    const nat = modo === 'lima' ? diaEntrega(ag, aj[o.store_id]) : null;
    const para = modo === 'lima' && /^\d{4}-\d{2}-\d{2}$/.test(o.entrega || '') && o.entrega > nat ? o.entrega : null;
    if (para) {
      const f = fila(o, byId[o.store_id], ag);
      f.para = para;
      if (para >= d0 && para <= d1) {
        // Va arriba del todo del día: es de días antes, pero hoy es su día
        f.para_de = ag;
        f.agendado_at = Date.parse(`${para}T00:00:00-05:00`) + 60e3;
        lista.push(f);
      } else if (para > d1 && enAlmacen(o)) luego.push(f);
      else if (para < d0 && para >= diaAtras && enAlmacen(o)) atras.push(f);
      continue;
    }
    const f = fila(o, byId[o.store_id], ag);
    if (ag >= ini && ag < fin) lista.push(f);
    // De días anteriores: siguen en el almacén y no salieron (falta stock, reprogramado o nunca se escaneó)
    else if (ag >= atrasDesde && ag < ini && enAlmacen(o)) atras.push(f);
  }
  const orden = (a, b) => b.agendado_at - a.agendado_at; // lo más reciente arriba
  luego.sort((a, b) => a.para.localeCompare(b.para) || b.agendado_at - a.agendado_at);
  return { lista: lista.sort(orden), atras: atras.sort(orden), luego, desde: d0, hasta: d1 };
}

// Cuántos pedidos siguen en el almacén sin etiqueta impresa (para los botones Provincia / Lima)
export async function porImprimir(env, stores) {
  if (!stores.length) return { prov: 0, lima: 0 };
  const ids = stores.map((s) => s.id);
  const { results } = await env.DB.prepare(
    `SELECT modo, COUNT(*) AS n FROM orders WHERE store_id IN (${ids.map(() => '?').join(',')}) AND etiqueta_at IS NULL AND desp IS NULL
       AND ((modo = 'agencia' AND status = 'validado') OR (modo = 'lima' AND status IN ('confirmado', 'reprogramado') AND COALESCE(entrega, '') <= ?)) AND created_at >= ? GROUP BY modo`
  ).bind(...ids, localDay(now() + DAY, 'America/Lima'), now() - 4 * DAY).all();
  const n = Object.fromEntries(results.map((r) => [r.modo, r.n]));
  return { prov: n.agencia || 0, lima: n.lima || 0 };
}

// Da un código QR a cada pedido que no lo tenga y marca que se imprimió su etiqueta
export async function prepararEtiquetas(env, stores, pedidos) {
  const ok = new Set(stores.map((s) => s.id));
  const byId = Object.fromEntries(stores.map((s) => [s.id, s]));
  const out = [];
  for (const p of pedidos.slice(0, 400)) {
    if (!ok.has(Number(p.store_id))) continue;
    let o = await env.DB.prepare('SELECT * FROM orders WHERE id = ? AND store_id = ?').bind(Number(p.order_id), Number(p.store_id)).first();
    if (!o) continue;
    for (let i = 0; !o.qr && i < 5; i++) {
      const cod = codigoNuevo();
      try {
        await env.DB.prepare('UPDATE orders SET qr = ? WHERE id = ? AND qr IS NULL').bind(cod, o.id).run();
      } catch {
        continue; // el mismo código ya lo tiene otro pedido (casi imposible): se prueba otro
      }
      o = await env.DB.prepare('SELECT * FROM orders WHERE id = ?').bind(o.id).first();
    }
    if (byId[o.store_id].rubro !== 'simple') o = await completarCintura(env, o); // la etiqueta sale con «S (28)»
    out.push({ ...fila(o, byId[o.store_id]), reimpresa: !!o.etiqueta_at });
  }
  if (out.length) {
    const t = now();
    await env.DB.batch(out.map((x) => env.DB.prepare('UPDATE orders SET etiqueta_at = COALESCE(etiqueta_at, ?) WHERE id = ?').bind(t, x.order_id)));
  }
  return out;
}

export async function pedidoPorQR(env, stores, code) {
  const qr = limpiarQR(code);
  if (qr.length < 4) return null;
  const ids = stores.map((s) => s.id);
  const o = await env.DB.prepare(`SELECT * FROM orders WHERE qr = ? AND store_id IN (${ids.map(() => '?').join(',')})`).bind(qr, ...ids).first();
  if (!o) return null;
  const st = stores.find((s) => s.id === o.store_id);
  const f = fila(o, st);
  f.fotos = await fotosPedido(env, o.store_id, f.items);
  // El formulario escrito (el último que se le mandó en el chat; si no hay, el del pedido): para ver el pedido completo
  const fm = o.chat_id ? await env.DB.prepare("SELECT body FROM messages WHERE chat_id = ? AND direction = 'out' AND body LIKE '%Pedido:%' AND (body LIKE '%Cantidad%' OR body LIKE '%Monto total%') AND created_at <= ? ORDER BY id DESC LIMIT 1").bind(o.chat_id, (o.status_at || o.created_at) + 6 * 3600e3).first() : null;
  f.formulario = fm?.body || formText(shape(o), st ? cfgOf(st) : {});
  f.incompleto = !f.items.length || f.items.some((it) => (st?.rubro !== 'simple' && !it.talla) || !it.color);
  return f;
}

/* ---------- 🖼 Fotos de referencia de cada producto (para empacar) ---------- */
export const normF = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 80);
// Si la tienda no subió foto del producto, se usa la imagen de colores (o la de precios) del bot
const ASSET_REF = ['colores', 'colores-m', 'colores-s', 'precios', 'foto-puesto'];
export async function fotosPedido(env, storeId, items) {
  const { results } = await env.DB.prepare('SELECT id, producto, color FROM desp_fotos WHERE store_id = ?').bind(storeId).all();
  const porK = new Map(results.map((r) => [`${r.producto}|${r.color}`, r.id]));
  let ref = null;
  const out = { producto: null, items: [] };
  for (const it of items) {
    const p = normF(it.producto);
    const c = normF(it.color);
    const fc = porK.get(`${p}|${c}`);
    const fp = porK.get(`${p}|`);
    out.items.push(fc ? `/api/despacho/foto/${fc}` : null);
    if (!out.producto && fp) out.producto = `/api/despacho/foto/${fp}`;
  }
  if (!out.producto && !out.items.some(Boolean)) {
    const { results: as } = await env.DB.prepare(`SELECT id, key FROM bot_assets WHERE store_id = ? AND key IN (${ASSET_REF.map(() => '?').join(',')})`).bind(storeId, ...ASSET_REF).all();
    ref = ASSET_REF.map((k) => as.find((a) => a.key === k)).find(Boolean);
    if (ref) {
      out.producto = `/api/despacho/ref/${ref.id}`;
      out.ref = true;
    }
  }
  return out;
}

// Productos y colores vendidos en los últimos 30 días en esas tiendas, con su foto si ya tienen
export async function listaFotos(env, stores) {
  const ids = stores.map((s) => s.id);
  if (!ids.length) return [];
  const desde = now() - 30 * DAY;
  const [{ results: ords }, { results: fotos }] = await Promise.all([
    env.DB.prepare(`SELECT store_id, items FROM orders WHERE store_id IN (${ids.map(() => '?').join(',')}) AND created_at >= ? AND status != 'cancelado'`).bind(...ids, desde).all(),
    env.DB.prepare(`SELECT id, store_id, producto, color, nombre FROM desp_fotos WHERE store_id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all(),
  ]);
  const m = new Map();
  const add = (sid, prod, color, n) => {
    const k = `${sid}|${normF(prod)}`;
    if (!normF(prod)) return;
    if (!m.has(k)) m.set(k, { store_id: sid, tienda: stores.find((s) => s.id === sid)?.name || '', producto: prod, n: 0, foto: null, colores: new Map() });
    const e = m.get(k);
    e.n += n;
    if (color && normF(color)) {
      const ck = normF(color);
      if (!e.colores.has(ck)) e.colores.set(ck, { color, n: 0, foto: null });
      e.colores.get(ck).n += n;
    }
  };
  for (const o of ords) for (const it of parse(o.items)) add(o.store_id, it.producto, it.color, Number(it.cantidad) || 1);
  for (const f of fotos) {
    const k = `${f.store_id}|${f.producto}`;
    if (!m.has(k)) add(f.store_id, f.nombre || f.producto, '', 0);
    const e = m.get(k);
    if (!e) continue;
    if (!f.color) e.foto = f.id;
    else {
      if (!e.colores.has(f.color)) e.colores.set(f.color, { color: f.color, n: 0, foto: null });
      e.colores.get(f.color).foto = f.id;
    }
  }
  return [...m.values()]
    .map((e) => ({ ...e, colores: [...e.colores.values()].sort((a, b) => b.n - a.n) }))
    .sort((a, b) => a.tienda.localeCompare(b.tienda) || b.n - a.n);
}

export async function guardarFoto(env, storeId, producto, color, file) {
  const p = normF(producto);
  if (!p) return { error: 'Falta el nombre del producto.' };
  if (!file || typeof file === 'string' || !/^image\//.test(file.type || '')) return { error: 'Sube una foto (JPG, PNG o WEBP).' };
  if (file.size > 8e6) return { error: 'La foto pesa más de 8 MB.' };
  const ext = (file.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg').slice(0, 5);
  const key = `desp/s${storeId}/${now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  await env.MEDIA.put(key, await file.arrayBuffer(), { httpMetadata: { contentType: file.type } });
  const c = normF(color);
  await env.DB.prepare(
    `INSERT INTO desp_fotos (store_id, producto, color, nombre, r2_key, mime, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (store_id, producto, color) DO UPDATE SET r2_key = excluded.r2_key, mime = excluded.mime, nombre = excluded.nombre, created_at = excluded.created_at`
  ).bind(storeId, p, c, String(producto).slice(0, 80), key, file.type, now()).run();
  const r = await env.DB.prepare('SELECT id FROM desp_fotos WHERE store_id = ? AND producto = ? AND color = ?').bind(storeId, p, c).first();
  return { ok: true, id: r?.id };
}

// ✅ Salió / ❌ Falta stock / 🚫 Canceló / 📅 Reprogramado (vacío = deshacer)
export async function marcarDespacho(env, stores, b, userId) {
  const st = stores.find((s) => s.id === Number(b.store_id));
  if (!st) return { error: 'No encontré esa tienda.' };
  const o = await env.DB.prepare('SELECT * FROM orders WHERE id = ? AND store_id = ?').bind(Number(b.order_id), st.id).first();
  if (!o) return { error: 'No encontré ese pedido.' };
  const estado = b.estado && DESP[b.estado] ? b.estado : '';
  const nota = String(b.nota || '').trim().slice(0, 200);
  // (21 dic, pedido de Jordan) Lima «📅 Reprogramado» con el día que pidió la clienta: el pedido pasa a ese día (sale en
  // la lista de etiquetas, en el empaque y en la hoja de ese día) y se quita la marca para que ese día se empaque normal
  if (estado === 'reprog' && o.modo !== 'agencia' && /^\d{4}-\d{2}-\d{2}$/.test(b.dia || '')) {
    const hoy = localDay(now(), 'America/Lima');
    if (b.dia <= hoy) return { error: 'Elige un día desde mañana.' };
    if (b.dia > localDay(now() + 45 * DAY, 'America/Lima')) return { error: 'Ese día está muy lejos (máximo 45 días).' };
    const t = now();
    await env.DB.prepare('UPDATE orders SET entrega = ?, desp = NULL, desp_at = NULL, desp_by = NULL, desp_nota = NULL, updated_at = ? WHERE id = ?').bind(b.dia, t, o.id).run();
    await env.DB.prepare('DELETE FROM moto_viajes WHERE order_id = ? AND dia >= ? AND dia < ? AND resultado IS NULL').bind(o.id, hoy, b.dia).run().catch(() => {});
    const dTxt = new Date(`${b.dia}T12:00:00-05:00`).toLocaleDateString('es-PE', { timeZone: 'America/Lima', weekday: 'long', day: 'numeric', month: 'short' });
    await addEvent(env, o.id, 'edicion', `📅 Despacho: reprogramado para el ${dTxt}${nota ? ` (${nota})` : ''}: sale ese día`, userId).catch(() => {});
    return { ok: true, para: b.dia, para_txt: dTxt, pedido: fila({ ...o, entrega: b.dia, desp: null, desp_at: null, desp_nota: null }, st) };
  }
  await env.DB.prepare('UPDATE orders SET desp = ?, desp_at = ?, desp_by = ?, desp_nota = ?, updated_at = ? WHERE id = ?')
    .bind(estado || null, estado ? now() : null, estado ? userId : null, estado ? nota || null : null, now(), o.id).run();
  await addEvent(env, o.id, 'edicion', estado ? `📦 Despacho: ${DESP[estado]}${nota ? ` (${nota})` : ''}` : '📦 Despacho: se quitó la marca', userId).catch(() => {});
  return { ok: true, pedido: fila({ ...o, desp: estado || null, desp_at: estado ? now() : null, desp_nota: estado ? nota : null }, st) };
}

// 🔎 Buscar un pedido para reimprimir su etiqueta con QR (15 dic, pedido de Jordan): por nombre, número de pedido, DNI
// o celular, de los últimos 30 días (también los de días anteriores que no salen en la lista del día)
export async function buscarDespacho(env, stores, q, modo = 'prov') {
  const t = String(q || '').trim();
  if (t.length < 2 || !stores.length) return [];
  const ids = stores.map((s) => s.id);
  const modos = modo === 'lima' ? ['lima'] : ['agencia'];
  const num = t.replace(/^#/, '');
  const dig = t.replace(/\D/g, '');
  const conds = [];
  const args = [];
  if (/^\d{1,6}$/.test(num)) {
    conds.push('o.number = ?');
    args.push(Number(num));
  }
  if (dig.length >= 6) {
    conds.push("REPLACE(COALESCE(o.dni,''),' ','') LIKE ? OR REPLACE(COALESCE(o.celular,''),' ','') LIKE ?");
    args.push(`%${dig}%`, `%${dig}%`);
  }
  const palabras = t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/\s+/).filter((w) => w.length >= 2 && !/^\d+$/.test(w)).slice(0, 4);
  const norm = "LOWER(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(o.nombre,''),'á','a'),'é','e'),'í','i'),'ó','o'),'ú','u'),'ñ','n'))";
  if (palabras.length) {
    conds.push(palabras.map(() => `${norm} LIKE ?`).join(' AND '));
    args.push(...palabras.map((w) => `%${w}%`));
  }
  if (!conds.length) return [];
  const { results } = await env.DB.prepare(
    `SELECT o.*, COALESCE(o.reagendado_at, (SELECT MIN(e.created_at) FROM order_events e WHERE e.order_id = o.id AND (
        (e.kind = 'estado' AND (e.detail LIKE '%→ Confirmado%' OR e.detail LIKE '%→ Validado%'))
        OR (e.kind = 'creado' AND (e.detail LIKE '%Confirmado%' OR e.detail LIKE '%Validado%'))))) AS ag_at
     FROM orders o
     WHERE o.store_id IN (${ids.map(() => '?').join(',')}) AND o.modo IN (${modos.map(() => '?').join(',')})
       AND o.status NOT IN ('cancelado', 'por_pagar', 'nuevo') AND o.created_at >= ? AND (${conds.map((c) => `(${c})`).join(' OR ')})
     ORDER BY o.created_at DESC LIMIT 30`
  ).bind(...ids, ...modos, now() - 30 * DAY, ...args).all();
  const byId = Object.fromEntries(stores.map((s) => [s.id, s]));
  return results.map((o) => fila(o, byId[o.store_id], o.ag_at || o.created_at));
}

// Resumen por día de los últimos N días (para la tira de días)
export async function diasDespacho(env, stores, modo = 'prov', n = 7) {
  const hoy = localDay(now(), 'America/Lima');
  const desde = localDay(now() - (n - 1) * DAY, 'America/Lima');
  const { lista } = await listarDespacho(env, stores, { modo, desde, hasta: hoy });
  const dias = [];
  for (let i = n - 1; i >= 0; i--) dias.push({ dia: localDay(now() - i * DAY, 'America/Lima'), total: 0, salio: 0, no: 0, impresas: 0 });
  const idx = Object.fromEntries(dias.map((d, i) => [d.dia, i]));
  for (const x of lista) {
    const k = idx[localDay(x.agendado_at, 'America/Lima')];
    if (k == null) continue;
    const d = dias[k];
    d.total++;
    if (x.desp === 'salio') d.salio++;
    else if (x.desp) d.no++;
    if (x.etiqueta_at) d.impresas++;
  }
  return dias;
}
