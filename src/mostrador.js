// Guías hechas a mano en el mostrador de Shalom (17 dic 2026, pedido de Jordan).
// El equipo a veces registra la guía en el mostrador en vez de crearla con Control Total. Esas guías salen en la
// cuenta de Shalom Pro (lista «en camino»), con el DNI y el celular de quien recibe. El sistema las busca solo,
// las junta con su pedido (DNI o celular, un solo pedido) y le manda a la clienta su guía virtual (ticket oficial).
// Si el pedido ya tenía otra guía creada por Control Total que Shalom no recibió, la cambia y avisa para anular la vieja.
import { now, windowOpen, titulo, localParts } from './util.js';
import { addEvent, getOrder } from './orders.js';
import { notify } from './bot.js';

const dig = (s) => String(s || '').replace(/\D/g, '');
const docKey = (s) => dig(s).replace(/^0+/, '');

// Pone la guía del mostrador en el pedido, baja su guía virtual y se la manda (o la deja en fila)
export async function ponerGuiaMostrador(env, store, o0, { guia, codigo, ose, emitida }) {
  const db = env.DB;
  const { setOrderStatus, queueAuto } = await import('./automations.js');
  const { fotoVirtual, mandarFotoGuia } = await import('./guias.js');
  const t = Date.parse(String(emitida || '').replace(' ', 'T') + '-05:00') || now();
  const antes = o0.guia && o0.guia !== guia ? o0.guia : null;
  await db.prepare(`UPDATE orders SET guia = ?, guia_codigo = ?, guia_ose = ?, guia_qr = NULL, guia_estado = NULL, guia_foto = NULL, guia_foto_at = NULL,
      aviso_espera = NULL, guia_error = NULL, courier = 'shalom', enviado_at = ?, updated_at = ? WHERE id = ?`)
    .bind(guia, codigo || null, ose ? String(ose) : null, t, now(), o0.id).run();
  // si había un aviso «Guía enviada» en fila con la guía vieja, se cancela (sale el nuevo)
  await db.prepare("UPDATE order_jobs SET canceled_at = ? WHERE order_id = ? AND kind = 'auto:enviado' AND done_at IS NULL AND canceled_at IS NULL").bind(now(), o0.id).run();
  await addEvent(env, o0.id, 'edicion', `Guía hecha a mano en el mostrador de Shalom: orden ${guia}${codigo ? ` · código ${codigo}` : ''}${antes ? ` · reemplaza a la guía ${antes} (no se usó)` : ''}`);
  let o = await getOrder(env, o0.id);
  if (['validado', 'por_pagar'].includes(o.status)) o = await setOrderStatus(env, store, o, 'enviado', null, 'guía hecha en el mostrador');
  const foto = await fotoVirtual(env, store, o).catch(() => null);
  o = await getOrder(env, o0.id);
  let envio = 'en fila';
  const chat = o.chat_id ? await db.prepare('SELECT * FROM chats WHERE id = ?').bind(o.chat_id).first() : null;
  // Si ya le había llegado la guía vieja, se le dice que esta es la buena
  const yaAvisada = antes && (await db.prepare("SELECT 1 FROM order_jobs WHERE order_id = ? AND kind = 'auto:enviado' AND done_at IS NOT NULL LIMIT 1").bind(o.id).first());
  if (yaAvisada && chat && windowOpen(chat) && o.guia_foto) {
    const n = titulo(String(o.nombre || chat.name || '').trim().split(/\s+/)[0] || '');
    const cap = `Hola${n ? ` ${n}` : ''} 😊 Te mando tu guía correcta de Shalom 📦\nLa que te llegó antes no se usó: esta es la que vale para tu pedido #${o.number} 🙌 Apenas llegue a tu agencia te aviso por aquí.`;
    await mandarFotoGuia(env, store, chat, o, cap, { auto: 'guia_corregida' });
    envio = 'guía correcta mandada';
  } else await queueAuto(env, store, o, 'enviado');
  const { trackOrder } = await import('./rastreo.js');
  await trackOrder(env, store, o).catch(() => {});
  return { foto: !!foto, envio, antes, ventana: chat ? windowOpen(chat) : null };
}

