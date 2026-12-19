// Registro de alumnos, «Mi plan» y Panel Suyon (solo administrador)
import { agregarToken, quitarToken, syncEmpresa, infoMetaAds, ajustesMetaAds } from './metaads.js';
import { dbTop } from './dbwrap.js';
import { listaCobranzas, provVigente } from './cobranza.js';
import { loadAutos } from './automations.js';
import { Hono } from 'hono';
import { now, fail, hashPassword, insertStore, RUBROS, randomToken, sha256hex, localDay } from './util.js';
import { requireUser, companyFor, createSession } from './auth.js';
import { loadPlan, savePlan, billingOf, statusOf, addPayment, usageOf, priceOf, optionsOf } from './billing.js';
import { loadLanding, setVideo, removeVideo, addTestimonio, removeTestimonio } from './landing-data.js';
import { loadShalom, saveShalom, shalomGet, syncAgencies, findAgencies, agencyStats, track, baseOf, syncOlva, olvaStats } from './shalom.js';
import { loadSaldo, setSaldo, estadoIA, marcarSinSaldo, marcarRespondio } from './saldo.js';
import { reactivarTrabados } from './bot.js';
import { trackOlva } from './olva.js';
import { repararGuia, recibidasPorShalom } from './rastreo.js';
import { graphCall } from './whatsapp.js';
import { loadWallet, saveWallet, addRecarga, iaInfoOf, saveCompanyKey, removeCompanyKey, testAnthropicKey } from './billetera.js';
import { mailReady, sendCode } from './correo.js';
import { probarClave, guardarCfg as shpGuardarCfg, cfgDe as shpCfgDe, CONTENIDOS as SHP_CONTENIDOS, DECLARACIONES as SHP_DECLARACIONES } from './crearguias.js';
import { shpCall, shpInstanceFor, shpError, shpInfo, saveShpKey, removeShpKey, conectar as shpConectar, revisar as shpRevisar, desconectar as shpDesconectar } from './shalompro.js';
import { loadAgenda, saveAgenda, freeSlots, bookDemo, dayLabel, timeLabel, gcalLink, DEMO_STATUS } from './agenda.js';

const r = new Hono();
const DAY = 864e5;
const body = async (c) => {
  try {
    return await c.req.json();
  } catch {
    return {};
  }
};
const txt = (v, n) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, n);
const cleanEmail = (e) => String(e || '').trim().toLowerCase();

async function requireAdmin(c) {
  const u = await requireUser(c);
  if (!u.is_admin) fail(403, 'Solo el administrador de Control Total puede ver esto.');
  return u;
}

// Datos públicos para la pantalla de registro
r.get('/registro', async (c) => {
  const p = await loadPlan(c.env);
  return c.json({ open: !!p.signup_open, trial_days: p.trial_days, base: p.base, per_number: p.per_number, per_user: p.per_user, currency: 'PEN' });
});

// Un alumno crea su cuenta: empresa nueva en prueba gratis
r.post('/registro', async (c) => {
  const p = await loadPlan(c.env);
  if (!p.signup_open) fail(403, 'El registro está cerrado por ahora. Pide una invitación.');
  const b = await body(c);
  if (b.website) fail(400, 'No se pudo crear la cuenta.'); // trampa para robots
  const email = cleanEmail(b.email);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) fail(400, 'Escribe un correo válido.');
  if (String(b.password || '').length < 8) fail(400, 'La contraseña debe tener al menos 8 caracteres.');
  const name = txt(b.name, 60);
  const company = txt(b.company, 60);
  if (!name) fail(400, 'Escribe tu nombre.');
  if (!company) fail(400, 'Escribe el nombre de tu marca o tienda.');
  const phone = String(b.phone || '').replace(/[^\d+]/g, '').slice(0, 20) || null;
  const db = c.env.DB;
  if (await db.prepare('SELECT 1 FROM users WHERE email = ?').bind(email).first()) fail(409, 'Ese correo ya tiene cuenta. Entra con tu contraseña.');
  const t = now();
  const { hash, salt } = await hashPassword(b.password);
  const u = await db.prepare('INSERT INTO users (email, name, pass_hash, pass_salt, is_admin, created_at) VALUES (?, ?, ?, ?, 0, ?)').bind(email, name, hash, salt, t).run();
  const userId = u.meta.last_row_id;
  const co = await db.prepare("INSERT INTO companies (name, created_at, plan_status, trial_ends_at, owner_user_id, contact_phone, created_via) VALUES (?, ?, 'trial', ?, ?, ?, 'registro')")
    .bind(company, t, t + p.trial_days * DAY, userId, phone).run();
  await db.prepare("INSERT INTO memberships (user_id, company_id, role, all_stores, created_at) VALUES (?, ?, 'dueno', 1, ?)").bind(userId, co.meta.last_row_id, t).run();
  // La IA la paga cada alumno con su propia cuenta de Anthropic (la conecta en el asistente o en IA Suyon): sin saldo de regalo
  // Su primera tienda nace con lo que eligió: cómo vende y qué vende. Al entrar le sale el asistente.
  await insertStore(db, co.meta.last_row_id, {
    name: company,
    canal: b.canal === 'shopify' ? 'shopify' : 'mensajes',
    rubro: RUBROS.includes(b.rubro) ? b.rubro : 'ropa',
  });
  await createSession(c, userId);
  // Con correo configurado: primero confirma su correo con un código de 6 números
  if (mailReady(c.env)) {
    await db.prepare('UPDATE users SET email_ok = 0 WHERE id = ?').bind(userId).run();
    await sendCode(c.env, { id: userId, email, name }).catch((e) => console.error('codigo', e));
    return c.json({ ok: true, verificar: true });
  }
  return c.json({ ok: true });
});

// «Mi plan» de la empresa (el dueño lo ve aunque esté vencido)
r.get('/companies/:id/plan', async (c) => {
  const co = await companyFor(c, c.req.param('id'), 'config', { allowBlocked: true });
  const row = await c.env.DB.prepare('SELECT * FROM companies WHERE id = ?').bind(co.id).first();
  const { results: pagos } = await c.env.DB.prepare('SELECT amount, currency, months, method, paid_from, paid_to, created_at FROM payments WHERE company_id = ? ORDER BY id DESC LIMIT 12').bind(co.id).all();
  const p = await loadPlan(c.env);
  return c.json({ plan: await billingOf(c.env, row), pagos, ia: await iaInfoOf(c.env, co.id), contact: p.contact || null });
});

/* ---------- IA del alumno: su propia cuenta de Anthropic ---------- */
r.get('/companies/:id/ia', async (c) => {
  const co = await companyFor(c, c.req.param('id'), 'config', { allowBlocked: true });
  return c.json({ ia: await iaInfoOf(c.env, co.id) });
});

// Gasto de Meta Ads automático (solo el dueño de la empresa): tokens de sus portafolios, cuentas y palabras por tienda
r.get('/companies/:id/meta-ads', async (c) => {
  const co = await companyFor(c, c.req.param('id'), 'config');
  return c.json(await infoMetaAds(c.env, co.id));
});
r.post('/companies/:id/meta-ads/token', async (c) => {
  const co = await companyFor(c, c.req.param('id'), 'config');
  const b = await c.req.json().catch(() => ({}));
  let res;
  try { res = await agregarToken(c.env, co.id, b.token); } catch (e) { fail(400, e.message); }
  // trae de una vez lo de ayer y hoy
  await syncEmpresa(c.env, co.id, [localDay(Date.now() - 86400e3, 'America/Lima'), localDay(Date.now(), 'America/Lima')]).catch(() => null);
  return c.json({ ok: true, ...res, info: await infoMetaAds(c.env, co.id) });
});
r.delete('/companies/:id/meta-ads/token/:tid', async (c) => {
  const co = await companyFor(c, c.req.param('id'), 'config');
  await quitarToken(c.env, co.id, c.req.param('tid'));
  return c.json({ ok: true, info: await infoMetaAds(c.env, co.id) });
});
r.patch('/companies/:id/meta-ads', async (c) => {
  const co = await companyFor(c, c.req.param('id'), 'config');
  await ajustesMetaAds(c.env, co.id, await c.req.json().catch(() => ({})));
  return c.json({ ok: true, info: await infoMetaAds(c.env, co.id) });
});
// Leer ahora (días de Lima; por defecto ayer y hoy; máx 31 días atrás)
r.post('/companies/:id/meta-ads/sync', async (c) => {
  const co = await companyFor(c, c.req.param('id'), 'config');
  const b = await c.req.json().catch(() => ({}));
  const n = Math.min(Math.max(Number(b.dias) || 2, 1), 31);
  const dias = [];
  for (let i = n - 1; i >= 0; i--) dias.push(localDay(Date.now() - i * 86400e3, 'America/Lima'));
  const res = await syncEmpresa(c.env, co.id, dias);
  return c.json({ ...res, info: await infoMetaAds(c.env, co.id) });
});

// Shalom Pro (crear guías por Shalom API): clave sk_ y cuenta de Shalom Pro de la empresa (solo el dueño)
r.get('/companies/:id/shalom-pro', async (c) => {
  const co = await companyFor(c, c.req.param('id'), 'config');
  return c.json({ shalom: await shpInfo(c.env, co.id) });
});
r.put('/companies/:id/shalom-pro/clave', async (c) => {
  const co = await companyFor(c, c.req.param('id'), 'config');
  const b = await c.req.json().catch(() => ({}));
  await saveShpKey(c.env, co.id, b.key);
  return c.json({ shalom: await shpInfo(c.env, co.id) });
});
r.delete('/companies/:id/shalom-pro/clave', async (c) => {
  const co = await companyFor(c, c.req.param('id'), 'config');
  await removeShpKey(c.env, co.id);
  return c.json({ shalom: await shpInfo(c.env, co.id) });
});
r.post('/companies/:id/shalom-pro/conectar', async (c) => {
  const co = await companyFor(c, c.req.param('id'), 'config');
  const b = await c.req.json().catch(() => ({}));
  return c.json({ shalom: await shpConectar(c.env, co.id, b.usuario, b.clave) });
});
r.get('/companies/:id/shalom-pro/ajustes', async (c) => {
  const co = await companyFor(c, c.req.param('id'), 'config');
  return c.json({ ajustes: await shpCfgDe(c.env, co.id), contenidos: SHP_CONTENIDOS, declaraciones: SHP_DECLARACIONES });
});
r.put('/companies/:id/shalom-pro/ajustes', async (c) => {
  const co = await companyFor(c, c.req.param('id'), 'config');
  const b = await c.req.json().catch(() => ({}));
  return c.json({ ajustes: await shpGuardarCfg(c.env, co.id, b) });
});
r.post('/companies/:id/shalom-pro/revisar', async (c) => {
  const co = await companyFor(c, c.req.param('id'), 'config');
  return c.json({ shalom: await shpRevisar(c.env, co.id) });
});
r.post('/companies/:id/shalom-pro/desconectar', async (c) => {
  const co = await companyFor(c, c.req.param('id'), 'config');
  await shpDesconectar(c.env, co.id);
  return c.json({ shalom: await shpInfo(c.env, co.id) });
});

r.put('/companies/:id/ia', async (c) => {
  const co = await companyFor(c, c.req.param('id'), 'config', { allowBlocked: true });
  const row = await c.env.DB.prepare('SELECT plan_status FROM companies WHERE id = ?').bind(co.id).first();
  if (!row?.plan_status || row.plan_status === 'free') fail(400, 'Las tiendas de esta empresa ya usan la IA del sistema.');
  const b = await c.req.json().catch(() => ({}));
  try {
    await saveCompanyKey(c.env, co.id, b.key);
  } catch (e) {
    fail(e.status || 400, e.message);
  }
  await c.env.DB.prepare('UPDATE stores SET rev = rev + 1 WHERE company_id = ?').bind(co.id).run();
  return c.json({ ia: await iaInfoOf(c.env, co.id) });
});

