// API de la app web
import productividadApi, { anotarLuego } from './productividad.js';
import { marcarResolver, resolver, quitarAvisoVenta } from './resolver.js';
import { autoCapi, capiStep } from './capi.js';
import { Hono } from 'hono';
import {
  now, fail, randomToken, sha256hex, hashPassword, safeEqual, cleanEmail, validEmail, clip,
  ROLES, DEFAULT_LABELS, LABEL_COLORS, RUBROS, insertStore, HttpError, windowOpen, GENERAL, localDay,
} from './util.js';
import { createSession, destroySession, currentUser, requireUser, checkPassword, loadAccess, storeFor, companyFor, chatFor, equipoDe, olvidarSesiones } from './auth.js';
import { sendText, uploadMedia, sendMediaById, listTemplates, sendTemplateFull, markRead, getPhoneInfo, subscribeApp, findWaba, tokenInfo, probeFields, registerNumber, nameInfo, kindForMime, SEND_RULES, getProfile, setProfile, setProfilePhoto, VERTICALS } from './whatsapp.js';
import { preview, mediaKey, fetchMediaToR2 } from './webhook.js';
import botApi, { pauseForHuman, pendingCounts } from './api-bot.js';
import { quitarPendientes, removeLabel } from './bot.js';
import { pedidoAlAgendar, mensajeAlAgendar, pedidoDesdeFormulario } from './agendar.js';
import { revisarProvincia, guardarDatosProv, buscarOlva } from './revisar-prov.js';
import { revisarAgendar, guardarPrendas } from './revisar-agendar.js';
import { pedirSedeSiFalta } from './provincia.js';
import { retryAutoTemplate } from './automations.js';
import pagosApi from './api-pagos.js';
import gastoApi from './api-gasto.js';
import reportesApi from './api-reportes.js';
import gananciaApi from './api-ganancia.js';
import pedidosApi from './api-pedidos.js';
import billingApi from './api-billing.js';
import enviosApi from './api-envios.js';
import asistenteApi from './api-asistente.js';
import carritosApi from './api-carritos.js';
import respuestasApi, { tplShape } from './api-respuestas.js';
import { fixSpelling, ponerEmojis } from './ortografia.js';
import { loadSaldo, estadoIA } from './saldo.js';
import { loadPlan } from './billing.js';
import { mailReady, sendCode, checkCode, sendReset, sendInvite } from './correo.js';
import { signupInfo, connectSignup, coexSync, parseCoex } from './signup.js';
import { cfgEfectivo, claveDelDia } from './crearguias.js';
import { provVigente, PROV_DESDE, claveEntregada, clavePendienteSql, pideClaveAtSql } from './cobranza.js';
import { addEvent } from './orders.js';
import { guiaDeChat, cambiarClave, iniciarGestion, confirmarGestion, estadoGestion } from './autogestion.js';
import { shpInstanceFor } from './shalompro.js';

const api = new Hono();
const H24 = 24 * 3600e3;

const body = async (c) => {
  try {
    return await c.req.json();
  } catch {
    return {};
  }
};
const txt = (v, max = 200) => clip(String(v ?? '').trim(), max);
const ids = (arr) => (Array.isArray(arr) ? arr.map(Number).filter((n) => Number.isInteger(n) && n > 0) : []);
const bump = (env, storeId) => env.DB.prepare('UPDATE stores SET rev = rev + 1 WHERE id = ?').bind(storeId).run();
const inList = (n) => Array(n).fill('?').join(',');

function checkPasswordRules(p) {
  if (String(p || '').length < 8) fail(400, 'La contraseña debe tener al menos 8 caracteres.');
}

function publicStore(s) {
  const out = {
    id: s.id, company_id: s.company_id, name: s.name, color: s.color, phone_display: s.phone_display,
    status: s.status, verified_name: s.verified_name, role: s.role, rev: s.rev,
    timezone: s.timezone, country: s.country, currency: s.currency, language: s.language, hour12: s.hour12, autocorrect: s.autocorrect ?? 1, canal: s.canal || 'mensajes', rubro: s.rubro || 'ropa', setup: s.setup || 0, connected_via: s.connected_via || null, ia_ajena: s.ia_ajena ? 1 : 0,
  };
  if (s.role === 'dueno') {
    Object.assign(out, {
      phone_number_id: s.phone_number_id, waba_id: s.waba_id, token_secret: s.token_secret,
      read_receipts: s.read_receipts, last_webhook_at: s.last_webhook_at, connect_error: s.connect_error, token_exp: s.token_enc ? s.token_exp || null : null,
      coex_sync: s.connected_via === 'coexistencia' ? parseCoex(s.coex_sync) : null,
    });
  } else if (s.role === 'tienda') {
    // El dueño de tienda conecta su número con su propio Facebook: ve el estado, sin identificadores
    Object.assign(out, {
      read_receipts: s.read_receipts, connect_error: s.connect_error, token_exp: s.token_enc ? s.token_exp || null : null,
      coex_sync: s.connected_via === 'coexistencia' ? parseCoex(s.coex_sync) : null,
      numero_propio: !!s.token_enc, tiene_numero: !!s.phone_number_id,
    });
  }
  return out;
}

async function mePayload(c) {
  const a = await loadAccess(c);
  const [demosRow, iaSaldo, plan] = await Promise.all([
    a.user.is_admin ? c.env.DB.prepare("SELECT COUNT(*) AS n FROM demos WHERE status = 'nueva' AND starts_at > ?").bind(Date.now()).first().catch(() => null) : null,
    a.user.is_admin ? loadSaldo(c.env).catch(() => null) : null,
    loadPlan(c.env).catch(() => null),
  ]);
  const demos = demosRow?.n || 0;
  const soporte = plan?.contact || null;
  return {
    user: { id: a.user.id, name: a.user.name, email: a.user.email, is_admin: !!a.user.is_admin, email_ok: a.user.email_ok !== 0, mis_tiendas: (() => { try { const x = JSON.parse(a.user.mis_tiendas || 'null'); return Array.isArray(x) ? x : null; } catch { return null; } })(), orden_tiendas: (() => { try { const x = JSON.parse(a.user.orden_tiendas || 'null'); return Array.isArray(x) ? x : null; } catch { return null; } })() },
    demos_nuevas: demos,
    ia_saldo: iaSaldo,
    soporte,
    companies: a.companies,
    stores: a.stores.map(publicStore),
    roles: ROLES,
    general: GENERAL,
  };
}

/* ---------------- Entrada, cuenta y sesión ---------------- */

api.get('/state', async (c) => {
  const any = await c.env.DB.prepare('SELECT id FROM users LIMIT 1').first();
  if (!any) return c.json({ setup: true, code_set: !!c.env.SETUP_CODE });
  const u = await currentUser(c);
  if (!u) {
    const p = await loadPlan(c.env);
    return c.json({ login: true, signup_open: !!p.signup_open, trial_days: p.trial_days, soporte: p.contact || null, correo: mailReady(c.env) });
  }
  return c.json(await mePayload(c));
});

/* ---------- Correo: confirmar el correo y «olvidé mi contraseña» ---------- */
api.post('/correo/codigo', async (c) => {
  const u = await requireUser(c);
  if (!mailReady(c.env)) fail(400, 'El correo no está configurado.');
  const full = await c.env.DB.prepare('SELECT id, email, name, email_code_at FROM users WHERE id = ?').bind(u.id).first();
  try {
    await sendCode(c.env, full);
  } catch (e) {
    if (e instanceof HttpError) throw e;
    fail(502, e.message);
  }
  return c.json({ ok: true });
});
api.post('/correo/verificar', async (c) => {
  const u = await requireUser(c);
  await checkCode(c.env, u.id, (await body(c)).code);
  c.set('access', undefined);
  return c.json(await mePayload(c));
});
api.post('/correo/clave', async (c) => {
  if (!mailReady(c.env)) fail(400, 'Pide tu enlace por WhatsApp.');
  const origin = String(c.env.PUBLIC_URL || new URL(c.req.url).origin).replace(/\/+$/, '');
  try {
    await sendReset(c.env, origin, (await body(c)).email);
  } catch (e) {
    console.error('correo', e);
  }
  return c.json({ ok: true });
});

// Primera cuenta (dueño y administrador). Solo funciona si no hay usuarios.
api.post('/setup', async (c) => {
  const b = await body(c);
  if (!c.env.SETUP_CODE) fail(400, 'Primero pon la clave de inicio (SETUP_CODE) como secreto en Cloudflare.');
  if (!safeEqual(String(b.code || '').trim(), c.env.SETUP_CODE)) fail(403, 'La clave de inicio no coincide.');
  const any = await c.env.DB.prepare('SELECT id FROM users LIMIT 1').first();
  if (any) fail(409, 'El sistema ya tiene cuenta de dueño. Entra con tu correo.');
  const email = cleanEmail(b.email);
  if (!validEmail(email)) fail(400, 'Escribe un correo válido.');
  checkPasswordRules(b.password);
  const name = txt(b.name, 60) || 'Dueño';
  const company = txt(b.company, 60) || 'Mi empresa';
  const { hash, salt } = await hashPassword(b.password);
  const t = now();
  const u = await c.env.DB.prepare('INSERT INTO users (email, name, pass_hash, pass_salt, is_admin, created_at) VALUES (?, ?, ?, ?, 1, ?)')
    .bind(email, name, hash, salt, t).run();
  const userId = u.meta.last_row_id;
  const co = await c.env.DB.prepare('INSERT INTO companies (name, created_at) VALUES (?, ?)').bind(company, t).run();
  await c.env.DB.prepare("INSERT INTO memberships (user_id, company_id, role, all_stores, created_at) VALUES (?, ?, 'dueno', 1, ?)")
    .bind(userId, co.meta.last_row_id, t).run();
  await createSession(c, userId);
  return c.json(await mePayload(c));
});

api.post('/login', async (c) => {
  const b = await body(c);
  const email = cleanEmail(b.email);
  const user = await c.env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(email).first();
  const bad = () => fail(401, 'Correo o contraseña incorrectos.');
  if (!user || user.disabled) {
    await hashPassword(String(b.password || ''), 'AAAAAAAAAAAAAAAAAAAAAA=='); // mismo tiempo de respuesta
    bad();
  }
  if (user.locked_until && user.locked_until > now()) fail(429, 'Demasiados intentos. Espera 15 minutos o pide al dueño un enlace para cambiar tu contraseña.');
  if (!(await checkPassword(user, String(b.password || '')))) {
    const n = user.failed_logins + 1;
    await c.env.DB.prepare('UPDATE users SET failed_logins = ?, locked_until = ? WHERE id = ?')
      .bind(n >= 8 ? 0 : n, n >= 8 ? now() + 15 * 60e3 : null, user.id).run();
    bad();
  }
  await c.env.DB.prepare('UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = ?').bind(user.id).run();
  await createSession(c, user.id);
  return c.json(await mePayload(c));
});

api.post('/logout', async (c) => {
  await destroySession(c);
  return c.json({ ok: true });
});

// Recuperar la cuenta del administrador con la clave de inicio
api.post('/recover', async (c) => {
  const b = await body(c);
  if (!c.env.SETUP_CODE || !safeEqual(String(b.code || '').trim(), c.env.SETUP_CODE)) fail(403, 'La clave de inicio no coincide.');
  checkPasswordRules(b.password);
  const user = await c.env.DB.prepare('SELECT * FROM users WHERE email = ? AND is_admin = 1').bind(cleanEmail(b.email)).first();
  if (!user) fail(404, 'Ese correo no es de un administrador.');
  const { hash, salt } = await hashPassword(b.password);
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE users SET pass_hash = ?, pass_salt = ?, failed_logins = 0, locked_until = NULL WHERE id = ?').bind(hash, salt, user.id),
    c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id),
  ]);
  olvidarSesiones(user.id);
  await createSession(c, user.id);
  return c.json(await mePayload(c));
});

api.get('/me', async (c) => c.json(await mePayload(c)));

api.patch('/me', async (c) => {
  const u = await requireUser(c);
  const b = await body(c);
  const name = txt(b.name, 60);
  if (!name) fail(400, 'Escribe tu nombre.');
  await c.env.DB.prepare('UPDATE users SET name = ? WHERE id = ?').bind(name, u.id).run();
  c.set('user', undefined);
  c.set('access', undefined);
  return c.json(await mePayload(c));
});

api.post('/me/password', async (c) => {
  const u = await requireUser(c);
  const b = await body(c);
  const user = await c.env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(u.id).first();
  if (!(await checkPassword(user, String(b.current || '')))) fail(400, 'Tu contraseña actual no coincide.');
  checkPasswordRules(b.password);
  const { hash, salt } = await hashPassword(b.password);
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE users SET pass_hash = ?, pass_salt = ? WHERE id = ?').bind(hash, salt, u.id),
    c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(u.id),
  ]);
  olvidarSesiones(u.id);
  await createSession(c, u.id);
  return c.json({ ok: true });
});

// Seguridad (7 dic): en qué equipos está abierta mi cuenta, y cerrar los que no reconozco
// Cuáles tiendas son suyas para «Todas mis tiendas» (Reportes y Control de guías). Vacío = vuelve a la regla de siempre.
api.put('/me/mis-tiendas', async (c) => {
  const a = await loadAccess(c);
  let b = {};
  try {
    b = await c.req.json();
  } catch {}
  const ok = new Set(a.stores.filter((s) => s.role === 'dueno' || s.role === 'tienda').map((s) => s.id));
  const ids = Array.isArray(b.ids) ? [...new Set(b.ids.map(Number).filter((x) => ok.has(x)))] : [];
  a.user.mis_tiendas = ids.length ? JSON.stringify(ids) : null;
  await c.env.DB.prepare('UPDATE users SET mis_tiendas = ? WHERE id = ?').bind(a.user.mis_tiendas, a.user.id).run();
  olvidarSesiones(a.user.id);
  return c.json(await mePayload(c));
});

// (17 dic) Orden propio de la lista de tiendas (selector de arriba). Vacío = el orden de siempre (por empresa).
api.put('/me/orden-tiendas', async (c) => {
  const a = await loadAccess(c);
  let b = {};
  try {
    b = await c.req.json();
  } catch {}
  const ok = new Set(a.stores.map((s) => s.id));
  const ids = Array.isArray(b.ids) ? [...new Set(b.ids.map(Number).filter((x) => ok.has(x)))] : [];
  a.user.orden_tiendas = ids.length ? JSON.stringify(ids) : null;
  await c.env.DB.prepare('UPDATE users SET orden_tiendas = ? WHERE id = ?').bind(a.user.orden_tiendas, a.user.id).run();
  olvidarSesiones(a.user.id);
  return c.json(await mePayload(c));
});

api.get('/me/sesiones', async (c) => {
  const u = await requireUser(c);
  const { results } = await c.env.DB.prepare('SELECT id, created_at, last_seen, user_agent, place FROM sessions WHERE user_id = ? AND expires_at > ? ORDER BY COALESCE(last_seen, created_at) DESC LIMIT 30')
    .bind(u.id, now()).all();
  return c.json({
    sesiones: results.map((x) => ({ id: x.id.slice(0, 12), equipo: equipoDe(x.user_agent), lugar: x.place, desde: x.created_at, uso: x.last_seen || x.created_at, actual: x.id === u.sid })),
  });
});

api.post('/me/sesiones/cerrar', async (c) => {
  const u = await requireUser(c);
  const b = await body(c);
  if (b.otras) {
    const r = await c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND id != ?').bind(u.id, u.sid).run();
    olvidarSesiones(u.id);
    return c.json({ ok: true, cerradas: r.meta.changes || 0 });
  }
  const pre = String(b.id || '').replace(/[^a-f0-9]/g, '').slice(0, 12);
  if (pre.length !== 12) fail(400, 'Elige un equipo.');
  if (u.sid.startsWith(pre)) fail(400, 'Ese es este equipo: para salir usa «Salir de la cuenta».');
  const r = await c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND substr(id, 1, 12) = ?').bind(u.id, pre).run();
  olvidarSesiones(u.id);
  return c.json({ ok: true, cerradas: r.meta.changes || 0 });
});

