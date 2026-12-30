// Control Total — punto de entrada del Worker
import { Hono } from 'hono';
import { ensureSchema, AVISO_ANTES_DE_IR } from './migrations.js';
import { HttpError, safeEqual, now } from './util.js';
import api from './api.js';
import { verifySignature, processWebhook, logWebhook } from './webhook.js';
import { privacyPage, deletionPage, termsPage, plansPage } from './pages.js';
import { landingPage } from './landing.js';
import { loadLanding, serveLandingMedia } from './landing-data.js';
import { loadPlan, optionsOf } from './billing.js';
import { currentUser, olvidarSesiones } from './auth.js';
import { runJobs, cleanJobs, rescatarTrabados, olvidarPruebasIA } from './bot.js';
import { runOrderJobs, syncPendientes, renovarPlantillas } from './automations.js';
import { trackDue, recibidasPorShalom } from './rastreo.js';
import { mostradorAuto, noDejadas, tocaRevisar, tocaMostrador, tocaNoDejadas } from './mostrador.js';
import { pedirVentanas, avisarDemoras } from './guias.js';
import { handleShopify } from './shopify.js';
import { handlePagoIn } from './api-pagos.js';
import { tokenReminders } from './signup.js';
import { autoCapiAll } from './capi.js';
import { notify } from './bot.js';
import { guiasEnFila } from './crearguias.js';
import { guiasPorChat } from './envios.js';
import { instalarEnvoltura, olvidarMemo } from './dbwrap.js';
import { metaAdsCron } from './metaads.js';
import { datosSheet, asignarDesdeHoja } from './planilla-sheet.js';

const app = new Hono();

// Seguridad (7 dic 2026): cabeceras en todo lo que responde el Worker
const SEC = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'X-Frame-Options': 'SAMEORIGIN',
  'Permissions-Policy': 'camera=(self), microphone=(self), geolocation=(), payment=(), usb=()',
  'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
};
// Archivos que mandan las clientas (o que se suben): nunca se abren como página dentro de la app. Un HTML, SVG o
// script se descarga, y todo lo demás va en una caja cerrada (sandbox) sin poder correr código ni leer la sesión.
const PELIGROSO = /html|svg|xml|javascript|ecmascript/i;
function protegerArchivo(res) {
  const ct = res.headers.get('content-type') || '';
  if (!ct || /json/i.test(ct)) return;
  if (PELIGROSO.test(ct)) {
    res.headers.set('Content-Type', 'application/octet-stream');
    res.headers.set('Content-Disposition', 'attachment');
  }
  // El visor de PDF de Chrome no abre con sandbox: el PDF solo lleva lo demás
  if (!/pdf/i.test(ct)) res.headers.set('Content-Security-Policy', "sandbox; default-src 'none'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'unsafe-inline'");
}

app.use('*', async (c, next) => {
  instalarEnvoltura(c.env);
  if (c.req.method !== 'GET') olvidarMemo();
  const p = new URL(c.req.url).pathname;
  const t0 = Date.now();
  if (p.startsWith('/api/') || p === '/webhook' || p.startsWith('/shopify/') || p.startsWith('/pagos/')) await ensureSchema(c.env.DB);
  await next();
  try {
    for (const [k, v] of Object.entries(SEC)) c.res.headers.set(k, v);
    if (p.startsWith('/api/') || p.startsWith('/inicio/media/')) protegerArchivo(c.res);
    c.res.headers.set('Server-Timing', `app;dur=${Date.now() - t0}`);
  } catch {
    // Respuestas con cabeceras fijas (no se pueden tocar): van como están
  }
});

