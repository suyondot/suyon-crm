// Publicidad y ganancia (pedido de Jordan, 6 dic 2026): el gasto de Meta y TikTok por día y por tienda,
// el CPA real (por agendado y por entregado) y la ganancia estimada con el costo de cada producto.
import { Hono } from 'hono';
import { now, fail, clip, tzOffset, localDay } from './util.js';
import { storeFor, loadAccess } from './auth.js';
import { cfgOf } from './orders.js';
import { title } from './catalogo.js';
import { metaAutoPara } from './metaads.js';

const r = new Hono();
const DAY = 864e5;
const body = async (c) => {
  try {
    return await c.req.json();
  } catch {
    return {};
  }
};
const r2 = (x) => Math.round((Number(x) || 0) * 100) / 100;

// Estados: agendado = pasó por ✅ (incluye los que luego se cayeron); entregado = entregado o recogido
export const AGENDADO = ['confirmado', 'en_ruta', 'reprogramado', 'entregado', 'rechazado', 'validado', 'enviado', 'en_camino', 'en_agencia', 'falta_abonar', 'recogido', 'no_recogido'];
const ENTREGADO = ['entregado', 'recogido', 'falta_abonar'];
const CAIDO = ['rechazado', 'no_recogido'];
export const PLATAFORMAS = { meta: 'Meta', tiktok: 'TikTok' };

export const DEFAULT_COSTOS = { costo: null, costo_de: '', productos: {}, packaging: 1, envio_lima: 12, envio_prov: 13, tc: 3.8, tasa_lima: 0.85, tasa_prov: 0.85 };

export function costosOf(store) {
  let c = {};
  try { c = JSON.parse(store.ganancia_cfg || '{}') || {}; } catch {}
  return { ...DEFAULT_COSTOS, ...c, productos: { ...(c.productos || {}) } };
}

function dayStart(s, tz) {
  const [y, m, d] = s.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d);
  return guess - tzOffset(guess, tz);
}

const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

// Costo de una prenda: el de la tienda (se pregunta una vez); si no hay, los nombres viejos por producto
function costoDe(costos, producto) {
  if (costos.costo != null && Number.isFinite(Number(costos.costo))) return Number(costos.costo);
  const P = Object.entries(costos.productos || {});
  if (!P.length) return null;
  const n = norm(producto);
  const hit = P.find(([k]) => norm(k) === n) || P.find(([k]) => n && (n.includes(norm(k)) || norm(k).includes(n)));
  if (hit) return Number(hit[1]) || 0;
  return P.length === 1 ? Number(P[0][1]) || 0 : null;
}

function itemsOf(o, cfg) {
  let items = [];
  try { items = JSON.parse(o.items || '[]') || []; } catch {}
  if (!items.length) items = [{ producto: cfg.producto, cantidad: o.unidades || 1 }];
  return items.map((it) => ({ producto: title(it.producto || cfg.producto || '') || 'Sin nombre', cantidad: Number(it.cantidad) || 1 }));
}

// Lo que deja un pedido si se entrega: total − prendas − packaging − envío (el envío lo pagamos nosotros)
function margenDe(o, cfg, costos, faltan) {
  const items = itemsOf(o, cfg);
  let prendas = 0;
  for (const it of items) {
    const cu = costoDe(costos, it.producto);
    if (cu == null) faltan.add(it.producto);
    prendas += (cu || 0) * it.cantidad;
  }
  const envio = o.modo === 'lima' ? costos.envio_lima : costos.envio_prov;
  const total = Number(o.total) || 0;
  return { items, total, prendas, envio, pack: costos.packaging, margen: total - prendas - costos.packaging - envio };
}