/* ---------------- Invitaciones y cambio de contraseña por enlace ---------------- */

async function findInvite(env, token) {
  const inv = await env.DB.prepare(
    `SELECT i.*, co.name AS company_name FROM invites i JOIN companies co ON co.id = i.company_id WHERE i.token_hash = ?`
  ).bind(await sha256hex(String(token || ''))).first();
  if (!inv || inv.used_at || inv.expires_at < now()) fail(404, 'Esta invitación ya no es válida. Pide una nueva al dueño.');
  return inv;
}

api.get('/invites/:token', async (c) => {
  const inv = await findInvite(c.env, c.req.param('token'));
  const exists = await c.env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(inv.email).first();
  return c.json({ email: inv.email, company: inv.company_name, role: ROLES[inv.role], has_account: !!exists });
});

api.post('/invites/:token/accept', async (c) => {
  const inv = await findInvite(c.env, c.req.param('token'));
  const b = await body(c);
  const db = c.env.DB;
  let user = await db.prepare('SELECT * FROM users WHERE email = ?').bind(inv.email).first();
  if (user) {
    if (!(await checkPassword(user, String(b.password || '')))) fail(401, 'Ya tienes cuenta con este correo: escribe tu contraseña de siempre.');
  } else {
    checkPasswordRules(b.password);
    const name = txt(b.name, 60);
    if (!name) fail(400, 'Escribe tu nombre.');
    const { hash, salt } = await hashPassword(b.password);
    const r = await db.prepare('INSERT INTO users (email, name, pass_hash, pass_salt, created_at) VALUES (?, ?, ?, ?, ?)')
      .bind(inv.email, name, hash, salt, now()).run();
    user = { id: r.meta.last_row_id };
  }
  const stmts = [
    db.prepare(
      `INSERT INTO memberships (user_id, company_id, role, all_stores, created_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (user_id, company_id) DO UPDATE SET role = excluded.role, all_stores = excluded.all_stores`
    ).bind(user.id, inv.company_id, inv.role, inv.all_stores, now()),
    db.prepare('UPDATE invites SET used_at = ? WHERE id = ?').bind(now(), inv.id),
    db.prepare('DELETE FROM member_stores WHERE user_id = ? AND store_id IN (SELECT id FROM stores WHERE company_id = ?)').bind(user.id, inv.company_id),
  ];
  for (const sid of ids(JSON.parse(inv.store_ids || '[]'))) {
    stmts.push(db.prepare('INSERT OR IGNORE INTO member_stores (user_id, store_id) SELECT ?, id FROM stores WHERE id = ? AND company_id = ?').bind(user.id, sid, inv.company_id));
  }
  await db.batch(stmts);
  if (inv.role === 'tienda') await heredarIA(db, user.id, inv.company_id);
  await createSession(c, user.id);
  return c.json(await mePayload(c));
});

async function findReset(env, token) {
  const r = await env.DB.prepare(
    `SELECT r.*, u.email, u.name FROM password_resets r JOIN users u ON u.id = r.user_id WHERE r.token_hash = ?`
  ).bind(await sha256hex(String(token || ''))).first();
  if (!r || r.used_at || r.expires_at < now()) fail(404, 'Este enlace ya no es válido. Pide uno nuevo al dueño.');
  return r;
}

api.get('/resets/:token', async (c) => {
  const r = await findReset(c.env, c.req.param('token'));
  return c.json({ email: r.email, name: r.name });
});

api.post('/resets/:token', async (c) => {
  const r = await findReset(c.env, c.req.param('token'));
  const b = await body(c);
  checkPasswordRules(b.password);
  const { hash, salt } = await hashPassword(b.password);
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE users SET pass_hash = ?, pass_salt = ?, failed_logins = 0, locked_until = NULL WHERE id = ?').bind(hash, salt, r.user_id),
    c.env.DB.prepare('UPDATE password_resets SET used_at = ? WHERE token_hash = ?').bind(now(), r.token_hash),
    c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(r.user_id),
  ]);
  olvidarSesiones(r.user_id);
  await createSession(c, r.user_id);
  return c.json(await mePayload(c));
});

/* ---------------- Empresas y equipo ---------------- */

api.post('/companies', async (c) => {
  const u = await requireUser(c);
  if (!u.is_admin) fail(403, 'Solo el administrador puede crear empresas.');
  const name = txt((await body(c)).name, 60);
  if (!name) fail(400, 'Escribe el nombre de la empresa.');
  const r = await c.env.DB.prepare('INSERT INTO companies (name, created_at) VALUES (?, ?)').bind(name, now()).run();
  await c.env.DB.prepare("INSERT INTO memberships (user_id, company_id, role, all_stores, created_at) VALUES (?, ?, 'dueno', 1, ?)")
    .bind(u.id, r.meta.last_row_id, now()).run();
  c.set('access', undefined);
  return c.json(await mePayload(c));
});

api.patch('/companies/:id', async (c) => {
  const co = await companyFor(c, c.req.param('id'));
  const name = txt((await body(c)).name, 60);
  if (!name) fail(400, 'Escribe el nombre de la empresa.');
  await c.env.DB.prepare('UPDATE companies SET name = ? WHERE id = ?').bind(name, co.id).run();
  c.set('access', undefined);
  return c.json(await mePayload(c));
});

api.get('/companies/:id/team', async (c) => {
  const co = await companyFor(c, c.req.param('id'));
  const db = c.env.DB;
  const { results: members } = await db.prepare(
    `SELECT u.id, u.name, u.email, m.role, m.all_stores,
       (SELECT group_concat(ms.store_id) FROM member_stores ms JOIN stores s ON s.id = ms.store_id AND s.company_id = m.company_id WHERE ms.user_id = u.id) AS store_ids
     FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.company_id = ? ORDER BY m.role = 'dueno' DESC, u.name`
  ).bind(co.id).all();
  const { results: invites } = await db.prepare(
    'SELECT id, email, role, all_stores, store_ids, expires_at, created_at FROM invites WHERE company_id = ? AND used_at IS NULL AND expires_at > ? ORDER BY id DESC'
  ).bind(co.id, now()).all();
  return c.json({
    members: members.map((m) => ({ ...m, store_ids: m.store_ids ? m.store_ids.split(',').map(Number) : [] })),
    invites: invites.map((i) => ({ ...i, store_ids: JSON.parse(i.store_ids || '[]') })),
  });
});

function checkRoleInput(b) {
  if (!ROLES[b.role]) fail(400, 'Elige un rol.');
  const all = b.role === 'dueno' || (b.role !== 'tienda' && !!b.all_stores);
  const storeIds = all ? [] : ids(b.store_ids);
  if (!all && !storeIds.length) fail(400, b.role === 'tienda' ? 'Elige la tienda (o tiendas) de este dueño de tienda.' : 'Elige al menos una tienda o marca "Todas las tiendas".');
  return { role: b.role, all, storeIds };
}

api.post('/companies/:id/invites', async (c) => {
  const co = await companyFor(c, c.req.param('id'));
  const u = await requireUser(c);
  const b = await body(c);
  const email = cleanEmail(b.email);
  if (!validEmail(email)) fail(400, 'Escribe un correo válido.');
  const { role, all, storeIds } = checkRoleInput(b);
  const token = randomToken(24);
  await c.env.DB.prepare(
    'INSERT INTO invites (token_hash, company_id, email, role, all_stores, store_ids, created_by, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).bind(await sha256hex(token), co.id, email, role, all ? 1 : 0, JSON.stringify(storeIds), u.id, now() + 7 * 864e5, now()).run();
  const link = `${new URL(c.req.url).origin}/invitacion/${token}`;
  const correo = await mandarInvitacion(c.env, { email, link, company: co.name, role, from: u.name });
  return c.json({ link, email, company: co.name, ...correo });
});

// Le llega el enlace también por correo (si Resend está configurado); si falla, igual queda el enlace para WhatsApp
async function mandarInvitacion(env, { email, link, company, role, from }) {
  if (!mailReady(env)) return { correo: false };
  try {
    await sendInvite(env, { email, link, company, rol: ROLES[role] || role, from });
    return { correo: true };
  } catch (er) {
    return { correo: false, correo_error: er.message };
  }
}

// Reenviar: enlace nuevo (el anterior deja de valer), 7 días más y otra vez al correo
api.post('/companies/:id/invites/:inviteId/reenviar', async (c) => {
  const co = await companyFor(c, c.req.param('id'));
  const u = await requireUser(c);
  const inv = await c.env.DB.prepare('SELECT * FROM invites WHERE id = ? AND company_id = ? AND used_at IS NULL').bind(Number(c.req.param('inviteId')), co.id).first();
  if (!inv) fail(404, 'Esa invitación ya se usó o se anuló.');
  const token = randomToken(24);
  await c.env.DB.prepare('UPDATE invites SET token_hash = ?, expires_at = ? WHERE id = ?').bind(await sha256hex(token), now() + 7 * 864e5, inv.id).run();
  const link = `${new URL(c.req.url).origin}/invitacion/${token}`;
  const correo = await mandarInvitacion(c.env, { email: inv.email, link, company: co.name, role: inv.role, from: u.name });
  return c.json({ link, email: inv.email, company: co.name, ...correo });
});

api.delete('/companies/:id/invites/:inviteId', async (c) => {
  const co = await companyFor(c, c.req.param('id'));
  await c.env.DB.prepare('DELETE FROM invites WHERE id = ? AND company_id = ?').bind(Number(c.req.param('inviteId')), co.id).run();
  return c.json({ ok: true });
});

// Dueño de tienda con su propia clave de IA (ej. D´Loire): TODAS sus tiendas usan esa clave, también las que
// le crea o le asigna el dueño (caso real 7 dic: «D' Loire Short» quedó con la clave de Jordan y, cuando se acabó
// ese saldo, salía «Estamos validando»). Solo cambia tiendas que estaban con la clave del sistema o sin ajustes.
const CLAVES_SISTEMA = ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY'];
async function heredarIA(db, userId, companyId) {
  const { results } = await db.prepare(
    `SELECT s.id, b.ia_secret, b.ia_model FROM member_stores ms JOIN stores s ON s.id = ms.store_id LEFT JOIN bot_settings b ON b.store_id = s.id
     WHERE ms.user_id = ? AND s.company_id = ? ORDER BY s.id`
  ).bind(userId, companyId).all();
  const propias = results.filter((r) => r.ia_secret && !CLAVES_SISTEMA.includes(r.ia_secret));
  if (!propias.length || new Set(propias.map((r) => r.ia_secret)).size > 1) return;
  const { ia_secret, ia_model } = propias[0];
  const t = Date.now();
  const stmts = [];
  for (const r of results.filter((x) => !x.ia_secret || CLAVES_SISTEMA.includes(x.ia_secret))) {
    stmts.push(db.prepare('INSERT INTO bot_settings (store_id, ia_secret, ia_model, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (store_id) DO UPDATE SET ia_secret = excluded.ia_secret, updated_at = excluded.updated_at').bind(r.id, ia_secret, ia_model || 'claude-haiku-5-5', t));
  }
  if (stmts.length) await db.batch(stmts);
}

async function ownersLeft(db, companyId, exceptUser) {
  const r = await db.prepare("SELECT COUNT(*) AS n FROM memberships WHERE company_id = ? AND role = 'dueno' AND user_id != ?").bind(companyId, exceptUser).first();
  return r.n;
}

api.patch('/companies/:id/members/:userId', async (c) => {
  const co = await companyFor(c, c.req.param('id'));
  const userId = Number(c.req.param('userId'));
  const { role, all, storeIds } = checkRoleInput(await body(c));
  const db = c.env.DB;
  const m = await db.prepare('SELECT role FROM memberships WHERE user_id = ? AND company_id = ?').bind(userId, co.id).first();
  if (!m) fail(404, 'Esa persona no está en el equipo.');
  if (m.role === 'dueno' && role !== 'dueno' && !(await ownersLeft(db, co.id, userId))) fail(400, 'La empresa necesita al menos un dueño.');
  const stmts = [
    db.prepare('UPDATE memberships SET role = ?, all_stores = ? WHERE user_id = ? AND company_id = ?').bind(role, all ? 1 : 0, userId, co.id),
    db.prepare('DELETE FROM member_stores WHERE user_id = ? AND store_id IN (SELECT id FROM stores WHERE company_id = ?)').bind(userId, co.id),
  ];
  for (const sid of storeIds) stmts.push(db.prepare('INSERT OR IGNORE INTO member_stores (user_id, store_id) SELECT ?, id FROM stores WHERE id = ? AND company_id = ?').bind(userId, sid, co.id));
  await db.batch(stmts);
  if (role === 'tienda') await heredarIA(db, userId, co.id);
  return c.json({ ok: true });
});

api.delete('/companies/:id/members/:userId', async (c) => {
  const co = await companyFor(c, c.req.param('id'));
  const userId = Number(c.req.param('userId'));
  const db = c.env.DB;
  const m = await db.prepare('SELECT role FROM memberships WHERE user_id = ? AND company_id = ?').bind(userId, co.id).first();
  if (!m) fail(404, 'Esa persona no está en el equipo.');
  if (m.role === 'dueno' && !(await ownersLeft(db, co.id, userId))) fail(400, 'La empresa necesita al menos un dueño.');
  await db.batch([
    db.prepare('DELETE FROM memberships WHERE user_id = ? AND company_id = ?').bind(userId, co.id),
    db.prepare('DELETE FROM member_stores WHERE user_id = ? AND store_id IN (SELECT id FROM stores WHERE company_id = ?)').bind(userId, co.id),
  ]);
  const other = await db.prepare('SELECT 1 FROM memberships WHERE user_id = ?').bind(userId).first();
  if (!other) await db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(userId).run();
  olvidarSesiones(userId);
  return c.json({ ok: true });
});

api.post('/companies/:id/members/:userId/reset', async (c) => {
  const co = await companyFor(c, c.req.param('id'));
  const me = await requireUser(c);
  const userId = Number(c.req.param('userId'));
  const m = await c.env.DB.prepare('SELECT 1 FROM memberships WHERE user_id = ? AND company_id = ?').bind(userId, co.id).first();
  if (!m) fail(404, 'Esa persona no está en el equipo.');
  const token = randomToken(24);
  await c.env.DB.prepare('INSERT INTO password_resets (token_hash, user_id, created_by, expires_at) VALUES (?, ?, ?, ?)')
    .bind(await sha256hex(token), userId, me.id, now() + 2 * 864e5).run();
  return c.json({ link: `${new URL(c.req.url).origin}/clave/${token}` });
});

/* ---------------- Tiendas (números de WhatsApp) ---------------- */

const CANALES = ['mensajes', 'shopify'];

function storeInput(b, partial) {
  const out = {};
  if (!partial || 'name' in b) {
    out.name = txt(b.name, 60);
    if (!out.name) fail(400, 'Escribe el nombre de la tienda.');
  }
  if ('color' in b) out.color = /^#[0-9a-fA-F]{6}$/.test(b.color) ? b.color : '#7A1F35';
  if ('phone_display' in b) out.phone_display = txt(b.phone_display, 40) || null;
  for (const k of ['phone_number_id', 'waba_id']) {
    if (k in b) {
      const v = String(b[k] || '').replace(/\D/g, '');
      out[k] = v || null;
    }
  }
  if ('token_secret' in b) {
    const v = String(b.token_secret || 'WA_TOKEN').trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9_]{1,40}$/.test(v)) fail(400, 'El nombre del secreto del token solo puede tener letras, números y _.');
    out.token_secret = v;
  }
  if ('read_receipts' in b) out.read_receipts = b.read_receipts ? 1 : 0;
  // Ajustes generales de la tienda
  if ('timezone' in b) {
    if (!GENERAL.timezones.includes(b.timezone)) fail(400, 'Elige una zona horaria de la lista.');
    out.timezone = b.timezone;
  }
  if ('country' in b) {
    if (!GENERAL.countries.some((x) => x.id === b.country)) fail(400, 'Elige un país de la lista.');
    out.country = b.country;
  }
  if ('currency' in b) {
    if (!GENERAL.currencies.some((x) => x.id === b.currency)) fail(400, 'Elige una moneda de la lista.');
    out.currency = b.currency;
  }
  if ('language' in b) {
    if (!GENERAL.languages.some((x) => x.id === b.language)) fail(400, 'Elige un idioma de la lista.');
    out.language = b.language;
  }
  if ('hour12' in b) out.hour12 = b.hour12 ? 1 : 0;
  if ('autocorrect' in b) out.autocorrect = b.autocorrect && b.autocorrect !== '0' ? 1 : 0;
  // Cómo vende: por mensajes de WhatsApp (bot + IA) o por su web (Shopify)
  if ('canal' in b) {
    if (!CANALES.includes(b.canal)) fail(400, 'Elige cómo vende la tienda: por mensajes o por Shopify.');
    out.canal = b.canal;
  }
  // Qué vende: ropa (tallas y colores) o un producto sin variantes
  if ('rubro' in b) {
    if (!RUBROS.includes(b.rubro)) fail(400, 'Elige qué vende la tienda: ropa o producto sin variantes.');
    out.rubro = b.rubro;
  }
  if (out.phone_number_id && out.waba_id && out.phone_number_id === out.waba_id) {
    fail(400, 'Los dos identificadores son iguales. El de la cuenta de WhatsApp Business es otro número: lo ves en la dirección del Administrador de WhatsApp (asset_id=…).');
  }
  return out;
}