// Freno a los intentos repetidos (7 dic): entrar, crear cuenta, recuperar la clave y códigos por correo.
// Máximo 10 por minuto desde la misma conexión en cada una; así nadie puede probar contraseñas a montones.
const FRENO = /^\/api\/(login|recover|setup|registro|correo\/|invites\/[^/]+\/accept|resets\/|agenda$)/;
app.use('/api/*', async (c, next) => {
  if (c.req.method === 'POST' && c.env.AUTH_LIMIT && !c.env.TEST_MODE) {
    const p = new URL(c.req.url).pathname;
    const m = p.match(FRENO);
    if (m) {
      const ip = c.req.header('cf-connecting-ip') || 'x';
      const { success } = await c.env.AUTH_LIMIT.limit({ key: `${m[1]}:${ip}` }).catch(() => ({ success: true }));
      if (!success) return c.json({ error: 'Demasiados intentos seguidos. Espera un minuto y vuelve a intentar.' }, 429);
    }
  }
  await next();
});

// Protección contra pedidos de otras páginas: la app manda siempre este encabezado
app.use('/api/*', async (c, next) => {
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD' && c.req.header('x-crm') !== '1') {
    return c.json({ error: 'Pedido no permitido.' }, 403);
  }
  c.header('Cache-Control', 'no-store');
  await next();
  // Después de cualquier cambio, la sesión recordada en memoria se vuelve a leer (nombre, correo confirmado…)
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD' && c.get('user')?.id) olvidarSesiones(c.get('user').id);
});

app.route('/api', api);

// Solo para pruebas locales: corre el cron del bot al instante
app.post('/__test/jobs', async (c) => {
  if (!c.env.TEST_MODE) return c.text('No existe', 404);
  await ensureSchema(c.env.DB);
  if (c.req.query('shift')) {
    await c.env.DB.prepare('UPDATE bot_jobs SET run_at = run_at - ? WHERE done_at IS NULL').bind(Number(c.req.query('shift'))).run();
    await c.env.DB.prepare('UPDATE order_jobs SET run_at = run_at - ? WHERE done_at IS NULL').bind(Number(c.req.query('shift'))).run();
  }
  if (c.req.query('track')) await c.env.DB.prepare('UPDATE orders SET guia_at = NULL WHERE guia IS NOT NULL').run();
  await runJobs(c.env);
  await runOrderJobs(c.env);
  const fila = await guiasEnFila(c.env);
  await trackDue(c.env);
  const ventanas = await pedirVentanas(c.env);
  const demoras = c.req.query('demoras') ? await avisarDemoras(c.env) : undefined;
  const chatGuias = await guiasPorChat(c.env);
  if (c.req.query('reprobar')) olvidarPruebasIA();
  const rescate = c.req.query('rescate') ? await rescatarTrabados(c.env) : undefined;
  let renovadas;
  if (c.req.query('renovar')) {
    for (const q of AVISO_ANTES_DE_IR) await c.env.DB.prepare(q).run();
    renovadas = await renovarPlantillas(c.env);
  }
  return c.json({ ok: true, renovadas, ventanas, demoras, fila, chatGuias, rescate });
});

app.get('/__test/order-jobs/:id', async (c) => {
  if (!c.env.TEST_MODE) return c.text('No existe', 404);
  const { results } = await c.env.DB.prepare('SELECT kind, run_at, done_at, canceled_at FROM order_jobs WHERE order_id = ? ORDER BY run_at').bind(Number(c.req.param('id'))).all();
  return c.json({ jobs: results });
});

/* ---------- Shopify (pedidos y carritos) ---------- */
app.post('/shopify/:storeId/:key', handleShopify);