r.delete('/companies/:id/ia', async (c) => {
  const co = await companyFor(c, c.req.param('id'), 'config', { allowBlocked: true });
  await removeCompanyKey(c.env, co.id);
  return c.json({ ia: await iaInfoOf(c.env, co.id) });
});

/* ---------- Panel Suyon → Billetera IA ---------- */
r.get('/admin/billetera', async (c) => {
  await requireAdmin(c);
  const { results } = await c.env.DB.prepare(
    `SELECT co.id, co.name, co.plan_status, co.ia_saldo, co.ia_gastado, co.contact_phone,
       (SELECT COALESCE(SUM(amount), 0) FROM ia_recargas r WHERE r.company_id = co.id AND r.method != 'regalo') AS recargado
     FROM companies co WHERE co.plan_status IS NOT NULL AND co.plan_status != 'free' ORDER BY co.ia_saldo ASC LIMIT 500`
  ).all();
  const w = await loadWallet(c.env);
  const tot = results.reduce((a, x) => ({ recargado: a.recargado + (x.recargado || 0), gastado: a.gastado + (x.ia_gastado || 0) }), { recargado: 0, gastado: 0 });
  // Lo que ganó Jordan = lo cobrado a los alumnos − lo que costó (sin su margen)
  const costo = tot.gastado / (1 + w.margen / 100);
  return c.json({ wallet: w, empresas: results.map((x) => ({ ...x, ia_saldo: Math.round(x.ia_saldo * 100) / 100, ia_gastado: Math.round(x.ia_gastado * 100) / 100 })),
    resumen: { recargado: Math.round(tot.recargado * 100) / 100, gastado: Math.round(tot.gastado * 100) / 100, ganancia: Math.round((tot.gastado - costo) * 100) / 100 } });
});
r.patch('/admin/billetera', async (c) => {
  await requireAdmin(c);
  return c.json({ wallet: await saveWallet(c.env, await body(c)) });
});

/* ---------- Panel Suyon (administrador) ---------- */

r.get('/admin/plan', async (c) => {
  await requireAdmin(c);
  return c.json({ plan: await loadPlan(c.env) });
});

r.patch('/admin/plan', async (c) => {
  await requireAdmin(c);
  return c.json({ plan: await savePlan(c.env, await body(c)) });
});

r.get('/admin/empresas', async (c) => {
  await requireAdmin(c);
  const db = c.env.DB;
  const plan = await loadPlan(c.env);
  const { results } = await db.prepare(
    `SELECT co.*, u.email AS owner_email, u.name AS owner_name,
       (SELECT COUNT(*) FROM stores s WHERE s.company_id = co.id) AS numbers,
       (SELECT COUNT(*) FROM stores s WHERE s.company_id = co.id AND s.status = 'activo') AS conectados,
       (SELECT COUNT(*) FROM memberships m WHERE m.company_id = co.id AND m.role != 'dueno') AS users,
       (SELECT MAX(s.last_webhook_at) FROM stores s WHERE s.company_id = co.id) AS last_activity,
       (SELECT COALESCE(SUM(p.amount), 0) FROM payments p WHERE p.company_id = co.id) AS cobrado
     FROM companies co
     LEFT JOIN users u ON u.id = COALESCE(co.owner_user_id, (SELECT m.user_id FROM memberships m WHERE m.company_id = co.id AND m.role = 'dueno' ORDER BY m.created_at LIMIT 1))
     ORDER BY co.id DESC LIMIT 500`
  ).all();
  const empresas = results.map((x) => {
    const st = statusOf(x, plan);
    const price = priceOf(plan, { numbers: x.numbers, users: x.users });
    return {
      id: x.id, name: x.name, owner_email: x.owner_email, owner_name: x.owner_name, contact_phone: x.contact_phone, created_at: x.created_at, created_via: x.created_via,
      plan_status: x.plan_status, state: st.state, blocked: st.blocked, until: st.until, days_left: st.days_left,
      numbers: x.numbers, conectados: x.conectados, users: x.users, monthly: price.monthly, options: optionsOf(plan, { numbers: x.numbers, users: x.users }).map((o) => ({ months: o.months, total: o.total })), last_activity: x.last_activity, cobrado: x.cobrado, note: x.plan_note,
    };
  });
  const sum = (f) => empresas.filter(f).length;
  return c.json({
    plan,
    empresas,
    resumen: {
      total: empresas.length,
      prueba: sum((e) => e.state === 'trial'),
      pagando: sum((e) => e.state === 'active' || e.state === 'grace'),
      vencidas: sum((e) => e.blocked),
      gratis: sum((e) => e.state === 'free'),
      mensual: Math.round(empresas.filter((e) => e.state === 'active' || e.state === 'grace').reduce((a, e) => a + e.monthly, 0) * 100) / 100,
    },
  });
});

r.post('/admin/empresas/:id', async (c) => {
  const admin = await requireAdmin(c);
  const db = c.env.DB;
  const co = await db.prepare('SELECT * FROM companies WHERE id = ?').bind(Number(c.req.param('id'))).first();
  if (!co) fail(404, 'Esa empresa no existe.');
  const b = await body(c);
  const t = now();
  switch (b.action) {
    case 'pagado': {
      const usage = await usageOf(c.env, co.id);
      const plan = await loadPlan(c.env);
      const amount = b.amount != null && b.amount !== '' ? Number(b.amount) : priceOf(plan, usage, Number(b.months) || 1).total;
      await addPayment(c.env, co, { months: b.months, amount, method: b.method || 'yape', note: b.note, userId: admin.id });
      break;
    }
    case 'dias': {
      const d = Math.min(Math.max(Math.round(Number(b.days) || 0), 1), 365);
      if (co.plan_status === 'trial') await db.prepare('UPDATE companies SET trial_ends_at = ? WHERE id = ?').bind(Math.max(co.trial_ends_at || t, t) + d * DAY, co.id).run();
      else await db.prepare("UPDATE companies SET plan_status = 'active', paid_until = ? WHERE id = ?").bind(Math.max(co.paid_until || t, t) + d * DAY, co.id).run();
      break;
    }
    case 'gratis':
      await db.prepare("UPDATE companies SET plan_status = 'free' WHERE id = ?").bind(co.id).run();
      break;
    case 'prueba': {
      const plan = await loadPlan(c.env);
      await db.prepare("UPDATE companies SET plan_status = 'trial', trial_ends_at = ? WHERE id = ?").bind(t + plan.trial_days * DAY, co.id).run();
      break;
    }
    case 'bloquear':
      await db.prepare("UPDATE companies SET plan_status = 'blocked' WHERE id = ?").bind(co.id).run();
      break;
    // Botar = no puede entrar ni le responde el bot (sus datos se quedan); Volver a dejar entrar = como estaba antes
    case 'botar':
    case 'descartar':
      await db.prepare(`UPDATE companies SET prev_status = CASE WHEN COALESCE(plan_status, 'free') = 'blocked' THEN prev_status ELSE COALESCE(plan_status, 'free') END,
          plan_status = 'blocked', descartada = ? WHERE id = ?`).bind(b.action === 'descartar' ? 1 : co.descartada || 0, co.id).run();
      break;
    case 'readmitir':
    case 'recuperar':
      await db.prepare(`UPDATE companies SET plan_status = CASE WHEN plan_status = 'blocked' THEN COALESCE(prev_status, 'trial') ELSE plan_status END,
          trial_ends_at = CASE WHEN plan_status = 'blocked' AND COALESCE(prev_status, 'trial') = 'trial' AND COALESCE(trial_ends_at, 0) < ? THEN ? ELSE trial_ends_at END,
          prev_status = NULL, descartada = 0 WHERE id = ?`).bind(t, t + 3 * DAY, co.id).run();
      break;
    case 'nota':
      await db.prepare('UPDATE companies SET plan_note = ? WHERE id = ?').bind(String(b.note || '').slice(0, 500) || null, co.id).run();
      break;
    case 'recarga': {
      try {
        await addRecarga(c.env, co.id, { amount: b.amount, method: b.method, note: b.note, userId: admin.id });
      } catch (er) {
        fail(400, er.message);
      }
      break;
    }
    case 'clave': {
      // El alumno olvidó su contraseña: enlace para que ponga una nueva (vale 2 días, se usa una vez)
      const owner = await db.prepare("SELECT u.id, u.email, u.name FROM users u WHERE u.id = COALESCE(?, (SELECT m.user_id FROM memberships m WHERE m.company_id = ? AND m.role = 'dueno' ORDER BY m.created_at LIMIT 1))")
        .bind(co.owner_user_id || null, co.id).first();
      if (!owner) fail(404, 'Esa empresa no tiene dueño.');
      const token = randomToken(24);
      await db.prepare('INSERT INTO password_resets (token_hash, user_id, created_by, expires_at) VALUES (?, ?, ?, ?)').bind(await sha256hex(token), owner.id, admin.id, t + 2 * DAY).run();
      const origin = String(c.env.PUBLIC_URL || new URL(c.req.url).origin).replace(/\/+$/, '');
      return c.json({ ok: true, link: `${origin}/clave/${token}`, email: owner.email, name: owner.name, phone: co.contact_phone || null });
    }
    default:
      fail(400, 'Acción desconocida.');
  }
  return c.json({ ok: true });
});

/* ---------- Alumnos (Configuración → Alumnos, solo administrador) ---------- */

// Empresas de las que el administrador NO es miembro, con su correo, sus tiendas y su equipo
r.get('/admin/alumnos', async (c) => {
  const admin = await requireAdmin(c);
  const db = c.env.DB;
  const plan = await loadPlan(c.env);
  const [cos, sts, mem, mias] = await Promise.all([
    db.prepare(
      `SELECT co.*, u.email AS owner_email, u.name AS owner_name FROM companies co
       LEFT JOIN users u ON u.id = COALESCE(co.owner_user_id, (SELECT m.user_id FROM memberships m WHERE m.company_id = co.id AND m.role = 'dueno' ORDER BY m.created_at LIMIT 1))
       WHERE co.id NOT IN (SELECT company_id FROM memberships WHERE user_id = ?) ORDER BY co.id DESC LIMIT 500`
    ).bind(admin.id).all(),
    db.prepare(
      `SELECT s.id, s.company_id, s.name, s.phone_display, s.status, s.canal, s.rubro, s.last_webhook_at, s.created_at,
         (SELECT COUNT(*) FROM chats ch WHERE ch.store_id = s.id AND ch.sim = 0 AND ch.created_at > ?) AS chats_7d
       FROM stores s ORDER BY s.id`
    ).bind(now() - 7 * DAY).all(),
    db.prepare('SELECT m.company_id, m.role, u.email, u.name FROM memberships m JOIN users u ON u.id = m.user_id ORDER BY m.created_at').all(),
    db.prepare('SELECT company_id FROM memberships WHERE user_id = ?').bind(admin.id).all(),
  ]);
  const byCo = (rows, id) => rows.filter((x) => x.company_id === id);
  const tienda = (s) => ({ id: s.id, name: s.name, phone: s.phone_display || null, status: s.status, canal: s.canal, rubro: s.rubro, last: s.last_webhook_at || null, chats_7d: s.chats_7d, created_at: s.created_at });
  const alumnos = cos.results.map((co) => {
    const st = statusOf(co, plan);
    const tiendas = byCo(sts.results, co.id).map(tienda);
    return {
      id: co.id, name: co.name, owner_email: co.owner_email, owner_name: co.owner_name, phone: co.contact_phone || null, created_at: co.created_at, created_via: co.created_via,
      state: st.state, blocked: st.blocked, days_left: st.days_left, descartada: !!co.descartada, botado: co.plan_status === 'blocked', note: co.plan_note || null,
      ia: !!co.ia_key_enc, last: Math.max(0, ...tiendas.map((t) => t.last || 0)) || null,
      tiendas, equipo: byCo(mem.results, co.id).map((m) => ({ email: m.email, name: m.name, role: m.role })),
    };
  });
  const propias = new Set(mias.results.map((x) => x.company_id));
  const misTiendas = sts.results.filter((s) => propias.has(s.company_id)).map(tienda);
  const empresas = (await db.prepare(
    `SELECT co.id, co.name, u.email FROM companies co LEFT JOIN users u ON u.id = COALESCE(co.owner_user_id, (SELECT m.user_id FROM memberships m WHERE m.company_id = co.id AND m.role = 'dueno' ORDER BY m.created_at LIMIT 1)) ORDER BY co.id`
  ).all()).results;
  return c.json({ alumnos, mis_tiendas: misTiendas, empresas: empresas.map((x) => ({ id: x.id, name: x.name, email: x.email || null, mia: propias.has(x.id) })) });
});

