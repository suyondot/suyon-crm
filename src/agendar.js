// Agendar un chat: crea el pedido con su último formulario (o pasa a Confirmado/Validado el que dejó la IA)
import { now, windowOpen, localParts, localDay, clip } from './util.js';
import { draftFromChat, insertOrder, varsFromForm, cfgOf, priceFor, cfgForChat, avisoCantidad, pedidoAbierto, shape, itemsFromVars, storeColors, cantidadNoCuadra, units, itemsText, addEvent, mandaFormLima, distritoDeForm } from './orders.js';
import { completarCintura } from './cintura.js';
import { zonaDeTexto, SIN_SALIR } from './revisar-agendar.js';
import { sendText } from './whatsapp.js';
import { entregaDia, loadSettings, sedeValida } from './bot.js';
import { entregaAdd, provinciaAdd, textoDia, espDe } from './dias-esp.js';
import { onOrderCreated, setOrderStatus, aLaHora } from './automations.js';
import { diaTexto } from './fecha.js';
import { ajustes, diaEntrega } from './motorizados.js';

// Lo que completó la asesora en la ventanita de ✅ PROVINCIA (DNI, nombre, agencia…) manda sobre el formulario
export function aplicarFix(v) {
  const x = v.__fix;
  if (!x || typeof x !== 'object') return v;
  for (const k of ['nombre', 'dni', 'celular', 'sede_shalom', 'courier']) if (x[k]) v[k] = x[k];
  return v;
}

// Lo completado a mano ya quedó en el pedido: se borra del chat para que no se use en una compra futura
async function limpiarFix(env, chatId) {
  const ch = await env.DB.prepare('SELECT bot_vars FROM chats WHERE id = ?').bind(chatId).first();
  let v = {};
  try {
    v = JSON.parse(ch?.bot_vars || '{}') || {};
  } catch {}
  if (!v.__fix) return;
  delete v.__fix;
  await env.DB.prepare('UPDATE chats SET bot_vars = ? WHERE id = ?').bind(JSON.stringify(v), chatId).run();
}

// Último formulario, si es de Lima: mandado DESPUÉS de crear el pedido (la clienta cambió de destino) o el mismo del pedido,
// que quedó mal guardado como agencia (mandaFormLima)
async function formLimaDe(env, chatId, o, cfg) {
  const f = await env.DB.prepare("SELECT body, created_at FROM messages WHERE chat_id = ? AND direction = 'out' AND body LIKE '%Pedido:%' AND (body LIKE '%Cantidad%' OR body LIKE '%Monto total%') ORDER BY id DESC LIMIT 1").bind(chatId).first();
  if (!f?.body) return null;
  const nuevo = f.created_at > o.created_at;
  if (nuevo && zonaDeTexto(f.body, cfg) === 'lima') return { body: f.body, nuevo };
  return mandaFormLima(o, f, cfg) ? { body: f.body, nuevo } : null;
}

// (21 dic, pedido de Jordan) Si la clienta pidió su pedido para otro día (el bot lo guardó en fecha_entrega), el pedido
// queda para ESE día aunque la asesora lo agende sin leer: sale en las etiquetas, el empaque y la hoja de ese día.
// Devuelve también «para» (el día) para avisarle a la asesora.
// forzar = la asesora tocó «Es de Lima: agendar en Lima» en la ventanita
export async function pedidoAlAgendar(env, store, chatId, zona, userId, { forzar = false } = {}) {
  const r = await pedidoAlAgendar0(env, store, chatId, zona, userId, forzar);
  // Pedido que ya existía (de la IA o de Shopify): su talla queda con el número de jean que dijo en el chat
  if (r?.id && store.rubro !== 'simple') await completarCintura(env, await env.DB.prepare('SELECT id, store_id, chat_id, items FROM orders WHERE id = ?').bind(r.id).first());
  if (zona !== 'lima' || !r?.id) return r;
  try {
    const o = await env.DB.prepare('SELECT id, modo, entrega, status FROM orders WHERE id = ?').bind(r.id).first();
    if (!o || o.modo === 'agencia') return r;
    const ch = await env.DB.prepare('SELECT bot_vars FROM chats WHERE id = ?').bind(chatId).first();
    let fe = null;
    try {
      fe = JSON.parse(ch?.bot_vars || '{}').fecha_entrega || null;
    } catch {}
    // Si la asesora escribió «📅 PARA EL LUNES 21…» en el formulario, manda eso
    const fm = await env.DB.prepare("SELECT body FROM messages WHERE chat_id = ? AND direction = 'out' AND body LIKE '%Pedido:%' AND (body LIKE '%Cantidad%' OR body LIKE '%Monto total%') ORDER BY id DESC LIMIT 1").bind(chatId).first();
    const ff = fm?.body ? varsFromForm(fm.body).fecha_entrega : null;
    if (ff) fe = ff;
    const tz = store.timezone || 'America/Lima';
    const hoy = localDay(now(), tz);
    let ent = /^\d{4}-\d{2}-\d{2}$/.test(o.entrega || '') ? o.entrega : null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(fe || '') && fe > hoy && fe !== ent) {
      await env.DB.prepare('UPDATE orders SET entrega = ?, updated_at = ? WHERE id = ?').bind(fe, now(), o.id).run();
      await addEvent(env, o.id, 'edicion', `📅 La clienta lo pidió para el ${fe.split('-').reverse().join('/')}: sale ese día`, userId).catch(() => {});
      ent = fe;
    }
    const aj = await ajustes(env, [store.id]);
    if (ent && ent > diaEntrega(now(), aj[store.id] || {})) {
      r.para = ent;
      r.para_txt = new Date(`${ent}T12:00:00-05:00`).toLocaleDateString('es-PE', { timeZone: 'America/Lima', weekday: 'long', day: 'numeric', month: 'short' });
    }
  } catch (e) {
    console.error('para', e);
  }
  return r;
}

