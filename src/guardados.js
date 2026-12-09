// Productos guardados (pedido de Jordan, 8 dic 2026): una tienda vende un producto a la vez, pero puede «guardar en la caja fuerte»
// todo lo de un producto (prompt y conocimiento de la IA, flujos con sus seguimientos, fotos y videos, precios, colores y stock)
// y volver a activarlo con un clic cuando tenga stock. Los archivos se quedan en R2 (borrar un archivo del bot no borra R2).
import { now, fail } from './util.js';

const AJUSTES = ['ia_prompt', 'ia_knowledge', 'ia_follow_text', 'ia_follow_min', 'ia_follow_auto'];

function productoDe(cfgTxt) {
  try {
    return JSON.parse(cfgTxt || '{}').producto || '';
  } catch {
    return '';
  }
}

export async function capturar(env, storeId) {
  const db = env.DB;
  const [st, bs, fl, as] = await Promise.all([
    db.prepare('SELECT id, order_cfg, archivos FROM stores WHERE id = ?').bind(storeId).first(),
    db.prepare(`SELECT ${AJUSTES.join(', ')} FROM bot_settings WHERE store_id = ?`).bind(storeId).first(),
    db.prepare('SELECT name, active, graph FROM bot_flows WHERE store_id = ? ORDER BY id').bind(storeId).all(),
    db.prepare('SELECT key, name, mime, size, r2_key FROM bot_assets WHERE store_id = ? ORDER BY key').bind(storeId).all(),
  ]);
  if (!st) fail(404, 'No existe esa tienda.');
  return { producto: productoDe(st.order_cfg), ajustes: bs || {}, flows: fl.results, assets: as.results, order_cfg: st.order_cfg || '{}', archivos: st.archivos || null };
}

function resumen(row) {
  let d = {};
  try {
    d = JSON.parse(row.data);
  } catch {}
  let cfg = {};
  try {
    cfg = JSON.parse(d.order_cfg || '{}');
  } catch {}
  return {
    id: row.id, name: row.name, created_at: row.created_at,
    producto: d.producto || '', flujos: (d.flows || []).map((f) => f.name), archivos: (d.assets || []).map((a) => a.key),
    precios: cfg.precios || null, colores: cfg.colores || null,
  };
}

export async function listar(env, storeId) {
  const { results } = await env.DB.prepare('SELECT id, name, data, created_at FROM bot_guardados WHERE store_id = ? ORDER BY created_at DESC').bind(storeId).all();
  return results.map(resumen);
}

export async function guardar(env, storeId, name, userId) {
  const data = await capturar(env, storeId);
  const nombre = String(name || data.producto || 'Producto').trim().slice(0, 80) || 'Producto';
  const t = now();
  const r = await env.DB.prepare('INSERT INTO bot_guardados (store_id, name, data, user_id, created_at) VALUES (?, ?, ?, ?, ?)').bind(storeId, nombre, JSON.stringify(data), userId || null, t).run();
  return { id: r.meta.last_row_id, name: nombre, created_at: t, producto: data.producto };
}

// Activa un producto guardado: primero guarda el actual (para no perder nada), luego pone el guardado en su lugar
export async function activar(env, storeId, gid, userId, { guardarActual = true } = {}) {
  const db = env.DB;
  const row = await db.prepare('SELECT * FROM bot_guardados WHERE id = ? AND store_id = ?').bind(gid, storeId).first();
  if (!row) fail(404, 'No existe ese producto guardado.');
  const d = JSON.parse(row.data);
  const actual = guardarActual ? await guardar(env, storeId, null, userId) : null;
  const t = now();
  const { results: viejos } = await db.prepare('SELECT id FROM bot_flows WHERE store_id = ?').bind(storeId).all();
  const ops = [
    // Los seguimientos del producto anterior no siguen; los chats salen del flujo (la IA los sigue atendiendo con el producto nuevo)
    db.prepare('UPDATE bot_jobs SET canceled_at = ? WHERE store_id = ? AND done_at IS NULL AND canceled_at IS NULL').bind(t, storeId),
    db.prepare('UPDATE chats SET bot_flow_id = NULL, bot_node = NULL, bot_wait = 0, bot_ag = NULL WHERE store_id = ? AND bot_flow_id IS NOT NULL').bind(storeId),
    db.prepare('DELETE FROM bot_assets WHERE store_id = ?').bind(storeId),
    db.prepare('DELETE FROM bot_flows WHERE store_id = ?').bind(storeId),
  ];
  for (const f of viejos) ops.push(db.prepare('DELETE FROM bot_counts WHERE flow_id = ?').bind(f.id));
  for (const f of d.flows || []) ops.push(db.prepare('INSERT INTO bot_flows (store_id, name, active, graph, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').bind(storeId, f.name, f.active ? 1 : 0, f.graph, t, t));
  for (const a of d.assets || []) ops.push(db.prepare('INSERT INTO bot_assets (store_id, key, name, mime, size, r2_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(storeId, a.key, a.name, a.mime, a.size, a.r2_key, t));
  const aj = d.ajustes || {};
  const cols = AJUSTES.filter((k) => k in aj);
  if (cols.length) ops.push(db.prepare(`UPDATE bot_settings SET ${cols.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE store_id = ?`).bind(...cols.map((k) => aj[k]), t, storeId));
  ops.push(db.prepare('UPDATE stores SET order_cfg = ?, archivos = ?, rev = rev + 1 WHERE id = ?').bind(d.order_cfg || '{}', d.archivos || null, storeId));
  ops.push(db.prepare('DELETE FROM bot_guardados WHERE id = ?').bind(row.id));
  await db.batch(ops);
  return { ok: true, activo: row.name, guardado: actual };
}

export async function borrar(env, storeId, gid) {
  const r = await env.DB.prepare('DELETE FROM bot_guardados WHERE id = ? AND store_id = ?').bind(gid, storeId).run();
  if (!r.meta.changes) fail(404, 'No existe ese producto guardado.');
  return { ok: true };
}
