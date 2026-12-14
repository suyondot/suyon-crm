// Cliente de la API oficial de WhatsApp (Cloud API de Meta)
import { openText } from './secret.js';
import { HttpError } from './util.js';

// Mensajes de error de Meta en palabras simples
const META_ERRORS = {
  131000: 'WhatsApp tuvo una falla momentánea y no envió el mensaje. Toca «Reintentar».',
  131016: 'WhatsApp está con problemas en este momento. Toca «Reintentar» en unos minutos.',
  1: 'WhatsApp tuvo una falla momentánea. Toca «Reintentar».',
  2: 'WhatsApp no está disponible en este momento. Toca «Reintentar» en unos minutos.',
  131047: 'Pasaron más de 24 h desde el último mensaje de la clienta. Solo se puede enviar una plantilla aprobada.',
  131026: 'No se pudo entregar: el número no tiene WhatsApp o su app está desactualizada.',
  131051: 'WhatsApp no acepta ese tipo de mensaje.',
  131052: 'No se pudo descargar el archivo de la clienta.',
  131053: 'WhatsApp no aceptó el archivo. Revisa el formato y el tamaño.',
  131056: 'Demasiados mensajes seguidos a esta clienta. Espera un momento.',
  130429: 'Demasiados mensajes en poco tiempo. Espera un momento.',
  131048: 'Meta frenó los envíos de este número por muchos reportes o bloqueos.',
  131049: 'Meta no entregó el mensaje para cuidar la experiencia de la clienta.',
  131031: 'La cuenta de WhatsApp está bloqueada o restringida. Revisa el Administrador de WhatsApp.',
  131042: 'Hay un problema con el método de pago de la cuenta de WhatsApp.',
  131045: 'El número no está registrado en la API.',
  131021: 'No puedes enviarte mensajes a ti mismo.',
  133010: 'El número no está registrado en la API de WhatsApp.',
  133005: 'El PIN no coincide con el de verificación en dos pasos de este número.',
  133015: 'Meta pide esperar unos minutos antes de volver a activar este número.',
  133016: 'Se intentó activar este número demasiadas veces. Meta deja 10 intentos cada 72 horas: espera y vuelve a probar.',
  368: 'Meta bloqueó temporalmente este número por sus políticas.',
  190: 'El token de WhatsApp venció o no es válido. Hay que poner uno nuevo en Cloudflare (WA_TOKEN).',
  10: 'El token no tiene permiso sobre este número.',
  200: 'El token no tiene permiso sobre este número.',
  100: 'Meta rechazó un dato del envío.',
  4: 'Demasiadas llamadas a Meta. Espera un momento.',
  80007: 'Se llegó al límite de envíos de la cuenta. Espera un momento.',
};

export function friendlyMetaError(err) {
  if (!err) return 'Error desconocido de WhatsApp.';
  const code = err.code;
  let base = META_ERRORS[code] || err.error_data?.details || err.message || err.title || 'Error de WhatsApp.';
  // Para errores genéricos, se agrega lo que dice Meta para poder entender qué falló
  if (META_ERRORS[code] && [100, 10, 200].includes(code)) {
    const detail = err.error_user_msg || err.error_data?.details || err.message;
    if (detail) base += ` Meta dice: «${String(detail).slice(0, 200)}»`;
  }
  return code ? `${base} (código ${code})` : base;
}

// Token de la tienda: el que dio Meta al conectar con un clic (cifrado en la base) o el secreto de Cloudflare
const opened = new Map();
export async function tokenFor(env, store) {
  if (store.__token) return store.__token; // token recién entregado por Meta (al conectar con un clic)
  if (store.token_enc) {
    if (!opened.has(store.token_enc)) {
      try {
        opened.set(store.token_enc, await openText(env, store.token_enc));
      } catch (e) {
        throw new HttpError(400, `No se pudo leer el token de esta tienda: ${e.message} Vuelve a conectar el número.`);
      }
    }
    return opened.get(store.token_enc);
  }
  const name = store.token_secret || 'WA_TOKEN';
  const t = env[name];
  if (!t) throw new HttpError(400, `Falta el token de WhatsApp. Ponlo en Cloudflare como secreto "${name}".`);
  return t;
}

