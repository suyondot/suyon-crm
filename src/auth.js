// Sesiones, usuarios y permisos por empresa/tienda
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { loadPlan, statusOf, DEFAULT_PLAN } from './billing.js';
import { now, randomToken, sha256hex, hashPassword, safeEqual, fail } from './util.js';

const COOKIE = 'sc_sess';
const SESSION_DAYS = 30;

// «Chrome en Mac», «Safari en iPhone»… para que la persona reconozca sus equipos
export function equipoDe(ua) {
  ua = String(ua || '');
  const so = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'otro equipo';
  const nav = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'navegador';
  return `${nav} en ${so}`;
}
const lugarDe = (c) => {
  const cf = c.req.raw.cf || {};
  return [cf.city, cf.country].filter(Boolean).join(', ').slice(0, 80) || null;
};

export async function createSession(c, userId) {
  const token = randomToken(32);
  const id = await sha256hex(token);
  const exp = now() + SESSION_DAYS * 864e5;
  const ua = (c.req.header('user-agent') || '').slice(0, 200);
  const lugar = lugarDe(c);
  // ¿Ya había entrado antes con este mismo equipo? Si no (y tenía otros), se le avisa por correo
  const { results: prev } = await c.env.DB.prepare('SELECT user_agent FROM sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT 30').bind(userId).all();
  await c.env.DB.prepare('INSERT INTO sessions (id, user_id, expires_at, created_at, user_agent, last_seen, place) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(id, userId, exp, now(), ua, now(), lugar)
    .run();
  if (prev.length && !prev.some((x) => equipoDe(x.user_agent) === equipoDe(ua))) {
    const { avisoNuevoEquipo } = await import('./correo.js');
    const u = await c.env.DB.prepare('SELECT email FROM users WHERE id = ?').bind(userId).first();
    const p = avisoNuevoEquipo(c.env, u, { equipo: equipoDe(ua), lugar }).catch(() => {});
    if (c.executionCtx?.waitUntil) c.executionCtx.waitUntil(p);
  }
  const secure = new URL(c.req.url).protocol === 'https:';
  setCookie(c, COOKIE, token, { httpOnly: true, secure, sameSite: 'Lax', path: '/', maxAge: SESSION_DAYS * 86400 });
  // El resto de este pedido ya cuenta como sesión iniciada
  c.set('user', await c.env.DB.prepare('SELECT id, email, name, is_admin FROM users WHERE id = ?').bind(userId).first());
  c.set('access', undefined);
}

// Fluidez (7 dic): la sesión se recuerda 20 s en memoria para no consultar la base en cada pedido de la app.
// Al salir, cambiar la clave o cerrar equipos se borra de aquí al toque.
const SESS = new Map();
export function olvidarSesiones(userId) {
  for (const [k, v] of SESS) if (!userId || v.user?.id === userId) SESS.delete(k);
}

export async function destroySession(c) {
  const token = getCookie(c, COOKIE);
  olvidarSesiones(c.get('user')?.id);
  if (token) await c.env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(await sha256hex(token)).run();
  deleteCookie(c, COOKIE, { path: '/' });
}

export async function currentUser(c) {
  if (c.get('user') !== undefined) return c.get('user');
  const token = getCookie(c, COOKIE);
  let user = null;
  if (token) {
    const id = await sha256hex(token);
    const hit = SESS.get(id);
    if (hit && now() - hit.t < 20000) {
      c.set('user', hit.user ? { ...hit.user } : null);
      return c.get('user');
    }
    user = await c.env.DB.prepare(
      `SELECT u.id, u.email, u.name, u.is_admin, u.email_ok, u.mis_tiendas, u.orden_tiendas, s.expires_at, s.last_seen FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.id = ? AND s.expires_at > ? AND u.disabled = 0`
    ).bind(id, now()).first();
    // Renueva la sesión si le quedan menos de 15 días; anota el último uso (como mucho una vez por hora)
    if (user && (user.expires_at - now() < 15 * 864e5 || !user.last_seen || now() - user.last_seen > 3600e3)) {
      const p = c.env.DB.prepare('UPDATE sessions SET expires_at = MAX(expires_at, ?), last_seen = ?, place = COALESCE(?, place) WHERE id = ?')
        .bind(user.expires_at - now() < 15 * 864e5 ? now() + SESSION_DAYS * 864e5 : 0, now(), lugarDe(c), id).run().catch(() => {});
      if (c.executionCtx?.waitUntil) c.executionCtx.waitUntil(p);
      else await p;
    }
    if (user) {
      user.sid = id;
      delete user.last_seen;
    }
    SESS.set(id, { t: now(), user: user ? { ...user } : null });
    if (SESS.size > 2000) SESS.clear();
  }
  c.set('user', user);
  return user;
}

export async function requireUser(c) {
  const u = await currentUser(c);
  if (!u) fail(401, 'Tu sesión terminó. Vuelve a entrar.');
  return u;
}

export async function checkPassword(user, password) {
  const { hash } = await hashPassword(password, user.pass_salt);
  return safeEqual(hash, user.pass_hash);
}

// Empresas y tiendas a las que tiene acceso el usuario
export async function loadAccess(c) {
  if (c.get('access')) return c.get('access');
  const user = await requireUser(c);
  const db = c.env.DB;
  // Las dos consultas van a la vez (cada viaje a la base cuesta)
  const [{ results: mem }, { results: storeRows }] = await Promise.all([
    db.prepare(
      `SELECT m.company_id, m.role, m.all_stores, co.name AS company_name, co.plan_status, co.trial_ends_at, co.paid_until, co.ia_saldo, co.ia_key_enc FROM memberships m
       JOIN companies co ON co.id = m.company_id WHERE m.user_id = ? ORDER BY co.id`
    ).bind(user.id).all(),
    db.prepare(
      `SELECT s.id, s.company_id, s.name, s.color, s.phone_display, s.phone_number_id, s.waba_id, s.status, s.verified_name,
              s.read_receipts, s.rev, s.last_webhook_at, s.connect_error, s.token_secret,
              s.timezone, s.country, s.currency, s.language, s.hour12, s.order_cfg, s.shopify_key, s.shopify_secret, s.shopify_last_at, s.canal, s.capi_on, s.capi_dataset, s.capi_last, s.token_enc, s.connected_via, s.autocorrect, s.rubro, s.setup, s.asistente, s.token_exp, s.conv, s.conv_last, s.coex_sync, s.archivos, s.ganancia_cfg, s.ia_ajena, s.reparto
       FROM stores s JOIN memberships m ON m.company_id = s.company_id AND m.user_id = ?
       WHERE m.all_stores = 1 OR m.role = 'dueno'
          OR s.id IN (SELECT store_id FROM member_stores WHERE user_id = ?)
       ORDER BY s.company_id, s.id`
    ).bind(user.id, user.id).all(),
  ]);
  const plan = mem.some((m) => m.plan_status && m.plan_status !== 'free') ? await loadPlan(c.env) : DEFAULT_PLAN;
  const companies = mem.map((m) => {
    const b = statusOf(m, plan);
    return { id: m.company_id, name: m.company_name, role: m.role, plan: { state: b.state, blocked: b.blocked && !user.is_admin, days_left: b.days_left, until: b.until }, ia_conectada: m.plan_status && m.plan_status !== 'free' ? !!m.ia_key_enc : null };
  });
  const blockedCo = new Set(companies.filter((x) => x.plan.blocked).map((x) => x.id));
  let stores = [];
  if (mem.length) {
    const results = storeRows;
    const roleBy = Object.fromEntries(mem.map((m) => [m.company_id, m.role]));
    stores = results.map((s) => ({ ...s, role: roleBy[s.company_id], company_blocked: blockedCo.has(s.company_id) }));
  }
  const access = { user, companies, stores };
  c.set('access', access);
  return access;
}

export async function storeFor(c, storeId, need = 'chats') {
  const { stores } = await loadAccess(c);
  const s = stores.find((x) => x.id === Number(storeId));
  if (!s) fail(404, 'No tienes acceso a esa tienda.');
  if (s.company_blocked) fail(402, PLAN_OVER);
  checkRole(s.role, need);
  return s;
}

const PLAN_OVER = 'Tu prueba gratis o tu plan de Control Total terminó. El dueño puede renovarlo en «Mi plan».';

export async function companyFor(c, companyId, need = 'config', { allowBlocked = false } = {}) {
  const { companies } = await loadAccess(c);
  const co = companies.find((x) => x.id === Number(companyId));
  if (!co) fail(404, 'No tienes acceso a esa empresa.');
  if (co.plan.blocked && !allowBlocked) fail(402, PLAN_OVER);
  // Lo de la empresa (equipo, invitar, tiendas, plan) es solo del dueño; el «dueño de tienda» no entra aquí
  // 'tienda_nueva': crear una tienda también lo puede hacer el «dueño de tienda» (queda asignado a la nueva)
  checkRole(co.role, need === 'config' ? 'owner' : need === 'tienda_nueva' ? 'config' : need);
  return co;
}

export async function chatFor(c, chatId, need = 'chats') {
  const chat = await c.env.DB.prepare('SELECT * FROM chats WHERE id = ?').bind(Number(chatId)).first();
  if (!chat) fail(404, 'Ese chat no existe.');
  const store = await storeFor(c, chat.store_id, need);
  return { chat, store };
}

// Roles: dueno (todo, empresa incluida) · tienda («Dueño de tienda»: todo lo de SUS tiendas, sin empresa/equipo/número)
// · asesora (chats y pedidos) · despacho / despacho_prov (pedidos)
// need: 'owner' = solo dueño · 'config' = configuración de la tienda (dueño o dueño de tienda) · 'chats' · 'any'
function checkRole(role, need) {
  const ok = need === 'any' ? true
    : need === 'owner' ? role === 'dueno'
    : need === 'config' ? role === 'dueno' || role === 'tienda'
    : role === 'dueno' || role === 'asesora' || role === 'tienda';
  if (!ok) fail(403, 'Tu rol no tiene permiso para esto.');
}
