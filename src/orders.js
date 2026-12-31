// Pedidos: 3 caminos (contraentrega Lima, contraentrega provincia, agencia) con sus estados
import { entregaAdd, horarioDia } from './dias-esp.js';
import { now, clip, fail, localDay, titulo, sedeCorta } from './util.js';
import { codigoEmpaque, lineaEmpaque } from './empaque.js';
import { colorsOf, tallaOf } from './catalogo.js';
import { tallaTxt, separarCintura, limpiaCintura, cinturasDelChat } from './cintura.js';
import { entregaDia, loadSettings } from './bot.js';
import { diaTexto } from './fecha.js';

export const MODOS = {
  lima: 'Contraentrega Lima',
  ce_prov: 'Contraentrega provincia',
  agencia: 'Agencia (Shalom)',
};

export const ESTADOS = {
  nuevo: 'Nuevo',
  confirmado: 'Confirmado',
  en_ruta: 'En ruta',
  reprogramado: 'Pospuso su compra',
  entregado: 'Entregado',
  rechazado: 'Rechazado',
  por_pagar: 'Yape por validar',
  validado: 'Validado',
  enviado: 'Enviado',
  en_camino: 'En camino',
  en_agencia: 'En agencia',
  falta_abonar: 'Recogido · falta abonar',
  recogido: 'Recogido',
  no_recogido: 'No recogido',
  cancelado: 'Cancelado',
};

export const FLUJO = {
  lima: ['nuevo', 'confirmado', 'en_ruta', 'reprogramado', 'entregado', 'rechazado', 'cancelado'],
  ce_prov: ['nuevo', 'confirmado', 'en_ruta', 'reprogramado', 'entregado', 'rechazado', 'cancelado'],
  agencia: ['por_pagar', 'validado', 'enviado', 'en_camino', 'en_agencia', 'falta_abonar', 'recogido', 'no_recogido', 'cancelado'],
};

export const VENDIDO = ['entregado', 'recogido'];
export const PERDIDO = ['rechazado', 'no_recogido', 'cancelado'];
export const firstStatus = (modo) => (modo === 'agencia' ? 'por_pagar' : 'nuevo');

// Pedido en curso del chat (no entregado/recogido ni perdido) de los últimos días: para no crear otro igual
export async function pedidoAbierto(env, chatId, dias = 3) {
  const fin = [...VENDIDO, ...PERDIDO];
  return env.DB.prepare(`SELECT * FROM orders WHERE chat_id = ? AND status NOT IN (${fin.map(() => '?').join(', ')}) AND created_at > ? ORDER BY id DESC LIMIT 1`)
    .bind(chatId, ...fin, Date.now() - dias * 864e5).first();
}

// Configuración de pedidos por tienda (precios por cantidad, adelanto, producto)
export const DEFAULT_CFG = {
  producto: 'Pantalón formal',
  precios: { 1: 89, 2: 139, 3: 175, 4: 219 },
  mayor_desde: 5,
  mayor_unit: 55,
  adelanto: 30,
  prov_modo: 'agencia', // cómo van los pedidos de provincia: agencia (Shalom con adelanto) o ce_prov
  // Entre paréntesis = cobertura parcial: hasta ahí sí llega el motorizado (la IA pregunta en qué parte está)
  sin_cobertura: 'Ancón, Santa Rosa, Carabayllo (después del km 22), Ate (después del Real Plaza Puruchuco), Jicamarca, Manchay, Chosica, Chaclacayo, Cieneguilla, Pachacámac, Lurín, Punta Hermosa, Punta Negra, San Bartolo, Santa María del Mar, Pucusana',
  recompra_dias: 20,
  carrito_min: 60,
  // Mensaje que sale solo cuando el equipo pone ✅ LIMA / ✅ PROVINCIA (como si lo escribiera la asesora)
  al_agendar: {
    on: 0,
    prov_corte_h: 14, // provincia: antes de esta hora se despacha HOY, después MAÑANA
    lima_hoy: '✅ PEDIDO LISTO 🛍️\n\n🚚 Delivery GRATIS + CONTRA ENTREGA\n\n⏰ Entrega HOY: 2:00 a 8:00 p.m.\n💳 Yape, Plin, efectivo, transferencia\n\n🔴 HOY LLEGA SU PEDIDO',
    lima_manana: '✅ PEDIDO LISTO 🛍️\n\n🚚 Delivery GRATIS + CONTRA ENTREGA\n\n⏰ Entrega {entrega}: 2:00 a 8:00 p.m.\n💳 Yape, Plin, efectivo, transferencia\n\n🔴 {entrega} LLEGA SU PEDIDO',
    prov_hoy: 'AGENDADO! 🧑🏻‍💻✅\n\n• Tu pedido será enviado HOY a la agencia de 4 p.m. a 7 p.m. 📦\n\n• La guía de seguimiento te la damos el mismo día 📃\n\n• Llegará a tu localidad en 1 o 2 días como máximo 🚚💨',
    prov_manana: 'AGENDADO! 🧑🏻‍💻✅\n\n• Tu pedido será enviado {entrega} a la agencia de 4 p.m. a 7 p.m. 📦\n\n• La guía de seguimiento te la damos ese mismo día 📃\n\n• Llegará a tu localidad en 1 o 2 días como máximo 🚚💨',
  },
};

export function cfgOf(store) {
  let c = {};
  try {
    c = JSON.parse(store?.order_cfg || '{}') || {};
  } catch {}
  return { ...DEFAULT_CFG, ...c, precios: c.precios && Object.keys(c.precios).length ? { ...c.precios } : { ...DEFAULT_CFG.precios }, al_agendar: { ...DEFAULT_CFG.al_agendar, ...(c.al_agendar || {}) } };
}