api.post('/companies/:id/stores', async (c) => {
  const co = await companyFor(c, c.req.param('id'), 'tienda_nueva');
  const s = storeInput(await body(c), false);
  const db = c.env.DB;
  // El «dueño de tienda» crea tiendas sin conectar el número (eso es del dueño de la empresa)
  if (co.role !== 'dueno') for (const k of ['phone_number_id', 'waba_id', 'token_secret']) delete s[k];
  if (s.phone_number_id && (await db.prepare('SELECT 1 FROM stores WHERE phone_number_id = ?').bind(s.phone_number_id).first())) {
    fail(409, 'Ese número ya está en otra tienda.');
  }
  const storeId = await insertStore(db, co.id, s);
  if (co.role !== 'dueno') {
    const u = await requireUser(c);
    await db.prepare('INSERT OR IGNORE INTO member_stores (user_id, store_id) VALUES (?, ?)').bind(u.id, storeId).run();
    // Tienda nueva de otra persona: nunca usa la clave de IA del dueño de la empresa
    await db.prepare('UPDATE stores SET ia_ajena = 1 WHERE id = ?').bind(storeId).run();
    await heredarIA(db, u.id, co.id);
  }
  c.set('access', undefined);
  return c.json({ ...(await mePayload(c)), store_id: storeId });
});

api.patch('/stores/:id', async (c) => {
  const st = await storeFor(c, c.req.param('id'), 'config');
  const s = storeInput(await body(c), true);
  // El dueño de tienda cambia lo de su tienda, pero no la conexión del número (eso es del dueño de la empresa)
  if (st.role !== 'dueno' && ['phone_number_id', 'waba_id', 'token_secret'].some((k) => k in s)) fail(403, 'La conexión del número la cambia el dueño de la empresa.');
  const db = c.env.DB;
  if (s.phone_number_id && s.phone_number_id !== st.phone_number_id) {
    if (await db.prepare('SELECT 1 FROM stores WHERE phone_number_id = ? AND id != ?').bind(s.phone_number_id, st.id).first()) fail(409, 'Ese número ya está en otra tienda.');
  }
  if (('phone_number_id' in s && s.phone_number_id !== st.phone_number_id) || ('waba_id' in s && s.waba_id !== st.waba_id) || ('token_secret' in s && s.token_secret !== st.token_secret)) {
    s.status = 'pendiente';
    s.connect_error = null;
  }
  const keys = Object.keys(s);
  if (keys.length) {
    await db.prepare(`UPDATE stores SET ${keys.map((k) => `${k} = ?`).join(', ')}, rev = rev + 1 WHERE id = ?`).bind(...keys.map((k) => s[k]), st.id).run();
  }
  c.set('access', undefined);
  return c.json(await mePayload(c));
});

api.delete('/stores/:id', async (c) => {
  const st = await storeFor(c, c.req.param('id'), 'owner');
  const b = await body(c);
  if (String(b.confirm || '').trim().toLowerCase() !== st.name.trim().toLowerCase()) fail(400, 'Para borrar, escribe el nombre exacto de la tienda.');
  const db = c.env.DB;
  // Borra los archivos de R2 de esta tienda
  let cursor;
  do {
    const list = await c.env.MEDIA.list({ prefix: `s${st.id}/`, cursor });
    if (list.objects.length) await c.env.MEDIA.delete(list.objects.map((o) => o.key));
    cursor = list.truncated ? list.cursor : undefined;
  } while (cursor);
  await db.batch([
    db.prepare('DELETE FROM chat_labels WHERE chat_id IN (SELECT id FROM chats WHERE store_id = ?)').bind(st.id),
    db.prepare('DELETE FROM messages WHERE store_id = ?').bind(st.id),
    db.prepare('DELETE FROM chats WHERE store_id = ?').bind(st.id),
    db.prepare('DELETE FROM labels WHERE store_id = ?').bind(st.id),
    db.prepare('DELETE FROM member_stores WHERE store_id = ?').bind(st.id),
    db.prepare('DELETE FROM stores WHERE id = ?').bind(st.id),
  ]);
  c.set('access', undefined);
  return c.json(await mePayload(c));
});

// Prueba el token, guarda el nombre verificado y suscribe la app a la cuenta de WhatsApp
api.post('/stores/:id/connect', async (c) => {
  const st = await storeFor(c, c.req.param('id'), 'config');
  // El dueño de tienda solo prueba números que conectó con su propio Facebook (no los que puso el dueño de la empresa)
  if (st.role !== 'dueno' && !st.token_enc) fail(403, 'Este número lo conectó el dueño de la empresa.');
  if (!st.phone_number_id) fail(400, 'Falta el "Identificador del número de teléfono".');
  const db = c.env.DB;
  const steps = [];
  try {
    const info = await getPhoneInfo(c.env, st);
    steps.push(`Número encontrado: ${info.display_phone_number} (${info.verified_name || 'sin nombre'})`);
    try {
      const ti = await tokenInfo(c.env, st);
      steps.push(`Info del token · app: ${ti.app} · tipo: ${ti.type} · vence: ${ti.expires} · permisos: ${ti.scopes}`);
      for (const g of ti.granular) steps.push(`Info del token · ${g}`);
    } catch (e) {
      steps.push('Info del token: no se pudo leer (' + e.message + ')');
    }
    try {
      const pf = await probeFields(c.env, st, st.phone_number_id, ['status', 'name_status', 'account_mode', 'code_verification_status', 'platform_type', 'messaging_limit_tier', 'is_official_business_account']);
      steps.push('Info del número · ' + Object.entries(pf).map(([k, v]) => `${k}: ${v}`).join(' · '));
      if (st.waba_id) {
        const wf = await probeFields(c.env, st, st.waba_id, ['name', 'owner_business_info', 'ownership_type', 'account_review_status', 'business_verification_status', 'primary_funding_id']);
        steps.push('Info de la cuenta · ' + Object.entries(wf).map(([k, v]) => `${k}: ${v}`).join(' · '));
      }
    } catch {}
    if (info.quality_rating) steps.push(`Calidad del número: ${info.quality_rating}`);
    let subscribed = false;
    let subErr = null;
    if (st.waba_id) {
      try {
        await subscribeApp(c.env, st);
        subscribed = true;
      } catch (e) {
        subErr = e;
      }
    }
    if (!subscribed) {
      // El identificador de la cuenta falta o no es el correcto: se busca solo
      const rep = await findWaba(c.env, st);
      if (rep.found && rep.found !== st.waba_id) {
        st.waba_id = rep.found;
        await db.prepare('UPDATE stores SET waba_id = ? WHERE id = ?').bind(rep.found, st.id).run();
        steps.push(`Se encontró la cuenta de WhatsApp correcta: ${rep.found}`);
        try {
          await subscribeApp(c.env, st);
          subscribed = true;
        } catch (e) {
          subErr = e;
        }
      }
      if (!subscribed) {
        if (subErr) steps.push(`Cuenta ${st.waba_id || '(vacía)'}: ${subErr.message}`);
        if (rep.error) steps.push(rep.error);
        if (rep.scopes) steps.push(`Cuenta / permisos del token${rep.tokenType ? ' (' + rep.tokenType + ')' : ''}: ${rep.scopes.join(' · ') || 'ninguno'}`);
        for (const t of rep.tried) {
          steps.push(`Cuenta que ve el token: ${t.id}${t.name ? ' «' + t.name + '»' : ''} → ${t.error ? 'error: ' + t.error : t.phones.length ? 'números: ' + t.phones.join(', ') : 'sin números'}`);
        }
      }
    }
    if (!subscribed) {
      throw new HttpError(502, 'No se pudo suscribir la app a la cuenta de WhatsApp. Abajo está lo que revisó el CRM.');
    }
    steps.push('La app SUYON CRM quedó suscrita a la cuenta de WhatsApp');
    await db.prepare("UPDATE stores SET status = 'activo', connect_error = NULL, verified_name = ?, phone_display = COALESCE(?, phone_display), rev = rev + 1 WHERE id = ?")
      .bind(info.verified_name || null, info.display_phone_number || null, st.id).run();
    const cs = capiStep(await autoCapi(c.env, st.id, { force: true }).catch((e) => ({ error: e.message })));
    if (cs) steps.push(cs);
    c.set('access', undefined);
    return c.json({ ok: true, steps, ...(await mePayload(c)) });
  } catch (e) {
    await db.prepare("UPDATE stores SET status = 'pendiente', connect_error = ? WHERE id = ?").bind(clip(e.message, 300), st.id).run();
    c.set('access', undefined);
    return c.json({ ok: false, steps, error: e.message, ...(await mePayload(c)) }, 200);
  }
});

// Conectar WhatsApp con un clic (Registro insertado de Meta)
api.get('/stores/:id/whatsapp/signup', async (c) => {
  await storeFor(c, c.req.param('id'), 'config');
  return c.json(await signupInfo(c.env, new URL(c.req.url).origin));
});

api.post('/stores/:id/whatsapp/signup', async (c) => {
  const st = await storeFor(c, c.req.param('id'), 'config');
  // El dueño de tienda conecta números de SU portafolio; no reemplaza uno que conectó el dueño de la empresa a mano
  if (st.role !== 'dueno' && st.phone_number_id && !st.token_enc) fail(403, 'Este número lo conectó el dueño de la empresa. Para usar otro número, crea una tienda nueva desde el selector de tiendas.');
  const b = await body(c);
  try {
    const r = await connectSignup(c.env, st, { code: b.code, phone_number_id: b.phone_number_id, waba_id: b.waba_id, coexistencia: !!b.coexistencia, page_url: clip(String(b.page_url || ''), 300), dialog_redirect: clip(String(b.dialog_redirect || ''), 1500), es_event: clip(String(b.es_event || ''), 200), origin: new URL(c.req.url).origin });
    c.set('access', undefined);
    return c.json({ ok: true, steps: r.steps, ...(await mePayload(c)) });
  } catch (e) {
    await c.env.DB.prepare('UPDATE stores SET connect_error = ? WHERE id = ?').bind(clip(e.message, 300), st.id).run();
    c.set('access', undefined);
    return c.json({ ok: false, steps: [], error: e.message, ...(await mePayload(c)) }, 200);
  }
});

// Coexistencia: volver a pedir a Meta los contactos o el historial que fallaron (solo en las primeras 24 h)
api.post('/stores/:id/whatsapp/coex-sync', async (c) => {
  const st = await storeFor(c, c.req.param('id'), 'config');
  if (st.connected_via !== 'coexistencia' || !st.phone_number_id) fail(400, 'Este número no se conectó con la app WhatsApp Business del celular.');
  const r = await coexSync(c.env, st);
  if (r.expired) fail(400, 'Pasaron más de 24 horas desde que se conectó: Meta ya no deja traer los contactos ni el historial. Para hacerlo hay que desconectar y volver a conectar el número.');
  c.set('access', undefined);
  return c.json({ ok: true, sync: r, ...(await mePayload(c)) });
});

api.post('/stores/:id/register', async (c) => {
  const st = await storeFor(c, c.req.param('id'), 'owner');
  if (!st.phone_number_id) fail(400, 'Primero guarda el "Identificador del número de teléfono".');
  const pin = String((await body(c)).pin || '').trim();
  if (!/^\d{6}$/.test(pin)) fail(400, 'El PIN debe tener 6 números.');
  await registerNumber(c.env, st, pin);
  await bump(c.env, st.id);
  return c.json({ ok: true });
});

/* ---------------- Nombre visible ---------------- */
// Meta aprueba el nombre nuevo pero no lo activa solo: hay que volver a registrar el número con su PIN de 6 números.
const NOMBRE_ESTADO = {
  APPROVED: 'Aprobado', AVAILABLE_WITHOUT_REVIEW: 'Aprobado', DECLINED: 'Rechazado', EXPIRED: 'Vencido', PENDING_REVIEW: 'En revisión',
  NON_EXISTS: 'Sin nombre nuevo', NONE: 'Sin nombre nuevo',
};
const CALIDAD = { GREEN: 'Alta', YELLOW: 'Media', RED: 'Baja', UNKNOWN: 'Sin datos' };

api.get('/stores/:id/nombre', async (c) => {
  const st = await storeFor(c, c.req.param('id'), 'config');
  if (!st.phone_number_id || st.status !== 'activo') return c.json({ ok: false, motivo: 'Primero conecta el número.' });
  const n = await nameInfo(c.env, st);
  const nuevoOk = ['APPROVED', 'AVAILABLE_WITHOUT_REVIEW'].includes(n.new_name_status);
  // Activar solo tiene sentido si hay un nombre nuevo aprobado distinto al que ya se ve
  const activar = nuevoOk && !!n.new_display_name && n.new_display_name !== n.verified_name;
  return c.json({
    ok: true,
    actual: n.verified_name || st.verified_name || null,
    estado: NOMBRE_ESTADO[n.name_status] || n.name_status || null,
    estado_raw: n.name_status || null,
    nuevo: n.new_display_name || null,
    nuevo_estado: NOMBRE_ESTADO[n.new_name_status] || n.new_name_status || null,
    activar,
    rechazado: n.name_status === 'DECLINED' || n.new_name_status === 'DECLINED',
    calidad: CALIDAD[n.quality_rating] || n.quality_rating || null,
    calidad_raw: n.quality_rating || null,
    waba_id: st.waba_id || null,
  });
});

