// 🛵 Motorizados de Lima (16 dic 2026, pedido de Jordan). Después de empacar, quien reparte (Angelo) escanea el QR de
// cada paquete con el motorizado elegido («para Smith», «para Víctor»). Así se sabe qué llevó cada uno, cuánto tiene que
// cobrar y, al marcar Entregado / No entregado / Reprogramado, la tasa de entrega de cada motorizado.
// «Pedidos de hoy» = los de Lima que se agendaron desde el corte del día hábil anterior hasta el corte de hoy (por
// defecto 1 p. m.; sábado tarde → lunes), los que la clienta pidió para hoy y los que quedaron pendientes de días antes.
import { tallaTxt } from './cintura.js';
import { entregaAdd } from './dias-esp.js';
import { now, titulo, localDay, localParts } from './util.js';
import { addEvent, getOrder, cfgOf } from './orders.js';
import { setOrderStatus } from './automations.js';
import { limpiarQR } from './despacho.js';
import { codigoEmpaque } from './empaque.js';
import { alNoEntregar, limpiarRecup, MOTIVOS_NE } from './recuperar.js';

const DAY = 864e5;
const TZ = 'America/Lima';
const AGENDADO = ['confirmado', 'en_ruta', 'reprogramado', 'entregado', 'rechazado'];
const PENDIENTE = ['confirmado', 'en_ruta', 'reprogramado'];
// Desde este día se empacan y reparten los pedidos de Lima con este control
export const LIMA_DESDE = '2026-12-16';
export const RESULTADO = { entregado: '✔ Entregado', no_entregado: '✖ No entregado', reprogramado: '↻ Reprogramado' };
const ph = (xs) => xs.map(() => '?').join(',');
const okDia = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
const parse = (s) => {
  try {
    return JSON.parse(s || '[]') || [];
  } catch {
    return [];
  }
};
const fechaHora = (t) => (t ? new Date(t).toLocaleString('es-PE', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '');

// Día en que se entrega un pedido agendado a esa hora (corte de la tienda; sábado/domingo según la tienda)
export function diaEntrega(t, s = {}) {
  return localDay(t + entregaAdd(t, TZ, s || {}) * DAY, TZ);
}
// Siguiente día hábil después de «dia» (para Reprogramado)
function diaSiguiente(dia, s = {}) {
  return diaEntrega(Date.parse(`${dia}T23:00:00-05:00`), s);
}

const diaCorto = (dia) => new Date(`${dia}T12:00:00-05:00`).toLocaleDateString('es-PE', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short' });
const horaCorta = (t) => new Date(t).toLocaleString('es-PE', { timeZone: TZ, weekday: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
export const quitadoTxt = (o) => `🚫 ${o.quitado_por || 'La asesora'} le quitó el ✅ LIMA (${horaCorta(o.quitado_at)}): este pedido NO va`;
export const esQuitado = (o) => o.modo === 'lima' && !!o.quitado_at && ['nuevo', 'por_pagar', 'cancelado'].includes(o.status);

// (21 dic, pedido de Jordan) Avisos al pasar el QR de un pedido de Lima: se le quitó el ✅ LIMA, o es de días antes y se
// reprogramó para otro día (hay que confirmarle a la clienta)
export async function ojoPedido(env, o, hoy = null) {
  const out = {};
  if (!o || o.modo !== 'lima') return out;
  if (esQuitado(o)) out.quitado = quitadoTxt(o);
  if (okDia(o.entrega)) {
    const ev = await env.DB.prepare(
      `SELECT MIN(created_at) AS t FROM order_events WHERE order_id = ? AND ((kind = 'estado' AND detail LIKE '%→ Confirmado%') OR (kind = 'creado' AND detail LIKE '%Confirmado%'))`
    ).bind(o.id).first();
    const ag = ev?.t || o.created_at;
    const aj = await ajustes(env, [o.store_id]);
    const nat = diaEntrega(ag, aj[o.store_id]);
    const dHoy = okDia(hoy) ? hoy : localDay(now(), TZ);
    // (21 dic) La clienta pidió otro día o se reprogramó para más adelante: hoy NO sale
    if (o.entrega > nat && o.entrega > dHoy) out.futuro = `📅 Este pedido es para el ${diaCorto(o.entrega)} (se agendó el ${diaCorto(localDay(ag, TZ))}): NO sale hoy. Guárdalo y empácalo ese día`;
    else if (o.entrega > nat) out.reprog = `📅 REPROGRAMADO: se agendó el ${diaCorto(localDay(ag, TZ))} y se pasó al ${diaCorto(o.entrega)}. Confírmale a la clienta que hoy le llega`;
  }
  return out;
}

export async function ajustes(env, ids) {
  if (!ids.length) return {};
  const { results } = await env.DB.prepare(`SELECT store_id, corte_h, entrega_sab, entrega_dom, dias_esp FROM bot_settings WHERE store_id IN (${ph(ids)})`).bind(...ids).all();
  return Object.fromEntries(results.map((r) => [r.store_id, r]));
}

// Motorizados de las empresas de esas tiendas (Jordan y Angelo comparten los suyos por el grupo de guías)
export async function listaMotos(env, stores, todos = false) {
  const cos = [...new Set(stores.map((s) => s.company_id))];
  if (!cos.length) return [];
  const { results } = await env.DB.prepare(`SELECT * FROM motorizados WHERE company_id IN (${ph(cos)}) ${todos ? '' : 'AND activo = 1'} ORDER BY activo DESC, nombre`).bind(...cos).all();
  return results;
}
export async function guardarMoto(env, stores, b, companyId) {
  const nombre = titulo(String(b.nombre || '').trim()).slice(0, 40);
  const celular = String(b.celular || '').replace(/\D/g, '').slice(-9) || null;
  if (b.id) {
    const m = (await listaMotos(env, stores, true)).find((x) => x.id === Number(b.id));
    if (!m) return { error: 'No encontré ese motorizado.' };
    await env.DB.prepare('UPDATE motorizados SET nombre = ?, celular = ?, activo = ? WHERE id = ?')
      .bind(nombre || m.nombre, 'celular' in b ? celular : m.celular, 'activo' in b ? (b.activo ? 1 : 0) : m.activo, m.id).run();
    return { ok: true };
  }
  if (!nombre) return { error: 'Escribe el nombre del motorizado.' };
  const ya = (await listaMotos(env, stores, true)).find((x) => x.nombre.toLowerCase() === nombre.toLowerCase());
  if (ya) {
    await env.DB.prepare('UPDATE motorizados SET activo = 1 WHERE id = ?').bind(ya.id).run();
    return { ok: true, id: ya.id };
  }
  const r = await env.DB.prepare('INSERT INTO motorizados (company_id, nombre, celular, activo, created_at) VALUES (?, ?, ?, 1, ?) RETURNING id').bind(companyId, nombre, celular, now()).first();
  return { ok: true, id: r.id };
}

// «2 Jean Corte Sirena: M Negro, L Azul noche»
function pedidoTexto(items) {
  const por = new Map();
  for (const it of items) {
    const p = it.producto || 'Producto';
    if (!por.has(p)) por.set(p, { n: 0, xs: [] });
    const e = por.get(p);
    const n = Number(it.cantidad) || 1;
    e.n += n;
    const d = [tallaTxt(it), it.color].filter(Boolean).join(' ');
    if (d) e.xs.push(n > 1 ? `${n} ${d}` : d);
  }
  return [...por.entries()].map(([p, e]) => `${e.n} ${p}${e.xs.length ? `: ${e.xs.join(', ')}` : ''}`).join(' + ');
}

function filaLima(o, st, extra = {}) {
  const items = parse(o.items);
  const partes = titulo(o.nombre || '').split(/\s+/).filter(Boolean);
  const total = Number(o.total) || 0;
  const adelanto = Number(o.adelanto) || 0;
  return {
    order_id: o.id,
    store_id: o.store_id,
    chat_id: o.chat_id,
    tienda: st?.name || '',
    number: o.number,
    nombre: partes[0] || '',
    apellido: partes.slice(1).join(' '),
    celular: String(o.celular || '').replace(/\D/g, '').slice(-9),
    distrito: titulo(o.distrito || ''),
    direccion: o.direccion || '',
    referencia: o.referencia || '',
    pedido: pedidoTexto(items),
    prendas: items.reduce((s, it) => s + (Number(it.cantidad) || 1), 0),
    empaque: codigoEmpaque(items, st ? cfgOf(st) : {}),
    total,
    adelanto,
    cobrar: Math.max(0, Math.round((total - adelanto) * 100) / 100),
    status: o.status,
    qr: o.qr || '',
    etiqueta_at: o.etiqueta_at || null,
    desp: o.desp || null,
    desp_at: o.desp_at || null,
    desp_nota: o.desp_nota || '',
    ...extra,
  };
}

// Pedidos de Lima de un día de reparto, con su motorizado y resultado
export async function loteLima(env, stores, dia) {
  const ids = stores.map((s) => s.id);
  if (!ids.length) return { dia, filas: [] };
  const byId = Object.fromEntries(stores.map((s) => [s.id, s]));
  const aj = await ajustes(env, ids);
  const ini = Date.parse(`${dia}T00:00:00-05:00`);
  const [{ results: os }, { results: vs }] = await Promise.all([
    env.DB.prepare(
      `SELECT o.*, (SELECT MIN(e.created_at) FROM order_events e WHERE e.order_id = o.id AND (
          (e.kind = 'estado' AND e.detail LIKE '%→ Confirmado%') OR (e.kind = 'creado' AND e.detail LIKE '%Confirmado%'))) AS ag_at
       FROM orders o WHERE o.store_id IN (${ph(ids)}) AND o.modo = 'lima' AND o.status IN (${ph(AGENDADO)})
         AND o.created_at >= ? AND o.created_at < ? ORDER BY o.created_at LIMIT 2000`
    ).bind(...ids, ...AGENDADO, ini - 12 * DAY, ini + 2 * DAY).all(),
    env.DB.prepare(`SELECT v.*, m.nombre AS moto FROM moto_viajes v LEFT JOIN motorizados m ON m.id = v.moto_id WHERE v.dia = ? AND v.store_id IN (${ph(ids)})`).bind(dia, ...ids).all(),
  ]);
  const viaje = new Map(vs.map((v) => [v.order_id, v]));
  // Pedidos con viaje hoy que no entraron en la búsqueda (muy viejos)
  const faltan = vs.filter((v) => !os.some((o) => o.id === v.order_id)).map((v) => v.order_id);
  if (faltan.length) {
    const { results } = await env.DB.prepare(`SELECT * FROM orders WHERE id IN (${ph(faltan)})`).bind(...faltan).all();
    os.push(...results);
  }
  const filas = [];
  for (const o of os) {
    const ag = o.ag_at || o.created_at;
    let d = diaEntrega(ag, aj[o.store_id]);
    const nat = d;
    if (okDia(o.entrega) && o.entrega > d) d = o.entrega; // la clienta eligió otro día o se reprogramó
    const v = viaje.get(o.id);
    // Esperando que responda para volver a agendar: sale en 🔁 Recuperar, no en los pedidos del día
    if (!v && ['activa', 'respondio', 'sin_respuesta'].includes(o.recup)) continue;
    let tipo = null;
    if (v) tipo = d < dia ? 'atrasado' : 'hoy';
    else if (d === dia) tipo = 'hoy';
    // De días anteriores: solo los que siguen pendientes desde que se usa este control (16 dic) o que se empacaron
    // desde entonces. Los de antes salieron sin escanear ni marcar: no se cuentan como pendientes.
    else if (d < dia && d >= localDay(ini - 5 * DAY, TZ) && PENDIENTE.includes(o.status) && o.desp !== 'cancelo' && (d >= LIMA_DESDE || (o.desp_at && o.desp_at >= Date.parse(`${LIMA_DESDE}T00:00:00-05:00`)))) tipo = 'atrasado';
    if (!tipo) continue;
    filas.push(filaLima(o, byId[o.store_id], {
      tipo,
      dia_entrega: d,
      agendado_at: ag,
      moto_id: v?.moto_id || null,
      moto: v?.moto || '',
      viaje_at: v?.created_at || null,
      resultado: v?.resultado || (v && ['entregado', 'rechazado'].includes(o.status) ? (o.status === 'entregado' ? 'entregado' : 'no_entregado') : null),
      res_nota: v?.nota || '',
      motivo: o.no_ent || null,
      reprog: d > nat ? localDay(ag, TZ) : null,
      quitado: esQuitado(o) ? quitadoTxt(o) : null,
      recup: o.recup || null,
      moto_aviso_at: o.moto_aviso_at || null,
    }));
  }
  filas.sort((a, b) => (a.distrito || '').localeCompare(b.distrito || '') || a.agendado_at - b.agendado_at);
  // Ventana del lote (para mostrar «desde … hasta …»)
  const s0 = aj[ids[0]] || {};
  const corte = Number(s0.corte_h ?? 13);
  let desde = null;
  for (let k = 1; k <= 3 && !desde; k++) {
    const t = Date.parse(`${localDay(ini - k * DAY, TZ)}T${String(corte).padStart(2, '0')}:00:00-05:00`);
    if (diaEntrega(t + 60e3, s0) === dia) desde = t;
  }
  return { dia, filas, desde, hasta: Date.parse(`${dia}T${String(corte).padStart(2, '0')}:00:00-05:00`), corte };
}

// Tasa de entrega de cada motorizado entre dos días
export async function tasaMotos(env, stores, desde, hasta) {
  const ids = stores.map((s) => s.id);
  const motos = await listaMotos(env, stores, true);
  if (!ids.length || !motos.length) return [];
  const { results } = await env.DB.prepare(
    `SELECT v.moto_id, v.dia, v.resultado, v.order_id, o.status, o.total, o.adelanto,
            (SELECT MAX(v2.dia) FROM moto_viajes v2 WHERE v2.order_id = v.order_id) AS ultimo
       FROM moto_viajes v JOIN orders o ON o.id = v.order_id
      WHERE v.store_id IN (${ph(ids)}) AND v.dia >= ? AND v.dia <= ?`
  ).bind(...ids, desde, hasta).all();
  const out = new Map(motos.map((m) => [m.id, { id: m.id, nombre: m.nombre, activo: m.activo, llevo: 0, entregados: 0, no_entregados: 0, reprogramados: 0, pendientes: 0, cobrado: 0 }]));
  for (const v of results) {
    const e = out.get(v.moto_id);
    if (!e) continue;
    e.llevo++;
    let res = v.resultado;
    if (!res && v.dia === v.ultimo) res = v.status === 'entregado' ? 'entregado' : v.status === 'rechazado' ? 'no_entregado' : v.status === 'reprogramado' ? 'reprogramado' : null;
    if (res === 'entregado') {
      e.entregados++;
      e.cobrado += Math.max(0, (Number(v.total) || 0) - (Number(v.adelanto) || 0));
    } else if (res === 'no_entregado') e.no_entregados++;
    else if (res === 'reprogramado') e.reprogramados++;
    else e.pendientes++;
  }
  return [...out.values()]
    .map((e) => {
      const fin = e.entregados + e.no_entregados + e.reprogramados;
      return { ...e, cobrado: Math.round(e.cobrado * 100) / 100, tasa: fin ? Math.round((e.entregados / fin) * 1000) / 10 : null };
    })
    .filter((e) => e.activo || e.llevo);
}

// 📷 Escanear para un motorizado: el QR del paquete → ese pedido va con ese motorizado ese día
export async function asignarMoto(env, stores, { code, moto_id, dia, ver }, userId) {
  const qr = limpiarQR(code);
  if (qr.length < 4) return { error: 'Ese código no es de una etiqueta.' };
  const ids = stores.map((s) => s.id);
  const moto = (await listaMotos(env, stores)).find((m) => m.id === Number(moto_id));
  if (!moto && !ver) return { error: 'Elige primero el motorizado.' };
  const o = await env.DB.prepare(`SELECT * FROM orders WHERE qr = ? AND store_id IN (${ph(ids)})`).bind(qr, ...ids).first();
  if (!o) return { error: `El código ${qr} no es de un pedido de tus tiendas.` };
  const st = stores.find((s) => s.id === o.store_id);
  const pedido = filaLima(o, st);
  if (o.modo !== 'lima') return { pedido, aviso: 'Es de PROVINCIA: no va con motorizado.' };
  const ojo = await ojoPedido(env, o, okDia(dia) ? dia : null);
  if (ojo.quitado) return { pedido, aviso: ojo.quitado };
  if (ojo.futuro) return { pedido, aviso: ojo.futuro };
  if (o.status === 'cancelado') return { pedido, aviso: 'Este pedido está CANCELADO: no sale.' };
  if (o.status === 'entregado') return { pedido, aviso: 'Este pedido YA FUE ENTREGADO: no lo mandes otra vez.' };
  if (o.desp && o.desp !== 'salio') {
    const m = { stock: 'Está marcado ❌ Falta stock', cancelo: 'Está marcado 🚫 Canceló', reprog: 'Está marcado 📅 Reprogramado' }[o.desp];
    return { pedido, aviso: `${m || 'Está marcado que no sale'}: no sale.` };
  }
  // 21 dic (Jordan): si pasan el QR para un motorizado, el paquete ya está en la mano → cuenta como empacado
  let empaco = false;
  if (!o.desp && !ver) {
    const te = now();
    await env.DB.prepare("UPDATE orders SET desp = 'salio', desp_at = ?, desp_by = ?, desp_nota = NULL, updated_at = ? WHERE id = ? AND desp IS NULL").bind(te, userId, te, o.id).run();
    await addEvent(env, o.id, 'edicion', '📦 Empacado (se pasó su QR al darlo al motorizado)', userId).catch(() => {});
    empaco = true;
  }
  const d = okDia(dia) ? dia : localDay(now(), TZ);
  const v = await env.DB.prepare('SELECT v.*, m.nombre AS moto FROM moto_viajes v LEFT JOIN motorizados m ON m.id = v.moto_id WHERE v.order_id = ? AND v.dia = ?').bind(o.id, d).first();
  // Solo ver (escanear y elegir el motorizado después): no asigna nada
  if (ver) return { pedido, ver: true, moto: v?.moto || null, moto_id: v?.moto_id || null, ojo: ojo.reprog || null };
  if (v?.moto_id === moto.id) return { pedido, ya: true, moto: moto.nombre, ojo: ojo.reprog || null, empaco };
  const t = now();
  if (v) {
    await env.DB.prepare('UPDATE moto_viajes SET moto_id = ?, created_at = ?, created_by = ? WHERE id = ?').bind(moto.id, t, userId, v.id).run();
  } else {
    await env.DB.prepare('INSERT INTO moto_viajes (order_id, store_id, moto_id, dia, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?)').bind(o.id, o.store_id, moto.id, d, t, userId).run();
  }
  await env.DB.prepare('UPDATE orders SET moto_id = ?, updated_at = ? WHERE id = ?').bind(moto.id, t, o.id).run();
  await addEvent(env, o.id, 'edicion', `🛵 Va con ${moto.nombre}${v ? ` (antes ${v.moto || 'otro'})` : ''}`, userId).catch(() => {});
  return { ok: true, pedido, moto: moto.nombre, antes: v?.moto || null, ojo: ojo.reprog || null, empaco };
}

export async function quitarMoto(env, stores, { order_id, dia }, userId) {
  const ids = stores.map((s) => s.id);
  const v = await env.DB.prepare(`SELECT * FROM moto_viajes WHERE order_id = ? AND dia = ? AND store_id IN (${ph(ids)})`).bind(Number(order_id), dia, ...ids).first();
  if (!v) return { error: 'Ese pedido no tenía motorizado ese día.' };
  await env.DB.prepare('DELETE FROM moto_viajes WHERE id = ?').bind(v.id).run();
  await env.DB.prepare('UPDATE orders SET moto_id = NULL WHERE id = ? AND moto_id = ?').bind(v.order_id, v.moto_id).run();
  await addEvent(env, v.order_id, 'edicion', '🛵 Se quitó el motorizado', userId).catch(() => {});
  return { ok: true };
}

// ✔ Entregado / ✖ No entregado (con su motivo) / ↻ Reprogramado (vacío = deshacer): resultado del viaje + estado del pedido.
// Motivo (16 dic): 🚫 rechazó en puerta u otro → no se le escribe; 📵 no contestó / 📅 pidió otro día → se la intenta recuperar
export async function marcarResultado(env, stores, b, userId) {
  const st = stores.find((s) => s.id === Number(b.store_id));
  if (!st) return { error: 'No encontré esa tienda.' };
  const o = await getOrder(env, Number(b.order_id));
  if (!o || o.store_id !== st.id || o.modo !== 'lima') return { error: 'No encontré ese pedido de Lima.' };
  const dia = okDia(b.dia) ? b.dia : localDay(now(), TZ);
  let res = RESULTADO[b.estado] ? b.estado : '';
  let motivo = MOTIVOS_NE[b.motivo] ? b.motivo : res === 'no_entregado' ? 'otro' : null;
  if (res === 'reprogramado') motivo = 'otro_dia';
  if (motivo === 'otro_dia') res = 'reprogramado';
  const nota = String(b.nota || '').trim().slice(0, 200);
  const notaViaje = motivo ? `${MOTIVOS_NE[motivo]}${nota ? ` · ${nota}` : ''}` : nota;
  const v = await env.DB.prepare('SELECT * FROM moto_viajes WHERE order_id = ? AND dia = ?').bind(o.id, dia).first();
  if (v) await env.DB.prepare('UPDATE moto_viajes SET resultado = ?, nota = ?, res_at = ?, res_by = ? WHERE id = ?').bind(res || null, res ? notaViaje || null : null, res ? now() : null, res ? userId : null, v.id).run();
  if (res === 'entregado') {
    await limpiarRecup(env, o, true);
    if (o.status !== 'entregado') await setOrderStatus(env, st, o, 'entregado', userId, `Reparto${v ? '' : ' (sin motorizado)'}${nota ? ` · ${nota}` : ''}`);
    return { ok: true };
  }
  if (!res) {
    await limpiarRecup(env, o, false);
    if (o.status !== 'confirmado') await setOrderStatus(env, st, o, 'confirmado', userId, 'Se deshizo el resultado del reparto');
    return { ok: true };
  }
  // No se entregó: el motivo decide si se le vuelve a escribir. «Pidió otro día» con fecha (o el siguiente día de reparto
  // si viene del botón viejo «Reprogramado») queda agendado para ese día
  let para = okDia(b.para) && b.para > dia ? b.para : null;
  if (b.estado === 'reprogramado' && !para && !b.motivo) {
    const s = await env.DB.prepare('SELECT corte_h, entrega_sab, entrega_dom FROM bot_settings WHERE store_id = ?').bind(st.id).first();
    para = diaSiguiente(dia, s || {});
  }
  const r = await alNoEntregar(env, st, o, { motivo, para, nota, userId });
  return { ok: true, ...r };
}

// 🔎 Buscar una clienta de Lima (nombre, celular o n.º de pedido) en los pedidos de las últimas 3 semanas
const sinTilde = (x) => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
export async function buscarLima(env, stores, q) {
  const ids = stores.map((s) => s.id);
  const t = sinTilde(q).trim();
  if (!ids.length || t.length < 2) return [];
  const byId = Object.fromEntries(stores.map((s) => [s.id, s]));
  const num = t.replace(/\D/g, '');
  const { results } = await env.DB.prepare(
    `SELECT o.*, (SELECT MIN(e.created_at) FROM order_events e WHERE e.order_id = o.id AND (
        (e.kind = 'estado' AND e.detail LIKE '%→ Confirmado%') OR (e.kind = 'creado' AND e.detail LIKE '%Confirmado%'))) AS ag_at
     FROM orders o WHERE o.store_id IN (${ph(ids)}) AND o.modo = 'lima' AND o.status IN (${ph(AGENDADO)}) AND o.created_at > ?
     ORDER BY o.created_at DESC LIMIT 1500`
  ).bind(...ids, ...AGENDADO, now() - 21 * DAY).all();
  const aj = await ajustes(env, ids);
  const palabras = t.split(/\s+/).filter((w) => w && !/^\d+$/.test(w));
  const hits = results.filter((o) => {
    const cel = String(o.celular || '').replace(/\D/g, '');
    if (num.length >= 3 && (cel.includes(num) || String(o.number) === num.replace(/^0+/, ''))) return true;
    if (!palabras.length) return false;
    const n = sinTilde(o.nombre);
    return palabras.every((w) => n.includes(w));
  }).slice(0, 12);
  return hits.map((o) => {
    let d = diaEntrega(o.ag_at || o.created_at, aj[o.store_id]);
    if (okDia(o.entrega) && o.entrega > d) d = o.entrega;
    return filaLima(o, byId[o.store_id], { dia_entrega: d, agendado_at: o.ag_at || o.created_at, motivo: o.no_ent || null, recup: o.recup || null, moto_aviso_at: o.moto_aviso_at || null });
  });
}

// Empaque de Lima: cuántos del lote se empacaron (para la pantalla de despacho)
// Pedidos de Lima impresos ese día (por la hora de la etiqueta), sean o no del lote, con su motorizado de ese día
export async function impresasLima(env, stores, dia) {
  const ids = stores.map((s) => s.id);
  if (!ids.length) return [];
  const byId = Object.fromEntries(stores.map((s) => [s.id, s]));
  const ini = Date.parse(`${dia}T00:00:00-05:00`);
  const { results } = await env.DB.prepare(
    `SELECT o.*, (SELECT MIN(e.created_at) FROM order_events e WHERE e.order_id = o.id AND (
        (e.kind = 'estado' AND e.detail LIKE '%→ Confirmado%') OR (e.kind = 'creado' AND e.detail LIKE '%Confirmado%'))) AS ag_at,
       v.moto_id AS v_moto, v.resultado AS v_res, v.nota AS v_nota, m.nombre AS v_moto_nombre
     FROM orders o LEFT JOIN moto_viajes v ON v.order_id = o.id AND v.dia = ? LEFT JOIN motorizados m ON m.id = v.moto_id
     WHERE o.store_id IN (${ph(ids)}) AND o.modo = 'lima' AND o.etiqueta_at >= ? AND o.etiqueta_at < ?
     ORDER BY o.etiqueta_at LIMIT 1000`
  ).bind(dia, ...ids, ini, ini + DAY).all();
  return results.map((o) => {
    const f = filaLima(o, byId[o.store_id], { agendado_at: o.ag_at || o.created_at });
    return {
      order_id: f.order_id, store_id: f.store_id, chat_id: f.chat_id, tienda: f.tienda, number: f.number, nombre: f.nombre, apellido: f.apellido,
      distrito: f.distrito, direccion: f.direccion, referencia: f.referencia, celular: f.celular, pedido: f.pedido, empaque: f.empaque,
      total: f.total, adelanto: f.adelanto, cobrar: f.cobrar,
      desp: o.desp || null, desp_at: o.desp_at || null, desp_nota: o.desp_nota || '', etiqueta_at: o.etiqueta_at,
      agendado_at: o.ag_at || o.created_at, status: o.status, moto_id: o.v_moto || null, moto: o.v_moto_nombre || '', resultado: o.v_res || null, res_nota: o.v_nota || '',
    };
  });
}

export async function empaqueLima(env, stores, dia) {
  const { filas, desde, hasta } = await loteLima(env, stores, dia);
  const vivas = filas.filter((x) => x.status !== 'entregado' || x.moto_id);
  const impresas = await impresasLima(env, stores, dia);
  return {
    dia,
    desde,
    hasta,
    impresas,
    filas: vivas.map(({ order_id, store_id, tienda, number, nombre, apellido, distrito, pedido, empaque, desp, desp_at, desp_nota, etiqueta_at, tipo, status, qr }) => ({ order_id, store_id, tienda, number, nombre, apellido, distrito, pedido, empaque, desp, desp_at, desp_nota, etiqueta_at, tipo, status, qr })),
  };
}

export { fechaHora };


// ↩️ Retornos (29 dic 2026, pedido de Jordan): el motorizado trae los paquetes que no entregó (al día siguiente o a
// los 2 días). Se pasa su QR: queda «no entregado» en el viaje de ese día (con su motivo: no contestó → el bot le
// escribe para reagendar; rechazó → se cierra) y se anota que el paquete volvió al almacén.
export const RETORNO_DESDE = '2026-12-28';
export async function retornoQR(env, stores, { code, motivo, nota }, userId) {
  const qr = limpiarQR(code);
  if (qr.length < 4) return { error: 'Ese código no es de una etiqueta.' };
  const ids = stores.map((s) => s.id);
  if (!ids.length) return { error: 'No tienes tiendas.' };
  const o = await env.DB.prepare(`SELECT * FROM orders WHERE qr = ? AND store_id IN (${ph(ids)})`).bind(qr, ...ids).first();
  if (!o) return { error: `El código ${qr} no es de un pedido de tus tiendas.` };
  const st = stores.find((s) => s.id === o.store_id);
  const pedido = filaLima(o, st);
  if (o.modo !== 'lima') return { pedido, aviso: 'Es de PROVINCIA: no va con motorizado.' };
  const v = await env.DB.prepare('SELECT v.*, m.nombre AS moto FROM moto_viajes v LEFT JOIN motorizados m ON m.id = v.moto_id WHERE v.order_id = ? ORDER BY v.dia DESC, v.id DESC LIMIT 1').bind(o.id).first();
  if (o.retorno_at && (!v || o.retorno_at >= v.created_at)) return { pedido, ya: true, retorno_at: o.retorno_at, moto: v?.moto || null };
  if (o.status === 'entregado') return { pedido, aviso: `Figura ✔ ENTREGADO${v?.moto ? ` por ${v.moto}` : ''}. Si de verdad volvió, revísalo con el motorizado y cámbialo en Motorizados (↺ Deshacer).` };
  const mot = MOTIVOS_NE[motivo] ? motivo : 'no_contesto';
  const yaMarcado = (v && ['no_entregado', 'reprogramado'].includes(v.resultado)) || ['rechazado', 'reprogramado', 'cancelado'].includes(o.status);
  let r = {};
  if (!yaMarcado) {
    r = await marcarResultado(env, stores, { store_id: o.store_id, order_id: o.id, dia: v?.dia || localDay(now(), TZ), estado: mot === 'otro_dia' ? 'reprogramado' : 'no_entregado', motivo: mot, nota }, userId);
    if (r.error) return { pedido, error: r.error };
  }
  const t = now();
  await env.DB.prepare('UPDATE orders SET retorno_at = ?, retorno_by = ?, updated_at = ? WHERE id = ?').bind(t, userId || null, t, o.id).run();
  await addEvent(env, o.id, 'edicion', `↩️ El paquete volvió al almacén (QR)${v?.moto ? ` · lo trajo ${v.moto}` : ''}${yaMarcado ? '' : ` · ${MOTIVOS_NE[mot]}`}`, userId).catch(() => {});
  return { ok: true, pedido, moto: v?.moto || null, dia: v?.dia || null, marcado: !yaMarcado, motivo: yaMarcado ? (v?.nota || 'ya estaba como no entregado') : MOTIVOS_NE[mot], ...r };
}

// Paquetes que salieron, no se entregaron y todavía no volvieron al almacén (por motorizado)
export async function porRetornar(env, stores) {
  const ids = stores.map((s) => s.id);
  if (!ids.length) return [];
  const byId = Object.fromEntries(stores.map((s) => [s.id, s]));
  const { results } = await env.DB.prepare(
    `SELECT o.*, v.dia AS v_dia, v.nota AS v_nota, v.resultado AS v_res, m.nombre AS v_moto, v.moto_id AS v_moto_id
       FROM moto_viajes v JOIN orders o ON o.id = v.order_id LEFT JOIN motorizados m ON m.id = v.moto_id
      WHERE v.store_id IN (${ph(ids)}) AND v.dia >= ? AND v.resultado IN ('no_entregado', 'reprogramado')
        AND o.status != 'entregado' AND (o.retorno_at IS NULL OR o.retorno_at < v.created_at)
        AND NOT EXISTS (SELECT 1 FROM moto_viajes v2 WHERE v2.order_id = v.order_id AND v2.dia > v.dia)
      ORDER BY v.dia, o.id LIMIT 300`
  ).bind(...ids, RETORNO_DESDE).all();
  return results.map((o) => ({ ...filaLima(o, byId[o.store_id]), dia_salio: o.v_dia, moto: o.v_moto || '', moto_id: o.v_moto_id, motivo_txt: o.v_nota || '' }));
}