// Cambio de precios solo para clientas NUEVAS: cada clienta conserva los precios que había cuando empezó a escribir.
// `precios_tramos` = [{ hasta, precios }] (los que escribieron antes de `hasta` usan esos precios); también vale el
// formato viejo de un solo cambio (`precios_desde` + `precios_antes`).
function tramosDe(cfg) {
  const t = Array.isArray(cfg?.precios_tramos) ? cfg.precios_tramos.filter((x) => x && x.hasta > 0 && x.precios && Object.keys(x.precios).length) : [];
  if (!t.length && cfg?.precios_desde && cfg.precios_antes && Object.keys(cfg.precios_antes).length) t.push({ hasta: cfg.precios_desde, precios: cfg.precios_antes });
  return t.sort((a, b) => a.hasta - b.hasta);
}
// El tramo puede traer también su `adelanto` y su por mayor (`mayor_desde`/`mayor_unit`; 0 = sin por mayor)
export function tramoDeChat(cfg, chat) {
  if (!chat || chat.sim) return null;
  return tramosDe(cfg).find((x) => (chat.created_at || 0) < x.hasta) || null;
}
export function preciosDeChat(cfg, chat) {
  const t = tramoDeChat(cfg, chat);
  return t ? { ...t.precios } : null;
}
export function preciosAntiguos(cfg, chat) {
  return !!preciosDeChat(cfg, chat);
}
export function cfgForChat(store, chat) {
  const cfg = cfgOf(store);
  const t = tramoDeChat(cfg, chat);
  if (t) {
    cfg.precios = { ...t.precios };
    if (t.adelanto != null) cfg.adelanto = Number(t.adelanto) || 0;
    // 30 dic: el tramo puede guardar su adelanto en % (Short Fajero: antes 50 %, desde hoy S/50 fijo)
    if (t.adelanto_pct != null) cfg.adelanto_pct = Number(t.adelanto_pct) || 0;
    if (t.mayor_desde != null) { cfg.mayor_desde = Number(t.mayor_desde) || 0; cfg.mayor_unit = Number(t.mayor_unit) || 0; }
  }
  return cfg;
}

// Adelanto de provincia: monto fijo (cfg.adelanto) o un % del total (cfg.adelanto_pct, 21 dic: Jean Sirena 50 %)
export function adelantoPara(cfg, total) {
  const p = Number(cfg?.adelanto_pct) || 0;
  const t = Number(total) || 0;
  if (p > 0 && t > 0) return Math.round(t * p) / 100;
  return Number(cfg?.adelanto) || 0;
}
export function adelantoTexto(cfg) {
  const p = Number(cfg?.adelanto_pct) || 0;
  return p > 0 ? `el ${p}% del total` : `S/${Number(cfg?.adelanto) || 0}`;
}

export function priceFor(units, cfg) {
  const u = Math.max(0, Math.round(Number(units) || 0));
  if (!u) return 0;
  if (cfg.mayor_desde && u >= cfg.mayor_desde && cfg.mayor_unit) return Math.round(u * cfg.mayor_unit * 100) / 100;
  const p = cfg.precios || {};
  if (p[u]) return Number(p[u]);
  const keys = Object.keys(p).map(Number).filter((k) => k <= u).sort((a, b) => b - a);
  if (!keys.length) return 0;
  return Math.round((Number(p[keys[0]]) / keys[0]) * u * 100) / 100;
}

