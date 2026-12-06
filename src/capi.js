// Compra a Meta (Conversions API para mensajes): al crear un pedido de una clienta que llegó por un anuncio
// de clic a WhatsApp, se avisa a Meta con su ctwa_clid para ver el costo real por venta en el Administrador de anuncios.
import { now, clip } from './util.js';
import { graphCall } from './whatsapp.js';
import { addEvent } from './orders.js';
import { notify } from './bot.js';

const lastJson = (ok, msg) => JSON.stringify({ at: now(), ok, msg: clip(msg, 300) });

// Cada cuenta de WhatsApp tiene un solo «conjunto de datos»: si ya existe, Meta devuelve el mismo
export async function ensureDataset(env, store) {
  if (store.capi_dataset) return store.capi_dataset;
  if (!store.waba_id) throw new Error('Primero conecta el número de WhatsApp de esta tienda.');
  const d = await graphCall(env, store, `${store.waba_id}/dataset`, { method: 'POST' });
  const id = String(d?.id || d?.dataset_id || '');
  if (!id) throw new Error('Meta no devolvió el conjunto de datos.');
  await env.DB.prepare('UPDATE stores SET capi_dataset = ? WHERE id = ?').bind(id, store.id).run();
  store.capi_dataset = id;
  return id;
}

// Se prende sola al conectar el número (un solo botón: «Conectar WhatsApp»).
// capi_auto: 0 = nunca se intentó · 1 = la prendió el sistema (o lo intentó) · 2 = la tocó la persona (se respeta).
export async function autoCapi(env, storeId, { force = false } = {}) {
  const store = await env.DB.prepare('SELECT * FROM stores WHERE id = ?').bind(storeId).first();
  if (!store || store.capi_on || store.capi_auto === 2 || (store.capi_auto && !force)) return { skipped: true, on: !!store?.capi_on };
  if (!store.waba_id || store.status !== 'activo') return { skipped: true, on: false };
  try {
    await ensureDataset(env, store);
    await env.DB.prepare('UPDATE stores SET capi_on = 1, capi_auto = 1, capi_last = ?, rev = rev + 1 WHERE id = ?')
      .bind(lastJson(true, 'Se prendió sola al conectar el número'), store.id).run();
    await backfillPurchases(env, { ...store, capi_on: 1 }).catch(() => null);
    return { ok: true, on: true };
  } catch (e) {
    await env.DB.prepare('UPDATE stores SET capi_auto = 1, capi_last = ? WHERE id = ?').bind(lastJson(false, e.message), store.id).run();
    return { ok: false, on: false, error: e.message };
  }
}

// Paso que se muestra al conectar
export function capiStep(r) {
  if (r?.ok || r?.on) return 'Compra a Meta (anuncios): prendida ✅ — cada venta que llegó por un anuncio se avisa sola a Meta';
  if (r?.error) return `Compra a Meta (anuncios): no se pudo prender sola (${r.error}). Revísala en Configuración → Pedidos.`;
  return null;
}

// Cron diario: tiendas ya conectadas que nunca la tuvieron prendida
export async function autoCapiAll(env) {
  const { results } = await env.DB.prepare(
    "SELECT id FROM stores WHERE capi_on = 0 AND capi_auto = 0 AND status = 'activo' AND waba_id IS NOT NULL LIMIT 50"
  ).all();
  for (const r of results) await autoCapi(env, r.id).catch((e) => console.error('autoCapi', e));
}

// La Compra a Meta sale solo con el pedido AGENDADO (✅ LIMA / ✅ PROVINCIA o pago validado): Meta aprende solo de ventas reales
export const CAPI_AGENDADO = ['confirmado', 'validado', 'en_ruta', 'reprogramado', 'entregado', 'enviado', 'en_camino', 'en_agencia', 'falta_abonar', 'recogido'];

export async function sendPurchase(env, storeIn, order) {
  try {
    const store = await env.DB.prepare('SELECT * FROM stores WHERE id = ?').bind(storeIn.id).first();
    if (!store?.capi_on || !order || order.capi_at || !order.chat_id || !CAPI_AGENDADO.includes(order.status)) return { skipped: true, pendiente: true };
    const chat = await env.DB.prepare('SELECT ctwa_clid, sim FROM chats WHERE id = ?').bind(order.chat_id).first();
    if (!chat || chat.sim) return { skipped: true };
    if (!chat.ctwa_clid) {
      if (['confirmado', 'validado'].includes(order.status)) await addEvent(env, order.id, 'meta', 'No se avisó la Compra a Meta: la clienta no llegó por un anuncio.');
      return { skipped: true };
    }
    try {
      const dataset = await ensureDataset(env, store);
      await graphCall(env, store, `${dataset}/events`, {
        method: 'POST',
        json: {
          data: [{
            event_name: 'Purchase',
            // Hora en que se agendó (Meta acepta hasta 7 días atrás): sirve para mandar pedidos de días anteriores
            event_time: Math.floor(((t) => (now() - t < 6.5 * 86400e3 ? t : now()))(order.status_at || order.created_at || now()) / 1000),
            event_id: `ctw-${store.id}-${order.id}`,
            action_source: 'business_messaging',
            messaging_channel: 'whatsapp',
            user_data: { whatsapp_business_account_id: String(store.waba_id), ctwa_clid: chat.ctwa_clid },
            custom_data: { currency: store.currency || 'PEN', value: Number(order.total) || 0 },
          }],
        },
      });
      await env.DB.prepare('UPDATE orders SET capi_at = ? WHERE id = ?').bind(now(), order.id).run();
      await env.DB.prepare('UPDATE stores SET capi_last = ? WHERE id = ?').bind(lastJson(true, `Pedido #${order.number}`), store.id).run();
      await addEvent(env, order.id, 'meta', `Compra avisada a Meta (${store.currency || 'PEN'} ${Number(order.total) || 0}) con el anuncio de origen.`);
      return { ok: true };
    } catch (e) {
      await env.DB.prepare('UPDATE stores SET capi_last = ? WHERE id = ?').bind(lastJson(false, e.message), store.id).run();
      await addEvent(env, order.id, 'meta', `No se pudo avisar la Compra a Meta: ${e.message}`);
      await notify(env, store.id, { kind: 'error', title: 'La Compra no llegó a Meta', body: `${e.message} Revisa Configuración → Pedidos → Compra a Meta.`, dedupe: true });
      return { ok: false, error: e.message };
    }
  } catch (e) {
    console.error('capi', e);
    return { ok: false, error: e.message };
  }
}

// Al prender la Compra a Meta: manda los pedidos agendados en los últimos 6 días que todavía no se avisaron
export async function backfillPurchases(env, store) {
  const desde = now() - 6 * 86400e3;
  const { results } = await env.DB.prepare(
    `SELECT * FROM orders WHERE store_id = ? AND COALESCE(status_at, created_at) >= ? AND capi_at IS NULL AND chat_id IS NOT NULL
      AND status IN (${CAPI_AGENDADO.map(() => '?').join(',')}) ORDER BY created_at LIMIT 200`
  ).bind(store.id, desde, ...CAPI_AGENDADO).all();
  let enviados = 0;
  let sinAnuncio = 0;
  let error = null;
  for (const o of results) {
    const r = await sendPurchase(env, store, o);
    if (r.ok) enviados++;
    else if (r.skipped) sinAnuncio++;
    else {
      error = r.error;
      break;
    }
  }
  return { revisados: results.length, enviados, sin_anuncio: sinAnuncio, error };
}
