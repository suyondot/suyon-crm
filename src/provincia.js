// Pedido de Shopify que va por Shalom: después de que la clienta toca «Sí, confirmo» se le piden, con mensajes
// normales (ventana de 24 h abierta, no plantillas): DNI (si falta) → agencia Shalom (lista para tocar) → adelanto por Yape.
// La captura cae en Pagos para que el equipo la confirme. El paso va en chats.bot_vars.__shp.
import { marcarResolver, motivoDe } from './resolver.js';
import { now, clip, windowOpen, titulo } from './util.js';
import { sendText, sendList, sendButtons } from './whatsapp.js';
import { notify, loadSettings, addLabel, botSend, fitWindow, sedeValida } from './bot.js';
import { cfgOf, addEvent, getOrder, shape, storeColors, units, priceFor, adelantoPara } from './orders.js';
import { agenciesNear, agenciesIn, agencyOptions } from './shalom.js';

const CUR = (c) => (c === 'olva' ? 'Olva' : 'Shalom');

const money = (n) => `S/${Number(n || 0).toLocaleString('es-PE', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

async function getVars(env, chatId) {
  const r = await env.DB.prepare('SELECT bot_vars FROM chats WHERE id = ?').bind(chatId).first();
  try {
    return JSON.parse(r?.bot_vars || '{}') || {};
  } catch {
    return {};
  }
}
async function setPaso(env, chatId, st, store = null) {
  const v = await getVars(env, chatId);
  if (st) v.__shp = { ...st, at: now() };
  else delete v.__shp;
  await env.DB.prepare('UPDATE chats SET bot_vars = ?, updated_at = ? WHERE id = ?').bind(JSON.stringify(v), now(), chatId).run();
  // Si no responde, 1 recordatorio por paso (para que no se quede a medias)
  if (st && store && REC_PASOS.includes(st.paso)) {
    await env.DB.prepare(`INSERT INTO bot_jobs (store_id, chat_id, flow_id, kind, node_id, cancel_on, run_at, created_at) VALUES (?, ?, 0, 'provincia_rec', ?, 'none', ?, ?)`)
      .bind(store.id, chatId, st.paso, fitWindow(now() + REC_MIN * 60000, 8, 22, store.timezone), now()).run();
  }
}
const REC_PASOS = ['colores', 'colores_txt', 'colores_n', 'cambio', 'dni', 'zona', 'sede', 'sede_txt', 'pago'];
const REC_MIN = 60;
// Pedido que ya no se mueve (entregado, cancelado…): no se le pide nada
const CERRADOS = ['cancelado', 'recogido', 'falta_abonar', 'no_recogido', 'entregado', 'rechazado'];

// Manda y guarda el mensaje en el chat
async function out(env, store, chat, body, { list, buttons } = {}) {
  if (store.status !== 'activo') return;
  let wamid = null;
  try {
    wamid = list ? await sendList(env, store, chat.wa_id, body, list.button, list.rows)
      : buttons ? await sendButtons(env, store, chat.wa_id, body, buttons)
      : await sendText(env, store, chat.wa_id, body);
  } catch (e) {
    await notify(env, store.id, { kind: 'error', chatId: chat.id, title: 'No se pudo mandar el paso de provincia', body: e.message });
    return;
  }
  const t = now();
  const extra = list ? JSON.stringify({ opciones: list.rows.map((r) => r.title), boton: list.button, auto: 'provincia' })
    : buttons ? JSON.stringify({ opciones: buttons.map((b) => b.title), auto: 'provincia' })
    : JSON.stringify({ auto: 'provincia' });
  await env.DB.prepare(`INSERT INTO messages (chat_id, store_id, wamid, direction, sender, type, body, status, extra, created_at, updated_at) VALUES (?, ?, ?, 'out', 'bot', ?, ?, 'sent', ?, ?, ?)`)
    .bind(chat.id, store.id, wamid, list || buttons ? 'interactive' : 'text', body, extra, t, t).run();
  await env.DB.prepare("UPDATE chats SET last_msg_at = ?, last_preview = ?, last_dir = 'out', updated_at = ? WHERE id = ?").bind(t, clip(body.split('\n')[0], 120), t, chat.id).run();
  await env.DB.prepare('UPDATE stores SET rev = rev + 1 WHERE id = ?').bind(store.id).run();
}

// Algo que el bot no entiende: lo ve la asesora
export async function aAsesora(env, store, chat, order, why) {
  // Sin bot (para no gastar): queda para que la asesora la atienda o la llame
  await addLabel(env, store.id, chat.id, 'ATENDER PENDIENTE');
  await env.DB.prepare('UPDATE chats SET unread = MAX(unread, 1), updated_at = ? WHERE id = ?').bind(now(), chat.id).run();
  await notify(env, store.id, { kind: 'asesora', chatId: chat.id, title: `${order?.nombre || 'Una clienta'} (pedido #${order?.number || '?'}) necesita respuesta`, body: why });
  const ult = await env.DB.prepare("SELECT body, transcript FROM messages WHERE chat_id = ? AND direction = 'in' ORDER BY id DESC LIMIT 1").bind(chat.id).first();
  const qtxt = ult?.transcript || ult?.body || '';
  const k = motivoDe(qtxt);
  if (k) await marcarResolver(env, store, chat.id, { motivo: k, txt: qtxt, orderId: order?.id, nota: why }).catch((e) => console.error('resolver', e));
}

