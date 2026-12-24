// Antes de poner ✅ LIMA / ✅ PROVINCIA (15 dic 2026, pedido de Jordan):
// 1) La etiqueta tiene que ser la del pedido: un formulario de provincia (agencia Shalom/Olva, DNI, adelanto) solo acepta
//    ✅ PROVINCIA y uno de Lima (dirección, «Envío para: Lima») solo ✅ LIMA. Si no, en Despacho salían etiquetas de Lima
//    con agencia Shalom.
// 2) Cada prenda tiene que tener su talla y su color, y las prendas tienen que sumar lo que dice el formulario. Si falta,
//    sale una ventanita para completarlo a mano (o pedírselo a la clienta) y recién se agenda.
import { now, fail, clip } from './util.js';
import { draftFromChat, varsFromForm, storeColors, units, priceFor, cfgForChat, cantidadNoCuadra, addEvent, shape, esFormLima, mandaFormLima } from './orders.js';
import { aplicarFix } from './agendar.js';

const parse = (s) => {
  try {
    return JSON.parse(s || '{}') || {};
  } catch {
    return {};
  }
};
export const ultimoForm = (env, chatId) =>
  env.DB.prepare("SELECT body, created_at FROM messages WHERE chat_id = ? AND direction = 'out' AND body LIKE '%Pedido:%' AND (body LIKE '%Cantidad%' OR body LIKE '%Monto total%') ORDER BY id DESC LIMIT 1").bind(chatId).first();
// (16 dic) La clienta cambió de destino DESPUÉS de que se creó el pedido (pedido de Shalom y luego formulario de Lima):
// manda el formulario nuevo, si el pedido todavía no salió.
export const SIN_SALIR = ['nuevo', 'por_pagar', 'confirmado', 'validado', 'reprogramado'];
export function zonaNueva(o, f, cfg) {
  if (!o || o.guia || !SIN_SALIR.includes(o.status) || !f?.body || !(f.created_at > o.created_at)) return null;
  const z = zonaDeTexto(f.body, cfg);
  const actual = o.modo === 'lima' ? 'lima' : 'provincia';
  return z && z !== actual ? z : null;
}
const abierto = (env, chatId) =>
  env.DB.prepare("SELECT * FROM orders WHERE chat_id = ? AND status NOT IN ('cancelado') AND created_at > ? ORDER BY id DESC LIMIT 1").bind(chatId, now() - 7 * 864e5).first();
export const AVISO_CANT = '⚠️ Revisar: el formulario decía';

// ¿El formulario es de provincia o de Lima? null = no se sabe (no se revisa)
export function zonaDeTexto(body, cfg) {
  const t = String(body || '');
  if (!t.trim()) return null;
  if (esFormLima(t, cfg)) return 'lima'; // aunque haya dejado un adelanto
  if (/^\s*(?:shalom|olva|sede)\s*:/im.test(t) || /\bDNI\s*:/i.test(t) || /monto\s+restante|adelanto\s*:/i.test(t)) return 'provincia';
  if (/env[ií]o\s+para\s*:\s*lima/i.test(t) || /direcci[oó]n\s*:/i.test(t)) return 'lima';
  return null;
}

async function armar(env, store, chat) {
  const cfg = cfgForChat(store, chat);
  const vars = parse(chat.bot_vars);
  const fix = vars.__fix || {};
  const o = await abierto(env, chat.id);
  const f = await ultimoForm(env, chat.id);
  const fv = f?.body ? varsFromForm(f.body) : {};
  let zona = null;
  if (o && !o.guia) zona = zonaNueva(o, f, cfg) || (mandaFormLima(o, f, cfg) ? 'lima' : null) || (o.modo === 'lima' ? 'lima' : 'provincia');
  else if (!o) zona = zonaDeTexto(f?.body, cfg) || (vars.sede_shalom || vars.dni ? 'provincia' : vars.direccion ? 'lima' : null);
  // Lo que completó la asesora en la ventanita de provincia (agencia + DNI) manda: ya es de provincia
  if (fix.sede_shalom && fix.dni) zona = 'provincia';
  let items;
  let aviso = null;
  if (o) {
    items = shape(o).items;
    if (String(o.notas || '').includes(AVISO_CANT)) aviso = String(o.notas).split('\n').find((l) => l.includes(AVISO_CANT));
  } else {
    const v = { ...vars, ...fv };
    aplicarFix(v);
    const d = draftFromChat({ ...chat, bot_vars: JSON.stringify(v) }, store);
    items = Array.isArray(fix.items) && fix.items.length ? fix.items : d.items;
    if (!(Array.isArray(fix.items) && fix.items.length)) {
      const nc = cantidadNoCuadra(v, items);
      if (nc) aviso = `El formulario dice ${nc.dice} prendas y los colores anotados suman ${nc.colores}.`;
    }
  }
  return { o, f, zona, items, aviso, cfg };
}