/* ---------- Pagos que reenvía la app del celular (Yape/Plin/banco) ---------- */
app.on(['GET', 'POST'], '/pagos/:storeId/:key', handlePagoIn);
// 📋 Planilla de Lima para el Google Sheet del equipo (la hoja pregunta con el enlace secreto de la empresa)
app.get('/planilla/:companyId/:key', async (c) => {
  const id = Number(c.req.param('companyId')) || 0;
  const key = String(c.req.param('key') || '');
  const row = key.length >= 16 ? await c.env.DB.prepare('SELECT planilla_key FROM companies WHERE id = ?').bind(id).first() : null;
  if (!row?.planilla_key || row.planilla_key !== key) return c.json({ error: 'Enlace no válido' }, 403);
  const q = c.req.query('dia');
  const dia = /^\d{4}-\d{2}-\d{2}$/.test(q || '') ? q : new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10);
  return c.json(await datosSheet(c.env, id, dia));
});
// La hoja eligió el motorizado (Smith, Víctor…) de un pedido de Lima
app.post('/planilla/:companyId/:key/asignar', async (c) => {
  const id = Number(c.req.param('companyId')) || 0;
  const key = String(c.req.param('key') || '');
  const row = key.length >= 16 ? await c.env.DB.prepare('SELECT planilla_key FROM companies WHERE id = ?').bind(id).first() : null;
  if (!row?.planilla_key || row.planilla_key !== key) return c.json({ error: 'Enlace no válido' }, 403);
  const b = await c.req.json().catch(() => ({}));
  return c.json(await asignarDesdeHoja(c.env, id, b));
});

/* ---------- Webhook de Meta ---------- */

// Meta verifica la URL una sola vez al configurarla
app.get('/webhook', (c) => {
  const q = c.req.query();
  if (q['hub.mode'] === 'subscribe' && c.env.WA_VERIFY_TOKEN && safeEqual(q['hub.verify_token'], c.env.WA_VERIFY_TOKEN)) {
    return c.text(q['hub.challenge'] || '');
  }
  return c.text('Token de verificación incorrecto', 403);
});

app.post('/webhook', async (c) => {
  const raw = await c.req.arrayBuffer();
  const sig = await verifySignature(c.env, raw, c.req.header('x-hub-signature-256'));
  if (!sig.ok) {
    await logWebhook(c.env, 'firma_rechazada', null, sig.reason);
    return c.text('Firma inválida', 401);
  }
  let payload;
  try {
    payload = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    return c.text('JSON inválido', 400);
  }
  try {
    await processWebhook(c.env, payload, c.executionCtx);
  } catch (e) {
    console.error('webhook', e);
    await logWebhook(c.env, 'error_interno', null, e.message);
    return c.text('Error', 500); // Meta lo reintentará
  }
  return c.text('OK');
});

/* ---------- Páginas públicas para Meta ---------- */

app.get('/privacidad', (c) => c.html(privacyPage(c.env)));
app.get('/eliminar-datos', (c) => c.html(deletionPage(c.env)));
app.get('/terminos', (c) => c.html(termsPage(c.env)));
app.get('/planes', async (c) => {
  const plan = await loadPlan(c.env);
  return c.html(plansPage(c.env, plan, optionsOf(plan, { numbers: 2, users: 2 })));
});
app.get('/inicio', async (c) => {
  const logged = !!(await currentUser(c).catch(() => null));
  return c.html(landingPage(c.env, await loadPlan(c.env), { logged, extra: await loadLanding(c.env) }));
});
app.get('/inicio/media/:name', (c) => serveLandingMedia(c));

app.onError((err, c) => {
  if (err instanceof HttpError) return c.json({ error: err.message, ...(err.extra || {}) }, err.status);
  console.error(err);
  // Guarda los últimos 30 errores (ruta + mensaje) para revisarlos sin acceso a los registros de Cloudflare
  c.executionCtx?.waitUntil?.(
    (async () => {
      const row = await c.env.DB.prepare("SELECT value FROM platform_settings WHERE key = 'errores'").first().catch(() => null);
      let list = [];
      try {
        list = JSON.parse(row?.value || '[]');
      } catch {}
      list.unshift({ at: Date.now(), m: c.req.method, p: c.req.path, e: String(err?.message || err).slice(0, 300), s: String(err?.stack || '').split('\n').slice(1, 4).join(' | ').slice(0, 300) });
      await c.env.DB.prepare("INSERT INTO platform_settings (key, value, updated_at) VALUES ('errores', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").bind(JSON.stringify(list.slice(0, 30)), Date.now()).run();
    })().catch(() => {})
  );
  return c.json({ error: 'Algo falló en el servidor. Intenta de nuevo.' }, 500);
});

