// Gasto de Meta Ads automático (16 dic 2026, pedido de Jordan): cada noche (7:40 p. m. de Lima) y pasada la medianoche
// se lee el gasto por campaña de todas las cuentas publicitarias conectadas (uno o varios portafolios) y se reparte a
// cada tienda por la palabra clave del producto que va en el nombre de la campaña («testeo short…» → la tienda del short).
// Solo lectura (permiso ads_read). El token va cifrado en companies.meta_ads; nunca en el repo.
import { sealText, openText } from './secret.js';
import { now, localDay, localParts } from './util.js';
import { costosOf } from './api-ganancia.js';
import { cfgOf } from './orders.js';

const TZ = 'America/Lima';
const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const words = (s) => norm(s).split(/[^a-z0-9ñ]+/).filter(Boolean);
// Palabras que no sirven para reconocer un producto
const STOP = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'con', 'y', 'para', 'en', 'mujer', 'dama', 'cuello', 'corte', 'stretch', 'pack', 'promo', 'oficial', 'nuevo', 'nueva', 'pantalon']);

export function cfgDe(co) {
  let c = {};
  try { c = JSON.parse(co?.meta_ads || '{}') || {}; } catch {}
  return { tokens: [], cuentas: {}, ...c };
}
async function guardar(env, companyId, cfg) {
  await env.DB.prepare('UPDATE companies SET meta_ads = ? WHERE id = ?').bind(JSON.stringify(cfg), companyId).run();
}

async function g(env, path, token) {
  const sep = path.includes('?') ? '&' : '?';
  const r = await fetch(`${env.GRAPH_API}/${path}${sep}access_token=${encodeURIComponent(token)}`);
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) {
    const e = j.error || {};
    const msg = e.code === 190 ? 'El token venció o lo borraron: vuelve a pegar uno nuevo.'
      : (e.code === 200 || e.code === 10) && !/insights/.test(path) ? 'Al token le falta el permiso ads_read (leer anuncios).'
      : e.message || `Meta respondió ${r.status}`;
    // (19 dic) se guarda lo que dijo Meta de verdad, para no adivinar
    const err = new Error(`${msg}${e.message && msg !== e.message ? ` [Meta: ${e.message}${e.code ? ` · código ${e.code}` : ''}]` : ''}`);
    err.meta = e;
    throw err;
  }
  return j;
}