api.post('/stores/:id/nombre/activar', async (c) => {
  const st = await storeFor(c, c.req.param('id'), 'config');
  if (st.role !== 'dueno' && !st.token_enc) fail(403, 'Este número lo conectó el dueño de la empresa.');
  if (!st.phone_number_id || st.status !== 'activo') fail(409, 'Primero conecta el número.');
  const pin = String((await body(c)).pin || '').replace(/\D/g, '');
  if (!/^\d{6}$/.test(pin)) fail(400, 'El PIN debe tener 6 números (el de verificación en dos pasos de este número).');
  // El PIN no se guarda: solo se usa para esta activación
  await registerNumber(c.env, st, pin);
  let nombre = st.verified_name;
  try {
    const info = await getPhoneInfo(c.env, st);
    nombre = info.verified_name || nombre;
    await c.env.DB.prepare('UPDATE stores SET verified_name = ?, rev = rev + 1 WHERE id = ?').bind(nombre || null, st.id).run();
  } catch {}
  return c.json({ ok: true, nombre });
});

/* ---------------- Perfil de WhatsApp ---------------- */

function profileStore(st) {
  if (!st.phone_number_id || st.status !== 'activo') fail(409, 'Primero conecta este número a WhatsApp (Configuración → Número de WhatsApp).');
  return st;
}

api.get('/stores/:id/perfil', async (c) => {
  const st = profileStore(await storeFor(c, c.req.param('id'), 'config'));
  const p = await getProfile(c.env, st);
  return c.json({ profile: { about: p.about || '', description: p.description || '', address: p.address || '', email: p.email || '', websites: p.websites || [], vertical: p.vertical || 'UNDEFINED', photo: p.profile_picture_url || null }, verticals: VERTICALS, name: st.verified_name, phone: st.phone_display });
});

api.patch('/stores/:id/perfil', async (c) => {
  const st = profileStore(await storeFor(c, c.req.param('id'), 'config'));
  const b = await body(c);
  const out = {};
  const lim = { about: 139, description: 512, address: 256, email: 128 };
  for (const [k, n] of Object.entries(lim)) {
    if (!(k in b)) continue;
    const v = String(b[k] ?? '').trim();
    if (v.length > n) fail(400, `«${{ about: 'Info', description: 'Descripción', address: 'Dirección', email: 'Correo' }[k]}» puede tener hasta ${n} letras.`);
    if (k === 'about' && !v) fail(400, 'La «Info» no puede quedar vacía (es la frase corta debajo del nombre).');
    if (k === 'email' && v && !validEmail(v)) fail(400, 'Ese correo no es válido.');
    out[k] = v;
  }
  if ('websites' in b) {
    const w = (Array.isArray(b.websites) ? b.websites : []).map((x) => String(x || '').trim()).filter(Boolean).slice(0, 2);
    for (const u of w) if (!/^https?:\/\/[^\s]+\.[^\s]+$/i.test(u) || u.length > 256) fail(400, `«${u}» no es un enlace válido. Debe empezar con https://`);
    out.websites = w;
  }
  if ('vertical' in b) {
    if (!VERTICALS[b.vertical]) fail(400, 'Elige una categoría de la lista.');
    out.vertical = b.vertical;
  }
  if (Object.keys(out).length) await setProfile(c.env, st, out);
  return c.json({ ok: true });
});

api.post('/stores/:id/perfil/foto', async (c) => {
  const st = profileStore(await storeFor(c, c.req.param('id'), 'config'));
  const form = await c.req.formData();
  const f = form.get('file');
  if (!f || typeof f === 'string') fail(400, 'Elige una foto.');
  if (!/^image\/(jpeg|png)$/.test(f.type)) fail(400, 'La foto debe ser JPG o PNG.');
  if (f.size > 5 * 1048576) fail(413, 'La foto pasa de 5 MB.');
  await setProfilePhoto(c.env, st, await f.arrayBuffer(), f.type);
  return c.json({ ok: true });
});

api.get('/stores/:id/health', async (c) => {
  const st = await storeFor(c, c.req.param('id'), 'owner');
  const { results: log } = await c.env.DB.prepare(
    'SELECT received_at, kind, phone_number_id, detail FROM webhook_log WHERE phone_number_id = ? OR kind = ? ORDER BY id DESC LIMIT 15'
  ).bind(st.phone_number_id || '-', 'tienda_desconocida').all();
  const counts = await c.env.DB.prepare(
    "SELECT COUNT(*) AS chats, SUM(CASE WHEN last_inbound_at > ? THEN 1 ELSE 0 END) AS active FROM chats WHERE store_id = ?"
  ).bind(now() - H24, st.id).first();
  return c.json({
    webhook_url: `${new URL(c.req.url).origin}/webhook`,
    privacy_url: `${new URL(c.req.url).origin}/privacidad`,
    secrets: {
      [st.token_secret || 'WA_TOKEN']: !!c.env[st.token_secret || 'WA_TOKEN'],
      WA_VERIFY_TOKEN: !!c.env.WA_VERIFY_TOKEN,
      META_APP_SECRET: !!c.env.META_APP_SECRET,
      SETUP_CODE: !!c.env.SETUP_CODE,
    },
    media_ok: !!c.env.MEDIA,
    last_webhook_at: st.last_webhook_at,
    chats: counts.chats || 0,
    active_24h: counts.active || 0,
    log,
  });
});

/* ---------------- Etiquetas ---------------- */

api.get('/stores/:id/labels', async (c) => {
  const st = await storeFor(c, c.req.param('id'));
  const { results } = await c.env.DB.prepare(
    `SELECT l.id, l.name, l.color, l.auto, l.sort, (SELECT COUNT(*) FROM chat_labels cl WHERE cl.label_id = l.id) AS n
     FROM labels l WHERE l.store_id = ? ORDER BY l.sort, l.id`
  ).bind(st.id).all();
  return c.json({ labels: results });
});

function labelInput(b, partial) {
  const out = {};
  if (!partial || 'name' in b) {
    out.name = txt(b.name, 30);
    if (!out.name) fail(400, 'Escribe el nombre de la etiqueta.');
  }
  if ('color' in b) out.color = LABEL_COLORS.includes(b.color) ? b.color : '--t-grey';
  if ('sort' in b) out.sort = Number(b.sort) || 0;
  return out;
}

api.post('/stores/:id/labels', async (c) => {
  const st = await storeFor(c, c.req.param('id'), 'config');
  const l = labelInput(await body(c), false);
  const max = await c.env.DB.prepare('SELECT COALESCE(MAX(sort), 0) + 1 AS s FROM labels WHERE store_id = ?').bind(st.id).first();
  try {
    await c.env.DB.prepare('INSERT INTO labels (store_id, name, color, auto, sort, created_at) VALUES (?, ?, ?, 0, ?, ?)')
      .bind(st.id, l.name, l.color || '--t-grey', max.s, now()).run();
  } catch {
    fail(409, 'Ya existe una etiqueta con ese nombre.');
  }
  await bump(c.env, st.id);
  return c.json({ ok: true });
});

async function labelFor(c, labelId) {
  const l = await c.env.DB.prepare('SELECT * FROM labels WHERE id = ?').bind(Number(labelId)).first();
  if (!l) fail(404, 'Esa etiqueta no existe.');
  return l;
}

