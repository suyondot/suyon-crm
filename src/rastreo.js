// Rastreo de guías Shalom en los pedidos: guarda el estado y avanza el pedido solo (agencia)
import { now, fail } from './util.js';
import { track, trackSummary } from './shalom.js';
import { shpKeyFor, shpCall } from './shalompro.js';
import { provVigente, pagoAntes } from './cobranza.js';
import { getOrder, addEvent } from './orders.js';
import { setOrderStatus, soltarAvisoGuia } from './automations.js';
import { fotoVirtual } from './guias.js';
import { notify } from './bot.js';
import { trackOlva } from './olva.js';

const ORDEN = ['por_pagar', 'validado', 'enviado', 'en_camino', 'en_agencia', 'recogido'];
const SEGUN = { registrado: 'enviado', origen: 'enviado', transito: 'en_camino', destino: 'en_agencia', reparto: 'en_agencia', entregado: 'recogido' };

// Rastreo con Shalom API nueva (shalom-api.lat, clave de la empresa). Sin instanceId = rastreo público (sirve para guías de cualquier cuenta).
const okNro = (o) => /^\d{8,12}$/.test(String(o.guia || '').trim()) && /^[\w]{4}$/.test(String(o.guia_codigo || '').trim());
const KEYS = new Map(); // company_id → { at, k }
async function keyDe(env, companyId) {
  const m = KEYS.get(companyId);
  if (m && now() - m.at < 120e3) return m.k;
  const k = await shpKeyFor(env, companyId).catch(() => null);
  if (k) KEYS.set(companyId, { at: now(), k });
  return k;
}
function deNueva(x) {
  if (!x || x.success === false) return { ok: false, error: String(x?.error || x?.message || 'Shalom no devolvió el estado de esa guía.').slice(0, 300) };
  if (x.search && x.search.success === false) return { ok: false, error: 'Shalom no encuentra esa guía (revisa el nro. de orden y el código).' };
  const st = x.statuses?.data;
  if (!st) return { ok: false, error: 'Shalom no devolvió el estado de esa guía.' };
  const summary = trackSummary({ status: st });
  if (summary && /devuelto/i.test(x.statuses?.message || '')) summary.estado = 'Devuelto';
  return { ok: !!summary, summary, error: summary ? null : 'Shalom no devolvió el estado de esa guía.' };
}
async function rastrearUna(env, store, order) {
  // Olva: su página pública de rastreo (no necesita clave)
  if (order.courier === 'olva') return trackOlva(env, order.guia, order.enviado_at || order.status_at);
  const k = store?.company_id ? await keyDe(env, store.company_id) : null;
  if (k) {
    if (!okNro(order)) return { ok: false, error: 'El nro. de orden debe tener de 8 a 12 números y el código 4 letras o números.' };
    const r = await shpCall(env, k.key, 'POST', '/track', { orderNumber: String(order.guia).trim(), orderCode: String(order.guia_codigo).trim().toUpperCase() });
    if (!r.ok) return { ok: false, error: String(r.data?.message || r.data?.error || `Error ${r.status}`).slice(0, 300) };
    return deNueva(r.data);
  }
  if (!env.SHALOM_API_KEY) fail(400, 'Conecta tu clave de Shalom API en Configuración → Shalom Pro para rastrear guías.');
  return track(env, order.guia, order.guia_codigo);
}

export async function trackOrder(env, store, order, userId = null) {
  if (!order.guia || (!order.guia_codigo && order.courier !== 'olva')) fail(400, 'Pon el número de orden y el código del ticket de Shalom.');
  return aplicar(env, store, order, await rastrearUna(env, store, order), userId);
}