// Fallas momentáneas de Meta: un mensaje que no salió (sin wamid) se vuelve a intentar solo
const MOMENTANEAS = new Set([131000, 131016, 1, 2]);

async function graph(env, store, path, opts = {}) {
  const intentos = opts.method === 'POST' && /\/messages$/.test(path) && !opts.form ? 3 : 1;
  for (let i = 1; ; i++) {
    try {
      return await graphOnce(env, store, path, opts);
    } catch (e) {
      if (!MOMENTANEAS.has(e.meta?.code)) throw e;
      if (i >= intentos) {
        // No era momentáneo: se pregunta a Meta si el número o la cuenta están bloqueados (tarjeta, etc.)
        const motivo = intentos > 1 ? await motivoBloqueo(env, store).catch(() => null) : null;
        if (motivo) e.message = motivo;
        throw e;
      }
      await new Promise((r) => setTimeout(r, env.TEST_MODE ? 50 : 1500 * i));
    }
  }
}

// Si Meta bloqueó el número o su cuenta, se dice por qué en palabras simples (se guarda 10 min por número)
const BLOQUEOS = new Map();
async function motivoBloqueo(env, store) {
  if (!store.phone_number_id) return null;
  const k = store.phone_number_id;
  const hit = BLOQUEOS.get(k);
  if (hit && Date.now() - hit.at < 10 * 60e3) return hit.motivo;
  const d = await graphOnce(env, store, `${k}?fields=health_status`);
  let motivo = null;
  const h = d?.health_status;
  if (h && h.can_send_message === 'BLOCKED') {
    const errs = (h.entities || []).flatMap((x) => (x.can_send_message === 'BLOCKED' ? (x.errors || []).map((er) => ({ ...er, tipo: x.entity_type })) : []));
    const pago = errs.find((er) => er.error_code === 141006 || /payment/i.test(er.error_description || ''));
    if (pago) motivo = 'WhatsApp no dejó enviar: Meta dice que hay un problema con el método de pago de la cuenta. A veces sale así cuando WhatsApp está caído: espera unos minutos y toca «Reintentar»; si sigue igual, revisa la tarjeta en Meta → Facturación y pagos. (código 141006)';
    else if (errs.length) motivo = `Meta bloqueó los envíos de este número: «${String(errs[0].error_description || '').slice(0, 160)}» (código ${errs[0].error_code})`;
    else motivo = 'Meta bloqueó los envíos de este número. Revisa el Administrador de WhatsApp.';
  }
  BLOQUEOS.set(k, { at: Date.now() - (motivo ? 7 * 60e3 : 0), motivo }); // un bloqueo se vuelve a revisar a los 3 min
  return motivo;
}

async function graphOnce(env, store, path, { method = 'GET', json, form } = {}) {
  const token = await tokenFor(env, store);
  const headers = { Authorization: `Bearer ${token}` };
  let body;
  if (json) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(json);
  } else if (form) body = form;
  const res = await fetch(`${env.GRAPH_API}/${path}`, { method, headers, body });
  let data = null;
  try {
    data = await res.json();
  } catch {}
  if (!res.ok || data?.error) {
    const e = new HttpError(502, friendlyMetaError(data?.error || { message: `HTTP ${res.status}` }));
    e.meta = data?.error;
    throw e;
  }
  return data;
}

// Llamada genérica a la Graph API con el token de la tienda (para la Compra a Meta, etc.)
export function graphCall(env, store, path, opts) {
  return graph(env, store, path, opts);
}