// Revisa la lista «en camino» de cada cuenta de Shalom Pro y junta las guías hechas a mano con su pedido
export async function mostradorAuto(env, { dias = 2, paginas = 6, dry = false } = {}) {
  const db = env.DB;
  const { shpCall, shpInstanceFor, grupoDe } = await import('./shalompro.js');
  const vistasRow = await db.prepare("SELECT value FROM platform_settings WHERE key = 'mostrador_vistas'").first();
  let vistas = [];
  try { vistas = JSON.parse(vistasRow?.value || '[]'); } catch {}
  const vistasSet = new Set(vistas);
  // Empresas con cuenta de Shalom Pro (una sola vez por cuenta)
  const { results: cos } = await db.prepare("SELECT id FROM companies WHERE shp_instance IS NOT NULL AND shp_key_enc IS NOT NULL").all();
  const hechas = new Set();
  const out = { revisadas: 0, puestas: [], dobles: [], sin_pedido: 0 };
  const limite = Date.now() - dias * 864e5;
  for (const co of cos) {
    const inst = await shpInstanceFor(env, co.id).catch(() => null);
    if (!inst || hechas.has(inst.instanceId)) continue;
    hechas.add(inst.instanceId);
    const grupo = (await grupoDe(env, co.id)).length ? await grupoDe(env, co.id) : [co.id];
    const { results: tiendas } = await db.prepare(`SELECT * FROM stores WHERE company_id IN (${grupo.map(() => '?').join(',')}) AND COALESCE(ia_ajena, 0) = 0`).bind(...grupo).all();
    if (!tiendas.length) continue;
    const ids = tiendas.map((s) => s.id);
    // Guías nuevas de la cuenta (la lista viene de la más nueva a la más vieja)
    const items = [];
    for (let p = 1; p <= paginas; p++) {
      const r = await shpCall(env, inst.key, 'GET', `/account/tracking-list?instanceId=${encodeURIComponent(inst.instanceId)}&page=${p}`);
      if (!r.ok) break;
      const arr = r.data?.data?.items || [];
      items.push(...arr);
      const viejo = arr.some((x) => Date.parse(String(x.shippingDate || '').replace(' ', 'T') + '-05:00') < limite);
      const last = Number(r.data?.data?.meta?.last_page) || 1;
      if (viejo || p >= last || !arr.length) break;
    }
    const nuevas = items.filter((x) => {
      const g = String(x.guideNumber || '');
      const t = Date.parse(String(x.shippingDate || '').replace(' ', 'T') + '-05:00');
      return g && !vistasSet.has(g) && t >= limite;
    });
    if (!nuevas.length) continue;
    // ¿cuáles ya están en algún pedido?
    const gs = nuevas.map((x) => String(x.guideNumber));
    const yaSet = new Set();
    for (let i = 0; i < gs.length; i += 80) {
      const part = gs.slice(i, i + 80);
      const { results: ya } = await db.prepare(`SELECT guia FROM orders WHERE guia IN (${part.map(() => '?').join(',')})`).bind(...part).all();
      for (const x of ya) yaSet.add(x.guia);
      // Guías terrestres que se anularon al pasarlas a aéreo: no se vuelven a poner en su pedido
      const { results: an } = await db.prepare(`SELECT guia_anulada FROM orders WHERE guia_anulada IN (${part.map(() => '?').join(',')})`).bind(...part).all();
      for (const x of an) yaSet.add(x.guia_anulada);
    }
    // Pedidos de provincia que pueden ser de estas guías (20 días)
    const { results: peds } = await db.prepare(
      `SELECT * FROM orders WHERE store_id IN (${ids.map(() => '?').join(',')}) AND modo = 'agencia' AND status IN ('validado', 'enviado', 'en_camino')
       AND created_at > ?`
    ).bind(...ids, Date.now() - 20 * 864e5).all();
    for (const x of nuevas) {
      const g = String(x.guideNumber);
      vistasSet.add(g);
      vistas.push(g);
      if (yaSet.has(g)) continue;
      out.revisadas++;
      const doc = docKey(x.receiver?.document);
      const cel = dig(x.receiver?.phone).slice(-9);
      // Por DNI; el celular solo si la guía no trae documento (para no juntarla con otra clienta)
      const cand = doc ? peds.filter((o) => docKey(o.dni) === doc) : cel.length === 9 ? peds.filter((o) => dig(o.celular).slice(-9) === cel) : [];
      if (cand.length !== 1) { out.sin_pedido++; continue; }
      const o = cand[0];
      const store = tiendas.find((s) => s.id === o.store_id);
      const quien = titulo(o.nombre || '') || `pedido #${o.number}`;
      // Ya tiene otra guía: ¿es una virtual de Control Total que Shalom no recibió (se reemplaza) o ya está en camino (doble)?
      if (o.guia) {
        const virtualSinUsar = o.guia_ose && (o.aviso_espera || /origen/i.test(o.guia_estado || '') || !o.guia_estado);
        if (!virtualSinUsar) {
          out.dobles.push({ n: o.number, tienda: store.name, nombre: o.nombre, guia: g, antes: o.guia });
          if (dry) continue;
          await addEvent(env, o.id, 'nota', `⚠️ Hay otra guía a su nombre hecha en el mostrador (${g}${x.code ? ` · ${x.code}` : ''}) y su guía ${o.guia} ya está en camino: revisa si se mandó dos veces`);
          await notify(env, store.id, { kind: 'aviso', chatId: o.chat_id, dedupe: true, title: `⚠️ ${quien} tiene dos guías de Shalom (pedido #${o.number})`, body: `Su guía ${o.guia} ya está en camino y en el mostrador se hizo otra (${g}). Revisa si su pedido salió dos veces.` }).catch(() => {});
          continue;
        }
      }
      if (dry) { out.puestas.push({ n: o.number, tienda: store.name, nombre: o.nombre, guia: g, antes: o.guia || null, prueba: true }); continue; }
      const res = await ponerGuiaMostrador(env, store, o, { guia: g, codigo: String(x.code || '').toUpperCase(), ose: x.serviceOrderIdEmpresarial || x.id, emitida: x.shippingDate });
      out.puestas.push({ n: o.number, tienda: store.name, guia: g, antes: res.antes, envio: res.envio });
      if (res.antes) {
        await notify(env, store.id, {
          kind: 'aviso', chatId: o.chat_id, dedupe: true,
          title: `🔁 ${quien}: su guía se hizo en el mostrador (pedido #${o.number})`,
          body: `Ya le puse la guía ${g} y le mandé su guía virtual. La guía ${res.antes} que creó Control Total no se usó: anúlala en Shalom Pro.`,
        }).catch(() => {});
      }
    }
  }
  if (dry) return out;
  vistas = vistas.slice(-3000);
  await db.prepare("INSERT INTO platform_settings (key, value, updated_at) VALUES ('mostrador_vistas', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").bind(JSON.stringify(vistas), now()).run();
  return out;
}