// Solo Shalom (es más barato; no se le ofrece Olva). Si ELLA escribe «Olva», se le manda la lista de Olva.
async function mandarAgencias(env, store, chat, order, r, courier = 'shalom') {
  const cur = CUR(courier);
  if (r?.kind === 'agencias') {
    const opts = agencyOptions(r.agencias);
    await out(env, store, chat, `Elige la agencia ${cur} donde lo recogerás en ${r.lugar} 📍`, {
      list: { button: 'Ver agencias', rows: opts.map((o, i) => ({ id: `shp:ag:${i}`, title: o.title, description: o.desc })) },
    });
    await setPaso(env, chat.id, { o: order.id, paso: 'sede', c: courier, opts: opts.map((o) => ({ t: o.title, full: o.full, d: o.desc })), lugar: r.lugar }, store);
    return true;
  }
  if (r?.kind === 'zonas') {
    await out(env, store, chat, `En ${r.lugar} hay ${r.total} agencias ${cur}. ¿En qué ${r.nivel} lo recoges? 📍`, {
      list: { button: 'Elegir', rows: r.zonas.map((z, i) => ({ id: `shp:z:${i}`, title: titulo(z.name).slice(0, 24), description: `${z.count} ${z.count === 1 ? 'agencia' : 'agencias'}` })) },
    });
    await setPaso(env, chat.id, { o: order.id, paso: 'zona', c: courier, zonas: r.zonas.map((z) => z.name), nivel: r.nivel, dep: r.dep, lugar: r.lugar, total: r.total }, store);
    return true;
  }
  return false;
}

// Pide la lista de agencias del courier para el lugar del pedido (o lo que escribió la clienta)
async function pedirAgencia(env, store, chat, order, courier, texto = '') {
  const lugar = texto || [order.distrito, order.ciudad, order.direccion].filter(Boolean).join(' ');
  const r = await agenciesNear(env, lugar, '', true, courier).catch(() => null);
  if (await mandarAgencias(env, store, chat, order, r, courier)) return;
  await out(env, store, chat, `¿En qué agencia ${CUR(courier)} de tu ciudad lo recoges? 📍 Escríbeme el distrito o el nombre de la agencia.`);
  return setPaso(env, chat.id, { o: order.id, paso: 'sede_txt', c: courier }, store);
}

// Mensaje del adelanto (también va como texto debajo del video, máx. 1024 letras)
export function textoAdelanto({ first, adelanto, saldo, yape, titular, courier }) {
  return [
    `¡Perfecto${first ? `, ${first}` : ''}! 🙌✨ Ya separamos tu pedido 🛍️`,
    '',
    `Para despacharlo 🚚 solo falta el adelanto de *${money(adelanto)}* 💸`,
    `📲 Yape o Plin: *${yape}*`,
    titular ? `👤 A nombre de: *${titular}*` : null,
    '',
    saldo > 0 ? `El resto (*${money(saldo)}*) lo pagas cuando lo recojas en ${CUR(courier)} 📦` : null,
    'Envíame la captura por aquí y listo 📸💕',
  ].filter((x) => x !== null).join('\n');
}

// Siguiente paso según lo que le falta al pedido
export async function provinciaSiguiente(env, store, chat, order0) {
  const order = shape(await getOrder(env, order0.id));
  const first = String(order.nombre || '').trim().split(/\s+/)[0];
  const courier = order.courier === 'olva' ? 'olva' : 'shalom';
  if (!String(order.dni || '').trim()) {
    await out(env, store, chat, `¡Gracias${first ? `, ${first}` : ''}! 🙌 Para enviarlo por ${CUR(courier)} necesito tu *DNI* (los 8 números) 🪪`);
    return setPaso(env, chat.id, { o: order.id, paso: 'dni' }, store);
  }
  if (!String(order.sede || '').trim()) return pedirAgencia(env, store, chat, order, courier);
  // Pedido ya agendado (✅ PROVINCIA): ya tiene DNI y agencia, no se pide adelanto
  if (order.status !== 'por_pagar' && order.status !== 'nuevo') {
    const sede = String(order.sede).split(' — ')[0];
    await out(env, store, chat, `¡Listo${first ? `, ${first}` : ''}! ✅ Tu pedido sale a la agencia ${CUR(courier)} *${sede}* 📦\nTe enviamos la guía de seguimiento ese mismo día 📃`);
    await addEvent(env, order.id, 'nota', `La clienta eligió su agencia por WhatsApp: ${order.sede}`);
    return setPaso(env, chat.id, null);
  }
  // Adelanto
  const s = await loadSettings(env, store.id);
  let adelanto = Number(order.adelanto) || 0;
  if (!adelanto) {
    adelanto = adelantoPara(cfgOf(store), order.total) || 30;
    await env.DB.prepare('UPDATE orders SET adelanto = ?, updated_at = ? WHERE id = ?').bind(adelanto, now(), order.id).run();
  }
  const saldo = Math.max(0, (Number(order.total) || 0) - adelanto);
  await addLabel(env, store.id, chat.id, 'YAPE PENDIENTE');
  if (!s.pay_yape) {
    await out(env, store, chat, '¡Perfecto! ✅ Una asesora te envía los datos para el adelanto en un momento 🙌');
    await aAsesora(env, store, chat, order, 'Falta poner el Yape de la tienda en Bot Suyon AI → IA Suyon (datos de pago).');
  } else {
    const txt = textoAdelanto({ first, adelanto, saldo, yape: s.pay_yape, titular: s.pay_titular, courier });
    // Si la tienda subió el archivo «video-adelanto» (Bot Suyon AI → Archivos), va el video con este texto debajo
    const v = store.status === 'activo' ? await botSend(env, store, chat, { kind: 'file', asset: 'video-adelanto', caption: txt, opcional: true }, { node: 'provincia:adelanto' }).catch(() => null) : null;
    if (!v?.ok) await out(env, store, chat, txt);
  }
  await addEvent(env, order.id, 'mensaje', `Se pidió el adelanto (${money(adelanto)})`);
  return setPaso(env, chat.id, { o: order.id, paso: 'pago' }, store);
}