// Datos del token para diagnosticar permisos (no expone el token)
export async function tokenInfo(env, store) {
  const token = await tokenFor(env, store);
  const d = (await graph(env, store, `debug_token?input_token=${encodeURIComponent(token)}`)).data || {};
  let app = null;
  try {
    app = await graph(env, store, `${d.app_id}?fields=name`);
  } catch {}
  return {
    app: `${app?.name || '?'} (${d.app_id || '?'})`,
    type: d.type,
    valid: d.is_valid,
    expires: d.expires_at ? new Date(d.expires_at * 1000).toISOString().slice(0, 10) : 'nunca',
    scopes: (d.scopes || []).join(', '),
    granular: (d.granular_scopes || []).map((g) => `${g.scope}: ${g.target_ids ? g.target_ids.join(', ') : 'todas'}`),
  };
}

// Campos sueltos (si Meta no reconoce uno, no rompe los demás)
export async function probeFields(env, store, id, fields) {
  const out = {};
  for (const f of fields) {
    try {
      const r = await graph(env, store, `${id}?fields=${f}`);
      out[f] = r[f] === undefined ? '—' : typeof r[f] === 'object' ? JSON.stringify(r[f]) : String(r[f]);
    } catch (e) {
      out[f] = 'error';
    }
  }
  return out;
}

export async function getPhoneInfo(env, store) {
  return graph(env, store, `${store.phone_number_id}?fields=display_phone_number,verified_name,quality_rating,code_verification_status,platform_type,throughput`);
}

// Busca a qué cuenta de WhatsApp Business pertenece el número, con los permisos del token.
// Devuelve también lo que revisó, para poder explicar qué pasó si no la encuentra.
export async function findWaba(env, store) {
  const token = await tokenFor(env, store);
  const report = { found: null, tried: [], error: null };
  let dbg;
  try {
    dbg = await graph(env, store, `debug_token?input_token=${encodeURIComponent(token)}`);
  } catch (e) {
    report.error = 'No se pudo leer el token: ' + e.message;
    return report;
  }
  const ids = new Set();
  if (store.waba_id) ids.add(String(store.waba_id));
  for (const sc of dbg.data?.granular_scopes || []) {
    if (/whatsapp/.test(sc.scope || '')) for (const t of sc.target_ids || []) ids.add(String(t));
  }
  report.scopes = (dbg.data?.granular_scopes || []).map((sc) => `${sc.scope}${sc.target_ids ? ' (' + sc.target_ids.length + ' cuentas)' : ' (todas)'}`);
  report.tokenType = dbg.data?.type || null;
  if (!ids.size) report.error = 'El token no muestra cuentas de WhatsApp en sus permisos.';
  for (const id of ids) {
    const item = { id, name: null, phones: [], error: null };
    try {
      const info = await graph(env, store, `${id}?fields=name`);
      item.name = info.name || null;
    } catch {}
    try {
      const r = await graph(env, store, `${id}/phone_numbers?fields=id,display_phone_number`);
      item.phones = (r.data || []).map((p) => `${p.display_phone_number || ''} (${p.id})`);
      if ((r.data || []).some((p) => String(p.id) === String(store.phone_number_id))) report.found = id;
    } catch (e) {
      item.error = e.message;
    }
    report.tried.push(item);
  }
  return report;
}

// Activa el número en la API oficial (paso final después de verificarlo por SMS en Meta).
// El PIN de 6 dígitos queda como "verificación en dos pasos" del número.
// Nombre visible del número: el actual, el nuevo que Meta revisó y la calidad.
// Cada campo por separado (si Meta no reconoce uno, no rompe los demás).
export async function nameInfo(env, store) {
  const out = {};
  for (const f of ['verified_name', 'name_status', 'new_name_status', 'new_display_name', 'quality_rating', 'display_phone_number']) {
    try {
      const r = await graph(env, store, `${store.phone_number_id}?fields=${f}`);
      if (r[f] !== undefined) out[f] = r[f];
    } catch {}
  }
  return out;
}

export async function registerNumber(env, store, pin) {
  return graph(env, store, `${store.phone_number_id}/register`, { method: 'POST', json: { messaging_product: 'whatsapp', pin } });
}