async function aplicar(env, store, order, t, userId = null) {
  const t0 = now();
  if (!t.ok || !t.summary) {
    // Shalom no encuentra la guía (número o código mal leídos de la foto): queda marcada para que se vea y se arregle
    const noExiste = /no encuentra/i.test(t.error || '');
    await env.DB.prepare(`UPDATE orders SET guia_at = ?${noExiste ? ", guia_estado = '⚠️ Shalom no encuentra la guía'" : ''} WHERE id = ?`).bind(t0, order.id).run();
    if (noExiste && order.guia_estado !== '⚠️ Shalom no encuentra la guía') {
      await addEvent(env, order.id, 'rastreo', `⚠️ Shalom no encuentra la guía ${order.guia} · código ${order.guia_codigo || '—'}: revisa el número y el código (puede estar mal leído de la foto).`, userId);
    }
    return { ok: false, error: t.error || 'Shalom no devolvió el estado de esa guía.', summary: null, order };
  }
  const label = t.summary.demora ? `${t.summary.estado} · ${t.summary.demora}` : t.summary.estado;
  await env.DB.prepare('UPDATE orders SET guia_estado = ?, guia_at = ?, updated_at = ? WHERE id = ?').bind(label, t0, t0, order.id).run();
  if (label !== order.guia_estado) await addEvent(env, order.id, 'rastreo', `Shalom: ${label}${t.summary.fecha ? ` (${t.summary.fecha})` : ''}`, userId);
  let cur = await getOrder(env, order.id);
  // Guía creada desde Control Total: cuando Shalom ya recibió el paquete, recién sale «Guía enviada» con su guía virtual
  // (14 dic) OJO: Shalom marca «En agencia de origen» apenas se CREA la guía (con la hora de creación), no cuando se deja el
  // paquete → el aviso salía al toque. Ahora espera a «En tránsito» (el paquete ya salió) o a que suban la foto de la guía impresa.
  if (cur.aviso_espera && ['transito', 'destino', 'reparto', 'entregado'].includes(t.summary.key)) {
    await fotoVirtual(env, store, cur).catch((e) => console.error('guia virtual', e));
    cur = await getOrder(env, order.id);
    if (await soltarAvisoGuia(env, store, cur)) await addEvent(env, cur.id, 'mensaje', 'Shalom recibió el paquete: sale el aviso «Guía enviada» con su guía virtual', userId);
  }
  // Solo avanza (nunca retrocede) y nunca salta la validación del adelanto
  const to = SEGUN[t.summary.key];
  if (cur.modo === 'agencia' && to && ['validado', 'enviado', 'en_camino', 'en_agencia'].includes(cur.status) && ORDEN.indexOf(to) > ORDEN.indexOf(cur.status)) {
    cur = await setOrderStatus(env, store, cur, to, userId, 'según el rastreo de Shalom');
    // Aviso en el celular del equipo: llegó a la agencia o ya recogió
    if (to === 'en_agencia' || to === 'recogido') {
      const saldo = Math.max(0, (cur.total || 0) - (cur.adelanto || 0));
      const lugar = cur.sede || cur.ciudad || '';
      await notify(env, store.id, {
        kind: 'aviso', chatId: cur.chat_id || null,
        title: to === 'en_agencia' ? `📦 Llegó a la agencia: ${cur.nombre || `pedido #${cur.number}`}` : `✅ Ya recogió: ${cur.nombre || `pedido #${cur.number}`}`,
        body: to === 'en_agencia' ? [lugar, saldo ? `por cobrar S/${saldo}` : 'ya pagó todo', cur.guia_codigo && `código ${cur.guia_codigo}`].filter(Boolean).join(' · ') : [lugar, `pedido #${cur.number}`].filter(Boolean).join(' · '),
      }).catch(() => {});
    }
    // Ya había mandado la captura del pago mientras venía en camino: ahora que llegó, sale el 🔑 para que le pasen la clave
    if (to === 'en_agencia' && cur.chat_id && (await pagoAntes(env, cur))) {
      const ch = await env.DB.prepare('SELECT clave_dada_at FROM chats WHERE id = ?').bind(cur.chat_id).first();
      if (!(ch?.clave_dada_at > (cur.enviado_at || cur.status_at || 0))) {
        const t1 = Date.now();
        await env.DB.prepare('UPDATE chats SET clave_at = ?, unread = MAX(unread, 1), updated_at = ? WHERE id = ?').bind(t1, t1, cur.chat_id).run();
        await addEvent(env, cur.id, 'nota', '🔑 Llegó a la agencia y ya había mandado su pago · pásale la clave', userId);
        await notify(env, store.id, {
          kind: 'asesora', chatId: cur.chat_id, dedupe: true,
          title: `🔑 ${cur.nombre || 'Una clienta'} ya pagó y su pedido llegó (pedido #${cur.number})`,
          body: `Revisa el pago y pásale la clave. Pedido en ${cur.sede || 'su agencia'}.`,
        }).catch(() => {});
      }
    }
  }
  await env.DB.prepare('UPDATE stores SET rev = rev + 1 WHERE id = ?').bind(store.id).run();
  return { ok: true, summary: t.summary, order: cur };
}