/* ---------- Gasto publicitario: anotar por día y plataforma (toda la tienda) ---------- */
r.get('/stores/:id/gasto-ads', async (c) => {
  const st = await storeFor(c, c.req.param('id'), 'config');
  const desde = String(c.req.query('desde') || '');
  const hasta = String(c.req.query('hasta') || '');
  const { results } = await c.env.DB.prepare(
    'SELECT day, platform, producto, amount, moneda, original FROM ad_spend WHERE store_id = ? AND day >= ? AND day <= ? ORDER BY day DESC, platform'
  ).bind(st.id, desde || '0000-00-00', hasta || '9999-99-99').all();
  return c.json({ gastos: results, costos: costosOf(st) });
});

r.put('/stores/:id/gasto-ads', async (c) => {
  const st = await storeFor(c, c.req.param('id'), 'config');
  const b = await body(c);
  const day = String(b.day || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) fail(400, 'Elige el día del gasto.');
  const tz = st.timezone || 'America/Lima';
  if (day > localDay(now() + DAY, tz)) fail(400, 'Ese día todavía no llega.');
  const costos = costosOf(st);
  const filas = Array.isArray(b.filas) ? b.filas : [b];
  const stmts = [];
  for (const f of filas.slice(0, 20)) {
    const platform = PLATAFORMAS[f.platform] ? f.platform : null;
    if (!platform) fail(400, 'La plataforma debe ser Meta o TikTok.');
    const producto = '';
    const moneda = f.moneda === 'USD' ? 'USD' : 'PEN';
    const raw = f.monto === '' || f.monto == null ? null : Number(String(f.monto).replace(',', '.'));
    if (raw == null) {
      stmts.push(c.env.DB.prepare('DELETE FROM ad_spend WHERE store_id = ? AND day = ? AND platform = ? AND producto = ?').bind(st.id, day, platform, producto));
      continue;
    }
    if (!Number.isFinite(raw) || raw < 0 || raw > 1e6) fail(400, 'Escribe el gasto con números, por ejemplo 85.50');
    const soles = moneda === 'USD' ? raw * (Number(costos.tc) || 3.8) : raw;
    stmts.push(c.env.DB.prepare(
      `INSERT INTO ad_spend (store_id, day, platform, producto, amount, moneda, original, user_id, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (store_id, day, platform, producto) DO UPDATE SET amount = excluded.amount, moneda = excluded.moneda, original = excluded.original,
       user_id = excluded.user_id, updated_at = excluded.updated_at`
    ).bind(st.id, day, platform, producto, r2(soles), moneda, r2(raw), c.get('access')?.user?.id || null, now()));
  }
  if (stmts.length) await c.env.DB.batch(stmts);
  KPI_GASTO.clear();
  return c.json({ ok: true });
});

/* ---------- Costos: precio de compra por producto, packaging, envío y tipo de cambio ---------- */
r.patch('/stores/:id/costos', async (c) => {
  const st = await storeFor(c, c.req.param('id'), 'config');
  const b = await body(c);
  const cur = costosOf(st);
  const num = (v, d, max = 10000) => (v === '' || v == null || !Number.isFinite(Number(v)) ? d : Math.min(Math.max(Number(v), 0), max));
  if ('costo' in b) {
    const v = b.costo === '' || b.costo == null ? null : Number(String(b.costo).replace(',', '.'));
    if (v != null && (!Number.isFinite(v) || v < 0 || v > 10000)) fail(400, 'Escribe el costo con números, por ejemplo 25.50');
    cur.costo = v == null ? null : r2(v);
    cur.costo_de = v == null ? '' : clip(String(cfgOf(st).producto || '').trim(), 80);
  }
  if (b.productos && typeof b.productos === 'object') {
    const p = {};
    for (const [k, v] of Object.entries(b.productos).slice(0, 40)) {
      const name = clip(String(k).trim(), 80);
      if (name && v !== '' && v != null && Number.isFinite(Number(v)) && Number(v) >= 0) p[name] = r2(v);
    }
    cur.productos = p;
  }
  for (const k of ['packaging', 'envio_lima', 'envio_prov']) if (k in b) cur[k] = r2(num(b[k], cur[k], 1000));
  if ('tc' in b) cur.tc = r2(num(b.tc, cur.tc, 20)) || 3.8;
  for (const k of ['tasa_lima', 'tasa_prov']) if (k in b) cur[k] = Math.min(Math.max(num(b[k], cur[k] * 100, 100) / 100, 0.05), 1);
  await c.env.DB.prepare('UPDATE stores SET ganancia_cfg = ? WHERE id = ?').bind(JSON.stringify(cur), st.id).run();
  KPI_GASTO.clear();
  return c.json({ costos: cur });
});