// Celular peruano → 51XXXXXXXXX (si ya viene con código de país se respeta)
export function normPhone(s) {
  let d = String(s || '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.length === 9 && d.startsWith('9')) d = '51' + d;
  return d.length >= 8 && d.length <= 15 ? d : null;
}

const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

// Zonas sin cobertura: «Ate (después del Real Plaza Puruchuco)» = parcial (solo una parte va por agencia)
export function zonasSin(text) {
  return String(text || '').split(/\s*,\s*(?![^(]*\))/).map((x) => x.trim()).filter(Boolean).map((x) => {
    const m = /^([^(]+?)\s*(?:\((.*)\))?$/.exec(x) || [];
    return { name: norm(m[1] || x), parcial: !!m[2], nota: (m[2] || '').trim(), raw: x };
  });
}

// Lima con cobertura → contraentrega; Lima sin cobertura o provincia → según la tienda
// Lima Metropolitana + Callao (contra entrega) vs. provincias del departamento de Lima (van por agencia: Oyón, Huacho, Cañete…)
const LIMA_METRO = ['lima', 'cercado', 'ancon', 'ate', 'vitarte', 'barranco', 'brena', 'carabayllo', 'chaclacayo', 'chorrillos', 'cieneguilla', 'comas', 'el agustino',
  'independencia', 'jesus maria', 'la molina', 'la victoria', 'lince', 'los olivos', 'lurigancho', 'chosica', 'lurin', 'magdalena', 'miraflores', 'pachacamac',
  'pucusana', 'pueblo libre', 'puente piedra', 'punta hermosa', 'punta negra', 'rimac', 'san bartolo', 'san borja', 'san isidro', 'san juan de lurigancho', 'sjl',
  'san juan de miraflores', 'sjm', 'san luis', 'san martin de porres', 'smp', 'san miguel', 'santa anita', 'santa maria del mar', 'santa rosa', 'santiago de surco',
  'surco', 'surquillo', 'villa el salvador', 'ves', 'villa maria del triunfo', 'vmt', 'callao', 'bellavista', 'carmen de la legua', 'la perla', 'la punta',
  'ventanilla', 'mi peru', 'huaycan', 'manchay', 'canto grande', 'zarate', 'collique', 'mangomarca', 'jicamarca', 'magdalena del mar'];
const LIMA_PROV = ['barranca', 'paramonga', 'pativilca', 'supe', 'cajatambo', 'canta', 'huamantanga', 'santa rosa de quives', 'obrajillo', 'canete', 'san vicente de canete',
  'imperial', 'nuevo imperial', 'mala', 'chilca', 'asia', 'cerro azul', 'lunahuana', 'quilmana', 'huaral', 'chancay', 'aucallama', 'huaura', 'huacho', 'hualmay', 'sayan',
  'vegueta', 'carquin', 'huarochiri', 'huaruchiri', 'matucana', 'san mateo', 'ricardo palma', 'santa eulalia', 'callahuanca', 'oyon', 'churin', 'andajes', 'yauyos', 'pachangara', 'naván', 'navan'];
const words = (x) => ` ${norm(x).replace(/[^a-z0-9]+/g, ' ').trim()} `;
// 'metro' | 'prov' | '?' (no lo reconoce)
export function lugarLima(distrito) {
  const t = words(distrito);
  if (!t.trim()) return 'metro';
  if (LIMA_PROV.some((n) => t.includes(` ${norm(n)} `))) return 'prov';
  if (LIMA_METRO.some((n) => t.includes(` ${n} `))) return 'metro';
  return '?';
}

export function modoFor({ ciudad, provincia, distrito, sede }, cfg) {
  if (sede) return 'agencia';
  const lugar = norm([provincia, ciudad].filter(Boolean).join(' '));
  const isLima = !lugar || /lima|callao/.test(lugar);
  const prov = cfg.prov_modo === 'ce_prov' ? 'ce_prov' : 'agencia';
  if (!isLima) return prov;
  // Departamento de Lima pero fuera de Lima Metropolitana (Oyón, Huaral, Cañete…) → provincia
  if (lugarLima(distrito) === 'prov' || lugarLima(ciudad === provincia ? '' : ciudad) === 'prov') return prov;
  const d = norm(distrito);
  // Solo las zonas sin cobertura completa; las parciales (Ate…) dependen de la dirección: se deja en Lima
  const sin = zonasSin(cfg.sin_cobertura).filter((z) => !z.parcial).map((z) => z.name);
  if (d && sin.some((z) => d.includes(z))) return 'agencia';
  return 'lima';
}

// (24 dic, caso Geraldinne) ¿El formulario dice claro «Envío para: Lima - distrito», con motorizado (sin agencia ni DNI y en zona con cobertura)?
export const distritoDeForm = (body) => String(body || '').match(/env[ií]o\s+para\s*:\s*lima\s*[-–,]\s*([^\n📦]+)/iu)?.[1]?.replace(/\*/g, '').trim() || '';
export function esFormLima(body, cfg) {
  const t = String(body || '');
  if (!/env[ií]o\s+para\s*:\s*lima/i.test(t)) return false;
  if (/^\s*(?:➡️\s*)?(?:shalom|olva|sede)\s*:/imu.test(t) || /\bDNI\s*:/i.test(t)) return false;
  return modoFor({ distrito: distritoDeForm(t) }, cfg || {}) === 'lima';
}
// Pedido guardado como agencia aunque su formulario es de Lima (p. ej. la IA anotó «San Miguel» como ciudad): manda el
// formulario, también si es de antes del pedido. No cuenta si ya tiene agencia Y DNI, si vino de Shopify o si es de otra compra.
export const mandaFormLima = (o, f, cfg) =>
  !!(o && f?.body && o.modo !== 'lima' && !o.guia && o.source !== 'shopify' && !(o.sede && o.dni) && f.created_at > o.created_at - 2 * 864e5 && esFormLima(f.body, cfg));

export function cleanItems(items, cfg) {
  return (Array.isArray(items) ? items : []).slice(0, 30).map((it) => {
    // «S (28)» escrito a mano en la talla = talla S, cintura 28
    const { limpio, mapa } = separarCintura(it?.talla);
    const c = Object.values(mapa)[0];
    return c ? { ...it, talla: limpio, cintura: c } : it;
  }).map((it) => ({
    producto: clip(String(it?.producto || cfg.producto || 'Producto').trim(), 80),
    talla: clip(String(it?.talla || '').trim(), 20),
    // Número de jean / cintura; '' = lo borraron a mano (no se vuelve a buscar en el chat)
    ...(it?.cintura != null ? { cintura: limpiaCintura(it.cintura) } : {}),
    color: clip(String(it?.color || '').trim(), 30),
    cantidad: Math.min(Math.max(Math.round(Number(it?.cantidad) || 1), 1), 999),
    ...(it?.precio != null && it.precio !== '' && Number.isFinite(Number(it.precio)) ? { precio: Math.max(0, Math.round(Number(it.precio) * 100) / 100) } : {}),
  })).filter((it) => it.producto);
}

// Arma los productos con lo que guardó el bot: «talla M · Negro y Beige · 3»
// Colores propios de la tienda (los que puso en el asistente); vacío = colores de Porte
export function storeColors(store) {
  try {
    // Colores propios: los de Pedidos (order_cfg.colores) o los del asistente de inicio
    const propios = cfgOf(store).colores;
    if (Array.isArray(propios) && propios.length) return propios.map((x) => String(x).trim()).filter(Boolean).slice(0, 40);
    const a = JSON.parse(store?.asistente || '{}')?.respuestas?.colores || '';
    return String(a).split(/,|\n|;/).map((x) => x.trim()).filter(Boolean).slice(0, 40);
  } catch {
    return [];
  }
}

const sinTilde = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

// «2 Vino, Negro y celeste bebé» → [{color:'Vino', n:2}, {color:'Negro', n:1}, …]
export function colorQty(text, own = []) {
  const out = [];
  const ownN = own.map((c) => [sinTilde(c), c]);
  for (const part of String(text || '').split(/,|\sy\s|\+|\/|;|\n/)) {
    const raw = part.trim().replace(/\(.*?\)/g, '').trim();
    if (!raw) continue;
    const m = raw.match(/^(\d+)\s*(?:x\s*)?(?:de\s+)?(.*)$/i) || raw.match(/^(.*?)\s*(?:x\s*)?(\d+)$/i);
    let n = 1;
    let name = raw;
    if (m) {
      const num = /^\d+$/.test(m[1]) ? m[1] : m[2];
      n = Math.min(50, parseInt(num, 10) || 1);
      name = /^\d+$/.test(m[1]) ? m[2] : m[1];
    }
    const sn = sinTilde(name);
    if (!sn) continue;
    let color;
    if (ownN.length) {
      const hit = ownN.find(([k]) => k === sn) || ownN.find(([k]) => sn.includes(k) || k.includes(sn));
      color = hit ? hit[1] : name.charAt(0).toUpperCase() + name.slice(1).toLowerCase();
    } else color = colorsOf(name)[0];
    if (color) out.push({ color: color.slice(0, 30), n });
  }
  return out;
}

// Talla escrita como «S», «talla M», «xl»… (solo letras; los números de jean los resuelve tallaOf)
const TALLA_TXT = '(?:XXL|XL|XS|S|M|L)';
const tallaDe = (x) => {
  const m = String(x || '').match(new RegExp(`^\\s*(?:talla\\s+)?(${TALLA_TXT})\\s*$`, 'i'));
  return m ? (m[1].toUpperCase() === 'XXL' ? 'XL' : m[1].toUpperCase()) : null;
};

// Colores con su talla y cantidad, tal como los escribe la IA en el formulario o en sus datos. Entiende:
// «2 Negro, Vino» · «Negro x2» · «Café claro (2)» · «4 polos talla M: Blanco, Lila; 2 polos talla S: Negro, Blanco»
// · «2 S: Beige, Azul noche; 1 M: Negro» · «Beige y Azul noche (talla S), Negro (talla M)» · «Blanco, Lila (M) · Negro (S)»
// · «- Talla M: Negro». El número delante de «talla X:» es cuántas prendas van en ese grupo, NO la cantidad de un color.
// Parte «Negro (S, L), Vino» por comas, «y», «+» o «/» pero NO dentro de un paréntesis (antes salía un color «L)»)
function fuera(txt) {
  const out = [];
  let cur = '';
  let prof = 0;
  const t = String(txt || '');
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (ch === '(') prof++;
    if (ch === ')') prof = Math.max(0, prof - 1);
    if (!prof && (ch === ',' || ch === '+' || ch === '/' || (ch === ' ' && /^ y /i.test(t.slice(i, i + 3))))) {
      out.push(cur);
      cur = '';
      if (ch === ' ') i += 2;
      continue;
    }
    cur += ch;
  }
  out.push(cur);
  return out;
}

export function parseColores(text, own = []) {
  const out = [];
  const grupos = separarCintura(text).limpio.split(/\n|;|·|\|/).map((g) => g.replace(/^[\s\-•*]+/, '').trim()).filter(Boolean);
  for (const g of grupos) {
    let rest = g;
    let talla = null;
    let cuenta = 0;
    const head = rest.match(new RegExp(`^(?:(\\d+)\\s*(?:[a-záéíóúñ]+\\s+)?)?(?:en\\s+)?(?:de\\s+)?(?:talla\\s+)?(${TALLA_TXT})\\s*:\\s*(.+)$`, 'i'));
    if (head) {
      cuenta = Number(head[1]) || 0;
      talla = tallaDe(head[2]);
      rest = head[3];
    }
    const piezas = [];
    let pendientes = [];
    for (const part of fuera(rest)) {
      let raw = part.trim();
      if (!raw) continue;
      let t = null;
      let n = 0;
      // «(talla S)» / «(S)» = talla de esta pieza (y de las anteriores del grupo que no tenían) · «(2)» = cantidad
      raw = raw.replace(/\(([^)]*)\)/g, (all, inner) => {
        const tt = tallaDe(inner.replace(/^talla\s+/i, ''));
        if (tt) t = tt;
        else if (/^\s*x?\s*\d+\s*$/i.test(inner)) n = parseInt(inner.replace(/\D/g, ''), 10);
        return ' ';
      }).replace(/\s+/g, ' ').trim();
      const tl = raw.match(new RegExp(`\\s+talla\\s+(${TALLA_TXT})$`, 'i'));
      if (tl) {
        t = tallaDe(tl[1]);
        raw = raw.slice(0, tl.index).trim();
      }
      const m = raw.match(/^(\d+)\s*(?:x\s*)?(?:de\s+)?(.*)$/i) || raw.match(/^(.*?)\s*(?:x\s*)?(\d+)$/i);
      let name = raw;
      if (m) {
        const lead = /^\d+$/.test(m[1]);
        n = n || Math.min(50, parseInt(lead ? m[1] : m[2], 10) || 1);
        name = lead ? m[2] : m[1];
      }
      const c = colorQty(name, own)[0];
      if (!c) continue;
      const pz = { color: c.color, n: n || 1, talla: t || talla };
      piezas.push(pz);
      if (t) {
        for (const p of pendientes) p.talla = t;
        pendientes = [];
      } else if (!talla) pendientes.push(pz);
    }
    // «3 M: Negro» = 3 negros; «4 M: Blanco, Lila» con 2 colores = no se adivina cuál va doble (queda 1 y 1)
    if (cuenta > 1 && piezas.length === 1 && piezas[0].n === 1) piezas[0].n = cuenta;
    out.push(...piezas);
  }
  return out;
}

