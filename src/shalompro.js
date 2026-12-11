// Shalom Pro por «Shalom API» (shalom-api.lat, servicio de un tercero, no es Shalom): crear guías en la cuenta
// de Shalom Pro de cada empresa. Cada empresa conecta:
//   1) su clave de Shalom API (sk_…), guardada cifrada en companies.shp_key_enc
//   2) su cuenta de Shalom Pro como «instancia»: el usuario y la contraseña van directo a Shalom API
//      (ellos los guardan para reconectar solos); Control Total NO guarda la contraseña.
// Las empresas del grupo de guías (platform_settings 'grupo_guias', p. ej. Jordan + Angelo) usan la clave y la
// cuenta de Shalom Pro de otra empresa del grupo si no tienen las suyas.
import { sealText, openText } from './secret.js';
import { now, fail } from './util.js';

const base = (env) => String(env.SHALOM_PRO_BASE || 'https://api.shalom-api.lat').replace(/\/+$/, '');

export async function shpCall(env, key, method, path, body) {
  let r;
  try {
    r = await fetch(base(env) + path, {
      method,
      headers: { 'x-api-key': key, accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (e) {
    return { ok: false, status: 0, data: { message: `Shalom API no responde (${String(e.message || e).slice(0, 80)})` } };
  }
  const t = await r.text();
  let data;
  try {
    data = JSON.parse(t);
  } catch {
    data = { raw: t.slice(0, 300) };
  }
  return { ok: r.ok && data?.success !== false, status: r.status, data };
}

// Pedido que devuelve un archivo (ticket en imagen o PDF): { ok, status, type, bytes }
export async function shpFile(env, key, path) {
  try {
    const r = await fetch(base(env) + path, { headers: { 'x-api-key': key } });
    const type = (r.headers.get('content-type') || '').split(';')[0].trim();
    const bytes = await r.arrayBuffer();
    return { ok: r.ok && !type.includes('json'), status: r.status, type, bytes };
  } catch (e) {
    return { ok: false, status: 0, type: '', bytes: null, error: String(e.message || e) };
  }
}

export const shpError = (r) => {
  const d = r.data || {};
  const m = d.message || d.error || d.details || d.raw || '';
  if (r.status === 401) return 'La clave de Shalom API o el usuario/contraseña de Shalom Pro no son correctos.';
  if (r.status === 403) return m ? `Shalom API no lo permite: ${m}` : 'Tu plan de Shalom API no lo permite (o ya llegaste al máximo de cuentas conectadas).';
  if (r.status === 429) return 'Se acabaron las operaciones del mes de tu plan de Shalom API (o fueron muchas seguidas). Intenta más tarde.';
  return String(m || `Shalom API respondió ${r.status}`).slice(0, 240);
};

export async function grupoDe(env, companyId) {
  const row = await env.DB.prepare("SELECT value FROM platform_settings WHERE key = 'grupo_guias'").first();
  let g = [];
  try {
    g = (JSON.parse(row?.value || '{}').companies || []).map(Number);
  } catch {}
  return g.includes(Number(companyId)) ? g : [];
}

const COLS = 'id, name, shp_key_enc, shp_key_hint, shp_instance, shp_user, shp_status, shp_at';

// La empresa y, si no tiene lo suyo, otra del grupo que sí lo tenga
async function fuentes(env, companyId) {
  const co = await env.DB.prepare(`SELECT ${COLS} FROM companies WHERE id = ?`).bind(companyId).first();
  if (!co) return { co: null, otras: [] };
  const g = (await grupoDe(env, companyId)).filter((x) => x !== Number(companyId));
  const otras = g.length ? (await env.DB.prepare(`SELECT ${COLS} FROM companies WHERE id IN (${g.map(() => '?').join(',')}) ORDER BY id`).bind(...g).all()).results : [];
  return { co, otras };
}

// { key, de } o null
export async function shpKeyFor(env, companyId) {
  const { co, otras } = await fuentes(env, companyId);
  const src = co?.shp_key_enc ? co : otras.find((x) => x.shp_key_enc);
  if (!src) return null;
  try {
    return { key: await openText(env, src.shp_key_enc), de: src.id, propia: src.id === co.id, empresa: src.name };
  } catch {
    return null;
  }
}

// { key, instanceId, de } para crear guías, o null
export async function shpInstanceFor(env, companyId) {
  const { co, otras } = await fuentes(env, companyId);
  const src = co?.shp_instance && co.shp_key_enc ? co : otras.find((x) => x.shp_instance && x.shp_key_enc);
  if (!src) return null;
  return { key: await openText(env, src.shp_key_enc), instanceId: src.shp_instance, de: src.id, propia: src.id === co.id, empresa: src.name, usuario: src.shp_user };
}

export async function shpInfo(env, companyId) {
  const { co, otras } = await fuentes(env, companyId);
  if (!co) return null;
  const k = co.shp_key_enc ? null : otras.find((x) => x.shp_key_enc);
  const i = co.shp_instance ? null : otras.find((x) => x.shp_instance && x.shp_key_enc);
  return {
    clave: co.shp_key_enc ? { propia: true, hint: co.shp_key_hint } : k ? { propia: false, empresa: k.name, hint: k.shp_key_hint } : null,
    cuenta: co.shp_instance ? { propia: true, usuario: co.shp_user, estado: co.shp_status, at: co.shp_at } : i ? { propia: false, empresa: i.name, usuario: i.shp_user, estado: i.shp_status, at: i.shp_at } : null,
    grupo: otras.map((x) => x.name),
  };
}

export async function saveShpKey(env, companyId, key) {
  const k = String(key || '').trim();
  if (!/^sk_[A-Za-z0-9_\-]{8,}$/.test(k)) fail(400, 'Pega la clave completa de Shalom API: empieza con «sk_».');
  const r = await shpCall(env, k, 'GET', '/validate');
  if (!r.ok) fail(400, r.status === 401 || r.status === 403 ? 'Esa clave de Shalom API no funciona. Cópiala otra vez desde su panel (API Key).' : shpError(r));
  const hint = `${k.slice(0, 6)}…${k.slice(-4)}`;
  await env.DB.prepare('UPDATE companies SET shp_key_enc = ?, shp_key_hint = ? WHERE id = ?').bind(await sealText(env, k), hint, companyId).run();
  return hint;
}

export async function removeShpKey(env, companyId) {
  await desconectar(env, companyId).catch(() => {});
  await env.DB.prepare('UPDATE companies SET shp_key_enc = NULL, shp_key_hint = NULL WHERE id = ?').bind(companyId).run();
}

// Conecta la cuenta de Shalom Pro: crea la instancia (si falta) e inicia sesión. La contraseña no se guarda aquí.
export async function conectar(env, companyId, usuario, clave) {
  const u = String(usuario || '').trim();
  const p = String(clave || '');
  if (!u || !p) fail(400, 'Escribe tu usuario (o correo) y tu contraseña de Shalom Pro.');
  const co = await env.DB.prepare(`SELECT ${COLS} FROM companies WHERE id = ?`).bind(companyId).first();
  const k = await shpKeyFor(env, companyId);
  if (!k) fail(409, 'Primero pon tu clave de Shalom API.');
  let inst = co.shp_instance && k.propia ? co.shp_instance : null;
  if (!inst) {
    // Si ya hay una instancia en su cuenta de Shalom API (creada en su panel), se usa esa: el plan Pro trae solo 1
    const l = await shpCall(env, k.key, 'GET', '/instances');
    const ya = (l.data?.instances || []).find((x) => String(x.username || '').toLowerCase() === u.toLowerCase()) || (l.data?.instances || [])[0];
    if (ya?.id) inst = ya.id;
  }
  if (!inst) {
    const r = await shpCall(env, k.key, 'POST', '/instances', { name: `Control Total · ${co.name}`.slice(0, 60) });
    if (!r.ok || !r.data?.instanceId) fail(r.status === 403 ? 403 : 502, shpError(r));
    inst = r.data.instanceId;
  }
  if (inst !== co.shp_instance) {
    // si la clave es de otra empresa del grupo, la cuenta igual queda guardada en esta empresa (usa esa clave)
    if (!k.propia) await env.DB.prepare('UPDATE companies SET shp_key_enc = (SELECT shp_key_enc FROM companies WHERE id = ?), shp_key_hint = (SELECT shp_key_hint FROM companies WHERE id = ?) WHERE id = ?').bind(k.de, k.de, companyId).run();
    await env.DB.prepare('UPDATE companies SET shp_instance = ? WHERE id = ?').bind(inst, companyId).run();
  }
  const r = await shpCall(env, k.key, 'POST', '/instances/login', { instanceId: inst, username: u, password: p });
  if (!r.ok) {
    await env.DB.prepare('UPDATE companies SET shp_status = ?, shp_at = ? WHERE id = ?').bind('error', now(), companyId).run();
    fail(r.status === 401 ? 400 : 502, r.status === 401 ? 'Shalom Pro no aceptó ese usuario o contraseña. Revísalos (son los de pro.shalom.pe).' : shpError(r));
  }
  await env.DB.prepare('UPDATE companies SET shp_user = ?, shp_status = ?, shp_at = ? WHERE id = ?').bind(u.slice(0, 80), 'activa', now(), companyId).run();
  return shpInfo(env, companyId);
}

const ESTADOS = { activa: 'activa', caducada: 'activa', credenciales_invalidas: 'clave_mala', sin_credenciales: 'desconectada', waf: 'bloqueada', error: 'error', sin_verificar: 'activa' };

export async function revisar(env, companyId) {
  const s = await shpInstanceFor(env, companyId);
  if (!s) fail(409, 'Todavía no conectas tu cuenta de Shalom Pro.');
  const r = await shpCall(env, s.key, 'POST', '/instances/status', { instanceId: s.instanceId });
  const st = r.status === 404 || r.status === 403 ? 'desconectada' : ESTADOS[r.data?.sessionStatus] || (r.data?.isLoggedIn ? 'activa' : r.ok ? 'activa' : 'error');
  await env.DB.prepare('UPDATE companies SET shp_status = ?, shp_at = ? WHERE id = ?').bind(st, now(), s.de).run();
  return { ...(await shpInfo(env, companyId)), detalle: r.data?.lastCheckError || (r.ok ? null : shpError(r)) };
}

export async function desconectar(env, companyId) {
  const co = await env.DB.prepare(`SELECT ${COLS} FROM companies WHERE id = ?`).bind(companyId).first();
  if (co?.shp_instance && co.shp_key_enc) {
    const key = await openText(env, co.shp_key_enc);
    await shpCall(env, key, 'POST', '/instances/logout', { instanceId: co.shp_instance });
    await shpCall(env, key, 'DELETE', '/instances', { instanceId: co.shp_instance });
  }
  await env.DB.prepare('UPDATE companies SET shp_instance = NULL, shp_user = NULL, shp_status = NULL, shp_at = NULL WHERE id = ?').bind(companyId).run();
}
