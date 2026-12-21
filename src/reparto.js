// Reparto de una tienda por fecha (21 dic 2026, pedido de Jordan): cuando un número pasó de un dueño a otro
// (ej. Falda Cargo: antes vendía el vestido de Angelo), los pedidos creados ANTES de `hasta` son de `user_id`
// y los creados DESDE `hasta`, del dueño de la tienda. Cada quien ve en Provincia y Control de guías solo lo suyo.
export function repartoDe(store) {
  try {
    const r = typeof store?.reparto === 'string' ? JSON.parse(store.reparto) : store?.reparto;
    return r && Number(r.hasta) && r.user_id ? { hasta: Number(r.hasta), user_id: Number(r.user_id), nombre: r.nombre || '' } : null;
  } catch {
    return null;
  }
}

// ¿Este pedido (de esa tienda) le toca a este usuario?
export function meToca(user, store, createdAt) {
  const r = repartoDe(store);
  if (!r) return true;
  const antes = Number(createdAt || 0) < r.hasta;
  return user?.id === r.user_id ? antes : !antes;
}

// Filtra filas {store_id, created_at} según el reparto de cada tienda
export function filtrarReparto(user, stores, filas, campo = 'created_at') {
  const porId = new Map(stores.map((s) => [s.id, s]));
  if (!stores.some((s) => repartoDe(s))) return filas;
  return filas.filter((x) => meToca(user, porId.get(x.store_id), x[campo]));
}