export async function subscribeApp(env, store) {
  return graph(env, store, `${store.waba_id}/subscribed_apps`, { method: 'POST' });
}

export async function sendMessage(env, store, to, payload) {
  const data = await graph(env, store, `${store.phone_number_id}/messages`, {
    method: 'POST',
    json: { messaging_product: 'whatsapp', recipient_type: 'individual', to, ...payload },
  });
  return data.messages?.[0]?.id;
}

export function sendText(env, store, to, text, replyTo) {
  const p = { type: 'text', text: { body: text, preview_url: /https?:\/\//.test(text) } };
  if (replyTo) p.context = { message_id: replyTo };
  return sendMessage(env, store, to, p);
}

export async function uploadMedia(env, store, bytes, mime, filename) {
  const form = new FormData();
  form.append('messaging_product', 'whatsapp');
  form.append('type', mime);
  form.append('file', new Blob([bytes], { type: mime }), filename || 'archivo');
  const data = await graph(env, store, `${store.phone_number_id}/media`, { method: 'POST', form });
  return data.id;
}

export function sendMediaById(env, store, to, kind, mediaId, { caption, filename, replyTo, mime } = {}) {
  const obj = { id: mediaId };
  // OGG con Opus = nota de voz (micrófono, foto de perfil y se reproduce al toque). Sin esto llega como «archivo de audio».
  if (kind === 'audio' && /^audio\/ogg/i.test(String(mime || ''))) obj.voice = true;
  if (caption && kind !== 'audio') obj.caption = caption;
  if (kind === 'document' && filename) obj.filename = filename;
  const p = { type: kind, [kind]: obj };
  if (replyTo) p.context = { message_id: replyTo };
  return sendMessage(env, store, to, p);
}

export async function markRead(env, store, wamid) {
  return graph(env, store, `${store.phone_number_id}/messages`, {
    method: 'POST',
    json: { messaging_product: 'whatsapp', status: 'read', message_id: wamid },
  });
}

// Descarga un archivo que mandó la clienta (Meta guarda el id ~30 días)
export async function downloadMedia(env, store, mediaId) {
  const info = await graph(env, store, mediaId);
  const res = await fetch(info.url, { headers: { Authorization: `Bearer ${await tokenFor(env, store)}` } });
  if (!res.ok) throw new Error(`No se pudo descargar el archivo (HTTP ${res.status})`);
  return { body: await res.arrayBuffer(), mime: info.mime_type || res.headers.get('content-type') || 'application/octet-stream', size: info.file_size };
}

// Tipos que WhatsApp acepta para enviar y sus límites (en bytes)
export const SEND_RULES = {
  image: { mimes: ['image/jpeg', 'image/png'], max: 5 * 1024 * 1024 },
  video: { mimes: ['video/mp4', 'video/3gpp'], max: 16 * 1024 * 1024 },
  audio: { mimes: ['audio/aac', 'audio/amr', 'audio/mpeg', 'audio/mp4', 'audio/ogg'], max: 16 * 1024 * 1024 },
  document: { mimes: null, max: 100 * 1024 * 1024 },
};

export function kindForMime(mime) {
  const m = (mime || '').split(';')[0].trim().toLowerCase();
  for (const k of ['image', 'video', 'audio']) if (SEND_RULES[k].mimes.includes(m)) return k;
  if (m === 'audio/x-m4a' || m === 'audio/m4a') return 'audio';
  return 'document';
}

/* ---------- Perfil de WhatsApp (foto, info, descripción, dirección, correo, webs, categoría) ---------- */

export const VERTICALS = {
  APPAREL: 'Ropa y accesorios', BEAUTY: 'Belleza, spa y salón', RETAIL: 'Tienda / compras', EDU: 'Educación', PROF_SERVICES: 'Servicios profesionales',
  EVENT_PLAN: 'Eventos', FINANCE: 'Finanzas', GROCERY: 'Alimentos y abarrotes', HEALTH: 'Salud', RESTAURANT: 'Restaurante', TRAVEL: 'Viajes y transporte',
  AUTO: 'Vehículos', ENTERTAIN: 'Entretenimiento', HOTEL: 'Hotel y alojamiento', NONPROFIT: 'Sin fines de lucro', OTHER: 'Otro', UNDEFINED: 'Sin categoría',
};

export async function getProfile(env, store) {
  const d = await graph(env, store, `${store.phone_number_id}/whatsapp_business_profile?fields=about,address,description,email,profile_picture_url,websites,vertical`);
  return d?.data?.[0] || {};
}

export async function setProfile(env, store, fields) {
  return graph(env, store, `${store.phone_number_id}/whatsapp_business_profile`, { method: 'POST', json: { messaging_product: 'whatsapp', ...fields } });
}

// «Subida reanudable» de Meta: devuelve un código (handle) para la foto de perfil o la foto/video de ejemplo de una plantilla
export async function uploadHandle(env, store, bytes, mime, name = 'archivo') {
  const token = await tokenFor(env, store);
  let appId = env.META_APP_ID;
  if (!appId) appId = (await graph(env, store, `debug_token?input_token=${encodeURIComponent(token)}`))?.data?.app_id;
  if (!appId) throw new HttpError(400, 'No se encontró el ID de la app de Meta. Ponlo en Cloudflare como variable META_APP_ID.');
  const s = await graph(env, store, `${appId}/uploads?file_name=${encodeURIComponent(name)}&file_length=${bytes.byteLength}&file_type=${encodeURIComponent(mime)}`, { method: 'POST' });
  if (!s?.id) throw new HttpError(502, 'Meta no abrió la subida del archivo.');
  const res = await fetch(`${env.GRAPH_API}/${s.id}`, { method: 'POST', headers: { Authorization: `OAuth ${token}`, file_offset: '0', 'Content-Type': mime }, body: bytes });
  let data = null;
  try {
    data = await res.json();
  } catch {}
  if (!res.ok || !data?.h) throw new HttpError(502, friendlyMetaError(data?.error || { message: `No se pudo subir el archivo (HTTP ${res.status})` }));
  return data.h;
}

// Foto de perfil: se sube con la «subida reanudable» de Meta y se usa el código que devuelve
export async function setProfilePhoto(env, store, bytes, mime) {
  const h = await uploadHandle(env, store, bytes, mime, mime === 'image/png' ? 'perfil.png' : 'perfil.jpg');
  await setProfile(env, store, { profile_picture_handle: h });
}

/* ---------- Botones, listas y plantillas ---------- */

const cut = (s, n) => String(s || '').slice(0, n);

// Hasta 3 botones de respuesta (gratis dentro de la ventana de 24 h)
export function sendButtons(env, store, to, body, buttons) {
  return sendMessage(env, store, to, {
    type: 'interactive',
    interactive: { type: 'button', body: { text: cut(body, 1024) }, action: { buttons: buttons.slice(0, 3).map((b) => ({ type: 'reply', reply: { id: cut(b.id, 256), title: cut(b.title, 20) } })) } },
  });
}

// Lista de hasta 10 opciones (ej. tallas o colores)
export function sendList(env, store, to, body, button, rows) {
  return sendMessage(env, store, to, {
    type: 'interactive',
    interactive: {
      type: 'list',
      body: { text: cut(body, 1024) },
      action: { button: cut(button || 'Elegir', 20), sections: [{ title: cut(button || 'Opciones', 24), rows: rows.slice(0, 10).map((r) => ({ id: cut(r.id, 200), title: cut(r.title, 24), ...(r.description ? { description: cut(r.description, 72) } : {}) })) }] },
    },
  });
}

export function sendTemplate(env, store, to, name, lang, params = []) {
  const components = params.length ? [{ type: 'body', parameters: params.map((p) => ({ type: 'text', text: cut(p || '-', 1024) })) }] : [];
  return sendMessage(env, store, to, { type: 'template', template: { name, language: { code: lang || 'es' }, components } });
}

export async function createTemplate(env, store, { name, category, body, example, buttons }) {
  if (!store.waba_id) throw new HttpError(400, 'Falta el identificador de la cuenta de WhatsApp Business de esta tienda.');
  const components = [{ type: 'BODY', text: body, ...(example?.length ? { example: { body_text: [example] } } : {}) }];
  if (buttons?.length) components.push({ type: 'BUTTONS', buttons: buttons.map((t) => ({ type: 'QUICK_REPLY', text: cut(t, 25) })) });
  return graph(env, store, `${store.waba_id}/message_templates`, { method: 'POST', json: { name, language: 'es', category, components } });
}

/* ---------- Plantillas: ver, crear, borrar y mandar (sección Plantillas) ---------- */
export async function listTemplates(env, store) {
  if (!store.waba_id) throw new HttpError(400, 'Esta tienda todavía no tiene su cuenta de WhatsApp conectada.');
  const out = [];
  let path = `${store.waba_id}/message_templates?fields=name,status,category,language,components,rejected_reason,quality_score&limit=100`;
  for (let i = 0; i < 5 && path; i++) {
    const d = await graph(env, store, path);
    out.push(...(d?.data || []));
    const next = d?.paging?.next;
    path = next ? next.replace(/^https?:\/\/[^/]+\/v[\d.]+\//, '') : null;
  }
  return out;
}

// header: { format: 'TEXT'|'IMAGE'|'VIDEO', text, handle } · buttons: [{ type: 'QUICK_REPLY'|'URL', text, url }]
export async function createTemplateFull(env, store, { name, category, language = 'es', header, body, example, footer, buttons }) {
  if (!store.waba_id) throw new HttpError(400, 'Esta tienda todavía no tiene su cuenta de WhatsApp conectada.');
  const components = [];
  if (header?.format === 'TEXT' && header.text) components.push({ type: 'HEADER', format: 'TEXT', text: cut(header.text, 60) });
  if (header && (header.format === 'IMAGE' || header.format === 'VIDEO') && header.handle) components.push({ type: 'HEADER', format: header.format, example: { header_handle: [header.handle] } });
  components.push({ type: 'BODY', text: body, ...(example?.length ? { example: { body_text: [example] } } : {}) });
  if (footer) components.push({ type: 'FOOTER', text: cut(footer, 60) });
  if (buttons?.length) components.push({ type: 'BUTTONS', buttons: buttons.map((b) => (b.type === 'URL' ? { type: 'URL', text: cut(b.text, 25), url: b.url } : { type: 'QUICK_REPLY', text: cut(b.text, 25) })) });
  return graph(env, store, `${store.waba_id}/message_templates`, { method: 'POST', json: { name, language, category, components } });
}

export function deleteTemplate(env, store, name) {
  return graph(env, store, `${store.waba_id}/message_templates?name=${encodeURIComponent(name)}`, { method: 'DELETE' });
}

// Manda una plantilla con su foto/video de cabecera (id de Meta) y los datos {{1}}, {{2}}…
export function sendTemplateFull(env, store, to, { name, language = 'es', headerKind, headerId, params = [] }) {
  const components = [];
  if (headerKind && headerId) components.push({ type: 'header', parameters: [{ type: headerKind, [headerKind]: { id: headerId } }] });
  if (params.length) components.push({ type: 'body', parameters: params.map((p) => ({ type: 'text', text: cut(p || '-', 1024) })) });
  return sendMessage(env, store, to, { type: 'template', template: { name, language: { code: language }, components } });
}

export async function templateStatus(env, store, name) {
  const d = await graph(env, store, `${store.waba_id}/message_templates?name=${encodeURIComponent(name)}&fields=name,status,language,rejected_reason`);
  return (d?.data || []).find((t) => t.name === name) || null;
}