/* ---------- Reporte: gasto, CPA y ganancia por día ---------- */
r.get('/stores/:id/ganancia', async (c) => {
  const st = await storeFor(c, c.req.param('id'), 'config');
  const [g, meta_auto] = await Promise.all([calcGanancia(c.env.DB, st, c.req.query()), metaAutoPara(c.env, st).catch(() => false)]);
  return c.json({ ...g, meta_auto });
});

async function calcGanancia(db0, st, q) {
  const tz = st.timezone || 'America/Lima';
  const today = localDay(now(), tz);
  const re = /^\d{4}-\d{2}-\d{2}$/;
  const desde = re.test(q.desde || '') ? q.desde : today;
  const hasta = re.test(q.hasta || '') ? q.hasta : desde;
  if (hasta < desde) fail(400, 'La fecha final es antes que la inicial.');
  const t0 = dayStart(desde, tz);
  const t1 = dayStart(hasta, tz) + DAY;
  if (t1 - t0 > 93 * DAY) fail(400, 'Elige como máximo 3 meses.');
  const db = db0;
  const cfg = cfgOf(st);
  const costos = costosOf(st);
  const shop = st.canal === 'shopify';
  const h0 = Math.min(t0, dayStart(today, tz) - 60 * DAY);
  const [ord, gas, leads] = await Promise.all([
    db.prepare('SELECT id, modo, status, items, unidades, total, created_at FROM orders WHERE store_id = ? AND created_at >= ? AND created_at < ? LIMIT 50000')
      .bind(st.id, h0, t1).all(),
    db.prepare('SELECT day, platform, amount FROM ad_spend WHERE store_id = ? AND day >= ? AND day <= ?').bind(st.id, desde, hasta).all(),
    shop ? Promise.resolve({ results: [] })
      : db.prepare('SELECT created_at FROM chats WHERE store_id = ? AND sim = 0 AND created_at >= ? AND created_at < ? LIMIT 100000').bind(st.id, t0, t1).all(),
  ]);

  // Tasa de entrega de la tienda (últimos 60 días, pedidos que ya terminaron); si hay pocos, la que pusiste en tus costos
  const tasa = {};
  for (const [z, def] of [['lima', costos.tasa_lima], ['prov', costos.tasa_prov]]) {
    let ok = 0, cae = 0;
    for (const o of ord.results) {
      if ((o.modo === 'lima') !== (z === 'lima')) continue;
      if (ENTREGADO.includes(o.status)) ok++;
      else if (CAIDO.includes(o.status)) cae++;
    }
    tasa[z] = ok + cae >= 10 ? { v: ok / (ok + cae), real: true, n: ok + cae } : { v: def, real: false, n: ok + cae };
  }

  const dias = [];
  for (let t = t0; t < t1; t += DAY) {
    const d = localDay(t + 3600e3, tz);
    dias.push({ day: d, meta: 0, tiktok: 0, gasto: 0, leads: 0, agendados: 0, entregados: 0, caidos: 0, pendientes: 0, sin_agendar: 0,
      ventas: 0, ventas_entregadas: 0, ganancia_real: 0, ganancia_est: 0 });
  }
  const D = new Map(dias.map((d) => [d.day, d]));
  for (const g of gas.results) {
    const d = D.get(g.day);
    if (!d) continue;
    d[g.platform] = r2(d[g.platform] + g.amount);
    d.gasto = r2(d.gasto + g.amount);
  }
  for (const ch of leads.results) {
    const d = D.get(localDay(ch.created_at, tz));
    if (d) d.leads++;
  }
  const faltan = new Set();
  for (const o of ord.results) {
    if (o.created_at < t0) continue;
    const d = D.get(localDay(o.created_at, tz));
    if (!d) continue;
    if (shop) d.leads++;
    if (!AGENDADO.includes(o.status)) {
      if (o.status !== 'cancelado') d.sin_agendar++;
      continue;
    }
    const m = margenDe(o, cfg, costos, faltan);
    const tz2 = o.modo === 'lima' ? tasa.lima.v : tasa.prov.v;
    d.agendados++;
    d.ventas += m.total;
    let real = 0, est;
    if (ENTREGADO.includes(o.status)) {
      d.entregados++;
      d.ventas_entregadas += m.total;
      real = m.margen;
      est = m.margen;
    } else if (CAIDO.includes(o.status)) {
      d.caidos++;
      // Se cayó: la prenda vuelve, pero el envío y el empaque ya se pagaron
      real = -(m.envio + m.pack);
      est = real;
    } else {
      d.pendientes++;
      est = tz2 * m.margen - (1 - tz2) * (m.envio + m.pack);
    }
    d.ganancia_real += real;
    d.ganancia_est += est;
  }
  const T = { meta: 0, tiktok: 0, gasto: 0, leads: 0, agendados: 0, entregados: 0, caidos: 0, pendientes: 0, sin_agendar: 0, ventas: 0, ventas_entregadas: 0, ganancia_real: 0, ganancia_est: 0 };
  for (const d of dias) {
    d.ganancia_real = r2(d.ganancia_real - d.gasto);
    d.ganancia_est = r2(d.ganancia_est - d.gasto);
    d.ventas = r2(d.ventas);
    d.ventas_entregadas = r2(d.ventas_entregadas);
    d.cpa_lead = d.leads && d.gasto ? r2(d.gasto / d.leads) : null;
    d.cpa_agendado = d.agendados && d.gasto ? r2(d.gasto / d.agendados) : null;
    d.cpa_entregado = d.entregados && d.gasto ? r2(d.gasto / d.entregados) : null;
    for (const k of Object.keys(T)) T[k] += d[k];
  }
  for (const k of Object.keys(T)) T[k] = r2(T[k]);
  T.cpa_lead = T.leads && T.gasto ? r2(T.gasto / T.leads) : null;
  T.cpa_agendado = T.agendados && T.gasto ? r2(T.gasto / T.agendados) : null;
  T.cpa_entregado = T.entregados && T.gasto ? r2(T.gasto / T.entregados) : null;
  // Entregados que se esperan (los pendientes con la tasa de entrega): CPA entregado estimado
  const espera = dias.length ? T.entregados + T.pendientes * ((tasa.lima.v + tasa.prov.v) / 2) : 0;
  T.cpa_entregado_est = espera && T.gasto ? r2(T.gasto / espera) : null;
  T.roas = T.gasto ? r2(T.ventas / T.gasto) : null;
  T.cierre = T.leads ? T.agendados / T.leads : null;

  // Costo de la prenda: se pregunta una vez por tienda (y otra vez si la tienda cambió de producto)
  const producto = title(cfg.producto || '') || '';
  const pedir_costo = costos.costo == null ? 'nuevo'
    : (costos.costo_de && producto && norm(costos.costo_de) !== norm(producto) ? 'cambio' : false);
  return {
    desde, hasta, canal: st.canal || 'mensajes', tienda: st.name, producto, pedir_costo, dias, totales: T,
    costos: { ...costos, costo: costoDe(costos, producto) },
    tasa: { lima: { ...tasa.lima, v: r2(tasa.lima.v) }, prov: { ...tasa.prov, v: r2(tasa.prov.v) } },
    hay_gasto: T.gasto > 0,
  };
}

