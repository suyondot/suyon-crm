// 📦 Despacho (14 dic 2026, pedido de Jordan): etiquetas con QR para TODOS los pedidos agendados (Lima y provincia),
// impresas de una vez en la etiquetera (PDF de 76 × 100 mm), y control de qué salió cada día.
// El QR solo lleva un código suelto (p. ej. «M9EPXB»): sin enlace ni nombre de la marca. Solo Control Total
// (con sesión del equipo) lo convierte en el pedido.
import { now, sedeCorta, titulo, localDay } from './util.js';
import { addEvent, cfgOf } from './orders.js';
import { codigoEmpaque } from './empaque.js';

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
    items: items.map((it) => ({ producto: it.producto || '', talla: it.talla || '', color: it.color || '', cantidad: Number(it.cantidad) || 1 })),
    prendas: items.reduce((s, it) => s + (Number(it.cantidad) || 1), 0),
    empaque: codigoEmpaque(items, store ? cfgOf(store) : {}),
    total: o.total,
    adelanto: o.adelanto,
    status: o.status,
    guia: o.guia_codigo || o.guia || '',
    agendado_at: agendadoAt || o.status_at || o.created_at,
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
  const atrasDesde = ini - 7 * DAY;
  const ids = stores.map((s) => s.id);
  const sts = AGENDADO[modo] || AGENDADO.prov;
  const modos = modo === 'lima' ? ['lima'] : ['agencia'];
  const { results } = await env.DB.prepare(
    `SELECT o.*, (SELECT MIN(e.created_at) FROM order_events e WHERE e.order_id = o.id AND e.kind = 'estado'
        AND (e.detail LIKE '%→ Confirmado%' OR e.detail LIKE '%→ Validado%')) AS ag_at
     FROM orders o
     WHERE o.store_id IN (${ids.map(() => '?').join(',')}) AND o.modo IN (${modos.map(() => '?').join(',')})
       AND o.status IN (${sts.map(() => '?').join(',')}) AND o.created_at >= ? AND o.created_at < ?
     ORDER BY o.created_at LIMIT 1500`
  ).bind(...ids, ...modos, ...sts, atrasDesde - 10 * DAY, fin).all();
  const byId = Object.fromEntries(stores.map((s) => [s.id, s]));
  const lista = [];
  const atras = [];
  for (const o of results) {
    const ag = o.ag_at || o.status_at || o.created_at;
    const f = fila(o, byId[o.store_id], ag);
    if (ag >= ini && ag < fin) lista.push(f);
    // De días anteriores: siguen en el almacén y no salieron (falta stock, reprogramado o nunca se escaneó)
    else if (ag >= atrasDesde && ag < ini && EN_ALMACEN[modo]?.includes(o.status) && !['salio', 'cancelo'].includes(o.desp || '')) atras.push(f);
  }
  const orden = (a, b) => a.agendado_at - b.agendado_at;
  return { lista: lista.sort(orden), atras: atras.sort(orden), desde: d0, hasta: d1 };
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
  return fila(o, st);
}

// ✅ Salió / ❌ Falta stock / 🚫 Canceló / 📅 Reprogramado (vacío = deshacer)
export async function marcarDespacho(env, stores, b, userId) {
  const st = stores.find((s) => s.id === Number(b.store_id));
  if (!st) return { error: 'No encontré esa tienda.' };
  const o = await env.DB.prepare('SELECT * FROM orders WHERE id = ? AND store_id = ?').bind(Number(b.order_id), st.id).first();
  if (!o) return { error: 'No encontré ese pedido.' };
  const estado = b.estado && DESP[b.estado] ? b.estado : '';
  const nota = String(b.nota || '').trim().slice(0, 200);
  await env.DB.prepare('UPDATE orders SET desp = ?, desp_at = ?, desp_by = ?, desp_nota = ?, updated_at = ? WHERE id = ?')
    .bind(estado || null, estado ? now() : null, estado ? userId : null, estado ? nota || null : null, now(), o.id).run();
  await addEvent(env, o.id, 'edicion', estado ? `📦 Despacho: ${DESP[estado]}${nota ? ` (${nota})` : ''}` : '📦 Despacho: se quitó la marca', userId).catch(() => {});
  return { ok: true, pedido: fila({ ...o, desp: estado || null, desp_at: estado ? now() : null, desp_nota: estado ? nota : null }, st) };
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