// Respuesta de la clienta mientras está en estos pasos. true = ya se manejó (no pasa al bot)
export async function handleProvinciaStep(env, store, chat0, msg) {
  const v = await getVars(env, chat0.id);
  const st = v.__shp;
  if (!st) return cambioSuelto(env, store, chat0, msg);
  const chat = await env.DB.prepare('SELECT * FROM chats WHERE id = ?').bind(chat0.id).first();
  const order = await getOrder(env, st.o);
  const pasoDatos = ['dni', 'zona', 'sede', 'sede_txt', 'colores', 'colores_txt', 'colores_n', 'cambio'].includes(st.paso);
  if (!order || (pasoDatos ? CERRADOS.includes(order.status) : order.status !== 'por_pagar')) {
    await setPaso(env, chat.id, null);
    return false;
  }
  const body = String(msg.body || '').trim();
  const payload = String(msg.payload || '');
  const media = msg.type === 'image' || msg.type === 'document';
  const setOrder = async (campo, valor, txt) => {
    await env.DB.prepare(`UPDATE orders SET ${campo} = ?, updated_at = ? WHERE id = ?`).bind(valor, now(), order.id).run();
    await addEvent(env, order.id, 'edicion', txt);
  };
  // Quiere cambiar colores o talla en medio del camino (pidiendo el adelanto, el DNI o la agencia): se cambia y se sigue
  if (!media && !st.paso.startsWith('colores') && st.paso !== 'cambio' && (CAMBIO_FUERTE.test(body) || ((st.paso === 'pago' || st.paso === 'listo') && quiereCambiar(body, true)))) {
    await iniciarCambio(env, store, chat, shape(order), body, 'agencia', st.paso);
    return true;
  }
  if (st.paso === 'pago' || st.paso === 'listo') {
    if (media) {
      // Sin respuesta automática: la captura cae en Pagos y el equipo la confirma
      if (st.paso === 'pago') await addEvent(env, order.id, 'nota', 'Mandó la captura del adelanto: valídala en Pagos');
      await setPaso(env, chat.id, { ...st, paso: 'listo' });
      return true;
    }
    await aAsesora(env, store, chat, order, body ? `Escribió: «${clip(body, 120)}»` : 'Mandó un mensaje');
    return true;
  }
  if (st.paso === 'dni') {
    const n = body.replace(/[\s.-]/g, '').match(/(?<!\d)(\d{8}|\d{12})(?!\d)/);
    if (n) {
      await setOrder('dni', n[1], `DNI ${n[1]} (lo mandó por WhatsApp)`);
      await provinciaSiguiente(env, store, chat, order);
    } else await aAsesora(env, store, chat, order, `Esperaba su DNI y escribió: «${clip(body || msg.type, 120)}»`);
    return true;
  }
  const courier = st.c === 'olva' ? 'olva' : 'shalom';
  // Escribió «Olva» mientras elegía la agencia Shalom → lista de Olva
  if (['zona', 'sede', 'sede_txt'].includes(st.paso) && courier !== 'olva' && /\bolva\b/i.test(body) && !/shalom/i.test(body)) {
    await setOrder('courier', 'olva', 'Prefiere Olva (lo escribió por WhatsApp)');
    await pedirAgencia(env, store, chat, shape(await getOrder(env, order.id)), 'olva');
    return true;
  }
  if (st.paso === 'zona') {
    const m = /^shp:z:(\d+)$/.exec(payload);
    const zona = m ? st.zonas?.[Number(m[1])] : (st.zonas || []).find((z) => z.toLowerCase() === body.toLowerCase());
    const r = zona ? await agenciesIn(env, st.nivel, zona, st.dep, courier).catch(() => null) : await agenciesNear(env, body, '', true, courier).catch(() => null);
    if (!(await mandarAgencias(env, store, chat, order, r, courier))) {
      if (body && !media && sedeValida(body)) {
        await setOrder('sede', clip(body, 200), `Sede: ${clip(body, 200)}`);
        await provinciaSiguiente(env, store, chat, order);
      } else await aAsesora(env, store, chat, order, `No pude encontrar su agencia ${CUR(courier)}`);
    }
    return true;
  }
  if (st.paso === 'sede' || st.paso === 'sede_txt') {
    const m = /^shp:ag:(\d+)$/.exec(payload);
    let sede = m ? st.opts?.[Number(m[1])]?.full : (st.opts || []).find((o) => o.t.toLowerCase() === body.toLowerCase())?.full;
    if (!sede && st.paso === 'sede_txt' && body) {
      const r = await agenciesNear(env, body, '', true, courier).catch(() => null);
      if (await mandarAgencias(env, store, chat, order, r, courier)) return true;
    }
    if (!sede && body && !media && sedeValida(body) && !/^(shalom|olva)$/i.test(body)) sede = titulo(clip(body, 200));
    if (!sede) {
      await aAsesora(env, store, chat, order, `Esperaba que elija su agencia ${CUR(courier)}`);
      return true;
    }
    await setOrder('sede', sede, `Sede: ${sede}`);
    await provinciaSiguiente(env, store, chat, order);
    return true;
  }
  if (st.paso === 'colores' || st.paso === 'colores_txt' || st.paso === 'colores_n' || st.paso === 'cambio') return coloresPaso(env, store, chat, shape(order), st, { body, payload, media });
  return false;
}