async function todas(env, path, token, max = 20) {
  const out = [];
  let p = path;
  for (let i = 0; i < max && p; i++) {
    const j = await g(env, p, token);
    out.push(...(j.data || []));
    const next = j.paging?.next;
    p = next ? next.replace(/^https:\/\/graph\.facebook\.com\/v[\d.]+\//, '').replace(/[?&]access_token=[^&]*/, '') : null;
  }
  return out;
}

// Pegar un token (de un portafolio): se revisa, se guarda cifrado y se traen sus cuentas publicitarias
export async function agregarToken(env, companyId, raw) {
  const token = String(raw || '').trim();
  if (token.length < 30 || /\s/.test(token)) throw new Error('Eso no parece un token de Meta. Cópialo completo.');
  const yo = await g(env, 'me?fields=id,name', token);
  const cuentas = await todas(env, 'me/adaccounts?fields=id,name,currency,account_status&limit=200', token);
  if (!cuentas.length) throw new Error('Ese token no tiene ninguna cuenta publicitaria asignada. En el portafolio, asígnale las cuentas al usuario del sistema y genera el token otra vez.');
  // prueba de lectura real (insights): basta con que UNA cuenta se pueda leer (19 dic: alguna puede estar cerrada)
  let leida = false, ultimo = null;
  for (const a of cuentas.slice(0, 8)) {
    try { await g(env, `${a.id}/insights?fields=spend&date_preset=yesterday`, token); leida = true; break; } catch (e) { ultimo = e; }
  }
  if (!leida && ultimo) throw ultimo;
  const co = await env.DB.prepare('SELECT meta_ads FROM companies WHERE id = ?').bind(companyId).first();
  const cfg = cfgDe(co);
  const id = String(yo.id);
  cfg.tokens = (cfg.tokens || []).filter((t) => t.id !== id);
  cfg.tokens.push({ id, nombre: yo.name || 'Portafolio', enc: await sealText(env, token), hint: `…${token.slice(-4)}`, at: now() });
  for (const a of cuentas) {
    const prev = cfg.cuentas[a.id] || {};
    cfg.cuentas[a.id] = { name: a.name, currency: a.currency, portafolio: a.business?.name || yo.name || '', token: id, off: prev.off || false, activa: a.account_status === 1 };
  }
  cfg.error = null;
  await guardar(env, companyId, cfg);
  return { nombre: yo.name, cuentas: cuentas.length };
}

export async function quitarToken(env, companyId, tokenId) {
  const co = await env.DB.prepare('SELECT meta_ads FROM companies WHERE id = ?').bind(companyId).first();
  const cfg = cfgDe(co);
  cfg.tokens = cfg.tokens.filter((t) => t.id !== String(tokenId));
  for (const [k, v] of Object.entries(cfg.cuentas)) if (v.token === String(tokenId)) delete cfg.cuentas[k];
  await guardar(env, companyId, cfg);
}

// Tiendas a las que se reparte el gasto: las de la empresa y, si está en el grupo de guías (Jordan + Angelo), también
// las de las otras empresas del grupo que no son de terceros (ia_ajena = 0): sus anuncios salen de las mismas cuentas
// publicitarias (19 dic: «short jeens strech» = Short Jean Stretch de Angelo).
async function tiendasDe(env, companyId) {
  let ids = [Number(companyId)];
  try {
    const row = await env.DB.prepare("SELECT value FROM platform_settings WHERE key = 'grupo_guias'").first();
    const g = (JSON.parse(row?.value || '{}').companies || []).map(Number);
    if (g.includes(Number(companyId))) ids = [...new Set([Number(companyId), ...g])];
  } catch {}
  const { results } = await env.DB.prepare(`SELECT * FROM stores WHERE company_id IN (${ids.map(() => '?').join(',')}) ORDER BY id`).bind(...ids).all();
  return results.filter((s) => s.company_id === Number(companyId) || !s.ia_ajena);
}

// ¿El gasto de Meta de esta tienda se carga solo? (su empresa o una del grupo de guías conectó un token)
export async function metaAutoPara(env, st) {
  const { results } = await env.DB.prepare("SELECT id FROM companies WHERE meta_ads LIKE '%\"enc\"%'").all();
  for (const co of results) {
    if (co.id === st.company_id) return true;
    const ts = await tiendasDe(env, co.id);
    if (ts.some((x) => x.id === st.id)) return true;
  }
  return false;
}

// ad_id → tienda: la tienda donde más clientas escribieron desde ese anuncio (solo tiendas de la lista)
async function tiendasPorAnuncio(env, stores, ids) {
  const out = new Map();
  const ok = new Set(stores.map((s) => s.id));
  const uniq = [...new Set(ids.filter(Boolean))];
  for (let i = 0; i < uniq.length; i += 90) {
    const part = uniq.slice(i, i + 90);
    const { results } = await env.DB.prepare(`SELECT ad_id, store_id, COUNT(*) AS n FROM chats WHERE ad_id IN (${part.map(() => '?').join(',')}) GROUP BY ad_id, store_id`).bind(...part).all();
    const best = new Map();
    for (const r of results) {
      if (!ok.has(r.store_id)) continue;
      const b = best.get(r.ad_id);
      if (!b || r.n > b.n) best.set(r.ad_id, { sid: r.store_id, n: r.n });
    }
    for (const [ad, b] of best) out.set(String(ad), b.sid);
  }
  return out;
}

// Palabras clave de cada tienda: las que puso el dueño o, si no, las del nombre de su producto
// (sin las que comparte con otra tienda; si dos venden el mismo producto, gana la que vende por mensajes)
export function palabrasDe(stores) {
  const prod = new Map(stores.map((s) => [s.id, words(cfgOf(s).producto || '').filter((w) => w.length >= 3 && !STOP.has(w))]));
  const cuenta = new Map();
  for (const ws of prod.values()) for (const w of new Set(ws)) cuenta.set(w, (cuenta.get(w) || 0) + 1);
  const out = new Map();
  for (const s of stores) {
    const propias = costosOf(s).palabras;
    if (typeof propias === 'string' && propias.trim()) {
      out.set(s.id, { palabras: propias.split(',').map((x) => x.trim()).filter(Boolean), auto: false });
      continue;
    }
    if (s.ia_ajena) { out.set(s.id, { palabras: [], auto: true }); continue; }
    const ws = prod.get(s.id) || [];
    let solas = ws.filter((w) => cuenta.get(w) === 1);
    if (!solas.length && ws.length) {
      // mismo producto en dos tiendas: lo toma la de mensajes (las campañas de WhatsApp); la de Shopify queda sin palabra
      const iguales = stores.filter((x) => x.id !== s.id && (prod.get(x.id) || []).join(' ') === ws.join(' '));
      if (s.canal !== 'shopify' && !iguales.some((x) => x.canal !== 'shopify' && x.id < s.id)) solas = ws;
    }
    out.set(s.id, { palabras: solas.length ? [solas.join(' ')] : [], auto: true });
  }
  return out;
}

const parecida = (a, b) => {
  if (a === b) return true;
  const sa = a.replace(/s$/, ''), sb = b.replace(/s$/, '');
  if (sa === sb) return true;
  if (Math.min(a.length, b.length) < 5) return false;
  // una letra de diferencia («leggins» = «leggings», «sirene» = «sirena»)
  const [x, y] = a.length <= b.length ? [sa, sb] : [sb, sa];
  if (y.length - x.length > 1) return false;
  let i = 0, j = 0, d = 0;
  while (i < x.length && j < y.length) {
    if (x[i] === y[j]) { i++; j++; continue; }
    if (++d > 1) return false;
    if (x.length === y.length) { i++; j++; } else j++;
  }
  return d + (y.length - j) + (x.length - i) <= 1;
};
// ¿A qué tienda va esta campaña? La que más palabras clave tenga en el nombre; empate = ninguna
export function tiendaDeCampana(nombre, palabras) {
  const ws = words(nombre);
  let best = null, top = 0, empate = false;
  for (const [sid, { palabras: ps }] of palabras) {
    let n = 0;
    for (const p of ps) {
      const pw = words(p);
      if (pw.length && pw.every((w) => ws.some((x) => parecida(x, w)))) n = Math.max(n, pw.length);
    }
    if (!n) continue;
    if (n > top) { top = n; best = sid; empate = false; } else if (n === top) empate = true;
  }
  return empate ? null : best;
}

// Lee el gasto de esos días y lo deja en ad_spend (Meta, automático) de cada tienda de la empresa
export async function syncEmpresa(env, companyId, dias) {
  const co = await env.DB.prepare('SELECT id, meta_ads FROM companies WHERE id = ?').bind(companyId).first();
  const cfg = cfgDe(co);
  if (!cfg.tokens?.length) return { ok: false, error: 'Sin conectar' };
  const stores = await tiendasDe(env, companyId);
  const pal = palabrasDe(stores);
  const desde = dias[0], hasta = dias[dias.length - 1];
  const suma = new Map(); // `${sid}|${day}` → { soles, usd }
  const sin = [];
  const errores = [];
  let campanas = 0;
  for (const t of cfg.tokens) {
    let token;
    try { token = await openText(env, t.enc); } catch { errores.push(`${t.nombre}: no pude abrir el token`); continue; }
    for (const [act, a] of Object.entries(cfg.cuentas)) {
      if (a.token !== t.id || a.off) continue;
      let filas;
      try {
        // (19 dic, idea de Jordan) por ANUNCIO: cada anuncio de clic a WhatsApp manda a un número = una tienda; las
        // clientas que escriben desde él dejan su ad_id en el chat. Así no depende del nombre de la campaña.
        filas = await todas(env, `${act}/insights?level=ad&fields=campaign_id,campaign_name,ad_id,spend&time_increment=1&limit=500&time_range=${encodeURIComponent(JSON.stringify({ since: desde, until: hasta }))}`, token, 20);
      } catch (e) { errores.push(`${a.name}: ${e.message}`); continue; }
      filas = filas.filter((f) => Number(f.spend) > 0);
      const porAnuncio = await tiendasPorAnuncio(env, stores, filas.map((f) => String(f.ad_id)));
      // si un anuncio todavía no tiene chats, vale la tienda de los otros anuncios de su campaña
      const porCampana = new Map();
      for (const f of filas) {
        const sid = porAnuncio.get(String(f.ad_id));
        if (!sid) continue;
        const m = porCampana.get(f.campaign_id) || new Map();
        m.set(sid, (m.get(sid) || 0) + 1);
        porCampana.set(f.campaign_id, m);
      }
      const campanaDe = (cid) => {
        const m = porCampana.get(cid);
        if (!m) return null;
        const top = [...m.entries()].sort((x, y) => y[1] - x[1]);
        return top.length === 1 || top[0][1] > top[1][1] ? top[0][0] : null;
      };
      const vistas = new Set();
      for (const f of filas) {
        const gasto = Number(f.spend) || 0;
        if (!gasto) continue;
        if (!vistas.has(`${f.campaign_id}|${f.date_start}`)) { vistas.add(`${f.campaign_id}|${f.date_start}`); campanas++; }
        const sid = porAnuncio.get(String(f.ad_id)) || campanaDe(f.campaign_id) || tiendaDeCampana(f.campaign_name, pal);
        if (!sid) {
          const prev = sin.find((x) => x.day === f.date_start && x.campana === f.campaign_name && x.cuenta === a.name);
          if (prev) prev.gasto = Math.round((prev.gasto + gasto) * 100) / 100;
          else sin.push({ day: f.date_start, campana: f.campaign_name, cuenta: a.name, gasto, moneda: a.currency });
          continue;
        }
        const st = stores.find((s) => s.id === sid);
        const tc = Number(costosOf(st).tc) || 3.8;
        const k = `${sid}|${f.date_start}`;
        const cur = suma.get(k) || { soles: 0, orig: 0, usd: false, pen: false };
        const enSoles = a.currency === 'USD' ? gasto * tc : gasto;
        cur.soles += enSoles;
        cur.orig += gasto;
        if (a.currency === 'USD') cur.usd = true; else cur.pen = true;
        suma.set(k, cur);
      }
    }
  }
  // Escribe (reemplaza lo automático de esos días; lo que anotaste a mano en tiendas sin campañas se respeta)
  const stmts = [];
  const r2 = (n) => Math.round(n * 100) / 100;
  for (const s of stores) {
    if (!(pal.get(s.id)?.palabras || []).length) continue;
    for (const day of dias) {
      const v = suma.get(`${s.id}|${day}`);
      if (!v) {
        stmts.push(env.DB.prepare("DELETE FROM ad_spend WHERE store_id = ? AND day = ? AND platform = 'meta' AND producto = '' AND user_id IS NULL").bind(s.id, day));
        continue;
      }
      stmts.push(env.DB.prepare(
        `INSERT INTO ad_spend (store_id, day, platform, producto, amount, moneda, original, user_id, updated_at) VALUES (?, ?, 'meta', '', ?, ?, ?, NULL, ?)
         ON CONFLICT (store_id, day, platform, producto) DO UPDATE SET amount = excluded.amount, moneda = excluded.moneda, original = excluded.original, user_id = NULL, updated_at = excluded.updated_at`
      ).bind(s.id, day, r2(v.soles), v.usd && !v.pen ? 'USD' : 'PEN', r2(v.usd && !v.pen ? v.orig : v.soles), now()));
    }
  }
  for (let i = 0; i < stmts.length; i += 50) await env.DB.batch(stmts.slice(i, i + 50));
  const fresh = cfgDe(await env.DB.prepare('SELECT meta_ads FROM companies WHERE id = ?').bind(companyId).first());
  fresh.last = now();
  fresh.last_dias = dias;
  fresh.campanas = campanas;
  fresh.sin_tienda = sin.sort((a, b) => b.gasto - a.gasto).slice(0, 40);
  fresh.error = errores.length ? errores.join(' · ').slice(0, 600) : null;
  await guardar(env, companyId, fresh);
  return { ok: !errores.length, campanas, sin_tienda: fresh.sin_tienda.length, error: fresh.error };
}

// Cron: a las 7:40 p. m. de Lima (hoy y ayer) y a las 12:20 a. m. (cierra el día de ayer). Si el cron se atrasa,
// corre igual dentro de la hora siguiente (una vez por turno: cfg.turno).
export async function metaAdsCron(env, t = now()) {
  const p = localParts(t, TZ);
  const noche = p.h === 19 && p.m >= 40 || p.h === 20;
  const madrugada = p.h === 0 && p.m >= 20 || p.h === 1;
  if (!noche && !madrugada) return;
  const hoy = localDay(t, TZ);
  const ayer = localDay(t - 86400e3, TZ);
  const turno = `${hoy}-${noche ? 'noche' : 'madrugada'}`;
  const dias = noche ? [ayer, hoy] : [ayer];
  const { results } = await env.DB.prepare("SELECT id, meta_ads FROM companies WHERE meta_ads LIKE '%\"enc\"%'").all();
  for (const c of results) {
    const cfg = cfgDe(c);
    if (cfg.turno === turno) continue;
    cfg.turno = turno;
    await guardar(env, c.id, cfg);
    await syncEmpresa(env, c.id, dias).catch((e) => console.error('meta ads', c.id, e));
  }
}

// Lo que ve el dueño en la pantalla
export async function infoMetaAds(env, companyId) {
  const co = await env.DB.prepare('SELECT meta_ads FROM companies WHERE id = ?').bind(companyId).first();
  const cfg = cfgDe(co);
  const stores = await tiendasDe(env, companyId);
  const pal = palabrasDe(stores);
  return {
    conectado: !!cfg.tokens?.length,
    tokens: (cfg.tokens || []).map((t) => ({ id: t.id, nombre: t.nombre, hint: t.hint, at: t.at })),
    cuentas: Object.entries(cfg.cuentas || {}).map(([id, a]) => ({ id, name: a.name, currency: a.currency, portafolio: a.portafolio, off: !!a.off, activa: a.activa !== false })),
    tiendas: stores.map((s) => ({ id: s.id, name: s.name, producto: cfgOf(s).producto || '', palabras: (pal.get(s.id)?.palabras || []).join(', '), auto: pal.get(s.id)?.auto !== false })),
    last: cfg.last || null, last_dias: cfg.last_dias || [], campanas: cfg.campanas || 0, sin_tienda: cfg.sin_tienda || [], error: cfg.error || null,
  };
}

export async function ajustesMetaAds(env, companyId, b) {
  const co = await env.DB.prepare('SELECT meta_ads FROM companies WHERE id = ?').bind(companyId).first();
  const cfg = cfgDe(co);
  if (b.cuentas && typeof b.cuentas === 'object') for (const [id, on] of Object.entries(b.cuentas)) if (cfg.cuentas[id]) cfg.cuentas[id].off = !on;
  await guardar(env, companyId, cfg);
  if (b.palabras && typeof b.palabras === 'object') {
    for (const [sid, txt] of Object.entries(b.palabras)) {
      const st = (await tiendasDe(env, companyId)).find((x) => x.id === Number(sid));
      if (!st) continue;
      const cur = costosOf(st);
      cur.palabras = String(txt || '').slice(0, 200);
      await env.DB.prepare('UPDATE stores SET ganancia_cfg = ? WHERE id = ?').bind(JSON.stringify(cur), st.id).run();
    }
  }
}