// Cron: revisa cada 2 horas las guías de pedidos que siguen en camino
export async function trackDue(env) {
  const { results } = await env.DB.prepare(
    `SELECT o.*, s.company_id AS _co FROM orders o JOIN stores s ON s.id = o.store_id
     WHERE o.guia IS NOT NULL AND o.guia_codigo IS NOT NULL AND COALESCE(o.courier, 'shalom') != 'olva' AND o.modo = 'agencia' AND o.status IN ('validado', 'enviado', 'en_camino', 'en_agencia') AND ${provVigente('o')}
     AND (o.guia_at IS NULL OR o.guia_at < ? OR (o.status IN ('enviado', 'en_camino') AND o.guia_at < ?) OR (o.aviso_espera = 1 AND o.guia_at < ?)) ORDER BY COALESCE(o.guia_at, 0) LIMIT 100`
  ).bind(now() - 2 * 3600e3, now() - 3600e3, now() - 20 * 60e3).all().catch(() => ({ results: [] }));
  const stores = new Map();
  const storeDe = async (id) => {
    if (!stores.has(id)) stores.set(id, await env.DB.prepare('SELECT * FROM stores WHERE id = ?').bind(id).first());
    return stores.get(id);
  };
  // Agrupar por clave de Shalom API (de la empresa o de su grupo) → lotes de 50 = 1 operación cada uno
  const grupos = new Map();
  const viejas = [];
  for (const o of results) {
    const k = await keyDe(env, o._co);
    if (!k) {
      viejas.push(o);
      continue;
    }
    if (!okNro(o)) {
      await env.DB.prepare('UPDATE orders SET guia_at = ? WHERE id = ?').bind(now(), o.id).run();
      continue;
    }
    if (!grupos.has(k.key)) grupos.set(k.key, []);
    grupos.get(k.key).push(o);
  }
  for (const [key, lista] of grupos) {
    for (let i = 0; i < lista.length; i += 50) {
      const lote = lista.slice(i, i + 50);
      const r = await shpCall(env, key, 'POST', '/track/batch', { orders: lote.map((o) => ({ orderNumber: String(o.guia).trim(), orderCode: String(o.guia_codigo).trim().toUpperCase() })) });
      const arr = Array.isArray(r.data) ? r.data : Array.isArray(r.data?.results) ? r.data.results : null;
      if (!r.ok || !arr) {
        console.error('rastreo lote', r.status, JSON.stringify(r.data).slice(0, 200));
        continue;
      }
      for (let j = 0; j < lote.length; j++) {
        const o = lote[j];
        const x = arr.find((y) => String(y?.orderNumber) === String(o.guia).trim()) || arr[j];
        try {
          const st = await storeDe(o.store_id);
          if (st) await aplicar(env, st, o, deNueva(x));
        } catch (e) {
          console.error('rastreo', o.id, e);
        }
      }
    }
  }
  // Olva: su página de rastreo, de a una (hasta 30 por vuelta)
  const { results: olvas } = await env.DB.prepare(
    `SELECT o.* FROM orders o
     WHERE o.guia IS NOT NULL AND o.courier = 'olva' AND o.modo = 'agencia' AND o.status IN ('validado', 'enviado', 'en_camino', 'en_agencia') AND ${provVigente('o')}
     AND (o.guia_at IS NULL OR o.guia_at < ?) ORDER BY COALESCE(o.guia_at, 0) LIMIT 10`
  ).bind(now() - 2 * 3600e3).all().catch(() => ({ results: [] }));
  // Olva corta si se le pide mucho seguido («Se excedió el límite de consultas»): de a 10 por vuelta, con pausa, y si
  // corta se deja para la siguiente vuelta (16 dic)
  for (const o of olvas) {
    try {
      const st = await storeDe(o.store_id);
      const t = await trackOlva(env, o.guia, o.enviado_at || o.status_at);
      if (!t.ok && /l[ií]mite|autenticaci/i.test(t.error || '')) break;
      if (st) await aplicar(env, st, o, t);
      if (!env.TEST_MODE) await new Promise((r) => setTimeout(r, 1500));
    } catch (e) {
      console.error('rastreo olva', o.id, e);
    }
  }
  // Empresas sin Shalom API nueva: la API vieja (si su clave sigue viva), de a pocas
  if (env.SHALOM_API_KEY) {
    for (const o of viejas.slice(0, 8)) {
      try {
        const st = await storeDe(o.store_id);
        if (st) await trackOrder(env, st, o);
      } catch (e) {
        console.error('rastreo', o.id, e);
      }
    }
  }
}

