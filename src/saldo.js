// Saldo de la IA (Claude / OpenAI) de las claves del sistema.
// Ni Anthropic ni OpenAI dan el saldo por API: el dueño escribe el saldo que ve en su consola
// y desde ahí se resta lo que el sistema va gastando (mismo precio que cobra el proveedor, sin el 18 %).
import { now, localDay } from './util.js';
import { isOwnStore, gastoPorTienda } from './billetera.js';
import { sendMail, mailReady } from './correo.js';

const KEY = 'ia_saldo';
export const PROVIDERS = { anthropic: 'Claude', openai: 'OpenAI' };

// Suma gasto por proveedor y día (además de ia_usage por tienda)
export async function addSpend(env, provider, cost, tz = 'America/Lima', storeId = null) {
  if (!PROVIDERS[provider] || !(cost > 0)) return;
  // Las tiendas de alumnos pagan su IA con su propia clave de Anthropic: no cuenta en el saldo de Jordan
  if (storeId && !(await isOwnStore(env, storeId).catch(() => true))) return;
  await env.DB.prepare(
    `INSERT INTO ia_spend (provider, day, calls, cost) VALUES (?, ?, 1, ?)
     ON CONFLICT (provider, day) DO UPDATE SET calls = calls + 1, cost = cost + excluded.cost`
  ).bind(provider, localDay(now(), tz), cost).run().catch(() => {});
  if (provider === 'anthropic') await revisarBajo(env).catch(() => {});
}

async function totalSpend(env, provider) {
  const r = await env.DB.prepare('SELECT COALESCE(SUM(cost), 0) AS c FROM ia_spend WHERE provider = ?').bind(provider).first().catch(() => null);
  return Number(r?.c) || 0;
}

