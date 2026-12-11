// Guías por resolver (11 dic 2026, pedido de Jordan): cada guía subida que no se cruzó sola con su pedido queda
// guardada aquí (foto, lo que leyó la IA, el motivo y las clientas posibles) hasta que alguien del equipo la
// resuelve o la descarta. Queda el historial: quién la resolvió, cuándo, con qué pedido y cómo.
import { now } from './util.js';

const J = (v) => {
  try {
    return v ? JSON.parse(v) : null;
  } catch {
    return null;
  }
};
const ordenDe = (g) => String(g?.orden || '').replace(/[^\d-]/g, '').slice(0, 20);

// Guarda (o actualiza, si la misma guía ya estaba pendiente) una guía que no se cruzó
export async function guardarPend(env, { st, userId, fotoKey, guia, motivo, candidatos }) {
  const orden = ordenDe(guia);
  const t = now();
  const cands = JSON.stringify((candidatos || []).slice(0, 6));
  if (orden) {
    const ya = await env.DB.prepare("SELECT id, foto_key FROM guias_pend WHERE estado = 'pendiente' AND orden = ? AND company_id = ?").bind(orden, st.company_id).first();
    if (ya) {
      await env.DB.prepare('UPDATE guias_pend SET foto_key = COALESCE(?, foto_key), guia = ?, motivo = ?, candidatos = ?, updated_at = ?, user_id = COALESCE(?, user_id) WHERE id = ?')
        .bind(fotoKey || null, JSON.stringify(guia || {}), String(motivo || '').slice(0, 400), cands, t, userId || null, ya.id).run();
      return ya.id;
    }
  }
  const r = await env.DB.prepare(
    'INSERT INTO guias_pend (company_id, store_id, user_id, created_at, updated_at, foto_key, orden, guia, motivo, candidatos) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id'
  ).bind(st.company_id, st.id, userId || null, t, t, fotoKey || null, orden || null, JSON.stringify(guia || {}), String(motivo || '').slice(0, 400), cands).first();
  return r?.id;
}

// La guía quedó en un pedido → resuelta (por id, o por su número de orden si se cruzó por otro lado)
export async function resolverPend(env, { id, orden, orderId, orderStoreId, userId, como, fotoKey }) {
  const t = now();
  if (id) {
    await env.DB.prepare(
      "UPDATE guias_pend SET estado = 'resuelta', order_id = ?, order_store_id = ?, como = ?, resuelto_por = ?, resuelto_at = ?, updated_at = ?, foto_key = COALESCE(?, foto_key) WHERE id = ? AND estado = 'pendiente'"
    ).bind(orderId || null, orderStoreId || null, como || null, userId || null, t, t, fotoKey || null, Number(id)).run();
  }
  const o = String(orden || '').replace(/[^\d-]/g, '');
  if (o) {
    await env.DB.prepare(
      "UPDATE guias_pend SET estado = 'resuelta', order_id = ?, order_store_id = ?, como = COALESCE(como, ?), resuelto_por = ?, resuelto_at = ?, updated_at = ? WHERE estado = 'pendiente' AND orden = ?"
    ).bind(orderId || null, orderStoreId || null, como || 'se cruzó al subirla otra vez', userId || null, t, t, o).run();
  }
}

export async function marcarPend(env, id, estado, userId, nota) {
  const t = now();
  if (estado === 'pendiente') {
    await env.DB.prepare("UPDATE guias_pend SET estado = 'pendiente', nota = NULL, resuelto_por = NULL, resuelto_at = NULL, como = NULL, updated_at = ? WHERE id = ? AND estado = 'descartada'").bind(t, id).run();
    return;
  }
  await env.DB.prepare("UPDATE guias_pend SET estado = 'descartada', nota = ?, resuelto_por = ?, resuelto_at = ?, updated_at = ? WHERE id = ? AND estado = 'pendiente'")
    .bind(String(nota || '').slice(0, 300) || null, userId || null, t, t, id).run();
}

export async function listaPend(env, companyIds, estado = 'pendiente') {
  if (!companyIds.length) return { lista: [], cuenta: {} };
  const q = companyIds.map(() => '?').join(',');
  const desde = now() - 30 * 864e5;
  const { results } = await env.DB.prepare(
    `SELECT p.*, s.name AS tienda, u.name AS subio, r.name AS resolvio, o.number AS order_number, o.nombre AS order_nombre, os.name AS order_tienda, o.chat_id AS order_chat
     FROM guias_pend p
     LEFT JOIN stores s ON s.id = p.store_id
     LEFT JOIN users u ON u.id = p.user_id
     LEFT JOIN users r ON r.id = p.resuelto_por
     LEFT JOIN orders o ON o.id = p.order_id
     LEFT JOIN stores os ON os.id = p.order_store_id
     WHERE p.company_id IN (${q}) AND p.estado = ? AND (p.estado = 'pendiente' OR p.updated_at >= ?)
     ORDER BY ${estado === 'pendiente' ? 'p.created_at ASC' : 'p.resuelto_at DESC'} LIMIT 300`
  ).bind(...companyIds, estado, desde).all();
  const { results: cs } = await env.DB.prepare(
    `SELECT estado, COUNT(*) AS n FROM guias_pend WHERE company_id IN (${q}) AND (estado = 'pendiente' OR updated_at >= ?) GROUP BY estado`
  ).bind(...companyIds, desde).all();
  return {
    lista: results.map((x) => ({ ...x, guia: J(x.guia) || {}, candidatos: J(x.candidatos) || [] })),
    cuenta: Object.fromEntries(cs.map((x) => [x.estado, x.n])),
  };
}