/* ---------- Todas mis tiendas juntas (pedido de Jordan, 7 dic): cada tienda se calcula con sus costos y se suma ---------- */
const SUMA = ['meta', 'tiktok', 'gasto', 'leads', 'agendados', 'entregados', 'caidos', 'pendientes', 'sin_agendar', 'ventas', 'ventas_entregadas', 'ganancia_real', 'ganancia_est'];
r.get('/ganancia-total', async (c) => {
  const { stores, user } = await loadAccess(c);
  // Solo las tiendas que son suyas: las que eligió a mano o, si no eligió, las de su empresa sin las de otra persona
  const { misTiendas } = await import('./api-reportes.js');
  const mias = misTiendas(stores, user);
  const q = c.req.query();
  const res = [];
  for (let i = 0; i < mias.length; i += 4) {
    res.push(...(await Promise.all(mias.slice(i, i + 4).map((st) => calcGanancia(c.env.DB, st, q).then((g) => ({ st, g })).catch(() => null)))));
  }
  const ok = res.filter(Boolean);
  if (!ok.length) return c.json({ dias: [], totales: {}, tiendas: [] });
  const D = new Map();
  for (const { g } of ok) {
    for (const d of g.dias) {
      const x = D.get(d.day) || Object.fromEntries([['day', d.day], ...SUMA.map((k) => [k, 0])]);
      for (const k of SUMA) x[k] += d[k] || 0;
      D.set(d.day, x);
    }
  }
  const dias = [...D.values()].sort((a, b) => (a.day < b.day ? -1 : 1));
  const T = Object.fromEntries(SUMA.map((k) => [k, 0]));
  for (const d of dias) {
    for (const k of SUMA) d[k] = r2(d[k]);
    d.cpa_lead = d.leads && d.gasto ? r2(d.gasto / d.leads) : null;
    d.cpa_agendado = d.agendados && d.gasto ? r2(d.gasto / d.agendados) : null;
    d.cpa_entregado = d.entregados && d.gasto ? r2(d.gasto / d.entregados) : null;
    for (const k of SUMA) T[k] += d[k];
  }
  for (const k of SUMA) T[k] = r2(T[k]);
  T.cpa_lead = T.leads && T.gasto ? r2(T.gasto / T.leads) : null;
  T.cpa_agendado = T.agendados && T.gasto ? r2(T.gasto / T.agendados) : null;
  T.cpa_entregado = T.entregados && T.gasto ? r2(T.gasto / T.entregados) : null;
  T.roas = T.gasto ? r2(T.ventas / T.gasto) : null;
  T.cierre = T.leads ? T.agendados / T.leads : null;
  const tiendas = ok.map(({ st, g }) => ({
    id: st.id, name: st.name, color: st.color, producto: g.producto, pedir_costo: g.pedir_costo,
    gasto: g.totales.gasto, leads: g.totales.leads, agendados: g.totales.agendados, entregados: g.totales.entregados, pendientes: g.totales.pendientes,
    cpa_agendado: g.totales.cpa_agendado, ventas: g.totales.ventas, roas: g.totales.roas, ganancia_est: g.totales.ganancia_est, ganancia_real: g.totales.ganancia_real,
  })).sort((a, b) => b.ventas - a.ventas || b.gasto - a.gasto);
  return c.json({ desde: ok[0].g.desde, hasta: ok[0].g.hasta, dias, totales: T, tiendas, hay_gasto: T.gasto > 0 });
});

/* ---------- Para la franja de arriba: gasto y CPA del periodo (solo quien maneja la tienda) ---------- */
const KPI_GASTO = new Map();
export async function gastoKpi(db, st, d0, d1) {
  const key = `${st.id}:${d0}:${d1}`;
  const hit = KPI_GASTO.get(key);
  if (hit && hit.t > Date.now() - 30e3) return hit.v;
  const row = await db.prepare('SELECT SUM(amount) AS s FROM ad_spend WHERE store_id = ? AND day >= ? AND day <= ?').bind(st.id, d0, d1).first();
  const v = r2(row?.s || 0);
  KPI_GASTO.set(key, { t: Date.now(), v });
  if (KPI_GASTO.size > 500) KPI_GASTO.clear();
  return v;
}

export default r;