api.patch('/labels/:id', async (c) => {
  const l = await labelFor(c, c.req.param('id'));
  await storeFor(c, l.store_id, 'config');
  const b = labelInput(await body(c), true);
  if (l.auto && 'name' in b && b.name !== l.name) fail(400, 'Las etiquetas automáticas no se pueden renombrar: el bot las usa por su nombre.');
  const keys = Object.keys(b);
  if (keys.length) {
    try {
      await c.env.DB.prepare(`UPDATE labels SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).bind(...keys.map((k) => b[k]), l.id).run();
    } catch {
      fail(409, 'Ya existe una etiqueta con ese nombre.');
    }
  }
  await bump(c.env, l.store_id);
  return c.json({ ok: true });
});

api.delete('/labels/:id', async (c) => {
  const l = await labelFor(c, c.req.param('id'));
  await storeFor(c, l.store_id, 'config');
  // Las del sistema (Talla X, ASESOR, COMPRÓ, YAPE PENDIENTE) no; las que creó un flujo («prod cargo») sí
  if (l.auto && /^(talla |asesora?$|compr[oó]$|yape pendiente$)/i.test(l.name)) fail(400, 'Esta etiqueta la usa el bot: no se puede borrar.');
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE chats SET updated_at = ? WHERE id IN (SELECT chat_id FROM chat_labels WHERE label_id = ?)').bind(now(), l.id),
    c.env.DB.prepare('DELETE FROM chat_labels WHERE label_id = ?').bind(l.id),
    c.env.DB.prepare('DELETE FROM labels WHERE id = ?').bind(l.id),
  ]);
  await bump(c.env, l.store_id);
  return c.json({ ok: true });
});

/* ---------------- Sincronización y chats ---------------- */

// Consulta liviana cada pocos segundos: si "rev" cambió, la app pide lo nuevo
const SYNC_COUNTS = new Map();
api.get('/sync', async (c) => {
  // Una sola consulta liviana (cada 3 s por equipo): solo id, versión y estado de sus tiendas
  const u = await requireUser(c);
  const { results: stores } = await c.env.DB.prepare(
    `SELECT s.id, s.rev, s.status, m.role FROM stores s JOIN memberships m ON m.company_id = s.company_id AND m.user_id = ?
     WHERE m.all_stores = 1 OR m.role = 'dueno' OR s.id IN (SELECT store_id FROM member_stores WHERE user_id = ?)
     ORDER BY s.company_id, s.id`
  ).bind(u.id, u.id).all();
  const chatStores = stores.filter((s) => s.role === 'dueno' || s.role === 'asesora' || s.role === 'tienda');
  const ids = chatStores.map((s) => s.id);
  // Los contadores (no leídos y Avisos) se calculan como máximo cada 20 s: /sync se llama cada 3 s por cada
  // celular/PC abierto y estas cuentas leían miles de filas → se pasó el límite diario de D1 (9 nov 2026).
  const key = ids.join(',');
  let cached = SYNC_COUNTS.get(key);
  if (!cached || now() - cached.t > 45000) {
    const [un, avisos] = await Promise.all([
      ids.length
        ? c.env.DB.prepare(`SELECT store_id, COUNT(*) AS n FROM chats WHERE store_id IN (${inList(ids.length)}) AND last_msg_at > ? AND unread > 0 AND sim = 0 GROUP BY store_id`).bind(...ids, now() - 14 * 864e5).all()
        : { results: [] },
      pendingCounts(c.env.DB, ids),
    ]);
    cached = { t: now(), unread: Object.fromEntries(un.results.map((r) => [r.store_id, r.n])), avisos };
    SYNC_COUNTS.set(key, cached);
    if (SYNC_COUNTS.size > 500) SYNC_COUNTS.clear();
  }
  const { unread, avisos } = cached;
  // Alerta de saldo de Anthropic (de memoria, 1 lectura por minuto por servidor): el admin ve el detalle;
  // su equipo solo «el bot no está respondiendo, avísale» si se cayó de verdad y trabaja en tiendas con la clave del sistema.
  let ia;
  const est = await estadoIA(c.env).catch(() => null);
  if (est && u.is_admin) ia = { caido: est.caido?.at || null, bajo: est.bajo, saldo: est.saldo, alerta: est.alerta, recargo: !!est.recargo, configurado: est.configurado };
  else if (est?.caido && ids.length) {
    const pk = 'ia:' + key;
    let pc = SYNC_COUNTS.get(pk);
    if (!pc || now() - pc.t > 120000) {
      pc = { t: now(), v: await c.env.DB.prepare(
      `SELECT 1 FROM stores s JOIN companies co ON co.id = s.company_id LEFT JOIN bot_settings b ON b.store_id = s.id
       WHERE s.id IN (${inList(ids.length)}) AND (co.plan_status IS NULL OR co.plan_status = 'free') AND COALESCE(s.ia_ajena, 0) = 0
         AND (b.ia_secret IS NULL OR b.ia_secret = '' OR b.ia_secret = 'ANTHROPIC_API_KEY') LIMIT 1`
      ).bind(...ids).first().catch(() => null) };
      SYNC_COUNTS.set(pk, pc);
    }
    if (pc.v) ia = { caido: est.caido.at, equipo: true };
  }
  // Tiendas que llegaron a su tope diario de IA (solo dueño y dueño de tienda; 60 s en memoria):
  // con el tope lleno la IA responde «Estamos validando» a todas → franja para subirlo.
  let topes;
  const jefeIds = stores.filter((s) => s.role === 'dueno' || s.role === 'tienda').map((s) => s.id);
  if (jefeIds.length) {
    const tk = 'tope:' + jefeIds.join(',');
    let tc = SYNC_COUNTS.get(tk);
    if (!tc || now() - tc.t > 60000) {
      const { results: tp } = await c.env.DB.prepare(
        `SELECT s.id, s.name, s.timezone, b.ia_daily_cap AS cap, u.cost, u.day FROM stores s JOIN bot_settings b ON b.store_id = s.id
           JOIN ia_usage u ON u.store_id = s.id AND u.day >= ?
         WHERE s.id IN (${inList(jefeIds.length)}) AND b.bot_on = 1 AND b.ia_daily_cap > 0 AND u.cost >= b.ia_daily_cap`
      ).bind(localDay(now() - 864e5, 'America/Lima'), ...jefeIds).all().catch(() => ({ results: [] }));
      tc = { t: now(), v: tp.filter((r) => r.day === localDay(now(), r.timezone || 'America/Lima')).map((r) => ({ id: r.id, name: r.name, cap: r.cap, cost: Math.round(r.cost * 100) / 100 })) };
      SYNC_COUNTS.set(tk, tc);
    }
    if (tc.v.length) topes = tc.v;
  }
  return c.json({ t: now(), ia, topes, stores: stores.map((s) => ({ id: s.id, rev: s.rev, unread: unread[s.id] || 0, avisos: avisos[s.id] || 0, status: s.status })) });
});

async function attachLabels(db, chats) {
  if (!chats.length) return chats;
  // D1 acepta hasta 100 valores por consulta: de 90 en 90
  const by = {};
  const arch = {};
  for (let i = 0; i < chats.length; i += 90) {
    const part = chats.slice(i, i + 90).map((x) => x.id);
    const { results } = await db
      .prepare(`SELECT cl.chat_id, cl.label_id, cl.created_at, l.name FROM chat_labels cl JOIN labels l ON l.id = cl.label_id WHERE cl.chat_id IN (${inList(part.length)})`)
      .bind(...part)
      .all();
    for (const r of results) {
      (by[r.chat_id] ||= []).push(r.label_id);
      // 🗂️ Etiqueta de «producto anterior» (26 dic): el chat se guarda fuera de la bandeja hasta que la clienta vuelva a escribir
      if (String(r.name || '').startsWith('🗂️')) arch[r.chat_id] = Math.max(arch[r.chat_id] || 0, r.created_at);
    }
  }
  return chats.map((x) => ({ ...x, labels: by[x.id] || [], archivo_at: arch[x.id] || null }));
}

// 🔒 Clave de recojo de la guía (la guardada al crearla o la del día en que salió, según las claves por día de la empresa)
async function conClave(env, st, rows) {
  if (!rows.some((x) => x.guia_clave)) return rows;
  const cfg = await cfgEfectivo(env, st.company_id).catch(() => null);
  return rows.map(({ guia_clave, ...x }) => {
    if (!guia_clave) return x;
    const [clave, t] = guia_clave.split('|');
    return { ...x, clave_recojo: clave || (Number(t) ? claveDelDia(cfg?.claves, Number(t)) : null) || null };
  });
}

const CHAT_COLS = `id, store_id, wa_id, name, profile_name, handler, unread, last_msg_at, last_preview, last_dir, last_inbound_at,
  ad_id, ad_headline, ad_source_url, referral_at, first_reply_at, notes, created_at, updated_at, bot_flow_id, bot_node, bot_wait, bot_paused, bot_vars, listo_at, pin_visto, clave_at, clave_dada_at, resolver_at, resolver_motivo, resolver_txt,
  ${pideClaveAtSql('chats')} AS pide_clave_at,
  (SELECT o.status FROM orders o WHERE o.chat_id = chats.id AND o.modo = 'agencia' AND o.status IN ('enviado', 'en_camino', 'en_agencia', 'falta_abonar') AND ${provVigente('o')} ORDER BY o.id DESC LIMIT 1) AS shalom,
  (SELECT o.status FROM orders o WHERE o.chat_id = chats.id AND o.modo = 'agencia' AND o.status IN ('validado', 'enviado', 'en_camino', 'en_agencia', 'falta_abonar', 'recogido', 'no_recogido') AND ${provVigente('o')} ORDER BY o.id DESC LIMIT 1) AS prov,
  (SELECT o.created_at FROM orders o WHERE o.chat_id = chats.id AND o.modo = 'agencia' AND o.status IN ('validado', 'enviado', 'en_camino', 'en_agencia', 'falta_abonar') AND ${provVigente('o')} ORDER BY o.id DESC LIMIT 1) AS prov_desde,
  (SELECT CASE WHEN o.courier = 'olva' AND o.clave IS NULL THEN NULL ELSE COALESCE(o.clave, '') || '|' || COALESCE(o.enviado_at, o.guia_at, 0) END FROM orders o WHERE o.chat_id = chats.id AND o.modo = 'agencia' AND o.guia IS NOT NULL AND o.status IN ('enviado', 'en_camino', 'en_agencia', 'falta_abonar') ORDER BY o.id DESC LIMIT 1) AS guia_clave,
  (SELECT COUNT(*) FROM orders o WHERE o.chat_id = chats.id AND o.status IN ('nuevo', 'por_pagar')) AS por_confirmar,
  EXISTS(SELECT 1 FROM orders o WHERE o.chat_id = chats.id AND o.source = 'shopify') AS shop_lead,
  EXISTS(SELECT 1 FROM orders o JOIN order_events e ON e.order_id = o.id WHERE o.chat_id = chats.id AND o.status IN ('nuevo', 'por_pagar') AND e.detail LIKE 'La clienta confirmó por WhatsApp%') AS dijo_si,
  (SELECT sender FROM messages m WHERE m.chat_id = chats.id ORDER BY m.id DESC LIMIT 1) AS last_sender`;


// Búsqueda sin tildes ni mayúsculas (SQLite solo baja las letras sin tilde)
const TILDES = [['á', 'a'], ['é', 'e'], ['í', 'i'], ['ó', 'o'], ['ú', 'u'], ['ü', 'u'], ['ñ', 'n'], ['Á', 'a'], ['É', 'e'], ['Í', 'i'], ['Ó', 'o'], ['Ú', 'u'], ['Ü', 'u'], ['Ñ', 'n']];
const norm = (col) => TILDES.reduce((x, [a, b]) => `REPLACE(${x}, '${a}', '${b}')`, `LOWER(COALESCE(${col}, ''))`);
const sinTildes = (t) => String(t || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

api.get('/stores/:id/chats', async (c) => {
  const st = await storeFor(c, c.req.param('id'));
  const q = c.req.query();
  const db = c.env.DB;
  const t = now();
  const limit = Math.min(Number(q.limit) || 60, 200);
  const where = ['store_id = ?', 'sim = 0'];
  const vals = [st.id];
  let order = 'COALESCE(last_msg_at, created_at) DESC';
  if (q.after) {
    where.push('updated_at > ?');
    vals.push(Number(q.after) - 3000);
    order = 'updated_at';
  } else {
    if (q.before) {
      where.push('COALESCE(last_msg_at, created_at) < ?');
      vals.push(Number(q.before));
    }
    if (q.q) {
      // Sin tildes ni mayúsculas, cada palabra por separado, y también en el nombre que dio en su formulario o pedido
      const digits = String(q.q).replace(/\D/g, '');
      const words = sinTildes(q.q).replace(/[%_]/g, '').split(/\s+/).filter((w) => w && !/^\d+$/.test(w)).slice(0, 5);
      const parts = [];
      // (16 dic) Antes los pedidos se buscaban con una subconsulta POR CADA chat y el texto del bot con 9 REPLACE:
      // en tiendas grandes tardaba 10 s, fallaba y sobrecargaba la base. Ahora los pedidos que coinciden se buscan
      // una sola vez y el texto del bot usa LIKE (sin mayúsculas) con «_» en vocales y ñ (así «castrejon» halla «Castrejón»).
      const lista = (ids) => (ids.length ? ids.join(',') : '0');
      const wild = (w) => `%${w.replace(/[aeioun]/g, '_')}%`;
      if (words.length) {
        const oq = await c.env.DB.prepare(`SELECT DISTINCT chat_id FROM orders WHERE store_id = ? AND chat_id IS NOT NULL AND ${words.map(() => `${norm('nombre')} LIKE ?`).join(' AND ')} LIMIT 300`)
          .bind(st.id, ...words.map((w) => `%${w}%`)).all();
        const oids = lista(oq.results.map((x) => Number(x.chat_id)).filter(Boolean));
        for (const w of words) {
          parts.push(`(${norm('name')} LIKE ? OR ${norm('profile_name')} LIKE ? OR bot_vars LIKE ? OR id IN (${oids}))`);
          vals.push(`%${w}%`, `%${w}%`, wild(w));
        }
      }
      if (digits.length >= 4) {
        const dq = await c.env.DB.prepare('SELECT DISTINCT chat_id FROM orders WHERE store_id = ? AND chat_id IS NOT NULL AND (celular LIKE ? OR dni LIKE ?) LIMIT 300')
          .bind(st.id, `%${digits}%`, `%${digits}%`).all();
        parts.push(`(wa_id LIKE ? OR bot_vars LIKE ? OR id IN (${lista(dq.results.map((x) => Number(x.chat_id)).filter(Boolean))}))`);
        vals.push(`%${digits}%`, `%${digits}%`);
      }
      if (parts.length) where.push(`(${parts.join(' AND ')})`);
    }
    if (q.filter === 'unread') where.push('unread > 0');
    if (q.filter === 'pending') where.push("last_dir = 'in'");
    // 🟢 Provincia (7 dic): las que tienen ✅ PROVINCIA o un pedido de agencia agendado (por enviar guía, en camino,
    // en agencia, falta abonar, recogido o no recogido)
    if (q.filter === 'provincia') {
      where.push(`(id IN (SELECT cl.chat_id FROM chat_labels cl JOIN labels l ON l.id = cl.label_id WHERE l.store_id = chats.store_id AND l.name LIKE '%PROVINCIA%' AND l.name NOT LIKE '%PENDIENTE%' AND cl.created_at >= ${PROV_DESDE.agendados})
        OR id IN (SELECT chat_id FROM orders WHERE store_id = chats.store_id AND chat_id IS NOT NULL AND modo = 'agencia' AND status IN ('validado', 'enviado', 'en_camino', 'en_agencia', 'falta_abonar', 'recogido', 'no_recogido') AND ${provVigente('')}))`);
    }
    if (q.filter === 'shalom') where.push(`id IN (SELECT chat_id FROM orders WHERE store_id = chats.store_id AND chat_id IS NOT NULL AND modo = 'agencia' AND status IN ('enviado', 'en_camino', 'en_agencia', 'falta_abonar') AND ${provVigente('')})`);
    if (q.filter === 'resolver') where.push('resolver_at IS NOT NULL');
    if (q.filter === 'confirmar') where.push("id IN (SELECT chat_id FROM orders WHERE store_id = chats.store_id AND chat_id IS NOT NULL AND status IN ('nuevo', 'por_pagar'))");
    const lab = ids(String(q.labels || '').split(','));
    if (lab.length) {
      where.push(`id IN (SELECT chat_id FROM chat_labels WHERE label_id IN (${inList(lab.length)}) GROUP BY chat_id HAVING COUNT(*) = ?)`);
      vals.push(...lab, lab.length);
    }
  }
  const { results } = await db.prepare(`SELECT ${CHAT_COLS} FROM chats WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ?`)
    .bind(...vals, q.after ? 500 : q.filter === 'provincia' && !q.limit ? 200 : limit).all();
  const more = !q.after && results.length === (q.filter === 'provincia' && !q.limit ? 200 : limit);
  // Primera carga: también las que están por agendar (LIMA/YAPE PENDIENTE) y las de 🟡 Terminar de agendar (pedido de la IA
  // sin confirmar) de los últimos 7 días, aunque sean más antiguas, porque la lista las pone arriba
  if (!q.after && !q.before && !q.q && !q.filter && !q.labels) {
    const have = new Set(results.map((x) => x.id));
    // Cada grupo con su propio cupo: antes iban juntos con LIMIT 60 y, en tiendas con mucho movimiento, los chats con
    // el bot en pausa llenaban el cupo y los 🟡 por terminar de agendar no aparecían (14 dic, Jean Sirena)
    const base = `SELECT ${CHAT_COLS} FROM chats WHERE store_id = ? AND sim = 0 AND COALESCE(last_msg_at, created_at) > ?`;
    const ord = 'ORDER BY COALESCE(last_msg_at, created_at) DESC';
    const [g1, g2, g3, g4, g5] = await Promise.all([
      db.prepare(`${base} AND id IN (SELECT chat_id FROM orders WHERE store_id = ? AND chat_id IS NOT NULL AND status IN ('nuevo', 'por_pagar')) ${ord} LIMIT 150`)
        .bind(st.id, t - 7 * 864e5, st.id).all(),
      db.prepare(`${base} AND listo_at > COALESCE(pin_visto, 0) AND listo_at > ? ${ord} LIMIT 100`)
        .bind(st.id, t - 7 * 864e5, t - 3 * 864e5).all(),
      db.prepare(`${base} AND bot_paused = 1 ${ord} LIMIT 60`).bind(st.id, t - 3 * 864e5).all(),
      // 🆘 Por resolver: todas (sin importar la fecha) hasta que alguien las resuelva
      db.prepare(`SELECT ${CHAT_COLS} FROM chats WHERE store_id = ? AND sim = 0 AND resolver_at IS NOT NULL ORDER BY resolver_at DESC LIMIT 150`).bind(st.id).all(),
      // 🔑 Piden su clave: todas (sin importar la fecha) hasta que se les dé
      db.prepare(`SELECT ${CHAT_COLS} FROM chats WHERE store_id = ? AND sim = 0 AND id IN (SELECT o.chat_id FROM orders o JOIN chats c ON c.id = o.chat_id WHERE o.store_id = ? AND ${clavePendienteSql('c')}) LIMIT 200`).bind(st.id, st.id).all(),
    ]);
    const pin = [...g4.results, ...g5.results, ...g1.results, ...g2.results, ...g3.results];
    for (const x of pin) if (!have.has(x.id)) {
      have.add(x.id);
      results.push(x);
    }
  }
  return c.json({ t, chats: await conClave(c.env, st, await attachLabels(db, results)), more });
});

// 🆘 Por resolver: «✅ Ya lo resolví» (o volver a marcarlo a mano)
api.post('/chats/:id/resolver', async (c) => {
  const { chat, store } = await chatFor(c, c.req.param('id'));
  const b = await body(c);
  if (b.marcar) {
    await marcarResolver(c.env, store, chat.id, { motivo: String(b.motivo || 'asesora'), txt: b.txt ? String(b.txt).slice(0, 200) : null, nota: 'Marcado a mano' });
  } else await resolver(c.env, store, chat.id, (await loadAccess(c)).user.id);
  const ch = await c.env.DB.prepare('SELECT resolver_at, resolver_motivo, resolver_txt, resuelto_at FROM chats WHERE id = ?').bind(chat.id).first();
  return c.json({ ok: true, ...ch });
});

// 🔒 Cambiar la clave de recojo de su guía (p. ej. 2525 cuando un día no se pudo registrar y se usó otra clave)
api.post('/chats/:id/clave', async (c) => {
  const { chat, store } = await chatFor(c, c.req.param('id'));
  const b = await body(c);
  const v = String(b.clave || '').trim();
  if (v && !/^\d{4}$/.test(v)) fail(400, 'La clave son 4 números.');
  const o = await c.env.DB.prepare("SELECT id, number FROM orders WHERE chat_id = ? AND modo = 'agencia' AND guia IS NOT NULL AND status IN ('enviado', 'en_camino', 'en_agencia', 'falta_abonar') ORDER BY id DESC LIMIT 1").bind(chat.id).first();
  if (!o) fail(404, 'Esta clienta no tiene una guía en camino.');
  const u = await requireUser(c);
  await c.env.DB.prepare('UPDATE orders SET clave = ?, updated_at = ? WHERE id = ?').bind(v || null, now(), o.id).run();
  await addEvent(c.env, o.id, 'edicion', v ? `Clave de recojo cambiada a mano: ${v}` : 'Clave de recojo: vuelve a la del día', u.id).catch(() => {});
  await c.env.DB.prepare('UPDATE chats SET updated_at = ? WHERE id = ?').bind(now(), chat.id).run();
  await bump(c.env, store.id);
  return c.json({ ok: true });
});

// 🛠️ Gestionar la guía en Shalom (17 dic 2026): cambiar la clave, que recoja otra persona o cambiar la agencia
api.get('/chats/:id/guia-gestion', async (c) => {
  const { chat, store } = await chatFor(c, c.req.param('id'));
  const o = await guiaDeChat(c.env, chat.id);
  if (!o) return c.json({ guia: null });
  const inst = await shpInstanceFor(c.env, store.company_id).catch(() => null);
  return c.json({
    guia: { order_id: o.id, number: o.number, guia: o.guia, codigo: o.guia_codigo || null, sede: o.sede || null, status: o.status, clave: o.clave || null, nombre: o.nombre, dni: o.dni, creada: !!o.guia_ose },
    shalom_pro: !!inst,
    pendiente: estadoGestion(o),
  });
});
api.post('/chats/:id/guia-clave', async (c) => {
  const { chat, store } = await chatFor(c, c.req.param('id'));
  const o = await guiaDeChat(c.env, chat.id);
  if (!o) fail(404, 'Esta clienta no tiene una guía de Shalom en camino.');
  const u = await requireUser(c);
  const r = await cambiarClave(c.env, store, o, (await body(c)).clave, u.id);
  await c.env.DB.prepare('UPDATE chats SET updated_at = ? WHERE id = ?').bind(now(), chat.id).run();
  await bump(c.env, store.id);
  return c.json(r);
});
api.post('/chats/:id/guia-gestion', async (c) => {
  const { chat, store } = await chatFor(c, c.req.param('id'));
  const o = await guiaDeChat(c.env, chat.id);
  if (!o) fail(404, 'Esta clienta no tiene una guía de Shalom en camino.');
  const u = await requireUser(c);
  return c.json(await iniciarGestion(c.env, store, o, await body(c), u.id));
});
api.post('/chats/:id/guia-gestion/confirmar', async (c) => {
  const { chat, store } = await chatFor(c, c.req.param('id'));
  const o = await guiaDeChat(c.env, chat.id);
  if (!o) fail(404, 'Esta clienta no tiene una guía de Shalom en camino.');
  const u = await requireUser(c);
  const pend0 = (() => {
    try {
      return JSON.parse(o.autog || 'null');
    } catch {
      return null;
    }
  })();
  const r = await confirmarGestion(c.env, store, o, (await body(c)).codigo, u.id);
  // Si lo había pedido el bot, el bot le confirma a la clienta (23 dic)
  await (await import('./gestion-bot.js')).trasConfirmar(c.env, store, o, pend0, r, u.id).catch((e) => console.error('tras confirmar', e));
  r.aviso_clienta = !!pend0?.bot;
  await bump(c.env, store.id);
  return c.json(r);
});

api.get('/chats/:id', async (c) => {
  const { chat } = await chatFor(c, c.req.param('id'));
  const [x] = await attachLabels(c.env.DB, [chat]);
  delete x.referral_json;
  delete x.ctwa_clid;
  return c.json({ chat: x, referral: chat.referral_json ? JSON.parse(chat.referral_json) : null });
});

api.patch('/chats/:id', async (c) => {
  const { chat, store } = await chatFor(c, c.req.param('id'));
  const b = await body(c);
  const sets = [];
  const vals = [];
  if ('name' in b) {
    sets.push('name = ?');
    vals.push(txt(b.name, 60) || null);
  }
  if ('notes' in b) {
    sets.push('notes = ?');
    vals.push(txt(b.notes, 2000) || null);
  }
  if ('unread' in b) {
    sets.push('unread = ?');
    vals.push(b.unread ? Math.max(1, chat.unread) : 0);
  }
  if (!sets.length) return c.json({ ok: true });
  await c.env.DB.prepare(`UPDATE chats SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`).bind(...vals, now(), chat.id).run();
  await bump(c.env, store.id);
  return c.json({ ok: true });
});

// Marca como leído y avisa a WhatsApp (doble check azul para la clienta)
api.post('/chats/:id/read', async (c) => {
  const { chat, store } = await chatFor(c, c.req.param('id'));
  anotarLuego(c, (await requireUser(c)).id, 'abre', { store_id: store.id, chat_id: chat.id });
  // Abrir el chat lo baja de «📌 Por agendar» a su lugar normal (en todos los equipos)
  if (chat.listo_at && chat.listo_at > (chat.pin_visto || 0)) {
    await c.env.DB.prepare('UPDATE chats SET pin_visto = ?, updated_at = ? WHERE id = ?').bind(now(), now(), chat.id).run();
    if (!(chat.unread > 0)) await bump(c.env, store.id);
  }
  if (chat.unread > 0) {
    await c.env.DB.prepare('UPDATE chats SET unread = 0, updated_at = ? WHERE id = ?').bind(now(), chat.id).run();
    await bump(c.env, store.id);
    if (store.read_receipts && store.status === 'activo') {
      const last = await c.env.DB.prepare(
        "SELECT wamid FROM messages WHERE chat_id = ? AND direction = 'in' AND wamid IS NOT NULL AND created_at > ? ORDER BY id DESC LIMIT 1"
      ).bind(chat.id, now() - 29 * 864e5).first();
      if (last) c.executionCtx.waitUntil(markRead(c.env, store, last.wamid).catch(() => {}));
    }
  }
  return c.json({ ok: true });
});

api.put('/chats/:id/labels/:labelId', async (c) => {
  const { chat, store } = await chatFor(c, c.req.param('id'));
  const u = await requireUser(c);
  const l = await c.env.DB.prepare('SELECT id, name FROM labels WHERE id = ? AND store_id = ?').bind(Number(c.req.param('labelId')), store.id).first();
  if (!l) fail(404, 'Esa etiqueta no es de esta tienda.');
  // ✅ LIMA / ✅ PROVINCIA: la etiqueta tiene que ser la del formulario y cada prenda con su talla y color (15 dic)
  const agenda = /✅\s*(LIMA|PROVINCIA)/i.exec(l.name);
  // «Es de Lima: agendar en Lima» (la asesora lo confirmó en la ventanita)
  const esLima = !!agenda && /LIMA/i.test(agenda[1]) && c.req.query('es') === 'lima';
  if (agenda && !chat.sim) {
    const ya = await c.env.DB.prepare('SELECT 1 FROM chat_labels WHERE chat_id = ? AND label_id = ?').bind(chat.id, l.id).first();
    if (!ya) {
      const ra = await revisarAgendar(c.env, store, chat, /PROVINCIA/i.test(agenda[1]) ? 'provincia' : 'lima', { sinZona: esLima });
      if (!ra.ok) fail(409, ra.tipo === 'zona' ? ra.motivo : 'Falta confirmar tallas o colores.', { agendar: ra });
      // ✅ PROVINCIA solo con los datos completos para la guía (agencia real, DNI, celular, nombre con 2 apellidos)
      if (/PROVINCIA/i.test(agenda[1]) && c.req.query('pedir') !== '1') {
        const rv = await revisarProvincia(c.env, store, chat);
        if (!rv.ok) fail(409, 'Faltan datos para agendar en provincia.', { revisar: rv });
      }
    }
  }
  // Tienda Shopify: puede agendar sin agencia/DNI y que el sistema se los pida a la clienta (solo eso)
  if (c.req.query('pedir') === '1' && store.canal !== 'shopify') fail(400, 'Completa los datos antes de agendar.');
  const [ins] = await c.env.DB.batch([
    c.env.DB.prepare('INSERT OR IGNORE INTO chat_labels (chat_id, label_id, user_id, created_at) VALUES (?, ?, ?, ?)').bind(chat.id, l.id, u.id, now()),
    c.env.DB.prepare('UPDATE chats SET updated_at = ? WHERE id = ?').bind(now(), chat.id),
  ]);
  if (ins.meta?.changes) await quitarPendientes(c.env, store.id, chat.id, l.name);
  // ✅ LIMA / ✅ PROVINCIA = agendado: se crea el pedido con su formulario (y con eso sale la compra a Meta)
  let pedido = null;
  if (ins.meta?.changes && /✅\s*(LIMA|PROVINCIA)/i.test(l.name) && !chat.sim) {
    const zona = /PROVINCIA/i.test(l.name) ? 'provincia' : 'lima';
    await quitarAvisoVenta(c.env, chat.id).catch((e) => console.error('aviso venta', e));
    pedido = await pedidoAlAgendar(c.env, store, chat.id, zona, u.id, { forzar: esLima }).catch((e) => ({ error: e.message }));
    // Mensaje de «pedido listo / agendado» (Configuración → Pedidos), como si lo escribiera la asesora
    const m = await mensajeAlAgendar(c.env, store, chat.id, zona, u.id).catch((e) => ({ error: e.message }));
    if (pedido && !pedido.error) pedido.mensaje = m?.ok ? 'enviado' : m?.error || null;
    // Tienda Shopify: si al pedido de agencia le falta la agencia Shalom (o el DNI), se le manda la lista para que elija
    if (zona === 'provincia') {
      const sd = await pedirSedeSiFalta(c.env, store, chat.id).catch((e) => ({ error: e.message }));
      if (pedido && !pedido.error && (sd?.ok || sd?.error)) pedido.sede = sd.ok ? 'pedida' : sd.error;
    }
  }
  await bump(c.env, store.id);
  return c.json({ ok: true, pedido });
});


// Ventanita de prendas: talla y color de cada prenda antes de agendar
api.post('/chats/:id/prendas', async (c) => {
  const { chat, store } = await chatFor(c, c.req.param('id'));
  const u = await requireUser(c);
  const r = await guardarPrendas(c.env, store, chat, await body(c), u.id);
  await bump(c.env, store.id);
  return c.json(r);
});

// Ventanita de ✅ PROVINCIA: qué falta y guardar lo que completó la asesora
api.get('/chats/:id/revisar-provincia', async (c) => {
  const { chat, store } = await chatFor(c, c.req.param('id'));
  return c.json(await revisarProvincia(c.env, store, chat));
});
api.post('/chats/:id/datos-provincia', async (c) => {
  const { chat, store } = await chatFor(c, c.req.param('id'));
  const u = await requireUser(c);
  const r = await guardarDatosProv(c.env, store, chat, await body(c), u.id);
  await bump(c.env, store.id);
  return c.json(r);
});
api.get('/chats/:id/dni/:dni', async (c) => {
  const { store } = await chatFor(c, c.req.param('id'));
  const d = String(c.req.param('dni') || '').replace(/\D/g, '');
  if (d.length !== 8 && !(c.env.FACTILIZA_TOKEN && d.length >= 9 && d.length <= 12)) fail(400, 'Solo se puede revisar un DNI de 8 números.');
  const { nombreDeDni } = await import('./crearguias.js');
  const r = await nombreDeDni(c.env, store.company_id, d);
  if (r.error) fail(400, r.error);
  return c.json(r);
});
api.get('/agencias-buscar', async (c) => {
  await requireUser(c);
  const q = String(c.req.query('q') || '').slice(0, 80);
  if (c.req.query('courier') === 'olva') return c.json({ agencias: await buscarOlva(c.env, q) });
  const { buscarAgenciasFlex, agenciaCorta } = await import('./crearguias.js');
  return c.json({ agencias: (await buscarAgenciasFlex(c.env, q, '', 30)).map(agenciaCorta) });
});

api.delete('/chats/:id/labels/:labelId', async (c) => {
  const { chat, store } = await chatFor(c, c.req.param('id'));
  const labelId = Number(c.req.param('labelId'));
  const r = await c.env.DB.prepare('DELETE FROM chat_labels WHERE chat_id = ? AND label_id = ?').bind(chat.id, labelId).run();
  await c.env.DB.prepare('UPDATE chats SET updated_at = ? WHERE id = ?').bind(now(), chat.id).run();
  // (21 dic, pedido de Jordan) Quitar el ✅ LIMA = ese pedido ya no va: deja de estar agendado (vuelve a Nuevo) y queda
  // quién lo quitó. Sale en rojo en la hoja de Lima y la cámara avisa si pasan su QR. Si se vuelve a poner, se agenda.
  let quitado = null;
  const l = r.meta?.changes ? await c.env.DB.prepare('SELECT name FROM labels WHERE id = ?').bind(labelId).first() : null;
  if (l && /✅\s*LIMA/i.test(l.name)) {
    const o = await c.env.DB.prepare(
      `SELECT id, number, status FROM orders WHERE chat_id = ? AND modo = 'lima' AND status IN ('confirmado', 'reprogramado') AND created_at > ? ORDER BY id DESC LIMIT 1`
    ).bind(chat.id, now() - 15 * 864e5).first();
    if (o) {
      const u = await requireUser(c);
      const t = now();
      const por = String(u.name || u.email || 'La asesora').trim().split(/\s+/)[0];
      await c.env.DB.prepare("UPDATE orders SET status = 'nuevo', status_at = ?, quitado_at = ?, quitado_por = ?, updated_at = ? WHERE id = ?").bind(t, t, por, t, o.id).run();
      await addEvent(c.env, o.id, 'estado', `${o.status === 'reprogramado' ? 'Reprogramado' : 'Confirmado'} → Nuevo · 🚫 ${por} quitó el ✅ LIMA: ya no va`, u.id).catch(() => {});
      quitado = { id: o.id, num: o.number, por };
    }
  }
  await bump(c.env, store.id);
  return c.json({ ok: true, quitado });
});

/* ---------------- Clientes ---------------- */

// Datos que guardó el bot (talla, colores, distrito…): la asesora los puede corregir o borrar
api.put('/chats/:id/datos', async (c) => {
  const { chat, store } = await chatFor(c, c.req.param('id'));
  const b = await body(c);
  if (!b.datos || typeof b.datos !== 'object' || Array.isArray(b.datos)) fail(400, 'Datos inválidos.');
  const out = {};
  for (const [k, v] of Object.entries(b.datos).slice(0, 40)) {
    const key = String(k).trim().toLowerCase().replace(/\s+/g, '_');
    if (!/^[\wáéíóúñ]{1,30}$/.test(key)) fail(400, `El nombre «${k}» no vale: usa letras, números y _.`);
    const val = clip(String(v ?? '').trim(), 200);
    if (val && !key.startsWith('__')) out[key] = val;
  }
  // Las llaves internas del bot («__…») no se ven en la ficha: se conservan al guardar
  try {
    for (const [k, v] of Object.entries(JSON.parse(chat.bot_vars || '{}') || {})) if (k.startsWith('__')) out[k] = v;
  } catch {}
  await c.env.DB.prepare('UPDATE chats SET bot_vars = ?, updated_at = ? WHERE id = ?').bind(JSON.stringify(out), now(), chat.id).run();
  await bump(c.env, store.id);
  return c.json({ ok: true, datos: out });
});

async function deleteMedia(env, storeId, chatId) {
  const prefix = `s${storeId}/c${chatId}/`;
  let cursor;
  do {
    const l = await env.MEDIA.list({ prefix, cursor, limit: 1000 });
    if (l.objects.length) await env.MEDIA.delete(l.objects.map((o) => o.key));
    cursor = l.truncated ? l.cursor : undefined;
  } while (cursor);
}

// Vaciar conversación: borra mensajes y archivos, la clienta y sus datos se quedan (solo el dueño)
api.delete('/chats/:id/messages', async (c) => {
  const { chat, store } = await chatFor(c, c.req.param('id'), 'config');
  const db = c.env.DB;
  await db.batch([
    db.prepare('DELETE FROM messages WHERE chat_id = ?').bind(chat.id),
    db.prepare('UPDATE bot_jobs SET canceled_at = ? WHERE chat_id = ? AND done_at IS NULL AND canceled_at IS NULL').bind(now(), chat.id),
    db.prepare('UPDATE chats SET last_preview = NULL, unread = 0, bot_wait = 0, bot_node = NULL, updated_at = ? WHERE id = ?').bind(now(), chat.id),
  ]);
  c.executionCtx.waitUntil(deleteMedia(c.env, store.id, chat.id).catch((e) => console.error('r2', e)));
  await bump(c.env, store.id);
  return c.json({ ok: true });
});

// Borrar clienta: conversación, etiquetas, datos, llamadas y seguimientos (solo el dueño)
api.delete('/chats/:id', async (c) => {
  const { chat, store } = await chatFor(c, c.req.param('id'), 'config');
  const db = c.env.DB;
  await db.batch([
    db.prepare('DELETE FROM bot_jobs WHERE chat_id = ?').bind(chat.id),
    db.prepare('DELETE FROM calls WHERE chat_id = ?').bind(chat.id),
    db.prepare('DELETE FROM chat_labels WHERE chat_id = ?').bind(chat.id),
    db.prepare('DELETE FROM messages WHERE chat_id = ?').bind(chat.id),
    db.prepare('UPDATE notifications SET chat_id = NULL WHERE chat_id = ?').bind(chat.id),
    db.prepare('UPDATE orders SET chat_id = NULL WHERE chat_id = ?').bind(chat.id),
    db.prepare('DELETE FROM chats WHERE id = ?').bind(chat.id),
  ]);
  c.executionCtx.waitUntil(deleteMedia(c.env, store.id, chat.id).catch((e) => console.error('r2', e)));
  await bump(c.env, store.id);
  return c.json({ ok: true, deleted: chat.id });
});

// Compras de cada clienta (pedidos que no se cayeron)
const BUENOS = "o.chat_id = c.id AND o.status NOT IN ('cancelado','rechazado','no_recogido')";
const COMPRAS = `(SELECT COUNT(*) FROM orders o WHERE ${BUENOS})`;
const GASTADO = `(SELECT COALESCE(SUM(o.total), 0) FROM orders o WHERE ${BUENOS})`;
const ULTIMA = `(SELECT MAX(o.created_at) FROM orders o WHERE ${BUENOS})`;
const REACTIVAR_DIAS = 60;
// Segmentos: Nueva (no compró) · Compró 1 vez · Frecuente (2-3) · VIP (4+ o S/500+) · Para reactivar (compró y no vuelve hace 60+ días)
function segWhere(seg, cutoff) {
  switch (seg) {
    case 'nueva': return [`${COMPRAS} = 0`, []];
    case 'una': return [`${COMPRAS} = 1 AND ${ULTIMA} >= ?`, [cutoff]];
    case 'frecuente': return [`${COMPRAS} BETWEEN 2 AND 3 AND ${GASTADO} < 500 AND ${ULTIMA} >= ?`, [cutoff]];
    case 'vip': return [`(${COMPRAS} >= 4 OR ${GASTADO} >= 500) AND ${ULTIMA} >= ?`, [cutoff]];
    case 'reactivar': return [`${COMPRAS} >= 1 AND ${ULTIMA} < ?`, [cutoff]];
  }
  return null;
}

async function clientesKpis(db, storeId, cutoff) {
  const k = await db.prepare(
    `SELECT COUNT(*) AS total, COALESCE(SUM(n >= 1), 0) AS compraron, COALESCE(SUM(n >= 2), 0) AS recompra,
       COALESCE(SUM(n = 0), 0) AS nueva, COALESCE(SUM(n = 1 AND u >= ?1), 0) AS una, COALESCE(SUM(n BETWEEN 2 AND 3 AND g < 500 AND u >= ?1), 0) AS frecuente,
       COALESCE(SUM((n >= 4 OR g >= 500) AND u >= ?1), 0) AS vip, COALESCE(SUM(n >= 1 AND u < ?1), 0) AS reactivar
     FROM (SELECT ${COMPRAS} AS n, ${GASTADO} AS g, ${ULTIMA} AS u FROM chats c WHERE c.store_id = ?2 AND c.sim = 0)`
  ).bind(cutoff, storeId).first();
  const t = await db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS s FROM orders WHERE store_id = ? AND status NOT IN ('cancelado','rechazado','no_recogido')").bind(storeId).first();
  return { ...k, pedidos: t.n, ventas: t.s, ticket: t.n ? Math.round((t.s / t.n) * 100) / 100 : 0, reactivar_dias: REACTIVAR_DIAS };
}

// Lista de clientas con totales (para la sección Clientes)
api.get('/stores/:id/clientes', async (c) => {
  const st = await storeFor(c, c.req.param('id'));
  const q = c.req.query();
  const db = c.env.DB;
  const where = ['c.store_id = ?', 'c.sim = 0'];
  const vals = [st.id];
  if (q.q) {
    const like = `%${String(q.q).trim().replace(/[%_]/g, '')}%`;
    const digits = String(q.q).replace(/\D/g, '');
    where.push(digits.length >= 4 ? '(c.name LIKE ? OR c.profile_name LIKE ? OR c.bot_vars LIKE ? OR c.wa_id LIKE ?)' : '(c.name LIKE ? OR c.profile_name LIKE ? OR c.bot_vars LIKE ?)');
    vals.push(like, like, like);
    if (digits.length >= 4) vals.push(`%${digits}%`);
  }
  const lab = ids(String(q.labels || '').split(','));
  if (lab.length) {
    where.push(`c.id IN (SELECT chat_id FROM chat_labels WHERE label_id IN (${inList(lab.length)}) GROUP BY chat_id HAVING COUNT(*) = ?)`);
    vals.push(...lab, lab.length);
  }
  if (q.origen === 'anuncio') where.push('c.ad_id IS NOT NULL');
  if (q.origen === 'directo') where.push('c.ad_id IS NULL');
  const cutoff = now() - REACTIVAR_DIAS * 864e5;
  const sw = segWhere(q.seg, cutoff);
  if (sw) {
    where.push(sw[0]);
    vals.push(...sw[1]);
  }
  const limit = Math.min(Number(q.limit) || 50, 200);
  const offset = Math.max(Number(q.offset) || 0, 0);
  const w = where.join(' AND ');
  const total = (await db.prepare(`SELECT COUNT(*) AS n FROM chats c WHERE ${w}`).bind(...vals).first()).n;
  const { results } = await db.prepare(
    `SELECT c.id, c.wa_id, c.name, c.profile_name, c.ad_id, c.ad_headline, c.created_at, c.last_msg_at, c.last_inbound_at, c.notes,
       c.bot_vars, c.bot_paused, c.bot_flow_id, c.handler,
       (SELECT COUNT(*) FROM messages m WHERE m.chat_id = c.id) AS msgs,
       ${COMPRAS} AS compras, ${GASTADO} AS gastado, ${ULTIMA} AS ultima_compra
     FROM chats c WHERE ${w} ORDER BY ${q.seg && q.seg !== 'nueva' ? `${GASTADO} DESC,` : ''} COALESCE(c.last_msg_at, c.created_at) DESC LIMIT ? OFFSET ?`
  ).bind(...vals, limit, offset).all();
  const kpis = offset ? null : await clientesKpis(db, st.id, cutoff);
  return c.json({ total, clientes: await attachLabels(db, results), offset, limit, kpis });
});

// Descargar clientas en Excel (CSV) — solo el dueño
api.get('/stores/:id/clientes.csv', async (c) => {
  const st = await storeFor(c, c.req.param('id'), 'config');
  const db = c.env.DB;
  const { results } = await db.prepare(
    `SELECT c.id, c.wa_id, c.name, c.profile_name, c.ad_id, c.created_at, c.last_msg_at, c.notes, c.bot_vars,
       ${COMPRAS} AS compras, ${GASTADO} AS gastado, ${ULTIMA} AS ultima_compra,
       (SELECT GROUP_CONCAT(l.name, ' | ') FROM chat_labels cl JOIN labels l ON l.id = cl.label_id WHERE cl.chat_id = c.id) AS etiquetas
     FROM chats c WHERE c.store_id = ? AND c.sim = 0 ORDER BY c.created_at DESC LIMIT 20000`
  ).bind(st.id).all();
  const keys = ['talla', 'colores', 'cantidad', 'destino', 'distrito', 'nombre', 'celular', 'dni', 'direccion', 'sede_shalom'];
  const cell = (v) => {
    let s = String(v ?? '');
    if (/^[=+\-@]/.test(s)) s = "'" + s; // que Excel no lo tome como fórmula
    return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const day = (t) => (t ? localDay(t, st.timezone) : '');
  const rows = [['Nombre', 'Nombre en WhatsApp', 'Celular', 'Etiquetas', 'Compras', 'Total comprado', 'Última compra', ...keys, 'Anuncio', 'Primer mensaje', 'Último mensaje', 'Notas'].join(',')];
  for (const r of results) {
    const v = JSON.parse(r.bot_vars || '{}');
    rows.push([r.name, r.profile_name, '+' + r.wa_id, r.etiquetas, r.compras, r.gastado, day(r.ultima_compra), ...keys.map((k) => v[k]), r.ad_id, day(r.created_at), day(r.last_msg_at), r.notes].map(cell).join(','));
  }
  return new Response('﻿' + rows.join('\r\n'), {
    headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="clientes-${st.id}-${localDay(now(), st.timezone)}.csv"` },
  });
});