/* ---------- Colores: pidió 2 o más del mismo color (casi siempre es el color que viene marcado por defecto) ---------- */

const sinT = (x) => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const BASE_COLORES = ['Negro', 'Beige', 'Azul noche', 'Celeste bebé', 'Gris claro', 'Gris oscuro', 'Perla', 'Vino', 'Rojo', 'Marrón', 'Rosado', 'Verde olivo', 'Lila', 'Fucsia'];
const SINONIMOS = [[/\bnegra\b/, 'Negro'], [/\b(blanca|blancas)\b/, 'Perla'], [/\b(azul|marino)\b/, 'Azul noche'], [/\b(celeste)\b/, 'Celeste bebé'], [/\b(blanco|hueso|crema)\b/, 'Perla'], [/\b(guinda|granate)\b/, 'Vino'], [/\b(nude|camel)\b/, 'Beige'], [/\bplomo claro\b/, 'Gris claro'], [/\bplomo\b/, 'Gris oscuro'], [/\b(cafe|chocolate)\b/, 'Marrón'], [/\b(rosa|rosada)\b/, 'Rosado'], [/\bverde\b/, 'Verde olivo']];
const NUM = { un: 1, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6 };

// El grupo (producto) que tiene 2 o más prendas todas del mismo color y talla
export function colorUnico(order) {
  const grupos = new Map();
  for (const it of order.items || []) {
    const k = sinT(it.producto);
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push(it);
  }
  for (const items of grupos.values()) {
    const cant = units(items);
    const colores = new Set(items.map((i) => sinT(i.color)).filter(Boolean));
    const tallas = new Set(items.map((i) => String(i.talla || '').toUpperCase()));
    if (cant >= 2 && colores.size === 1 && tallas.size <= 1) return { producto: items[0].producto, talla: items[0].talla || '', color: items[0].color, cantidad: cant };
  }
  return null;
}

// «talla S, quiero negro y 2 azul» → { talla: 'S', colores: [{color:'Negro', n:1}, {color:'Azul noche', n:2}], conNumero }
export function leerColores(text, conocidos = []) {
  const t = (' ' + sinT(text).replace(/[^a-z0-9ñ ]+/g, ' ').replace(/\s+/g, ' ') + ' ')
    // plurales: «dos negros», «azules»
    .replace(/ (negro|blanco|rojo|rosado|plomo|verde|celeste|lila|perla|vino|beige|fucsia|morado|amarillo)s /g, ' $1 ')
    .replace(/ (negro|blanco|rojo|rosado|plomo|verde|celeste|lila|perla|vino|beige|fucsia|morado|amarillo)s /g, ' $1 ')
    .replace(/ azules /g, ' azul ').replace(/ grises /g, ' gris ').replace(/ marrones /g, ' marron ');
  const lista = [...new Set([...conocidos, ...BASE_COLORES].map((c) => String(c).trim()).filter(Boolean))];
  const hits = [];
  const tomar = (pos, len, color) => {
    if (hits.some((h) => pos < h.pos + h.len && h.pos < pos + len)) return;
    hits.push({ pos, len, color });
  };
  // Primero los nombres completos (los más largos primero: «azul noche» antes que «azul»)
  for (const c of [...lista].sort((a, b) => b.length - a.length)) {
    const re = new RegExp(`(?<=\\s)${sinT(c).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=\\s)`, 'g');
    for (const m of t.matchAll(re)) tomar(m.index, m[0].length, c);
  }
  for (const [re, c] of SINONIMOS) {
    const g = new RegExp(re.source, 'g');
    for (const m of t.matchAll(g)) tomar(m.index, m[0].length, lista.find((x) => sinT(x) === sinT(c)) || c);
  }
  hits.sort((a, b) => a.pos - b.pos);
  let conNumero = false;
  let usado = 0; // hasta dónde ya se usó un número («negro x2 beige»: el 2 es del negro, no del beige)
  const colores = [];
  for (const h of hits) {
    const desde = Math.max(usado, h.pos - 14);
    const antes = t.slice(desde, h.pos).match(/(?:^|\s)(\d+|un|uno|una|dos|tres|cuatro|cinco|seis)\s+(?:de\s+|en\s+|color\s+)?$/);
    const despues = t.slice(h.pos + h.len, h.pos + h.len + 6).match(/^\s*x?\s*(\d+)\b/);
    usado = h.pos + h.len + (despues && !antes ? despues[0].length : 0);
    let n = 1;
    if (antes) n = NUM[antes[1]] || parseInt(antes[1], 10) || 1;
    else if (despues) n = parseInt(despues[1], 10) || 1;
    if (antes || despues) conNumero = true;
    const prev = colores.find((x) => x.color === h.color);
    if (prev) prev.n += n;
    else colores.push({ color: h.color, n: Math.min(n, 50) });
  }
  const tm = String(text || '').match(/\btalla\s*(xxl|xl|xs|s|m|l)\b/i) || String(text || '').match(/(?:^|[\s,.])(XXL|XL|XS|S|M|L)(?=$|[\s,.!])/);
  const talla = tm ? (tm[1].toUpperCase() === 'XXL' ? 'XL' : tm[1].toUpperCase()) : '';
  return { talla, colores, conNumero };
}