async function saveCfg(env, cfg) {
  await env.DB.prepare('INSERT INTO platform_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
    .bind(KEY, JSON.stringify(cfg), now()).run();
  MEM.v = null;
}

async function loadCfg(env) {
  const r = await env.DB.prepare('SELECT value FROM platform_settings WHERE key = ?').bind(KEY).first().catch(() => null);
  try {
    return r ? JSON.parse(r.value) : {};
  } catch {
    return {};
  }
}

export async function loadSaldo(env) {
  const cfg = await loadCfg(env);
  const out = { alerta: Number(cfg.alerta ?? 2), proveedores: [] };
  const day30 = localDay(now() - 30 * 864e5, 'America/Lima');
  for (const [p, name] of Object.entries(PROVIDERS)) {
    const c = cfg[p] || null;
    const key = p === 'openai' ? !!env.OPENAI_API_KEY : !!env.ANTHROPIC_API_KEY;
    const spent = await totalSpend(env, p);
    const r30 = await env.DB.prepare('SELECT COALESCE(SUM(cost), 0) AS c FROM ia_spend WHERE provider = ? AND day >= ?').bind(p, day30).first().catch(() => null);
    const per30 = Number(r30?.c) || 0;
    const saldo = c ? c.base - (spent - c.spent_at) : null;
    out.proveedores.push({
      id: p, name, key, configurado: !!c, saldo, base: c?.base ?? null, desde: c?.at ?? null,
      gastado: c ? spent - c.spent_at : null,
      ultimos_30: per30,
      dias: saldo != null && per30 > 0 ? Math.max(0, Math.floor(saldo / (per30 / 30))) : null,
      bajo: saldo != null && saldo < out.alerta,
    });
  }
  const st = await estadoIA(env, true).catch(() => null);
  out.caido = st?.caido || null;
  out.recargo = st?.recargo || null;
  // Tus tiendas (empresas sin cobro): cuánto gastó cada una en 30 días y si usa tu clave o una propia
  try {
    const t = await gastoPorTienda(env, "JOIN companies co ON co.id = s.company_id WHERE co.plan_status IS NULL OR co.plan_status = 'free'", [], day30);
    out.tiendas = t.map((x) => ({ ...x, propia: !!x.ia_secret && !['ANTHROPIC_API_KEY', 'OPENAI_API_KEY'].includes(x.ia_secret) }));
  } catch {
    out.tiendas = [];
  }
  return out;
}

export async function setSaldo(env, b) {
  const cfg = await loadCfg(env);
  if (b.provider) {
    if (!PROVIDERS[b.provider]) throw Object.assign(new Error('Proveedor desconocido.'), { status: 400 });
    const v = Number(String(b.saldo ?? '').replace(',', '.'));
    if (b.saldo === '' || b.saldo == null) delete cfg[b.provider];
    else if (!Number.isFinite(v) || v < 0 || v > 100000) throw Object.assign(new Error('Escribe el saldo en dólares, por ejemplo 10.50'), { status: 400 });
    else cfg[b.provider] = { base: Math.round(v * 100) / 100, at: now(), spent_at: await totalSpend(env, b.provider) };
  }
  if ('alerta' in b) cfg.alerta = Math.min(Math.max(Number(b.alerta) || 0, 0), 1000);
  // Puso su saldo nuevo: ya no se pide «escribe tu saldo» y la alerta de saldo bajo puede volver a salir
  if (b.provider === 'anthropic') {
    delete cfg.recargo;
    delete cfg.avisado_bajo;
  }
  await saveCfg(env, cfg);
  return loadSaldo(env);
}

/* ---------------- Alerta de saldo de Anthropic (solo Jordan) ----------------
   (14 dic 2026) Se acabó el saldo a las 9:33 p. m. y 134 chats quedaron en «Estamos validando».
   - Si una respuesta del bot con la clave del sistema falla por saldo → «caído»: franja roja para el admin,
     aviso al equipo («avísale al dueño») y correo. El saldo estimado pasa a 0.
   - Si el saldo estimado baja de la alerta (US$2 por defecto) → franja naranja + correo (una vez por recarga).
   - Apenas una respuesta vuelve a salir bien → se quita lo «caído», se reactivan solos los chats trabados
     y se pide escribir el saldo nuevo. */
const MEM = { t: 0, v: null };

export async function estadoIA(env, force = false) {
  if (!force && MEM.v && now() - MEM.t < 60000) return MEM.v;
  const cfg = await loadCfg(env);
  const c = cfg.anthropic;
  const saldo = c ? Math.round((c.base - ((await totalSpend(env, 'anthropic')) - c.spent_at)) * 100) / 100 : null;
  const alerta = Number(cfg.alerta ?? 2);
  const v = { caido: cfg.caido || null, recargo: cfg.recargo || null, saldo, alerta, bajo: saldo != null && saldo < alerta, configurado: !!c, avisado_bajo: !!cfg.avisado_bajo };
  MEM.t = now();
  MEM.v = v;
  return v;
}

async function correoAdmins(env, subject, lines) {
  if (!mailReady(env)) return;
  const { results } = await env.DB.prepare('SELECT email FROM users WHERE is_admin = 1').all().catch(() => ({ results: [] }));
  const html = `<div style="font-family:Arial,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#1f1a1d">
    <h2 style="color:#7A1F35;margin:0 0 12px">Control Total</h2><h3 style="margin:0 0 12px">${subject}</h3>${lines.map((l) => `<p>${l}</p>`).join('')}
    <p><a href="https://console.anthropic.com/settings/billing">Recargar en Anthropic</a></p></div>`;
  for (const u of results) await sendMail(env, { to: u.email, subject, html, text: lines.join('\n') }).catch((e) => console.error('correo saldo', e));
}

// La IA con la clave del sistema dijo «sin saldo»
export async function marcarSinSaldo(env) {
  const cfg = await loadCfg(env);
  if (cfg.caido) return false;
  cfg.caido = { at: now() };
  cfg.anthropic = { base: 0, at: now(), spent_at: await totalSpend(env, 'anthropic') };
  delete cfg.recargo;
  await saveCfg(env, cfg);
  await correoAdmins(env, '🚨 El bot dejó de contestar: Anthropic sin saldo', [
    'Tus tiendas están mandando «Estamos validando tu consulta» porque se acabó el saldo de Anthropic.',
    'Recarga en console.anthropic.com → Settings → Billing. Apenas recargues, Control Total reactiva solo los chats que se quedaron esperando.',
  ]);
  return true;
}

// Una respuesta con la clave del sistema salió bien. Devuelve la hora en que se cayó si recién volvió (para reactivar chats).
export async function marcarRespondio(env) {
  const st = await estadoIA(env);
  if (!st.caido) return null;
  const cfg = await loadCfg(env);
  if (!cfg.caido) {
    MEM.v = null;
    return null;
  }
  const desde = cfg.caido.at;
  delete cfg.caido;
  cfg.recargo = { at: now(), desde };
  delete cfg.avisado_bajo;
  // Ya recargó pero no sabemos cuánto: el saldo queda «sin dato» (si no, el estimado seguiría en 0 y avisaría de más)
  delete cfg.anthropic;
  await saveCfg(env, cfg);
  await correoAdmins(env, '✅ El bot volvió a contestar', [
    'Anthropic ya tiene saldo y el bot volvió a responder. Los chats que quedaron en «Estamos validando» se están reactivando solos.',
    'Entra a Control Total y escribe tu saldo nuevo (🤖 arriba) para que la alerta de saldo bajo te avise a tiempo.',
  ]);
  return desde;
}

// Saldo estimado bajo: un correo por recarga (se revisa como máximo cada 5 min por servidor)
let REV_BAJO = 0;
export async function revisarBajo(env) {
  if (now() - REV_BAJO < 5 * 60000) return;
  REV_BAJO = now();
  const st = await estadoIA(env, true);
  if (st.caido || !st.bajo || st.avisado_bajo) return;
  const cfg = await loadCfg(env);
  if (cfg.avisado_bajo) return;
  cfg.avisado_bajo = now();
  await saveCfg(env, cfg);
  await correoAdmins(env, `⚠️ Al bot le quedan US$${st.saldo.toFixed(2)} en Anthropic`, [
    `Según lo que va gastando, a tu saldo de Anthropic le quedan unos US$${st.saldo.toFixed(2)}. Cuando llegue a 0, el bot deja de contestar.`,
    'Recarga en console.anthropic.com → Settings → Billing y luego escribe el saldo nuevo en Control Total (🤖 arriba).',
  ]);
}