/* ---------------- Mensajes ---------------- */

const MSG_COLS = `m.id, m.wamid, m.direction, m.sender, m.user_id, u.name AS user_name, m.type, m.body, m.media_mime, m.media_name, m.media_size,
  m.media_status, m.status, m.error, m.context_wamid, m.extra, m.transcript, m.created_at, m.updated_at`;

function shapeMsg(m) {
  const x = { ...m, extra: m.extra ? JSON.parse(m.extra) : null };
  if (x.type === 'eliminado') return { ...x, media_mime: null, media_name: null, error: null, extra: { eliminado: { por: x.extra?.eliminado?.por || '', at: x.extra?.eliminado?.at || 0 } } };
  if (x.extra?.referral) {
    const r = x.extra.referral;
    x.extra.referral = { headline: r.headline, body: r.body, source_id: r.source_id, source_type: r.source_type, source_url: r.source_url, media_type: r.media_type };
  }
  return x;
}

api.get('/chats/:id/messages', async (c) => {
  const { chat } = await chatFor(c, c.req.param('id'));
  const q = c.req.query();
  const t = now();
  const db = c.env.DB;
  let rows;
  if (q.after) {
    ({ results: rows } = await db.prepare(
      `SELECT ${MSG_COLS} FROM messages m LEFT JOIN users u ON u.id = m.user_id WHERE m.chat_id = ? AND m.updated_at > ? ORDER BY m.id LIMIT 300`
    ).bind(chat.id, Number(q.after) - 3000).all());
  } else {
    const limit = Math.min(Number(q.limit) || 60, 200);
    const before = Number(q.before) || Number.MAX_SAFE_INTEGER;
    ({ results: rows } = await db.prepare(
      `SELECT ${MSG_COLS} FROM messages m LEFT JOIN users u ON u.id = m.user_id WHERE m.chat_id = ? AND m.id < ? ORDER BY m.id DESC LIMIT ?`
    ).bind(chat.id, before, limit).all());
    rows.reverse();
    return c.json({ t, messages: rows.map(shapeMsg), more: rows.length === limit });
  }
  return c.json({ t, messages: rows.map(shapeMsg) });
});

