// Conectar WhatsApp con un clic (Registro insertado de Meta).
// El navegador abre la ventana de Meta; aquí se cambia el código por el token de la tienda,
// se suscribe la app a su cuenta de WhatsApp y se activa el número.
import { autoCapi, capiStep } from './capi.js';
import { now, clip, HttpError } from './util.js';
import { sealText } from './secret.js';
import { graphCall } from './whatsapp.js';

const apiVersion = (env) => (/\/(v\d+\.\d+)/.exec(env.GRAPH_API || '') || [])[1] || 'v23.0';
let appIdCache = null;

// ID de la app de Meta: variable META_APP_ID o, si no está, se lee del token principal
export async function appIdOf(env) {
  if (env.META_APP_ID) return String(env.META_APP_ID);
  if (appIdCache) return appIdCache;
  if (!env.WA_TOKEN) return null;
  try {
    const d = await graphCall(env, { token_secret: 'WA_TOKEN' }, `debug_token?input_token=${encodeURIComponent(env.WA_TOKEN)}`);
    appIdCache = d?.data?.app_id ? String(d.data.app_id) : null;
  } catch {}
  return appIdCache;
}

export async function signupInfo(env, origin) {
  const appId = await appIdOf(env);
  const configId = env.META_ES_CONFIG ? String(env.META_ES_CONFIG) : null;
  const falta = [];
  if (!appId) falta.push('app');
  if (!configId) falta.push('config');
  if (!env.META_APP_SECRET) falta.push('secret');
  // La ventana de Meta usa la versión más nueva del SDK (Registro insertado v4); la API sigue con GRAPH_API
  return { ready: !falta.length, falta, app_id: appId, config_id: configId, version: env.META_SDK_VERSION || 'v25.0', domain: origin };
}

// El código de la ventana de Meta (SDK de JavaScript) a veces exige el mismo redirect_uri con que se abrió
// y otras veces ninguno («Error validating verification code…», subcódigo 36008). Un intento fallido NO gasta
// el código, así que se prueban en orden: sin redirect_uri, la página exacta, el dominio con «/» y sin «/».
export function redirectCandidates(pageUrl, origin, dialogRedirect = '') {
  const out = [];
  // 1) la que usó la ventana de Meta (se lee en el navegador), solo si es de Facebook o de este dominio
  try {
    const d = new URL(dialogRedirect);
    if (d.protocol === 'https:' && (/(^|\.)(facebook|fbcdn)\.(com|net)$/.test(d.hostname) || d.origin === new URL(origin || pageUrl).origin)) out.push(dialogRedirect);
  } catch {}
  out.push(null);
  const add = (u) => {
    if (u !== null && u !== undefined && !out.includes(u)) out.push(u);
  };
  let o = '';
  try {
    o = new URL(origin || pageUrl).origin;
  } catch {}
  try {
    const u = new URL(pageUrl);
    if (u.origin === o) add(u.origin + u.pathname);
  } catch {}
  if (o) {
    add(o + '/');
    add(o);
  }
  add('');
  return out.slice(0, 7);
}

async function exchangeCode(env, code, { page_url, origin, dialog_redirect } = {}) {
  const appId = await appIdOf(env);
  if (!appId || !env.META_APP_SECRET) throw new HttpError(400, 'Falta configurar la app de Meta (ID de la app o su clave secreta).');
  let last = '';
  const tried = [];
  for (const ru of redirectCandidates(page_url, origin, dialog_redirect)) {
    tried.push(ru === null ? 'sin' : ru === '' ? 'vacío' : ru.slice(0, 60));
    const u = `${env.GRAPH_API}/oauth/access_token?client_id=${encodeURIComponent(appId)}&client_secret=${encodeURIComponent(env.META_APP_SECRET)}&code=${encodeURIComponent(code)}${ru === null ? '' : `&redirect_uri=${encodeURIComponent(ru)}`}`;
    const res = await fetch(u);
    const d = await res.json().catch(() => ({}));
    if (res.ok && d.access_token) return d.access_token;
    last = d?.error?.message || String(res.status);
    // Solo se reintenta si el problema es el redirect_uri; otro error (código vencido, usado) corta
    if (!(d?.error?.error_subcode === 36008 || /redirect_uri/i.test(last))) break;
  }
  console.log('signup exchange failed', JSON.stringify({ tried, dialog: !!dialog_redirect, last }));
  throw new HttpError(502, `Meta no entregó el permiso de la cuenta: ${last}. Vuelve a tocar el botón (el código dura 30 segundos). [${tried.length} intentos${dialog_redirect ? '' : ', sin dirección de la ventana'}]`);
}

