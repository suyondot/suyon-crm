// Boleta de Olva (11 dic 2026, foto de Jordan): una boleta trae varios envíos, cada uno con su número
// de seguimiento («03346961-26»), destino («LIMA, BARRANCA») y el nombre recortado («YOLCA ELE*****»); sin DNI.
// La IA lee la boleta y dónde está cada envío en la foto; cada envío se cruza con su pedido por
// nombre + destino + fecha; en el navegador se recorta SOLO la parte de esa clienta para mandársela.
import { now, fail, localDay } from './util.js';
import { addSpend } from './saldo.js';
import { iaAllowed, anthropicKeyFor } from './billetera.js';
import { strip } from './catalogo.js';
import { ventanaGuia } from './envios.js';
import { reniec } from './factiliza.js';

const nrm = (s) => strip(String(s || '')).replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const STOP = new Set(['shalom', 'olva', 'agencia', 'sede', 'tienda', 'con', 'clave', 'av', 'jr', 'calle', 'centro']);

const PROMPT = `Es la foto de una BOLETA de OLVA COURIER (Perú) con varios envíos.
Cada envío tiene: una línea con el número de seguimiento (8 números, guion, 2 números, ej. 03346961-26), la talla del paquete (XS, S, M…) y el precio; debajo «DEPARTAMENTO, PROVINCIA» (ej. LIMA, BARRANCA); debajo el nombre recortado con asteriscos (ej. YOLCA ELE*****); y al final «TIENDA | CON CLAVE» o «DOMICILIO».
Responde SOLO este JSON:
{"fecha":"YYYY-MM-DDTHH:MM","envios":[{"tracking":"03346961-26","paquete":"XS","precio":8,"destino":"LIMA, BARRANCA","nombre":"YOLCA ELE","entrega":"TIENDA","y0":0.55,"y1":0.62}]}
- fecha = FECHA DE EMISIÓN y HORA de la boleta (24 h).
- nombre SIN los asteriscos.
- y0 = altura de la línea del número de seguimiento de ese envío y y1 = altura de la línea «TIENDA | CON CLAVE» de ese mismo envío, como fracción del alto de la foto (0 = arriba, 1 = abajo). Sé preciso: no deben tocar al envío de arriba ni al de abajo.
- Si no es una boleta de Olva: {"fecha":"","envios":[]}`;