async function afterSend(env, store, chat, type, bodyText) {
  const t = now();
  await env.DB.prepare(
    `UPDATE chats SET last_msg_at = ?, last_preview = ?, last_dir = 'out', unread = 0, updated_at = ?,
       first_reply_at = CASE WHEN referral_at IS NOT NULL AND first_reply_at IS NULL THEN ? ELSE first_reply_at END WHERE id = ?`
  ).bind(t, preview(type, bodyText), t, t, chat.id).run();
  await bump(env, store.id);
}

async function deliver(env, store, chat, msg) {
  try {
    let wamid;
    if (msg.type === 'text') {
      wamid = await sendText(env, store, chat.wa_id, msg.body, msg.context_wamid);
    } else {
      const obj = await env.MEDIA.get(msg.media_key);
      if (!obj) throw new HttpError(500, 'No se encontró el archivo para enviar.');
      const mediaId = await uploadMedia(env, store, await obj.arrayBuffer(), msg.media_mime, msg.media_name);
      wamid = await sendMediaById(env, store, chat.wa_id, msg.type, mediaId, { caption: msg.body, filename: msg.media_name, replyTo: msg.context_wamid, mime: msg.media_mime });
    }
    await env.DB.prepare("UPDATE messages SET wamid = ?, status = 'sent', error = NULL, updated_at = ? WHERE id = ?").bind(wamid, now(), msg.id).run();
  } catch (e) {
    await env.DB.prepare("UPDATE messages SET status = 'failed', error = ?, updated_at = ? WHERE id = ?").bind(clip(e.message, 300), now(), msg.id).run();
  }
  await afterSend(env, store, chat, msg.type, msg.body);
  if (msg.body) await claveEntregada(env, store, chat, msg.body).catch(() => {});
  const row = await env.DB.prepare(`SELECT ${MSG_COLS} FROM messages m LEFT JOIN users u ON u.id = m.user_id WHERE m.id = ?`).bind(msg.id).first();
  return shapeMsg(row);
}

function checkCanSend(store, chat) {
  if (store.status !== 'activo') fail(409, 'Este número todavía no está conectado. El dueño debe conectarlo en Configuración → Número.');
  if (!windowOpen(chat)) fail(409, 'Pasaron más de 24 h desde el último mensaje de la clienta. Solo se le puede escribir con una plantilla aprobada (botón «Enviar plantilla»).');
}

// ✨ Ponerle emojis y calidez al mensaje que escribió la asesora (no lo manda: lo devuelve para revisarlo)
api.post('/chats/:id/calido', async (c) => {
  const { store } = await chatFor(c, c.req.param('id'));
  const r = await ponerEmojis(c.env, store, (await body(c)).text);
  if (r.error) fail(400, r.error);
  return c.json(r);
});

api.post('/chats/:id/messages', async (c) => {
  const { chat, store } = await chatFor(c, c.req.param('id'));
  const u = await requireUser(c);
  const b = await body(c);
  let text = String(b.text || '').trim();
  if (!text) fail(400, 'Escribe un mensaje.');
  if (text.length > 4096) fail(400, 'El mensaje es muy largo (máximo 4,096 letras).');
  checkCanSend(store, chat);
  await pauseForHuman(c.env, chat);
  const reply = b.reply_to ? await c.env.DB.prepare('SELECT wamid FROM messages WHERE id = ? AND chat_id = ?').bind(Number(b.reply_to), chat.id).first() : null;
  if (store.autocorrect !== 0 && !b.raw) text = await fixSpelling(c.env, store, text);
  const t = now();
  const r = await c.env.DB.prepare(
    `INSERT INTO messages (chat_id, store_id, direction, sender, user_id, type, body, status, context_wamid, created_at, updated_at)
     VALUES (?, ?, 'out', 'ase', ?, 'text', ?, 'sending', ?, ?, ?)`
  ).bind(chat.id, store.id, u.id, text, reply?.wamid || null, t, t).run();
  const msg = { id: r.meta.last_row_id, type: 'text', body: text, context_wamid: reply?.wamid || null };
  // La asesora ya le escribió: deja de estar «por atender»
  await removeLabel(c.env, store.id, chat.id, 'ATENDER PENDIENTE');
  const sent = await deliver(c.env, store, chat, msg);
  // Si mandó un formulario, el pedido de la clienta se actualiza con lo que dice
  const upd = await pedidoDesdeFormulario(c.env, store, chat.id, text, u.id).catch((e) => (console.error('form', e), null));
  return c.json({ message: sent, ...(upd ? { pedido_actualizado: upd } : {}) });
});

function normalizeMime(mime, filename) {
  let m = String(mime || '').split(';')[0].trim().toLowerCase();
  const ext = String(filename || '').split('.').pop().toLowerCase();
  if (!m || m === 'application/octet-stream') {
    m = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', mp4: 'video/mp4', mp3: 'audio/mpeg', m4a: 'audio/mp4', ogg: 'audio/ogg', opus: 'audio/ogg', aac: 'audio/aac', amr: 'audio/amr', pdf: 'application/pdf' }[ext] || 'application/octet-stream';
  }
  if (m === 'audio/x-m4a' || m === 'audio/m4a') m = 'audio/mp4';
  if (m === 'audio/mp3') m = 'audio/mpeg';
  if (m === 'audio/opus') m = 'audio/ogg';
  return m;
}

api.post('/chats/:id/media', async (c) => {
  const { chat, store } = await chatFor(c, c.req.param('id'));
  const u = await requireUser(c);
  checkCanSend(store, chat);
  await pauseForHuman(c.env, chat);
  const form = await c.req.formData();
  const file = form.get('file');
  if (!file || typeof file === 'string') fail(400, 'No llegó el archivo.');
  const caption = String(form.get('caption') || '').trim().slice(0, 1024);
  const filename = clip(file.name || 'archivo', 120);
  const mime = normalizeMime(file.type, filename);
  let kind = form.get('as') === 'document' ? 'document' : kindForMime(mime);
  const rule = SEND_RULES[kind];
  if (file.size > rule.max) {
    const mb = Math.round(rule.max / 1048576);
    if (kind !== 'document' && file.size <= SEND_RULES.document.max) fail(413, `Pasa de ${mb} MB. Envíalo como documento.`, { can_document: true });
    fail(413, `El archivo pasa de ${mb} MB.`);
  }
  const t = now();
  const r = await c.env.DB.prepare(
    `INSERT INTO messages (chat_id, store_id, direction, sender, user_id, type, body, media_mime, media_name, media_size, media_status, status, created_at, updated_at)
     VALUES (?, ?, 'out', 'ase', ?, ?, ?, ?, ?, ?, 'ok', 'sending', ?, ?)`
  ).bind(chat.id, store.id, u.id, kind, caption || null, mime, filename, file.size, t, t).run();
  const id = r.meta.last_row_id;
  const key = mediaKey(store.id, chat.id, id);
  await c.env.MEDIA.put(key, await file.arrayBuffer(), { httpMetadata: { contentType: mime } });
  await c.env.DB.prepare('UPDATE messages SET media_key = ? WHERE id = ?').bind(key, id).run();
  const msg = { id, type: kind, body: caption || null, media_key: key, media_mime: mime, media_name: filename };
  return c.json({ message: await deliver(c.env, store, chat, msg) });
});