// Pasar una tienda (con todos sus chats, pedidos, bot y número) a otra empresa. Sin `run` solo muestra qué pasará.
r.post('/admin/tiendas/:id/mover', async (c) => {
  await requireAdmin(c);
  const db = c.env.DB;
  const b = await body(c);
  const st = await db.prepare('SELECT id, name, company_id, phone_display FROM stores WHERE id = ?').bind(Number(c.req.param('id'))).first();
  if (!st) fail(404, 'Esa tienda no existe.');
  const to = await db.prepare(
    `SELECT co.id, co.name, u.email FROM companies co LEFT JOIN users u ON u.id = COALESCE(co.owner_user_id, (SELECT m.user_id FROM memberships m WHERE m.company_id = co.id AND m.role = 'dueno' ORDER BY m.created_at LIMIT 1)) WHERE co.id = ?`
  ).bind(Number(b.company_id)).first();
  if (!to) fail(404, 'Esa empresa no existe.');
  if (to.id === st.company_id) fail(400, 'La tienda ya es de esa empresa.');
  const from = await db.prepare('SELECT id, name FROM companies WHERE id = ?').bind(st.company_id).first();
  // Quienes la veían por ser del equipo de la otra empresa dejan de verla
  const { results: pierden } = await db.prepare(
    `SELECT u.email FROM member_stores ms JOIN users u ON u.id = ms.user_id
     WHERE ms.store_id = ? AND ms.user_id NOT IN (SELECT user_id FROM memberships WHERE company_id = ?)`
  ).bind(st.id, to.id).all();
  const out = { tienda: { id: st.id, name: st.name, phone: st.phone_display }, de: from, a: to, pierden_acceso: pierden.map((x) => x.email) };
  if (!b.run) return c.json({ ...out, run: false });
  await db.batch([
    db.prepare('UPDATE stores SET company_id = ?, rev = rev + 1 WHERE id = ?').bind(to.id, st.id),
    db.prepare('DELETE FROM member_stores WHERE store_id = ? AND user_id NOT IN (SELECT user_id FROM memberships WHERE company_id = ?)').bind(st.id, to.id),
  ]);
  return c.json({ ...out, run: true, ok: true });
});

// Apartar tiendas a la empresa propia de un alumno (7 dic: D´Loire y D' Loire Short → James): crea su empresa
// (sin cobro, como estaba), lo deja de dueño y le pasa las tiendas. Sin run solo muestra qué haría.
r.post('/admin/apartar-tiendas', async (c) => {
  await requireAdmin(c);
  const db = c.env.DB;
  const b = await body(c);
  const email = String(b.email || '').trim().toLowerCase();
  const u = await db.prepare('SELECT id, email, name FROM users WHERE lower(email) = ?').bind(email).first();
  if (!u) fail(404, 'No hay ninguna cuenta con ese correo.');
  const ids = [...new Set((b.store_ids || []).map(Number).filter(Boolean))];
  if (!ids.length) fail(400, 'Elige las tiendas.');
  const { results: tiendas } = await db.prepare(`SELECT id, name, company_id FROM stores WHERE id IN (${ids.map(() => '?').join(', ')})`).bind(...ids).all();
  if (tiendas.length !== ids.length) fail(404, 'Alguna tienda no existe.');
  const name = String(b.name || '').trim().slice(0, 60) || tiendas[0].name;
  const out = { usuario: { email: u.email, name: u.name }, empresa: name, tiendas: tiendas.map((t) => ({ id: t.id, name: t.name, de: t.company_id })) };
  if (!b.run) return c.json({ ...out, run: false });
  const t = now();
  const co = await db.prepare("INSERT INTO companies (name, created_at, plan_status, owner_user_id, created_via) VALUES (?, ?, 'free', ?, 'apartada') RETURNING id").bind(name, t, u.id).first();
  const stmts = [
    db.prepare("INSERT INTO memberships (user_id, company_id, role, all_stores, created_at) VALUES (?, ?, 'dueno', 1, ?)").bind(u.id, co.id, t),
  ];
  for (const st of tiendas) {
    stmts.push(db.prepare('UPDATE stores SET company_id = ?, rev = rev + 1 WHERE id = ?').bind(co.id, st.id));
    stmts.push(db.prepare('DELETE FROM member_stores WHERE store_id = ? AND user_id != ?').bind(st.id, u.id));
  }
  await db.batch(stmts);
  // Si en su empresa anterior ya no le queda ninguna tienda (y no era dueño), sale de esa empresa
  for (const from of [...new Set(tiendas.map((x) => x.company_id))]) {
    const m = await db.prepare('SELECT role FROM memberships WHERE user_id = ? AND company_id = ?').bind(u.id, from).first();
    const quedan = await db.prepare('SELECT COUNT(*) AS n FROM member_stores ms JOIN stores s ON s.id = ms.store_id WHERE ms.user_id = ? AND s.company_id = ?').bind(u.id, from).first();
    if (m && m.role !== 'dueno' && !quedan.n) await db.prepare('DELETE FROM memberships WHERE user_id = ? AND company_id = ?').bind(u.id, from).run();
  }
  return c.json({ ...out, company_id: co.id, run: true, ok: true });
});

// Cuánto ocupa todo (7 dic): base de datos (D1, tope 10 GB por base) y archivos (R2, sin tope)
r.get('/admin/almacenamiento', async (c) => {
  await requireAdmin(c);
  const db = c.env.DB;
  const tablas = ['messages', 'chats', 'orders', 'order_events', 'bot_jobs', 'order_jobs', 'notifications', 'ia_usage', 'webhook_log', 'sessions', 'chat_labels', 'shalom_agencies', 'olva_agencies'];
  const filas = {};
  let size = null;
  for (const t of tablas) {
    const r = await db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).all().catch(() => null);
    if (!r) continue;
    filas[t] = r.results[0].n;
    if (r.meta?.size_after) size = r.meta.size_after;
  }
  // Archivos: se cuentan por partes (1000 por vuelta), como mucho 150 vueltas
  let objs = 0;
  let bytes = 0;
  let cursor;
  let completo = true;
  const porCarpeta = {};
  for (let i = 0; i < 150; i++) {
    const l = await c.env.MEDIA.list({ limit: 1000, cursor });
    for (const o of l.objects) {
      objs++;
      bytes += o.size;
      const k = o.key.split('/')[0];
      porCarpeta[k] = (porCarpeta[k] || 0) + o.size;
    }
    if (!l.truncated) break;
    cursor = l.cursor;
    if (i === 149) completo = false;
  }
  return c.json({ base: { bytes: size, tope: 10 * 1024 ** 3, filas }, archivos: { objetos: objs, bytes, completo, por_carpeta: porCarpeta } });
});

// Dar acceso a una cuenta que ya existe, sin invitación (7 dic: Angelo a Sally). Rol «tienda» = dueño de tienda:
// ve y atiende todo lo de esas tiendas (chats, pedidos, bot, configuración de la tienda) sin tocar la empresa.
r.post('/admin/dar-acceso', async (c) => {
  await requireAdmin(c);
  const db = c.env.DB;
  const b = await body(c);
  const u = await db.prepare('SELECT id, email, name FROM users WHERE lower(email) = ?').bind(String(b.email || '').trim().toLowerCase()).first();
  if (!u) fail(404, 'No hay ninguna cuenta con ese correo.');
  const ids = [...new Set((b.store_ids || []).map(Number).filter(Boolean))];
  const { results: tiendas } = ids.length ? await db.prepare(`SELECT id, name, company_id FROM stores WHERE id IN (${ids.map(() => '?').join(', ')})`).bind(...ids).all() : { results: [] };
  if (!tiendas.length || tiendas.length !== ids.length) fail(404, 'Alguna tienda no existe.');
  const coIds = [...new Set(tiendas.map((t) => t.company_id))];
  if (coIds.length > 1) fail(400, 'Las tiendas deben ser de la misma empresa.');
  const role = ['tienda', 'asesora'].includes(b.role) ? b.role : 'tienda';
  const m = await db.prepare('SELECT role FROM memberships WHERE user_id = ? AND company_id = ?').bind(u.id, coIds[0]).first();
  if (m && m.role === 'dueno') return c.json({ ok: true, ya: 'Ya es dueño de esa empresa.' });
  const stmts = [];
  if (!m) stmts.push(db.prepare('INSERT INTO memberships (user_id, company_id, role, all_stores, created_at) VALUES (?, ?, ?, 0, ?)').bind(u.id, coIds[0], role, now()));
  else stmts.push(db.prepare('UPDATE memberships SET role = ?, all_stores = 0 WHERE user_id = ? AND company_id = ?').bind(role, u.id, coIds[0]));
  for (const t of tiendas) stmts.push(db.prepare('INSERT OR IGNORE INTO member_stores (user_id, store_id) VALUES (?, ?)').bind(u.id, t.id));
  await db.batch(stmts);
  return c.json({ ok: true, usuario: u.email, rol: role, tiendas: tiendas.map((t) => t.name), company_id: coIds[0] });
});

// Clave de recojo de un día (10 dic: el miércoles 9 se usó 1212 en vez de la del día). Cambia `orders.clave` de las guías
// subidas ese día (hora de Lima) en las tiendas indicadas; sin run solo cuenta. No toca otros días.
r.post('/admin/shalom-probar', async (c) => {
  const u = await requireAdmin(c);
  const b = await body(c);
  const st = await c.env.DB.prepare('SELECT * FROM stores WHERE id = ?').bind(Number(b.store_id)).first();
  if (!st) fail(404, 'Tienda');
  return c.json(await probarClave(c.env, st, Number(b.order_id), String(b.clave || ''), u?.id || null));
});
// Diagnóstico (19 dic): cada foto de guía y aviso de guía que salió a una clienta desde una fecha, con su pedido y
// los cambios de guía de ese pedido (para ver si a alguien le llegó una guía que no es suya). Solo lectura.
r.get('/admin/guias-mandadas', async (c) => {
  await requireAdmin(c);
  const db = c.env.DB;
  const desde = Number(c.req.query('desde')) || Date.now() - 864e5;
  const { results: ms } = await db.prepare(
    `SELECT m.id, m.chat_id, m.store_id, m.created_at, m.status, m.type, m.media_key, substr(m.body, 1, 160) AS body,
            json_extract(m.extra, '$.auto') AS auto, json_extract(m.extra, '$.order') AS oid, json_extract(m.extra, '$.guia') AS esguia,
            ch.name AS chat_name, ch.wa_id
     FROM messages m JOIN chats ch ON ch.id = m.chat_id
     WHERE m.created_at > ? AND m.direction = 'out'
       AND (json_extract(m.extra, '$.guia') = 1 OR json_extract(m.extra, '$.auto') IN ('enviado', 'guia_foto', 'guia_corregida'))
     ORDER BY m.id LIMIT 600`
  ).bind(desde).all();
  const oids = [...new Set(ms.map((m) => Number(m.oid)).filter(Boolean))];
  const ords = {}, evs = {};
  for (let i = 0; i < oids.length; i += 80) {
    const part = oids.slice(i, i + 80);
    const ph = part.map(() => '?').join(',');
    const { results } = await db.prepare(`SELECT id, number, store_id, chat_id, nombre, dni, sede, status, guia, guia_codigo, guia_foto, guia_ose, enviado_at, created_at FROM orders WHERE id IN (${ph})`).bind(...part).all();
    for (const o of results) ords[o.id] = o;
    const { results: ev } = await db.prepare(`SELECT order_id, created_at, substr(detail, 1, 220) AS detail FROM order_events WHERE order_id IN (${ph}) AND created_at > ? AND (detail LIKE '%uía%' OR detail LIKE '%mostrador%' OR detail LIKE '%Shalom%')`).bind(...part, desde - 3 * 864e5).all();
    for (const e of ev) (evs[e.order_id] = evs[e.order_id] || []).push({ t: e.created_at, d: e.detail });
  }
  return c.json({ desde, total: ms.length, lista: ms.map((m) => ({ ...m, pedido: ords[m.oid] || null, otro_chat: ords[m.oid] ? ords[m.oid].chat_id !== m.chat_id : null, eventos: evs[m.oid] || [] })) });
});