export function itemsFromVars(v, cfg, own = []) {
  // «Talla: S (28)» o «S (28): Negro»: el número va aparte, en cada prenda de esa talla
  const a = separarCintura(v.talla);
  const b = separarCintura(v.colores);
  const mapa = { ...b.mapa, ...a.mapa };
  const items = itemsFromVars0({ ...v, talla: a.limpio, colores: b.limpio }, cfg, own);
  return items.map((i) => (mapa[i.talla] ? { ...i, cintura: mapa[i.talla] } : i));
}
function itemsFromVars0(v, cfg, own) {
  const talla = tallaOf(v.talla) || clip(v.talla || '', 20);
  // Si la talla dice varias («2 S y 1 M», «M, S») no se pone una sola talla a todo
  const varias = new Set((String(v.talla || '').toUpperCase().match(/\b(XXL|XL|XS|S|M|L)\b/g) || [])).size > 1;
  let cols = parseColores(v.colores, own);
  // «Talla: L (Negro), S (Azul noche)» o «M (Negro), S (Negro), M (Perla)»: la talla trae el color de cada prenda (15 dic)
  const conCol = String(v.talla || '').match(/\b(XXL|XL|XS|S|M|L)\s*\(([^)]+)\)/gi);
  if (conCol?.length) {
    const p = parseColores(conCol.map((g) => g.replace(/^\s*(XXL|XL|XS|S|M|L)\s*\((.*)\)\s*$/i, '$1: $2')).join('; '), own);
    const q0 = parseInt(String(v.cantidad || '').replace(/\D/g, ''), 10);
    const u0 = p.reduce((a, c) => a + c.n, 0);
    if (p.length && p.every((x) => x.talla) && (!q0 || q0 === u0 || !cols.length)) cols = p;
  }
  // El producto que dice el formulario («Pedido: Pantalón formal») manda sobre el producto fijo de la tienda
  cfg = { ...cfg, producto: clip(String(v.producto || '').trim(), 80) || cfg.producto };
  let qty = parseInt(String(v.cantidad || '').replace(/\D/g, ''), 10);
  const sum = cols.reduce((a, c) => a + c.n, 0);
  if (!qty || qty > 100) qty = sum || 1;
  if (!cols.length) return [{ producto: cfg.producto, talla: varias ? '' : talla, color: '', cantidad: qty }];
  // Un solo color y la cantidad es mayor («Negro», cantidad 2) → son todos de ese color.
  // Con varios colores NO se inventa a cuál sumarle: queda lo que se escribió y el pedido avisa que no cuadra.
  if (qty > sum && cols.length === 1) cols[0].n += qty - sum;
  // «Talla: XL, M, S» + «Color: Negro, Negro, Azul noche» = una talla por prenda, en el mismo orden
  const lista = String(v.talla || '').trim();
  if (varias && !cols.some((c) => c.talla) && /^[\s,/y·\-]*((?:talla\s+)?(XXL|XL|XS|S|M|L)[\s,/·\-]*(y\s+)?)+$/i.test(lista)) {
    const ts = (lista.toUpperCase().match(/\b(XXL|XL|XS|S|M|L)\b/g) || []).map((t) => (t === 'XXL' ? 'XL' : t));
    const uni = cols.flatMap((c) => Array.from({ length: c.n }, () => c));
    if (ts.length === uni.length) {
      const m2 = new Map();
      uni.forEach((c, i) => {
        const k = `${c.color}|${ts[i]}`;
        if (!m2.has(k)) m2.set(k, { producto: cfg.producto, talla: ts[i], color: c.color, cantidad: 0 });
        m2.get(k).cantidad += 1;
      });
      return [...m2.values()];
    }
  }
  const map = new Map();
  for (const c of cols) {
    const t = c.talla || (varias ? '' : talla);
    const k = `${c.color}|${t}`;
    if (!map.has(k)) map.set(k, { producto: cfg.producto, talla: t, color: c.color, cantidad: 0 });
    map.get(k).cantidad += c.n;
  }
  return [...map.values()];
}