// Qué le falta a cada prenda
function faltas(store, items, aviso) {
  const ropa = store.rubro !== 'simple';
  const conColor = ropa || storeColors(store).length > 0 || items.some((i) => String(i.color || '').trim());
  const out = [];
  if (!items.length || !units(items)) out.push('No hay prendas en el pedido.');
  items.forEach((it, i) => {
    const q = [];
    if (ropa && !String(it.talla || '').trim()) q.push('talla');
    if (conColor && !String(it.color || '').trim()) q.push('color');
    if (q.length) out.push(`Prenda ${i + 1}: falta ${q.join(' y ')}`);
  });
  if (aviso) out.push(aviso.replace(/^⚠️\s*Revisar:\s*/, ''));
  return out;
}

// { ok:true } o { ok:false, tipo:'zona'|'prendas', … }
export async function revisarAgendar(env, store, chat, zona, { sinZona = false } = {}) {
  const a = await armar(env, store, chat);
  if (a.o?.guia) return { ok: true };
  if (!sinZona && a.zona && a.zona !== zona) {
    return {
      ok: false, tipo: 'zona', es: a.zona, pusiste: zona,
      motivo: a.zona === 'provincia'
        ? 'Este pedido es de PROVINCIA: tiene agencia Shalom/Olva, DNI o adelanto. Ponle ✅ PROVINCIA.'
        : 'Este pedido es de LIMA: tiene dirección y no tiene agencia ni DNI. Ponle ✅ LIMA.',
      form: a.f?.body ? clip(a.f.body, 1500) : null,
      // «Es de Lima: agendar en Lima»: siempre, salvo que el pedido ya haya salido
      puede_lima: a.zona === 'provincia' && (!a.o || SIN_SALIR.includes(a.o.status)),
    };
  }
  const falta = faltas(store, a.items, a.aviso);
  if (!falta.length) return { ok: true };
  return {
    ok: false, tipo: 'prendas', falta,
    items: a.items.map((i) => ({ producto: i.producto || a.cfg.producto || '', talla: i.talla || '', color: i.color || '', cantidad: Number(i.cantidad) || 1 })),
    colores: storeColors(store),
    ropa: store.rubro !== 'simple',
    producto: a.cfg.producto || '',
    form: a.f?.body ? clip(a.f.body, 1500) : null,
  };
}

// Guarda las prendas que completó la asesora: en el pedido abierto o en el chat (para cuando se cree el pedido)
export async function guardarPrendas(env, store, chat, b, userId) {
  const ropa = store.rubro !== 'simple';
  const conColor = ropa || storeColors(store).length > 0;
  const items = (Array.isArray(b.items) ? b.items : []).slice(0, 30).map((i) => ({
    producto: clip(String(i.producto || '').trim(), 80),
    talla: clip(String(i.talla || '').trim().toUpperCase(), 20),
    color: clip(String(i.color || '').trim(), 30),
    cantidad: Math.max(1, Math.min(50, parseInt(i.cantidad, 10) || 1)),
  })).filter((i) => i.producto || i.talla || i.color);
  if (!items.length) fail(400, 'Agrega al menos una prenda.');
  items.forEach((it, i) => {
    if (ropa && !it.talla) fail(400, `Prenda ${i + 1}: falta la talla.`);
    if (conColor && !it.color) fail(400, `Prenda ${i + 1}: falta el color.`);
  });
  const a = await armar(env, store, chat);
  for (const it of items) if (!it.producto) it.producto = a.cfg.producto || 'Producto';
  const u = units(items);
  const txt = (arr) => arr.map((i) => `${i.cantidad} ${[i.talla, i.color].filter(Boolean).join(' ')}`).join(', ');
  if (a.o && !a.o.guia) {
    const antes = shape(a.o).items;
    const total = u !== units(antes) ? priceFor(u, a.cfg) || a.o.total : a.o.total;
    const notas = String(a.o.notas || '').split('\n').filter((l) => !l.includes(AVISO_CANT)).join('\n');
    await env.DB.prepare('UPDATE orders SET items = ?, total = ?, notas = ?, updated_at = ? WHERE id = ?').bind(JSON.stringify(items), total, notas, now(), a.o.id).run();
    await addEvent(env, a.o.id, 'edicion', `Prendas confirmadas antes de agendar: ${txt(antes) || 'vacío'} → ${txt(items)}${total !== a.o.total ? ` · total S/${a.o.total} → S/${total}` : ''}`, userId);
  } else {
    const vars = parse(chat.bot_vars);
    vars.__fix = { ...(vars.__fix || {}), items };
    await env.DB.prepare('UPDATE chats SET bot_vars = ?, updated_at = ? WHERE id = ?').bind(JSON.stringify(vars), now(), chat.id).run();
    chat = { ...chat, bot_vars: JSON.stringify(vars) };
  }
  return revisarAgendar(env, store, chat, a.zona || 'lima');
}