app.notFound((c) => (c.req.path.startsWith('/api/') ? c.json({ error: 'No existe.' }, 404) : c.env.ASSETS.fetch(c.req.raw)));

export default {
  fetch: app.fetch,
  // Cada minuto: seguimientos y esperas del bot. Una vez al día: limpieza.
  async scheduled(event, env) {
    instalarEnvoltura(env);
    await ensureSchema(env.DB);
    if (event.cron !== '0 8 * * *') {
      await runJobs(env);
      await runOrderJobs(env);
      // Guías que Shalom hizo esperar (429): el sistema las crea solas
      await guiasEnFila(env).catch((e) => console.error('guias en fila', e));
      // Rastreo de guías: cada 10 minutos (cada minuto leía la tabla de pedidos entera)
      const min = new Date(event.scheduledTime || Date.now()).getUTCMinutes();
      if (min % 10 === 0) await trackDue(env).catch((e) => console.error('rastreo', e));
      // Guías creadas por Control Total que Shalom ya recibió (salieron de pendientes): sale «Guía enviada» (cada 20 min)
      // (17 dic, Jordan) de 5 a 9 p. m. cada 5 minutos (cuando dejan los paquetes), el resto cada 20
      const tt = event.scheduledTime || Date.now();
      if (tocaMostrador(tt, min) && (await env.DB.prepare("SELECT value FROM platform_settings WHERE key = 'mostrador_on'").first())?.value === '1') await mostradorAuto(env).catch((e) => console.error('mostrador', e));
      if (tocaRevisar(tt, min)) await recibidasPorShalom(env).catch((e) => console.error('recibidas shalom', e));
      // 9 p. m.: paquetes con guía registrada que Shalom no recibió
      if (await tocaNoDejadas(env, tt).catch(() => false)) {
        await recibidasPorShalom(env).catch(() => {});
        await noDejadas(env).catch((e) => console.error('no dejadas', e));
      }
      // Provincia esperando su guía con la ventana por cerrarse: «escríbeme algo para mandarte tu guía» (uno por número cada 2 min)
      if (min % 2 === 0) await pedirVentanas(env).catch((e) => console.error('ventanas', e));
      // 🚚 Retrasados en camino (3+ días): se le avisa sola la demora, una vez
      if (min % 10 === 4) await avisarDemoras(env).catch((e) => console.error('demoras', e));
      // Fotos de guías que el equipo manda por el chat: la guía física manda (no se envía dos veces)
      if (min % 2 === 1) await guiasPorChat(env).catch((e) => console.error('guias por chat', e));
      // Chats que quedaron en «Estamos validando» porque la IA se cayó: vuelven solos al bot cuando la IA responde
      if (min % 5 === 2) await rescatarTrabados(env).catch((e) => console.error('rescate', e));
      // Plantillas que Meta ya aprobó y el sistema no se enteró
      if (min % 5 === 3) await renovarPlantillas(env).catch((e) => console.error('renovar plantillas', e));
      if (min % 15 === 8) await syncPendientes(env).catch((e) => console.error('plantillas', e));
      // Gasto de Meta Ads de cada tienda (7:40 p. m. y 12:20 a. m. de Lima)
      await metaAdsCron(env).catch((e) => console.error('meta ads', e));
      return;
    }
    const t = now();
    await env.DB.batch([
      env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(t),
      env.DB.prepare('DELETE FROM invites WHERE expires_at < ? AND used_at IS NULL').bind(t - 30 * 864e5),
      env.DB.prepare('DELETE FROM password_resets WHERE expires_at < ?').bind(t - 864e5),
      env.DB.prepare('DELETE FROM webhook_log WHERE received_at < ?').bind(t - 14 * 864e5),
      env.DB.prepare('DELETE FROM notifications WHERE created_at < ? AND read_at IS NOT NULL').bind(t - 60 * 864e5),
    ]);
    await tokenReminders(env, notify).catch((e) => console.error('token', e));
    await cleanJobs(env).catch((e) => console.error('jobs', e));
    await autoCapiAll(env).catch((e) => console.error('capi', e));
  },
};
