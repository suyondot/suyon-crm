// Billetera de IA para alumnos: cada empresa (que no es de Jordan) tiene un saldo en soles.
// La IA usa las claves del sistema; lo que cuesta cada respuesta (precio del proveedor + 18 % de impuesto)
// se pasa a soles con el tipo de cambio y se le suma el margen de Jordan. Sin saldo, la IA no responde.
import { now } from './util.js';
import { sealText, openText } from './secret.js';

const KEY = 'billetera';
export const DEFAULT_WALLET = { margen: 30, tc: 3.8, regalo: 5, aviso: 3, minimo: 10 };

export async function loadWallet(env) {
  const r = await env.DB.prepare('SELECT value FROM platform_settings WHERE key = ?').bind(KEY).first().catch(() => null);
  let v = {};
  try {
    v = JSON.parse(r?.value || '{}') || {};
  } catch {}
  return { ...DEFAULT_WALLET, ...v };
}

export async function saveWallet(env, b = {}) {
  const cur = await loadWallet(env);
  const num = (x, lo, hi, d) => {
    const n = Number(String(x ?? '').replace(',', '.'));
    return Number.isFinite(n) ? Math.min(Math.max(n, lo), hi) : d;
  };
  const next = {
    margen: num(b.margen ?? cur.margen, 0, 500, cur.margen),
    tc: num(b.tc ?? cur.tc, 1, 10, cur.tc),
    regalo: num(b.regalo ?? cur.regalo, 0, 200, cur.regalo),
    aviso: num(b.aviso ?? cur.aviso, 0, 500, cur.aviso),
    minimo: num(b.minimo ?? cur.minimo, 1, 1000, cur.minimo),
  };
  await env.DB.prepare('INSERT INTO platform_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
    .bind(KEY, JSON.stringify(next), now()).run();
  return next;
}

// Cuánto se le cobra al alumno (en soles) por un costo del proveedor (US$, sin impuesto)
export const toSoles = (usd, w) => Math.round(usd * 1.18 * w.tc * (1 + w.margen / 100) * 10000) / 10000;

async function companyOf(env, storeId) {
  return env.DB.prepare('SELECT co.id, co.plan_status, co.ia_saldo, co.ia_key_enc, s.ia_ajena, b.ia_secret FROM stores s JOIN companies co ON co.id = s.company_id LEFT JOIN bot_settings b ON b.store_id = s.id WHERE s.id = ?').bind(storeId).first().catch(() => null);
}

const own = (co) => !co || !co.plan_status || co.plan_status === 'free'; // las empresas de Jordan usan las claves del sistema

// ¿Es una tienda de Jordan? (empresa sin cobro). Las de alumnos NUNCA usan las claves ni el saldo de Jordan.
export async function isOwnStore(env, storeId) {
  return own(await companyOf(env, storeId));
}

// ¿Puede esta tienda usar la IA ahora? Las de Jordan siempre; las de alumnos solo con su propia clave de Anthropic
// (desde el 4 dic 2026 cada alumno conecta su cuenta de Anthropic y paga su IA allá: ya no hay billetera).
export async function iaAllowed(env, storeId) {
  const co = await companyOf(env, storeId);
  if (own(co)) {
    if (co?.ia_ajena && (!co.ia_secret || ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY'].includes(co.ia_secret))) return { ok: false, own: true, ajena: true };
    return { ok: true, own: true };
  }
  return { ok: !!co.ia_key_enc, own: false, propia: true, company_id: co.id };
}

// Clave de Anthropic para esta tienda: la del sistema (tiendas de Jordan) o la del alumno (cifrada en la base).
// Nunca devuelve la del sistema para un alumno.
const keyCache = new Map();
export async function anthropicKeyFor(env, storeId) {
  const co = await companyOf(env, storeId);
  if (own(co)) {
    // Tienda de otra persona (dueño de tienda): su propia clave o nada, nunca la de Jordan
    if (co?.ia_ajena) return co.ia_secret && !['ANTHROPIC_API_KEY', 'OPENAI_API_KEY'].includes(co.ia_secret) ? env[co.ia_secret] || null : null;
    return env.ANTHROPIC_API_KEY || null;
  }
  if (!co.ia_key_enc) return null;
  if (!keyCache.has(co.ia_key_enc)) keyCache.set(co.ia_key_enc, await openText(env, co.ia_key_enc).catch(() => null));
  return keyCache.get(co.ia_key_enc);
}

// La IA de los alumnos se paga en su propia cuenta de Anthropic: aquí ya no se descuenta nada.
export async function chargeIA() {}

// Prueba una clave de Anthropic con una respuesta de 1 token. Devuelve null si sirve o el motivo en español.
export async function testAnthropicKey(env, key) {
  let res;
  let data = null;
  try {
    res = await fetch((env.ANTHROPIC_API || 'https://api.anthropic.com') + '/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'claude-haiku-5-5', max_tokens: 1, messages: [{ role: 'user', content: 'Hola' }] }),
    });
    data = await res.json().catch(() => null);
  } catch {
    return 'No pudimos comunicarnos con Anthropic. Prueba de nuevo en un minuto.';
  }
  if (res.ok) return null;
  const msg = String(data?.error?.message || '');
  if (res.status === 401 || /invalid x-api-key|authentication/i.test(msg)) return 'Esa clave no funciona. Revisa que la copiaste completa (empieza con sk-ant-) o crea una nueva.';
  if (/credit balance|billing|purchase credits/i.test(msg)) return 'Tu clave está bien, pero tu cuenta de Anthropic no tiene saldo. Recarga desde US$5 en console.anthropic.com → Settings → Billing y vuelve a tocar «Conectar».';
  if (res.status === 403) return 'Anthropic no deja usar esa clave (permiso denegado). Revisa tu cuenta en console.anthropic.com.';
  if (res.status === 429 || res.status >= 500) return null; // saturada: la clave igual es válida
  return `Anthropic respondió: ${msg || res.status}`;
}

export async function saveCompanyKey(env, companyId, key) {
  const k = String(key || '').trim();
  if (!/^sk-ant-[A-Za-z0-9_\-]{20,}$/.test(k)) throw Object.assign(new Error('Pega la clave completa de Anthropic: empieza con «sk-ant-».'), { status: 400 });
  const bad = await testAnthropicKey(env, k);
  if (bad) throw Object.assign(new Error(bad), { status: 400 });
  const hint = `${k.slice(0, 10)}…${k.slice(-4)}`;
  await env.DB.prepare('UPDATE companies SET ia_key_enc = ?, ia_key_hint = ?, ia_key_at = ? WHERE id = ?').bind(await sealText(env, k), hint, now(), companyId).run();
  return { conectada: true, hint, at: now() };
}

export async function removeCompanyKey(env, companyId) {
  await env.DB.prepare('UPDATE companies SET ia_key_enc = NULL, ia_key_hint = NULL, ia_key_at = NULL WHERE id = ?').bind(companyId).run();
}

// Estado de la IA del alumno (lo que ven el asistente, IA Suyon y Mi plan)
export async function iaInfoOf(env, companyId) {
  const co = await env.DB.prepare('SELECT id, plan_status, ia_key_hint, ia_key_at, ia_key_enc FROM companies WHERE id = ?').bind(companyId).first();
  if (own(co)) return null;
  const since = new Date(now() - 30 * 864e5).toISOString().slice(0, 10);
  const u = await env.DB.prepare(
    `SELECT COALESCE(SUM(u.cost), 0) AS usd, COALESCE(SUM(u.calls), 0) AS calls FROM ia_usage u JOIN stores s ON s.id = u.store_id WHERE s.company_id = ? AND u.day >= ?`
  ).bind(co.id, since).first();
  // Una sola clave para todas sus tiendas, pero el gasto se ve por cada tienda
  const tiendas = await gastoPorTienda(env, 'WHERE s.company_id = ?', [co.id], since);
  return { propia: true, company_id: co.id, conectada: !!co.ia_key_enc, hint: co.ia_key_hint || null, at: co.ia_key_at || null, usd_30: Math.round((Number(u?.usd) || 0) * 1.18 * 1000) / 1000, respuestas_30: Number(u?.calls) || 0, tiendas };
}

// Gasto de IA de los últimos 30 días por tienda (US$ con el 18 % de IGV que cobra Anthropic)
export async function gastoPorTienda(env, where, binds, since) {
  const { results } = await env.DB.prepare(
    `SELECT s.id, s.name, s.company_id, b.ia_secret, COALESCE(SUM(u.cost), 0) AS usd, COALESCE(SUM(u.calls), 0) AS calls
     FROM stores s LEFT JOIN ia_usage u ON u.store_id = s.id AND u.day >= ? LEFT JOIN bot_settings b ON b.store_id = s.id
     ${where} GROUP BY s.id ORDER BY usd DESC, s.id`
  ).bind(since, ...binds).all();
  return results.map((r) => ({ id: r.id, name: r.name, company_id: r.company_id, ia_secret: r.ia_secret || null, usd_30: Math.round((Number(r.usd) || 0) * 1.18 * 1000) / 1000, respuestas_30: Number(r.calls) || 0 }));
}

export async function addRecarga(env, companyId, { amount, method, note, userId }) {
  const a = Math.round((Number(amount) || 0) * 100) / 100;
  if (!a) throw Object.assign(new Error('Escribe el monto de la recarga.'), { status: 400 });
  await env.DB.batch([
    env.DB.prepare('INSERT INTO ia_recargas (company_id, amount, method, note, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(companyId, a, String(method || 'yape').slice(0, 30), note ? String(note).slice(0, 200) : null, userId || null, now()),
    env.DB.prepare('UPDATE companies SET ia_saldo = ia_saldo + ? WHERE id = ?').bind(a, companyId),
  ]);
}

// Lo que ve el alumno en «Mi plan»
export async function walletOf(env, companyId) {
  const w = await loadWallet(env);
  const co = await env.DB.prepare('SELECT ia_saldo, ia_gastado, plan_status FROM companies WHERE id = ?').bind(companyId).first();
  const since = now() - 30 * 864e5;
  const { results: rec } = await env.DB.prepare('SELECT amount, method, created_at FROM ia_recargas WHERE company_id = ? ORDER BY id DESC LIMIT 10').bind(companyId).all();
  const u = await env.DB.prepare(
    `SELECT COALESCE(SUM(u.cost), 0) AS usd, COALESCE(SUM(u.calls), 0) AS calls FROM ia_usage u JOIN stores s ON s.id = u.store_id
     WHERE s.company_id = ? AND u.day >= ?`
  ).bind(companyId, new Date(since).toISOString().slice(0, 10)).first();
  const g30 = toSoles(Number(u?.usd) || 0, w);
  const saldo = Math.round((Number(co?.ia_saldo) || 0) * 100) / 100;
  return {
    usa: !own(co),
    saldo,
    gastado_30: Math.round(g30 * 100) / 100,
    respuestas_30: Number(u?.calls) || 0,
    dias: g30 > 0 ? Math.max(0, Math.floor(saldo / (g30 / 30))) : null,
    bajo: saldo <= w.aviso,
    minimo: w.minimo,
    recargas: rec,
  };
}
