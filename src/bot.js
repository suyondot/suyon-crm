// Bot Suyon AI: corre los flujos (bloques), los seguimientos y la IA Suyon.
// Todo es por tienda. Se activa desde el webhook (mensaje entrante) y desde el cron de cada minuto.
import { entregaAdd, textoDia, horarioDia, seccionDiasEsp } from './dias-esp.js';
import { marcarResolver, motivoDe, quitarAvisoVenta } from './resolver.js';
import { now, clip, windowOpen, DEFAULT_TZ, localParts, tzOffset, localDay, HttpError, titulo, sedeCorta } from './util.js';
import { sendText, uploadMedia, sendMediaById, kindForMime, sendButtons, sendList } from './whatsapp.js';
import { PROMPT_PANTALON, KNOWLEDGE_PANTALON, PROMPT_GENERICO } from './bot-template.js';
import { iaAllowed, anthropicKeyFor } from './billetera.js';
import { fechaValida, proximosDias, diaTexto, programarFecha, fechaRecordar } from './fecha.js';
import { zonasSin, draftFromChat, insertOrder, cfgOf, cfgForChat, varsFromForm, modoFor, pedidoAbierto, preciosDeChat, adelantoPara, lugarLima, parseColores, priceFor, storeColors, avisoCantidad, shape, itemsText, MODOS, addEvent, stockAhora, itemsFromVars, esFormLima, distritoDeForm } from './orders.js';
import { conCodigoEmpaque } from './empaque.js';
import { separarCintura, cinturasDelChat, formConCintura } from './cintura.js';
import { agenciesNear, agenciesIn, agencyOptions, matchAgency, agenciesByPoint } from './shalom.js';
const COURIER = { shalom: 'Shalom', olva: 'Olva' };
import { onOrderCreated } from './automations.js';
import { storeBlocked, loadPlan, priceText } from './billing.js';
import { addSpend, marcarSinSaldo, marcarRespondio } from './saldo.js';

const MIN = 60e3;
const MAX_STEPS = 40;

export const NODE_TYPES = ['start', 'send', 'recognize', 'condition', 'action', 'delay', 'ia', 'handoff', 'goto'];

// Precios por millón de tokens (US$), vistos el 2 nov 2026
export const IA_MODELS = {
  'claude-haiku-5-5': { provider: 'anthropic', name: 'Claude Haiku 5.5', in: 0.1, out: 0.5 },
  'gpt-5-mini': { provider: 'openai', name: 'GPT-5 mini', in: 0.25, out: 2.0 },
};

export const DEFAULT_SETTINGS = {
  bot_on: 0,
  audience: 'equipo', // equipo = solo números de prueba · todas
  test_numbers: '',
  ia_model: 'claude-haiku-5-5',
  ia_secret: 'ANTHROPIC_API_KEY',
  ia_daily_cap: 3,
  ia_prompt: null,
  ia_knowledge: null,
  ia_delay_s: 5,
  ia_history: 50,
  ia_follow_min: 30,
  ia_follow_text: '¿Te quedó alguna duda, bella? 💕 Cuéntame y te ayudo con tu pedido 😊',
  ia_follow_auto: 1, // 1 = el seguimiento pregunta lo que falta (talla, colores, distrito, datos, adelanto)
  postventa_on: 0, // (apagado desde el 4 dic 2026: con pedido agendado el bot no responde) 1 = con el bot en pausa y el pedido ya agendado, la IA responde sus dudas (medidas, talla, cuándo llega)
  pay_yape: '',
  pay_titular: '',
  pay_bcp: '',
  pay_cci: '',
  corte_h: 13, // pedidos de Lima confirmados antes de esta hora llegan HOY
  entrega_sab: 1, // sábado se entrega (con la misma hora de corte)
  entrega_dom: 0, // domingo no se entrega
  entrega_horario: 'entre 2 y 8 p.m.',
  voz_on: 1, // notas de voz → texto (necesita el secreto OPENAI_API_KEY)
};

/* ---------------- Utilidades ---------------- */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function limaParts(t = now(), tz = DEFAULT_TZ) {
  return localParts(t, tz);
}

// Si la hora cae fuera del horario permitido, la pasa al siguiente inicio de horario (hora de la tienda)
export function fitWindow(t, fromH, toH, tz = DEFAULT_TZ) {
  if (fromH == null || toH == null) return t;
  const p = localParts(t, tz);
  if (p.h >= fromH && p.h < toH) return t;
  const off = tzOffset(t, tz);
  return Date.UTC(p.y, p.mo - 1, p.d + (p.h >= toH ? 1 : 0), fromH) - off;
}

// Seguimiento de la IA según el paso en que se quedó la clienta (antes era siempre «¿Te quedó alguna duda?»)
// «No gracias», «no deseo», «fuera de mi presupuesto»…: la clienta dijo que no.
// Se usa para no seguir mandándole seguimientos (en el 912 una clienta recibió «¿Qué talla usas?» 3 veces después de decir que no).
const RECHAZO = [
  /\bno,? (gracias|grax|grs|muchas gracias)\b/,
  /\bno (deseo|quiero|me interesa|estoy interesad|necesito|voy a comprar|lo voy a comprar|lo quiero)\b/,
  /\b(ya )?no (gracias|deseo|me interesa)\b/,
  /\bya no (lo |la |los |las )?(quiero|deseo|voy a querer)\b/,
  /\b(fuera de|no me alcanza|no entra en) (mi |el )?presupuesto\b/,
  /\bno tengo (presupuesto|dinero|plata)\b/,
  /\b(por ahora|x ahora|de momento) no\b|\bno,? por ahora\b|\ben otra (ocasion|oportunidad)\b/,
  /\b(deje|dejen|deja) de (escribir|mandar|enviar)\b|\bno me (escriban|escribas|manden|envien)\b/,
];
export function esRechazo(text) {
  const t = String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (!t || t.length > 90) return false; // mensajes largos casi siempre traen otra cosa (dudas, pedido)
  if (/\b(talla|color|colores|quiero (llevar|comprar|pedir)|separa|cuanto|precio|envio|delivery)\b/.test(t) && !/presupuesto/.test(t)) return false;
  return RECHAZO.some((re) => re.test(t));
}

// Qué ya avanzó la conversación según lo que la IA misma escribió (la IA a veces no guarda colores/destino en sus datos)
export function avanceDe(textosIA) {
  const t = (textosIA || []).join('\n');
  const ultimoPide = [...(textosIA || [])].reverse().find((x) => /nombre(?: y apellido)?\s*:/i.test(x)) || '';
  const pidio = /nombre(?: y apellido)?\s*:/i.test(ultimoPide) ? (/direcci[oó]n:/i.test(ultimoPide) ? 'lima' : /dni:/i.test(ultimoPide) ? 'prov' : '') : '';
  // Si ya pidió los datos, los colores ya pasaron
  return { eligio: !!pidio || /total( con tu promo)?:? ?s\/|excelente elecci[oó]n|pedido:/i.test(t), pidio };
}

export function followText(settings, vars, { ropa = true, captura = false, avance = {} } = {}) {
  const fixed = String(settings.ia_follow_text || '').trim();
  if (Number(settings.ia_follow_auto) === 0) return fixed;
  const has = (k) => !!String(vars[k] || '').trim() || (k === 'colores' && avance.eligio);
  const p = /preciosa|bella|linda/i.test(fixed) ? ', preciosa' : '';
  if (has('sede_shalom') && !captura) return `¿Pudiste hacer el adelanto${p}? 💜 Apenas me mandes la captura, separo tu pedido y sale en el próximo despacho 📦`;
  // Se pregunta lo que falta EN ORDEN: talla → colores → distrito/ciudad → datos (aunque ya haya dicho su ciudad)
  if (ropa && !has('talla')) return `¿Qué talla usas${p}? 😊 Dime tu talla de jean (28, 30, 32…) y te muestro los colores que te quedan 👇`;
  if (ropa && !has('colores')) return `¿Cuáles colores te gustaron más${p}? 😍 Dime cuáles y te digo el total con tu promo 💕`;
  if (!ropa && !has('cantidad')) return fixed;
  // La IA ya pidió los datos: se le recuerdan esos mismos (no se vuelve a preguntar colores ni distrito)
  if (avance.pidio === 'lima' && (!has('nombre') || !has('direccion'))) return `Para agendar tu pedido solo me faltan tus datos${p} 😊\n\nNombre:\nDirección:`;
  if (avance.pidio === 'prov' && (!has('nombre') || !has('dni'))) return `Para separar tu pedido solo me faltan tus datos${p} 😊\n\nNombre y apellido:\nDNI:`;
  const dest = String(vars.destino || '').trim();
  const lima = /\b(lima|callao)\b/i.test(dest) || (has('distrito') && !dest);
  if (!has('distrito') && (!dest || /^(lima|callao)( metropolitana)?$/i.test(dest))) return dest ? `¿En qué distrito te lo llevamos${p}? 🛵 Así te digo si te llega hoy o mañana 😊` : `¿A qué distrito o ciudad te lo enviamos${p}? 🚚 Así te digo cuándo te llega 😊`;
  if (lima && (!has('nombre') || !has('direccion'))) return `Para agendar tu pedido solo me faltan tus datos${p} 😊\n\nNombre:\nDirección:`;
  if (!lima && (!has('nombre') || !has('dni'))) return `Para separar tu pedido solo me faltan tus datos${p} 😊\n\nNombre y apellido:\nDNI:`;
  return fixed;
}