/* ---------- Respuestas rápidas, stickers y plantillas desde el chat ---------- */
async function insertOut(env, store, chat, u, { type, body, key, mime, name, size, extra }) {
  const obj = key ? await env.MEDIA.get(key) : null;
  if (key && !obj) fail(404, 'Uno de los archivos ya no está guardado.');
  const t = now();
  const r = await env.DB.prepare(
    `INSERT INTO messages (chat_id, store_id, direction, sender, user_id, type, body, media_mime, media_name, media_size, media_status, status, extra, created_at, updated_at)
     VALUES (?, ?, 'out', 'ase', ?, ?, ?, ?, ?, ?, ?, 'sending', ?, ?, ?)`
  ).bind(chat.id, store.id, u.id, type, body || null, mime || null, name || null, size || null, key ? 'ok' : null, extra ? JSON.stringify(extra) : null, t, t).run();
  const id = r.meta.last_row_id;
  let mkey = null;
  if (key) {
    // Copia propia del archivo para este mensaje (si borran la respuesta rápida, el chat no pierde la foto)
    mkey = mediaKey(store.id, chat.id, id);
    await env.MEDIA.put(mkey, await obj.arrayBuffer(), { httpMetadata: { contentType: mime } });
    await env.DB.prepare('UPDATE messages SET media_key = ? WHERE id = ?').bind(mkey, id).run();
  }
  return { id, type, body: body || null, media_key: mkey, media_mime: mime, media_name: name };
}

api.post('/chats/:id/rapida', async (c) => {
  const { chat, store } = await chatFor(c, c.req.param('id'));
  const u = await requireUser(c);
  const b = await body(c);
  const qr = await c.env.DB.prepare('SELECT * FROM quick_replies WHERE id = ? AND store_id = ?').bind(Number(b.id), store.id).first();
  if (!qr) fail(404, 'Esa respuesta rápida ya no existe.');
  checkCanSend(store, chat);
  await pauseForHuman(c.env, chat);
  let media = [];
  try {
    media = JSON.parse(qr.media || '[]');
  } catch {}
  const skip = new Set((b.quitar || []).map(String));
  media = media.filter((m) => !skip.has(m.id));
  const text = String(b.texto ?? qr.texto ?? '').trim().slice(0, 4096);
  // Un solo archivo (foto o video) + texto corto → el texto va como pie de foto, en una sola burbuja
  const asCap = b.pie !== false && media.length === 1 && ['image', 'video', 'document'].includes(media[0].kind) && text && text.length <= 1024;
  const out = [];
  for (const [i, m] of media.entries()) {
    const msg = await insertOut(c.env, store, chat, u, { type: m.kind, body: asCap && i === 0 ? text : null, key: m.key, mime: m.mime, name: m.name, size: m.size, extra: { rapida: qr.id } });
    out.push(await deliver(c.env, store, chat, msg));
  }
  if (text && !asCap) {
    const msg = await insertOut(c.env, store, chat, u, { type: 'text', body: text, extra: { rapida: qr.id } });
    out.push(await deliver(c.env, store, chat, msg));
  }
  if (!out.length) fail(400, 'Esa respuesta rápida está vacía.');
  await c.env.DB.prepare('UPDATE quick_replies SET uses = uses + 1 WHERE id = ?').bind(qr.id).run();
  return c.json({ messages: out });
});

api.post('/chats/:id/sticker', async (c) => {
  const { chat, store } = await chatFor(c, c.req.param('id'));
  const u = await requireUser(c);
  const b = await body(c);
  const stk = await c.env.DB.prepare('SELECT * FROM stickers WHERE id = ? AND store_id = ?').bind(Number(b.sticker_id), store.id).first();
  if (!stk) fail(404, 'Ese sticker ya no existe.');
  checkCanSend(store, chat);
  await pauseForHuman(c.env, chat);
  const msg = await insertOut(c.env, store, chat, u, { type: 'sticker', key: stk.media_key, mime: 'image/webp', name: 'sticker.webp', size: stk.size, extra: { animated: !!stk.animated } });
  const m = await deliver(c.env, store, chat, msg);
  await c.env.DB.prepare('UPDATE stickers SET uses = uses + 1, last_used_at = ? WHERE id = ?').bind(now(), stk.id).run();
  return c.json({ message: m });
});

// Plantilla aprobada por Meta: se puede mandar aunque pasaron las 24 h (tiene costo)
api.post('/chats/:id/plantilla', async (c) => {
  const { chat, store } = await chatFor(c, c.req.param('id'));
  const u = await requireUser(c);
  if (store.status !== 'activo') fail(409, 'Este número todavía no está conectado.');
  const ct = c.req.header('content-type') || '';
  let b;
  let file = null;
  if (ct.includes('multipart/form-data')) {
    const f = await c.req.formData();
    b = JSON.parse(String(f.get('data') || '{}'));
    const x = f.get('file');
    if (x && typeof x !== 'string') file = x;
  } else b = await body(c);
  const list = await listTemplates(c.env, store);
  const tpl = list.find((t) => t.name === b.name && (!b.language || t.language === b.language));
  if (!tpl) fail(404, 'Esa plantilla ya no existe en Meta.');
  if (tpl.status !== 'APPROVED') fail(409, 'Esa plantilla todavía no está aprobada por Meta.');
  const sh = tplShape(tpl);
  const params = sh.vars.map((n, i) => String(b.params?.[i] ?? '').trim());
  if (params.some((x) => !x)) fail(400, 'Llena todos los datos de la plantilla.');
  let headerKind = null;
  let mkey = null;
  let mime = null;
  let bytes = null;
  if (sh.header && (sh.header.format === 'IMAGE' || sh.header.format === 'VIDEO')) {
    headerKind = sh.header.format === 'IMAGE' ? 'image' : 'video';
    if (file) {
      bytes = await file.arrayBuffer();
      mime = String(file.type || '').split(';')[0] || (headerKind === 'image' ? 'image/jpeg' : 'video/mp4');
    } else {
      const loc = await c.env.DB.prepare('SELECT media_key, media_mime FROM wa_templates WHERE store_id = ? AND name = ?').bind(store.id, tpl.name).first();
      const obj = loc?.media_key ? await c.env.MEDIA.get(loc.media_key) : null;
      if (!obj) fail(400, headerKind === 'image' ? 'Esta plantilla lleva una foto: elige la foto para mandarla.' : 'Esta plantilla lleva un video: elige el video para mandarlo.');
      bytes = await obj.arrayBuffer();
      mime = loc.media_mime;
    }
  } else if (sh.header?.format && sh.header.format !== 'TEXT') fail(400, 'Esta plantilla lleva un archivo que todavía no se puede mandar desde aquí.');
  const fill = (s) => s.replace(/\{\{(\d+)\}\}/g, (_, n) => params[sh.vars.indexOf(Number(n))] ?? '');
  const text = [sh.header?.format === 'TEXT' && sh.header.text ? `*${sh.header.text}*` : '', fill(sh.body), sh.footer ? `_${sh.footer}_` : ''].filter(Boolean).join('\n\n');
  const t = now();
  const extra = { template: tpl.name, category: tpl.category, ...(sh.buttons.length ? { opciones: sh.buttons.map((x) => x.text) } : {}) };
  const ins = await c.env.DB.prepare(
    `INSERT INTO messages (chat_id, store_id, direction, sender, user_id, type, body, media_mime, media_status, status, extra, created_at, updated_at)
     VALUES (?, ?, 'out', 'ase', ?, ?, ?, ?, ?, 'sending', ?, ?, ?)`
  ).bind(chat.id, store.id, u.id, headerKind || 'text', text, mime, headerKind ? 'ok' : null, JSON.stringify(extra), t, t).run();
  const id = ins.meta.last_row_id;
  try {
    let headerId = null;
    if (bytes) {
      mkey = mediaKey(store.id, chat.id, id);
      await c.env.MEDIA.put(mkey, bytes, { httpMetadata: { contentType: mime } });
      await c.env.DB.prepare('UPDATE messages SET media_key = ? WHERE id = ?').bind(mkey, id).run();
      headerId = await uploadMedia(c.env, store, bytes, mime, headerKind === 'image' ? 'foto.jpg' : 'video.mp4');
    }
    const wamid = await sendTemplateFull(c.env, store, chat.wa_id, { name: tpl.name, language: tpl.language, headerKind, headerId, params });
    await c.env.DB.prepare("UPDATE messages SET wamid = ?, status = 'sent', error = NULL, updated_at = ? WHERE id = ?").bind(wamid, now(), id).run();
  } catch (e) {
    await c.env.DB.prepare("UPDATE messages SET status = 'failed', error = ?, updated_at = ? WHERE id = ?").bind(clip(e.message, 300), now(), id).run();
  }
  await afterSend(c.env, store, chat, 'text', '📋 ' + fill(sh.body));
  const row = await c.env.DB.prepare(`SELECT ${MSG_COLS} FROM messages m LEFT JOIN users u ON u.id = m.user_id WHERE m.id = ?`).bind(id).first();
  return c.json({ message: shapeMsg(row) });
});

// 🗑️ (26 dic, Jordan) Eliminar un mensaje como en WhatsApp. La API de Meta no deja borrarlo del celular de la clienta: se
// quita de Control Total (el bot tampoco lo lee). Lo original queda en extra.eliminado por si fue sin querer (Deshacer).
async function vistaPrevia(env, chatId) {
  const l = await env.DB.prepare("SELECT type, body FROM messages WHERE chat_id = ? AND sender != 'sys' AND type != 'eliminado' ORDER BY id DESC LIMIT 1").bind(chatId).first();
  await env.DB.prepare('UPDATE chats SET last_preview = ?, updated_at = ? WHERE id = ?').bind(l ? preview(l.type, l.body) : null, now(), chatId).run();
}
const mensajeDe = async (c) => {
  const m = await c.env.DB.prepare('SELECT * FROM messages WHERE id = ?').bind(Number(c.req.param('id'))).first();
  if (!m) fail(404, 'Ese mensaje no existe.');
  return { m, ...(await chatFor(c, m.chat_id)) };
};
const mensajeListo = async (c, store, m) => {
  await vistaPrevia(c.env, m.chat_id);
  await bump(c.env, store.id);
  return c.json({ message: shapeMsg(await c.env.DB.prepare(`SELECT ${MSG_COLS} FROM messages m LEFT JOIN users u ON u.id = m.user_id WHERE m.id = ?`).bind(m.id).first()) });
};
api.delete('/messages/:id', async (c) => {
  const u = await requireUser(c);
  const { m, store } = await mensajeDe(c);
  if (m.type !== 'eliminado') {
    const x = m.extra ? JSON.parse(m.extra) : {};
    const extra = { ...(x.pricing ? { pricing: x.pricing } : {}), eliminado: { por: String(u.name || '').split(' ')[0], user_id: u.id, at: now(), antes: { type: m.type, body: m.body, transcript: m.transcript, media_key: m.media_key, extra: m.extra } } };
    await c.env.DB.prepare("UPDATE messages SET type = 'eliminado', body = NULL, transcript = NULL, media_key = NULL, extra = ?, updated_at = ? WHERE id = ? AND type != 'eliminado'").bind(JSON.stringify(extra), now(), m.id).run();
  }
  return mensajeListo(c, store, m);
});
api.post('/messages/:id/restaurar', async (c) => {
  await requireUser(c);
  const { m, store } = await mensajeDe(c);
  const x = m.extra ? JSON.parse(m.extra) : {};
  const a = x.eliminado?.antes;
  if (m.type !== 'eliminado' || !a) fail(400, 'Ese mensaje no está eliminado.');
  const ex = { ...(a.extra ? JSON.parse(a.extra) : {}), ...(x.pricing ? { pricing: x.pricing } : {}) };
  await c.env.DB.prepare('UPDATE messages SET type = ?, body = ?, transcript = ?, media_key = ?, extra = ?, updated_at = ? WHERE id = ?').bind(a.type, a.body, a.transcript, a.media_key, Object.keys(ex).length ? JSON.stringify(ex) : null, now(), m.id).run();
  return mensajeListo(c, store, m);
});
api.post('/messages/:id/retry', async (c) => {
  const m = await c.env.DB.prepare('SELECT * FROM messages WHERE id = ?').bind(Number(c.req.param('id'))).first();
  if (!m) fail(404, 'Ese mensaje no existe.');
  const { chat, store } = await chatFor(c, m.chat_id);
  if (m.type === 'eliminado' || m.direction !== 'out' || m.status !== 'failed') fail(400, 'Solo se reintentan mensajes que fallaron.');
  // Aviso automático que salió como plantilla: se vuelve a mandar la plantilla (sirve con la ventana cerrada)
  if (/"template"/.test(m.extra || '')) {
    try {
      await retryAutoTemplate(c.env, store, chat, m);
    } catch (e) {
      await c.env.DB.prepare("UPDATE messages SET status = 'failed', error = ?, updated_at = ? WHERE id = ?").bind(clip(e.message, 300), now(), m.id).run();
    }
    const row = await c.env.DB.prepare(`SELECT ${MSG_COLS} FROM messages m LEFT JOIN users u ON u.id = m.user_id WHERE m.id = ?`).bind(m.id).first();
    return c.json({ message: shapeMsg(row) });
  }
  checkCanSend(store, chat);
  await c.env.DB.prepare("UPDATE messages SET status = 'sending', error = NULL, updated_at = ? WHERE id = ?").bind(now(), m.id).run();
  return c.json({ message: await deliver(c.env, store, chat, m) });
});

// Sirve fotos, audios y videos (con soporte de "Range" para que el video se pueda adelantar)
api.get('/media/:id', async (c) => {
  const m = await c.env.DB.prepare('SELECT id, chat_id, media_id, media_key, media_mime, media_name FROM messages WHERE id = ?').bind(Number(c.req.param('id'))).first();
  if (!m) fail(404, 'No existe.');
  const { store } = await chatFor(c, m.chat_id);
  let key = m.media_key;
  if (!key) {
    if (!m.media_id) fail(404, 'Este mensaje no tiene archivo.');
    try {
      key = await fetchMediaToR2(c.env, store, m);
    } catch (e) {
      fail(502, 'No se pudo bajar el archivo de WhatsApp: ' + e.message);
    }
  }
  const range = c.req.header('range');
  const obj = await c.env.MEDIA.get(key, range ? { range: c.req.raw.headers } : undefined);
  if (!obj) fail(404, 'El archivo ya no está guardado.');
  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  headers.set('Content-Type', m.media_mime || headers.get('Content-Type') || 'application/octet-stream');
  headers.set('Cache-Control', 'private, max-age=31536000, immutable');
  headers.set('Accept-Ranges', 'bytes');
  headers.set('ETag', obj.httpEtag);
  if (m.media_name) headers.set('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(m.media_name)}`);
  if (range && obj.range) {
    const off = obj.range.offset ?? 0;
    const len = obj.range.length ?? obj.size - off;
    headers.set('Content-Range', `bytes ${off}-${off + len - 1}/${obj.size}`);
    headers.set('Content-Length', String(len));
    return new Response(obj.body, { status: 206, headers });
  }
  headers.set('Content-Length', String(obj.size));
  return new Response(obj.body, { headers });
});

api.route('/', botApi);
api.route('/', reportesApi);
api.route('/', gananciaApi);
api.route('/', pedidosApi);
api.route('/', billingApi);
api.route('/', enviosApi);
api.route('/', asistenteApi);
api.route('/', carritosApi);
api.route('/', respuestasApi);
api.route('/', pagosApi);
api.route('/', gastoApi);
api.route('/', productividadApi);

export default api;