export async function leerBoleta(env, store, file) {
  if (!(await iaAllowed(env, store.id)).ok) fail(400, 'Para leer la boleta conecta tu IA en Configuración → Bot Suyon AI → IA Suyon.');
  const key = await anthropicKeyFor(env, store.id);
  if (!key) fail(400, 'Falta la clave de la IA para leer la boleta.');
  if (!file || !/^image\/(jpeg|png|webp)$/.test(file.type)) fail(400, 'La foto debe ser JPG, PNG o WebP.');
  if (file.size > 4.5 * 1048576) fail(400, 'La foto pesa más de 4.5 MB.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const res = await fetch((env.ANTHROPIC_API || 'https://api.anthropic.com') + '/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'claude-haiku-5-5', max_tokens: 2500, messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: file.type, data: btoa(s) } }, { type: 'text', text: PROMPT }] }] }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) fail(502, `La IA no pudo leer la boleta: ${data?.error?.message || res.status}`);
  const inTok = data.usage?.input_tokens || 0;
  const outTok = data.usage?.output_tokens || 0;
  const cost = (inTok * 0.1 + outTok * 0.5) / 1e6;
  await env.DB.prepare(
    `INSERT INTO ia_usage (store_id, day, calls, in_tokens, out_tokens, cost) VALUES (?, ?, 1, ?, ?, ?)
     ON CONFLICT (store_id, day) DO UPDATE SET calls = calls + 1, in_tokens = in_tokens + excluded.in_tokens, out_tokens = out_tokens + excluded.out_tokens, cost = cost + excluded.cost`
  ).bind(store.id, localDay(now(), store.timezone || 'America/Lima'), inTok, outTok, cost).run().catch(() => {});
  await addSpend(env, 'anthropic', cost, store.timezone, store.id);
  const text = (data.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
  let o = {};
  try {
    o = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  } catch {}
  const envios = (Array.isArray(o.envios) ? o.envios : [])
    .map((x) => {
      const m = String(x.tracking || '').replace(/\s/g, '').match(/(\d{6,10})-(\d{2})/);
      const y0 = Math.max(0, Math.min(1, Number(x.y0) || 0));
      const y1 = Math.max(0, Math.min(1, Number(x.y1) || 0));
      return m && {
        tracking: `${m[1]}-${m[2]}`,
        paquete: String(x.paquete || '').slice(0, 6),
        precio: Number(x.precio) || null,
        destino: String(x.destino || '').slice(0, 80),
        nombre: String(x.nombre || '').replace(/\*/g, '').trim().slice(0, 60),
        entrega: /domic/i.test(x.entrega || '') ? 'DOMICILIO' : 'TIENDA',
        y0: y1 > y0 ? y0 : null,
        y1: y1 > y0 ? y1 : null,
      };
    })
    .filter(Boolean);
  const fecha = /^\d{4}-\d{2}-\d{2}/.test(o.fecha || '') ? `${o.fecha}${/T\d/.test(o.fecha) ? '' : 'T00:00'}:00-05:00` : '';
  return { fecha, envios };
}

// Nombre recortado de Olva («YOLCA ELE») contra el nombre del pedido: el primer nombre entero y el comienzo del apellido
function puntosNombre(corto, completo) {
  const c = nrm(corto).split(' ').filter(Boolean);
  const w = nrm(completo).split(' ').filter(Boolean);
  if (!c.length || !w.length) return 0;
  let p = 0;
  const i = w.indexOf(c[0]);
  if (i >= 0) p += 3;
  else if (c[0].length >= 4 && w.some((x) => x.startsWith(c[0].slice(0, 4)))) p += 1;
  if (c[1] && w.some((x, k) => k !== i && x.startsWith(c[1]))) p += 2;
  return p;
}
// Pueblos y distritos de una provincia según las agencias guardadas de Shalom y Olva (17 dic, boleta de Jordan:
// «UCAYALI, CORONEL PORTILLO» es Pucallpa y «HUANUCO, LEONCIO PRADO» es Tingo María; el pedido dice la ciudad, no la provincia)
let AGS = null;
async function agenciasTodas(env) {
  if (AGS && AGS.at > Date.now() - 10 * 60e3 && !env.TEST_MODE) return AGS.rows;
  const rows = [];
  for (const t of ['shalom_agencies', 'olva_agencies']) {
    const { results } = await env.DB.prepare(`SELECT dep, prov, dist, name FROM ${t}`).all().catch(() => ({ results: [] }));
    rows.push(...results);
  }
  AGS = { at: Date.now(), rows };
  return rows;
}
export async function pueblosDe(env, destino) {
  const [depRaw, ...provRaw] = String(destino || '').split(',');
  const dep = nrm(depRaw);
  const prov = nrm(provRaw.join(' '));
  if (!dep || !prov) return [];
  const out = new Set();
  for (const a of await agenciasTodas(env)) {
    if (nrm(a.dep) !== dep || nrm(a.prov) !== prov) continue;
    const partes = [a.dist, ...String(a.name || '').split(/[\/|,–-]/)];
    for (const x of partes) {
      const f = nrm(x).split(' ').filter((w) => !STOP.has(w)).join(' ');
      if (f.length >= 4 && f !== dep && f !== prov) out.add(f);
    }
  }
  return [...out];
}
function puntosLugar(destino, o, pueblos = []) {
  const lugar = ` ${nrm(`${o.sede || ''} ${o.ciudad || ''} ${o.distrito || ''} ${o.direccion || ''}`)} `;
  if (pueblos.some((x) => lugar.includes(` ${x} `))) return 3 + (lugar.includes(` ${nrm(String(destino || '').split(',')[0])} `) ? 1 : 0);
  const [depRaw, ...provRaw] = String(destino || '').split(',');
  const dep = nrm(depRaw);
  const prov = nrm(provRaw.join(' ')).split(' ').filter((x) => x.length >= 3 && !STOP.has(x));
  let p = 0;
  if (prov.length && prov.every((x) => lugar.includes(` ${x} `))) p += 3;
  else if (prov.some((x) => x.length >= 4 && lugar.includes(` ${x} `))) p += 1;
  if (dep && dep !== 'lima' && lugar.includes(` ${dep} `)) p += 1;
  return p;
}

// Pedido de esta boleta: agencia, agendado (Validado), sin guía, de las fechas de la boleta (si no hay, hasta 5 días antes)
export async function cruzarOlva(env, stores, envio, fecha) {
  const ids = stores.map((s) => s.id);
  if (!ids.length) return { match: null, candidatos: [] };
  // Olva no sale todos los días: pedidos agendados en los 8 días anteriores a la boleta. También los de ese lugar que ya
  // salieron con guía (ya_guia), para verlos y descartarlos a la vista (no se pueden elegir).
  const v = ventanaGuia(fecha, 8);
  const desde = v ? v.desde : now() - 8 * 864e5;
  const hasta = v ? v.hasta : now();
  const { results } = await env.DB.prepare(
    `SELECT id, store_id, number, nombre, dni, sede, ciudad, distrito, direccion, courier, items, created_at, status_at, status, guia, guia_estado FROM orders
     WHERE store_id IN (${ids.map(() => '?').join(',')}) AND modo = 'agencia'
       AND (status = 'validado' AND guia IS NULL OR (status IN ('enviado','en_camino','en_agencia','falta_abonar','recogido') AND guia IS NOT NULL))
       AND COALESCE(status_at, created_at) BETWEEN ? AND ? ORDER BY id DESC LIMIT 1500`
  ).bind(...ids, desde, hasta).all();
  const pueblos = await pueblosDe(env, envio.destino);
  // (17 dic) Olva pone el nombre de RENIEC («ISELA MIL» = Isela Milagro López Aylas) y el pedido a veces solo
  // «Isela López»: se compara también con el nombre de su DNI (guardado; si no está, se consulta para los que
  // ya coinciden por lugar, máx 4)
  const reni = new Map();
  const docs = [...new Set(results.map((o) => String(o.dni || '').replace(/\D/g, '')).filter((d) => d.length >= 8))];
  for (let i = 0; i < docs.length; i += 80) {
    const part = docs.slice(i, i + 80);
    const { results: rr } = await env.DB.prepare(`SELECT doc, nombre FROM dni_cache WHERE nombre IS NOT NULL AND doc IN (${part.map(() => '?').join(',')})`).bind(...part).all().catch(() => ({ results: [] }));
    for (const x of rr) reni.set(x.doc, x.nombre);
  }
  let consultas = 0;
  for (const o of results) {
    const d = String(o.dni || '').replace(/\D/g, '');
    if (consultas >= 4 || o.guia || d.length < 8 || reni.has(d)) continue;
    if (puntosLugar(envio.destino, o, pueblos) < 3 || puntosNombre(envio.nombre, o.nombre) >= 5) continue;
    consultas++;
    const r = await reniec(env, d).catch(() => null);
    if (r?.nombre) reni.set(d, r.nombre);
  }
  const sc = results
    .map((o) => {
      const rn = reni.get(String(o.dni || '').replace(/\D/g, ''));
      const n = Math.max(puntosNombre(envio.nombre, o.nombre), rn ? puntosNombre(envio.nombre, rn) : 0);
      const l = puntosLugar(envio.destino, o, pueblos);
      return { o, s: n + l + (o.courier === 'olva' ? 1 : 0), n, l };
    })
    // por nombre, o por lugar aunque el nombre sea otro (la guía puede ir a nombre de quien recoge)
    .filter((x) => x.n >= 3 || x.l >= 3)
    .sort((a, b) => (a.o.guia ? 1 : 0) - (b.o.guia ? 1 : 0) || b.s - a.s || b.o.id - a.o.id);
  const st = new Map(stores.map((s) => [s.id, s.name]));
  const fmt = (x) => {
    let it = [];
    try {
      it = JSON.parse(x.o.items || '[]');
    } catch {}
    const prendas = it.reduce((s, i) => s + (Number(i.cantidad) || 1), 0);
    return { order_id: x.o.id, store_id: x.o.store_id, number: x.o.number, nombre: x.o.nombre, sede: x.o.sede || x.o.ciudad || '', tienda: st.get(x.o.store_id) || '', producto: `${prendas || ''} ${it[0]?.producto || ''}`.trim(), puntos: x.s, at: x.o.status_at || x.o.created_at, ya_guia: x.o.guia ? `${x.o.courier === 'olva' ? 'Olva' : 'Shalom'} ${x.o.guia}` : '' };
  };
  // Seguro solo si el nombre y el lugar coinciden y nadie más (sin guía) empata
  const libres = sc.filter((x) => !x.o.guia);
  const top = libres[0];
  const seguro = top && top.n >= 3 && top.l >= 3 && (!libres[1] || libres[1].s <= top.s - 2);
  // (17 dic) Nombre y lugar coinciden SOLO con alguien que ya salió con su guía → posible paquete repetido
  let doble = null;
  if (!seguro && !libres.some((x) => x.n >= 3 && x.l >= 3)) {
    const d = sc.find((x) => x.o.guia && x.n >= 5 && x.l >= 1);
    if (d) doble = { order_id: d.o.id, number: d.o.number, nombre: d.o.nombre, tienda: st.get(d.o.store_id) || '', guia: `${d.o.courier === 'olva' ? 'Olva' : 'Shalom'} ${d.o.guia}`, estado: d.o.guia_estado || d.o.status, at: d.o.status_at || d.o.created_at };
  }
  return { doble, match: seguro ? fmt(top) : null, candidatos: seguro ? [] : [...libres.slice(0, 12), ...sc.filter((x) => x.o.guia).slice(0, 6)].map(fmt) };
}