export const avisoCantidad = (d) => (d?.aviso ? `⚠️ Revisar: el formulario decía ${d.aviso.dice} prendas y los colores anotados suman ${d.aviso.colores}. Confirma con la clienta antes de despachar.` : '');

// La cantidad que dice el formulario no coincide con los colores que se anotaron (para avisar en el pedido)
export function cantidadNoCuadra(v, items) {
  const q = parseInt(String(v?.cantidad || '').replace(/\D/g, ''), 10);
  const u = units(items);
  return q && q <= 100 && u && q !== u ? { dice: q, colores: u } : null;
}

export const units = (items) => items.reduce((a, it) => a + (Number(it.cantidad) || 0), 0);

export function shape(o) {
  if (!o) return o;
  let items = [];
  try {
    items = JSON.parse(o.items || '[]');
  } catch {}
  return { ...o, items, estado: ESTADOS[o.status] || o.status, modo_label: MODOS[o.modo] || o.modo, saldo: Math.max(0, (o.total || 0) - (o.adelanto || 0)) };
}

const money = (n) => `S/${Number(n || 0).toLocaleString('es-PE', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
export const itemsText = (items) => items.map((it) => `${it.cantidad} × ${[it.producto, it.talla && `talla ${tallaTxt(it)}`, it.color].filter(Boolean).join(' · ')}`).join('\n');

// Texto de «Copiar orden» para pegar en el grupo de reporte
export function orderText(o, { horario = 'entre 2 y 8 p.m.' } = {}) {
  const x = Array.isArray(o.items) ? o : shape(o);
  const head = `✅ AGENDADO · Pedido #${x.number}${x.ext_name ? ` (Shopify ${x.ext_name})` : ''}`;
  const prods = `🛍️ ${itemsText(x.items).split('\n').join('\n🛍️ ')}`;
  const emp = lineaEmpaque(codigoEmpaque(x.items));
  if (x.modo === 'agencia') {
    return [head, `👤 Nombre: ${x.nombre || ''}`, `🪪 DNI: ${x.dni || ''}`, `📱 Celular: ${x.celular || ''}`, `🏢 Sede Shalom: ${x.sede || ''}${x.ciudad ? ` (${x.ciudad})` : ''}`, prods,
      `💰 Total: ${money(x.total)} · Adelanto: ${money(x.adelanto)} · Saldo: ${money(x.saldo)}`, x.notas ? `📝 ${x.notas}` : '', emp].filter(Boolean).join('\n');
  }
  return [head, `👤 Nombre: ${x.nombre || ''}`, `📱 Celular: ${x.celular || ''}`, `📍 Distrito: ${x.distrito || ''}${x.modo === 'ce_prov' && x.ciudad ? ` · ${x.ciudad}` : ''}`,
    `🏠 Dirección: ${x.direccion || ''}${x.referencia ? ` (Ref: ${x.referencia})` : ''}`, prods, x.adelanto > 0 ? `💰 Total: ${money(x.total)} · Adelanto: ${money(x.adelanto)} · Paga al recibir: ${money(x.saldo)}` : `💰 Total: ${money(x.total)} (paga al recibir)`,
    `⏰ Entrega: ${x.entrega ? x.entrega.split('-').reverse().join('/') : ''} ${horario}`.trim(), x.notas ? `📝 ${x.notas}` : '', emp].filter(Boolean).join('\n');
}