// (19 dic) Quitarle la guía a un pedido que no debe salir (p. ej. un pedido repetido que se registró igual): sin guía,
// sin avisos ni recordatorios, con la marca de Despacho que se diga. La guía en Shalom NO se toca (se anula aparte).
r.post('/admin/quitar-guia', async (c) => {
  const u = await requireAdmin(c);
  const db = c.env.DB;
  const b = await body(c);
  const o = await db.prepare('SELECT * FROM orders WHERE id = ?').bind(Number(b.order_id)).first();
  if (!o) fail(404, 'No encontré el pedido.');
  const estado = String(b.estado || 'cancelado');
  const desp = b.desp === undefined ? 'cancelo' : b.desp || null;
  if (!b.run) return c.json({ ok: true, prueba: true, pedido: { id: o.id, n: o.number, nombre: o.nombre, status: o.status, guia: o.guia, desp: o.desp }, estado, desp });
  const t = now();
  await db.batch([
    db.prepare(`UPDATE orders SET guia = NULL, guia_codigo = NULL, guia_qr = NULL, guia_ose = NULL, guia_estado = NULL, guia_at = NULL, guia_foto = NULL, guia_foto_at = NULL,
      aviso_espera = NULL, clave = NULL, enviado_at = NULL, status = ?, status_at = ?, desp = ?, desp_nota = COALESCE(?, desp_nota), updated_at = ? WHERE id = ?`).bind(estado, t, desp, b.nota || null, t, o.id),
    db.prepare('UPDATE order_jobs SET canceled_at = ? WHERE order_id = ? AND done_at IS NULL AND canceled_at IS NULL').bind(t, o.id),
  ]);
  const { addEvent } = await import('./orders.js');
  await addEvent(c.env, o.id, 'edicion', `Se le quitó la guía ${o.guia_codigo || o.guia || ''} (no debe salir${b.nota ? `: ${b.nota}` : ''}). Queda ${estado}.`, u.id);
  return c.json({ ok: true, guia_quitada: o.guia, ose: o.guia_ose });
});

// (19 dic) Una guía quedó en el pedido de OTRA clienta (cruce por nombre equivocado): se pasa al pedido correcto.
// El pedido correcto queda Enviado con esa guía y se rastrea (si ya está en la agencia, le sale «Llegó a la agencia» con
// su clave). Al pedido equivocado se le quita la guía, se le cancelan los recordatorios y vuelve al estado que se diga.
// Sin run solo muestra los dos pedidos.
r.post('/admin/mover-guia', async (c) => {
  const u = await requireAdmin(c);
  const db = c.env.DB;
  const b = await body(c);
  const de = await db.prepare('SELECT * FROM orders WHERE id = ?').bind(Number(b.de)).first();
  const a = await db.prepare('SELECT * FROM orders WHERE id = ?').bind(Number(b.a)).first();
  if (!de || !a) fail(404, 'No encontré los pedidos.');
  if (!de.guia) fail(400, 'El pedido de origen no tiene guía.');
  if (a.guia) fail(400, `El pedido destino ya tiene la guía ${a.guia}.`);
  const vuelve = String(b.estado || 'validado');
  const ver = (o) => ({ id: o.id, n: o.number, store_id: o.store_id, nombre: o.nombre, dni: o.dni, status: o.status, guia: o.guia, codigo: o.guia_codigo, clave: o.clave });
  if (!b.run) return c.json({ ok: true, prueba: true, de: ver(de), a: ver(a), vuelve });
  const { addEvent, getOrder } = await import('./orders.js');
  const { setOrderStatus } = await import('./automations.js');
  const { trackOrder } = await import('./rastreo.js');
  const t = now();
  // 1) el pedido equivocado: sin guía, sin recordatorios
  await db.batch([
    db.prepare(`UPDATE orders SET guia = NULL, guia_codigo = NULL, guia_qr = NULL, guia_ose = NULL, guia_estado = NULL, guia_at = NULL, guia_foto = NULL, guia_foto_at = NULL,
      aviso_espera = NULL, clave = NULL, enviado_at = NULL, status = ?, status_at = ?, updated_at = ? WHERE id = ?`).bind(vuelve, t, t, de.id),
    db.prepare('UPDATE order_jobs SET canceled_at = ? WHERE order_id = ? AND done_at IS NULL AND canceled_at IS NULL').bind(t, de.id),
  ]);
  await addEvent(c.env, de.id, 'edicion', `Se le quitó la guía ${de.guia_codigo || de.guia}: era de otra clienta (pedido #${a.number}, ${a.nombre || ''}). Vuelve a ${vuelve}.`, u.id);
  // 2) el pedido correcto: con su guía y su clave
  await db.prepare(`UPDATE orders SET guia = ?, guia_codigo = ?, guia_qr = ?, guia_ose = ?, courier = COALESCE(?, courier, 'shalom'), enviado_at = ?, clave = COALESCE(?, clave),
      guia_estado = NULL, guia_foto = NULL, guia_foto_at = NULL, aviso_espera = NULL, updated_at = ? WHERE id = ?`)
    .bind(de.guia, de.guia_codigo, de.guia_qr, de.guia_ose, de.courier, de.enviado_at || t, de.clave, t, a.id).run();
  await addEvent(c.env, a.id, 'edicion', `Guía ${de.guia_codigo || de.guia} pasada desde el pedido #${de.number} (${de.nombre || ''}), donde quedó por error${de.clave ? ` · clave ${de.clave}` : ''}`, u.id);
  const store = await db.prepare('SELECT * FROM stores WHERE id = ?').bind(a.store_id).first();
  let cur = await getOrder(c.env, a.id);
  if (!['enviado', 'en_camino', 'en_agencia'].includes(cur.status)) cur = await setOrderStatus(c.env, store, cur, 'enviado', u.id, 'se le pasó su guía');
  else await db.prepare("UPDATE orders SET status = 'enviado' WHERE id = ?").bind(a.id).run();
  cur = await getOrder(c.env, a.id);
  await trackOrder(c.env, store, cur, u.id).catch(() => {});
  return c.json({ ok: true, de: ver(await getOrder(c.env, de.id)), a: ver(await getOrder(c.env, a.id)) });
});

// Diagnóstico (19 dic): pedidos por id con todos los pedidos de su chat, sus eventos y los últimos mensajes. Solo lectura.
r.get('/admin/pedidos-ver', async (c) => {
  await requireAdmin(c);
  const db = c.env.DB;
  const ids = String(c.req.query('ids') || '').split(',').map(Number).filter(Boolean).slice(0, 10);
  const out = [];
  for (const id of ids) {
    const o = await db.prepare('SELECT o.*, s.name AS tienda FROM orders o JOIN stores s ON s.id = o.store_id WHERE o.id = ?').bind(id).first();
    if (!o) continue;
    const ch = o.chat_id ? await db.prepare('SELECT id, name, wa_id, created_at, last_msg_at, last_inbound_at, bot_vars FROM chats WHERE id = ?').bind(o.chat_id).first() : null;
    const { results: otros } = o.chat_id ? await db.prepare('SELECT id, number, status, modo, guia, sede, created_at, total FROM orders WHERE chat_id = ? ORDER BY id').bind(o.chat_id).all() : { results: [] };
    const { results: ev } = await db.prepare('SELECT created_at, substr(detail, 1, 200) AS d FROM order_events WHERE order_id = ? ORDER BY id').bind(id).all();
    const { results: ms } = o.chat_id ? await db.prepare("SELECT created_at, sender, type, substr(COALESCE(body, transcript, ''), 1, 220) AS body FROM messages WHERE chat_id = ? ORDER BY id DESC LIMIT 40").bind(o.chat_id).all() : { results: [] };
    out.push({ pedido: o, chat: ch, pedidos_chat: otros, eventos: ev, mensajes: ms.reverse() });
  }
  return c.json(out);
});

// Diagnóstico (19 dic): pedidos a los que se les puso una guía a nombre de OTRA persona (cruce por nombre, celular,
// DNI escrito en el chat o casi igual) desde una fecha, y si con la regla nueva (apellido obligatorio) seguiría siendo ella.
r.get('/admin/guias-por-nombre', async (c) => {
  await requireAdmin(c);
  const db = c.env.DB;
  const desde = Number(c.req.query('desde')) || Date.now() - 25 * 864e5;
  const { mismaPersona } = await import('./envios.js');
  const { results } = await db.prepare(
    `SELECT e.order_id, e.created_at, e.detail, o.number, o.store_id, s.name AS tienda, o.chat_id, o.nombre, o.dni, o.status, o.guia, o.guia_codigo, o.guia_estado, o.sede, o.enviado_at, o.clave
     FROM order_events e JOIN orders o ON o.id = e.order_id JOIN stores s ON s.id = o.store_id
     WHERE e.created_at > ? AND (e.detail LIKE 'Guía a nombre de%' OR e.detail LIKE 'La guía dice DNI%') ORDER BY e.id`
  ).bind(desde).all();
  return c.json({ total: results.length, lista: results.map((x) => {
    const m = String(x.detail).match(/^Guía a nombre de (.*?)(?: · DNI (\d+))? \(recoge ella\)/);
    const via = (String(x.detail).match(/la crucé por (.*)$/) || [])[1] || '';
    return { ...x, nombre_guia: m ? m[1] : null, dni_guia: m ? m[2] || null : null, via, sigue: m && m[1] ? mismaPersona(m[1], x.nombre, !!(m[2] && m[2].replace(/^0+/, '') !== String(x.dni || '').replace(/\D/g, '').replace(/^0+/, ''))) : null };
  }) });
});