async function pedidoAlAgendar0(env, store, chatId, zona, userId, forzar) {
  const open = await env.DB.prepare("SELECT * FROM orders WHERE chat_id = ? AND status NOT IN ('cancelado') AND created_at > ? ORDER BY id DESC LIMIT 1").bind(chatId, now() - 7 * 864e5).first();
  if (open) {
    // El pedido que creó la IA (🟡 Terminar de agendar) pasa a agendado: Lima → Confirmado, Shalom → Validado
    // (9 dic) ✅ PROVINCIA sobre un pedido que quedó como Lima (etiqueta equivocada antes, o formulario «Lima - Wanchaq»):
    // la etiqueta manda → pasa a Agencia · Validado
    if (zona !== 'lima' && open.modo === 'lima' && ['nuevo', 'confirmado', 'reprogramado'].includes(open.status) && !open.guia) {
      await env.DB.prepare("UPDATE orders SET modo = 'agencia', status = 'validado', status_at = ?, courier = COALESCE(courier, 'shalom'), updated_at = ? WHERE id = ?").bind(now(), now(), open.id).run();
      await addEvent(env, open.id, 'estado', 'Estaba como Lima → Validado (le pusieron ✅ PROVINCIA): pasó a Agencia', userId);
      await limpiarFix(env, chatId);
      return { id: open.id, num: open.number, ya: true, estado: 'validado' };
    }
    // (16 dic, caso Sofía) ✅ LIMA sobre un pedido de agencia que todavía no salió y cuyo último formulario (posterior al
    // pedido) es de Lima: la clienta cambió de destino → pasa a Lima · Confirmado con los datos del formulario nuevo
    const aLima = zona === 'lima' && open.modo !== 'lima' && SIN_SALIR.includes(open.status) && !open.guia;
    const ch = aLima ? await env.DB.prepare('SELECT * FROM chats WHERE id = ?').bind(chatId).first() : null;
    const fl = aLima ? (await formLimaDe(env, chatId, open, cfgForChat(store, ch))) || (forzar ? { body: '', nuevo: false } : null) : null;
    if (fl) {
      let v = {};
      try {
        v = JSON.parse(ch?.bot_vars || '{}') || {};
      } catch {}
      Object.assign(v, varsFromForm(fl.body));
      const dist = distritoDeForm(fl.body);
      if (dist) v.distrito = dist;
      v.destino = 'Lima';
      delete v.sede_shalom;
      const d = draftFromChat({ ...ch, bot_vars: JSON.stringify(v) }, store);
      // Formulario de antes del pedido: las prendas del pedido ya pueden estar corregidas a mano, no se tocan
      const usar = fl.nuevo && d.items?.length;
      const items = usar ? d.items : JSON.parse(open.items || '[]');
      const total = usar && d.total ? d.total : open.total;
      const adf = Number(String(fl.body.match(/adelanto\s*:\s*S\/\s*([\d.,]+)/i)?.[1] || '').replace(',', '.')) || 0;
      await env.DB.prepare("UPDATE orders SET modo = 'lima', sede = NULL, courier = NULL, ciudad = NULL, distrito = ?, direccion = ?, items = ?, total = ?, adelanto = ?, updated_at = ? WHERE id = ?")
        .bind(d.distrito || open.distrito || null, d.direccion || open.direccion || null, JSON.stringify(items), total, adf || (open.status === 'por_pagar' ? 0 : open.adelanto || 0), now(), open.id).run();
      await addEvent(env, open.id, 'edicion', `Era de agencia (${open.sede || 'Shalom'}) → pasó a Lima${d.distrito ? ` · ${d.distrito}` : ''}: ${fl.body ? 'le pusieron ✅ LIMA y su último formulario es de Lima' : 'el equipo confirmó que es de Lima'}`, userId);
      await limpiarFix(env, chatId);
      const cur = await env.DB.prepare('SELECT * FROM orders WHERE id = ?').bind(open.id).first();
      if (cur.status !== 'confirmado') await setOrderStatus(env, store, cur, 'confirmado', userId, 'Etiqueta ✅ LIMA');
      return { id: open.id, num: open.number, ya: true, estado: 'confirmado' };
    }
    const to = open.status === 'nuevo' ? 'confirmado' : open.status === 'por_pagar' ? 'validado' : null;
    await limpiarFix(env, chatId);
    if (to) await setOrderStatus(env, store, open, to, userId, `Etiqueta ✅ ${zona === 'lima' ? 'LIMA' : 'PROVINCIA'}`);
    return { id: open.id, num: open.number, ya: true, estado: to };
  }
  const chat = await env.DB.prepare('SELECT * FROM chats WHERE id = ?').bind(chatId).first();
  let vars = {};
  try {
    vars = JSON.parse(chat.bot_vars || '{}') || {};
  } catch {}
  // El último formulario que se le mandó (de la IA o de la asesora) es lo que se acordó: manda sobre lo guardado
  const f = await env.DB.prepare("SELECT body FROM messages WHERE chat_id = ? AND direction = 'out' AND body LIKE '%Pedido:%' AND (body LIKE '%Cantidad%' OR body LIKE '%Monto total%') ORDER BY id DESC LIMIT 1").bind(chatId).first();
  if (f?.body) Object.assign(vars, varsFromForm(f.body));
  aplicarFix(vars);
  const draft = draftFromChat({ ...chat, bot_vars: JSON.stringify(vars) }, store);
  // Prendas que la asesora completó a mano en la ventanita (talla y color de cada una) mandan sobre el formulario
  const fixItems = vars.__fix?.items;
  if (Array.isArray(fixItems) && fixItems.length) {
    draft.items = fixItems;
    draft.total = priceFor(units(fixItems), cfgForChat(store, chat)) || draft.total;
    draft.aviso = null;
  }
  if (zona === 'lima') {
    Object.assign(draft, { modo: 'lima', sede: '', ciudad: '', adelanto: 0 });
    delete draft.courier;
  }
  else if (draft.modo === 'lima') draft.modo = 'agencia';
  if (draft.modo !== 'lima' && !draft.ciudad) draft.ciudad = vars.destino || '';
  const ad = String(f?.body || '').match(/adelanto\s*:\s*S\/\s*([\d.,]+)/i)?.[1];
  if (ad) draft.adelanto = Number(ad.replace(',', '.')) || draft.adelanto;
  if (vars.__fix?.adelanto != null && draft.modo !== 'lima') draft.adelanto = Number(vars.__fix.adelanto) || 0;
  draft.status = draft.modo === 'agencia' ? 'validado' : 'confirmado';
  const o = await insertOrder(env, store, draft, { userId, source: 'etiqueta', nota: avisoCantidad(draft) });
  if (!o) return { error: 'no se pudo guardar' };
  await limpiarFix(env, chatId);
  await onOrderCreated(env, store, o);
  const cap = await env.DB.prepare('SELECT capi_at FROM orders WHERE id = ?').bind(o.id).first();
  return { id: o.id, num: o.number, capi: !!cap?.capi_at, capi_on: !!store.capi_on };
}