export function norm(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9ñ ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function fill(text, vars) {
  return String(text || '').replace(/\{(\w+)\}/g, (m, k) => (vars[k] != null && vars[k] !== '' ? String(vars[k]) : m));
}

// Reconoce un valor (talla) sin IA. Si hay varios, se queda con el último de la lista (la talla más grande).
// Como lo escriben a veces («esmol» = small, «midium» = medium…): se pasa a la palabra que está en la lista
const HABLADO = { esmol: 'small', smol: 'small', smal: 'small', esmall: 'small', esmoll: 'small', smoll: 'small', midium: 'medium', mediun: 'medium', medim: 'medium', midiun: 'medium', larch: 'large', larg: 'large', larsh: 'large' };

export function recognize(text, options) {
  const n = norm(text).split(' ').map((w) => HABLADO[w] || w).join(' ');
  if (!n) return null;
  const tokens = n.split(' ');
  const hits = new Set();
  options.forEach((opt, i) => {
    for (const w of opt.words || []) {
      const ww = norm(w);
      if (!ww) continue;
      if (n === ww) hits.add(i);
      else if (ww.includes(' ') ? (' ' + n + ' ').includes(' ' + ww + ' ') : tokens.includes(ww)) {
        // Letras sueltas (s, m, l) solo cuentan en mensajes cortos o con «talla/soy/uso» delante
        if (/^[a-z]{1,3}$/.test(ww) && !/^\d+$/.test(ww)) {
          const idx = tokens.indexOf(ww);
          const prev = tokens[idx - 1];
          if (tokens.length <= 3 || ['talla', 'soy', 'uso', 'es', 'la'].includes(prev)) hits.add(i);
        } else hits.add(i);
      }
    }
  });
  // Números de jean mayores a 40 → la última opción (XL)
  for (const tk of tokens) if (/^\d{2}$/.test(tk) && Number(tk) > 40 && Number(tk) <= 50) hits.add(options.length - 1);
  if (!hits.size) return null;
  return options[Math.max(...hits)].value;
}

/* ---------------- Datos ---------------- */

export const CLAVES_SISTEMA = ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY'];

export async function loadSettings(env, storeId) {
  const row = await env.DB.prepare('SELECT * FROM bot_settings WHERE store_id = ?').bind(storeId).first();
  const st = await env.DB.prepare('SELECT s.timezone, s.language, s.hour12, s.order_cfg, s.ia_ajena, co.plan_status FROM stores s LEFT JOIN companies co ON co.id = s.company_id WHERE s.id = ?').bind(storeId).first();
  const saved = Object.fromEntries(Object.entries(row || {}).filter(([k, v]) => v != null || DEFAULT_SETTINGS[k] == null));
  // Las tiendas de Jordan (empresas sin cobro) usan su prompt «Ventas pantalón» por defecto; las de alumnos, uno genérico
  const own = !st?.plan_status || st.plan_status === 'free';
  return { ...DEFAULT_SETTINGS, ...saved, timezone: st?.timezone || DEFAULT_TZ, language: st?.language || 'es', hour12: st?.hour12 ?? 1, store_id: storeId, __own: own, __ajena: !!st?.ia_ajena, __sin: cfgOf({ order_cfg: st?.order_cfg }).sin_cobertura, __prov_corte: Number(cfgOf({ order_cfg: st?.order_cfg }).al_agendar?.prov_corte_h ?? 14) };
}

export async function loadFlow(env, flowId) {
  const f = await env.DB.prepare('SELECT * FROM bot_flows WHERE id = ?').bind(flowId).first();
  if (!f) return null;
  return { ...f, graph: JSON.parse(f.graph) };
}

const nodeOf = (flow, id) => (id ? flow.graph.nodes.find((n) => n.id === id) : null);

async function saveState(env, chatId, st) {
  const sets = [];
  const vals = [];
  for (const k of ['bot_flow_id', 'bot_node', 'bot_wait', 'bot_vars', 'bot_paused', 'handler', 'bot_ag']) {
    if (k in st) {
      sets.push(`${k} = ?`);
      vals.push(k === 'bot_vars' ? JSON.stringify(st[k] || {}) : st[k]);
    }
  }
  if (!sets.length) return;
  await env.DB.prepare(`UPDATE chats SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`).bind(...vals, now(), chatId).run();
}

const bump = (env, storeId) => env.DB.prepare('UPDATE stores SET rev = rev + 1 WHERE id = ?').bind(storeId).run();

// En el simulador los avisos salen dentro del chat de prueba, no en Avisos
async function alertFor(env, store, chat, payload) {
  if (chat?.sim) {
    const t = now();
    await env.DB.prepare(`INSERT INTO messages (chat_id, store_id, direction, sender, type, body, status, created_at, updated_at) VALUES (?, ?, 'out', 'sys', 'text', ?, 'sent', ?, ?)`)
      .bind(chat.id, store.id, clip(payload.title + (payload.body ? ' · ' + payload.body : ''), 600), t, t).run();
    return;
  }
  return notify(env, store.id, { ...payload, chatId: 'chatId' in payload ? payload.chatId : chat?.id ?? null });
}

export async function notify(env, storeId, { kind, chatId = null, title, body = null, dedupe = false }) {
  if (dedupe) {
    const dup = await env.DB.prepare('SELECT id FROM notifications WHERE store_id = ? AND kind = ? AND title = ? AND read_at IS NULL AND created_at > ?')
      .bind(storeId, kind, title, now() - 864e5).first();
    if (dup) return;
  }
  await env.DB.prepare('INSERT INTO notifications (store_id, kind, chat_id, title, body, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(storeId, kind, chatId, clip(title, 200), body ? clip(body, 600) : null, now()).run();
  await bump(env, storeId);
}

async function count(env, flowId, nodeId) {
  await env.DB.prepare(
    'INSERT INTO bot_counts (flow_id, node_id, entered) VALUES (?, ?, 1) ON CONFLICT (flow_id, node_id) DO UPDATE SET entered = entered + 1'
  ).bind(flowId, nodeId).run();
}

async function labelId(env, storeId, name) {
  name = clip(String(name || '').trim(), 30);
  if (!name) return null;
  let l = await env.DB.prepare('SELECT id FROM labels WHERE store_id = ? AND name = ? COLLATE NOCASE').bind(storeId, name).first();
  if (!l) {
    await env.DB.prepare('INSERT OR IGNORE INTO labels (store_id, name, color, auto, sort, created_at) VALUES (?, ?, ?, 1, 99, ?)').bind(storeId, name, '--t-grey', now()).run();
    l = await env.DB.prepare('SELECT id FROM labels WHERE store_id = ? AND name = ? COLLATE NOCASE').bind(storeId, name).first();
  }
  return l?.id;
}

export async function addLabel(env, storeId, chatId, name) {
  const id = await labelId(env, storeId, name);
  const r = id ? await env.DB.prepare('INSERT OR IGNORE INTO chat_labels (chat_id, label_id, created_at) VALUES (?, ?, ?)').bind(chatId, id, now()).run() : null;
  if (r?.meta?.changes && /✅\s*(LIMA|PROVINCIA)/i.test(name)) await quitarAvisoVenta(env, chatId);
  await quitarPendientes(env, storeId, chatId, name);
}

// Al agendar o comprar, la etiqueta «pendiente» ya no va: ✅ LIMA quita LIMA PENDIENTE; ✅ PROVINCIA o COMPRÓ quitan YAPE PENDIENTE
export async function quitarPendientes(env, storeId, chatId, name) {
  const n = String(name || '').trim().toUpperCase();
  if (/✅\s*LIMA/.test(n)) await removeLabel(env, storeId, chatId, 'LIMA PENDIENTE');
  if (/✅\s*PROVINCIA/.test(n) || /^COMPR[OÓ]$/.test(n)) await removeLabel(env, storeId, chatId, 'YAPE PENDIENTE');
}

// LIMA PENDIENTE / YAPE PENDIENTE solas (pedido de Jordan): para que el equipo vea quién está por agendar
//  · Lima: ya dio su distrito de Lima con cobertura, o la IA le mandó el formulario Lima
//  · Provincia: la IA le mandó el formulario Shalom (con el adelanto) y falta que pague
// Si ya está agendada (✅ LIMA / ✅ PROVINCIA) no se toca. Si cambia de Lima a provincia (o al revés), se cambia la etiqueta.
export function pendienteDe(store, vars, textos) {
  const t = String(textos || '');
  const form = /Pedido:/i.test(t);
  if (form && /Monto restante|Sede:|Shalom:/i.test(t)) return 'YAPE PENDIENTE';
  if (form && /Env[ií]o para:\s*Lima|Direcci[oó]n:/i.test(t)) return 'LIMA PENDIENTE';
  if (String(vars?.sede_shalom || '').trim()) return null;
  const d = String(vars?.distrito || '').trim();
  const dest = String(vars?.destino || '').trim();
  // Destino de otra región (Arequipa con distrito Miraflores) → no es Lima
  if (dest && !/\b(lima|callao)\b/i.test(normL(dest)) && !esDistritoLima(dest)) return null;
  const dis = [d, dest].find((x) => esDistritoLima(x));
  if (!dis && !(d && /\b(lima|callao)\b/i.test(dest))) return null;
  // Sin cobertura (Ancón, Lurín…) va por Shalom: no es Lima pendiente
  return modoFor({ ciudad: '', distrito: dis || d }, cfgOf(store)) === 'lima' ? 'LIMA PENDIENTE' : null;
}

// Distritos de Lima Metropolitana y Callao (sin tildes, en minúscula)
const DISTRITOS_LIMA = ['ancon', 'ate', 'vitarte', 'barranco', 'brena', 'carabayllo', 'chaclacayo', 'chorrillos', 'cieneguilla', 'comas', 'el agustino', 'independencia',
  'jesus maria', 'la molina', 'la victoria', 'cercado', 'lince', 'los olivos', 'lurigancho', 'chosica', 'lurin', 'magdalena', 'miraflores', 'pachacamac', 'pucusana',
  'pueblo libre', 'puente piedra', 'punta hermosa', 'punta negra', 'rimac', 'san bartolo', 'san borja', 'san isidro', 'san juan de lurigancho', 'sjl', 'san juan de miraflores', 'sjm',
  'san luis', 'san martin de porres', 'smp', 'san miguel', 'santa anita', 'santa maria del mar', 'santa rosa', 'santiago de surco', 'surco', 'surquillo', 'villa el salvador', 'ves',
  'villa maria del triunfo', 'vmt', 'callao', 'bellavista', 'carmen de la legua', 'la perla', 'la punta', 'ventanilla', 'mi peru', 'huaycan', 'manchay', 'canto grande', 'zarate',
  'collique', 'mangomarca', 'jicamarca'];
const normL = (x) => String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim();
export function esDistritoLima(x) {
  const t = ` ${normL(x)} `;
  if (t.trim().length < 3) return false;
  // «Miraflores Arequipa», «Bellavista San Martín»: si nombra otra región, no es Lima
  if (/ (arequipa|cusco|piura|trujillo|libertad|chiclayo|lambayeque|ica|junin|huancayo|puno|tacna|ancash|chimbote|huanuco|cajamarca|loreto|iquitos|ucayali|pucallpa|san martin tarapoto|tarapoto|moquegua|ayacucho|apurimac|tumbes|amazonas|madre de dios|pasco|huancavelica|huaral|huacho|barranca|canete|chancay|oyon|huaura|cajatambo|canta|yauyos|huarochiri|mala|chilca|imperial|paramonga|supe|churin) /.test(t)) return false;
  return DISTRITOS_LIMA.some((dname) => t.includes(` ${dname} `));
}

// Distrito de Lima que nombró la clienta (el más largo que coincida); «solo» = dijo «Lima» sin distrito
const NOMBRE_DISTRITO = { sjl: 'San Juan de Lurigancho', sjm: 'San Juan de Miraflores', smp: 'San Martín de Porres', ves: 'Villa El Salvador', vmt: 'Villa María del Triunfo' };
export function distritoLimaDe(x) {
  const t = ` ${normL(x)} `;
  if (t.trim().length < 3) return null;
  if (esDistritoLima(x)) {
    const d = DISTRITOS_LIMA.filter((n) => t.includes(` ${n} `)).sort((a, b) => b.length - a.length)[0].replace(/^vitarte$/, 'ate'); // «Ate Vitarte» / «Vitarte» = Ate
    const nombre = NOMBRE_DISTRITO[d] || d.replace(/(^|\s)\S/g, (c) => c.toUpperCase()).replace(/ (De|Del|La|El) /g, (m) => m.toLowerCase());
    return { texto: NOMBRE_DISTRITO[d] || d, nombre, solo: false };
  }
  if (/ lima /.test(t) && !/ (fuera de|provincia|no soy de|no es|no vivo en|no estoy en) lima /.test(t) && !/ provincia /.test(t)) return { texto: 'Lima', nombre: 'Lima', solo: true };
  return null;
}

// 📌 Listo para agendar (pedido de Jordan): sube arriba de la lista hasta que alguien abre el chat.
//  · Lima: nombre (basta el nombre, sin apellido: pedido de Jordan 12 dic) + dirección + colores, y es de Lima
//  · Provincia: nombre completo + DNI + mandó la captura del pago después del formulario
// Cada captura nueva lo vuelve a subir. Con ✅ LIMA / ✅ PROVINCIA ya no.
export async function marcarListo(env, chatId) {
  const chat = await env.DB.prepare('SELECT id, store_id, bot_vars, listo_at, sim FROM chats WHERE id = ?').bind(chatId).first();
  if (!chat) return null;
  const labs = (await chatLabels(env, chat.id)).map((x) => x.toUpperCase());
  if (labs.some((x) => /✅\s*(LIMA|PROVINCIA)/.test(x))) return null;
  let v = {};
  try {
    v = JSON.parse(chat.bot_vars || '{}') || {};
  } catch {}
  const f = await env.DB.prepare("SELECT id, body FROM messages WHERE chat_id = ? AND direction = 'out' AND body LIKE '%Pedido:%' AND (body LIKE '%Cantidad%' OR body LIKE '%Monto total%') ORDER BY id DESC LIMIT 1").bind(chat.id).first();
  if (f?.body) for (const [k, x] of Object.entries(varsFromForm(f.body))) if (!v[k]) v[k] = x;
  // Pedido de Shopify por Shalom (sin formulario de la IA): los datos salen del pedido
  const ord = await env.DB.prepare("SELECT nombre, dni, sede, modo, created_at FROM orders WHERE chat_id = ? AND status = 'por_pagar' ORDER BY id DESC LIMIT 1").bind(chat.id).first();
  if (ord) for (const k of ['nombre', 'dni']) if (!v[k] && ord[k]) v[k] = ord[k];
  const palabrasNombre = String(v.nombre || '').trim().split(/\s+/).filter((w) => w.length >= 2).length;
  if (!palabrasNombre) return null;
  const form = String(f?.body || '');
  const prov = /Monto restante|Sede:|Shalom:/i.test(form) || !!String(v.sede_shalom || '').trim() || ord?.modo === 'agencia';
  // Provincia sí necesita nombre completo (registro de la guía); Lima con el nombre basta
  if (prov && palabrasNombre < 2) return null;
  let at = null;
  if (prov) {
    if (!String(v.dni || '').trim()) return null;
    // La captura tiene que ser posterior al formulario o, en pedidos de Shopify, al primer mensaje que se le mandó por ese pedido
    let desdeId = f?.id || 0;
    if (!f && ord) desdeId = (await env.DB.prepare("SELECT MIN(id) AS id FROM messages WHERE chat_id = ? AND direction = 'out' AND created_at >= ?").bind(chat.id, ord.created_at).first())?.id || 0;
    const cap = await env.DB.prepare("SELECT id, created_at FROM messages WHERE chat_id = ? AND direction = 'in' AND type IN ('image', 'document') AND id > ? ORDER BY id DESC LIMIT 1").bind(chat.id, desdeId).first();
    if (!cap) return null;
    at = Math.max(cap.created_at, now() - 5e3);
  } else {
    const lima = /Env[ií]o para:\s*Lima/i.test(form) || esDistritoLima(v.distrito) || esDistritoLima(v.destino);
    if (!lima || !String(v.direccion || '').trim() || !String(v.colores || '').trim()) return null;
    if (chat.listo_at) return null; // en Lima sube una sola vez
    at = now();
  }
  if (chat.listo_at && chat.listo_at >= at) return null;
  await env.DB.prepare('UPDATE chats SET listo_at = ?, updated_at = ? WHERE id = ?').bind(at, now(), chat.id).run();
  await bump(env, chat.store_id);
  return at;
}

export async function ponerPendiente(env, store, chat, vars, textos) {
  const want = pendienteDe(store, vars, textos);
  if (!want) return null;
  const labs = (await chatLabels(env, chat.id)).map((x) => x.toUpperCase());
  if (labs.some((x) => /✅\s*(LIMA|PROVINCIA)/.test(x))) return null;
  if (want === 'YAPE PENDIENTE' && labs.some((x) => /^COMPR[OÓ]$/.test(x))) return null;
  if (labs.includes(want)) return null;
  await addLabel(env, store.id, chat.id, want);
  await removeLabel(env, store.id, chat.id, want === 'LIMA PENDIENTE' ? 'YAPE PENDIENTE' : 'LIMA PENDIENTE');
  await env.DB.prepare('UPDATE chats SET updated_at = ? WHERE id = ?').bind(now(), chat.id).run();
  await bump(env, store.id);
  return want;
}

export async function removeLabel(env, storeId, chatId, name) {
  const l = await env.DB.prepare('SELECT id FROM labels WHERE store_id = ? AND name = ? COLLATE NOCASE').bind(storeId, String(name || '').trim()).first();
  if (l) await env.DB.prepare('DELETE FROM chat_labels WHERE chat_id = ? AND label_id = ?').bind(chatId, l.id).run();
}

async function chatLabels(env, chatId) {
  const { results } = await env.DB.prepare('SELECT l.name FROM chat_labels cl JOIN labels l ON l.id = cl.label_id WHERE cl.chat_id = ?').bind(chatId).all();
  return results.map((r) => r.name);
}

export async function cancelJobs(env, chatId, filter = null) {
  let sql = 'UPDATE bot_jobs SET canceled_at = ? WHERE chat_id = ? AND done_at IS NULL AND canceled_at IS NULL';
  const vals = [now(), chatId];
  if (filter === 'reply') sql += " AND (cancel_on = 'reply' OR kind = 'ia_follow')";
  else if (filter === 'image') sql += " AND cancel_on IN ('reply', 'image')";
  else if (filter) {
    sql += ' AND seq_id = ?';
    vals.push(filter);
  }
  await env.DB.prepare(sql).bind(...vals).run();
}

/* ---------------- Enviar ---------------- */

async function assetFor(env, storeId, key) {
  return env.DB.prepare('SELECT * FROM bot_assets WHERE store_id = ? AND key = ?').bind(storeId, key).first();
}

// Manda un mensaje del bot o de la IA y lo deja en el chat como cualquier otro
export async function botSend(env, store, chat, item, { flowId, node, sender = 'bot', vars = {} }) {
  const fresh = await env.DB.prepare('SELECT * FROM chats WHERE id = ?').bind(chat.id).first();
  const sim = !!fresh.sim;
  if (!sim && !windowOpen(fresh)) return { ok: false, reason: 'ventana' };
  let type = 'text';
  let body = null;
  let asset = null;
  if (item.kind === 'text') {
    body = fill(item.text, vars).trim();
    if (!body) return { ok: false, reason: 'vacio' };
  } else {
    const key = fill(item.asset, vars);
    asset = await assetFor(env, store.id, key);
    if (!asset && item.opcional) return { ok: false, reason: 'archivo' }; // archivo opcional: si no lo subió, se salta sin aviso
    if (!asset) {
      await alertFor(env, store, fresh, { kind: 'archivo', chatId: null, title: `Falta subir el archivo «${key}»`, body: 'El bot se saltó ese archivo. Súbelo en Configuración → Bot Suyon AI → Archivos.', dedupe: true });
      return { ok: false, reason: 'archivo' };
    }
    type = item.kind === 'file' ? kindForMime(asset.mime) : item.kind || kindForMime(asset.mime);
    body = item.caption ? fill(item.caption, vars) : null;
    // WEBP = sticker (WhatsApp no acepta texto debajo de un sticker)
    if (/^image\/webp/i.test(asset.mime || '')) {
      type = 'sticker';
      body = null;
    }
  }
  // Botones para tocar (solo en textos): hasta 3 = botones, 4 a 10 = lista
  const opciones = type === 'text' && Array.isArray(item.opciones) ? item.opciones.map((o) => fill(String(o), vars).trim()).filter(Boolean).slice(0, 10) : [];
  const extra = opciones.length ? JSON.stringify({ opciones, boton: item.boton || null }) : null;
  const t = now();
  const r = await env.DB.prepare(
    `INSERT INTO messages (chat_id, store_id, direction, sender, type, body, media_key, media_mime, media_name, media_size, media_status, status, bot_flow_id, bot_node, extra, created_at, updated_at)
     VALUES (?, ?, 'out', ?, ?, ?, ?, ?, ?, ?, ?, 'sending', ?, ?, ?, ?, ?)`
  ).bind(chat.id, store.id, sender, type, body, asset?.r2_key || null, asset?.mime || null, asset?.name || null, asset?.size || null, asset ? 'ok' : null, sim ? null : flowId || null, node || null, extra, t, t).run();
  const msgId = r.meta.last_row_id;
  let ok = true;
  if (sim) {
    await env.DB.prepare("UPDATE messages SET status = 'read', updated_at = ? WHERE id = ?").bind(now(), msgId).run();
    await env.DB.prepare("UPDATE chats SET last_msg_at = ?, last_dir = 'out', updated_at = ? WHERE id = ?").bind(now(), now(), chat.id).run();
    return { ok: true, id: msgId };
  }
  try {
    let wamid;
    if (type === 'text' && opciones.length) wamid = await sendChoices(env, store, chat.wa_id, body, opciones, item.boton);
    else if (type === 'text') wamid = await sendText(env, store, chat.wa_id, body);
    else {
      let mediaId = asset.wa_media_id;
      if (!mediaId || !asset.wa_media_at || t - asset.wa_media_at > 20 * 864e5) {
        const obj = await env.MEDIA.get(asset.r2_key);
        if (!obj) throw new Error('El archivo ya no está guardado. Vuelve a subirlo.');
        mediaId = await uploadMedia(env, store, await obj.arrayBuffer(), asset.mime, asset.name);
        await env.DB.prepare('UPDATE bot_assets SET wa_media_id = ?, wa_media_at = ? WHERE id = ?').bind(mediaId, t, asset.id).run();
      }
      wamid = await sendMediaById(env, store, chat.wa_id, type, mediaId, { caption: body, filename: asset.name, mime: asset.mime });
    }
    await env.DB.prepare("UPDATE messages SET wamid = ?, status = 'sent', updated_at = ? WHERE id = ?").bind(wamid, now(), msgId).run();
  } catch (e) {
    ok = false;
    await env.DB.prepare("UPDATE messages SET status = 'failed', error = ?, updated_at = ? WHERE id = ?").bind(clip(e.message, 300), now(), msgId).run();
    await notify(env, store.id, { kind: 'error', chatId: chat.id, title: `No se pudo enviar (${node || 'bot'})`, body: e.message });
  }
  const label = { image: '📷 Foto', video: '🎥 Video', audio: '🎤 Audio', document: '📄 Documento', sticker: 'Sticker' }[type];
  const pv = clip(label ? (body ? `${label}: ${body}` : label) : (body || '').split('\n')[0], 120);
  await env.DB.prepare(
    `UPDATE chats SET last_msg_at = ?, last_preview = ?, last_dir = 'out', updated_at = ?,
       first_reply_at = CASE WHEN referral_at IS NOT NULL AND first_reply_at IS NULL THEN ? ELSE first_reply_at END WHERE id = ?`
  ).bind(now(), pv, now(), now(), chat.id).run();
  await bump(env, store.id);
  return { ok, id: msgId };
}

// «M · Jean 31-33» → título «M» y descripción «Jean 31-33» (la descripción solo se ve en listas)
export function splitOpt(o) {
  const [title, ...rest] = String(o).split(' · ');
  return { title: title.trim(), description: rest.join(' · ').trim() || null };
}

export function sendChoices(env, store, to, body, opciones, boton) {
  const opts = opciones.map(splitOpt);
  if (opts.length <= 3) return sendButtons(env, store, to, body, opts.map((o, i) => ({ id: `opt:${i}:${o.title}`.slice(0, 256), title: o.title })));
  return sendList(env, store, to, body, boton || 'Elegir', opts.map((o, i) => ({ id: `opt:${i}:${o.title}`.slice(0, 200), title: o.title, description: o.description })));
}

async function sendItems(env, store, chat, items, meta) {
  let i = 0;
  for (const it of items || []) {
    if (i++) await sleep(meta.gap ?? 600); // mantiene el orden en WhatsApp
    const r = await botSend(env, store, chat, it, meta);
    if (r.reason === 'ventana') return false;
  }
  return true;
}

/* ---------------- Correr el flujo ---------------- */

async function startSequence(env, store, chat, flow, seqId, t0 = now()) {
  const seq = (flow.graph.sequences || []).find((s) => s.id === seqId);
  if (!seq) return;
  await cancelJobs(env, chat.id, seqId);
  // «chain»: cada mensaje cuenta su tiempo desde el anterior (pedido de Jordan, 3 dic): se programa solo el primero
  const steps = seq.chain ? (seq.steps || []).slice(0, 1) : seq.steps || [];
  const stmts = steps.map((st, i) =>
    env.DB.prepare(
      `INSERT INTO bot_jobs (store_id, chat_id, flow_id, kind, seq_id, step, cancel_on, run_at, created_at) VALUES (?, ?, ?, 'seq', ?, ?, ?, ?, ?)`
    ).bind(store.id, chat.id, flow.id, seqId, i, seq.cancel_on || 'reply', fitWindow(t0 + (Number(st.after_min) || 0) * MIN, st.from_h, st.to_h, store.timezone), now())
  );
  if (stmts.length) await env.DB.batch(stmts);
}

async function doOps(env, store, chat, flow, ops, vars) {
  for (const op of ops || []) {
    const v = fill(op.label ?? op.value ?? '', vars);
    switch (op.op) {
      case 'add_label': await addLabel(env, store.id, chat.id, v); break;
      case 'remove_label': await removeLabel(env, store.id, chat.id, v); break;
      case 'set_var': if (op.var) vars[op.var] = v; break;
      case 'clear_var': if (op.var) delete vars[op.var]; break;
      case 'start_seq': await startSequence(env, store, chat, flow, op.seq); break;
      case 'stop_seq': await cancelJobs(env, chat.id, op.seq); break;
      case 'notify': await alertFor(env, store, chat, { kind: 'aviso', title: v || 'Aviso del bot' }); break;
    }
  }
}

function checkCondition(node, vars, labels, chat) {
  const rules = node.rules || [];
  if (!rules.length) return true;
  const test = (r) => {
    const val = String(fill(r.value || '', vars)).toLowerCase();
    let have;
    if (r.on === 'label') have = labels.map((x) => x.toLowerCase()).includes(val);
    else if (r.on === 'ad') have = r.op === 'any' ? !!chat.ad_id : String(chat.ad_id || '') === val;
    else {
      const cur = String(vars[r.var] ?? '').toLowerCase();
      have = r.op === 'contains' ? cur.includes(val) : r.op === 'set' ? cur !== '' : cur === val;
    }
    return r.not ? !have : have;
  };
  return node.mode === 'any' ? rules.some(test) : rules.every(test);
}

// Corre bloques desde nodeId hasta que uno espere (respuesta o tiempo) o se acabe el flujo
export async function runFrom(env, ctx, store, chatId, flow, nodeId, vars, triggerMsgId = null) {
  let chat = await env.DB.prepare('SELECT * FROM chats WHERE id = ?').bind(chatId).first();
  const settings = await loadSettings(env, store.id);
  // Desde qué mensaje de la clienta se cuenta lo «nuevo» (para no perder lo que escriba mientras el bot envía)
  let since = triggerMsgId || (chat.sim ? 0 : await newestIn(env, chatId));
  let id = nodeId;
  for (let step = 0; id && step < MAX_STEPS; step++) {
    const node = nodeOf(flow, id);
    if (!node) break;
    if (!chat.sim) await count(env, flow.id, node.id);
    const meta = { flowId: flow.id, node: node.id, vars };
    switch (node.type) {
      case 'start':
        for (const l of node.labels || []) await addLabel(env, store.id, chat.id, fill(l, vars));
        id = node.next;
        break;
      case 'send': {
        // El primer mensaje ya traía la respuesta (ej. «precio y colores en talla L»): no se pregunta, se sigue
        if (node.wait && vars.__primer) {
          const nx = nodeOf(flow, node.next);
          const primer = vars.__primer;
          delete vars.__primer;
          if (nx?.type === 'recognize' && (nx.from || 'respuesta') === (node.save_to || 'respuesta') && recognize(primer, nx.options || [])) {
            vars[node.save_to || 'respuesta'] = primer;
            // Ya respondió lo que se iba a preguntar: el seguimiento de esa pregunta («dime tu talla») no va
            await cancelJobs(env, chat.id, 'reply');
            id = node.next;
            break;
          }
        }
        const ok = await sendItems(env, store, chat, node.items, meta);
        if (node.wait) {
          await saveState(env, chat.id, { bot_flow_id: flow.id, bot_node: node.id, bot_wait: 1, bot_vars: vars, handler: 'bot' });
          // La clienta escribió mientras el bot mandaba (ej. «Precio??» entre la foto y la pregunta de talla):
          // ese mensaje llegó cuando el bot todavía no esperaba nada y se perdía. Se toma como su respuesta.
          const late = chat.sim ? null : await lateReplies(env, chat.id, since);
          if (late) {
            const cl = await env.DB.prepare('UPDATE chats SET bot_wait = 0 WHERE id = ? AND bot_wait = 1 AND bot_node = ?').bind(chat.id, node.id).run();
            if (cl.meta?.changes) {
              await cancelJobs(env, chat.id, 'reply');
              vars[node.save_to || 'respuesta'] = late.text;
              await saveState(env, chat.id, { bot_vars: vars });
              triggerMsgId = since = late.id;
              id = node.next;
              break;
            }
          }
          return;
        }
        id = ok ? node.next : null;
        break;
      }
      case 'recognize': {
        const val = recognize(vars[node.from || 'respuesta'], node.options || []);
        if (val) {
          vars[node.var || 'talla'] = val;
          id = (node.options.find((o) => o.value === val) || {}).next || node.next;
        } else id = node.next_other;
        break;
      }
      case 'condition':
        id = checkCondition(node, vars, await chatLabels(env, chat.id), chat) ? node.next : node.next_no;
        break;
      case 'action':
        await doOps(env, store, chat, flow, node.ops, vars);
        id = node.next;
        break;
      case 'goto':
        id = node.target;
        break;
      case 'delay': {
        const at = fitWindow(now() + (Number(node.minutes) || 1) * MIN, node.from_h, node.to_h, store.timezone);
        await env.DB.prepare(`INSERT INTO bot_jobs (store_id, chat_id, flow_id, kind, node_id, cancel_on, run_at, created_at) VALUES (?, ?, ?, 'resume', ?, ?, ?, ?)`)
          .bind(store.id, chat.id, flow.id, node.next || null, node.cancel_on_reply ? 'reply' : 'none', at, now()).run();
        await saveState(env, chat.id, { bot_flow_id: flow.id, bot_node: node.id, bot_wait: 3, bot_vars: vars, handler: 'bot' });
        return;
      }
      case 'handoff': {
        if (node.message) await botSend(env, store, chat, { kind: 'text', text: node.message }, meta);
        for (const l of node.labels || []) await addLabel(env, store.id, chat.id, fill(l, vars));
        await cancelJobs(env, chat.id);
        await saveState(env, chat.id, { bot_flow_id: flow.id, bot_node: node.id, bot_wait: 0, bot_vars: vars, bot_paused: 1, handler: 'asesora' });
        await env.DB.prepare('UPDATE chats SET unread = MAX(unread, 1), updated_at = ? WHERE id = ?').bind(now(), chat.id).run();
        // Compró: la IA deja el pedido armado con lo que guardó (la asesora lo revisa y lo valida)
        const compro = (node.labels || []).some((l) => /COMPR[OÓ]/i.test(l));
        if (compro && !node.no_order) await orderFromBot(env, store, chat.id, vars);
        // 🆘 Pasó a la asesora por algo que no es una venta (pidió persona, reclamo, caso especial): queda Por resolver
        if (!compro && node.id !== 'error_ia' && !chat.sim) {
          const ult = await env.DB.prepare("SELECT body, transcript FROM messages WHERE chat_id = ? AND direction = 'in' ORDER BY id DESC LIMIT 3").bind(chat.id).all();
          const txt = (ult.results || []).reverse().map((m) => m.transcript || m.body || '').filter(Boolean).join(' · ');
          await marcarResolver(env, store, chat.id, { motivo: motivoDe(txt) || 'asesora', txt, nota: fill(node.reason || '', vars) }).catch((e) => console.error('resolver', e));
        }
        await alertFor(env, store, chat, { kind: 'asesora', title: chat.sim ? `Pasó a asesora: ${fill(node.reason || '', vars)}` : `${chat.name || chat.profile_name || '+' + chat.wa_id}: ${fill(node.reason || 'Pasó a asesora', vars)}` });
        return;
      }
      case 'ia': {
        await saveState(env, chat.id, { bot_flow_id: flow.id, bot_node: node.id, bot_wait: 2, bot_vars: vars, handler: 'bot' });
        const r = await runIA(env, store, chat, flow, node, settings, vars, triggerMsgId);
        if (r.aborted) return; // llegó otro mensaje: lo responde ese
        if (!r.ok) id = node.next_error;
        else if (r.caseId) id = (node.cases || []).find((c) => c.id === r.caseId)?.next || node.next;
        else id = node.next;
        break;
      }
      default:
        id = null;
    }
    chat = await env.DB.prepare('SELECT * FROM chats WHERE id = ?').bind(chatId).first();
    if (chat.bot_paused) return;
  }
  await saveState(env, chatId, { bot_node: null, bot_wait: 0, bot_vars: vars });
}

async function orderFromBot(env, store, chatId, vars) {
  const chat = await env.DB.prepare('SELECT * FROM chats WHERE id = ?').bind(chatId).first();
  // Si al bot le faltan colores/talla/datos, se toman del último formulario que mandó la IA
  {
    const f = await env.DB.prepare("SELECT body FROM messages WHERE chat_id = ? AND direction = 'out' AND body LIKE '%Pedido:%' AND (body LIKE '%Cantidad%' OR body LIKE '%Monto total%') ORDER BY id DESC LIMIT 1").bind(chatId).first();
    if (f?.body) for (const [k, v] of Object.entries(varsFromForm(f.body))) if (!vars[k]) vars[k] = v;
    // Su formulario dice «Envío para: Lima - San Miguel»: el pedido es de Lima aunque la IA anotara otro destino
    if (!(vars.sede_shalom && vars.dni) && esFormLima(f?.body, cfgForChat(store, chat))) {
      vars = { ...vars, destino: 'Lima', distrito: distritoDeForm(f.body) || vars.distrito, sede_shalom: '' };
    }
  }
  const draft = draftFromChat({ ...chat, bot_vars: JSON.stringify(vars) }, store);
  if (chat.sim) {
    const t = now();
    await env.DB.prepare(`INSERT INTO messages (chat_id, store_id, direction, sender, type, body, status, created_at, updated_at) VALUES (?, ?, 'out', 'sys', 'text', ?, 'sent', ?, ?)`)
      .bind(chat.id, store.id, `Aquí se crearía el pedido (en el simulador no se guarda): ${draft.items.map((i) => `${i.cantidad} × ${[i.talla, i.color].filter(Boolean).join(' ')}`).join(', ')} · S/${draft.total} · ${draft.modo === 'agencia' ? 'Agencia' : 'Lima'}`, t, t).run();
    return;
  }
  // Si ya hay un pedido en curso (de la IA o que hizo la asesora a mano), no se crea otro
  if (await pedidoAbierto(env, chat.id)) return;
  try {
    const o = await insertOrder(env, store, draft, { source: 'ia', nota: avisoCantidad(draft) });
    if (o) await onOrderCreated(env, store, o);
    // 🟡 la IA lo dejó listo: arriba hasta que alguien lo abra
    await env.DB.prepare('UPDATE chats SET listo_at = ?, updated_at = ? WHERE id = ?').bind(now(), now(), chat.id).run();
  } catch (e) {
    await notify(env, store.id, { kind: 'error', chatId: chat.id, title: 'La IA no pudo crear el pedido', body: e.message });
  }
}

/* ---------------- Mensaje entrante ---------------- */

function audienceOk(settings, waId) {
  if (settings.audience === 'todas') return true;
  const list = String(settings.test_numbers || '').split(/[\s,;]+/).map((x) => x.replace(/\D/g, '')).filter(Boolean);
  return list.some((n) => waId.endsWith(n) || n.endsWith(waId));
}

function triggerMatch(trigger, chat, text, isFirst) {
  if (!trigger) return false;
  const fromAd = !!chat.ad_id;
  const adOk =
    trigger.ads === 'ads' ? fromAd : trigger.ads === 'organic' ? !fromAd : trigger.ads === 'list' ? (trigger.ad_ids || []).map(String).includes(String(chat.ad_id || '')) : true;
  if (trigger.new_chat && isFirst && adOk) return true;
  const n = norm(text);
  return (trigger.keywords || []).some((k) => norm(k) && n.includes(norm(k)));
}

// Clienta que ya había escrito y vuelve desde un anuncio. Devuelve true si el bot se encargó.
async function volvioPorAnuncio(env, ctx, store, chat, msg, text) {
  const { n } = await env.DB.prepare("SELECT COUNT(*) AS n FROM messages WHERE chat_id = ? AND direction = 'in'").bind(chat.id).first();
  if (n <= 1) return false; // es su primer mensaje: lo maneja el inicio normal
  // Si una persona del equipo le está escribiendo ahora (últimas 2 h), no se mete el bot
  const ase = await env.DB.prepare("SELECT created_at FROM messages WHERE chat_id = ? AND direction = 'out' AND sender = 'ase' ORDER BY id DESC LIMIT 1").bind(chat.id).first();
  if (ase && now() - ase.created_at < 2 * 3600 * 1000) return false;
  // En medio de una conversación con el bot (no en pausa): sigue igual, como cualquier respuesta
  if (!chat.bot_paused && chat.bot_flow_id && chat.bot_node && chat.bot_wait) return false;
  const { results: flows } = await env.DB.prepare('SELECT id FROM bot_flows WHERE store_id = ? AND active = 1 ORDER BY id').bind(store.id).all();
  let flow = null;
  for (const f of flows) {
    const fl = await loadFlow(env, f.id);
    if (triggerMatch(nodeOf(fl, fl.graph.start)?.trigger, chat, text, true)) {
      flow = fl;
      break;
    }
  }
  if (!flow) return false;
  const vars = JSON.parse(chat.bot_vars || '{}');
  const ia = flow.graph.nodes.find((x) => x.type === 'ia');
  const avanzo = ['talla', 'colores', 'destino', 'distrito', 'nombre'].some((k) => vars[k]);
  if (avanzo && ia && (chat.bot_flow_id === flow.id || !chat.bot_flow_id)) {
    // Ya había avanzado: la IA la saluda de nuevo y retoma lo que eligió (no se le repite todo desde cero)
    vars.__volvio = 1;
    await cancelJobs(env, chat.id);
    await saveState(env, chat.id, { bot_flow_id: flow.id, bot_node: ia.id, bot_wait: 2, bot_vars: vars, bot_paused: 0, handler: 'bot' });
    await runFrom(env, ctx, store, chat.id, flow, ia.id, vars, msg.id);
  } else {
    await startFlow(env, ctx, store, chat.id, flow, msg.id, text);
  }
  return true;
}

export async function startFlow(env, ctx, store, chatId, flow, triggerMsgId = null, primer = '') {
  await cancelJobs(env, chatId);
  await saveState(env, chatId, { bot_flow_id: flow.id, bot_node: null, bot_wait: 0, bot_vars: {}, bot_paused: 0, handler: 'bot', bot_ag: null });
  const vars = primer && String(primer).length <= 80 ? { __primer: String(primer) } : {};
  await runFrom(env, ctx, store, chatId, flow, flow.graph.start, vars, triggerMsgId);
}

export async function onInbound(env, ctx, store, chatId, msg, { sim = false } = {}) {
  const settings = await loadSettings(env, store.id);
  // «Respondieron»: el último mensaje del bot recibió respuesta
  await env.DB.prepare(
    `UPDATE messages SET replied = 1 WHERE id = (SELECT MAX(id) FROM messages WHERE chat_id = ? AND direction = 'out' AND sender IN ('bot', 'ia') AND id < ?) AND replied IS NULL`
  ).bind(chatId, msg.id).run();
  await cancelJobs(env, chatId, msg.type === 'image' || msg.type === 'document' ? 'image' : 'reply');
  if (!settings.bot_on && !sim) return;
  if (!sim && (await storeBlocked(env, store.id))) return; // plan vencido: los mensajes llegan, el bot no responde
  let chat = await env.DB.prepare('SELECT * FROM chats WHERE id = ?').bind(chatId).first();
  if (!chat || (!sim && !audienceOk(settings, chat.wa_id))) return;
  const text = msg.body || (msg.type === 'audio' ? '[nota de voz]' : msg.type === 'image' ? '[foto]' : '');
  // Dijo que no: se cancelan TODOS sus seguimientos y no se programan más (la IA igual le responde una vez, amable).
  // Si después vuelve a escribir otra cosa, se le atiende normal.
  {
    let bv = {};
    try {
      bv = JSON.parse(chat.bot_vars || '{}') || {};
    } catch {}
    const no = esRechazo(String(msg.transcript || text));
    if (no || (bv.__no && msg.type !== 'reaction')) {
      if (no) {
        bv.__no = now();
        await cancelJobs(env, chat.id);
      } else delete bv.__no;
      chat = { ...chat, bot_vars: JSON.stringify(bv) };
      await env.DB.prepare('UPDATE chats SET bot_vars = ? WHERE id = ?').bind(chat.bot_vars, chat.id).run();
    }
  }
  // Volvió por un anuncio nuevo: el bot la atiende otra vez, aunque estuviera en pausa o el flujo hubiera terminado
  // (en Botcake solo se atendía a «nuevos suscriptores» y estas clientas se quedaban sin respuesta)
  if (msg.fromAd && !sim && (await volvioPorAnuncio(env, ctx, store, chat, msg, text))) return;
  // Ya agendada (Lima o provincia): el bot se calla (pregunta por su envío, su boleta, a qué hora llega…) y la atiende el equipo
  if (!sim && (await pedidoYaAgendado(env, chat.id))) {
    if (!chat.bot_paused) await env.DB.prepare('UPDATE chats SET bot_paused = 1, bot_wait = 0 WHERE id = ?').bind(chat.id).run();
    await cancelJobs(env, chat.id);
    return;
  }
  if (chat.bot_paused) {
    // Lima ya agendada y pregunta algo (medidas, talla, cuándo llega): la IA le responde en unos minutos si nadie del equipo lo hace
    if (!sim) await postventaQueue(env, store, chat, settings).catch((e) => console.error('postventa', e));
    if (!sim) await retomarQueue(env, store, chat, msg).catch((e) => console.error('retomar', e));
    return;
  }

  if (chat.bot_flow_id && chat.bot_node && chat.bot_wait) {
    const flow = await loadFlow(env, chat.bot_flow_id);
    if (flow?.active || (sim && flow)) {
      const node = nodeOf(flow, chat.bot_node);
      const vars = JSON.parse(chat.bot_vars || '{}');
      if (node && chat.bot_wait === 1) {
        // Se «toma» la espera: si el bot ya la tomó con este mensaje (llegó mientras enviaba), no se responde dos veces
        const cl = await env.DB.prepare('UPDATE chats SET bot_wait = 0 WHERE id = ? AND bot_wait = 1 AND bot_node = ?').bind(chat.id, node.id).run();
        if (!cl.meta?.changes) return;
        vars[node.save_to || 'respuesta'] = text;
        await saveState(env, chat.id, { bot_wait: 0, bot_vars: vars });
        return runFrom(env, ctx, store, chat.id, flow, node.next, vars, msg.id);
      }
      if (node?.type === 'ia' && chat.bot_wait === 2) {
        // La IA estaba por responder: este mensaje se suma y responde una sola vez
        vars.respuesta = text;
        return runFrom(env, ctx, store, chat.id, flow, node.id, vars, msg.id);
      }
      if (chat.bot_wait === 3) return; // esperando un tiempo
    }
  }
  if (sim) return; // en el simulador el flujo se inicia con «Empezar como clienta nueva»
  const { n } = await env.DB.prepare("SELECT COUNT(*) AS n FROM messages WHERE chat_id = ? AND direction = 'in'").bind(chat.id).first();
  const { results: flows } = await env.DB.prepare('SELECT id FROM bot_flows WHERE store_id = ? AND active = 1 ORDER BY id').bind(store.id).all();
  for (const f of flows) {
    const flow = await loadFlow(env, f.id);
    const start = nodeOf(flow, flow.graph.start);
    if (triggerMatch(start?.trigger, chat, text, n === 1)) return startFlow(env, ctx, store, chat.id, flow, msg.id, text);
  }
}

/* ---------------- IA Suyon ---------------- */

const LANGS = { es: 'español', pt: 'portugués', en: 'inglés' };
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

// Qué día llega un pedido de Lima si se confirma en este momento (lo calcula el sistema, no la IA)
export function entregaDia(t, tz, s = {}) {
  return textoDia(entregaAdd(t, tz, s || {}), t, tz);
}
// Horario de entrega en Lima para lo que se confirma ahora (el del día especial si toca uno)
export const horarioDe = (settings, t = now()) => horarioDia(settings || {}, t, settings?.timezone);

// Variables que se pueden usar en el prompt con {llave}
export const PROMPT_VARS = [
  ['ahora', 'Fecha y hora de la tienda'], ['fecha', 'Fecha de hoy'], ['hora', 'Hora actual'], ['dia', 'Día de la semana'],
  ['entrega', 'Día de entrega en Lima (HOY / MAÑANA / el LUNES)'], ['horario_entrega', 'Horario de entrega en Lima'], ['sin_cobertura', 'Distritos de Lima sin motorizado (Pedidos)'],
  ['etiquetas', 'Etiquetas de la clienta'], ['yape', 'Yape / Plin'], ['titular', 'A nombre de'], ['bcp', 'Cuenta BCP'], ['cci', 'CCI'],
  ['talla', 'Talla que guardó el bot'], ['colores', 'Colores elegidos'], ['cantidad', 'Cantidad'], ['destino', 'Destino'], ['distrito', 'Distrito'],
  ['nombre', 'Nombre para el pedido'], ['celular', 'Celular para el pedido'], ['dni', 'DNI'], ['direccion', 'Dirección'], ['sede_shalom', 'Sede Shalom'],
  ['precio_base', 'Control Total: plan base al mes'], ['precio_numero', 'Control Total: número extra'], ['precio_trabajadora', 'Control Total: trabajadora extra'],
  ['dias_prueba', 'Control Total: días de prueba gratis'], ['tabla_precios', 'Control Total: precios con pack y planes de 3, 6 y 12 meses'], ['enlace_demo', 'Enlace para agendar demo'], ['enlace_registro', 'Enlace para crear cuenta'], ['enlace_web', 'Página de Control Total'],
];
const DATA_KEYS = ['talla', 'colores', 'cantidad', 'destino', 'distrito', 'nombre', 'celular', 'dni', 'direccion', 'sede_shalom'];

function fillPrompt(text, settings, labels, vars) {
  const tz = settings.timezone;
  const p = localParts(now(), tz);
  const h12 = settings.hour12 !== 0;
  const hh = h12 ? `${((p.h + 11) % 12) + 1}:${String(p.m).padStart(2, '0')} ${p.h < 12 ? 'a. m.' : 'p. m.'}` : `${String(p.h).padStart(2, '0')}:${String(p.m).padStart(2, '0')}`;
  const map = {
    ahora: nowText(tz, h12),
    fecha: `${DIAS[p.dow]} ${String(p.d).padStart(2, '0')}/${String(p.mo).padStart(2, '0')}/${p.y}`,
    hora: hh,
    dia: DIAS[p.dow],
    entrega: entregaDia(now(), tz, settings),
    horario_entrega: horarioDe(settings),
    sin_cobertura: settings.__sin || 'ninguno',
    etiquetas: labels.length ? labels.join(', ') : 'ninguna',
    yape: settings.pay_yape || '[FALTA YAPE]',
    titular: settings.pay_titular || '[FALTA TITULAR]',
    bcp: settings.pay_bcp || '[FALTA BCP]',
    cci: settings.pay_cci || '[FALTA CCI]',
  };
  const pl = settings.__plan;
  if (pl) {
    const cur = 'S/';
    const web = settings.__url || '';
    Object.assign(map, {
      precio_base: `${cur}${pl.base}`, precio_numero: `${cur}${pl.per_number}`, precio_trabajadora: `${cur}${pl.per_user}`,
      dias_prueba: String(pl.trial_days), tabla_precios: priceText(pl), enlace_demo: `${web}/inicio#demo`, enlace_registro: `${web}/registro`, enlace_web: `${web}/inicio`,
    });
  }
  for (const k of DATA_KEYS) map[k] = vars[k] ? String(vars[k]) : '(todavía no lo dijo)';
  return String(text).replace(/\{(\w+)\}/g, (m, k) => (k in map ? map[k] : m));
}

function nowText(tz = DEFAULT_TZ, hour12 = true) {
  const p = localParts(now(), tz);
  const dias = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
  const hh = ((p.h + 11) % 12) + 1;
  const mm = String(p.m).padStart(2, '0');
  const h24 = `${String(p.h).padStart(2, '0')}:${mm}`;
  return `${dias[p.dow]} ${String(p.d).padStart(2, '0')}/${String(p.mo).padStart(2, '0')}/${p.y}, ${hour12 ? `${hh}:${mm} ${p.h < 12 ? 'a. m.' : 'p. m.'} (${h24})` : h24}`;
}

// Datos del plan de Control Total para {precio_base}, {enlace_demo}…
async function withPlan(env, settings) {
  const plan = await loadPlan(env).catch(() => null);
  return { ...settings, __plan: plan, __url: String(env.PUBLIC_URL || 'https://controltotalecom.com').replace(/\/+$/, '') };
}

export function buildSystem(settings, node, labels, vars, assets) {
  const base = settings.ia_prompt || (settings.__own === false ? PROMPT_GENERICO : PROMPT_PANTALON);
  const knowledge = settings.ia_knowledge ?? (settings.__own === false ? '' : KNOWLEDGE_PANTALON);
  const filled = fillPrompt(base, settings, labels, vars);
  const cases = (node.cases || []).map((c) => `- "${c.id}": ${c.when}`).join('\n');
  const known = Object.entries(vars).filter(([k, v]) => v && k !== 'respuesta').map(([k, v]) => `${k}: ${v}`).join(' · ');
  return `${filled}

${knowledge ? `## CONOCIMIENTO\n${fillPrompt(knowledge, settings, labels, vars)}\n\n` : ''}## AHORA MISMO (calculado por el sistema, úsalo tal cual)
Si una clienta de Lima confirma ahora, su pedido llega ${entregaDia(now(), settings.timezone, settings)}, ${String(horarioDe(settings)).replace(/\.+$/, '')}. Donde tu guía diga [HOY/MAÑANA], escribe: ${entregaDia(now(), settings.timezone, settings)}.${seccionDiasEsp(settings, now(), settings.timezone, settings.__prov_corte)}

## SI QUIERE SU PEDIDO OTRO DÍA (sábado, «el 24», la otra semana…)
Sí se puede: NO la pases a una asesora por esto. Próximos días: ${proximosDias(settings.timezone)}.${settings.entrega_dom ? '' : ' Los domingos no hay entregas: ofrécele el sábado o el lunes.'}
- Si no te dio la fecha exacta, pregúntale cuál: «¿Me indicas la fecha exacta, porfa? Por ejemplo, sábado 5 de diciembre 😊».
- Cuando la tengas, guárdala en "datos" como "fecha_entrega": "AAAA-MM-DD" y dile que se lo dejas separado para ese día, que un día antes le escribes para confirmar y que, si puede, ella también te escriba un día antes 💕. Luego sigue con el cierre normal (datos y confirmación), poniendo ese día en lugar de [HOY/MAÑANA].${vars.fecha_entrega && vars.fecha_entrega >= localDay(now(), settings.timezone) ? `\n- Esta clienta ya eligió: ${diaTexto(vars.fecha_entrega)} (${vars.fecha_entrega}). Usa ese día; no le preguntes otra vez.` : ''}

## NOMBRE DE LA CLIENTA (manda sobre tu guía)
- Lima (contra entrega): pide solo su NOMBRE («Nombre:»). Si te da solo su nombre, está perfecto: NO le pidas el apellido ni le insistas. Si ella da nombre y apellido, también está bien.
- Provincia o agencia (Shalom/Olva): sí pide su NOMBRE COMPLETO (nombre y apellido), porque la guía se registra con su nombre y DNI. Si solo da el nombre, pídele su apellido una vez.

## CÓMO DISTINGUIR CELULAR Y DOCUMENTO (Perú)
- Celular: 9 dígitos y empieza con 9 (ej. 987 654 321).
- DNI: 8 dígitos; puede empezar con cualquier número, también con 9 (ej. 73559594).
- Carnet de extranjería (CE): 9 dígitos (casi siempre empieza con 0) o 12. Guárdalo en "dni". Si son 9 dígitos que empiezan con 9 y no sabes si es su celular o su carnet, pregúntale.
Cuenta los dígitos antes de decidir: nunca guardes un número de 8 dígitos como celular ni uno de 9 que empieza con 9 como DNI. Si la clienta solo te dio uno, pide el que falta.

## DATOS YA GUARDADOS DE ESTA CLIENTA
${known || 'ninguno'}

## ARCHIVOS DISPONIBLES AHORA (solo puedes adjuntar estas claves)
${assets.length ? assets.join(', ') : 'ninguno'}

## FORMATO DE TU RESPUESTA (obligatorio)
Responde SOLO con un JSON válido, sin texto antes ni después:
{"mensajes":[{"texto":"...","archivo":null}],"caso":null,"datos":{}}
- "mensajes": cada elemento es un mensaje de WhatsApp separado, en orden. "archivo": la clave de un archivo para adjuntar en ese mensaje, o null. Si solo envías el archivo, deja "texto" vacío.
- "caso": si la clienta está en uno de estos casos, pon su clave exacta; si no, null.
${cases || '(sin casos)'}
- "datos": lo que la clienta ya dijo de: talla, colores, cantidad, destino, distrito, nombre, celular, dni, direccion, sede_shalom, fecha_entrega (solo si pidió otro día). Solo lo que dijo; no inventes. Cada vez que elija o cambie colores, pon en "colores" TODOS los que lleva (ej. "Negro, 2 Beige") y en "cantidad" el total de prendas.${settings.language && settings.language !== 'es' && LANGS[settings.language] ? `\n\nIDIOMA: escribe los "texto" siempre en ${LANGS[settings.language]}.` : ''}`;
}

function historyFor(rows) {
  const out = [];
  for (const m of rows) {
    const role = m.direction === 'in' ? 'user' : 'assistant';
    const tag = { image: '[foto]', video: '[video]', audio: '[nota de voz]', document: '[documento]', sticker: '[sticker]', location: '[ubicación]' }[m.type];
    const text = [tag, m.transcript ? `(dijo: «${m.transcript}»)` : null, m.body].filter(Boolean).join(' ').trim() || '[mensaje]';
    const last = out[out.length - 1];
    if (last && last.role === role) last.text += '\n' + text;
    else out.push({ role, text, imgKey: null });
    if (role === 'user' && m.type === 'image' && m.media_key) out[out.length - 1].imgKey = { key: m.media_key, mime: m.media_mime || 'image/jpeg' };
  }
  while (out.length && out[0].role !== 'user') out.shift();
  return out;
}

async function imageB64(env, img) {
  try {
    const obj = await env.MEDIA.get(img.key);
    if (!obj || obj.size > 4.5 * 1048576) return null;
    const bytes = new Uint8Array(await obj.arrayBuffer());
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(s);
  } catch {
    return null;
  }
}

// Si la IA está saturada o falla la red, se reintenta 2 veces antes de rendirse (antes salía «Estamos validando» al toque)
const TRANSITORIO = [0, 429, 500, 502, 503, 504, 529];
async function fetchRetry(url, opts) {
  let last;
  for (let i = 0; i < 3; i++) {
    if (i) await sleep(i * 1500);
    try {
      const res = await fetch(url, opts);
      const data = await res.json().catch(() => ({}));
      last = { res, data };
      if (![429, 500, 502, 503, 504, 529].includes(res.status)) return last;
    } catch (e) {
      last = { res: { ok: false, status: 0 }, data: { error: { message: e.message } } };
    }
  }
  return last;
}

async function callModel(env, settings, system, hist) {
  let model = IA_MODELS[settings.ia_model] ? settings.ia_model : 'claude-haiku-5-5';
  // Tiendas de alumnos: siempre Anthropic con SU clave (nunca las claves ni el saldo de Jordan)
  if (!settings.__own && IA_MODELS[model].provider !== 'anthropic') model = 'claude-haiku-5-5';
  const info = IA_MODELS[model];
  const secreto = settings.ia_secret || (info.provider === 'openai' ? 'OPENAI_API_KEY' : 'ANTHROPIC_API_KEY');
  // Tienda de otra persona dentro de la empresa de Jordan (dueño de tienda): nunca la clave de Jordan
  const ajenaSinClave = settings.__own && settings.__ajena && CLAVES_SISTEMA.includes(secreto);
  const key = ajenaSinClave ? null : settings.__own ? env[secreto] : await anthropicKeyFor(env, settings.store_id);
  if (!key) throw Object.assign(new Error(ajenaSinClave ? 'Esta tienda necesita su propia clave de IA (no usa la del dueño de la empresa).' : settings.__own ? `Falta la clave de IA. Ponla en Cloudflare como secreto «${settings.ia_secret}».` : 'Tu IA no está conectada. Conéctala en Configuración → Bot Suyon AI → IA Suyon.'), { noKey: true });
  // Solo la última foto de la clienta va como imagen (las demás como texto)
  const lastImg = [...hist].reverse().find((h) => h.imgKey);
  const imgData = lastImg ? await imageB64(env, lastImg.imgKey) : null;
  let res;
  let data;
  if (info.provider === 'anthropic') {
    const messages = hist.map((h) => ({
      role: h.role,
      content: h === lastImg && imgData
        ? [{ type: 'image', source: { type: 'base64', media_type: lastImg.imgKey.mime, data: imgData } }, { type: 'text', text: h.text }]
        : h.text,
    }));
    ({ res, data } = await fetchRetry((env.ANTHROPIC_API || 'https://api.anthropic.com') + '/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model, max_tokens: 2500, system, messages }),
    }));
    // Clave del sistema (la de Jordan): alerta si se acabó el saldo y reactivación sola cuando vuelve
    const delSistema = settings.__own && secreto === 'ANTHROPIC_API_KEY';
    if (!res.ok) {
      if (delSistema && /credit balance|purchase credits/i.test(String(data?.error?.message || ''))) await marcarSinSaldo(env).catch((e) => console.error('sin saldo', e));
      throw Object.assign(new Error(`La IA respondió con error: ${data?.error?.message || res.status}`), { transient: TRANSITORIO.includes(res.status) });
    }
    if (delSistema) {
      const volvio = await marcarRespondio(env).catch(() => null);
      if (volvio) await reactivarTrabados(env, volvio).catch((e) => console.error('reactivar', e));
    }
    return { text: (data.content || []).filter((c) => c.type === 'text').map((c) => c.text).join(''), inTok: data.usage?.input_tokens || 0, outTok: data.usage?.output_tokens || 0, model };
  }
  const messages = [{ role: 'system', content: system }, ...hist.map((h) => ({
    role: h.role,
    content: h === lastImg && imgData
      ? [{ type: 'text', text: h.text }, { type: 'image_url', image_url: { url: `data:${lastImg.imgKey.mime};base64,${imgData}` } }]
      : h.text,
  }))];
  ({ res, data } = await fetchRetry((env.OPENAI_API || 'https://api.openai.com') + '/v1/chat/completions', {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify({ model, messages, response_format: { type: 'json_object' }, max_completion_tokens: 4000 }),
  }));
  if (!res.ok) throw Object.assign(new Error(`La IA respondió con error: ${data?.error?.message || res.status}`), { transient: TRANSITORIO.includes(res.status) });
  return { text: data.choices?.[0]?.message?.content || '', inTok: data.usage?.prompt_tokens || 0, outTok: data.usage?.completion_tokens || 0, model };
}

// Lee la respuesta de la IA. Solo es válida si viene el JSON pedido; si no, NO se manda nada a la clienta.
function cleanText(t) {
  let x = String(t ?? '').replace(/```[a-z]*\n?|```/gi, '').replace(/\r/g, '').trim();
  // Restos de formato que nunca deben llegar a la clienta
  if (/^\s*[{[]/.test(x) || /"(mensajes|texto|archivo|caso|datos)"\s*:/.test(x)) return '';
  return x.slice(0, 4000);
}

// JSON que vino roto (una comilla o un salto de línea sin escapar, o cortado al final): se rescatan los mensajes
// que sí están completos. Solo si hay al menos uno; si no, se trata como respuesta inválida.
function salvageReply(s) {
  if (!/"mensajes"\s*:/.test(s)) return null;
  const unq = (x) => {
    try {
      return JSON.parse(`"${x.replace(/\r?\n/g, '\\n')}"`);
    } catch {
      return x.replace(/\\n/g, '\n').replace(/\\"/g, '"');
    }
  };
  const mensajes = [];
  const re = /"texto"\s*:\s*"([\s\S]*?)"\s*(?:,\s*"archivo"\s*:\s*(null|"[^"]*")\s*)?\}/g;
  for (let m; (m = re.exec(s)); ) mensajes.push({ texto: unq(m[1]), archivo: m[2] && m[2] !== 'null' ? m[2].slice(1, -1) : null });
  if (!mensajes.length) return null;
  const caso = s.match(/"caso"\s*:\s*"(\w+)"/)?.[1] || null;
  const datos = {};
  const dz = s.match(/"datos"\s*:\s*\{([^{}]*)\}?/);
  if (dz) for (const m of dz[1].matchAll(/"(\w{1,30})"\s*:\s*"((?:[^"\\]|\\.){1,200})"/g)) datos[m[1]] = unq(m[2]);
  return { mensajes, caso, datos };
}

export function parseReply(text, validCases = null) {
  const s = String(text || '').replace(/```[a-z]*\n?|```/gi, '').trim();
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  if (a < 0 || b <= a) return { valid: false, mensajes: [], caso: null, datos: {} };
  let j;
  try {
    j = JSON.parse(s.slice(a, b + 1));
  } catch {
    j = salvageReply(s.slice(a));
    if (!j) return { valid: false, mensajes: [], caso: null, datos: {} };
  }
  if (!j || typeof j !== 'object' || (!Array.isArray(j.mensajes) && !j.caso)) return { valid: false, mensajes: [], caso: null, datos: {} };
  const mensajes = (Array.isArray(j.mensajes) ? j.mensajes : [])
    .slice(0, 6)
    .map((m) => (typeof m === 'string' ? { texto: m } : m || {}))
    .map((m) => ({ texto: cleanText(m.texto), archivo: m.archivo && /^[\w{}-]{1,40}$/.test(String(m.archivo)) ? String(m.archivo) : null }))
    .filter((m) => m.texto || m.archivo);
  let caso = typeof j.caso === 'string' && j.caso.trim() ? j.caso.trim() : null;
  if (caso && validCases && !validCases.includes(caso)) caso = null;
  const datos = {};
  if (j.datos && typeof j.datos === 'object' && !Array.isArray(j.datos)) {
    for (const [k, v] of Object.entries(j.datos)) if (/^\w{1,30}$/.test(k) && v != null && typeof v !== 'object' && String(v).trim()) datos[k] = String(v).trim();
  }
  return { valid: true, mensajes, caso, datos };
}

const today = (tz) => localDay(now(), tz);

// Perú: celular = 9 dígitos que empiezan con 9 · DNI = 8 dígitos · carnet de extranjería = 12 dígitos.
// Corrige si la IA los cruzó y completa lo que falta con los números que escribió la clienta.
export function fixIds(vars, text = '') {
  const dig = (x) => String(x || '').replace(/\D/g, '');
  const isCel = (d) => /^9\d{8}$/.test(d);
  // DNI = 8 · carnet de extranjería = 9 (sin empezar con 9, para no confundirlo con un celular) o 12
  const isDoc = (d) => d.length === 8 || d.length === 12 || (d.length === 9 && d[0] !== '9');
  let cel = dig(vars.celular).replace(/^51(?=9\d{8}$)/, '');
  let doc = dig(vars.dni);
  if (doc && isCel(doc) && !isCel(cel)) [cel, doc] = [doc, isDoc(cel) ? cel : ''];
  if (cel && !isCel(cel) && isDoc(cel) && !isDoc(doc)) [doc, cel] = [cel, ''];
  // Números sueltos de su último mensaje: celulares escritos «987 654 321» y números seguidos
  let rest = String(text);
  const nums = [];
  rest = rest.replace(/(?<!\d)(?:\+?51[ .-]?)?9\d{2}[ .-]\d{3}[ .-]\d{3}(?!\d)/g, (m) => (nums.push(dig(m).slice(-9)), ' '));
  nums.push(...(rest.match(/\d+/g) || []));
  if (!isCel(cel)) cel = nums.find(isCel) || cel;
  if (!isDoc(doc)) doc = nums.find((d) => isDoc(d) && d !== cel) || doc;
  if (cel) vars.celular = cel;
  else delete vars.celular;
  if (doc) vars.dni = String(vars.dni || '').replace(/\D/g, '') === doc ? vars.dni : doc;
  else delete vars.dni;
  return vars;
}

// Celular de su propio WhatsApp (Perú: 51 + 9 dígitos que empiezan con 9). Con usuario sin número → null
export function celularWa(waId) {
  const d = String(waId || '').replace(/\D/g, '');
  return /^519\d{8}$/.test(d) ? d.slice(2) : null;
}

// Colores que la IA puso en el pedido y que la clienta NUNCA dijo (ni con un sinónimo): el candado de colores
const COLOR_GRUPOS = [
  ['vino', 'rojo', 'roja', 'guinda', 'granate', 'burdeo', 'borgona', 'tinto', 'cereza'],
  ['negro', 'negra', 'black'],
  ['blanco', 'blanca', 'perla', 'hueso', 'marfil', 'crema'],
  ['gris', 'plomo'],
  ['azul', 'navy', 'marino', 'noche'],
  ['beige', 'nude', 'camel', 'arena', 'crema'],
  ['celeste', 'celestito', 'bebe', 'cielo'],
  ['rosa', 'rosado', 'rosada', 'fucsia', 'palo', 'malva', 'malvia', 'mauve'],
  ['verde', 'militar', 'olivo', 'oliva', 'esmeralda'],
  ['marron', 'cafe', 'chocolate'],
  ['morado', 'morada', 'lila', 'lavanda', 'purpura'],
  ['amarillo', 'mostaza', 'ladrillo'],
  ['naranja', 'coral'],
];
const nrm = (x) => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
// ¿El formulario que manda la IA no cuadra? Devuelve el motivo (o null). Mira «Cantidad:», los colores y «Monto total:».
// Una sede necesita letras (fuera de lo que va entre paréntesis): «20 (Chancay)» no es una agencia
export function sedeValida(v) {
  const base = String(v || '').replace(/\([^)]*\)/g, ' ').trim();
  return /[a-záéíóúñ]{3,}/i.test(base);
}

export function formularioNoCuadra(mensajes, cfg, own = []) {
  const t = (mensajes || []).map((m) => String(m.texto || '')).find((x) => /pedido\s*:/i.test(x) && /cantidad\s*:/i.test(x));
  if (!t) return null;
  const dice = [...t.matchAll(/cantidad\s*:\s*\**\s*(\d+)/gi)].reduce((a, m) => a + Number(m[1]), 0);
  if (!dice) return null;
  const motivos = [];
  // Colores: la línea «Color:» o el bloque «Tallas y colores:» con sus renglones
  let colTxt = (t.match(/colou?r(?:es)?\s*:[ \t]*([^\n]+)/i) || [])[1] || '';
  const bloque = t.match(/tallas?\s+y\s+colou?res\s*:\s*\n((?:[ \t]*[-•*].*\n?)+)/i);
  if (bloque) colTxt = bloque[1].split('\n').map((x) => x.trim()).filter(Boolean).join('; ');
  const suma = parseColores(colTxt, own).reduce((a, c) => a + c.n, 0);
  if (suma && suma !== dice) motivos.push(`dice «Cantidad: ${dice}» pero los colores suman ${suma} prendas`);
  const tot = t.match(/monto total\s*:\s*\**\s*S\/\s*([\d.,]+)/i);
  // Solo se revisa el precio si la tabla tiene ese número exacto (o es por mayor): no se adivinan precios que la tienda no puso
  const exacto = (cfg.precios && cfg.precios[dice] != null) || (cfg.mayor_desde && cfg.mayor_unit && dice >= cfg.mayor_desde);
  const esperado = exacto ? priceFor(dice, cfg) : 0;
  if (tot && esperado && Math.abs(Number(tot[1].replace(/,/g, '')) - esperado) > 1) motivos.push(`para ${dice} prendas el total es S/${esperado} (pusiste S/${tot[1]})`);
  // Monto restante = total − adelanto
  const totN = tot ? Number(tot[1].replace(/,/g, '')) : esperado;
  const rest = t.match(/(?:monto restante|resto|saldo)\s*:\s*\**\s*S\/\s*([\d.,]+)/i);
  const adel = t.match(/adelanto\s*:\s*\**\s*S\/\s*([\d.,]+)/i);
  const adelN = adel ? Number(adel[1].replace(/,/g, '')) : adelantoPara(cfg, totN);
  if (adel && totN && Number(cfg.adelanto_pct) > 0) {
    const debe = adelantoPara(cfg, totN);
    if (Math.abs(adelN - debe) > 0.5) motivos.push(`el adelanto es el ${cfg.adelanto_pct}% del total: S/${debe} (pusiste S/${adel[1]}); el monto restante es S/${Math.round((totN - debe) * 100) / 100}`);
  }
  if (rest && totN && adelN && Math.abs(totN - adelN - Number(rest[1].replace(/,/g, ''))) > 1) motivos.push(`el monto restante es S/${Math.round((totN - adelN) * 100) / 100} (S/${totN} − S/${adelN}), pusiste S/${rest[1]}`);
  const sede = t.match(/(?:sede|agencia)\s*:\s*([^\n]+)/i);
  if (sede && sede[1].trim() && !/^\[/.test(sede[1].trim()) && !sedeValida(sede[1])) motivos.push(`«${sede[1].trim()}» no es una agencia Shalom (un número suelto es un monto): pregúntale en qué agencia recoge`);
  return motivos.length ? motivos.join('; ') : null;
}

export function coloresNoPedidos(colores, textos) {
  const t = ` ${nrm(textos.join(' ')).replace(/[^a-z0-9]+/g, ' ')} `;
  const words = t.trim().split(' ');
  // Con faltas de ortografía («nrgro», «beig»): una letra de diferencia cuenta en palabras de 5 letras o más
  const near = (a, b) => {
    if (Math.abs(a.length - b.length) > 1 || b.length < 5) return false;
    let i = 0, j = 0, d = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) { i++; j++; continue; }
      if (++d > 1) return false;
      if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
    }
    return d + (a.length - i) + (b.length - j) <= 1;
  };
  const has = (w) => w.length > 2 && (t.includes(` ${w} `) || words.some((x) => near(x, w)));
  const out = [];
  for (const c of String(colores || '').split(/,|\sy\s|\+|\/|;|\n/).map((x) => x.trim()).filter(Boolean)) {
    const ws = nrm(c).replace(/^\d+\s*(x\s*)?/, '').split(/[^a-z0-9]+/).filter((w) => w.length > 2);
    if (!ws.length) continue;
    const syn = new Set(ws);
    for (const g of COLOR_GRUPOS) if (ws.some((w) => g.includes(w))) g.forEach((x) => syn.add(x));
    if (![...syn].some(has)) out.push(c);
  }
  return out;
}

const LOCK_MS = 60 * 1000; // un candado más viejo que esto se considera abandonado
const newestIn = async (env, chatId) => (await env.DB.prepare("SELECT MAX(id) AS id FROM messages WHERE chat_id = ? AND direction = 'in'").bind(chatId).first())?.id || 0;

// Mensajes de la clienta que llegaron después de `since` y que la IA todavía no leyó (o null)
async function lateReplies(env, chatId, since) {
  const c = await env.DB.prepare('SELECT bot_seen FROM chats WHERE id = ?').bind(chatId).first();
  const from = Math.max(Number(since) || 0, c?.bot_seen || 0);
  if (!from) return null;
  const { results } = await env.DB.prepare(
    "SELECT id, type, body, transcript FROM messages WHERE chat_id = ? AND direction = 'in' AND type != 'eliminado' AND id > ? ORDER BY id LIMIT 10"
  ).bind(chatId, from).all();
  if (!results.length) return null;
  const text = results
    .map((m) => String(m.transcript || m.body || '').trim() || (m.type === 'audio' ? '[nota de voz]' : m.type === 'image' ? '[foto]' : ''))
    .filter(Boolean)
    .join('\n');
  return { id: results[results.length - 1].id, text };
}

// Una sola respuesta de la IA a la vez por chat. Si otra está pensando, se espera a que termine;
// si esa ya leyó este mensaje, no se responde de nuevo (antes se cruzaban y salía «Estamos validando…»).
async function lockIA(env, chatId, msgId, maxWaitMs = 22000) {
  const t0 = Date.now();
  for (;;) {
    const r = await env.DB.prepare('UPDATE chats SET bot_lock = ? WHERE id = ? AND (bot_lock IS NULL OR bot_lock < ?)').bind(Date.now(), chatId, Date.now() - LOCK_MS).run();
    if (r.meta?.changes) {
      if (msgId) {
        const c = await env.DB.prepare('SELECT bot_seen FROM chats WHERE id = ?').bind(chatId).first();
        if ((c?.bot_seen || 0) >= msgId) {
          await unlockIA(env, chatId);
          return 'answered';
        }
      }
      return 'ok';
    }
    if (Date.now() - t0 > maxWaitMs) return 'busy';
    await sleep(1200);
  }
}
const unlockIA = (env, chatId) => env.DB.prepare('UPDATE chats SET bot_lock = NULL WHERE id = ?').bind(chatId).run();

async function runIA(env, store, chat, flow, node, settings, vars, triggerMsgId) {
  // Espera unos segundos por si la clienta manda varios mensajes seguidos
  const delay = chat.sim ? Math.min(Number(settings.ia_delay_s) || 0, 1) : Math.min(Math.max(Number(settings.ia_delay_s) || 0, 0), 20);
  if (delay) await sleep(delay * 1000);
  if (triggerMsgId) {
    const newer = await env.DB.prepare("SELECT id FROM messages WHERE chat_id = ? AND direction = 'in' AND id > ? LIMIT 1").bind(chat.id, triggerMsgId).first();
    if (newer) return { aborted: true };
  }
  if (chat.sim) return iaCore(env, store, chat, flow, node, settings, vars, true);
  const lk = await lockIA(env, chat.id, triggerMsgId);
  if (lk === 'answered') return { aborted: true }; // la otra respuesta ya incluyó este mensaje
  if (lk === 'busy') {
    // La otra respuesta demora: se reintenta en un minuto (el cron revisa si quedó algo sin responder)
    await env.DB.prepare(`INSERT INTO bot_jobs (store_id, chat_id, flow_id, kind, node_id, cancel_on, run_at, created_at) VALUES (?, ?, ?, 'ia_again', ?, 'none', ?, ?)`)
      .bind(store.id, chat.id, flow.id, node.id, now() + 30 * 1000, now()).run();
    return { aborted: true };
  }
  try {
    // Si la clienta escribió mientras la IA pensaba, se vuelve a pensar con todo junto (1 vez)
    const volvio = vars.__volvio;
    const equipo = vars.__equipo;
    let r = await iaCore(env, store, chat, flow, node, settings, vars, false);
    if (r.redo) {
      if (volvio) vars.__volvio = volvio;
      if (equipo) vars.__equipo = equipo;
      chat = await env.DB.prepare('SELECT * FROM chats WHERE id = ?').bind(chat.id).first();
      r = await iaCore(env, store, chat, flow, node, settings, vars, true);
    }
    return r;
  } finally {
    await unlockIA(env, chat.id);
  }
}

async function iaCore(env, store, chat, flow, node, settings, vars, final) {
  // La sede va corta en el formulario («Trujillo Liverpool»), también la que quedó guardada con la dirección larga
  if (vars.sede_shalom) vars.sede_shalom = sedeCorta(vars.sede_shalom);
  const cap = Number(settings.ia_daily_cap) || 0;
  if (cap > 0) {
    const u = await env.DB.prepare('SELECT cost FROM ia_usage WHERE store_id = ? AND day = ?').bind(store.id, today(store.timezone)).first();
    if (u && u.cost >= cap) {
      await alertFor(env, store, chat, { kind: 'ia', chatId: null, title: `La IA llegó al tope de US$${cap} de hoy`, body: 'Las clientas pasan a la asesora hasta mañana, o sube el tope.', dedupe: true });
      return { ok: false };
    }
  }
  const limit = Math.min(Math.max(Number(settings.ia_history) || 50, 4), 100);
  const { results } = await env.DB.prepare(
    "SELECT id, direction, sender, type, body, transcript, media_key, media_mime, extra FROM messages WHERE chat_id = ? AND sender != 'sys' AND type != 'eliminado' ORDER BY id DESC LIMIT ?"
  ).bind(chat.id, limit).all();
  results.reverse();
  const seenId = results.filter((m) => m.direction === 'in').reduce((a, m) => Math.max(a, m.id), 0);
  const hist = historyFor(results);
  if (!hist.length) return { ok: false };
  // La clienta escribió justo mientras salían los mensajes de la respuesta anterior: su mensaje quedó ANTES de la
  // última burbuja y el historial termina en «assistant». Así la IA falla (no acepta terminar en su propio mensaje)
  // y salía «Estamos validando». Se le pasa lo que quedó sin responder como último mensaje de la clienta.
  let allowEmpty = false;
  if (hist[hist.length - 1].role === 'assistant') {
    if (chat.sim) return { ok: true };
    const seenBefore = (await env.DB.prepare('SELECT bot_seen FROM chats WHERE id = ?').bind(chat.id).first())?.bot_seen || 0;
    const pend = results.filter((m) => m.direction === 'in' && m.id > seenBefore).map((m) => String(m.transcript || m.body || '').trim() || '[archivo]');
    // «Seguir» después de que el equipo escribió: la IA continúa la venta con lo que dijo su compañera
    if (vars.__equipo) {
      hist.push({ role: 'user', text: `(Tu compañera del equipo acaba de escribirle a la clienta: «${clip(vars.__equipo, 600)}». Sigue TÚ la conversación desde ahí.${pend.length ? ` Lo último que escribió la clienta: ${pend.map((t) => `«${clip(t, 200)}»`).join(' · ')}` : ''})`, imgKey: null });
    } else if (!pend.length) return { ok: true }; // ya estaba todo respondido
    else hist.push({ role: 'user', text: `(Mensajes que escribió mientras le respondías: ${pend.map((t) => `«${clip(t, 200)}»`).join(' · ')}) Respóndelos ahora sin repetir lo que ya le dijiste. Si tu último mensaje ya los respondió, devuelve "mensajes": [].`, imgKey: null });
    allowEmpty = true;
  }
  // Lo que la clienta escribió desde la última respuesta (puede ser más de un mensaje)
  const lastOut = results.reduce((a, m, i) => (m.direction === 'out' ? i : a), -1);
  const nuevos = results.slice(lastOut + 1).filter((m) => m.direction === 'in').map((m) => String(m.transcript || m.body || '').trim()).filter(Boolean);
  // ¿Dijo su talla en estos mensajes? Se reconoce sin IA (igual que el paso de la talla) y no se le vuelve a preguntar
  const rec = Object.values(flow.graph?.nodes || {}).find((n) => n.type === 'recognize' && (n.var || 'talla') === 'talla');
  if (rec?.options?.length) {
    for (const t of [...nuevos].reverse()) {
      const v = t.length <= 40 ? recognize(t, rec.options) : null;
      if (v) {
        vars.talla = v;
        break;
      }
    }
  }
  // ¿Mandó su ubicación de WhatsApp? Se buscan las agencias Shalom más cercanas (WhatsApp no da la IP ni la ubicación sola)
  let ubic = null;
  // Olva solo si ella la pide (Shalom es más barato); también si en su zona no hay Shalom
  const quiereOlva = vars.courier === 'olva' || /\bolva\b/i.test([...results.filter((m) => m.direction === 'in').slice(-6).map((m) => m.transcript || m.body || ''), vars.destino].join(' '));
  if (quiereOlva) vars.courier = 'olva';
  const locMsg = results.slice(lastOut + 1).filter((m) => m.direction === 'in' && m.type === 'location').pop();
  if (locMsg && settings.agencias_on !== 0) {
    let lx = {};
    try {
      lx = JSON.parse(locMsg.extra || '{}').location || {};
    } catch {}
    ubic = await agenciesByPoint(env, lx.latitude, lx.longitude, 5, quiereOlva ? 'olva' : 'shalom').catch(() => null);
    // Shalom muy lejos (más de 25 km) y Olva más cerca: se le ofrece Olva
    if (!quiereOlva && (!ubic || ubic.zona.km > 25)) {
      const o = await agenciesByPoint(env, lx.latitude, lx.longitude, 5, 'olva').catch(() => null);
      if (o && (!ubic || o.zona.km < ubic.zona.km - 5)) ubic = o;
    }
    if (ubic) {
      const tc = (x) => String(x || '').toLowerCase().replace(/(^|[\s-])\S/g, (c) => c.toUpperCase());
      const z = ubic.zona;
      if (z.lima && z.km < 12) {
        if (!vars.distrito) vars.distrito = tc(z.dist);
        if (!vars.destino) vars.destino = 'Lima';
      } else {
        if (!vars.destino) vars.destino = tc(z.prov === z.dist ? z.dep : z.prov);
        if (!vars.distrito) vars.distrito = tc(z.dist);
      }
    }
  }
  const labels = await chatLabels(env, chat.id);
  // Su celular ya viene en su WhatsApp: no se le pide (si escribe con usuario sin número, sí)
  const celWa = chat.sim ? null : celularWa(chat.wa_id);
  if (celWa && !vars.celular) vars.celular = celWa;
  const { results: arows } = await env.DB.prepare('SELECT key FROM bot_assets WHERE store_id = ?').bind(store.id).all();
  let system = buildSystem(await withPlan(env, settings), node, labels, vars, arows.map((a) => a.key));
  // Cambio de precios solo para clientas nuevas: a la que ya escribía antes se le respetan sus precios
  const ocfg = cfgOf(store);
  const suyos = preciosDeChat(ocfg, chat);
  if (suyos) {
    const tc = cfgForChat(store, chat);
    const tabla = Object.entries(suyos).sort((a, b) => a[0] - b[0]).map(([u, p]) => `${u}: S/${p}`).join(' · ');
    const mayor = tc.mayor_desde && tc.mayor_unit ? ` · desde ${tc.mayor_desde}: S/${tc.mayor_unit} cada uno` : '';
    const adelT = !tc.adelanto_pct && tc.adelanto !== ocfg.adelanto && tc.adelanto ? ` Si es de provincia, su adelanto es S/${tc.adelanto} (no otro monto).` : '';
    system += `\n\n## PRECIOS DE ESTA CLIENTA (manda sobre cualquier otro precio)\nEsta clienta ya conversaba con nosotras antes del cambio de precios: respétale SIEMPRE estos precios en tus mensajes y en el formulario: ${tabla}${mayor}. No le menciones otros precios.${adelT}`;
  }
  // Provincias del departamento de Lima (Huarochirí, Cañete, Huaral…): van por agencia, no por motorizado
  const zonaTxt = [vars.distrito, vars.destino, ...nuevos.slice(-3)].filter(Boolean).join(' ');
  const zonaProv = zonaTxt && lugarLima(zonaTxt) === 'prov';
  if (zonaProv) {
    system += `\n\n## ZONA DE LA CLIENTA\nLo que dijo («${zonaTxt.slice(0, 80)}») es una PROVINCIA del departamento de Lima, fuera de Lima Metropolitana: ahí NO llega el motorizado. Trátala como provincia: envío GRATIS por agencia Shalom con adelanto, igual que a provincia. No digas «déjame confirmar» ni la pases a una asesora por esto.`;
  }
  // Distrito de Lima (caso real Sally, 8 dic): si lo dice al inicio («Son de Lima», «Santa Anita»), la IA solo
  // pedía la talla y no decía cuándo llega; en una zona con cobertura a medias (Carabayllo) la pasaba a la asesora
  // y la clienta se iba. Ahora: con cobertura → le dice ya el día y el horario; a medias → pregunta ella el punto.
  let horarioLima = null;
  // Caso real (Cajamarca, 14 dic): «Shalom av independencia barrio Santa Elena» se tomó como el distrito limeño
  // Independencia y la IA le prometió motorizado. Si pide agencia, ya habló de Shalom o su destino es de provincia, no es Lima.
  const insRec = results.filter((m) => m.direction === 'in').slice(-8).map((m) => String(m.transcript || m.body || ''));
  const destinoProv = vars.destino && !/lima|callao/i.test(normL(vars.destino)) && lugarLima(vars.destino) !== 'metro';
  const vaPorAgencia = !!vars.sede_shalom || insRec.some((t) => /shal?l?o[mn]|salom|agencia|olva|\bsede\b|recoj|recog/i.test(t))
    || results.some((m) => m.direction === 'out' && /(^|\n)\s*(Shalom|Olva):/i.test(m.body || '') && /Pedido:/.test(m.body || ''));
  if (!(zonaTxt && lugarLima(zonaTxt) === 'prov') && !destinoProv && !vaPorAgencia) {
    const txtLima = [...nuevos.slice(-3), vars.distrito].filter(Boolean).join(' ');
    const dLima = distritoLimaDe(txtLima);
    if (dLima) {
      const z = zonasSin(settings.__sin).find((x) => ` ${normL(dLima.texto)} `.includes(` ${normL(x.name)} `) || normL(x.name) === normL(dLima.texto));
      const horario = String(horarioDe(settings)).replace(/\.+$/, '');
      const dicho = results.some((m) => m.direction === 'out' && /(2|dos) (y|a) (8|ocho)|p\.? ?m\b/i.test(m.body || '') && /(hoy|mañana|lunes|martes|miércoles|jueves|viernes|sábado)/i.test(m.body || ''));
      if (z?.parcial) {
        system += `\n\n## DISTRITO CON COBERTURA A MEDIAS\nDijo ${dLima.texto}: ahí el motorizado llega solo a una parte (${z.nota}). Pregúntale TÚ, en 1 mensaje corto y amable, si su casa está dentro de esa parte (ej. «¿Tu casa queda antes o después del km 22? 😊»). Con su respuesta decides tú: dentro → contra entrega con motorizado (dile que llega ${entregaDia(now(), settings.timezone, settings)}, ${horario}); fuera → envío GRATIS por agencia Shalom como provincia. Si no sabe, pídele una referencia o su ubicación y decide con eso. NO la pases a la asesora ni digas «mi compañera confirma» por esto.`;
      } else if (dLima.solo && !dicho) {
        system += `\n\n## LA CLIENTA ES DE LIMA\nDijo que es de Lima pero no su distrito: en ESTA respuesta dile que en Lima el envío es GRATIS con nuestro motorizado, que llega ${entregaDia(now(), settings.timezone, settings)} ${horario} y que paga al recibir, y pregúntale su distrito (si falta la talla, pregúntala en el mismo mensaje, en una sola pregunta).`;
      } else if (!z && !dLima.solo && dicho) {
        // Ya se le habló del horario («si estás en Lima con cobertura…») y recién dice su distrito: que no dude
        system += `\n\n## LA CLIENTA ES DE ${dLima.texto.toUpperCase()} (Lima, con cobertura)\nSÍ llegamos a ${dLima.nombre} con nuestro motorizado y paga al recibir. Díselo si todavía no se lo confirmaste y sigue con el paso que toca. NUNCA digas «déjame confirmar si llegamos a tu zona» ni la pases a la asesora por su zona.`;
      } else if (!z && !dicho) {
        horarioLima = { horario, dia: entregaDia(now(), settings.timezone, settings), nombre: dLima.nombre };
        system += `\n\n## LA CLIENTA ES DE ${dLima.texto.toUpperCase()} (Lima, con cobertura)\nEn ESTA respuesta dile ya cuándo le llega, aunque todavía falten la talla o los colores: «A ${dLima.nombre} te lo llevamos ${entregaDia(now(), settings.timezone, settings)} con nuestro motorizado, ${horario} 🛵 Delivery GRATIS y pagas recién al recibir 💵». Luego sigue con lo que falte (una sola pregunta). Si solo dijo «Lima» sin distrito, pregúntale su distrito y dile que en Lima el envío es GRATIS y paga al recibir.`;
      }
    }
  }
  // Saldo al recoger ya calculado (caso real Salvia: «3 jumpers S/159 … resto S/123» en vez de S/129)
  const pc = cfgForChat(store, chat);
  const pct = Number(pc.adelanto_pct) || 0;
  const adel = pct ? 0 : Number(pc.adelanto) || 30;
  const maxU = Math.max(0, ...Object.keys(pc.precios || {}).map(Number).filter(Boolean), pc.mayor_desde || 0);
  const saldos = [];
  for (let u = 1; u <= Math.min(maxU, 12); u++) {
    const t = priceFor(u, pc);
    const a = pct ? adelantoPara(pc, t) : adel;
    if (t > a) saldos.push(pct ? `${u} → total S/${t}, adelanto S/${a}, resto S/${Math.round((t - a) * 100) / 100}` : `${u} → total S/${t}, resto S/${Math.round((t - a) * 100) / 100}`);
  }
  // Stock al día (se descuenta solo con cada venta): lo agotado no se ofrece
  const stock = await stockAhora(env, store.id, ocfg).catch(() => null);
  if (stock) {
    const lista = Object.entries(stock).map(([c, n]) => `${c}: ${n === 0 ? 'AGOTADO' : `quedan ${n}`}`).join(' · ');
    const alias = Object.entries(ocfg.stock.alias || {}).map(([k, v]) => `«${k}» = ${v}`).join(', ');
    system += `\n\n## STOCK AHORA (manda sobre todo lo demás)\n${lista}\n- Un color AGOTADO no se ofrece ni se pone en un pedido: dile con cariño que se agotó y ofrécele otro de los que quedan.\n- Si pide más prendas de un color de las que quedan, dile cuántas quedan y que complete con otro color.\n- No digas cuántas quedan, salvo que sean 3 o menos («¡quedan las últimas!»).${alias ? `\n- Escribe siempre el nombre del color de esta lista: ${alias}.` : ''}`;
  }
  if (saldos.length) system += `\n\n## CUENTAS YA HECHAS (provincia: adelanto ${pct ? `del ${pct}% del total, según cuántas prendas lleve` : `S/${adel}`}, el resto se paga al recoger)\n${saldos.join(' · ')}\nUsa estos números tal cual; no hagas la resta tú.${pct ? ` En el formulario de agencia pon la línea «Adelanto: S/…» con el adelanto de su cantidad y el Monto restante.\n- Cada vez que hables del adelanto dile la CIFRA EXACTA en soles de su cantidad (ej. «Separas con solo S/${adelantoPara(pc, priceFor(2, pc) || 0) || 'X'} y el resto lo pagas al recoger»), nunca solo «el ${pct}%» ni «la mitad». Si aún no sabes cuántas lleva, da la cifra de cada promo en una línea.` : ''}`;
  system += `\n\n## CÓMO RESPONDER (reglas del sistema)
- Si la clienta te hizo una pregunta, respóndela PRIMERO (en tu primer mensaje) y recién después pide lo que falta. Nunca la ignores ni empieces con «Disculpa» o «Perdón».
- No repitas un mensaje que ya le mandaste igual (por ejemplo, el pedido de datos o el adelanto): si falta algo, pídelo en una línea corta.
- En el formulario y en "datos" escribe nombres, ciudades, distritos, direcciones y la sede con mayúscula inicial y lo demás en minúscula (María López, Cusco, Urubamba, Shalom Av. La Cultura), nunca TODO EN MAYÚSCULAS aunque ella lo escriba así.
- Si pregunta si es contra entrega, contéstale claro según tu guía y su destino (Lima o provincia) antes de seguir; si aún no sabes su destino, explica las dos formas en 2 líneas.
- Si te dice un pueblo o lugar que no reconoces (ej. San Alejandro, La Banda), NO digas «déjame confirmar si llegamos» ni pases a tu compañera: pregúntale de qué departamento y provincia es («¿De qué departamento es, preciosa? 😊»). Fuera de Lima siempre llegamos por agencia; solo falta saber cuál le queda.
- Si te pregunta el precio pocos segundos después de que el bot le mandó los precios (se cruzaron los mensajes), no repitas toda la tabla: dile en 1 línea «Te dejé los precios arriba 👆» con la promo más elegida y sigue con lo que falta (su talla).
- Lee TODOS los mensajes de la clienta desde tu última respuesta${nuevos.length > 1 ? ` (esta vez son ${nuevos.length}: ${nuevos.map((t) => `«${clip(t, 80)}»`).join(', ')})` : ''} y respóndelos juntos, en orden, sin dejar ninguno.
- Los precios ya se los mandó el bot al inicio. Si pregunta el precio, contesta en 1 o 2 líneas (la promo o el precio de la cantidad que quiere) y sigue con el paso que toca. No repitas la tabla completa.
- Si pregunta qué talla le queda, pídele su talla de jean (o su peso y estatura) y recomiéndale una. No le muestres colores hasta saber su talla.
- Nunca digas «déjame confirmar», «te aviso en un momento» ni algo parecido: responde con lo que sabes. Si no tienes una sede en la lista, pregúntale su distrito o la ciudad más cercana.
- No digas «de nada» si no te agradeció.
- Si una palabra no tiene sentido o parece un error del corrector del celular (ej. «Soy Calderón y piernona» = caderona), entiéndela por el contexto; NUNCA la tomes como un lugar ni pases a la asesora por eso. Una zona es dudosa solo si dijo un distrito o lugar real; si no sabes si es un lugar, pregúntale su distrito o ciudad.
- En el formulario, después de «Shalom:» u «Olva:» va solo la ciudad y el nombre de la agencia (ej. «Shalom: Trujillo Liverpool 🚚📦»), nunca la dirección ni referencias.
- Un número suelto («20», «30», «10») NUNCA es una agencia ni una sede: casi siempre es un monto. La sede sale solo de la lista de agencias o del nombre de una agencia.
- No prometas regalos, descuentos ni nada que no esté en tu guía.
- Si dice que no le interesa, «no gracias» o que no le alcanza: no insistas ni le vuelvas a preguntar la talla. Si fue por el precio, ofrécele en 1 línea llevar solo 1 unidad (y, si es de Lima, que paga al recibir); si no, despídete amable en 1 mensaje corto y deja la puerta abierta.${vars.__no ? '\n- ESTA CLIENTA ACABA DE DECIR QUE NO: responde solo con lo de arriba (un mensaje corto), sin preguntas de venta.' : ''}
- Si pregunta cómo pagar o a qué número yapear: en Lima con cobertura paga al recibir; para Shalom/provincia dale el adelanto con los datos de pago${settings.pay_yape ? ` (Yape / Plin: ${settings.pay_yape}${settings.pay_titular ? `, a nombre de ${settings.pay_titular}` : ''})` : ''}, aunque todavía no le hayas mandado el formulario. NUNCA digas que no tienes la información de pago ni que contacte a otra persona.`;
  // (26 dic 2026, caso real en Short Fajero: «Los 3» / «Sí» / «tu número de Yape» y la IA seguía preguntando los
  // colores en bucle hasta que la clienta se fue) Respuestas cortas que ya deciden y candado contra preguntar lo mismo.
  system += `\n\n## RESPUESTAS CORTAS QUE YA DECIDEN (reglas del sistema)
- Si le mostraste o listaste los colores y ella dice «los 3», «las 2», «todos», «uno de cada», «de cada color», «los que me dijiste» o «sí» cuando la cantidad que pidió es igual a los colores que le listaste: es UNO DE CADA color de los que listaste. Anótalos en "datos.colores", confírmalo en 1 línea («¡Listo! 1 Negro, 1 Celeste y 1 Azul noche 😍») y pasa al paso siguiente (destino o datos). No vuelvas a preguntar los colores.
- Si te pide tu Yape, tu número o tu cuenta, o dice «yo quiero», «sí casera», «envíamelo», «ya»: QUIERE COMPRAR. No le vuelvas a preguntar lo mismo: si te falta algo, propónlo tú y sigue al cierre (datos, formulario y, en provincia, el adelanto con los datos de pago).
- Nunca hagas la misma pregunta más de 2 veces. Si después de 2 veces no queda claro, propón TÚ una opción concreta y pídele que confirme con un SÍ (ej. «¿Te los separo así: 1 Negro, 1 Celeste y 1 Azul noche? 😊»).`;
  {
    const iaPrev = results.filter((m) => m.direction === 'out' && ['ia', 'bot'].includes(m.sender)).slice(-6).map((m) => String(m.body || ''));
    const pregColor = iaPrev.filter((t) => /colou?r/i.test(t) && /\?/.test(t)).length;
    const yaTieneColores = !!String(vars.colores || '').trim();
    if (pregColor >= 2 && !yaTieneColores) {
      const corto = nuevos.join(' ');
      system += `\n\n## YA LE PREGUNTASTE LOS COLORES ${pregColor} VECES (manda sobre tu guía)\nNo vuelvas a preguntarle «¿cuáles colores?». Lo último que dijo: «${clip(corto, 160)}». Si eso es «los N», «todos», «sí», «uno de cada» o un número igual a los colores que le listaste, son uno de cada color. Si no se entiende, propón TÚ una combinación concreta con los colores disponibles de su talla y pídele que confirme con un SÍ. En el mismo mensaje avanza al siguiente paso (destino o datos).`;
    }
  }
  if (vars.__volvio) {
    system += `\n\n## VOLVIÓ DESDE UN ANUNCIO NUEVO\nEsta clienta ya había conversado antes y volvió a escribir desde un anuncio. Salúdala con cariño como alguien que regresa (sin presentarte de nuevo), recuérdale en 1 línea lo que ya había elegido y retoma el paso pendiente con UNA pregunta. No le repitas precios ni fotos que ya vio.`;
  }
  if (vars.__retoma) {
    system += `\n\n## LA ASESORA TODAVÍA NO LE RESPONDIÓ\nAntes la pasaste a una compañera, pero nadie le contestó y ella siguió escribiendo. Ahora atiéndela TÚ: responde todo lo que preguntó después (fotos, colores, tallas, precios, su distrito o ciudad) y sigue la venta con el paso que toca. No le digas que la pasaste a nadie ni que «una compañera te confirma». Solo vuelve a pasarla si pide hablar con una persona, es un reclamo o algo que de verdad no está en tu guía.`;
  }
  if (vars.__equipo) {
    system += `\n\n## TU COMPAÑERA YA LE RESPONDIÓ (manda sobre todo lo demás)\nEl equipo le escribió a la clienta: «${clip(vars.__equipo, 600)}». Eso es verdad y ya está decidido: no lo repitas, no lo contradigas ni vuelvas a preguntar o confirmar lo mismo (si le confirmó que llegamos a su zona, su zona SÍ tiene cobertura: contra entrega con motorizado). Continúa la venta TÚ, sin decir que cambió la persona: si va a Lima y la entrega ya quedó confirmada, dile en 1 mensaje cuándo llega y entre qué horas (${zonaProv ? 'según su envío' : `${entregaDia(now(), settings.timezone, settings)}, ${horarioDe(settings)}`}${zonaProv ? '' : '; si tu compañera dijo otro día, vale el de ella'}), que el delivery es gratis y paga al recibir, y pídele los datos que faltan. En los demás casos sigue con el paso que toca. No la pases a la asesora por lo que tu compañera ya resolvió. Si tu compañera le hizo una pregunta que ella todavía no contesta, devuelve "mensajes": [].`;
  }
  delete vars.__equipo;
  delete vars.__retoma;
  delete vars.__volvio;
  delete vars.__primer;
  if (vars.talla) system += `\n\n## TALLA YA ELEGIDA: ${vars.talla}\nNO le vuelvas a preguntar la talla. Si todavía no vio los colores, muéstrale los de su talla${arows.some((a) => a.key === `colores-${vars.talla}`) ? ` (archivo colores-${vars.talla})` : ''} y pregúntale cuáles quiere.`;
  if (celWa) system += `\n\n## CELULAR DE LA CLIENTA: ${vars.celular}\nYa lo tenemos de su WhatsApp. NO se lo pidas: al pedir datos quita la línea «Celular:» (pide solo lo que falta) y en los formularios usa este número.`;
  // Agencias Shalom: solo provincia o Lima sin cobertura. Si tocó una de la lista, queda guardada exacta.
  let ag = {};
  try {
    ag = JSON.parse(chat.bot_ag || '{}') || {};
  } catch {}
  const prevSede = vars.sede_shalom || null;
  const ins = results.filter((m) => m.direction === 'in').map((m) => String(m.transcript || m.body || ''));
  const lastIn = (ins[ins.length - 1] || '').trim().toLowerCase();
  let tapped = (ag.opts || []).find((o) => o.t.toLowerCase() === lastIn);
  // ¿Ya mandó la captura del pago? (una foto o un PDF de la clienta)
  const hasCaptura = results.some((m) => m.direction === 'in' && (m.type === 'image' || m.type === 'document'));
  const datosOk = () => !!(String(vars.nombre || '').trim() && String(vars.dni || '').trim() && String(vars.celular || '').trim());
  // Zona de la clienta para reconocer la agencia que ella misma escribe («Shalom Av grau»)
  const zonaAg = () => [vars.destino, vars.distrito, ...ins.slice(-4)].filter(Boolean).join(' . ');
  // Las líneas donde habla de la agencia (sin su nombre ni DNI): «Yessica… / 4597… / Shalon Tambopata av Ucayali»
  const lineasSede = (t) => String(t || '').split(/\n+/).filter((l) => /shal?l?o[mn]|salom|agencia|sede|recoj|recog/i.test(l)).join(' . ');
  if (!tapped && !vars.sede_shalom && settings.agencias_on !== 0) {
    const txt = ag.opts?.length ? lastIn : lineasSede(ins[ins.length - 1]);
    const m = txt ? await matchAgency(env, txt, zonaAg(), quiereOlva ? 'olva' : 'shalom').catch(() => null) : null;
    if (m?.agencia) tapped = { f: m.agencia.full, escrita: true, c: quiereOlva ? 'olva' : 'shalom' };
  }
  if (tapped) {
    vars.sede_shalom = tapped.f;
    ag.chosen = tapped.f;
    const cur = tapped.c || ag.courier || 'shalom';
    if (cur === 'olva') vars.courier = 'olva';
    else delete vars.courier;
    if (cur === 'olva') system += `\n\n## VA POR OLVA\nEligió una agencia de Olva: en el formulario escribe «Olva: [sede] 🚚📦» en vez de Shalom.`;
    system = system.replace('## DATOS YA GUARDADOS DE ESTA CLIENTA\n', `## DATOS YA GUARDADOS DE ESTA CLIENTA\nsede_shalom (la eligió de la lista): ${tapped.f} · `);
    system += `\n\n## LA CLIENTA ACABA DE ELEGIR SU AGENCIA: ${tapped.f}\n${tapped.escrita ? 'La escribió ella y es una agencia real del sistema. ' : ''}En el formulario escribe exactamente «${cur === 'olva' ? 'Olva' : 'Shalom'}: ${tapped.f} 🚚📦» (solo ciudad y agencia, sin dirección). Confírmala en una línea y sigue con lo que falta: ${datosOk() ? 'ya tiene sus datos, así que envía el formulario Shalom con los datos de pago y pide la captura del adelanto' : 'si en sus mensajes ya están su nombre y DNI, envía el formulario Shalom con los datos de pago y pide la captura del adelanto; si falta alguno, pídelo'}. ${hasCaptura ? '' : 'Todavía NO envió la captura del pago: NO uses el caso yape_sede ni digas que tu compañera valida el pago.'}`;
  }
  let near = null;
  // Busca agencias con lo último que escribió + su destino, sin su nombre: un apellido («Flores», «Trujillo») no es su ciudad
  const buscarAgencias = () => {
    const nombreRe = String(vars.nombre || '').trim().split(/\s+/).filter((w) => w.length > 2).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const sinNombre = (t) => (nombreRe.length ? String(t).replace(new RegExp(`(^|[^\\p{L}])(${nombreRe.join('|')})(?=[^\\p{L}]|$)`, 'giu'), '$1') : t);
    const quiere = /shalom|agencia|recoj|recog/i.test([...ins.slice(-4), vars.destino].filter(Boolean).join(' '));
    const txt = [...ins.slice(-3).map(sinNombre), vars.destino, vars.distrito].filter(Boolean).join(' . ');
    const sin = cfgOf(store).sin_cobertura;
    return (async () => {
      if (quiereOlva) return agenciesNear(env, txt, sin, true, 'olva');
      // Shalom primero (más barato); si en su lugar no hay Shalom, Olva
      return (await agenciesNear(env, txt, sin, quiere, 'shalom')) || (await agenciesNear(env, txt, sin, quiere, 'olva'));
    })().catch(() => null);
  };
  if (!vars.sede_shalom && settings.agencias_on !== 0) {
    // ¿Tocó una provincia/distrito de la lista anterior? Se usa esa zona tal cual
    const zona = (ag.zonas || []).find((z) => z.t.toLowerCase() === lastIn);
    if (zona) near = await agenciesIn(env, ag.nivel, zona.n, ag.dep, ag.courier || 'shalom').catch(() => null);
    // (si pidió Shalom / agencia, aunque sea de Lima, buscarAgencias también ofrece agencias de Lima)
    // Su ubicación: en provincia (o Lima sin cobertura / si pidió agencia) se le ofrecen las 3 agencias más cercanas
    if (!near && ubic) {
      const z = ubic.zona;
      const quiere = /shalom|agencia|recoj|recog/i.test([...ins.slice(-4), vars.destino].filter(Boolean).join(' '));
      const sinCob = zonasSin(cfgOf(store).sin_cobertura).some((x) => !x.parcial && normL(z.dist).includes(normL(x.name)));
      if (!(z.lima && z.km < 12) || quiere || sinCob) near = ubic;
      else system += `\n\n## UBICACIÓN DE LA CLIENTA\nMandó su ubicación: está en ${z.dist}, Lima. Ahí llega el motorizado (contra entrega). Úsala como referencia de su dirección; igual pídele su dirección escrita (calle y número) si no la dio.`;
    }
    if (!near) near = await buscarAgencias();
    if (near && !datosOk()) {
      system += `\n\n## AGENCIA ${COURIER[near.courier || 'shalom'].toUpperCase()}: TODAVÍA NO\nLa clienta va por agencia (${near.lugar}). Primero pide sus datos (nombre y apellido, DNI y celular) en un solo mensaje. NO le preguntes la agencia ni la sede todavía: apenas dé sus datos, el sistema le manda la lista de agencias para tocar.`;
    } else if (near?.kind === 'agencias') {
      system += `\n\n## AGENCIAS ${COURIER[near.courier || 'shalom'].toUpperCase()} EN ${near.lugar} (lista real del sistema${near.total > near.agencias.length ? `, las ${near.agencias.length} primeras de ${near.total}` : ''})\n${near.agencias.map((a, i) => `${i + 1}. ${titulo(a.name)} — ${titulo(a.address || '')}${a.horario ? ` · ${a.horario}` : ''}`).join('\n')}\nSi la clienta envía por agencia, ofrece SOLO estas, no inventes otras. Ya dio sus datos: ahora pregúntale en qué agencia recoge (el sistema le manda la lista para tocar justo después de tu mensaje: no la copies entera). NO envíes todavía el formulario ni los datos de pago: eso va cuando elija su agencia. Cuando elija, pon en "datos" sede_shalom con el nombre exacto.`;
    } else if (near?.kind === 'zonas') {
      system += `\n\n## AGENCIAS ${COURIER[near.courier || 'shalom'].toUpperCase()} EN ${near.lugar}\nHay ${near.total} agencias ${COURIER[near.courier || 'shalom']} en ${near.lugar}: son demasiadas para ofrecerlas todas. Ya dio sus datos: ahora pregúntale en qué ${near.nivel} o ciudad está (por ejemplo: ${near.zonas.slice(0, 4).map((z) => titulo(z.name)).join(', ')}). El sistema le manda la lista para tocar después de tu mensaje. No ofrezcas ninguna agencia todavía ni inventes direcciones.`;
    }
  }
  const caseIds = (node.cases || []).map((c) => c.id);
  // Billetera: una tienda de alumno sin saldo no llama a la IA (pasa a la asesora)
  const allow = await iaAllowed(env, store.id);
  if (!allow.ok) {
    await alertFor(env, store, chat, allow.ajena
      ? { kind: 'ia', title: 'Esta tienda necesita su propia clave de IA', body: 'La IA no respondió y el chat pasó a la asesora. Esta tienda es de otra persona y no puede usar la clave del dueño de la empresa: hay que poner su propia clave de Anthropic.', dedupe: true }
      : { kind: 'ia', title: 'Conecta tu IA para que tu bot responda', body: 'La IA no respondió y el chat pasó a tu asesora. Conecta tu cuenta de Anthropic en Configuración → Bot Suyon AI → IA Suyon (son 4 pasos).', dedupe: true });
    return { ok: false };
  }
  let reply = null;
  let lastErr = null;
  let colorFix = null;
  let formFix = false;
  const lastInImage = results.length && results[results.length - 1].direction === 'in' && results[results.length - 1].type === 'image';
  // Hasta 2 intentos: si la IA no responde en el formato pedido, se le pide de nuevo. Nunca se manda texto raro.
  for (let attempt = 0; attempt < 2 && !reply; attempt++) {
    const h = attempt ? [...hist, { role: 'assistant', text: lastErr.raw || '(vacío)' }, { role: 'user', text: 'Tu respuesta anterior no vino en el formato pedido. Responde de nuevo SOLO con el JSON {"mensajes":[...],"caso":...,"datos":{...}}, sin nada antes ni después.' }] : hist;
    let out;
    try {
      out = await callModel(env, settings, system, h);
    } catch (e) {
      // IA saturada (503/529…) o sin red: la clienta no recibe «Estamos validando» todavía; se vuelve a intentar en 2 min (hasta 2 veces).
      // Así le pasó a una clienta del 912 el 13 nov: preguntó su talla por peso/estatura, la IA dio 503 y quedó en pausa sin respuesta.
      if (e.transient && !chat.sim && (Number(vars.__iaRetry) || 0) < 2) {
        vars.__iaRetry = (Number(vars.__iaRetry) || 0) + 1;
        await saveState(env, chat.id, { bot_flow_id: flow.id, bot_node: node.id, bot_wait: 2, bot_vars: vars, handler: 'bot' });
        await env.DB.prepare(`INSERT INTO bot_jobs (store_id, chat_id, flow_id, kind, node_id, cancel_on, run_at, created_at) VALUES (?, ?, ?, 'ia_again', ?, 'none', ?, ?)`)
          .bind(store.id, chat.id, flow.id, node.id, now() + 2 * MIN, now()).run();
        return { aborted: true };
      }
      const sinSaldo = /credit balance|purchase credits/i.test(e.message);
      const malaClave = /invalid x-api-key|authentication_error/i.test(e.message);
      await alertFor(env, store, chat, sinSaldo
        ? { kind: 'ia', title: 'Se acabó tu saldo en Anthropic', body: 'La IA no respondió y el chat pasó a tu asesora. Recarga en console.anthropic.com → Settings → Billing (desde US$5) y tu bot vuelve a responder solo.', dedupe: true }
        : malaClave
          ? { kind: 'ia', title: 'Tu clave de Anthropic ya no funciona', body: 'La IA no respondió y el chat pasó a tu asesora. Crea una clave nueva en console.anthropic.com → API Keys y conéctala en Configuración → Bot Suyon AI → IA Suyon.', dedupe: true }
          : { kind: 'ia', title: e.noKey ? 'Falta la clave de la IA' : 'La IA no pudo responder', body: e.message, dedupe: !!e.noKey });
      return { ok: false };
    }
    delete vars.__iaRetry; // respondió: se reinician los reintentos
    await logIA(env, store, settings, out);
    const p = parseReply(out.text, caseIds);
    if (p.valid && (p.mensajes.length || p.caso || allowEmpty)) reply = p;
    else lastErr = { raw: clip(out.text, 1500) };
    // Candado de colores: si la IA armó el pedido con un color que la clienta nunca dijo, se le pide corregir (1 vez)
    if (reply && !colorFix && !lastInImage) {
      const extra = coloresNoPedidos(reply.datos?.colores, ins);
      if (extra.length) {
        colorFix = extra;
        hist.push({ role: 'assistant', text: clip(out.text, 1500) }, { role: 'user', text: `(Nota del sistema, no de la clienta) La clienta NO pidió: ${extra.join(', ')}. Corrige tu respuesta: usa SOLO los colores que ella dijo, sin sumar otros por tu cuenta. Si quiere más prendas, pregúntale cuáles. Responde de nuevo solo con el JSON.` });
        reply = null;
        attempt = -1;
      }
    }
    // Candado del formulario: la cantidad tiene que ser la suma de los colores y el total el de la tabla de precios.
    // (D´Loire 24 nov: «Cantidad: 6» con 7 colores; Porte 18 nov: 4 vestidos a S/209 cuando eran S/219)
    if (reply && !formFix) {
      const malo = formularioNoCuadra(reply.mensajes, cfgForChat(store, chat), storeColors(store));
      if (malo) {
        formFix = true;
        hist.push({ role: 'assistant', text: clip(out.text, 1500) }, { role: 'user', text: `(Nota del sistema, no de la clienta) Tu formulario no cuadra: ${malo}. Corrige el formulario (cantidad = número de prendas que eligió, cada color con su cantidad y su talla, y el total según la tabla de precios). Si no sabes cuántas de cada color quiere, pregúntale en vez de mandar el formulario. Responde de nuevo solo con el JSON.` });
        reply = null;
        attempt = -1;
      }
    }
  }
  // La clienta escribió mientras la IA pensaba: se vuelve a pensar con sus mensajes nuevos (no se manda una respuesta vieja)
  if (!final && (await newestIn(env, chat.id)) > seenId) return { redo: true };
  if (!chat.sim) await env.DB.prepare('UPDATE chats SET bot_seen = MAX(COALESCE(bot_seen, 0), ?) WHERE id = ?').bind(seenId, chat.id).run();
  if (!reply) {
    await alertFor(env, store, chat, { kind: 'ia', title: 'La IA respondió algo que no se puede mandar', body: 'No se envió nada a la clienta y pasó a la asesora. Respuesta de la IA: ' + clip(lastErr?.raw || '', 1500) });
    return { ok: false };
  }
  // Nunca mandar a la clienta un dato de pago que falta llenar
  if (reply.mensajes.some((m) => /\[FALTA [A-Z]+\]/.test(m.texto || ''))) {
    await alertFor(env, store, chat, { kind: 'ia', title: 'Faltan los datos de pago en IA Suyon', body: 'La IA iba a mandar «[FALTA …]» a la clienta. No se envió y pasó a la asesora. Llénalos en Configuración → Bot Suyon AI → IA Suyon.', dedupe: !chat.sim });
    return { ok: false };
  }
  // Formulario de Shalom sin datos de pago: el sistema agrega el mensaje con el Yape (en Botcake la IA a veces lo olvidaba
  // y la clienta se quedaba lista para pagar sin saber a dónde)
  const yapeDig = String(settings.pay_yape || '').replace(/\D/g, '');
  if (yapeDig.length >= 6 && reply.mensajes.some((m) => /monto restante/i.test(m.texto || ''))) {
    const tieneYape = (t) => String(t || '').replace(/\D/g, '').includes(yapeDig);
    const yaSeMando = results.some((m) => m.direction === 'out' && tieneYape(m.body));
    if (!yaSeMando && !reply.mensajes.some((m) => tieneYape(m.texto))) {
      const fc = cfgForChat(store, chat);
      const ft = reply.mensajes.map((m) => m.texto || '').join('\n');
      const fa = ft.match(/adelanto\s*:\s*\**\s*S\/\s*([\d.,]+)/i);
      const ftot = ft.match(/monto total\s*:\s*\**\s*S\/\s*([\d.,]+)/i);
      const adel = fa ? Number(fa[1].replace(/,/g, '')) : ftot ? adelantoPara(fc, Number(ftot[1].replace(/,/g, ''))) : fc.adelanto_pct ? 0 : fc.adelanto || 30;
      reply.mensajes.push({
        texto: `${fc.adelanto_pct ? `Separa tu pedido con el adelanto${adel ? ` de S/${adel}` : ''} (${fc.adelanto_pct}% del total) y lo enviamos 🚚💕` : `Separa solo con S/${adel} y enviamos tu pedido 🚚💕`}\n\n👉 Yape / Plin: ${settings.pay_yape}${settings.pay_titular ? `\nA nombre de: ${settings.pay_titular}` : ''}\n\nEnvíame la captura para separarlo 📦`,
      });
    }
  }
  // Si aun así quedó un color que no pidió, no se guarda en sus datos
  if (colorFix && reply.datos?.colores) {
    const still = coloresNoPedidos(reply.datos.colores, ins);
    if (still.length) reply.datos.colores = String(reply.datos.colores).split(/\s*,\s*|\s+y\s+/).filter((c) => !still.includes(c.trim())).join(', ');
  }
  const prevFecha = vars.fecha_entrega || null;
  for (const [k, v] of Object.entries(reply.datos)) if (v != null && String(v).trim()) vars[k] = clip(k === 'talla' ? separarCintura(v).limpio : String(v), 200);
  fixIds(vars, lastIn);
  // Nombres, ciudades y sedes con mayúscula inicial (no TODO EN MAYÚSCULAS): se copian y pegan tal cual
  for (const k of ['nombre', 'distrito', 'destino', 'sede_shalom', 'direccion']) if (typeof vars[k] === 'string' && vars[k]) vars[k] = titulo(vars[k]);
  // Entrega en el día que eligió: fecha válida (hoy a 45 días) y recordatorios diarios hasta la víspera
  if (vars.fecha_entrega !== prevFecha) {
    const f = fechaValida(vars.fecha_entrega, store.timezone, settings);
    if (f) vars.fecha_entrega = f;
    else if (prevFecha) vars.fecha_entrega = prevFecha;
    else delete vars.fecha_entrega;
    if (f && f !== prevFecha) await programarFecha(env, store, chat, f).catch((e) => console.error('fecha', e));
  }
  if (celWa && !vars.celular) vars.celular = celWa;
  // «20» (un monto) no es una agencia: caso real Salvia «Sede: 20 (Chancay)»
  if (vars.sede_shalom && vars.sede_shalom !== prevSede && !sedeValida(vars.sede_shalom)) {
    if (prevSede) vars.sede_shalom = prevSede;
    else delete vars.sede_shalom;
  }
  // Sede que puso la IA sin que la clienta la tocara de la lista: solo vale si es UNA agencia real de su zona
  // (caso real: «Shalom Av grau» → la IA la guardó tal cual y la lista nunca salió)
  if (!ag.chosen && vars.sede_shalom && vars.sede_shalom !== prevSede && settings.agencias_on !== 0) {
    const m = await matchAgency(env, [vars.sede_shalom, lineasSede(lastIn)].join(' . '), zonaAg(), quiereOlva ? 'olva' : 'shalom').catch(() => null);
    if (m?.agencia) ag.chosen = m.agencia.full;
    else if (m?.ninguna && !hasCaptura) {
      if (!near && datosOk()) near = await buscarAgencias();
      if (near) {
        vars.__sede_txt = clip(String(vars.sede_shalom), 120);
        delete vars.sede_shalom; // no está en el sistema: sale la lista para que elija una real
      }
    }
  }
  if (ag.chosen) vars.sede_shalom = ag.chosen; // la elegida de la lista manda
  // «Yape + sede» solo vale con captura del pago, sede y datos: si falta algo, la IA sigue vendiendo (no pasa a la asesora)
  if (reply.caso === 'yape_sede' && !(hasCaptura && String(vars.sede_shalom || '').trim() && datosOk())) reply.caso = null;
  const cs = (node.cases || []).find((c) => c.id === reply.caso);
  const sendIt = !cs || cs.send_reply !== false;
  // Si en esta respuesta sale la lista de agencias, todavía no van el formulario ni los datos de pago (van cuando elija)
  if (sendIt && !near && !cs && !vars.sede_shalom && datosOk() && settings.agencias_on !== 0) near = await buscarAgencias();
  if (sendIt && near && !cs && !vars.sede_shalom && datosOk() && ag.lugar !== `${near.courier === "olva" ? "olva:" : ""}${near.kind}:${near.lugar}`) {
    const esForm = (t) => /monto restante|sede\s*:|yape|plin|captura|\d{3}\s?\d{3}\s?\d{3}/i.test(String(t || ''));
    const antes = reply.mensajes.length;
    reply.mensajes = reply.mensajes.filter((m) => !esForm(m.texto));
    if (reply.mensajes.length < antes && !reply.mensajes.some((m) => String(m.texto || '').trim())) {
      reply.mensajes.push({ texto: `¡Gracias${vars.nombre ? `, ${String(vars.nombre).trim().split(/\s+/)[0]}` : ''}! 💕 Ahora elige la agencia Shalom donde vas a recoger 👇` });
    }
  }
  // En el formulario, «Shalom:» / «Olva:» llevan solo la sede corta (ciudad + agencia), sin dirección (pedido de Jordan, 7 dic)
  if (sendIt) {
    const corta = vars.sede_shalom ? sedeCorta(vars.sede_shalom) : '';
    reply.mensajes = reply.mensajes.map((m) => {
      const t = String(m.texto || '');
      if (!/^\s*(?:\S+\s+)?(shalom|olva)\s*:/im.test(t)) return m;
      return { ...m, texto: t.replace(/^(\s*(?:\S+\s+)?)(shalom|olva)\s*:\s*([^\n]*)$/gim, (x, pre, cur, resto) => {
        const emo = (resto.match(/[🚚📦\s]+$/u) || [' 🚚📦'])[0];
        const sede = resto.replace(/[🚚📦\s]+$/u, '').trim();
        if (!sede || /^\[/.test(sede) || (!corta && !/ — |\(/.test(sede))) return x;
        return `${pre}${cur}: ${corta || sedeCorta(sede)}${emo.startsWith(' ') ? emo : ` ${emo}`}`;
      }) };
    });
  }
  // Código de empaque al final del formulario (pedido de Jordan, 12 dic): «📦 Código de empaque: VES MAO L NEG/VIN»
  if (sendIt && Array.isArray(reply.mensajes)) {
    const ecfg = cfgForChat(store, chat);
    const own = storeColors(store);
    // Talla con su número de jean: «✅ Talla: S (28)» (24 dic, pedido de Jordan)
    if (store.rubro !== 'simple') for (const m of reply.mensajes) {
      if (!/pedido\s*:/i.test(m.texto || '') || !/talla\s*:/i.test(m.texto || '')) continue;
      const its = await cinturasDelChat(env, store.id, chat.id, itemsFromVars(varsFromForm(m.texto), ecfg, own)).catch(() => []);
      m.texto = formConCintura(m.texto, its);
    }
    reply.mensajes = reply.mensajes.map((m) => {
      const t = String(m.texto || '');
      const nuevo = conCodigoEmpaque(t, (x) => itemsFromVars(varsFromForm(x), ecfg, own), { ...ecfg, colores: [...(ecfg.colores || []), ...own] });
      return nuevo === t ? m : { ...m, texto: nuevo };
    });
  }
  // (21 dic, pedido de Jordan) La clienta pidió su pedido para otro día: el formulario de Lima lo dice arriba, así la
  // asesora que lo copia al grupo no se confunde
  if (sendIt && Array.isArray(reply.mensajes) && /^\d{4}-\d{2}-\d{2}$/.test(vars.fecha_entrega || '') && vars.fecha_entrega > localDay(now(), store.timezone || 'America/Lima')) {
    const linea = `📅 PARA EL ${diaTexto(vars.fecha_entrega).replace(/^el /, '').toUpperCase()}`;
    reply.mensajes = reply.mensajes.map((m) => {
      const t = String(m.texto || '');
      if (!/env[ií]o\s+para\s*:\s*lima/i.test(t) || !/Pedido:/i.test(t) || /📅\s*PARA EL/i.test(t)) return m;
      return { ...m, texto: `${linea}\n\n${t}` };
    });
  }
  // Clienta de Lima con cobertura: si la IA dijo el día pero se olvidó el horario, se agrega (caso real Sally 8 dic)
  if (sendIt && horarioLima && Array.isArray(reply.mensajes)) {
    const txts = reply.mensajes.map((m) => String(m.texto || ''));
    const conHora = txts.some((t) => /(2|dos) (y|a) (8|ocho)|p\.? ?m\b/i.test(t) || t.includes(horarioLima.horario));
    if (!conHora) {
      const i = txts.findIndex((t) => /te lo (llevamos|llevo|entregamos)|llega (hoy|mañana)/i.test(t));
      if (i >= 0) {
        const t = txts[i];
        const nuevo = /con nuestro motorizado/i.test(t) ? t.replace(/con nuestro motorizado/i, (m) => `${m}, ${horarioLima.horario}`) : t.replace(/(hoy|mañana|el (lunes|martes|miércoles|jueves|viernes|sábado))\b/i, (m) => `${m} ${horarioLima.horario}`);
        reply.mensajes[i] = { ...reply.mensajes[i], texto: nuevo === t ? `${t} (${horarioLima.horario})` : nuevo };
      } else {
        reply.mensajes.unshift({ texto: `¡Genial! 🛵 A ${horarioLima.nombre} te lo llevamos ${horarioLima.dia} con nuestro motorizado, ${horarioLima.horario}. Delivery GRATIS y pagas recién al recibir 💵` });
      }
    }
  }
  // «✅ PEDIDO LISTO» lo manda el equipo al poner ✅ LIMA (Mensaje al agendar): la IA no lo repite (pedido de Jordan, 2 dic)
  if (sendIt && cfgOf(store).al_agendar?.on) {
    const antes = reply.mensajes.length;
    reply.mensajes = reply.mensajes.filter((m) => !/PEDIDO LISTO|LLEGA SU PEDIDO/i.test(String(m.texto || '')));
    if (reply.mensajes.length < antes && !reply.mensajes.some((m) => String(m.texto || '').trim())) {
      reply.mensajes.push({ texto: '¡Listo! 💕 Tu pedido ya quedó separado. En unos minutos mi compañera te confirma la entrega 😊' });
    }
  }
  if (sendIt) {
    const sentMedia = new Set(results.filter((m) => m.direction === 'out' && m.media_key).map((m) => m.media_key));
    // Video de envíos garantizado: si la IA pide los datos de Shalom (DNI) y se olvidó del video, va antes de ese mensaje
    const iDni = reply.mensajes.findIndex((m) => /\bDNI\s*:[ \t]*(\n|$)/im.test(String(m.texto || '')));
    if (iDni >= 0 && !reply.mensajes.some((m) => m.archivo === 'video-envios')) {
      const v = await assetFor(env, store.id, 'video-envios');
      if (v && !sentMedia.has(v.r2_key)) reply.mensajes.splice(iDni, 0, { archivo: 'video-envios' });
    }
    let first = true;
    for (const m of reply.mensajes) {
      if (!first) await sleep(900);
      first = false;
      const meta = { flowId: flow.id, node: node.id, sender: 'ia', vars: {} };
      // Cada archivo una sola vez por chat: si ya se mandó, no se repite
      const txt = String(m.texto || '').trim();
      // Texto que señala hacia abajo («Tenemos 9 colores… 👇»): primero el texto y luego la foto (pedido de Jordan, 12 dic)
      const textoAntes = !!(txt && m.archivo && /👇\s*$/u.test(txt));
      if (textoAntes) await botSend(env, store, chat, { kind: 'text', text: String(m.texto) }, meta);
      if (m.archivo) {
        const a = await assetFor(env, store.id, String(m.archivo));
        if (!(a && sentMedia.has(a.r2_key))) {
          await botSend(env, store, chat, { kind: 'file', asset: String(m.archivo) }, meta);
          if (a) sentMedia.add(a.r2_key);
        }
      }
      if (txt && !textoAntes) await botSend(env, store, chat, { kind: 'text', text: String(m.texto) }, meta);
    }
    // Si recién en esta respuesta dio su nombre/DNI, se busca otra vez (ya sin su apellido) para mandarle la lista
    if (!near && !cs && !vars.sede_shalom && datosOk() && settings.agencias_on !== 0) near = await buscarAgencias();
    // La lista de agencias sale recién cuando ya están TODOS sus datos (nombre, DNI y celular), una vez por lugar
    const key = near ? `${near.courier === "olva" ? "olva:" : ""}${near.kind}:${near.lugar}` : null;
    if (near && !cs && !vars.sede_shalom && datosOk() && ag.lugar !== key) {
      await sleep(chat.sim ? 0 : 900);
      const meta2 = { flowId: flow.id, node: node.id, sender: 'bot', vars: {} };
      if (near.kind === 'agencias') {
        const opts = agencyOptions(near.agencias);
        await botSend(env, store, chat, {
          kind: 'text',
          text: `📍 Agencias ${COURIER[near.courier || 'shalom']} en ${near.lugar}${near.total > opts.length ? ` (${opts.length} de ${near.total})` : ''}. Toca la que te queda mejor 👇`,
          opciones: opts.map((o) => (o.desc ? `${o.title} · ${o.desc}` : o.title)),
          boton: 'Ver agencias',
        }, meta2);
        ag = { lugar: key, courier: near.courier || 'shalom', opts: opts.map((o) => ({ t: o.title, f: o.full })) };
      } else {
        const max = near.zonas.length <= 3 ? 20 : 24;
        const zt = near.zonas.map((z) => ({ t: titulo(z.name).length > max ? `${titulo(z.name).slice(0, max - 1)}…` : titulo(z.name), n: z.name, c: z.count }));
        await botSend(env, store, chat, {
          kind: 'text',
          text: `📍 En ${near.lugar} tenemos ${near.total} agencias ${COURIER[near.courier || 'shalom']}. ¿En qué ${near.nivel} estás? 👇${near.mas ? ' Si no está en la lista, escríbela.' : ''}`,
          opciones: zt.map((z) => `${z.t} · ${z.c} ${z.c === 1 ? 'agencia' : 'agencias'}`),
          boton: near.nivel === 'provincia' ? 'Elegir provincia' : 'Elegir distrito',
        }, meta2);
        ag = { lugar: key, courier: near.courier || 'shalom', nivel: near.nivel, dep: near.dep, zonas: zt.map(({ t, n }) => ({ t, n })) };
      }
    }
  }
  if (JSON.stringify(ag) !== (chat.bot_ag || '{}')) await env.DB.prepare('UPDATE chats SET bot_ag = ? WHERE id = ?').bind(JSON.stringify(ag), chat.id).run();
  // Está por agendar → LIMA PENDIENTE o YAPE PENDIENTE (solo si se mandó la respuesta)
  if (sendIt) await ponerPendiente(env, store, chat, vars, reply.mensajes.map((m) => m.texto || '').join('\n')).catch((e) => console.error('pendiente', e));
  if (sendIt) await marcarListo(env, chat.id).catch((e) => console.error('listo', e));
  // Si no responde, la IA sigue sola una vez
  if (!cs && !vars.__no && Number(settings.ia_follow_min) > 0 && (Number(settings.ia_follow_auto) !== 0 || String(settings.ia_follow_text || '').trim())) {
    await env.DB.prepare(
      `INSERT INTO bot_jobs (store_id, chat_id, flow_id, kind, node_id, cancel_on, run_at, created_at) VALUES (?, ?, ?, 'ia_follow', ?, 'reply', ?, ?)`
    ).bind(store.id, chat.id, flow.id, node.id, fitWindow(now() + Number(settings.ia_follow_min) * MIN, 8, 22, store.timezone), now()).run(); // nunca de madrugada
  }
  return { ok: true, caseId: cs?.id || null };
}

// Prueba la IA desde Configuración sin mandar nada a WhatsApp
export async function testIA(env, store, flow, node, text) {
  const settings = await loadSettings(env, store.id);
  const { results: arows } = await env.DB.prepare('SELECT key FROM bot_assets WHERE store_id = ?').bind(store.id).all();
  const system = buildSystem(await withPlan(env, settings), node, [], {}, arows.map((a) => a.key));
  if (!(await iaAllowed(env, store.id)).ok) throw new HttpError(400, 'Tu IA no está conectada. Conéctala arriba, en «Conecta tu IA».');
  const out = await callModel(env, settings, system, [{ role: 'user', text }]);
  const r = parseReply(out.text, (node.cases || []).map((c) => c.id));
  return r.valid ? r : { mensajes: [], caso: null, datos: {}, error: 'La IA no respondió en el formato pedido (en un chat real se reintenta y, si falla, pasa a asesora).' };
}

// «Seguir» (botón del chat): el bot retoma la conversación y contesta lo que la clienta dejó sin responder
// `equipo` (botón «Seguir» de una persona): si lo último lo escribió el equipo, la IA continúa la venta desde ahí y se
// quita el 🆘 «Necesita una asesora» (los de cambio, reclamo, Yape repetido… se quedan).
export async function seguirBot(env, ctx, store, chatId, { equipo = false } = {}) {
  const ag = await pedidoYaAgendado(env, chatId);
  if (ag) return { ok: true, respondio: false, motivo: `Tiene el pedido #${ag.number} agendado: el bot ya no le responde, atiéndela tú.` };
  await env.DB.prepare("UPDATE chats SET bot_paused = 0, handler = 'bot', bot_lock = NULL, updated_at = ? WHERE id = ?").bind(now(), chatId).run();
  const chat = await env.DB.prepare('SELECT * FROM chats WHERE id = ?').bind(chatId).first();
  // El «Estamos validando…» (la IA falló o llegó al tope) no cuenta: lo pendiente es lo que ella escribió antes
  const last = await env.DB.prepare("SELECT id, direction, sender, body, transcript FROM messages WHERE chat_id = ? AND sender != 'sys' AND COALESCE(bot_node, '') != 'error_ia' AND type != 'eliminado' ORDER BY id DESC LIMIT 1").bind(chatId).first();
  if (equipo && chat.resolver_at && ['asesora', 'persona'].includes(chat.resolver_motivo)) {
    await env.DB.prepare('UPDATE chats SET resolver_at = NULL, resuelto_at = ?, updated_at = ? WHERE id = ?').bind(now(), now(), chatId).run();
  }
  let delEquipo = '';
  if (equipo && last?.direction === 'out' && ['ase', 'cel'].includes(last.sender)) {
    const { results: eq } = await env.DB.prepare(
      `SELECT body FROM messages WHERE chat_id = ?1 AND direction = 'out' AND sender IN ('ase', 'cel') AND body IS NOT NULL
        AND id > COALESCE((SELECT MAX(id) FROM messages WHERE chat_id = ?1 AND (direction = 'in' OR sender IN ('ia', 'bot'))), 0) ORDER BY id`
    ).bind(chatId).all();
    const escribio = await env.DB.prepare("SELECT 1 FROM messages WHERE chat_id = ? AND direction = 'in' LIMIT 1").bind(chatId).first();
    if (escribio) delEquipo = eq.map((m) => m.body).join(' / ');
  }
  const pendiente = last?.direction === 'in' || !!delEquipo;
  let flow = chat.bot_flow_id ? await loadFlow(env, chat.bot_flow_id) : null;
  if (!flow) {
    const f = await env.DB.prepare('SELECT id FROM bot_flows WHERE store_id = ? ORDER BY active DESC, id LIMIT 1').bind(store.id).first();
    flow = f ? await loadFlow(env, f.id) : null;
  }
  if (!flow) return { ok: true, respondio: false, motivo: 'Esta tienda no tiene flujo del bot.' };
  if (!pendiente) return { ok: true, respondio: false, motivo: 'El bot quedó activo. Responderá cuando la clienta escriba.' };
  if (!windowOpen(chat)) return { ok: true, respondio: false, motivo: 'La ventana de 24 h está cerrada: el bot responderá cuando la clienta escriba.' };
  const vars = JSON.parse(chat.bot_vars || '{}');
  const cur = nodeOf(flow, chat.bot_node);
  let from;
  if (delEquipo) {
    vars.__equipo = delEquipo;
    from = (cur?.type === 'ia' ? cur : flow.graph.nodes.find((n) => n.type === 'ia'))?.id;
  } else if (cur && cur.type === 'send' && cur.wait && chat.bot_wait === 1) {
    // Estaba esperando una respuesta (ej. la talla): se usa lo último que escribió
    vars[cur.save_to || 'respuesta'] = String(last.transcript || last.body || '');
    from = cur.next;
  } else {
    // Si no, contesta la IA con toda la conversación
    from = (cur?.type === 'ia' ? cur : flow.graph.nodes.find((n) => n.type === 'ia'))?.id;
  }
  if (!from) return { ok: true, respondio: false, motivo: 'El bot quedó activo. Responderá cuando la clienta escriba.' };
  if (!delEquipo) await env.DB.prepare('UPDATE chats SET bot_seen = MIN(COALESCE(bot_seen, 0), ?) WHERE id = ?').bind(last.id - 1, chatId).run();
  const job = runFrom(env, ctx, store, chatId, flow, from, vars, null).catch((e) => console.error('seguir', e));
  if (ctx?.waitUntil) ctx.waitUntil(job);
  else await job;
  return { ok: true, respondio: true };
}

// Volvió el saldo de Anthropic: los chats que quedaron en «Estamos validando» desde la caída vuelven al bot solos.
// Se programan como trabajos «seguir» de a 10 por minuto (cada uno llama a la IA) para no saturar.
export async function reactivarTrabados(env, desde) {
  const { results: stores } = await env.DB.prepare(
    `SELECT s.id FROM stores s JOIN companies co ON co.id = s.company_id LEFT JOIN bot_settings b ON b.store_id = s.id
     WHERE (co.plan_status IS NULL OR co.plan_status = 'free') AND COALESCE(s.ia_ajena, 0) = 0
       AND (b.ia_secret IS NULL OR b.ia_secret = '' OR b.ia_secret = 'ANTHROPIC_API_KEY')`
  ).all();
  let n = 0;
  for (const s of stores) {
    const { results } = await env.DB.prepare(
      `SELECT m.chat_id, MAX(m.id) AS mid FROM messages m JOIN chats c ON c.id = m.chat_id
        WHERE m.store_id = ? AND m.created_at >= ? AND m.bot_node = 'error_ia' AND c.bot_paused = 1 AND c.sim = 0
        GROUP BY m.chat_id`
    ).bind(s.id, desde - 10 * MIN).all();
    for (const r of results) {
      const otro = await env.DB.prepare("SELECT 1 FROM messages WHERE chat_id = ? AND id > ? AND sender IN ('ase', 'cel', 'ia', 'bot') LIMIT 1").bind(r.chat_id, r.mid).first();
      if (otro) continue; // alguien ya le respondió
      await env.DB.prepare(`INSERT INTO bot_jobs (store_id, chat_id, flow_id, kind, cancel_on, run_at, created_at) VALUES (?, ?, 0, 'seguir', 'none', ?, ?)`)
        .bind(s.id, r.chat_id, now() + 30000 + Math.floor(n / 10) * MIN + (n % 10) * 5000, now()).run();
      n++;
    }
  }
  return n;
}

// Rescate automático (17 dic 2026, pedido de Jordan: la IA dejó de contestar de madrugada y las clientas quedaron
// en «Estamos validando»). Cada 5 min: chats de las últimas 18 h cuyo último mensaje del bot fue ese aviso, en pausa
// y sin respuesta de nadie después → si la IA de SU tienda ya responde (prueba de 1 token, una vez cada 10 min por
// tienda) y no llegó a su tope del día, vuelven solos al bot («seguir»), de a 10 por minuto. Una vez por cada aviso.
const PRUEBA_IA = new Map(); // storeId → { at, ok }
export const olvidarPruebasIA = () => PRUEBA_IA.clear();
async function iaFuncionaEn(env, storeId) {
  const c = PRUEBA_IA.get(storeId);
  if (c && now() - c.at < 10 * MIN) return c.ok;
  let ok = false;
  try {
    const settings = await loadSettings(env, storeId);
    const cap = Number(settings.ia_daily_cap) || 0;
    if (cap > 0) {
      const u = await env.DB.prepare('SELECT cost FROM ia_usage WHERE store_id = ? AND day = ?').bind(storeId, today(settings.timezone)).first();
      if (u && u.cost >= cap) { PRUEBA_IA.set(storeId, { at: now(), ok: false }); return false; }
    }
    let model = IA_MODELS[settings.ia_model] ? settings.ia_model : 'claude-haiku-5-5';
    if (!settings.__own && IA_MODELS[model].provider !== 'anthropic') model = 'claude-haiku-5-5';
    const info = IA_MODELS[model];
    const secreto = settings.ia_secret || (info.provider === 'openai' ? 'OPENAI_API_KEY' : 'ANTHROPIC_API_KEY');
    const ajena = settings.__own && settings.__ajena && CLAVES_SISTEMA.includes(secreto);
    const key = ajena ? null : settings.__own ? env[secreto] : await anthropicKeyFor(env, storeId);
    if (key) {
      const res = info.provider === 'openai'
        ? await fetch((env.OPENAI_API || 'https://api.openai.com') + '/v1/chat/completions', { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify({ model: info.api || model, max_completion_tokens: 16, messages: [{ role: 'user', content: 'Hola' }] }) })
        : await fetch((env.ANTHROPIC_API || 'https://api.anthropic.com') + '/v1/messages', { method: 'POST', headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' }, body: JSON.stringify({ model: 'claude-haiku-5-5', max_tokens: 1, messages: [{ role: 'user', content: 'Hola' }] }) });
      ok = res.ok;
      if (ok && settings.__own && secreto === 'ANTHROPIC_API_KEY') await marcarRespondio(env).catch(() => null);
    }
  } catch { ok = false; }
  PRUEBA_IA.set(storeId, { at: now(), ok });
  return ok;
}

export async function rescatarTrabados(env, t = now()) {
  const { results: stores } = await env.DB.prepare(
    "SELECT s.id FROM stores s JOIN bot_settings b ON b.store_id = s.id WHERE b.bot_on = 1 AND s.status = 'activo'"
  ).all();
  let n = 0;
  for (const s of stores) {
    const { results } = await env.DB.prepare(
      `SELECT m.chat_id, MAX(m.id) AS mid FROM messages m JOIN chats c ON c.id = m.chat_id
        WHERE m.store_id = ? AND m.created_at >= ? AND m.bot_node = 'error_ia' AND c.bot_paused = 1 AND c.sim = 0
        GROUP BY m.chat_id LIMIT 300`
    ).bind(s.id, t - 18 * 3600e3).all();
    const lista = [];
    for (const r of results) {
      const ch = await env.DB.prepare('SELECT bot_vars FROM chats WHERE id = ?').bind(r.chat_id).first();
      let v = {};
      try { v = JSON.parse(ch?.bot_vars || '{}') || {}; } catch {}
      if (Number(v.__rescate) === r.mid) continue; // ya se intentó con este aviso
      const otro = await env.DB.prepare("SELECT 1 FROM messages WHERE chat_id = ? AND id > ? AND sender IN ('ase', 'cel', 'ia', 'bot') LIMIT 1").bind(r.chat_id, r.mid).first();
      if (otro) continue; // alguien ya le respondió
      const ya = await env.DB.prepare("SELECT 1 FROM bot_jobs WHERE chat_id = ? AND kind = 'seguir' AND done_at IS NULL AND canceled_at IS NULL LIMIT 1").bind(r.chat_id).first();
      if (ya) continue;
      lista.push({ ...r, v });
    }
    if (!lista.length || !(await iaFuncionaEn(env, s.id))) continue;
    for (const r of lista) {
      r.v.__rescate = r.mid;
      await env.DB.batch([
        env.DB.prepare('UPDATE chats SET bot_vars = ? WHERE id = ?').bind(JSON.stringify(r.v), r.chat_id),
        env.DB.prepare(`INSERT INTO bot_jobs (store_id, chat_id, flow_id, kind, cancel_on, run_at, created_at) VALUES (?, ?, 0, 'seguir', 'none', ?, ?)`)
          .bind(s.id, r.chat_id, now() + 20000 + Math.floor(n / 10) * MIN + (n % 10) * 5000, now()),
      ]);
      n++;
    }
  }
  return n;
}

/* ---------------- Cron: seguimientos y esperas ---------------- */

// Gasto de la IA: por tienda y día (y del saldo del sistema si usa las claves centrales)
async function logIA(env, store, settings, out) {
  const price = IA_MODELS[out.model];
  const cost = (out.inTok * price.in + out.outTok * price.out) / 1e6;
  await env.DB.prepare(
    `INSERT INTO ia_usage (store_id, day, calls, in_tokens, out_tokens, cost) VALUES (?, ?, 1, ?, ?, ?)
     ON CONFLICT (store_id, day) DO UPDATE SET calls = calls + 1, in_tokens = in_tokens + excluded.in_tokens, out_tokens = out_tokens + excluded.out_tokens, cost = cost + excluded.cost`
  ).bind(store.id, today(store.timezone), out.inTok, out.outTok, cost).run();
  if (!settings.ia_secret || ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY'].includes(settings.ia_secret)) await addSpend(env, price.provider, cost, store.timezone, store.id);
}

/* ---------------- Postventa ----------------
   La clienta ya está agendada (✅), el bot quedó en pausa y pregunta algo: «¿cuánto mide?», «¿qué talla es?», «¿a qué hora llega?».
   Antes nadie le respondía hasta que la asesora la viera. Ahora, si en 2 minutos nadie del equipo le contesta, la IA responde
   su duda con la información del producto y le recuerda su pedido y cuándo llega. No vende, no cambia nada del pedido:
   si quiere cambiar algo o reclama, avisa a la asesora. */
const POSTVENTA_MIN = 2;
const AGENDADOS = ['confirmado', 'en_ruta', 'validado', 'enviado', 'en_camino', 'en_agencia'];
const TRIVIAL = new Set(['ok', 'oki', 'okey', 'okay', 'ya', 'listo', 'lista', 'bueno', 'buena', 'dale', 'perfecto', 'perfecta', 'genial', 'gracias', 'muchas', 'mil', 'si', 'sí', 'sii', 'ok.', 'amen', 'amén', 'bendiciones', 'igualmente', 'excelente', 'super', 'súper', 'claro', 'entendido', 'vale', 'ya', 'okis', 'muy', 'bien', 'q', 'que', 'tenga', 'buen', 'dia', 'día', 'buenas', 'noches', 'tardes', 'feliz', 'nada', 'de', 'a', 'usted', 'ti', 'tambien', 'también', 'hola', 'gracia', 'grasias', 'graciass', 'okk', 'okok', 'yaa', 'yap', 'yapo', 'listooo', 'listoo', 'la', 'espero', 'esperare', 'esperaré', 'aqui', 'aquí', 'estare', 'estaré', 'atenta', 'pendiente']);
export function esTrivial(t) {
  const words = String(t || '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
  if (!words.length) return true; // solo emojis o signos
  if (/\?|¿/.test(t)) return false;
  return words.length <= 8 && words.every((w) => TRIVIAL.has(w) || /^(ja)+$|^(je)+$/.test(w));
}
const pvTexto = (m) => ['text', 'audio', 'button', 'interactive'].includes(m.type) && !esTrivial(m.transcript || m.body || '');

// Postventa solo para Lima: en provincia el envío lo maneja la asesora (decisión de Jordan, 4 dic 2026:
// la IA decía «sale hoy» a clientas cuyo pedido ya había salido el día anterior)
async function pedidoAgendado(env, chatId) {
  return env.DB.prepare(`SELECT * FROM orders WHERE chat_id = ? AND modo = 'lima' AND status IN (${AGENDADOS.map(() => '?').join(', ')}) AND status_at > ? ORDER BY id DESC LIMIT 1`)
    .bind(chatId, ...AGENDADOS, now() - 10 * 864e5).first();
}

// Pedido ya agendado (Lima o provincia; confirmado/validado o más adelante, aunque ya haya salido o se haya entregado):
// desde ahí el bot no responde nada, la atiende el equipo (decisión de Jordan, 4 dic 2026)
const YA_AGENDADO = ['confirmado', 'en_ruta', 'reprogramado', 'validado', 'enviado', 'en_camino', 'en_agencia', 'falta_abonar', 'recogido', 'no_recogido', 'entregado'];
export async function pedidoYaAgendado(env, chatId) {
  return env.DB.prepare(`SELECT id, number, status, modo FROM orders WHERE chat_id = ? AND status IN (${YA_AGENDADO.map(() => '?').join(', ')}) AND created_at > ? ORDER BY id DESC LIMIT 1`)
    .bind(chatId, ...YA_AGENDADO, now() - 30 * 864e5).first();
}

// Mensajes de la clienta que nadie respondió todavía (después del último mensaje del equipo, del bot o de la IA)
function sinResponder(rows) {
  const lastOut = rows.reduce((a, m, i) => (m.direction === 'out' ? i : a), -1);
  return rows.slice(lastOut + 1).filter((m) => m.direction === 'in');
}

async function postventaQueue(env, store, chat, settings) {
  if (POSTVENTA_APAGADA) return;
  if (Number(settings.postventa_on) === 0 || (store.canal || 'mensajes') !== 'mensajes') return;
  if (!(await pedidoAgendado(env, chat.id))) return;
  const { results } = await env.DB.prepare("SELECT id, direction, type, body, transcript FROM messages WHERE chat_id = ? AND sender != 'sys' AND type != 'eliminado' ORDER BY id DESC LIMIT 12").bind(chat.id).all();
  if (!sinResponder(results.reverse()).some(pvTexto)) return; // solo «ok», «gracias», emojis o fotos: nada que responder
  await env.DB.prepare(`INSERT INTO bot_jobs (store_id, chat_id, flow_id, kind, node_id, cancel_on, run_at, created_at) VALUES (?, ?, ?, 'postventa', NULL, 'reply', ?, ?)`)
    .bind(store.id, chat.id, chat.bot_flow_id || 0, now() + POSTVENTA_MIN * MIN, now()).run();
}

// Cuántos días después de «t» sale/llega (corte de Lima o de provincia, sin domingo si no entregan)
function diasHasta(t, tz, { corte_h = 13, entrega_sab = 1, entrega_dom = 0 } = {}) {
  const p = localParts(t, tz);
  const ok = (dow) => (dow === 6 ? !!entrega_sab : dow === 0 ? !!entrega_dom : true);
  let add = ok(p.dow) && p.h < Number(corte_h ?? 13) ? 0 : 1;
  while (add < 8 && !ok((p.dow + add) % 7)) add++;
  return add;
}
// «2026-11-27» → «HOY» / «MAÑANA» / «el viernes 28/11» / «ya pasó (26/11)»
function diaRelativo(dia, tz) {
  if (!dia) return null;
  const hoy = localDay(now(), tz);
  if (dia === hoy) return 'HOY';
  if (dia === localDay(now() + 864e5, tz)) return 'MAÑANA';
  const [y, mo, d] = dia.split('-').map(Number);
  const dow = new Date(Date.UTC(y, mo - 1, d)).getUTCDay();
  const fecha = `${String(d).padStart(2, '0')}/${String(mo).padStart(2, '0')}`;
  return dia < hoy ? `ya pasó (${fecha})` : `el ${DIAS[dow]} ${fecha}`;
}

export function entregaDePedido(o, store, settings) {
  const tz = settings.timezone || DEFAULT_TZ;
  const x = shape(o);
  const horario = String(horarioDe(settings)).replace(/\.+$/, '');
  const saldo = x.saldo > 0 ? `S/${x.saldo}` : null;
  if (x.modo === 'agencia') {
    const sede = x.sede ? ` (${String(x.sede).split(' — ')[0]})` : '';
    const guia = x.guia ? ` Su guía Shalom: orden ${x.guia}${x.guia_codigo ? `, código ${x.guia_codigo}` : ''}.` : '';
    const paga = saldo ? ` Al recoger paga el saldo de ${saldo}.` : '';
    if (x.status === 'en_agencia') return `Su pedido YA LLEGÓ a su agencia Shalom${sede}: puede recogerlo con su DNI.${paga}${guia}`;
    if (x.status === 'enviado' || x.status === 'en_camino') return `Su pedido YA SALIÓ por Shalom${sede} y llega a su agencia en 1 a 2 días.${guia}${paga}`;
    const corte = Number(cfgOf(store).al_agendar?.prov_corte_h ?? 14);
    const add = diasHasta(x.status_at || now(), tz, { corte_h: corte, entrega_sab: 1, entrega_dom: 0 });
    const sale = diaRelativo(localDay((x.status_at || now()) + add * 864e5, tz), tz);
    return `Su pedido está separado y sale por Shalom${sede} ${sale && !sale.startsWith('ya') ? sale : 'en el próximo despacho'} (despacho de 4 a 7 p.m.). Llega a su agencia en 1 a 2 días; la guía de seguimiento se le manda el día del envío.${paga}`;
  }
  const paga = saldo ? ` Paga ${saldo} al recibir (efectivo, Yape o Plin).` : '';
  if (x.status === 'en_ruta') return `Su pedido YA ESTÁ EN RUTA con el motorizado: llega HOY ${horario}.${paga}`;
  // Día de entrega: el del pedido o, si se agendó después, el que toca según la hora en que se agendó
  let dia = x.entrega || null;
  if (x.modo === 'lima' && x.status_at) {
    const d2 = localDay(x.status_at + diasHasta(x.status_at, tz, settings) * 864e5, tz);
    if (!dia || d2 > dia) dia = d2;
  }
  const rel = diaRelativo(dia, tz);
  if (!rel) return `Su pedido está agendado; se entrega ${horario}.${paga}`;
  if (rel.startsWith('ya pasó')) return `Su pedido estaba para entregarse el ${rel.slice(9, -1)} y todavía no figura como entregado: dile que su asesora le confirma ahora mismo la hora de llegada (no inventes una hora).${paga}`;
  return `Su pedido llega ${rel} ${horario}${x.modo === 'lima' ? ' con nuestro motorizado' : ''}.${paga}`;
}

function promptPostventa(o, store, settings) {
  const x = shape(o);
  const prendas = itemsText(x.items).split('\n').map((l) => `- ${l}`).join('\n') || '- (sin detalle)';
  return `

## MODO POSTVENTA (esto manda sobre todo lo anterior)
Esta clienta YA COMPRÓ y su pedido ya está AGENDADO. Una asesora la atiende; tú solo respondes sus dudas mientras tanto.
PEDIDO #${x.number} (${MODOS[x.modo] || x.modo}):
${prendas}
Total: S/${x.total}${x.adelanto > 0 ? ` · adelanto pagado: S/${x.adelanto}` : ''}
ENTREGA (calculado por el sistema): ${entregaDePedido(o, store, settings)}
Si en el chat la asesora ya le dijo otro día u hora, respeta lo que dijo la asesora.

QUÉ HACER:
1. Responde PRIMERO lo que pregunta (medidas, largo, talla, tela, cómo le queda, colores, cuidado, cuándo llega, cómo paga) con la información del producto. Si pregunta por medidas o tallas y tienes el archivo «tabla-tallas», adjúntalo.
2. Luego, en una línea, tranquilízala con su pedido: qué lleva y cuándo le llega. Ej.: «Tu vestido talla L Beige te llega HOY entre 2 y 8 p.m. 🛵💕».
3. Si pregunta qué talla le queda y su pedido ya tiene talla, dile si la talla elegida le va bien según la tabla.
4. Si pide CAMBIAR algo (talla, color, cantidad, dirección, día u hora de entrega), cancelar, o reclama: NO lo cambies ni prometas nada. Dile que ya le avisas a su asesora para que lo revise ahora mismo y pon "caso": "cambio".
5. NO vuelvas a vender: no repitas precios ni promociones, no pidas datos, no mandes formularios ni datos de pago (si pregunta cuánto paga al recibir, dile el saldo).
6. Si solo agradece o confirma («ok», «gracias»), devuelve "mensajes": [].
Corto: 1 o 2 mensajes, con el mismo trato cariñoso de siempre. "datos": {}.`;
}

// Postventa apagada para todas las tiendas (4 dic 2026, Jordan: con el pedido agendado el bot no responde nada).
// Se deja el código por si se quiere volver a prender.
const POSTVENTA_APAGADA = true;
async function postventaRun(env, j) {
  if (POSTVENTA_APAGADA) return;
  const store = await env.DB.prepare('SELECT * FROM stores WHERE id = ?').bind(j.store_id).first();
  const chat = await env.DB.prepare('SELECT * FROM chats WHERE id = ?').bind(j.chat_id).first();
  if (!store || !chat || chat.sim || !chat.bot_paused || store.status !== 'activo' || !windowOpen(chat)) return;
  const settings = await loadSettings(env, store.id);
  if (!settings.bot_on || Number(settings.postventa_on) === 0 || !audienceOk(settings, chat.wa_id)) return;
  if (await storeBlocked(env, store.id)) return;
  const o = await pedidoAgendado(env, chat.id);
  if (!o) return;
  const { results } = await env.DB.prepare(
    "SELECT id, direction, sender, type, body, transcript, media_key, media_mime FROM messages WHERE chat_id = ? AND sender != 'sys' AND type != 'eliminado' ORDER BY id DESC LIMIT 30"
  ).bind(chat.id).all();
  results.reverse();
  // Si alguien del equipo ya le respondió (o la IA ya respondió esto), no se repite
  if (!sinResponder(results).some(pvTexto)) return;
  // Tope: no más de 6 respuestas de postventa en 12 h por chat (para eso está la asesora)
  const { n } = await env.DB.prepare("SELECT COUNT(*) AS n FROM messages WHERE chat_id = ? AND bot_node = 'postventa' AND created_at > ?").bind(chat.id, now() - 12 * 3600e3).first();
  if (n >= 6) return;
  const cap = Number(settings.ia_daily_cap) || 0;
  if (cap > 0) {
    const u = await env.DB.prepare('SELECT cost FROM ia_usage WHERE store_id = ? AND day = ?').bind(store.id, today(store.timezone)).first();
    if (u && u.cost >= cap) return;
  }
  if (!(await iaAllowed(env, store.id)).ok) return;
  const hist = historyFor(results);
  if (!hist.length || hist[hist.length - 1].role !== 'user') return;
  let vars = {};
  try {
    vars = JSON.parse(chat.bot_vars || '{}') || {};
  } catch {}
  for (const k of Object.keys(vars)) if (k.startsWith('__')) delete vars[k];
  const labels = await chatLabels(env, chat.id);
  const { results: arows } = await env.DB.prepare('SELECT key FROM bot_assets WHERE store_id = ?').bind(store.id).all();
  const node = { cases: [{ id: 'cambio', when: 'Pide cambiar algo de su pedido (talla, color, cantidad, dirección, día u hora), cancelarlo, reclama, o pregunta algo que no puedes responder con la información.' }] };
  const system = buildSystem(await withPlan(env, settings), node, labels, vars, arows.map((a) => a.key)) + promptPostventa(o, store, settings);
  let out;
  try {
    out = await callModel(env, settings, system, hist);
  } catch (e) {
    console.error('postventa ia', e);
    return;
  }
  await logIA(env, store, settings, out);
  const reply = parseReply(out.text, ['cambio']);
  if (!reply.valid) return;
  // Otra vez: si mientras pensaba alguien del equipo escribió, no se manda
  const last = await env.DB.prepare("SELECT sender FROM messages WHERE chat_id = ? AND direction = 'out' AND sender != 'sys' ORDER BY id DESC LIMIT 1").bind(chat.id).first();
  const lastOutPrev = [...results].reverse().find((m) => m.direction === 'out');
  if (last && lastOutPrev && last.sender !== lastOutPrev.sender && ['ase', 'cel'].includes(last.sender)) return;
  const meta = { flowId: chat.bot_flow_id || null, node: 'postventa', sender: 'ia', vars: {} };
  const sentMedia = new Set(results.filter((m) => m.direction === 'out' && m.media_key).map((m) => m.media_key));
  let first = true;
  for (const m of reply.mensajes) {
    if (!first) await sleep(900);
    first = false;
    if (m.archivo) {
      const a = await assetFor(env, store.id, String(m.archivo));
      if (a && !sentMedia.has(a.r2_key)) {
        await botSend(env, store, chat, { kind: 'file', asset: String(m.archivo), opcional: true }, meta);
        sentMedia.add(a.r2_key);
      }
    }
    if (String(m.texto || '').trim()) await botSend(env, store, chat, { kind: 'text', text: String(m.texto) }, meta);
  }
  if (reply.caso === 'cambio') {
    await env.DB.prepare('UPDATE chats SET unread = MAX(unread, 1), updated_at = ? WHERE id = ?').bind(now(), chat.id).run();
    await addEvent(env, o.id, 'nota', 'La clienta pidió un cambio o tiene un reclamo (respondió la IA de postventa): revisa el chat.');
    await alertFor(env, store, chat, { kind: 'aviso', title: `Pedido #${o.number}: la clienta quiere cambiar algo`, body: clip(sinResponder(results).map((m) => m.transcript || m.body || '').join(' · '), 300) });
  }
}

/* ---------------- Postventa de provincia (pedido de Jordan, 15 dic 2026) ----------------
   Clienta con pedido de agencia agendado (separado sin guía, en camino, en la agencia o falta abonar) que pregunta algo
   (¿ya llegó?, ¿dónde queda la agencia?, ¿el envío se paga?, ¿me mandan foto?, ¿y la clave?…): la IA le responde con los
   datos reales del sistema. NUNCA da la clave: si ya llegó y ya pagó, avisa a la asesora (🔑). Lo que no sabe, cambios
   o reclamos → asesora. Sale a los 30 s (si sigue escribiendo, espera a que termine). */
const PROV_IA = ['validado', 'enviado', 'en_camino', 'en_agencia', 'falta_abonar'];
export async function provIaQueue(env, store, chat) {
  const t = now();
  await env.DB.prepare("UPDATE bot_jobs SET canceled_at = ? WHERE chat_id = ? AND kind = 'prov_ia' AND done_at IS NULL AND canceled_at IS NULL").bind(t, chat.id).run();
  await env.DB.prepare(`INSERT INTO bot_jobs (store_id, chat_id, flow_id, kind, node_id, cancel_on, run_at, created_at) VALUES (?, ?, 0, 'prov_ia', NULL, NULL, ?, ?)`)
    .bind(store.id, chat.id, t + (env.TEST_MODE ? 0 : 30e3), t).run();
}

async function datosAgencia(env, o) {
  try {
    if ((o.courier || 'shalom') !== 'olva') {
      const { agenciaDe } = await import('./crearguias.js');
      const a = await agenciaDe(env, o);
      if (a?.ter_id) {
        const r = await env.DB.prepare('SELECT name, address, dist, prov, dep, raw FROM shalom_agencies WHERE ext_id = ? LIMIT 1').bind(String(a.ter_id)).first();
        if (r) {
          let x = {};
          try {
            x = JSON.parse(r.raw || '{}') || {};
          } catch {}
          return { nombre: a.name, direccion: r.address, lugar: [r.dist, r.prov, r.dep].filter(Boolean).join(', '), horario: x.horario?.hora_atencion || null, telefono: x.telefono || null };
        }
      }
    }
    const m = await matchAgency(env, o.sede || '', o.ciudad || '', o.courier === 'olva' ? 'olva' : 'shalom');
    if (m?.agencia) return { nombre: sedeCorta(o.sede || ''), direccion: m.agencia.address, lugar: [m.agencia.dist, m.agencia.prov, m.agencia.dep].filter(Boolean).join(', '), horario: m.agencia.horario || null };
  } catch (e) {
    console.error('agencia', e);
  }
  return null;
}

const fechaCorta = (t, tz) => {
  const p = localParts(t, tz);
  return `${DIAS[p.dow]} ${p.d}/${String(p.mo).padStart(2, '0')}`;
};

export function promptProvincia(o, ag, settings, { pagoAntes: pagado, claveDada, gestion = '' }) {
  const x = shape(o);
  const tz = settings.timezone || DEFAULT_TZ;
  const courier = o.courier === 'olva' ? 'Olva' : 'Shalom';
  const prendas = itemsText(x.items).split('\n').map((l) => `- ${l}`).join('\n') || '- (sin detalle)';
  const saldo = Math.max(0, Number(x.total || 0) - Number(x.adelanto || 0));
  const sede = titulo(sedeCorta(o.sede || '')) || 'su agencia';
  let estado;
  if (o.status === 'validado') {
    estado = `Su pedido está SEPARADO y listo, pero TODAVÍA NO SALE a la agencia. Sale en uno de los próximos despachos y, apenas salga, le mandamos su guía por aquí. NO le prometas un día exacto.`;
  } else if (['enviado', 'en_camino'].includes(o.status)) {
    estado = o.aviso_espera
      ? `Su guía ya está hecha y el paquete se entrega a ${courier} en el despacho de estos días. Apenas ${courier} lo reciba le mandamos su guía por aquí. Normalmente llega a la agencia en 1 a 2 días después de salir.`
      : `Su pedido YA SALIÓ${o.enviado_at ? ` el ${fechaCorta(o.enviado_at, tz)}` : ''} por ${courier}${o.guia ? ` (guía N.º ${o.guia})` : ''}. ${o.guia_estado && !/no encuentra/i.test(o.guia_estado) ? `Rastreo de ${courier} ahora: «${o.guia_estado}». ` : ''}Normalmente llega a la agencia en 1 a 2 días. Apenas llegue le avisamos por aquí.`;
  } else if (o.status === 'en_agencia') {
    estado = `Su pedido YA LLEGÓ a la agencia${o.status_at ? ` (el ${fechaCorta(o.status_at, tz)})` : ''}. Puede ir a recogerlo con su DNI.`;
  } else {
    estado = `Ya recogió su pedido, pero le falta abonar el saldo de S/${saldo}.`;
  }
  // (28 dic) Pagó más que el total (p. ej. dejó algo extra para el envío): el bot lo sabe y no le cobra ni le promete nada
  const demas = Math.round((Number(x.adelanto || 0) - Number(x.total || 0)) * 100) / 100;
  const pagoTxt = saldo <= 0
    ? `Su pedido YA ESTÁ PAGADO completo: no debe nada.${demas > 0 && Number(x.total) > 0 ? ` En total pagó S/${x.adelanto}: S/${demas} MÁS que el total de su pedido (S/${x.total}). Tenlo presente: nunca le digas que debe algo ni que solo pagó el total. Si pregunta por esos S/${demas} o por el envío (cuánto cuesta, si alcanza, si falta o si le devuelven algo), confírmale que su pago de S/${x.adelanto} sí figura y dile: «En un momento mi compañera te confirmará el costo de envío para poder arreglar ese tema 😊», y pon "caso": "asesora". No le digas que el envío es gratis, no des un costo de envío ni prometas devolverle nada.` : ''}`
    : pagado
    ? `Ya mandó la captura del pago del saldo (S/${saldo}): el equipo lo está revisando.`
    : `Al recoger paga el saldo de S/${saldo}${settings.pay_yape ? ` (lo puede pagar antes por Yape/Plin al ${settings.pay_yape}${settings.pay_titular ? ` a nombre de ${settings.pay_titular}` : ''} y mandar la captura por aquí)` : ''}.`;
  const agTxt = ag
    ? `${courier} *${ag.nombre || sede}*${ag.direccion ? ` · Dirección: ${titulo(ag.direccion)}` : ''}${ag.lugar ? ` (${titulo(ag.lugar)})` : ''}${ag.horario ? ` · Horario: ${ag.horario}` : ''}${ag.telefono ? ` · Teléfono de la agencia: ${ag.telefono}` : ''}`
    : `${courier} *${sede}* (no tengo la dirección exacta guardada)`;
  const listo = o.status === 'en_agencia' && (saldo <= 0 || pagado);
  return `

## MODO POSTVENTA PROVINCIA (esto manda sobre TODO lo anterior)
Esta clienta YA COMPRÓ y su pedido va por agencia ${courier}. NO le vuelvas a vender: no precios, no promociones, no formularios, no pidas datos.
PEDIDO #${x.number}:
${prendas}
Total: S/${x.total}${x.adelanto > 0 ? ` · adelanto pagado: S/${x.adelanto}` : ''}
PAGO: ${pagoTxt}
AGENCIA DE DESTINO: ${agTxt}
ESTADO AHORA (lo dice el sistema, es la verdad): ${estado}
${claveDada ? 'YA SE LE DIO SU CLAVE DE RECOJO (está en el chat, la mandó la asesora).\n' : ''}
CÓMO RESPONDER:
1. Responde TODO lo que pregunta, claro, completo y con cariño. No la dejes a medias. Nunca digas «déjame confirmar» ni «voy a verificar».
2. LA CLAVE DE RECOJO: tú NUNCA das una clave ni inventas números.${claveDada ? ' Si la vuelve a pedir, dile con cariño que está más arriba en el chat (se la mandó su asesora) y no pongas caso. Pon "caso": "asesora" SOLO si dice que la clave no funciona o es incorrecta' + (gestion ? '' : ', si quiere que recoja otra persona o si la agencia/sede está mal') + '; para todo lo demás responde tú y no pongas caso.' : listo ? ' Su pedido ya llegó y ya está pagado: dile que su asesora le pasa su clave en un momento 🔑 y pon "caso": "clave".' : o.status === 'en_agencia' ? ` Dile que apenas pague el saldo de S/${saldo} y mande la captura por aquí, su asesora le pasa la clave 🔑.` : ' Dile: «Cuando tu pedido llegue a la agencia y termines de abonar el saldo, te mandamos tu clave por aquí, no te preocupes 💕».'}
3. ¿Ya llegó? / ¿Cuándo llega? / ¿Dónde está mi pedido?: responde con el ESTADO AHORA. No inventes fechas ni horas.
4. Dirección o ubicación de la agencia: dale el nombre, la dirección exacta y el horario de arriba. Si no tienes la dirección, dile el nombre de la agencia y pon "caso": "asesora".
5. ¿El envío se paga? / ¿Pago algo más?: ${demas > 0 && Number(x.total) > 0 ? 'usa lo que dice PAGO de arriba (su compañera le confirma el costo de envío).' : `según tu guía de ventas el envío normalmente es GRATIS ✨; dile que solo paga ${saldo > 0 ? `el saldo de S/${saldo}` : 'nada más: ya está todo pagado'}.`}
6. ¿Me mandan una foto de mi pedido?: «Perdóname, linda 🙏 Despachamos más de 100 pedidos al día y no nos alcanza el tiempo para tomarle foto a cada uno. Tu pedido sale revisado y bien empacado 📦 Si quieres, puedes acercarte a tu agencia ${courier} con tu DNI y preguntar por él.»
7. Cómo pagar el saldo: con los datos de PAGO de arriba y que mande la captura por aquí. Nunca inventes otro número.
8. Si dice qué día va a recoger: agradécele y dile que ese día le recordamos.
9. Quiere cambiar algo, cancelar,${gestion ? '' : ' que recoja otra persona,'} reclama, tiene un problema en la agencia o pregunta algo que no está aquí: dile que ya le avisas a su asesora para que la ayude ahora mismo y pon "caso": "asesora".
10. Si solo agradece o confirma («ok», «gracias»), devuelve "mensajes": [].
${seccionDiasEsp(settings, now(), tz, settings.__prov_corte).trim() ? seccionDiasEsp(settings, now(), tz, settings.__prov_corte) + '\nSi pregunta hasta qué hora atiende la agencia, usa lo de DÍAS ESPECIALES.\n\n' : ''}${gestion}Corto: 1 a 3 mensajes, con el mismo trato cariñoso de siempre. "datos": {} (salvo en los casos de arriba que piden datos).`;
}

async function provIaRun(env, j) {
  const store = await env.DB.prepare('SELECT * FROM stores WHERE id = ?').bind(j.store_id).first();
  const chat = await env.DB.prepare('SELECT * FROM chats WHERE id = ?').bind(j.chat_id).first();
  if (!store || !chat || chat.sim || store.status !== 'activo' || !windowOpen(chat)) return;
  const o = await env.DB.prepare(
    `SELECT * FROM orders WHERE chat_id = ? AND modo = 'agencia' AND status IN (${PROV_IA.map(() => '?').join(', ')}) ORDER BY id DESC LIMIT 1`
  ).bind(chat.id, ...PROV_IA).first();
  if (!o) return;
  const settings = await loadSettings(env, store.id);
  if (await storeBlocked(env, store.id)) return;
  const { results } = await env.DB.prepare(
    "SELECT id, direction, sender, type, body, transcript, media_key, media_mime FROM messages WHERE chat_id = ? AND sender != 'sys' AND type != 'eliminado' ORDER BY id DESC LIMIT 30"
  ).bind(chat.id).all();
  results.reverse();
  // Si alguien del equipo ya le respondió, no se repite
  if (!sinResponder(results).some(pvTexto)) return;
  const { n } = await env.DB.prepare("SELECT COUNT(*) AS n FROM messages WHERE chat_id = ? AND bot_node = 'postventa_prov' AND created_at > ?").bind(chat.id, now() - 12 * 3600e3).first();
  if (n >= 8) {
    await env.DB.prepare('UPDATE chats SET unread = MAX(unread, 1), updated_at = ? WHERE id = ?').bind(now(), chat.id).run();
    return;
  }
  const cap = Number(settings.ia_daily_cap) || 0;
  if (cap > 0) {
    const u = await env.DB.prepare('SELECT cost FROM ia_usage WHERE store_id = ? AND day = ?').bind(store.id, today(store.timezone)).first();
    if (u && u.cost >= cap) return;
  }
  if (!(await iaAllowed(env, store.id)).ok) return;
  const hist = historyFor(results);
  if (!hist.length || hist[hist.length - 1].role !== 'user') return;
  const { pagoAntes } = await import('./cobranza.js');
  const pagado = await pagoAntes(env, o).catch(() => false);
  const claveDada = !!(chat.clave_dada_at && chat.clave_dada_at > (o.enviado_at || o.status_at || 0));
  const ag = await datosAgencia(env, o);
  const labels = await chatLabels(env, chat.id);
  // (23 dic, Jordan) Otra persona recoge / cambio de agencia: lo hace el bot (pide datos y el cambio a Shalom)
  const GB = await import('./gestion-bot.js');
  const { estadoGestion } = await import('./autogestion.js');
  let gestion = '';
  if (GB.puedeGestionar(o)) {
    const recientes = sinResponder(results).map((m) => m.transcript || m.body || '').join(' ');
    const quiereAg = /agencia|sede|shalom|cambi|otra|mas cerca|más cerca/i.test(recientes);
    gestion = GB.textoGestion(o, quiereAg ? await GB.agenciasParaCambio(env, o, recientes) : [], estadoGestion(o));
    if (!quiereAg && gestion) gestion = gestion.replace(/AGENCIAS SHALOM PARA CAMBIAR:\n[^\n]*\n/, 'AGENCIAS SHALOM PARA CAMBIAR: si quiere cambiar de agencia, pregúntale a cuál (ciudad y distrito) y en el siguiente mensaje tendrás la lista.\n');
  }
  const node = { cases: [
    { id: 'clave', when: 'Pide su clave y su pedido ya llegó y ya está pagado.' },
    ...(gestion && !/YA SE PIDIÓ/.test(gestion) ? [
      { id: 'otra_persona', when: 'Quiere que recoja otra persona y ya dio el nombre completo y el DNI de esa persona.' },
      { id: 'cambio_agencia', when: 'Quiere cambiar su agencia y ya eligió una de la lista (datos.agencia_id).' },
    ] : []),
    { id: 'asesora', when: gestion ? 'Quiere cambiar talla o color, cancelar, reclama, tiene un problema o pregunta algo que no puedes responder con la información.' : 'Quiere cambiar algo, cancelar, que recoja otra persona, reclama, tiene un problema o pregunta algo que no puedes responder con la información.' },
  ] };
  const system = buildSystem(await withPlan(env, settings), node, labels, {}, []) + promptProvincia(o, ag, settings, { pagoAntes: pagado, claveDada, gestion });
  let out;
  try {
    out = await callModel(env, settings, system, hist);
  } catch (e) {
    console.error('prov ia', e);
    await env.DB.prepare('UPDATE chats SET unread = MAX(unread, 1), updated_at = ? WHERE id = ?').bind(now(), chat.id).run();
    return;
  }
  await logIA(env, store, settings, out);
  const reply = parseReply(out.text, ['clave', 'asesora', 'otra_persona', 'cambio_agencia']);
  if (!reply.valid) {
    await env.DB.prepare('UPDATE chats SET unread = MAX(unread, 1), updated_at = ? WHERE id = ?').bind(now(), chat.id).run();
    return;
  }
  // Si mientras pensaba alguien del equipo escribió, no se manda
  const last = await env.DB.prepare("SELECT sender FROM messages WHERE chat_id = ? AND direction = 'out' AND sender != 'sys' ORDER BY id DESC LIMIT 1").bind(chat.id).first();
  const lastOutPrev = [...results].reverse().find((m) => m.direction === 'out');
  if (last && ['ase', 'cel'].includes(last.sender) && (!lastOutPrev || last.sender !== lastOutPrev.sender)) return;
  const meta = { flowId: null, node: 'postventa_prov', sender: 'ia', vars: {} };
  if (['otra_persona', 'cambio_agencia'].includes(reply.caso) && gestion) {
    let txt = null;
    try {
      txt = await GB.hacerGestion(env, store, chat, o, reply.caso, reply.datos || {});
    } catch (e) {
      console.error('gestion bot', e);
    }
    if (txt) {
      await botSend(env, store, chat, { kind: 'text', text: txt }, meta);
      await env.DB.prepare('UPDATE chats SET unread = 0, updated_at = ? WHERE id = ?').bind(now(), chat.id).run();
      await env.DB.prepare('UPDATE stores SET rev = rev + 1 WHERE id = ?').bind(store.id).run();
      return;
    }
    reply.caso = 'asesora';
  }
  let first = true;
  for (const m of reply.mensajes) {
    // Por si acaso: ningún número de 4 cifras que parezca una clave sale de la IA
    const texto = String(m.texto || '').trim();
    if (!texto || /\bclave\b[^.\n]{0,25}\b\d{4}\b/i.test(texto)) continue;
    if (!first) await sleep(900);
    first = false;
    await botSend(env, store, chat, { kind: 'text', text: texto }, meta);
  }
  const t = now();
  // (17 dic, Jordan) Con la clave ya dada no se alerta nada, salvo clave incorrecta, otra persona recoge o sede mal (🆘)
  const qtxt0 = sinResponder(results).map((m) => m.transcript || m.body || '').join(' · ');
  const mot0 = motivoDe(qtxt0);
  if (claveDada && !(reply.caso === 'asesora' && ['clave_mal', 'otra_persona', 'sede'].includes(mot0))) {
    await env.DB.prepare('UPDATE chats SET unread = 0, updated_at = ? WHERE id = ?').bind(t, chat.id).run();
  } else if (reply.caso === 'clave' && ['en_agencia', 'falta_abonar'].includes(o.status)) {
    // Pide su clave con el pedido en la agencia: SIEMPRE se avisa al equipo (16 dic: la IA le decía «ya le avisé a mi
    // compañera» y no salía nada cuando el pago no se había reconocido o ya figuraba la clave como dada)
    const saldo = Math.max(0, Number(o.total || 0) - Number(o.adelanto || 0));
    const ok = saldo <= 0 || pagado;
    await env.DB.prepare('UPDATE chats SET clave_at = ?, unread = MAX(unread, 1), updated_at = ? WHERE id = ?').bind(t, t, chat.id).run();
    await addEvent(env, o.id, 'nota', ok ? '🔑 Pidió su clave (ya llegó y ya pagó)' : `🔑 Pidió su clave · revisa si pagó el saldo de S/${saldo}`);
    await notify(env, store.id, {
      kind: 'asesora', chatId: chat.id, dedupe: true,
      title: `🔑 ${titulo(o.nombre || '') || 'Una clienta'} pide su clave (pedido #${o.number})`,
      body: claveDada ? 'Dice que necesita su clave (ya figuraba como enviada): revísalo.' : ok ? `Ya llegó a ${titulo(sedeCorta(o.sede || '')) || 'su agencia'} y está pagado. Pásale la clave.` : `Ya llegó a su agencia. Revisa si pagó el saldo de S/${saldo} y pásale la clave.`,
    });
  } else if (reply.caso === 'asesora') {
    await env.DB.prepare('UPDATE chats SET unread = MAX(unread, 1), updated_at = ? WHERE id = ?').bind(t, chat.id).run();
    const qtxt = sinResponder(results).map((m) => m.transcript || m.body || '').join(' · ');
    await marcarResolver(env, store, chat.id, { motivo: motivoDe(qtxt) || 'asesora', txt: qtxt, orderId: o.id }).catch((e) => console.error('resolver', e));
    await addEvent(env, o.id, 'nota', 'La clienta necesita a su asesora (respondió la IA de provincia): revisa el chat.');
    await alertFor(env, store, chat, { kind: 'aviso', title: `Pedido #${o.number}: la clienta necesita a su asesora`, body: clip(sinResponder(results).map((m) => m.transcript || m.body || '').join(' · '), 300) });
  } else {
    await env.DB.prepare('UPDATE chats SET unread = 0, updated_at = ? WHERE id = ?').bind(t, chat.id).run();
  }
  await env.DB.prepare('UPDATE stores SET rev = rev + 1 WHERE id = ?').bind(store.id).run();
}

export async function runJob(env, j) {
  if (j.kind === 'prov_ia') return provIaRun(env, j);
  if (j.kind === 'postventa') return postventaRun(env, j);
  if (j.kind === 'provincia_rec') return (await import('./provincia.js')).provinciaRecordar(env, j);
  if (j.kind === 'fecha_rec') return fechaRecordar(env, j);
  if (j.kind === 'retomar') return retomarRun(env, j);
  if (j.kind === 'seguir') {
    // Reactivación después de quedarse sin saldo: solo si sigue en pausa y nadie le escribió
    const st = await env.DB.prepare('SELECT * FROM stores WHERE id = ?').bind(j.store_id).first();
    const ch = await env.DB.prepare('SELECT bot_paused FROM chats WHERE id = ?').bind(j.chat_id).first();
    if (!st || !ch?.bot_paused) return;
    return seguirBot(env, null, st, j.chat_id);
  }
  const store = await env.DB.prepare('SELECT * FROM stores WHERE id = ?').bind(j.store_id).first();
  const chat = await env.DB.prepare('SELECT * FROM chats WHERE id = ?').bind(j.chat_id).first();
  if (!store || !chat || chat.bot_paused) return;
  const sim = !!chat.sim;
  if (!sim && (await pedidoYaAgendado(env, chat.id))) return; // ya agendada: sin seguimientos ni IA
  const settings = await loadSettings(env, j.store_id);
  if (!sim && (!settings.bot_on || store.status !== 'activo')) return;
  const flow = await loadFlow(env, j.flow_id);
  if (!flow || (!flow.active && !sim)) return;
  const vars = JSON.parse(chat.bot_vars || '{}');
  if (vars.__no && (j.kind === 'seq' || j.kind === 'ia_follow')) return; // dijo que no: no se le insiste
  if (j.kind === 'seq') {
    const seq = (flow.graph.sequences || []).find((s) => s.id === j.seq_id);
    const st = seq?.steps?.[j.step];
    if (!st) return;
    const ok = await sendItems(env, store, chat, st.items, { flowId: flow.id, node: `seq:${seq.id}:${j.step}`, vars, gap: sim ? 0 : undefined });
    if (!ok) await cancelJobs(env, chat.id, seq.id); // ventana cerrada: no tiene sentido seguir
    else if (seq.chain && seq.steps[j.step + 1]) {
      // El siguiente cuenta desde ESTE mensaje
      const nx = seq.steps[j.step + 1];
      await env.DB.prepare(`INSERT INTO bot_jobs (store_id, chat_id, flow_id, kind, seq_id, step, cancel_on, run_at, created_at) VALUES (?, ?, ?, 'seq', ?, ?, ?, ?, ?)`)
        .bind(store.id, chat.id, flow.id, seq.id, j.step + 1, seq.cancel_on || 'reply', fitWindow(now() + (Number(nx.after_min) || 0) * MIN, nx.from_h, nx.to_h, store.timezone), now()).run();
    }
  } else if (j.kind === 'ia_follow') {
    const captura = !!(await env.DB.prepare("SELECT 1 FROM messages WHERE chat_id = ? AND direction = 'in' AND type IN ('image', 'document') LIMIT 1").bind(chat.id).first());
    const { results: outs } = await env.DB.prepare("SELECT body FROM messages WHERE chat_id = ? AND direction = 'out' AND body IS NOT NULL ORDER BY id DESC LIMIT 25").bind(chat.id).all();
    const avance = avanceDe(outs.map((m) => m.body).reverse());
    const text = followText(settings, vars, { ropa: store.rubro !== 'simple', captura, avance });
    if (text) await botSend(env, store, chat, { kind: 'text', text }, { flowId: flow.id, node: `${j.node_id}:seguimiento`, sender: 'ia', vars });
  } else if (j.kind === 'ia_again') {
    // Quedó un mensaje sin responder porque otra respuesta de la IA estaba en curso
    if ((await newestIn(env, chat.id)) > (chat.bot_seen || 0) && j.node_id) await runFrom(env, null, store, chat.id, flow, j.node_id, vars, null);
  } else if (j.kind === 'resume') {
    await saveState(env, chat.id, { bot_wait: 0 });
    if (j.node_id) await runFrom(env, null, store, chat.id, flow, j.node_id, vars);
  }
}

export async function runJobs(env) {
  const { results: jobs } = await env.DB.prepare(
    'SELECT * FROM bot_jobs WHERE done_at IS NULL AND canceled_at IS NULL AND run_at <= ? ORDER BY run_at LIMIT 40'
  ).bind(now()).all();
  for (const j of jobs) {
    const claim = await env.DB.prepare('UPDATE bot_jobs SET done_at = ? WHERE id = ? AND done_at IS NULL AND canceled_at IS NULL').bind(now(), j.id).run();
    if (!claim.meta.changes) continue;
    try {
      await runJob(env, j);
    } catch (e) {
      console.error('job', j.id, e);
    }
  }
}

// Limpieza de seguimientos viejos: una vez al día (antes cada minuto y recorría toda la tabla)
export async function cleanJobs(env) {
  await env.DB.prepare('DELETE FROM bot_jobs WHERE (done_at IS NOT NULL OR canceled_at IS NOT NULL) AND created_at < ?').bind(now() - 30 * 864e5).run();
}

/* ---------------- Números por bloque ---------------- */

export async function flowStats(env, flowId) {
  const { results } = await env.DB.prepare(
    `SELECT bot_node AS node,
       COUNT(DISTINCT chat_id) AS sent,
       COUNT(DISTINCT CASE WHEN status IN ('delivered', 'read') THEN chat_id END) AS delivered,
       COUNT(DISTINCT CASE WHEN status = 'read' THEN chat_id END) AS read,
       COUNT(DISTINCT CASE WHEN status = 'failed' THEN chat_id END) AS failed,
       COUNT(DISTINCT CASE WHEN replied = 1 THEN chat_id END) AS replied
     FROM messages WHERE bot_flow_id = ? AND bot_node IS NOT NULL GROUP BY bot_node`
  ).bind(flowId).all();
  const { results: counts } = await env.DB.prepare('SELECT node_id, entered FROM bot_counts WHERE flow_id = ?').bind(flowId).all();
  const out = {};
  for (const r of results) out[r.node] = { sent: r.sent, delivered: r.delivered, read: r.read, failed: r.failed, replied: r.replied };
  for (const c of counts) (out[c.node_id] ||= {}).entered = c.entered;
  const fails = await env.DB.prepare(
    "SELECT bot_node AS node, error FROM messages WHERE bot_flow_id = ? AND status = 'failed' AND error IS NOT NULL GROUP BY bot_node ORDER BY MAX(id) DESC"
  ).bind(flowId).all();
  for (const f of fails.results) (out[f.node] ||= {}).last_error = f.error;
  return out;
}


// 🙋 (16 dic, pedido de Jordan) La IA pasó a la clienta a una asesora (handoff que no es compra ni reclamo), ella siguió
// escribiendo (pidió fotos, dio su distrito…) y nadie del equipo le contestó en 5 minutos: la IA la retoma sola.
// Una vez cada 6 h por chat. No si el equipo pausó el bot a mano, si ya le escribió, si es reclamo/pide persona/cancelar,
// si ya tiene pedido agendado o si compró.
const RETOMAR_MIN = 5;
async function retomarQueue(env, store, chat, msg) {
  if ((store.canal || 'mensajes') !== 'mensajes' || chat.sim) return;
  if (chat.resolver_at && chat.resolver_motivo && chat.resolver_motivo !== 'asesora') return;
  const mt = motivoDe(String(msg?.transcript || msg?.body || ''));
  if (mt && mt !== 'asesora') return;
  if (!chat.bot_flow_id || !chat.bot_node) return;
  const flow = await loadFlow(env, chat.bot_flow_id);
  const node = flow && nodeOf(flow, chat.bot_node);
  if (!node || node.type !== 'handoff' || node.id === 'error_ia' || (node.labels || []).some((l) => /COMPR[OÓ]/i.test(l))) return;
  const out = await env.DB.prepare("SELECT sender, created_at FROM messages WHERE chat_id = ? AND direction = 'out' AND sender IN ('bot', 'ia', 'ase', 'cel') ORDER BY id DESC LIMIT 1").bind(chat.id).first();
  if (!out || !['bot', 'ia'].includes(out.sender) || now() - out.created_at > 24 * 3600e3) return;
  let bv = {};
  try {
    bv = JSON.parse(chat.bot_vars || '{}') || {};
  } catch {}
  if (bv.__retomo && now() - bv.__retomo < 6 * 3600e3) return;
  await env.DB.prepare(`INSERT INTO bot_jobs (store_id, chat_id, flow_id, kind, node_id, cancel_on, run_at, created_at) VALUES (?, ?, ?, 'retomar', NULL, 'reply', ?, ?)`)
    .bind(store.id, chat.id, chat.bot_flow_id, now() + RETOMAR_MIN * MIN, now()).run();
}
async function retomarRun(env, j) {
  const store = await env.DB.prepare('SELECT * FROM stores WHERE id = ?').bind(j.store_id).first();
  const chat = await env.DB.prepare('SELECT * FROM chats WHERE id = ?').bind(j.chat_id).first();
  if (!store || !chat || !chat.bot_paused || chat.handler !== 'asesora') return;
  const team = await env.DB.prepare("SELECT 1 FROM messages WHERE chat_id = ? AND direction = 'out' AND sender IN ('ase', 'cel') AND created_at > ? LIMIT 1").bind(chat.id, j.created_at - RETOMAR_MIN * MIN).first();
  if (team) return; // el equipo ya la está atendiendo
  if (await pedidoYaAgendado(env, chat.id)) return;
  if (!windowOpen(chat)) return;
  let bv = {};
  try {
    bv = JSON.parse(chat.bot_vars || '{}') || {};
  } catch {}
  if (bv.__retomo && now() - bv.__retomo < 6 * 3600e3) return;
  bv.__retomo = now();
  bv.__retoma = 1;
  await env.DB.prepare('UPDATE chats SET bot_vars = ?, resolver_at = NULL, resuelto_at = ? WHERE id = ?').bind(JSON.stringify(bv), now(), chat.id).run();
  await seguirBot(env, null, store, chat.id);
}