const SI_BIEN = /^(s[ií]+|sip|ok|okey|okay|dale|claro|correcto|perfecto|as[ií](\s+(est[aá]|esta)\s+bien)?|est[aá]\s+bien|todo\s+bien|todos?\s+(igual|iguales|del\s+mismo)|as[ií]\s+no\s+m[aá]s|as[ií]\s+nom[aá]s|tal\s+cual)[\s.!👍✅🙌😊]*$/i;

export async function preguntarColores(env, store, chat, order, sig) {
  const u = colorUnico(order);
  if (!u) return false;
  const first = String(order.nombre || '').trim().split(/\s+/)[0];
  const los = u.cantidad === 2 ? 'los 2' : `los ${u.cantidad}`;
  await out(env, store, chat, `¡Gracias${first ? `, ${first}` : ''}! 🙌 Una consulta:\nPediste *${u.cantidad} ${u.producto}${u.talla ? ` talla ${u.talla}` : ''}*, ${los} en *${u.color}* 🎨\n¿Así está bien o los quieres en colores distintos?`, {
    buttons: [{ id: 'shp:col:ok', title: 'Así está bien' }, { id: 'shp:col:otros', title: 'Colores distintos' }],
  });
  await addEvent(env, order.id, 'mensaje', `Se le preguntó si los ${u.cantidad} van en ${u.color} o en colores distintos`);
  await setPaso(env, chat.id, { o: order.id, paso: 'colores', sig, p: u.producto }, store);
  return true;
}

// Después de los colores: Lima → gracias + 📌 para agendar · agencia → DNI / agencia / adelanto
async function seguirDespuesDeColores(env, store, chat, order, sig, resumen = '', volver = null) {
  if (volver === 'pago') {
    const saldo = Math.max(0, (Number(order.total) || 0) - (Number(order.adelanto) || 0));
    await out(env, store, chat, `El adelanto sigue siendo *${money(order.adelanto || cfgOf(store).adelanto || 30)}* 💸${saldo ? ` y el resto (*${money(saldo)}*) lo pagas al recoger` : ''}.\nEnvíame la captura cuando yapees 📸`);
    return setPaso(env, chat.id, { o: order.id, paso: 'pago' }, store);
  }
  if (volver === 'listo' || volver === 'fin') {
    // Ya había pagado o ya se agendó: el equipo tiene que verlo
    await env.DB.prepare('UPDATE chats SET unread = MAX(unread, 1), updated_at = ? WHERE id = ?').bind(now(), chat.id).run();
    await notify(env, store.id, { kind: 'asesora', chatId: chat.id, title: `${order.nombre || 'Una clienta'} cambió su pedido #${order.number}`, body: resumen });
    return setPaso(env, chat.id, volver === 'listo' ? { o: order.id, paso: 'listo' } : null);
  }
  if (sig === 'agencia') return provinciaSiguiente(env, store, chat, order);
  await setPaso(env, chat.id, null);
  return limaConfirmada(env, store, chat, order, resumen);
}

/* ---------- Cambio de colores o talla en cualquier momento («el color se puede cambiar», «los 3 colores») ---------- */
const CAMBIO_FUERTE = /\b(cambi\w*|otro colou?r|otros colou?res|otra talla)\b/i;
// soloPalabras: solo cuenta si dice «cambiar», «color(es)» o «talla» (no basta con nombrar un color:
// «¿el negro es oscuro?» es una pregunta, no un cambio)
export function quiereCambiar(text, soloPalabras = false) {
  const t = String(text || '');
  if (!t || t.length > 200) return false;
  if (CAMBIO_FUERTE.test(t) || /\bcolou?r(es)?\b|\btalla\b/i.test(t)) return true;
  if (soloPalabras || /\?/.test(t)) return false;
  return leerColores(t).colores.length > 0;
}

export async function iniciarCambio(env, store, chat, order, body, sig, volver = null) {
  const prods = [...new Set((order.items || []).map((i) => sinT(i.producto)))];
  if (prods.length !== 1) {
    await aAsesora(env, store, chat, order, `Pedido #${order.number}: quiere cambiar algo («${clip(body, 120)}»)`);
    await setPaso(env, chat.id, null);
    return;
  }
  const st = { o: order.id, paso: 'cambio', sig, p: order.items[0].producto, volver };
  await addEvent(env, order.id, 'nota', `Quiere cambiar colores/talla: «${clip(body, 120)}»`);
  // Si ya dijo la lista de colores en el mismo mensaje («No, quiero negro y beige»), se cambian de una vez.
  // «Cambia el negro por beige» no se adivina: se le pregunta cómo queda todo
  const r = leerColores(body, [...storeColors(store), ...order.items.map((i) => i.color)]);
  if ((r.colores.length || r.talla) && !/\b(por|en vez|cambi\w*|sin|menos)\b/i.test(body)) return coloresPaso(env, store, chat, order, st, { body, payload: '', media: false });
  const lista = storeColors(store);
  const g = order.items;
  const ahora = `${[...new Set(g.map((i) => i.talla).filter(Boolean))].join('/')}${g.some((i) => i.talla) ? ' · ' : ''}${g.map((i) => (i.cantidad > 1 ? `${i.cantidad} ${i.color}` : i.color)).join(', ')}`;
  await out(env, store, chat, `¡Claro! 😊 Ahora tienes: *${ahora}*${lista.length ? `\nTenemos: ${lista.slice(0, 8).join(', ')}` : ''}\n¿Cómo lo quieres? Escríbeme todos los colores, ej: *Negro y Beige*`);
  await setPaso(env, chat.id, st, store);
}