// 9 p. m. (pedido de Jordan): guías creadas por Control Total cuyo paquete Shalom todavía no recibe → aviso al equipo
export async function noDejadas(env) {
  const db = env.DB;
  const t = now();
  const { results } = await db.prepare(
    `SELECT o.id, o.number, o.nombre, o.sede, o.store_id, o.chat_id, o.enviado_at, o.guia, o.guia_codigo FROM orders o
     WHERE o.aviso_espera = 1 AND o.guia_ose IS NOT NULL AND o.modo = 'agencia' AND o.status IN ('enviado', 'en_camino')
       AND o.enviado_at > ? AND o.enviado_at < ? ORDER BY o.enviado_at`
  ).bind(t - 12 * 864e5, t - 30 * 60e3).all();
  const porTienda = new Map();
  for (const o of results) {
    if (!porTienda.has(o.store_id)) porTienda.set(o.store_id, []);
    porTienda.get(o.store_id).push(o);
  }
  const dia = (x) => new Date(x).toLocaleDateString('es-PE', { timeZone: 'America/Lima', weekday: 'short', day: 'numeric', month: 'short' });
  for (const [sid, lista] of porTienda) {
    const body = lista.slice(0, 15).map((o) => `#${o.number} ${titulo(o.nombre || '')} · ${titulo(String(o.sede || '').split(/—|\(/)[0].trim())} · guía ${o.guia_codigo || o.guia} (registrada ${dia(o.enviado_at)})`).join('\n')
      + (lista.length > 15 ? `\n… y ${lista.length - 15} más` : '');
    await notify(env, sid, { kind: 'aviso', title: `📦 ${lista.length} paquete${lista.length === 1 ? '' : 's'} registrado${lista.length === 1 ? '' : 's'} que Shalom no recibió`, body: `Búscalos en el almacén y llévalos con esa misma guía (no crees otra):\n${body}` }).catch(() => {});
  }
  return { total: results.length, tiendas: porTienda.size };
}

// ¿Toca revisar ahora? De 5 a 9 p. m. cada 5 minutos (cuando el equipo deja los paquetes), el resto cada 20.
export function tocaRevisar(t, min) {
  const h = localParts(t, 'America/Lima').h;
  return h >= 17 && h < 22 ? min % 5 === 0 : min % 20 === 5;
}
// Las guías del mostrador: de 8 a. m. a 10 p. m. (en el mismo ritmo)
export const tocaMostrador = (t, min) => { const h = localParts(t, 'America/Lima').h; return h >= 8 && h < 22 && tocaRevisar(t, min); };
// Aviso de las 9 p. m., una vez al día
export async function tocaNoDejadas(env, t) {
  const p = localParts(t, 'America/Lima');
  if (p.h !== 21) return false;
  const hoy = `${p.y}-${p.mo}-${p.d}`;
  const r = await env.DB.prepare("SELECT value FROM platform_settings WHERE key = 'no_dejadas_dia'").first();
  if (r?.value === hoy) return false;
  await env.DB.prepare("INSERT INTO platform_settings (key, value, updated_at) VALUES ('no_dejadas_dia', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").bind(hoy, t).run();
  return true;
}