const FIELDS = { nombre: 80, celular: 20, dni: 12, distrito: 60, direccion: 200, referencia: 200, ciudad: 60, sede: 160, notas: 1000, ad_id: 40, guia: 20, guia_codigo: 12, guia_qr: 200, courier: 10, rem: 20 };

export function cleanOrder(b, cfg, cur = null) {
  const out = {};
  for (const [k, n] of Object.entries(FIELDS)) if (k in b) out[k] = clip(String(b[k] ?? '').trim(), n) || null;
  if ('celular' in out && out.celular) out.celular = normPhone(out.celular) || out.celular;
  if (out.guia) out.guia = out.guia.replace(/\s+/g, '');
  if (out.guia_codigo) out.guia_codigo = out.guia_codigo.replace(/\s+/g, '').toUpperCase();
  if ('courier' in out) out.courier = out.courier === 'olva' ? 'olva' : 'shalom';
  if ('enviado_at' in b) out.enviado_at = Number(b.enviado_at) > 0 ? Math.round(Number(b.enviado_at)) : null;
  if ('modo' in b) {
    if (!MODOS[b.modo]) fail(400, 'Elige el tipo de envío: Lima, provincia o agencia.');
    out.modo = b.modo;
  }
  const modo = out.modo || cur?.modo || 'lima';
  if ('status' in b) {
    if (!FLUJO[modo].includes(b.status)) fail(400, `Ese estado no existe para ${MODOS[modo]}.`);
    out.status = b.status;
  } else if (out.modo && cur && !FLUJO[out.modo].includes(cur.status)) out.status = firstStatus(out.modo);
  if ('items' in b) {
    const items = cleanItems(b.items, cfg);
    if (!items.length) fail(400, 'El pedido necesita al menos un producto.');
    out.items = JSON.stringify(items);
    out.unidades = units(items);
    if (!('total' in b)) out.total = priceFor(out.unidades, cfg);
  }
  if ('total' in b) out.total = Math.max(0, Math.round((Number(b.total) || 0) * 100) / 100);
  if ('adelanto' in b) out.adelanto = Math.max(0, Math.round((Number(b.adelanto) || 0) * 100) / 100);
  if ('entrega' in b) out.entrega = /^\d{4}-\d{2}-\d{2}$/.test(b.entrega || '') ? b.entrega : null;
  return out;
}

// Día de entrega por defecto (Lima): HOY o el siguiente día hábil según la hora de corte
export async function defaultEntrega(env, store) {
  const s = await loadSettings(env, store.id);
  const add = entregaAdd(now(), s.timezone, s);
  return { dia: localDay(now() + add * 864e5, s.timezone), horario: horarioDia(s, now(), s.timezone) };
}

export async function addEvent(env, orderId, kind, detail, userId = null) {
  await env.DB.prepare('INSERT INTO order_events (order_id, kind, detail, user_id, created_at) VALUES (?, ?, ?, ?, ?)')
    .bind(orderId, kind, clip(String(detail || ''), 500), userId, now()).run();
}

export async function getOrder(env, id) {
  return env.DB.prepare('SELECT * FROM orders WHERE id = ?').bind(Number(id)).first();
}

// Crea el pedido con número correlativo por tienda
export async function insertOrder(env, store, data, { userId = null, source = 'manual', createdAt = null, nota = '' } = {}) {
  const cfg = cfgOf(store);
  const clean = cleanOrder(data, cfg);
  const modo = clean.modo || 'lima';
  if (!clean.items) {
    clean.items = JSON.stringify([{ producto: cfg.producto, talla: '', color: '', cantidad: 1 }]);
    clean.unidades = 1;
    if (!('total' in clean)) clean.total = priceFor(1, cfg);
  }
  // Número de jean que dijo en el chat, junto a su talla: «S (28)»
  if (data.chat_id && store.rubro !== 'simple') clean.items = JSON.stringify(await cinturasDelChat(env, store.id, data.chat_id, JSON.parse(clean.items)).catch(() => JSON.parse(clean.items)));
  if (!('adelanto' in clean)) clean.adelanto = modo === 'agencia' ? adelantoPara(cfg, clean.total) : 0;
  if (!clean.entrega && modo !== 'agencia') clean.entrega = (await defaultEntrega(env, store)).dia;
  const t = now();
  const ct = Number(createdAt) || t;
  const row = {
    ...clean,
    modo,
    status: clean.status || firstStatus(modo),
    chat_id: data.chat_id || null,
    source,
    ext_id: data.ext_id || null,
    ext_name: data.ext_name || null,
    checkout_token: data.checkout_token || null,
    created_by: userId,
  };
  const keys = Object.keys(row);
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      // 2 viajes a la base en vez de 5: INSERT … RETURNING y luego todo lo demás junto (batch)
      const o = await env.DB.prepare(
        `INSERT INTO orders (store_id, number, ${keys.join(', ')}, created_at, updated_at, status_at)
         VALUES (?, (SELECT COALESCE(MAX(number), 0) + 1 FROM orders WHERE store_id = ?), ${keys.map(() => '?').join(', ')}, ?, ?, ?) RETURNING *`
      ).bind(store.id, store.id, ...keys.map((k) => row[k] ?? null), ct, t, t).first();
      const ev = (kind, detail) => env.DB.prepare('INSERT INTO order_events (order_id, kind, detail, user_id, created_at) VALUES (?, ?, ?, ?, ?)')
        .bind(o.id, kind, clip(String(detail || ''), 500), userId, t);
      const q = [ev('creado', `${source === 'shopify' ? 'Llegó de Shopify' : source === 'ia' ? 'Lo creó la IA' : 'Creado'} · ${ESTADOS[row.status]}`)];
      if (nota) q.push(ev('nota', nota));
      if (row.chat_id) q.push(env.DB.prepare('UPDATE chats SET updated_at = ? WHERE id = ?').bind(t, row.chat_id));
      q.push(env.DB.prepare('UPDATE stores SET rev = rev + 1 WHERE id = ?').bind(store.id));
      await env.DB.batch(q);
      return o;
    } catch (e) {
      if (/UNIQUE/.test(String(e.message)) && /ext/.test(String(e.message))) return null; // ya existía (Shopify reenvió)
      if (!/UNIQUE/.test(String(e.message)) || attempt === 2) throw e;
    }
  }
}