// La asesora ya le preguntó qué colores quiere: el bot solo espera su respuesta
export async function esperarCambio(env, store, chat, order, sig, volver = null) {
  let items = [];
  try {
    items = JSON.parse(order.items || '[]');
  } catch {}
  await setPaso(env, chat.id, { o: order.id, paso: 'cambio', sig, p: items[0]?.producto || '', volver }, store);
}

// Sin paso activo (ya confirmó o ya se agendó) y escribe que quiere otro color/talla → se cambia el pedido abierto
async function cambioSuelto(env, store, chat0, msg) {
  if ((store.canal || 'mensajes') !== 'shopify') return false;
  const body = String(msg.body || '').trim();
  if (msg.type !== 'text' || !CAMBIO_FUERTE.test(body)) return false;
  const o = await env.DB.prepare("SELECT * FROM orders WHERE chat_id = ? AND status IN ('nuevo', 'por_pagar', 'confirmado', 'validado', 'reprogramado') AND created_at > ? ORDER BY id DESC LIMIT 1")
    .bind(chat0.id, now() - 7 * 864e5).first();
  if (!o) return false;
  const chat = await env.DB.prepare('SELECT * FROM chats WHERE id = ?').bind(chat0.id).first();
  await iniciarCambio(env, store, chat, shape(o), body, o.modo === 'agencia' ? 'agencia' : 'lima', o.status === 'por_pagar' ? 'pago' : 'fin');
  return true;
}

export async function limaConfirmada(env, store, chat, order, resumen = '') {
  const first = String(order.nombre || '').split(/\s+/)[0];
  await out(env, store, chat, `¡Gracias${first ? `, ${first}` : ''}! ✅ Tu pedido #${order.number} quedó confirmado${resumen ? `:\n${resumen}` : '.'}`);
  // 📌 arriba de la lista para que el equipo lo agende
  await env.DB.prepare('UPDATE chats SET listo_at = ?, updated_at = ? WHERE id = ?').bind(now(), now(), chat.id).run();
  await env.DB.prepare('UPDATE stores SET rev = rev + 1 WHERE id = ?').bind(store.id).run();
}

async function coloresPaso(env, store, chat, order, st, { body, payload, media }) {
  const g = (order.items || []).filter((i) => sinT(i.producto) === sinT(st.p));
  const cant = units(g);
  if (st.paso === 'cambio') return cambioPaso(env, store, chat, order, st, g, { body, media });
  if (!g.length || cant < 2) {
    await seguirDespuesDeColores(env, store, chat, order, st.sig);
    return true;
  }
  if (payload === 'shp:col:ok' || (st.paso === 'colores' && SI_BIEN.test(body))) {
    await addEvent(env, order.id, 'nota', `Confirmó: los ${cant} en ${g[0].color}`);
    await seguirDespuesDeColores(env, store, chat, order, st.sig);
    return true;
  }
  if (payload === 'shp:col:otros') {
    await out(env, store, chat, `¡Claro! 😊 Escríbeme los ${cant} colores que quieres\nEj: *Negro y Beige*`);
    await setPaso(env, chat.id, { ...st, paso: 'colores_txt' }, store);
    return true;
  }
  const conocidos = [...storeColors(store), ...(order.items || []).map((i) => i.color)];
  const r = media ? { talla: '', colores: [] } : leerColores(body, conocidos);
  let cols = r.colores;
  // «2 negro» + antes eligió los colores (paso colores_n): se usan los colores que ya dijo
  if (st.paso === 'colores_n' && st.cols?.length && cols.length && cols.reduce((a, c) => a + c.n, 0) !== cant) cols = [];
  const suma = cols.reduce((a, c) => a + c.n, 0);
  let final = null;
  if (cols.length === 1 && !r.conNumero) final = [{ color: cols[0].color, n: cant }];
  else if (cols.length && suma === cant) final = cols;
  else if (cols.length > 1 && cols.length < cant && !r.conNumero && st.paso !== 'colores_n') {
    await out(env, store, chat, `¿Cuántos de cada color? 😊\nEj: *2 ${cols[0].color} y 1 ${cols[1].color}*`);
    await setPaso(env, chat.id, { ...st, paso: 'colores_n', cols: cols.map((c) => c.color) }, store);
    return true;
  }
  // Solo corrigió la talla («pedí talla S»): se cambia y se vuelve a preguntar por los colores
  if (!final && !cols.length && r.talla && st.paso === 'colores') {
    const items = (order.items || []).map((i) => (sinT(i.producto) === sinT(st.p) ? { ...i, talla: r.talla } : i));
    await env.DB.prepare('UPDATE orders SET items = ?, updated_at = ? WHERE id = ?').bind(JSON.stringify(items), now(), order.id).run();
    await addEvent(env, order.id, 'edicion', `Talla ${r.talla} (la corrigió por WhatsApp)`);
    await out(env, store, chat, `¡Listo, talla *${r.talla}*! ✅\n¿Y los ${cant} van en *${g[0].color}* o en colores distintos? 🎨`, {
      buttons: [{ id: 'shp:col:ok', title: 'Así está bien' }, { id: 'shp:col:otros', title: 'Colores distintos' }],
    });
    await setPaso(env, chat.id, { ...st, paso: 'colores' }, store);
    return true;
  }
  if (!final) {
    await aAsesora(env, store, chat, order, `Pedido #${order.number}: se le preguntó por los colores y escribió «${clip(body || 'un archivo', 120)}»`);
    await setPaso(env, chat.id, null);
    return true;
  }
  const talla = r.talla || g[0].talla || '';
  const nuevos = final.map((c) => ({ producto: g[0].producto, talla, color: c.color, cantidad: c.n, ...(g[0].precio != null ? { precio: g[0].precio } : {}) }));
  const items = [...(order.items || []).filter((i) => sinT(i.producto) !== sinT(st.p)), ...nuevos];
  await env.DB.prepare('UPDATE orders SET items = ?, unidades = ?, updated_at = ? WHERE id = ?').bind(JSON.stringify(items), units(items), now(), order.id).run();
  const resumen = `${cant} ${g[0].producto}${talla ? ` talla ${talla}` : ''} · ${nuevos.map((x) => (x.cantidad > 1 ? `${x.cantidad} ${x.color}` : x.color)).join(', ')}`;
  await addEvent(env, order.id, 'edicion', `Colores por WhatsApp: ${resumen}`);
  if (order.chat_id) await env.DB.prepare('UPDATE chats SET updated_at = ? WHERE id = ?').bind(now(), order.chat_id).run();
  const next = shape(await getOrder(env, order.id));
  if (st.sig === 'agencia') await out(env, store, chat, `¡Listo! ✅ ${resumen}`);
  await seguirDespuesDeColores(env, store, chat, next, st.sig, resumen, st.volver);
  return true;
}