// Texto que sale al poner ✅ LIMA / ✅ PROVINCIA: HOY o MAÑANA según la hora de la tienda
export async function textoAlAgendar(env, store, zona, t = now()) {
  const a = cfgOf(store).al_agendar;
  const tz = store.timezone || 'America/Lima';
  if (zona === 'lima') {
    const st = await loadSettings(env, store.id).catch(() => ({}));
    const dia = entregaDia(t, tz, st || {});
    let txt = dia === 'HOY' ? a.lima_hoy : a.lima_manana.replace(/\{entrega\}/g, dia.toUpperCase());
    // Día especial con otro horario (ej. 24 dic de 11 a. m. a 6 p. m.): se cambia el horario de siempre del texto
    const dEnt = localDay(t + entregaAdd(t, tz, st || {}) * 864e5, tz);
    const esp = espDe(st || {}, dEnt);
    if (esp?.horario) {
      const h = String(esp.horario).replace(/^(de|entre)\s+/i, '').replace(/\.+$/, '');
      txt = txt.replace(/(?:de\s+|entre\s+)?2(?::00)?\s*(?:p\.?\s*m\.?\s*)?(?:a|y|-)\s*8(?::00)?\s*p\.?\s*m\.?/gi, h);
    }
    return txt;
  }
  const st = await loadSettings(env, store.id).catch(() => ({}));
  const add = provinciaAdd(t, tz, st || {}, Number(a.prov_corte_h ?? 14));
  if (add === 0) return a.prov_hoy;
  const dia = textoDia(add, t, tz).replace(/^MAÑANA lunes$/, 'el LUNES');
  return a.prov_manana.replace(/\{entrega\}/g, dia);
}