// Lee un formulario que ya mandó la IA («✅ Color: Vino, Negro», «➡️ DNI: …») para completar lo que falte
export function varsFromForm(text) {
  const out = {};
  const get = (re) => {
    const m = String(text || '').match(re);
    return m ? m[1].replace(/\*/g, '').trim() : '';
  };
  const map = {
    producto: /pedido\s*:\s*([^\n]+)/i,
    colores: /colou?r(?:es)?\s*:[ \t]*([^\n]+)/i,
    talla: /talla\s*:\s*([^\n]+)/i,
    cantidad: /cantidad\s*:\s*([^\n]+)/i,
    nombre: /nombre(?: y apellido)?\s*:\s*([^\n]+)/i,
    dni: /dni\s*:\s*([^\n]+)/i,
    celular: /(?:cel(?:ular)?)\s*:\s*([^\n]+)/i,
    direccion: /direcci[oó]n\s*:\s*([^\n]+)/i,
    sede_shalom: /(?:sede|shalom|olva)\s*:\s*([^\n]*[a-z][^\n]*)/i,
  };
  for (const [k, re] of Object.entries(map)) {
    let v = get(re);
    if (k === 'sede_shalom' && v) v = v.replace(/[🚚📦]/gu, '').trim(); // «Shalom: SEDE 🚚📦»
    if (v && !/^\[.*\]$/.test(v)) out[k] = v.slice(0, 200);
  }
  // «✅ Tallas y colores:» con un renglón por talla («- Talla M: Negro») → «Talla M: Negro; Talla M: Beige»
  const bloque = String(text || '').match(/tallas?\s+y\s+colou?res\s*:[ \t]*\n((?:[ \t]*[-•*].*\n?)+)/i);
  if (bloque) {
    out.colores = bloque[1].split('\n').map((x) => x.replace(/^[\s\-•*]+/, '').trim()).filter(Boolean).join('; ').slice(0, 200);
    delete out.talla;
  }
  // «Pedido: Leggins Cargo ✨» → solo el nombre (sin emojis); si no queda texto, no cuenta
  if (out.producto) out.producto = out.producto.replace(/[^\p{L}\p{N} .\-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (!out.producto) delete out.producto;
  // (21 dic) «📅 PARA EL LUNES 21 DE DICIEMBRE» (o «Para el 21 de diciembre») → fecha_entrega
  const pf = String(text || '').match(/para\s+el\s+(?:[a-záéíóúñ]+\s+)?(\d{1,2})\s+de\s+([a-záéíóú]+)/i);
  if (pf && /📅|^\s*para\s+el/im.test(text)) {
    const mes = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'].indexOf(pf[2].toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace('setiembre', 'septiembre'));
    const dd = Number(pf[1]);
    if (mes >= 0 && dd >= 1 && dd <= 31) {
      const hoy = localDay(now(), 'America/Lima');
      let y = Number(hoy.slice(0, 4));
      let f = `${y}-${String(mes + 1).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
      if (f < hoy && hoy.slice(5, 7) === '12' && mes < 2) f = `${++y}-${f.slice(5)}`;
      if (f >= hoy) out.fecha_entrega = f;
    }
  }
  return out;
}

// Formulario de la clienta para copiar y pegar (mismo formato que manda la IA)
// El producto sale de cada prenda del pedido (una tienda puede vender varios: cargo + pantalón formal);
// si el pedido trae dos productos, va un bloque «Pedido:» por producto
export function formText(d, cfg) {
  const def = cfg.producto || 'Producto';
  const grupos = new Map();
  for (const it of d.items || []) {
    const p = String(it.producto || '').trim() || def;
    const k = sinTilde(p);
    if (!grupos.has(k)) grupos.set(k, { prod: p, items: [] });
    grupos.get(k).items.push(it);
  }
  if (!grupos.size) grupos.set('', { prod: def, items: [] });
  const bloque = ({ prod, items }) => {
    const ts = [...new Set(items.map(tallaTxt).filter(Boolean))];
    // Varias tallas: «Talla: 4 M y 2 S» y los colores agrupados por talla («M: Blanco, Lila · S: Negro»)
    const porTalla = (t) => items.filter((i) => tallaTxt(i) === t);
    const tallas = ts.length > 1 ? ts.map((t) => `${units(porTalla(t))} ${t}`).join(' y ') : ts.join(', ');
    const colsDe = (arr) => arr.map((i) => (i.cantidad > 1 ? `${i.cantidad} ${i.color}` : i.color)).filter((x) => String(x).trim()).join(', ');
    const cols = ts.length > 1 ? [...ts.map((t) => `${t}: ${colsDe(porTalla(t))}`), colsDe(items.filter((i) => !i.talla))].filter((x) => x && !/:\s*$/.test(x)).join(' · ') : colsDe(items);
    return [`Pedido: ${prod} ✨`, '', `✅ Cantidad: ${units(items)}`, tallas ? `✅ Talla: ${tallas}` : null, cols ? `✅ Color: ${cols}` : null].filter((x) => x !== null).join('\n');
  };
  const pedido = [...grupos.values()].map(bloque).join('\n\n');
  // Código de empaque al final (pedido de Jordan, 12 dic): «VES MAO L NEG/VIN» para pegar en la etiqueta
  const cod = codigoEmpaque(d.items || [], cfg);
  const empaque = cod ? ['', lineaEmpaque(cod)] : [];
  if (d.modo === 'agencia') {
    const adel = Number(d.adelanto) || 0;
    // La sede va al lado de Shalom / Olva (pedido de Jordan: lo pega así en su grupo)
    const cur = d.courier === 'olva' ? 'Olva' : 'Shalom';
    return [`${cur}: ${String(d.sede || '').trim() ? `${sedeCorta(d.sede)} ` : ''}🚚📦`, '', `➡️ Nombre: ${titulo(d.nombre || '')}`, `➡️ DNI: ${d.dni || ''}`, `➡️ CEL: ${String(d.celular || '').replace(/^51(?=9\d{8}$)/, '')}`, '', pedido, '',
      `Monto total: ${money(d.total)}`, ...(adel ? [`Adelanto: ${money(adel)}`, `Monto restante: ${money(Math.max(0, d.total - adel))}`] : []), ...empaque].join('\n');
  }
  // Lima con el distrito al lado («Envío para: Lima - Los Olivos»)
  const dest = d.modo === 'ce_prov' && d.ciudad ? titulo(d.ciudad) : `Lima${String(d.distrito || '').trim() ? ` - ${titulo(String(d.distrito).trim())}` : ''}`;
  const lugar = [d.direccion, d.distrito, d.modo === 'ce_prov' ? d.ciudad : null].filter((x) => String(x || '').trim()).map(titulo).join(', ');
  // (21 dic, pedido de Jordan) La clienta lo pidió para otro día: va arriba, bien visible, para que no se confundan
  const hoyL = localDay(now(), 'America/Lima');
  const para = /^\d{4}-\d{2}-\d{2}$/.test(d.entrega || '') && d.entrega > hoyL ? [`📅 PARA EL ${diaTexto(d.entrega).replace(/^el /, '').toUpperCase()}`, ''] : [];
  return [...para, `Envío para: ${dest} 📦`, '', `➡️ Nombre: ${titulo(d.nombre || '')}`, `➡️ CEL: ${String(d.celular || '').replace(/^51(?=9\d{8}$)/, '')}`, `➡️ Dirección: ${lugar}`, '', pedido, '', `Monto total: ${money(d.total)}`, ...empaque].join('\n');
}

// Borrador desde la conversación: lo que guardó el bot + el chat
export function draftFromChat(chat, store) {
  const cfg = cfgForChat(store, chat);
  let v = {};
  try {
    v = JSON.parse(chat.bot_vars || '{}') || {};
  } catch {}
  const items = itemsFromVars(v, cfg, storeColors(store));
  const modo = modoFor({ distrito: v.distrito, ciudad: v.destino && !/lima/i.test(v.destino) ? v.destino : '', provincia: '', sede: v.sede_shalom }, cfg);
  const u = units(items);
  return {
    chat_id: chat.id,
    modo,
    nombre: v.nombre || chat.name || chat.profile_name || '',
    celular: normPhone(v.celular) || chat.wa_id,
    dni: v.dni || '',
    distrito: v.distrito || '',
    direccion: v.direccion || '',
    ciudad: modo !== 'lima' ? v.destino || '' : '',
    sede: sedeCorta(v.sede_shalom || ''),
    items,
    total: priceFor(u, cfg),
    // Adelanto puesto a mano con el botón 💸 de la ficha (21 dic) manda sobre el % / monto fijo
    adelanto: modo === 'agencia' ? (v.__fix?.adelanto != null ? Number(v.__fix.adelanto) || 0 : adelantoPara(cfg, priceFor(u, cfg))) : 0,
    ad_id: chat.ad_id || null,
    ...(v.courier === 'olva' && modo === 'agencia' ? { courier: 'olva' } : {}),
    aviso: cantidadNoCuadra(v, items),
    // Día que eligió la clienta (bot_vars.fecha_entrega); si no, el de siempre (HOY/MAÑANA)
    ...(modo !== 'agencia' && /^\d{4}-\d{2}-\d{2}$/.test(v.fecha_entrega || '') && v.fecha_entrega >= localDay(now(), store.timezone || 'America/Lima') ? { entrega: v.fecha_entrega } : {}),
  };
}

// Stock libre por color ahora = lo que quedaba en stock.desde − prendas de los pedidos creados después (sin cancelados)
export async function stockAhora(env, storeId, cfg) {
  const st = cfg?.stock;
  if (!st?.colores || !Object.keys(st.colores).length) return null;
  const norm = (x) => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const nombres = Object.keys(st.colores);
  const de = (color) => {
    const c = norm(color);
    const a = Object.entries(st.alias || {}).find(([k]) => norm(k) === c);
    if (a) return nombres.find((n) => norm(n) === norm(a[1])) || null;
    return nombres.find((n) => norm(n) === c) || null;
  };
  const { results } = await env.DB.prepare(
    "SELECT items FROM orders WHERE store_id = ? AND created_at >= ? AND status NOT IN ('cancelado', 'rechazado')"
  ).bind(storeId, st.desde || 0).all();
  const usado = {};
  for (const r of results) {
    let items = [];
    try {
      items = JSON.parse(r.items || '[]');
    } catch {}
    for (const it of items) {
      const n = de(it.color);
      if (n) usado[n] = (usado[n] || 0) + (Number(it.cantidad) || 1);
    }
  }
  const out = {};
  for (const n of nombres) out[n] = Math.max(0, st.colores[n] - (usado[n] || 0));
  return out;
}