// Cambio libre: los colores que diga son el pedido (si dice 3 colores son 3 prendas y el total se recalcula)
async function cambioPaso(env, store, chat, order, st, g, { body, media }) {
  const cant = units(g);
  const r = media ? { talla: '', colores: [] } : leerColores(body, [...storeColors(store), ...(order.items || []).map((i) => i.color)]);
  if (!g.length || (!r.colores.length && !r.talla)) {
    await aAsesora(env, store, chat, order, `Pedido #${order.number}: quiere cambiar algo y escribió «${clip(body || 'un archivo', 120)}»`);
    await setPaso(env, chat.id, null);
    return true;
  }
  const talla = r.talla || g[0].talla || '';
  // Solo la talla: mismos colores
  const final = r.colores.length ? r.colores : g.map((i) => ({ color: i.color, n: i.cantidad }));
  const nueva = final.reduce((a, c) => a + c.n, 0);
  const nuevos = final.map((c) => ({ producto: g[0].producto, talla, color: c.color, cantidad: c.n, ...(g[0].precio != null ? { precio: g[0].precio } : {}) }));
  const items = [...(order.items || []).filter((i) => sinT(i.producto) !== sinT(st.p)), ...nuevos];
  const set = { items: JSON.stringify(items), unidades: units(items) };
  let totalTxt = '';
  if (nueva !== cant) {
    const total = priceFor(nueva, cfgOf(store));
    if (!total) {
      await aAsesora(env, store, chat, order, `Pedido #${order.number}: quiere ${nueva} en vez de ${cant} y no hay precio para ${nueva} en Pedidos`);
      await setPaso(env, chat.id, null);
      return true;
    }
    set.total = total;
    totalTxt = ` · Total *${money(total)}*`;
  }
  const keys = Object.keys(set);
  await env.DB.prepare(`UPDATE orders SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).bind(...keys.map((k) => set[k]), now(), order.id).run();
  const resumen = `${nueva} ${g[0].producto}${talla ? ` talla ${talla}` : ''} · ${nuevos.map((x) => (x.cantidad > 1 ? `${x.cantidad} ${x.color}` : x.color)).join(', ')}`;
  await addEvent(env, order.id, 'edicion', `Cambio por WhatsApp: ${resumen}${set.total ? ` · total S/${set.total}` : ''}`);
  if (order.chat_id) await env.DB.prepare('UPDATE chats SET updated_at = ? WHERE id = ?').bind(now(), order.chat_id).run();
  await env.DB.prepare('UPDATE stores SET rev = rev + 1 WHERE id = ?').bind(store.id).run();
  const next = shape(await getOrder(env, order.id));
  const lima = st.sig !== 'agencia' && !st.volver;
  if (!lima) await out(env, store, chat, `¡Listo! ✅ Tu pedido quedó así:\n${resumen}${totalTxt}`);
  await seguirDespuesDeColores(env, store, chat, next, st.sig, `${resumen}${totalTxt}`, st.volver);
  return true;
}

// ✅ PROVINCIA en una tienda Shopify: si al pedido le falta el DNI o la agencia Shalom, se le pide a la clienta
// (lista de agencias de su ciudad para tocar). Lo elegido queda en el pedido.
export async function pedirSedeSiFalta(env, store, chatId) {
  if ((store.canal || 'mensajes') !== 'shopify' || store.status !== 'activo') return { skipped: 'no aplica' };
  const chat = await env.DB.prepare('SELECT * FROM chats WHERE id = ?').bind(chatId).first();
  if (!chat || chat.sim) return { skipped: 'sim' };
  const o = await env.DB.prepare(
    `SELECT * FROM orders WHERE chat_id = ? AND modo = 'agencia' AND status NOT IN (${CERRADOS.map(() => '?').join(', ')}) AND created_at > ? ORDER BY id DESC LIMIT 1`
  ).bind(chat.id, ...CERRADOS, now() - 7 * 864e5).first();
  if (!o) return { skipped: 'sin pedido de agencia' };
  if (String(o.sede || '').trim() && String(o.dni || '').trim()) return { skipped: 'ya tiene agencia' };
  if (!windowOpen(chat)) return { skipped: 'ventana', error: 'Le falta la agencia Shalom pero pasaron más de 24 h: escríbele con una plantilla.' };
  await addEvent(env, o.id, 'nota', 'Le faltaba la agencia Shalom: se le mandó la lista para que elija');
  await provinciaSiguiente(env, store, chat, o);
  return { ok: true };
}

// Recordatorio (una vez) si la clienta no respondió el paso: DNI, agencia o adelanto
export async function provinciaRecordar(env, job) {
  const store = await env.DB.prepare('SELECT * FROM stores WHERE id = ?').bind(job.store_id).first();
  const chat = await env.DB.prepare('SELECT * FROM chats WHERE id = ?').bind(job.chat_id).first();
  if (!store || !chat || chat.sim || store.status !== 'activo' || !windowOpen(chat)) return;
  const v = await getVars(env, chat.id);
  const st = v.__shp;
  if (!st || st.paso !== job.node_id || st.rec === st.paso) return;
  // Si escribió algo después de que se le pidió, ya lo ve la asesora
  const resp = await env.DB.prepare("SELECT 1 FROM messages WHERE chat_id = ? AND direction = 'in' AND created_at > ? LIMIT 1").bind(chat.id, st.at || job.created_at).first();
  if (resp) return;
  const order = shape(await getOrder(env, st.o));
  if (!order || CERRADOS.includes(order.status)) return;
  const first = String(order.nombre || '').trim().split(/\s+/)[0];
  const hola = first ? `${first}, ` : '';
  const cur = CUR(st.c === 'olva' || order.courier === 'olva' ? 'olva' : 'shalom');
  if (st.paso === 'cambio') {
    await out(env, store, chat, `${hola}¿qué colores quieres para tu pedido? 🎨 Escríbemelos y te lo dejo listo 😊`);
  } else if (st.paso === 'colores' || st.paso === 'colores_txt' || st.paso === 'colores_n') {
    const u = colorUnico(order);
    if (!u) return;
    await out(env, store, chat, `${hola}¿tus ${u.cantidad} ${u.producto} van todos en *${u.color}* o en colores distintos? 🎨`, {
      buttons: [{ id: 'shp:col:ok', title: 'Así está bien' }, { id: 'shp:col:otros', title: 'Colores distintos' }],
    });
  } else if (st.paso === 'dni') await out(env, store, chat, `${hola}para enviar tu pedido por ${cur} solo me falta tu *DNI* 🪪 ¿Me lo compartes? 😊`);
  else if (st.paso === 'sede' && st.opts?.length) {
    await out(env, store, chat, `${hola}tu pedido ya está listo 🛍️ Solo falta que elijas la agencia ${cur} donde lo recoges 📍👇`, {
      list: { button: 'Ver agencias', rows: st.opts.map((o, i) => ({ id: `shp:ag:${i}`, title: o.t, description: (o.d || String(o.full || '').split(' — ')[1] || '').slice(0, 72) || undefined })) },
    });
  } else if (st.paso === 'zona' && st.zonas?.length) {
    await out(env, store, chat, `${hola}tu pedido ya está listo 🛍️ ¿En qué ${st.nivel || 'zona'} lo recoges? Así te muestro las agencias ${cur} 📍👇`, {
      list: { button: 'Elegir', rows: st.zonas.map((z, i) => ({ id: `shp:z:${i}`, title: titulo(z).slice(0, 24) })) },
    });
  } else if (st.paso === 'sede_txt') await out(env, store, chat, `${hola}¿en qué agencia ${cur} de tu ciudad lo recoges? 📍 Escríbeme el distrito o el nombre de la agencia.`);
  else if (st.paso === 'pago') {
    const s = await loadSettings(env, store.id);
    if (!s.pay_yape) return;
    await out(env, store, chat, `${hola}tu pedido está separado 🛍️ Para despacharlo hoy solo falta el adelanto de *${money(order.adelanto || cfgOf(store).adelanto || 30)}* 💸\n📲 Yape o Plin: *${s.pay_yape}*${s.pay_titular ? `\n👤 A nombre de: *${s.pay_titular}*` : ''}\nEnvíame la captura por aquí 📸💕`);
  } else return;
  await addEvent(env, order.id, 'mensaje', `Recordatorio: ${st.paso === 'pago' ? 'adelanto' : st.paso === 'dni' ? 'DNI' : st.paso.startsWith('colores') ? 'colores' : `agencia ${cur}`}`);
  v.__shp = { ...st, rec: st.paso };
  await env.DB.prepare('UPDATE chats SET bot_vars = ?, updated_at = ? WHERE id = ?').bind(JSON.stringify(v), now(), chat.id).run();
}