/* ---------- Guías que Shalom no encuentra (15 dic 2026) ----------
   Casi siempre el número o el código se leyeron mal de la foto. Se prueban variantes parecidas en lotes de 50
   (1 operación cada lote): letras que se confunden (O/0, I/1, S/5, B/8, Z/2, G/6, D/0, Q/0) y, si el número tiene
   un dígito de menos o de más, cada dígito puesto o quitado. La primera que Shalom reconoce se guarda. */
const PARECIDAS = { O: ['0', 'Q', 'D'], 0: ['O', 'D', 'Q'], Q: ['O', '0'], D: ['0', 'O'], I: ['1', 'L'], 1: ['I', 'L', '7'], L: ['1', 'I'], 7: ['1', 'T'], T: ['7'], S: ['5'], 5: ['S'], B: ['8'], 8: ['B', '3'], 3: ['8'], Z: ['2'], 2: ['Z'], G: ['6'], 6: ['G'], U: ['V'], V: ['U'], M: ['N'], N: ['M'], W: ['V'] };
function variantesCodigo(cod) {
  const c = String(cod || '').trim().toUpperCase();
  const out = new Set([c]);
  for (let i = 0; i < c.length; i++) for (const r of PARECIDAS[c[i]] || []) out.add(c.slice(0, i) + r + c.slice(i + 1));
  return [...out].filter((x) => /^[A-Z0-9]{4}$/.test(x));
}
function variantesNumero(nro) {
  const n = String(nro || '').replace(/\D/g, '');
  const out = new Set([n]);
  if (n.length === 8) for (let i = 1; i <= 8; i++) for (let d = 0; d <= 9; d++) out.add(n.slice(0, i) + d + n.slice(i));
  if (n.length === 10) for (let i = 1; i < 10; i++) out.add(n.slice(0, i) + n.slice(i + 1));
  // 9 dígitos: lo más común es el último mal leído (8→6, 0→6, 8→3…); se prueba cualquier dígito en las últimas posiciones
  if (n.length === 9) {
    for (let d = 0; d <= 9; d++) out.add(n.slice(0, 8) + d);
    for (let i = 3; i < 8; i++) for (let d = 0; d <= 9; d++) out.add(n.slice(0, i) + d + n.slice(i + 1));
  }
  return [...out].filter((x) => /^\d{8,12}$/.test(x));
}
export async function repararGuia(env, store, order, userId = null) {
  if ((order.courier || 'shalom') === 'olva' || !order.guia) return { ok: false, error: 'Solo guías de Shalom.' };
  const k = store?.company_id ? await keyDe(env, store.company_id) : null;
  if (!k) return { ok: false, error: 'Falta la clave de Shalom API.' };
  const nums = variantesNumero(order.guia);
  const cods = order.guia_codigo ? variantesCodigo(order.guia_codigo) : [];
  if (!cods.length) return { ok: false, error: 'La guía no tiene código.' };
  // Primero el número tal cual con los códigos parecidos, luego los números parecidos con el código tal cual, luego los dos
  const pares = [];
  const seen = new Set();
  const add = (n, c) => {
    const key = n + '|' + c;
    if (!seen.has(key)) seen.add(key) && pares.push({ orderNumber: n, orderCode: c });
  };
  for (const c of cods) add(nums[0], c);
  for (const n of nums) add(n, cods[0]);
  for (const n of nums.slice(1)) for (const c of cods.slice(1)) if (pares.length < 400) add(n, c);
  for (let i = 0; i < pares.length; i += 50) {
    const lote = pares.slice(i, i + 50);
    const r = await shpCall(env, k.key, 'POST', '/track/batch', { orders: lote });
    const arr = Array.isArray(r.data) ? r.data : Array.isArray(r.data?.results) ? r.data.results : null;
    if (!r.ok || !arr) continue;
    for (let j = 0; j < lote.length; j++) {
      const x = arr.find((y) => String(y?.orderNumber) === lote[j].orderNumber && String(y?.orderCode || lote[j].orderCode).toUpperCase() === lote[j].orderCode) || arr[j];
      const t = deNueva(x);
      if (!t.ok) continue;
      const p = lote[j];
      if (p.orderNumber === String(order.guia).trim() && p.orderCode === String(order.guia_codigo).trim().toUpperCase()) return aplicar(env, store, order, t, userId);
      await env.DB.prepare('UPDATE orders SET guia = ?, guia_codigo = ?, guia_estado = NULL, updated_at = ? WHERE id = ?').bind(p.orderNumber, p.orderCode, now(), order.id).run();
      await addEvent(env, order.id, 'rastreo', `🔧 Guía corregida: ${order.guia} · ${order.guia_codigo} → ${p.orderNumber} · ${p.orderCode} (Shalom ya la encuentra)`, userId);
      const res = await aplicar(env, store, { ...order, guia: p.orderNumber, guia_codigo: p.orderCode, guia_estado: null }, t, userId);
      return { ...res, corregida: { antes: [order.guia, order.guia_codigo], ahora: [p.orderNumber, p.orderCode] } };
    }
  }
  return { ok: false, error: `Probé ${pares.length} combinaciones parecidas y Shalom no encuentra ninguna. Revisa la foto de la guía.`, probadas: pares.length };
}