// Pide los permisos con el token NUEVO de la tienda (no el de Cloudflare)
const asStore = (token, extra = {}) => ({ ...extra, token_enc: null, token_secret: '__signup__', __token: token });

export async function connectSignup(env, store, { code, phone_number_id, waba_id, coexistencia, page_url, origin, dialog_redirect, es_event }) {
  const steps = [];
  if (!/^[\w-]{10,}$/.test(String(code || ''))) throw new HttpError(400, 'Falta el código de Meta. Vuelve a tocar el botón.');
  const token = await exchangeCode(env, String(code), { page_url, origin, dialog_redirect });
  steps.push('Meta entregó el permiso para esta cuenta de WhatsApp');
  const tenv = { ...env, __signup__: token };
  const tst = asStore(token);
  // Cuándo vence este permiso (la configuración de Meta da 30 o 60 días; 0 = no vence)
  const dbg0 = await graphCall(tenv, tst, `debug_token?input_token=${encodeURIComponent(token)}`).catch(() => null);
  const expSec = Number(dbg0?.data?.expires_at) || 0;
  const tokenExp = expSec > 0 ? expSec * 1000 : null;
  let waba = String(waba_id || '').replace(/\D/g, '');
  let phone = String(phone_number_id || '').replace(/\D/g, '');
  if (!waba || !phone) {
    // Por si la ventana no devolvió los datos: se buscan con el token
    const dbg = dbg0;
    const ids = (dbg?.data?.granular_scopes || []).find((x) => x.scope === 'whatsapp_business_management')?.target_ids || [];
    if (!waba && ids.length) waba = String(ids[0]);
    if (waba && !phone) {
      const ph = await graphCall(tenv, tst, `${waba}/phone_numbers?fields=id,display_phone_number`).catch(() => null);
      phone = String(ph?.data?.[0]?.id || '');
    }
  }
  if (!waba) throw new HttpError(400, `Meta no devolvió la cuenta de WhatsApp. Vuelve a intentarlo y termina todos los pasos de la ventana.${es_event ? ` [ventana: ${es_event}]` : ''}`);
  if (!phone) throw new HttpError(400, 'La cuenta quedó conectada pero sin número. Vuelve a tocar el botón y agrega el número en la ventana de Meta.');
  const other = await env.DB.prepare('SELECT id, name FROM stores WHERE phone_number_id = ? AND id != ?').bind(phone, store.id).first();
  if (other) throw new HttpError(409, `Ese número ya está en la tienda «${other.name}».`);
  const sealed = await sealText(env, token);
  const via = coexistencia ? 'coexistencia' : 'embedded';
  await env.DB.prepare("UPDATE stores SET capi_dataset = CASE WHEN waba_id = ?2 THEN capi_dataset ELSE NULL END, phone_number_id = ?1, waba_id = ?2, token_enc = ?3, token_exp = ?4, connected_via = ?5, coex_sync = NULL, status = 'pendiente', connect_error = NULL, rev = rev + 1 WHERE id = ?6")
    .bind(phone, waba, sealed, tokenExp, via, store.id).run();
  const st = { ...store, phone_number_id: phone, waba_id: waba };
  await graphCall(tenv, { ...st, ...tst }, `${waba}/subscribed_apps`, { method: 'POST' });
  steps.push('La app quedó suscrita: los mensajes de este número llegan a Control Total');
  if (!coexistencia) {
    const pin = String(Math.floor(100000 + Math.random() * 900000));
    try {
      await graphCall(tenv, { ...st, ...tst }, `${phone}/register`, { method: 'POST', json: { messaging_product: 'whatsapp', pin } });
      await env.DB.prepare('UPDATE stores SET wa_pin_enc = ? WHERE id = ?').bind(await sealText(env, pin), store.id).run();
      steps.push('Número activado en la API (PIN de dos pasos guardado cifrado)');
    } catch (e) {
      steps.push(`Activar el número: ${e.message}`);
    }
  } else {
    // Coexistencia: el número ya está registrado (NO se llama a register). Meta da 24 h para traer
    // los contactos y el historial del celular, y cada uno se puede pedir UNA sola vez.
    steps.push('Número de la app WhatsApp Business: sigue funcionando también en el celular');
    const sync = await coexSync(tenv, { ...store, phone_number_id: phone, waba_id: waba, ...tst }, { fresh: true });
    if (sync.contacts?.ok) steps.push('Contactos del celular: pedidos a Meta (llegan en unos minutos)');
    else steps.push(`Contactos del celular: ${sync.contacts?.error || 'no se pudieron pedir'} (reintenta desde Número de WhatsApp en las próximas 24 h)`);
    if (sync.history?.ok) steps.push('Historial de chats: pedido. En tu celular acepta «Compartir historial» y deja la app WhatsApp Business abierta unos minutos');
    else steps.push(`Historial de chats: ${sync.history?.error || 'no se pudo pedir'} (reintenta desde Número de WhatsApp en las próximas 24 h)`);
  }
  const info = await graphCall(tenv, { ...st, ...tst }, `${phone}?fields=display_phone_number,verified_name,quality_rating`).catch(() => ({}));
  await env.DB.prepare("UPDATE stores SET status = 'activo', connect_error = NULL, verified_name = ?, phone_display = COALESCE(?, phone_display), rev = rev + 1 WHERE id = ?")
    .bind(info.verified_name || null, info.display_phone_number || null, store.id).run();
  steps.push(`Conectado como ${info.verified_name || 'tu negocio'} · ${info.display_phone_number || phone}`);
  const cs = capiStep(await autoCapi(env, store.id, { force: true }).catch((e) => ({ error: e.message })));
  if (cs) steps.push(cs);
  if (tokenExp) steps.push(`Info: el permiso de Meta vence el ${new Date(tokenExp).toLocaleDateString('es-PE', { timeZone: store.timezone || 'America/Lima', day: 'numeric', month: 'long', year: 'numeric' })}. Antes de esa fecha te avisamos para volver a tocar «Conectar WhatsApp» (mismo número, 1 minuto).`);
  return { steps, at: now(), via, phone: clip(info.display_phone_number || phone, 40) };
}