// Lo manda como mensaje normal de la asesora (dentro de la ventana de 24/72 h). Si está apagado o la ventana cerró, no manda nada.
export async function mensajeAlAgendar(env, store, chatId, zona, userId) {
  if (!cfgOf(store).al_agendar.on) return { skipped: 'apagado' };
  const chat = await env.DB.prepare('SELECT * FROM chats WHERE id = ?').bind(chatId).first();
  if (!chat || chat.sim) return { skipped: 'sim' };
  if (store.status !== 'activo') return { skipped: 'sin número' };
  if (!windowOpen(chat)) return { skipped: 'ventana', error: 'Pasaron más de 24 h desde su último mensaje: el mensaje de agendado no salió.' };
  let text = await textoAlAgendar(env, store, zona);
  // Si eligió otro día (sábado, el 24…), el mensaje dice ese día
  let fe = null;
  try {
    fe = JSON.parse(chat.bot_vars || '{}').fecha_entrega || null;
  } catch {}
  const hoyL = localDay(now(), store.timezone || 'America/Lima');
  if (fe && /^\d{4}-\d{2}-\d{2}$/.test(fe) && fe > hoyL) {
    const a = cfgOf(store).al_agendar;
    const dia = diaTexto(fe).toUpperCase();
    text = (zona === 'lima' ? a.lima_manana : a.prov_manana).replace(/\{entrega\}/g, dia);
  }
  // Si ese mismo texto ya salió en las últimas 24 h (la IA o el equipo), no se repite
  const norm = (x) => String(x || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const { results: prev } = await env.DB.prepare("SELECT body FROM messages WHERE chat_id = ? AND direction = 'out' AND created_at > ? AND COALESCE(status, '') != 'failed' ORDER BY id DESC LIMIT 30").bind(chat.id, now() - 864e5).all();
  if (prev.some((m) => norm(m.body) === norm(text))) return { skipped: 'repetido' };
  const t = now();
  const r = await env.DB.prepare(
    `INSERT INTO messages (chat_id, store_id, direction, sender, user_id, type, body, status, extra, created_at, updated_at) VALUES (?, ?, 'out', 'ase', ?, 'text', ?, 'sending', ?, ?, ?)`
  ).bind(chat.id, store.id, userId || null, text, JSON.stringify({ auto: 'al_agendar' }), t, t).run();
  const id = r.meta.last_row_id;
  try {
    const wamid = await sendText(env, store, chat.wa_id, text);
    await env.DB.prepare("UPDATE messages SET wamid = ?, status = 'sent', updated_at = ? WHERE id = ?").bind(wamid || null, now(), id).run();
  } catch (e) {
    await env.DB.prepare("UPDATE messages SET status = 'failed', error = ?, updated_at = ? WHERE id = ?").bind(clip(e.message, 300), now(), id).run();
    await programarReintento(env, store, chat.id, zona).catch(() => null);
    return { ok: false, error: e.message, reintento: true };
  }
  await env.DB.batch([
    env.DB.prepare("UPDATE chats SET last_msg_at = ?, last_preview = ?, last_dir = 'out', updated_at = ? WHERE id = ?").bind(t, clip(text.split('\n')[0], 120), t, chat.id),
    env.DB.prepare('UPDATE stores SET rev = rev + 1 WHERE id = ?').bind(store.id),
  ]);
  return { ok: true };
}

// Si el mensaje de agendado falló (WhatsApp caído, problema de Meta…), se vuelve a intentar solo.
// De día (9 a. m. a 9 p. m.) a los 15 min; de noche a las 9 a. m. Al reintentar el texto se arma con la hora de ESE momento:
// lo que anoche decía «MAÑANA» o «el LUNES», a las 9 a. m. de ese día dice «HOY» (decisión de Jordan, 13 dic 2026).
const REINTENTOS_MAX = 4;
function horaReintento(t, tz) {
  const h = localParts(t, tz).h;
  if (h >= 9 && h < 21) return t + 15 * 60e3;
  return aLaHora(t, tz, h >= 21 ? 1 : 0, 9);
}
export async function programarReintento(env, store, chatId, zona) {
  const kind = `al_agendar:${zona === 'lima' ? 'lima' : 'provincia'}:${chatId}`;
  const ya = await env.DB.prepare('SELECT COUNT(*) AS n, SUM(CASE WHEN done_at IS NULL AND canceled_at IS NULL THEN 1 ELSE 0 END) AS pend FROM order_jobs WHERE store_id = ? AND kind = ? AND created_at > ?')
    .bind(store.id, kind, now() - 3 * 864e5).first();
  if (ya?.pend) return { ya: true };
  if ((ya?.n || 0) >= REINTENTOS_MAX) {
    const ch = await env.DB.prepare('SELECT name, wa_id FROM chats WHERE id = ?').bind(chatId).first();
    const { notify } = await import('./bot.js');
    await notify(env, store.id, { chatId, kind: 'aviso', title: 'No salió el mensaje de agendado', body: `${ch?.name || ch?.wa_id || 'Una clienta'}: WhatsApp no dejó mandarlo después de ${REINTENTOS_MAX} intentos. Mándaselo a mano.` }).catch(() => {});
    return { agotado: true };
  }
  const t = now();
  const runAt = env.TEST_MODE ? t : horaReintento(t, store.timezone || 'America/Lima');
  await env.DB.prepare('INSERT INTO order_jobs (store_id, kind, run_at, created_at) VALUES (?, ?, ?, ?)').bind(store.id, kind, runAt, t).run();
  return { run_at: runAt };
}
export async function reintentoAlAgendar(env, store, job) {
  const [, zona, cid] = job.kind.split(':');
  const chatId = Number(cid);
  // Si ya salió uno después de crear el reintento (la asesora lo mandó a mano o salió otro), no se repite
  const salio = await env.DB.prepare("SELECT 1 FROM messages WHERE chat_id = ? AND direction = 'out' AND created_at > ? AND json_extract(extra, '$.auto') = 'al_agendar' AND COALESCE(status, '') != 'failed' LIMIT 1").bind(chatId, job.created_at - 864e5).first();
  if (salio) return { skipped: 'ya salió' };
  // Sigue agendada: con su ✅ y con un pedido que no se canceló
  const lab = await env.DB.prepare("SELECT 1 FROM chat_labels cl JOIN labels l ON l.id = cl.label_id WHERE cl.chat_id = ? AND (l.name LIKE '%LIMA%' OR l.name LIKE '%PROVINCIA%') AND l.name LIKE '✅%' LIMIT 1").bind(chatId).first();
  if (!lab) return { skipped: 'sin ✅' };
  const o = await env.DB.prepare('SELECT status FROM orders WHERE chat_id = ? AND created_at > ? ORDER BY id DESC LIMIT 1').bind(chatId, now() - 10 * 864e5).first();
  if (o && ['cancelado', 'rechazado', 'no_recogido'].includes(o.status)) return { skipped: 'cancelado' };
  const r = await mensajeAlAgendar(env, store, chatId, zona, null);
  if (r?.skipped === 'ventana') {
    const ch = await env.DB.prepare('SELECT name, wa_id FROM chats WHERE id = ?').bind(chatId).first();
    const { notify } = await import('./bot.js');
    await notify(env, store.id, { chatId, kind: 'aviso', title: 'No salió el mensaje de agendado', body: `${ch?.name || ch?.wa_id || 'Una clienta'}: su ventana de 24 h ya cerró. Mándale una plantilla o llámala.` }).catch(() => {});
  }
  return r;
}

// La asesora mandó un formulario («Pedido: … / Cantidad / Color / Monto total») en un chat que ya tiene pedido:
// el pedido se actualiza con lo que dice (colores, talla, cantidad, datos, agencia, total), así «📋 Copiar formulario»
// y Pedidos muestran lo último que pidió la clienta. Solo pedidos que todavía no salieron.
const EDITABLES = ['nuevo', 'por_pagar', 'confirmado', 'validado', 'reprogramado'];
export async function pedidoDesdeFormulario(env, store, chatId, text, userId = null) {
  if (!/pedido\s*:/i.test(text) || !/(cantidad|monto total)\s*:/i.test(text)) return null;
  const o = await pedidoAbierto(env, chatId, 7);
  if (!o || !EDITABLES.includes(o.status)) return null;
  const v = varsFromForm(text);
  const cur = shape(o);
  const cfg = cfgOf(store);
  const set = {};
  const cambios = [];
  // Productos: solo si los colores cuadran con la cantidad (si no, no se toca)
  if (v.colores) {
    const prod = v.producto || cur.items?.[0]?.producto || cfg.producto;
    const items = itemsFromVars({ ...v, producto: prod }, cfg, storeColors(store));
    const precio = cur.items?.find((i) => i.precio != null)?.precio;
    if (items.length && !cantidadNoCuadra(v, items) && items.every((i) => i.color)) {
      const antes = (i) => (cur.items || []).find((x) => x.talla === i.talla && x.cintura != null)?.cintura;
      const nuevos = items.map((i) => ({ ...i, ...(i.cintura == null && antes(i) != null ? { cintura: antes(i) } : {}), ...(precio != null ? { precio } : {}) }));
      if (JSON.stringify(nuevos.map(({ talla, color, cantidad, cintura }) => [talla, color, cantidad, cintura || ''])) !== JSON.stringify((cur.items || []).map(({ talla, color, cantidad, cintura }) => [talla || '', color, cantidad, cintura || '']))) {
        set.items = JSON.stringify(nuevos);
        set.unidades = units(nuevos);
        cambios.push(itemsText(nuevos).replace(/\n/g, ' + '));
      }
    }
  }
  const total = Number(String(text.match(/monto total\s*:\s*S\/?\s*([\d.,]+)/i)?.[1] || '').replace(/,/g, ''));
  if (total > 0 && total !== Number(o.total)) {
    set.total = total;
    cambios.push(`total S/${total}`);
  }
  const adel = Number(String(text.match(/adelanto\s*:\s*S\/?\s*([\d.,]+)/i)?.[1] || '').replace(/,/g, ''));
  if (o.modo === 'agencia' && adel > 0 && adel !== Number(o.adelanto)) {
    set.adelanto = adel;
    cambios.push(`adelanto S/${adel}`);
  }
  const campo = (k, val, max) => {
    const x = clip(String(val || '').trim(), max);
    if (x && x !== String(o[k] || '').trim()) {
      set[k] = x;
      cambios.push(`${k} ${x}`);
    }
  };
  campo('nombre', v.nombre, 80);
  const dni = String(v.dni || '').replace(/\D/g, '');
  if (/^(\d{8}|\d{9,12})$/.test(dni)) campo('dni', dni, 12);
  if (o.modo === 'agencia') {
    if (v.sede_shalom && sedeValida(v.sede_shalom)) campo('sede', v.sede_shalom, 160);
    if (/^\s*olva\s*:/im.test(text) && o.courier !== 'olva') set.courier = 'olva';
    else if (/^\s*shalom\s*:/im.test(text) && o.courier === 'olva') set.courier = 'shalom';
  } else if (v.direccion) {
    // «Dirección: Av. X 123, San Isidro» → sin el distrito del final (el formulario lo vuelve a poner)
    const dist = String(o.distrito || '').trim();
    let dir = v.direccion;
    if (dist) dir = dir.replace(new RegExp(`(,\\s*${dist.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})+\\s*$`, 'i'), '').trim();
    campo('direccion', dir, 200);
  }
  const keys = Object.keys(set);
  if (!keys.length) return null;
  await env.DB.prepare(`UPDATE orders SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).bind(...keys.map((k) => set[k]), now(), o.id).run();
  await addEvent(env, o.id, 'edicion', `Actualizado con el formulario que mandó la asesora: ${clip(cambios.join(' · '), 300)}`, userId);
  await env.DB.prepare('UPDATE stores SET rev = rev + 1 WHERE id = ?').bind(store.id).run();
  return { id: o.id, num: o.number, cambios };
}