// Diagnóstico (19 dic): cada guía de la cuenta de Shalom Pro (lista «en camino») comparada con el pedido que la tiene:
// ¿el DNI y el nombre de quien recibe son los del pedido? Solo lectura; 1 operación por página.
r.get('/admin/guias-cruce', async (c) => {
  await requireAdmin(c);
  const db = c.env.DB;
  const inst = await shpInstanceFor(c.env, Number(c.req.query('empresa')) || 1);
  if (!inst) fail(400, 'Sin cuenta de Shalom Pro conectada.');
  const max = Math.min(25, Number(c.req.query('paginas')) || 8);
  const items = [];
  for (let p = 1; p <= max; p++) {
    const res = await shpCall(c.env, inst.key, 'GET', `/account/tracking-list?instanceId=${encodeURIComponent(inst.instanceId)}&page=${p}`);
    if (!res.ok) break;
    const arr = res.data?.data?.items || [];
    items.push(...arr);
    if (!arr.length || p >= (Number(res.data?.data?.meta?.last_page) || 1)) break;
  }
  const dk = (s) => String(s || '').replace(/\D/g, '').replace(/^0+/, '');
  const nn = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z ]/g, ' ').split(/\s+/).filter((w) => w.length > 2);
  const guias = items.map((x) => String(x.guideNumber));
  const ped = {};
  for (let i = 0; i < guias.length; i += 80) {
    const part = guias.slice(i, i + 80);
    const { results } = await db.prepare(`SELECT o.id, o.number, o.store_id, s.name AS tienda, o.chat_id, o.nombre, o.dni, o.guia, o.guia_ose, o.status, o.enviado_at FROM orders o JOIN stores s ON s.id = o.store_id WHERE o.guia IN (${part.map(() => '?').join(',')})`).bind(...part).all();
    for (const o of results) (ped[o.guia] = ped[o.guia] || []).push(o);
  }
  // ?docs=dni1,dni2 → además, las guías de esas personas (por el DNI de quien recibe) y sus pedidos en cualquier tienda
  const docs = String(c.req.query('docs') || '').split(',').map(dk).filter(Boolean);
  // ?nombres=Nombre Apellido|Otro … (y/o ?lugares=juliaca,amarilis) → guías cuyo destinatario se parece (un apellido
  // igual) o que van a esos lugares, y pedidos de agencia de 40 días con ese nombre
  const nombres = String(c.req.query('nombres') || '').split('|').map((s) => s.trim()).filter(Boolean);
  const lugares = String(c.req.query('lugares') || '').split(',').map((s) => nn(s).join(' ')).filter(Boolean);
  if (nombres.length || lugares.length) {
    const { mismaPersona } = await import('./envios.js');
    const sinTilde = (s) => nn(s).join(' ');
    const guiasN = items.filter((x) => nombres.some((n) => mismaPersona(x.receiver?.name, n) > 0 || mismaPersona(n, x.receiver?.name) > 0)
      || lugares.some((l) => sinTilde(`${x.destination?.name} ${x.destination?.address} ${x.destination?.ubigeo}`).includes(l)))
      .map((x) => ({ guia: x.guideNumber, codigo: x.code, fecha: x.shippingDate, destino: x.destination?.name, ubigeo: x.destination?.ubigeo, recibe: x.receiver, status: x.status, pedidos: (ped[String(x.guideNumber)] || []).map((o) => `${o.tienda} #${o.number} ${o.nombre}`) }));
    const { results: pedN } = await db.prepare(`SELECT o.id, o.number, o.store_id, s.name AS tienda, o.chat_id, o.nombre, o.dni, o.status, o.guia, o.sede, o.created_at FROM orders o JOIN stores s ON s.id = o.store_id WHERE o.created_at > ?`).bind(Date.now() - 40 * 864e5).all();
    return c.json({ revisadas: items.length, guias: guiasN, pedidos: pedN.filter((o) => nombres.some((n) => mismaPersona(n, o.nombre) > 0 || mismaPersona(o.nombre, n) > 0)) });
  }
  if (docs.length) {
    const guiasDe = items.filter((x) => docs.includes(dk(x.receiver?.document))).map((x) => ({ guia: x.guideNumber, codigo: x.code, fecha: x.shippingDate, destino: x.destination?.name, recibe: x.receiver, status: x.status, pedidos: (ped[String(x.guideNumber)] || []).map((o) => `${o.tienda} #${o.number} (id ${o.id})`) }));
    const { results: pedDe } = await db.prepare(`SELECT o.id, o.number, o.store_id, s.name AS tienda, o.nombre, o.dni, o.status, o.guia, o.sede, o.created_at FROM orders o JOIN stores s ON s.id = o.store_id WHERE o.modo = 'agencia' AND o.created_at > ? AND o.dni IS NOT NULL`).bind(Date.now() - 40 * 864e5).all();
    return c.json({ revisadas: items.length, guias: guiasDe, pedidos: pedDe.filter((o) => docs.includes(dk(o.dni))) });
  }
  const malos = [], dobles = [];
  let ok = 0, sin = 0;
  for (const x of items) {
    const os = ped[String(x.guideNumber)] || [];
    if (!os.length) { sin++; continue; }
    if (os.length > 1) dobles.push({ guia: x.guideNumber, pedidos: os.map((o) => `${o.tienda} #${o.number}`) });
    for (const o of os) {
      const docOk = dk(x.receiver?.document) && dk(x.receiver?.document) === dk(o.dni);
      const w = new Set(nn(o.nombre));
      const nomOk = nn(x.receiver?.name).some((p) => w.has(p));
      const oseOk = !o.guia_ose || String(o.guia_ose) === String(x.serviceOrderIdEmpresarial || x.id);
      if (docOk && oseOk) { ok++; continue; }
      malos.push({ guia: x.guideNumber, codigo: x.code, fecha: x.shippingDate, destino: x.destination?.name, recibe: x.receiver, ose_shalom: x.serviceOrderIdEmpresarial || x.id,
        pedido: { id: o.id, n: o.number, tienda: o.tienda, store_id: o.store_id, chat_id: o.chat_id, nombre: o.nombre, dni: o.dni, ose: o.guia_ose, status: o.status }, docOk, nomOk, oseOk });
    }
  }
  return c.json({ revisadas: items.length, ok, sin_pedido: sin, malos, dobles });
});