// ---------- Coexistencia: traer contactos e historial del celular ----------
export const COEX_WINDOW = 24 * 3600e3; // Meta da 24 h desde que se conectó
export const COEX_TYPES = { contacts: 'smb_app_state_sync', history: 'history' };

export function parseCoex(raw) {
  try {
    const o = raw ? JSON.parse(raw) : null;
    return o && typeof o === 'object' ? o : null;
  } catch {
    return null;
  }
}

// Pide a Meta lo que falta (cada tipo una sola vez por conexión). `fresh` = recién conectado (empieza de cero).
export async function coexSync(env, store, { fresh = false } = {}) {
  const t = now();
  let s = fresh ? null : parseCoex(store.coex_sync);
  if (!s) s = { at: t };
  if (t - s.at > COEX_WINDOW) {
    s.expired = true;
  } else {
    for (const [k, type] of Object.entries(COEX_TYPES)) {
      if (s[k]?.ok) continue;
      try {
        const r = await graphCall(env, store, `${store.phone_number_id}/smb_app_data`, { method: 'POST', json: { messaging_product: 'whatsapp', sync_type: type } });
        s[k] = { ok: true, request_id: r?.request_id || null, at: now() };
      } catch (e) {
        s[k] = { ok: false, error: clip(e.message, 200), at: now() };
      }
    }
  }
  await env.DB.prepare('UPDATE stores SET coex_sync = ?, rev = rev + 1 WHERE id = ?').bind(JSON.stringify(s), store.id).run();
  return s;
}

// Una vez al día: avisa a la tienda cuando su permiso de Meta está por vencer o ya venció
export async function tokenReminders(env, notify) {
  const t = now();
  const { results } = await env.DB.prepare('SELECT id, name, token_exp, timezone FROM stores WHERE token_exp IS NOT NULL AND token_enc IS NOT NULL AND token_exp < ?').bind(t + 7 * 864e5).all();
  for (const s of results) {
    const dias = Math.ceil((s.token_exp - t) / 864e5);
    const fecha = new Date(s.token_exp).toLocaleDateString('es-PE', { timeZone: s.timezone || 'America/Lima', day: 'numeric', month: 'long' });
    await notify(env, s.id, dias > 0
      ? { kind: 'aviso', title: `El permiso de WhatsApp vence en ${dias} ${dias === 1 ? 'día' : 'días'} (${fecha})`, body: 'Entra a Configuración → Número de WhatsApp y toca «Conectar WhatsApp» otra vez con el mismo número. Toma 1 minuto y no se pierde nada.', dedupe: true }
      : { kind: 'error', title: 'Venció el permiso de WhatsApp: el número dejó de mandar mensajes', body: 'Entra a Configuración → Número de WhatsApp y toca «Conectar WhatsApp» otra vez con el mismo número.', dedupe: true }).catch(() => {});
  }
}