// (17 dic 2026) Guías creadas por Control Total que Shalom YA recibió: la guía sale de «pendientes» de la cuenta de
// Shalom Pro apenas el paquete se deja en la agencia, aunque el rastreo siga diciendo «En agencia de origen» (pasa a
// «En tránsito» recién cuando el paquete sale de Lima, a veces al día siguiente). Así el aviso «Guía enviada» sale el
// mismo día que se dejó el paquete. 1 operación de Shalom API por cuenta por vuelta.
export async function recibidasPorShalom(env, { soloIds = null } = {}) {
  const { shpInstanceFor } = await import('./shalompro.js');
  const t = now();
  const { results } = await env.DB.prepare(
    `SELECT o.*, s.company_id AS cid FROM orders o JOIN stores s ON s.id = o.store_id
     WHERE o.aviso_espera = 1 AND o.guia_ose IS NOT NULL AND o.modo = 'agencia' AND o.status IN ('enviado', 'en_camino')
       AND o.enviado_at > ? AND o.enviado_at < ? AND COALESCE(o.guia_estado, '') NOT LIKE '⚠️%' LIMIT 400`
  ).bind(t - 12 * 864e5, t - 20 * 60e3).all();
  const lista = soloIds ? results.filter((o) => soloIds.includes(o.id)) : results;
  if (!lista.length) return { revisadas: 0, recibidas: 0 };
  // Agrupa por cuenta de Shalom Pro
  const grupos = new Map();
  for (const o of lista) {
    const inst = await shpInstanceFor(env, o.cid).catch(() => null);
    if (!inst) continue;
    const k = inst.instanceId;
    if (!grupos.has(k)) grupos.set(k, { inst, orders: [] });
    grupos.get(k).orders.push(o);
  }
  let recibidas = 0;
  const detalle = [];
  for (const { inst, orders } of grupos.values()) {
    const min = Math.min(...orders.map((o) => o.enviado_at));
    const desde = new Date(min - 5 * 3600e3 - 864e5).toISOString().slice(0, 10);
    const r = await shpCall(env, inst.key, 'POST', '/account/pending-shipments', { instanceId: inst.instanceId, desde, solo_guias: true });
    if (!r.ok) {
      console.error('pendientes shalom', r.status, JSON.stringify(r.data).slice(0, 200));
      continue;
    }
    const d = r.data?.data || r.data || {};
    if (d.truncado) continue; // lista incompleta: mejor no adivinar
    const arr = Array.isArray(d.guias) ? d.guias : Object.values(d).filter((x) => x && typeof x === 'object');
    if (!arr.length && !Array.isArray(d.guias)) continue; // formato desconocido
    const pend = new Set(arr.map((x) => String(x.guia || x.service_order_guia_empresarial || '')).filter(Boolean));
    for (const o of orders) {
      if (pend.has(String(o.guia))) continue;
      const store = await env.DB.prepare('SELECT * FROM stores WHERE id = ?').bind(o.store_id).first();
      if (!store) continue;
      await fotoVirtual(env, store, o).catch((e) => console.error('guia virtual', e));
      const cur = await getOrder(env, o.id);
      if (await soltarAvisoGuia(env, store, cur)) {
        recibidas++;
        detalle.push({ id: o.id, n: o.number, nombre: o.nombre });
        await addEvent(env, o.id, 'mensaje', 'Shalom ya recibió el paquete (la guía salió de pendientes): sale el aviso «Guía enviada» con su guía virtual');
      }
    }
  }
  return { revisadas: lista.length, recibidas, detalle };
}