// Diagnóstico (16 dic): todas las guías que creó Control Total en Shalom desde una fecha y en qué quedaron
// (la virtual se usó, Shalom hizo otra en el mostrador, o nunca se movió). Solo lectura.
r.get('/admin/guias-creadas', async (c) => {
  await requireAdmin(c);
  const db = c.env.DB;
  const desde = Number(c.req.query('desde')) || Date.now() - 4 * 86400e3;
  const { results: ev } = await db.prepare(
    `SELECT e.order_id, e.created_at FROM order_events e WHERE e.created_at >= ? AND e.detail LIKE 'Guía creada desde Control Total%'`
  ).bind(desde).all();
  const ids = [...new Set(ev.map((x) => x.order_id))];
  const out = [];
  for (let i = 0; i < ids.length; i += 80) {
    const part = ids.slice(i, i + 80);
    const { results } = await db.prepare(
      `SELECT o.id, o.store_id, s.name AS tienda, o.number, o.nombre, o.dni, o.celular, o.sede, o.status, o.guia, o.guia_codigo, o.guia_ose,
         o.guia_estado, o.guia_at, o.enviado_at, o.aviso_espera, o.clave, o.chat_id, o.status_at,
         (SELECT GROUP_CONCAT(e.detail, ' ¦ ') FROM order_events e WHERE e.order_id = o.id AND (e.detail LIKE '%🔁%' OR e.detail LIKE 'Guía creada%' OR e.detail LIKE '%Guía Shalom registrada%' OR e.detail LIKE '%reemplaza%' OR e.detail LIKE '%dos guías%')) AS ev,
         (SELECT COUNT(*) FROM messages m WHERE m.chat_id = o.chat_id AND m.created_at > o.enviado_at AND json_extract(m.extra,'$.auto') = 'enviado') AS avisos
       FROM orders o JOIN stores s ON s.id = o.store_id WHERE o.id IN (${part.map(() => '?').join(',')})`
    ).bind(...part).all();
    out.push(...results);
  }
  return c.json({ total: out.length, guias: out });
});
// Diagnóstico (17 dic): guías PENDIENTES en la cuenta de Shalom Pro (registradas y aún no despachadas) cruzadas
// con los pedidos: cuáles son de un pedido, cuáles no están en ningún pedido y qué destinatario tiene 2 o más
// (posibles guías dobles). Solo lectura; 1 operación de Shalom API.
// Shalom API pide «desde» como AAAA-MM-DD (aviso de su soporte, 18 dic): un número (ms) o una fecha con hora se pasan a ese formato
function fechaShalom(v) {
  if (v == null || v === '') return '';
  const n = Number(v);
  if (Number.isFinite(n) && n > 1e11) return new Date(n - 5 * 3600e3).toISOString().slice(0, 10);
  const m = String(v).match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : '';
}
r.get('/admin/shalom-pendientes', async (c) => {
  await requireAdmin(c);
  const db = c.env.DB;
  const inst = await shpInstanceFor(c.env, Number(c.req.query('empresa')) || 1);
  if (!inst) fail(400, 'Sin cuenta de Shalom Pro conectada.');
  const desde = fechaShalom(c.req.query('desde'));
  const res = await shpCall(c.env, inst.key, 'POST', '/account/pending-shipments', { instanceId: inst.instanceId, ...(desde ? { desde } : {}) });
  if (!res.ok) fail(502, shpError(res));
  const items = Object.values(res.data?.data || res.data || {}).filter((x) => x && typeof x === 'object' && x.service_order_guia_empresarial);
  const guias = items.map((x) => String(x.service_order_guia_empresarial));
  const pedidos = {};
  for (let i = 0; i < guias.length; i += 80) {
    const part = guias.slice(i, i + 80);
    const { results } = await db.prepare(
      `SELECT o.id, o.number, o.store_id, s.name AS tienda, o.nombre, o.dni, o.status, o.guia, o.clave, o.desp, o.enviado_at FROM orders o JOIN stores s ON s.id = o.store_id WHERE o.guia IN (${part.map(() => '?').join(',')})`
    ).bind(...part).all();
    for (const o of results) pedidos[o.guia] = o;
  }
  // Guías que algún pedido tuvo antes (reemplazadas) también cuentan
  const { results: ev } = await db.prepare(
    `SELECT e.order_id, e.detail FROM order_events e WHERE e.created_at >= ? AND (e.detail LIKE '%Guía creada%' OR e.detail LIKE '%🔁%' OR e.detail LIKE '%reemplaza%')`
  ).bind(Date.now() - 20 * 864e5).all();
  const lista = items.map((x) => {
    const g = String(x.service_order_guia_empresarial);
    const o = pedidos[g];
    const antes = o ? null : ev.find((e) => (e.detail || '').includes(g));
    return {
      guia: g, codigo: x.code_service_order_empresarial, fecha: x.shipping_date, ose: x.service_order_id_empresarial,
      destino: x.destination_station?.name, recipient: x.recipient_id,
      pedido: o ? { id: o.id, n: o.number, tienda: o.tienda, nombre: o.nombre, dni: o.dni, status: o.status, clave: o.clave, desp: o.desp } : null,
      antes: antes ? antes.order_id : null,
    };
  });
  const porDest = {};
  for (const x of lista) (porDest[x.recipient] = porDest[x.recipient] || []).push(x);
  const dobles = Object.values(porDest).filter((v) => v.length > 1);
  return c.json({ total: lista.length, cabecera_total: res.data?.total ?? null, sin_pedido: lista.filter((x) => !x.pedido), dobles, lista });
});
// Diagnóstico (17 dic): guías EN TRÁNSITO de la cuenta Shalom Pro que no son de ningún pedido (hechas en el
// mostrador o a mano) y pedidos con más de una guía. Solo lectura; 1 operación por página (20 por página).
r.get('/admin/shalom-transito', async (c) => {
  await requireAdmin(c);
  const db = c.env.DB;
  const inst = await shpInstanceFor(c.env, Number(c.req.query('empresa')) || 1);
  if (!inst) fail(400, 'Sin cuenta de Shalom Pro conectada.');
  const max = Math.min(20, Number(c.req.query('paginas')) || 10);
  const items = [];
  let last = 1;
  for (let p = 1; p <= Math.min(last, max); p++) {
    const res = await shpCall(c.env, inst.key, 'GET', `/account/tracking-list?instanceId=${encodeURIComponent(inst.instanceId)}&page=${p}`);
    if (!res.ok) fail(502, shpError(res));
    items.push(...(res.data?.data?.items || []));
    last = Number(res.data?.data?.meta?.last_page) || 1;
  }
  const guias = items.map((x) => String(x.guideNumber));
  const pedidos = {};
  for (let i = 0; i < guias.length; i += 80) {
    const part = guias.slice(i, i + 80);
    const { results } = await db.prepare(
      `SELECT o.id, o.number, s.name AS tienda, o.nombre, o.guia, o.sede FROM orders o JOIN stores s ON s.id = o.store_id WHERE o.guia IN (${part.map(() => '?').join(',')})`
    ).bind(...part).all();
    for (const o of results) pedidos[o.guia] = o;
  }
  const crudo = c.req.query('crudo');
  const lista = items.map((x) => ({ guia: String(x.guideNumber), codigo: x.code, fecha: x.shippingDate, destino: x.destination?.name, pedido: pedidos[String(x.guideNumber)] || null, ...(crudo && crudo.split(',').includes(String(x.guideNumber)) ? { crudo: x } : {}) }));
  // Detalle de rastreo (lo que Shalom muestra de esa guía), solo para las pedidas en ?crudo=
  if (crudo) for (const it of lista.filter((x) => x.crudo)) {
    const r1 = await shpCall(c.env, inst.key, 'POST', '/track', { orderNumber: it.guia, orderCode: String(it.codigo || '').toUpperCase(), instanceId: inst.instanceId });
    it.track = r1.data || shpError(r1);
  }
  return c.json({ paginas: last, total: lista.length, sin_pedido: lista.filter((x) => !x.pedido), lista });
});
// (18 dic) Fotos guardadas de la guía de un pedido (solo admin): sin ?key lista lo que hay; con ?key devuelve la imagen
r.get('/admin/pedido-fotos/:id', async (c) => {
  await requireAdmin(c);
  const id = Number(c.req.param('id'));
  const key = c.req.query('key');
  if (key) {
    if (!key.startsWith('guias/')) fail(400, 'Ruta no permitida.');
    const obj = await c.env.MEDIA.get(key);
    if (!obj) fail(404, 'No está.');
    return new Response(obj.body, { headers: { 'content-type': obj.httpMetadata?.contentType || 'image/jpeg' } });
  }
  const o = await c.env.DB.prepare('SELECT id, guia, guia_foto FROM orders WHERE id = ?').bind(id).first();
  if (!o) fail(404, 'No existe.');
  const l = await c.env.MEDIA.list({ prefix: `guias/o${id}/` });
  const pend = o.guia ? (await c.env.DB.prepare('SELECT id, foto_key, estado, created_at FROM guias_pend WHERE orden = ? OR order_id = ?').bind(o.guia, id).all()).results : [];
  return c.json({ guia_foto: o.guia_foto, r2: l.objects.map((x) => ({ key: x.key, size: x.size })), pend });
});
// (18 dic) Guías de Olva y qué claves les dio el equipo (solo admin): para saber qué clave se usó en la tienda Olva
r.get('/admin/olva-claves', async (c) => {
  await requireAdmin(c);
  const db = c.env.DB;
  const desde = Date.now() - 25 * 864e5;
  const { results: os } = await db.prepare(
    `SELECT o.id, o.number, o.store_id, o.chat_id, o.nombre, o.status, o.guia, o.guia_estado, o.enviado_at, o.clave FROM orders o
     WHERE o.courier = 'olva' AND o.guia IS NOT NULL AND o.created_at >= ? ORDER BY o.enviado_at`
  ).bind(desde).all();
  const out = [];
  for (const o of os) {
    const { results: ms } = await db.prepare(
      `SELECT sender, body, created_at FROM messages WHERE chat_id = ? AND created_at >= ? AND (
        (sender IN ('ase','cel') AND body GLOB '*[0-9][0-9][0-9][0-9]*') OR (sender = 'cli' AND body LIKE '%clave%')) ORDER BY id LIMIT 12`
    ).bind(o.chat_id, o.enviado_at || desde).all();
    out.push({ ...o, msgs: ms.map((m) => [m.sender, new Date(m.created_at - 5 * 36e5).toISOString().slice(5, 16), String(m.body || '').slice(0, 120)]) });
  }
  return c.json({ n: out.length, lista: out });
});
// (18 dic) Registrar en Shalom con una clave elegida (ej. 1515) los paquetes empacados de un día que no se pudieron
// registrar (Shalom rechazó la clave del día). Solo Shalom (no Olva), validados, sin guía y marcados «Salió/empacado».
// Sin run solo lista; con run crea las guías de los ids que se manden (de a pocos, para no chocar con el límite de Shalom).
r.post('/admin/registrar-clave', async (c) => {
  const u = await requireAdmin(c);
  const db = c.env.DB;
  const b = await body(c);
  const clave = String(b.clave || '');
  if (!/^\d{4}$/.test(clave) || ['1111', '1234', '8002'].includes(clave)) fail(400, 'Clave de 4 números no válida.');
  const dia = String(b.dia || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dia)) fail(400, 'Falta el día (AAAA-MM-DD).');
  const ini = Date.parse(dia + 'T00:00:00-05:00');
  const { results } = await db.prepare(
    `SELECT o.id, o.number, o.store_id, o.nombre, o.sede, o.guia_error, s.name AS tienda, s.company_id FROM orders o JOIN stores s ON s.id = o.store_id
     WHERE o.modo = 'agencia' AND o.guia IS NULL AND o.status = 'validado' AND COALESCE(o.courier, 'shalom') != 'olva'
       AND o.desp = 'salio' AND o.desp_at >= ? AND o.desp_at < ? ORDER BY o.desp_at`
  ).bind(ini, ini + 864e5).all();
  const ids = Array.isArray(b.ids) ? b.ids.map(Number) : null;
  if (!b.run) return c.json({ dia, clave, total: results.length, lista: results.map((o) => ({ id: o.id, n: o.number, tienda: o.tienda, nombre: o.nombre, error: (o.guia_error || '').slice(0, 80) })) });
  const sel = results.filter((o) => !ids || ids.includes(o.id)).slice(0, 25);
  if (!sel.length) return c.json({ creadas: 0, resultados: [] });
  // Se cancelan los reintentos que estaban en fila para estos pedidos (se crean ahora con la clave elegida)
  await db.prepare(`UPDATE order_jobs SET canceled_at = ? WHERE kind = 'crear_guia' AND done_at IS NULL AND canceled_at IS NULL AND order_id IN (${sel.map(() => '?').join(',')})`).bind(Date.now(), ...sel.map((o) => o.id)).run();
  const { crearGuias } = await import('./crearguias.js');
  const items = sel.map((o) => ({ order_id: o.id, store: { id: o.store_id, company_id: o.company_id }, fila: true }));
  const out = await crearGuias(c.env, items, u.id, { clave });
  return c.json({ creadas: out.filter((x) => x.ok).length, resultados: out.map((x) => ({ id: x.order_id, ok: !!x.ok, guia: x.guia || x.data?.guia || null, error: x.error || null })) });
});
// Prueba (17 dic): bajar el ticket virtual de cualquier guía de la cuenta (también las hechas en el mostrador).
// Solo devuelve la imagen: no la guarda en ningún pedido ni la manda a nadie.
r.get('/admin/shalom-voucher', async (c) => {
  await requireAdmin(c);
  const inst = await shpInstanceFor(c.env, Number(c.req.query('empresa')) || 1);
  if (!inst) fail(400, 'Sin cuenta de Shalom Pro conectada.');
  const { shpFile } = await import('./shalompro.js');
  const q = new URLSearchParams({ instanceId: inst.instanceId, format: c.req.query('format') || 'jpg' });
  if (c.req.query('ose')) q.set('ose_id', c.req.query('ose'));
  else { q.set('orderNumber', c.req.query('guia') || ''); q.set('orderCode', String(c.req.query('codigo') || '').toUpperCase()); }
  const res = await shpFile(c.env, inst.key, `/track/voucher?${q}`);
  if (!res.ok) return c.json({ ok: false, status: res.status, type: res.type, error: res.error || new TextDecoder().decode(res.bytes || new Uint8Array()).slice(0, 500) }, 502);
  return new Response(res.bytes, { headers: { 'content-type': res.type || 'image/jpeg' } });
});
// (17 dic) Guía hecha a mano en el mostrador de Shalom → se pone en su pedido, se baja su guía virtual (ticket oficial)
// y se le manda a la clienta. Si el pedido tenía otra guía (virtual que no se usó), la reemplaza y le dice que esta es la buena.
// Sin run solo muestra el pedido.
r.post('/admin/guia-mostrador', async (c) => {
  await requireAdmin(c);
  const db = c.env.DB;
  const b = await body(c);
  const o0 = await db.prepare('SELECT * FROM orders WHERE store_id = ? AND number = ?').bind(Number(b.store_id), Number(b.number)).first();
  if (!o0) fail(404, 'No existe ese pedido.');
  const guia = String(b.guia || '').trim(), codigo = String(b.codigo || '').trim().toUpperCase();
  if (!/^\d{8,12}$/.test(guia) || !/^[A-Z0-9]{4}$/.test(codigo)) fail(400, 'Guía (8–12 números) y código (4) obligatorios.');
  const info = { id: o0.id, number: o0.number, nombre: o0.nombre, dni: o0.dni, sede: o0.sede, status: o0.status, guia_antes: o0.guia, codigo_antes: o0.guia_codigo };
  if (!b.run) return c.json({ ok: true, prueba: true, pedido: info });
  const { ponerGuiaMostrador } = await import('./mostrador.js');
  const store = await db.prepare('SELECT * FROM stores WHERE id = ?').bind(o0.store_id).first();
  const res = await ponerGuiaMostrador(c.env, store, o0, { guia, codigo, ose: b.ose, emitida: b.emitida });
  return c.json({ ok: true, pedido: info, ...res });
});
// (17 dic) Correr a mano: guías del mostrador (dry = solo mirar) y el aviso de las 9 p. m.
r.post('/admin/mostrador', async (c) => {
  await requireAdmin(c);
  const b = await body(c);
  const { mostradorAuto, noDejadas } = await import('./mostrador.js');
  if (b.no_dejadas) return c.json(await noDejadas(c.env));
  if (typeof b.activar === 'boolean') {
    await c.env.DB.prepare("INSERT INTO platform_settings (key, value, updated_at) VALUES ('mostrador_on', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").bind(b.activar ? '1' : '0', now()).run();
    return c.json({ ok: true, activo: b.activar });
  }
  return c.json(await mostradorAuto(c.env, { dry: !b.run, dias: Number(b.dias) || 2, paginas: Number(b.paginas) || 6 }));
});
// (17 dic) Anular en Shalom una guía registrada que no se usó (no se puede deshacer). Sin run solo muestra si está pendiente.
r.post('/admin/shalom-anular', async (c) => {
  await requireAdmin(c);
  const b = await body(c);
  const inst = await shpInstanceFor(c.env, Number(b.empresa) || 1);
  if (!inst) fail(400, 'Sin cuenta de Shalom Pro conectada.');
  const guia = String(b.guia || '').trim();
  if (!/^\d{8,12}$/.test(guia)) fail(400, 'Falta la guía.');
  const p = await shpCall(c.env, inst.key, 'POST', '/account/pending-shipments', { instanceId: inst.instanceId, solo_guias: true, desde: fechaShalom(b.desde) || undefined });
  if (!p.ok) return c.json({ ok: false, error: shpError(p) }, 502);
  const d = p.data?.data || p.data || {};
  const lista = Array.isArray(d.guias) ? d.guias : Object.values(d).filter((x) => x && typeof x === 'object');
  const pend = lista.find((x) => String(x.guia || x.service_order_guia_empresarial || '') === guia) || null;
  if (!b.run) return c.json({ ok: true, prueba: true, pendiente: pend, total: lista.length });
  if (!pend) fail(409, 'Esa guía ya no está pendiente en Shalom (ya la recibieron o ya se anuló): no se anula.');
  const r1 = await shpCall(c.env, inst.key, 'DELETE', '/account/pending-shipments', { instanceId: inst.instanceId, guia });
  if (!r1.ok) return c.json({ ok: false, error: shpError(r1), data: r1.data }, 502);
  return c.json({ ok: true, data: r1.data });
});
// (17 dic 2026, pedido de Jordan) Reiniciar el envío de pedidos de provincia cuya guía nunca se dejó en Shalom (venció el
// plazo de 24 h): quedan como agendados ahora, sin guía, sin etiqueta y sin empacar, para imprimir, empacar y registrar de nuevo.
// La guía vieja en Shalom no se toca. Sin run solo muestra.
// (17 dic) Cobranzas de cualquier tienda (solo admin, lectura): resumen de saldo por cobrar en provincia
r.get('/admin/cobranzas', async (c) => {
  await requireAdmin(c);
  const ids = String(c.req.query('stores') || '').split(',').map(Number).filter(Boolean);
  if (!ids.length) fail(400, 'Faltan tiendas.');
  const { results: st } = await c.env.DB.prepare(`SELECT id, name FROM stores WHERE id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all();
  const lista = await listaCobranzas(c.env, st);
  return c.json({ tiendas: st, lista });
});

// (17 dic) Diagnóstico de envíos en camino / en agencia: rastreo, avisos y recordatorios (solo admin, lectura)
r.get('/admin/envios-diag', async (c) => {
  await requireAdmin(c);
  const ids = String(c.req.query('stores') || '').split(',').map(Number).filter(Boolean);
  if (!ids.length) fail(400, 'Faltan tiendas.');
  const ph = ids.map(() => '?').join(',');
  const db = c.env.DB;
  const { results: ords } = await db.prepare(
    `SELECT o.id, o.number, o.store_id, o.chat_id, o.nombre, o.sede, o.status, o.status_at, o.enviado_at, o.guia, o.guia_codigo, o.guia_estado, o.guia_at, o.aviso_espera, o.guia_ose, o.courier, o.total, o.adelanto,
            c.clave_dada_at, c.last_inbound_at
     FROM orders o LEFT JOIN chats c ON c.id = o.chat_id
     WHERE o.store_id IN (${ph}) AND o.modo = 'agencia' AND o.status IN ('enviado','en_camino','en_agencia','falta_abonar') AND ${provVigente('o')}`
  ).bind(...ids).all();
  const chats = [...new Set(ords.map((o) => o.chat_id).filter(Boolean))];
  const autos = [];
  for (let i = 0; i < chats.length; i += 80) {
    const part = chats.slice(i, i + 80);
    const { results } = await db.prepare(
      `SELECT chat_id, created_at, status, error, json_extract(extra, '$.auto') AS auto, json_extract(extra, '$.template') IS NOT NULL AS tpl
       FROM messages WHERE chat_id IN (${part.map(() => '?').join(',')}) AND direction = 'out' AND json_extract(extra, '$.auto') IS NOT NULL AND created_at > ?`
    ).bind(...part, now() - 25 * 864e5).all();
    autos.push(...results);
  }
  const oids = ords.map((o) => o.id);
  const jobs = [];
  for (let i = 0; i < oids.length; i += 80) {
    const part = oids.slice(i, i + 80);
    const { results } = await db.prepare(
      `SELECT order_id, kind, run_at, done_at, canceled_at FROM order_jobs WHERE order_id IN (${part.map(() => '?').join(',')}) AND (kind LIKE 'auto:%' OR kind LIKE 'cobro%')`
    ).bind(...part).all();
    jobs.push(...results);
  }
  const { results: st } = await db.prepare(`SELECT id, name FROM stores WHERE id IN (${ph})`).bind(...ids).all();
  const avisos = {};
  for (const s of st) avisos[s.id] = (await loadAutos(c.env, s.id)).filter((a) => /enviado|en_agencia|recordatorio/.test(a.key)).map((a) => ({ key: a.key, on: !!a.on, tpl: a.tpl_status || null }));
  return c.json({ ahora: now(), tiendas: st, avisos, pedidos: ords, autos, jobs });
});

r.post('/admin/reiniciar-envio', async (c) => {
  const u = await requireAdmin(c);
  const db = c.env.DB;
  const b = await body(c);
  const ids = [...new Set((b.order_ids || []).map(Number).filter(Boolean))].slice(0, 50);
  if (!ids.length) fail(400, 'Faltan los pedidos.');
  const { results } = await db.prepare(`SELECT id, number, store_id, chat_id, nombre, status, modo, guia, guia_codigo, desp, etiqueta_at FROM orders WHERE id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all();
  // (18 dic) también «Yape por validar» que ya mandó su captura y nadie agendó: queda agendado ahora (Validado)
  const malos = results.filter((o) => o.modo !== 'agencia' || !['validado', 'enviado', 'en_camino', 'por_pagar'].includes(o.status));
  if (malos.length) fail(409, `Estos no se pueden reiniciar: ${malos.map((o) => `#${o.number} (${o.status})`).join(', ')}`);
  if (!b.run) return c.json({ prueba: true, pedidos: results });
  const t = now();
  const stmts = [];
  for (const o of results) {
    stmts.push(db.prepare(`UPDATE orders SET status = 'validado', status_at = ?, reagendado_at = ?, guia = NULL, guia_codigo = NULL, guia_ose = NULL, guia_estado = NULL,
      guia_at = NULL, guia_foto = NULL, guia_foto_at = NULL, guia_error = NULL, guia_error_at = NULL, guia_creando = NULL, aviso_espera = NULL, autog = NULL,
      clave = NULL, enviado_at = NULL, etiqueta_at = NULL, desp = NULL, desp_at = NULL, desp_by = NULL, desp_nota = NULL, updated_at = ? WHERE id = ?`).bind(t, t, t, o.id));
    stmts.push(db.prepare("DELETE FROM order_jobs WHERE order_id = ?").bind(o.id));
    const det = o.status === 'por_pagar'
      ? '♻️ Agendado ahora (ya había pagado el adelanto y nadie lo agendó) → Validado, para imprimir, empacar y registrar'
      : `♻️ Envío reiniciado: la guía ${o.guia || '—'}${o.guia_codigo ? ` (${o.guia_codigo})` : ''} nunca se dejó en Shalom y venció. Queda como agendado ahora → Validado, para imprimir, empacar y registrar otra vez`;
    stmts.push(db.prepare("INSERT INTO order_events (order_id, kind, detail, user_id, created_at) VALUES (?, 'estado', ?, ?, ?)").bind(o.id, det, u.id, t));
    if (o.chat_id) {
      stmts.push(db.prepare('UPDATE chats SET updated_at = ? WHERE id = ?').bind(t, o.chat_id));
      if (o.status === 'por_pagar') {
        // Etiqueta ✅ PROVINCIA (sin YAPE PENDIENTE ni ASESOR), sin mandar el mensaje de agendado
        stmts.push(db.prepare("INSERT OR IGNORE INTO chat_labels (chat_id, label_id, user_id, created_at) SELECT ?, id, ?, ? FROM labels WHERE store_id = ? AND name = '✅ PROVINCIA'").bind(o.chat_id, u.id, t, o.store_id));
        stmts.push(db.prepare("DELETE FROM chat_labels WHERE chat_id = ? AND label_id IN (SELECT id FROM labels WHERE store_id = ? AND name IN ('YAPE PENDIENTE', 'ASESOR'))").bind(o.chat_id, o.store_id));
      }
    }
  }
  for (const sid of new Set(results.map((o) => o.store_id))) stmts.push(db.prepare('UPDATE stores SET rev = rev + 1 WHERE id = ?').bind(sid));
  await db.batch(stmts);
  return c.json({ ok: true, reiniciados: results.map((o) => ({ id: o.id, n: o.number, antes: o.guia })) });
});
r.post('/admin/shalom-recibidas', async (c) => {
  await requireAdmin(c);
  return c.json(await recibidasPorShalom(c.env));
});
r.post('/admin/clave-dia', async (c) => {
  await requireAdmin(c);
  const db = c.env.DB;
  const b = await body(c);
  const fecha = String(b.fecha || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) fail(400, 'Fecha AAAA-MM-DD.');
  const clave = String(b.clave || '').trim();
  if (!/^\d{4}$/.test(clave)) fail(400, 'La clave son 4 números.');
  const ids = [...new Set((b.store_ids || []).map(Number).filter(Boolean))];
  if (!ids.length) fail(400, 'Elige las tiendas.');
  const ini = Date.parse(`${fecha}T00:00:00-05:00`);
  const ph = ids.map(() => '?').join(', ');
  const { results } = await db.prepare(
    `SELECT id, number, store_id, chat_id, nombre, clave FROM orders WHERE store_id IN (${ph}) AND modo = 'agencia' AND guia IS NOT NULL AND enviado_at >= ? AND enviado_at < ?`
  ).bind(...ids, ini, ini + 864e5).all();
  if (b.run && results.length) {
    const t = now();
    const stmts = [];
    for (const o of results) {
      stmts.push(db.prepare('UPDATE orders SET clave = ?, updated_at = ? WHERE id = ?').bind(clave, t, o.id));
      stmts.push(db.prepare("INSERT INTO order_events (order_id, kind, detail, created_at) VALUES (?, 'edicion', ?, ?)").bind(o.id, `Clave de recojo de las guías del ${fecha}: ${clave}`, t));
      if (o.chat_id) stmts.push(db.prepare('UPDATE chats SET updated_at = ? WHERE id = ?').bind(t, o.chat_id));
    }
    for (const id of ids) stmts.push(db.prepare('UPDATE stores SET rev = rev + 1 WHERE id = ?').bind(id));
    await db.batch(stmts);
  }
  return c.json({ ok: true, run: !!b.run, total: results.length, pedidos: results.map((o) => ({ id: o.id, number: o.number, store_id: o.store_id, nombre: o.nombre, antes: o.clave })) });
});

/* ---------- Agenda de demos (página pública + Panel) ---------- */

r.get('/agenda', async (c) => {
  const ag = await loadAgenda(c.env);
  const p = await loadPlan(c.env);
  return c.json({ on: !!ag.on, tz: ag.tz, dur_min: ag.dur_min, where: ag.where, contact: p.contact || null, days: await freeSlots(c.env, ag) });
});

r.post('/agenda', async (c) => {
  const ag = await loadAgenda(c.env);
  return c.json({ ok: true, demo: await bookDemo(c.env, ag, await body(c)) });
});

r.get('/admin/agenda', async (c) => {
  await requireAdmin(c);
  return c.json({ agenda: await loadAgenda(c.env) });
});

r.patch('/admin/agenda', async (c) => {
  await requireAdmin(c);
  return c.json({ agenda: await saveAgenda(c.env, await body(c)) });
});

r.get('/admin/demos', async (c) => {
  await requireAdmin(c);
  const ag = await loadAgenda(c.env);
  const t = now();
  const { results } = await c.env.DB.prepare('SELECT * FROM demos WHERE starts_at >= ? ORDER BY starts_at LIMIT 300').bind(t - 45 * DAY).all();
  const demos = results.map((d) => ({
    ...d,
    dia: dayLabel(d.starts_at, ag.tz),
    hora: timeLabel(d.starts_at, ag.tz),
    gcal: gcalLink({ title: `Demo Control Total · ${d.name}${d.brand ? ` (${d.brand})` : ''}`, start: d.starts_at, mins: d.dur_min, details: `WhatsApp: +${d.phone}\nMarca: ${d.brand || '—'}\nVende: ${d.sells || '—'}\nChats al día: ${d.volume || '—'}${d.note ? `\nNota: ${d.note}` : ''}`, where: ag.where }),
  }));
  const nuevas = demos.filter((d) => d.status === 'nueva' && d.starts_at > t).length;
  return c.json({ demos, nuevas, agenda: ag });
});

r.patch('/admin/demos/:id', async (c) => {
  await requireAdmin(c);
  const b = await body(c);
  const id = Number(c.req.param('id'));
  const d = await c.env.DB.prepare('SELECT id FROM demos WHERE id = ?').bind(id).first();
  if (!d) fail(404, 'Esa demo no existe.');
  if ('status' in b && !DEMO_STATUS.includes(b.status)) fail(400, 'Estado no válido.');
  await c.env.DB.prepare('UPDATE demos SET status = COALESCE(?, status), note = CASE WHEN ? THEN ? ELSE note END, updated_at = ? WHERE id = ?')
    .bind(b.status || null, 'note' in b ? 1 : 0, txt(b.note, 400) || null, now(), id).run();
  return c.json({ ok: true });
});

/* ---------- Página pública: video y testimonios ---------- */
const form = async (c) => {
  try {
    return await c.req.formData();
  } catch {
    fail(400, 'No llegó el archivo. Intenta de nuevo.');
  }
};
r.get('/admin/landing', async (c) => {
  await requireAdmin(c);
  return c.json({ landing: await loadLanding(c.env) });
});
r.post('/admin/landing/video', async (c) => {
  await requireAdmin(c);
  return c.json({ landing: await setVideo(c.env, (await form(c)).get('file')) });
});
r.delete('/admin/landing/video', async (c) => {
  await requireAdmin(c);
  return c.json({ landing: await removeVideo(c.env) });
});
r.post('/admin/landing/testimonios', async (c) => {
  await requireAdmin(c);
  return c.json({ landing: await addTestimonio(c.env, await form(c)) });
});
r.delete('/admin/landing/testimonios/:id', async (c) => {
  await requireAdmin(c);
  return c.json({ landing: await removeTestimonio(c.env, c.req.param('id')) });
});

/* ---------- Shalom (servicio externo «Shalom API Peru») ---------- */
const clip = (r) => {
  const out = r.data != null ? JSON.stringify(r.data, null, 2) : r.text || '';
  // Resumen de la forma de la respuesta (sirve aunque el texto se corte)
  const shape = r.data && typeof r.data === 'object' && !Array.isArray(r.data)
    ? Object.fromEntries(Object.entries(r.data).map(([k, v]) => [k, Array.isArray(v) ? `lista de ${v.length}` : v && typeof v === 'object' ? 'objeto' : v]))
    : Array.isArray(r.data) ? { lista: r.data.length } : null;
  return { ok: r.ok, status: r.status, ms: r.ms, shape, body: out.length > 30000 ? `${out.slice(0, 30000)}\n… (cortado)` : out };
};
r.get('/admin/shalom', async (c) => {
  await requireAdmin(c);
  return c.json({ key: !!c.env.SHALOM_API_KEY, base: baseOf(c.env), cfg: await loadShalom(c.env), stats: await agencyStats(c.env), olva: await olvaStats(c.env) });
});
r.patch('/admin/shalom', async (c) => {
  await requireAdmin(c);
  return c.json({ cfg: await saveShalom(c.env, await body(c)) });
});
r.post('/admin/shalom/probar', async (c) => {
  await requireAdmin(c);
  const b = await body(c);
  return c.json(clip(await shalomGet(c.env, String(b.path || '/v1/agencies').trim())));
});
r.post('/admin/shalom/agencias', async (c) => {
  await requireAdmin(c);
  return c.json(await syncAgencies(c.env));
});
// Olva: agencias de su página pública (olvacourier.com/ubicanos)
r.post('/admin/olva/agencias', async (c) => {
  await requireAdmin(c);
  return c.json(await syncOlva(c.env));
});
// Olva: probar su página de rastreo con una guía (estado y paso, sin datos personales)
r.post('/admin/olva/rastrear', async (c) => {
  await requireAdmin(c);
  const b = await body(c);
  const t = await trackOlva(c.env, b.guia);
  return c.json({ ok: t.ok, error: t.error || null, estado: t.summary?.estado || null, paso: t.summary?.key || null, fecha: t.summary?.fecha || null });
});
// Guías que Shalom no encuentra: prueba números/códigos parecidos (mal leídos de la foto). Sin run: solo las lista.
r.post('/admin/guias/reparar', async (c) => {
  await requireAdmin(c);
  const b = await body(c);
  const { results } = await c.env.DB.prepare(
    `SELECT * FROM orders WHERE modo = 'agencia' AND status IN ('enviado', 'en_camino') AND guia IS NOT NULL AND COALESCE(courier, 'shalom') != 'olva'
      AND (guia_estado IS NULL OR guia_estado LIKE '%no encuentra%') AND COALESCE(enviado_at, status_at) > ?${b.ids?.length ? ` AND id IN (${b.ids.map(() => '?').join(', ')})` : ''} ORDER BY id LIMIT ?`
  ).bind(now() - 20 * 864e5, ...(b.ids || []).map(Number), Math.min(Number(b.limit) || 10, 30)).all();
  if (!b.run) return c.json({ guias: results.map((o) => ({ id: o.id, store: o.store_id, n: o.number, guia: o.guia, codigo: o.guia_codigo, estado: o.guia_estado })) });
  const out = [];
  for (const o of results) {
    const st = await c.env.DB.prepare('SELECT * FROM stores WHERE id = ?').bind(o.store_id).first();
    try {
      const r2 = await repararGuia(c.env, st, o);
      out.push({ id: o.id, n: o.number, ok: r2.ok, estado: r2.summary?.estado || null, corregida: r2.corregida || null, error: r2.error || null });
    } catch (e) {
      out.push({ id: o.id, n: o.number, ok: false, error: String(e.message || e).slice(0, 200) });
    }
  }
  return c.json({ resultados: out });
});
r.post('/admin/shalom/rastrear', async (c) => {
  await requireAdmin(c);
  const b = await body(c);
  const t = await track(c.env, b.guia, b.codigo);
  return c.json({ ...clip(t), path: t.path, estado: t.estado, summary: t.summary, error: t.error });
});
r.get('/shalom/agencias', async (c) => {
  await requireUser(c);
  return c.json({ agencias: await findAgencies(c.env, c.req.query('q') || '', 20) });
});


// Qué consultas cargan la base (solo admin): ?orden=leidas|d1ms|n · &reset=1 empieza a contar de nuevo
r.get('/admin/db-top', async (c) => {
  const u = await requireUser(c);
  if (!u.is_admin) fail(403, 'Solo el administrador de Control Total puede hacer esto.');
  return c.json(dbTop(c.req.query('orden') || 'leidas', c.req.query('reset') === '1'));
});

// Últimos errores del servidor (solo admin)
r.get('/admin/errores', async (c) => {
  await requireAdmin(c);
  const row = await c.env.DB.prepare("SELECT value FROM platform_settings WHERE key = 'errores'").first();
  return c.json({ errores: JSON.parse(row?.value || '[]') });
});

// Diagnóstico (solo admin): fotos/PDF que mandaron clientas con pedido de provincia y qué hizo el sistema con cada una
r.get('/admin/capturas', async (c) => {
  await requireAdmin(c);
  const horas = Math.min(Number(c.req.query('horas')) || 30, 120);
  const desde = Date.now() - horas * 3600e3;
  const { results } = await c.env.DB.prepare(
    `SELECT m.id, m.chat_id, m.type, m.media_mime, m.media_key IS NOT NULL AS media, json_extract(m.extra, '$.img') AS img, m.created_at,
       s.id AS store_id, s.name AS tienda, c.name AS chat, c.clave_at, c.clave_dada_at, c.unread,
       (SELECT o.number || '|' || o.status || '|' || COALESCE(o.enviado_at, 0) FROM orders o WHERE o.chat_id = m.chat_id AND o.modo = 'agencia' ORDER BY o.id DESC LIMIT 1) AS pedido,
       (SELECT json_extract(x.extra, '$.auto') FROM messages x WHERE x.chat_id = m.chat_id AND x.direction = 'out' AND x.id > m.id AND x.created_at < m.created_at + 300000 ORDER BY x.id LIMIT 1) AS respuesta
     FROM messages m JOIN chats c ON c.id = m.chat_id JOIN stores s ON s.id = m.store_id
     WHERE m.direction = 'in' AND m.type IN ('image', 'document') AND m.created_at > ? AND c.sim = 0
       AND EXISTS (SELECT 1 FROM orders o WHERE o.chat_id = m.chat_id AND o.modo = 'agencia' AND o.status IN ('validado', 'enviado', 'en_camino', 'en_agencia', 'falta_abonar', 'recogido'))
     ORDER BY m.id DESC LIMIT 300`
  ).bind(desde).all();
  return c.json({ capturas: results });
});

// Diagnóstico de un número con Meta (solo admin): estado de salud del número/cuenta + avisos de cuenta recibidos
r.get('/admin/tiendas/:id/meta', async (c) => {
  await requireAdmin(c);
  const st = await c.env.DB.prepare('SELECT * FROM stores WHERE id = ?').bind(Number(c.req.param('id'))).first();
  if (!st) fail(404, 'No existe esa tienda.');
  const out = {};
  const pedir = async (k, path) => {
    try {
      out[k] = await graphCall(c.env, st, path);
    } catch (e) {
      out[k] = { error: e.message, meta: e.meta || null };
    }
  };
  await Promise.all([
    pedir('numero', `${st.phone_number_id}?fields=health_status,status,name_status,quality_rating,messaging_limit_tier,throughput,account_mode,verified_name`),
    pedir('salud_numero', `${st.phone_number_id}?fields=health_status`),
    st.waba_id ? pedir('salud_cuenta', `${st.waba_id}?fields=health_status,account_review_status,name`) : null,
    st.waba_id ? pedir('cuenta', `${st.waba_id}?fields=ban_state,decision,violation_info`) : null,
  ]);
  const { results } = await c.env.DB.prepare("SELECT received_at, kind, phone_number_id, detail FROM webhook_log WHERE kind IN ('campo_account_update','cuenta_desconocida','error_meta') OR phone_number_id = ? ORDER BY id DESC LIMIT 20").bind(st.phone_number_id || '-').all();
  out.log = results;
  return c.json(out);
});

// Saldo de IA de las claves del sistema (solo admin)
r.get('/admin/ia-saldo', async (c) => {
  await requireAdmin(c);
  return c.json(await loadSaldo(c.env));
});
// «Ya recargué»: prueba la clave del sistema con 1 token y, si responde, reactiva los chats que quedaron en «Estamos validando»
r.post('/admin/ia-saldo/probar', async (c) => {
  await requireAdmin(c);
  if (!c.env.ANTHROPIC_API_KEY) fail(400, 'Falta la clave ANTHROPIC_API_KEY en Cloudflare.');
  const bad = await testAnthropicKey(c.env, c.env.ANTHROPIC_API_KEY);
  if (bad) {
    if (/saldo/i.test(bad)) await marcarSinSaldo(c.env).catch(() => {});
    fail(400, /saldo/i.test(bad) ? 'Anthropic todavía dice que no hay saldo. Si recién recargaste, espera 1 minuto y vuelve a probar.' : bad);
  }
  const desde = await marcarRespondio(c.env);
  const n = desde ? await reactivarTrabados(c.env, desde) : 0;
  return c.json({ ok: true, reactivados: n, estado: await estadoIA(c.env, true), saldo: await loadSaldo(c.env) });
});
r.patch('/admin/ia-saldo', async (c) => {
  await requireAdmin(c);
  try {
    return c.json(await setSaldo(c.env, await c.req.json()));
  } catch (e) {
    if (e.status) fail(e.status, e.message);
    throw e;
  }
});

export default r;
