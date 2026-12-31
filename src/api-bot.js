// API de Bot Suyon AI (Configuración → Herramientas) y de Avisos
import { Hono } from 'hono';
import { iaInfoOf } from './billetera.js';
import { now, fail, clip, windowOpen, localDay, tzOffset } from './util.js';
import { storeFor, chatFor, requireUser } from './auth.js';
import { mediaKey } from './webhook.js';
import { kindForMime, SEND_RULES } from './whatsapp.js';
import {
  NODE_TYPES, IA_MODELS, PROMPT_VARS, entregaDia, loadSettings, loadFlow, flowStats, startFlow, cancelJobs, testIA, addLabel, onInbound, runJob, seguirBot,
} from './bot.js';
import { flowPantalon, flowCargo, PROMPT_CARGO, PROMPT_PANTALON, KNOWLEDGE_PANTALON, PROMPT_GENERICO, TEMPLATE_ASSETS, assetsFor, flowVentasCT, PROMPT_VENTAS_CT, KNOWLEDGE_VENTAS_CT } from './bot-template.js';

import { listar as listarGuardados, guardar as guardarProducto, activar as activarGuardado, borrar as borrarGuardado } from './guardados.js';

const r = new Hono();

/* ---------- Productos guardados (caja fuerte) ---------- */
r.get('/stores/:id/guardados', async (c) => {
  const st = await storeFor(c, c.req.param('id'), 'config');
  return c.json({ guardados: await listarGuardados(c.env, st.id) });
});
r.post('/stores/:id/guardados', async (c) => {
  const st = await storeFor(c, c.req.param('id'), 'config');
  const u = await requireUser(c);
  const b = await body(c);
  await guardarProducto(c.env, st.id, b.name, u.id);
  return c.json({ guardados: await listarGuardados(c.env, st.id) });
});
r.post('/stores/:id/guardados/:gid/activar', async (c) => {
  const st = await storeFor(c, c.req.param('id'), 'config');
  const u = await requireUser(c);
  const res = await activarGuardado(c.env, st.id, Number(c.req.param('gid')), u.id);
  return c.json({ ...res, guardados: await listarGuardados(c.env, st.id) });
});
r.delete('/stores/:id/guardados/:gid', async (c) => {
  const st = await storeFor(c, c.req.param('id'), 'config');
  await borrarGuardado(c.env, st.id, Number(c.req.param('gid')));
  return c.json({ guardados: await listarGuardados(c.env, st.id) });
});
const body = async (c) => {
  try {
    return await c.req.json();
  } catch {
    return {};
  }
};
const bump = (env, storeId) => env.DB.prepare('UPDATE stores SET rev = rev + 1 WHERE id = ?').bind(storeId).run();
const inList = (n) => Array(n).fill('?').join(',');
const today = (tz) => localDay(now(), tz);

/* ---------- Ajustes ---------- */

const SETTING_RULES = {
  bot_on: (v) => (v ? 1 : 0),
  audience: (v) => (v === 'todas' ? 'todas' : 'equipo'),
  test_numbers: (v) => clip(String(v || '').replace(/[^\d,;\s+]/g, ''), 400),
  ia_model: (v) => (IA_MODELS[v] ? v : fail(400, 'Ese modelo no existe.')),
  ia_secret: (v) => (/^[A-Z][A-Z0-9_]{2,40}$/.test(String(v || '')) ? v : fail(400, 'Nombre de secreto inválido (solo MAYÚSCULAS, números y _).')),
  ia_daily_cap: (v) => Math.min(Math.max(Number(v) || 0, 0), 500),
  ia_prompt: (v) => (v == null || v === '' ? null : String(v).slice(0, 40000)),
  ia_knowledge: (v) => (v == null ? null : String(v).slice(0, 40000)),
  ia_delay_s: (v) => Math.min(Math.max(Math.round(Number(v) || 0), 0), 20),
  ia_history: (v) => Math.min(Math.max(Math.round(Number(v) || 50), 4), 100),
  ia_follow_min: (v) => Math.min(Math.max(Math.round(Number(v) || 0), 0), 1440),
  ia_follow_text: (v) => clip(String(v || ''), 1000),
  ia_follow_auto: (v) => (v ? 1 : 0),
  postventa_on: (v) => (v ? 1 : 0),
  pay_yape: (v) => clip(String(v || '').trim(), 40),
  pay_titular: (v) => clip(String(v || '').trim(), 80),
  pay_bcp: (v) => clip(String(v || '').trim(), 40),
  pay_cci: (v) => clip(String(v || '').trim(), 40),
  corte_h: (v) => Math.min(Math.max(Math.round(Number(v)), 0), 23) || 0,
  entrega_sab: (v) => (v ? 1 : 0),
  entrega_dom: (v) => (v ? 1 : 0),
  entrega_horario: (v) => clip(String(v || '').trim(), 60) || 'entre 2 y 8 p.m.',
  dias_esp: (v) => {
    let a = v;
    try { if (typeof a === 'string') a = JSON.parse(a || '[]'); } catch { a = []; }
    if (!Array.isArray(a)) a = [];
    const n = (x, d) => (x == null || x === '' ? undefined : Math.min(Math.max(Math.round(Number(x) * 2) / 2, 0), 24)); // medias horas (10.5 = 10:30)
    const out = a.filter((x) => x && /^\d{4}-\d{2}-\d{2}$/.test(x.dia || '')).slice(0, 30).map((x) => JSON.parse(JSON.stringify({
      dia: x.dia, cerrado: x.cerrado ? 1 : undefined, horario: x.horario ? clip(String(x.horario).trim(), 60) : undefined,
      corte_h: n(x.corte_h), prov_corte_h: n(x.prov_corte_h), agencia_hasta: n(x.agencia_hasta), agencia_cerrada: x.agencia_cerrada ? 1 : undefined, emoji: x.emoji ? clip(String(x.emoji).trim(), 8) : undefined, aviso: x.aviso ? clip(String(x.aviso).replace(/\s+/g, ' ').trim(), 220) : undefined, nota: x.nota ? clip(String(x.nota).trim(), 40) : undefined,
    })));
    return out.length ? JSON.stringify(out) : null;
  },
  voz_on: (v) => (v ? 1 : 0),
};

export async function saveSettings(env, storeId, patch) {
  const cur = await loadSettings(env, storeId);
  const next = { ...cur };
  for (const [k, fn] of Object.entries(SETTING_RULES)) if (k in patch) next[k] = fn(patch[k]);
  // Si cambia de proveedor y el secreto era el de por defecto, se cambia también
  if ('ia_model' in patch && !('ia_secret' in patch) && ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY'].includes(cur.ia_secret)) {
    next.ia_secret = IA_MODELS[next.ia_model].provider === 'openai' ? 'OPENAI_API_KEY' : 'ANTHROPIC_API_KEY';
  }
  const keys = Object.keys(SETTING_RULES);
  await env.DB.prepare(
    `INSERT INTO bot_settings (store_id, ${keys.join(', ')}, updated_at) VALUES (?, ${inList(keys.length)}, ?)
     ON CONFLICT (store_id) DO UPDATE SET ${keys.map((k) => `${k} = excluded.${k}`).join(', ')}, updated_at = excluded.updated_at`
  ).bind(storeId, ...keys.map((k) => next[k] ?? null), now()).run();
  return next;
}

r.get('/stores/:id/bot', async (c) => {
  const st = await storeFor(c, c.req.param('id'), 'config');
  const db = c.env.DB;
  const settings = await loadSettings(c.env, st.id);
  const { results: flows } = await db.prepare('SELECT id, name, active, updated_at FROM bot_flows WHERE store_id = ? ORDER BY id').bind(st.id).all();
  const { results: assets } = await db.prepare('SELECT id, key, name, mime, size, created_at FROM bot_assets WHERE store_id = ? ORDER BY key').bind(st.id).all();
  const { results: usage } = await db.prepare('SELECT day, calls, in_tokens, out_tokens, cost FROM ia_usage WHERE store_id = ? ORDER BY day DESC LIMIT 7').bind(st.id).all();
  const secretNames = [...new Set(['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', settings.ia_secret])];
  return c.json({
    settings: { ...settings, ia_prompt: settings.ia_prompt ?? (settings.__own ? PROMPT_PANTALON : PROMPT_GENERICO), ia_knowledge: settings.ia_knowledge ?? (settings.__own ? KNOWLEDGE_PANTALON : '') },
    flows,
    assets,
    template_assets: (listaArchivos(st.archivos) || (st.asistente || !settings.__own
      ? assetsFor(st.rubro || 'ropa', JSON.parse(st.asistente || '{}').respuestas || {}).map((a) => [a.key, `${a.desc}${a.need === 'si' ? '' : ' (opcional)'}`])
      : TEMPLATE_ASSETS)
    ).map(([key, desc]) => ({ key, desc, ok: assets.some((a) => a.key === key) })),
    rubro: st.rubro || 'ropa',
    asistente: !!st.asistente,
    // Tienda de otra persona: la clave del dueño de la empresa cuenta como «no hay clave»
    secrets: Object.fromEntries(secretNames.map((n) => [n, !!c.env[n] && !(settings.__ajena && ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY'].includes(n))])),
    ia_ajena: !!settings.__ajena,
    usage,
    today: today(st.timezone),
    models: Object.entries(IA_MODELS).map(([id, m]) => ({ id, ...m })),
    prompt_vars: PROMPT_VARS,
    entrega_ahora: entregaDia(now(), settings.timezone, settings),
    ia_propia: settings.__own ? null : await iaInfoOf(c.env, st.company_id).catch(() => null),
  });
});

r.patch('/stores/:id/bot/settings', async (c) => {
  const st = await storeFor(c, c.req.param('id'), 'config');
  const b = await body(c);
  if ('ia_secret' in b && ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY'].includes(b.ia_secret) && (await loadSettings(c.env, st.id)).__ajena) {
    fail(400, 'Esta tienda es de otra persona: no puede usar la clave de IA del dueño de la empresa. Pon el nombre de su propio secreto.');
  }
  if ('ia_prompt' in b && [PROMPT_PANTALON.trim(), PROMPT_GENERICO.trim()].includes(String(b.ia_prompt || '').trim())) b.ia_prompt = null;
  if ('ia_knowledge' in b && String(b.ia_knowledge || '').trim() === KNOWLEDGE_PANTALON.trim()) b.ia_knowledge = null;
  const s = await saveSettings(c.env, st.id, b);
  await bump(c.env, st.id);
  const own = (await loadSettings(c.env, st.id)).__own;
  return c.json({ settings: { ...s, ia_prompt: s.ia_prompt ?? (own ? PROMPT_PANTALON : PROMPT_GENERICO), ia_knowledge: s.ia_knowledge ?? (own ? KNOWLEDGE_PANTALON : '') } });
});

/* ---------- Flujos ---------- */

const ID_RE = /^[\w-]{1,40}$/;
const str = (v, n = 4000) => clip(String(v ?? ''), n);

function cleanOpts(it) {
  const o = (Array.isArray(it.opciones) ? it.opciones : []).map((x) => str(x, 96).trim()).filter(Boolean).slice(0, 10);
  if (!o.length) return {};
  return { opciones: o, ...(o.length > 3 && it.boton ? { boton: str(it.boton, 20) } : {}) };
}

function cleanItems(items) {
  return (Array.isArray(items) ? items : []).slice(0, 10).map((it) =>
    it?.kind === 'text' ? { kind: 'text', text: str(it.text, 4096), ...cleanOpts(it) } : { kind: ['image', 'video', 'audio', 'document', 'file'].includes(it?.kind) ? it.kind : 'file', asset: str(it?.asset, 60), ...(it?.caption ? { caption: str(it.caption, 1024) } : {}), ...(it?.opcional ? { opcional: true } : {}) }
  );
}

export function validateGraph(g) {
  if (!g || typeof g !== 'object' || !Array.isArray(g.nodes)) fail(400, 'El flujo no tiene bloques.');
  if (JSON.stringify(g).length > 400000) fail(400, 'El flujo es demasiado grande.');
  if (!g.nodes.length || g.nodes.length > 200) fail(400, 'Un flujo puede tener de 1 a 200 bloques.');
  const ids = new Set();
  const nodes = g.nodes.map((n) => {
    if (!n || !ID_RE.test(n.id || '')) fail(400, 'Hay un bloque con nombre interno inválido.');
    if (ids.has(n.id)) fail(400, `Hay dos bloques con el mismo nombre interno: ${n.id}.`);
    ids.add(n.id);
    if (!NODE_TYPES.includes(n.type)) fail(400, `Tipo de bloque desconocido: ${n.type}.`);
    const out = { ...n, title: str(n.title || '', 80), x: Math.round(Math.min(Math.max(Number(n.x) || 0, 0), 6000)), y: Math.round(Math.min(Math.max(Number(n.y) || 0, 0), 8000)) };
    if ('items' in n) out.items = cleanItems(n.items);
    return out;
  });
  const refs = ['next', 'next_other', 'next_error', 'next_no', 'target'];
  for (const n of nodes) {
    for (const k of refs) if (n[k] && !ids.has(n[k])) n[k] = null;
    for (const cs of n.cases || []) if (cs.next && !ids.has(cs.next)) cs.next = null;
    for (const o of n.options || []) if (o.next && !ids.has(o.next)) o.next = null;
  }
  const start = ids.has(g.start) ? g.start : nodes.find((n) => n.type === 'start')?.id || nodes[0].id;
  const sequences = (Array.isArray(g.sequences) ? g.sequences : []).slice(0, 20).map((s) => ({
    id: ID_RE.test(s?.id || '') ? s.id : 'seq' + Math.random().toString(36).slice(2, 7),
    name: str(s?.name || 'Seguimiento', 60),
    cancel_on: ['reply', 'image', 'none'].includes(s?.cancel_on) ? s.cancel_on : 'reply',
    ...(s?.chain ? { chain: true } : {}),
    steps: (Array.isArray(s?.steps) ? s.steps : []).slice(0, 20).map((st) => {
      const from = st?.from_h === '' || st?.from_h == null ? null : Math.min(Math.max(Number(st.from_h) || 0, 0), 23);
      const to = st?.to_h === '' || st?.to_h == null ? null : Math.min(Math.max(Number(st.to_h) || 0, 1), 24);
      return { after_min: Math.min(Math.max(Math.round(Number(st?.after_min) || 1), 1), 60 * 24 * 7), ...(from != null && to != null && from < to ? { from_h: from, to_h: to } : {}), items: cleanItems(st?.items) };
    }),
  }));
  return { v: 1, start, nodes, sequences };
}

async function flowFor(c, id, need = 'config') {
  const f = await loadFlow(c.env, Number(id));
  if (!f) fail(404, 'Ese flujo no existe.');
  const store = await storeFor(c, f.store_id, need);
  return { flow: f, store };
}

r.post('/stores/:id/bot/flows', async (c) => {
  const st = await storeFor(c, c.req.param('id'), 'config');
  const b = await body(c);
  // Las plantillas de Jordan (su prompt y su flujo de pantalones) solo en sus tiendas
  if (['pantalon', 'cargo', 'ventas_ct'].includes(b.template) && !(await requireUser(c)).is_admin) fail(403, 'Esa plantilla no está disponible. Usa «✨ Armar mi bot con preguntas».');
  const web = String(c.env.PUBLIC_URL || new URL(c.req.url).origin).replace(/\/+$/, '');
  const graph = b.template === 'pantalon'
    ? flowPantalon()
    : b.template === 'cargo'
    ? flowCargo()
    : b.template === 'ventas_ct'
    ? flowVentasCT(web)
    : { v: 1, start: 'inicio', nodes: [{ id: 'inicio', type: 'start', x: 360, y: 40, title: 'Clienta nueva', trigger: { new_chat: true, ads: 'all', ad_ids: [], keywords: [] }, labels: [], next: null }], sequences: [] };
  const name = str(b.name || ({ pantalon: 'Ventas pantalón', cargo: 'Ventas leggings cargo', ventas_ct: 'Ventas Control Total' }[b.template] || 'Flujo nuevo'), 60);
  // El cargo trae su prompt (con su abordaje y cierre). Reemplaza el de pantalón, el genérico, uno vacío o una versión anterior del cargo.
  if (b.template === 'cargo') {
    const cur = await loadSettings(c.env, st.id);
    if (!cur.ia_prompt || /Vendes los Leggings Cargo/.test(cur.ia_prompt) || [PROMPT_PANTALON, PROMPT_GENERICO].some((x) => cur.ia_prompt.trim() === x.trim())) await saveSettings(c.env, st.id, { ia_prompt: PROMPT_CARGO });
  }
  // La plantilla de Control Total trae su propio prompt (solo si la tienda no tiene uno propio)
  if (b.template === 'ventas_ct') {
    const cur = await loadSettings(c.env, st.id);
    if (!cur.ia_prompt || cur.ia_prompt.trim() === PROMPT_PANTALON.trim()) await saveSettings(c.env, st.id, { ia_prompt: PROMPT_VENTAS_CT, ia_knowledge: KNOWLEDGE_VENTAS_CT });
  }
  const res = await c.env.DB.prepare('INSERT INTO bot_flows (store_id, name, active, graph, created_at, updated_at) VALUES (?, ?, 0, ?, ?, ?)')
    .bind(st.id, name, JSON.stringify(validateGraph(graph)), now(), now()).run();
  await loadSettings(c.env, st.id).then((s) => (s.updated_at ? null : saveSettings(c.env, st.id, {})));
  return c.json({ id: res.meta.last_row_id });
});

r.get('/bot/flows/:id', async (c) => {
  const { flow } = await flowFor(c, c.req.param('id'));
  return c.json({ flow: { id: flow.id, store_id: flow.store_id, name: flow.name, active: flow.active, graph: flow.graph, updated_at: flow.updated_at }, stats: await flowStats(c.env, flow.id) });
});

r.put('/bot/flows/:id', async (c) => {
  const { flow, store } = await flowFor(c, c.req.param('id'));
  const b = await body(c);
  const sets = [];
  const vals = [];
  if ('name' in b) {
    sets.push('name = ?');
    vals.push(str(b.name, 60).trim() || flow.name);
  }
  if ('active' in b) {
    sets.push('active = ?');
    vals.push(b.active ? 1 : 0);
  }
  if ('graph' in b) {
    sets.push('graph = ?');
    vals.push(JSON.stringify(validateGraph(b.graph)));
  }
  if (sets.length) await c.env.DB.prepare(`UPDATE bot_flows SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`).bind(...vals, now(), flow.id).run();
  if (b.active === false || b.active === 0) await c.env.DB.prepare('UPDATE bot_jobs SET canceled_at = ? WHERE flow_id = ? AND done_at IS NULL AND canceled_at IS NULL').bind(now(), flow.id).run();
  await bump(c.env, store.id);
  const f = await loadFlow(c.env, flow.id);
  return c.json({ flow: { id: f.id, name: f.name, active: f.active, graph: f.graph, updated_at: f.updated_at } });
});

r.delete('/bot/flows/:id', async (c) => {
  const { flow, store } = await flowFor(c, c.req.param('id'));
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE bot_jobs SET canceled_at = ? WHERE flow_id = ? AND done_at IS NULL').bind(now(), flow.id),
    c.env.DB.prepare('UPDATE chats SET bot_flow_id = NULL, bot_node = NULL, bot_wait = 0 WHERE bot_flow_id = ?').bind(flow.id),
    c.env.DB.prepare('DELETE FROM bot_counts WHERE flow_id = ?').bind(flow.id),
    c.env.DB.prepare('DELETE FROM bot_flows WHERE id = ?').bind(flow.id),
  ]);
  await bump(c.env, store.id);
  return c.json({ ok: true });
});

// Probar la IA sin mandar nada a WhatsApp
r.post('/bot/flows/:id/test-ia', async (c) => {
  const { flow, store } = await flowFor(c, c.req.param('id'));
  const b = await body(c);
  const node = flow.graph.nodes.find((n) => n.id === b.node && n.type === 'ia') || flow.graph.nodes.find((n) => n.type === 'ia');
  if (!node) fail(400, 'Este flujo no tiene bloque de IA.');
  const text = str(b.text, 2000).trim();
  if (!text) fail(400, 'Escribe un mensaje de prueba.');
  try {
    return c.json({ reply: await testIA(c.env, store, flow, node, text) });
  } catch (e) {
    fail(400, e.message);
  }
});

/* ---------- Archivos ---------- */

r.post('/stores/:id/bot/assets', async (c) => {
  const st = await storeFor(c, c.req.param('id'), 'config');
  const form = await c.req.formData();
  const file = form.get('file');
  const key = String(form.get('key') || '').trim();
  if (!/^[\w-]{1,40}$/.test(key)) fail(400, 'La clave solo puede tener letras, números y guiones (ej: colores-S).');
  if (!file || typeof file === 'string') fail(400, 'No llegó el archivo.');
  const mime = String(file.type || '').split(';')[0].toLowerCase() || 'application/octet-stream';
  const kind = kindForMime(mime);
  if (mime === 'image/webp') {
    // Sticker: WEBP de 512 × 512, fijo hasta 100 KB y animado hasta 500 KB
    if (file.size > 500 * 1024) fail(413, 'El sticker pasa de 500 KB.');
  } else {
    if (file.size > SEND_RULES[kind].max) fail(413, `El archivo pasa de ${Math.round(SEND_RULES[kind].max / 1048576)} MB.`);
    if (kind === 'document' && !/pdf/.test(mime)) fail(400, 'Usa foto JPG/PNG, video MP4, audio (MP3, M4A, OGG), PDF o un sticker WEBP.');
  }
  const r2 = `s${st.id}/bot/${key}-${now()}`;
  await c.env.MEDIA.put(r2, await file.arrayBuffer(), { httpMetadata: { contentType: mime } });
  const old = await c.env.DB.prepare('SELECT r2_key FROM bot_assets WHERE store_id = ? AND key = ?').bind(st.id, key).first();
  await c.env.DB.prepare(
    `INSERT INTO bot_assets (store_id, key, name, mime, size, r2_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (store_id, key) DO UPDATE SET name = excluded.name, mime = excluded.mime, size = excluded.size, r2_key = excluded.r2_key, wa_media_id = NULL, wa_media_at = NULL, created_at = excluded.created_at`
  ).bind(st.id, key, clip(file.name || key, 120), mime, file.size, r2, now()).run();
  // El archivo viejo se guarda: los mensajes ya enviados lo siguen mostrando
  return c.json({ ok: true, replaced: !!old });
});

r.get('/bot/assets/:id', async (c) => {
  const a = await c.env.DB.prepare('SELECT * FROM bot_assets WHERE id = ?').bind(Number(c.req.param('id'))).first();
  if (!a) fail(404, 'No existe.');
  await storeFor(c, a.store_id, 'config');
  const obj = await c.env.MEDIA.get(a.r2_key);
  if (!obj) fail(404, 'El archivo ya no está guardado.');
  return new Response(obj.body, { headers: { 'Content-Type': a.mime, 'Cache-Control': 'private, max-age=86400' } });
});

r.delete('/bot/assets/:id', async (c) => {
  const a = await c.env.DB.prepare('SELECT * FROM bot_assets WHERE id = ?').bind(Number(c.req.param('id'))).first();
  if (!a) fail(404, 'No existe.');
  await storeFor(c, a.store_id, 'config');
  await c.env.DB.prepare('DELETE FROM bot_assets WHERE id = ?').bind(a.id).run();
  return c.json({ ok: true });
});

/* ---------- El bot en un chat ---------- */

r.post('/chats/:id/bot', async (c) => {
  const { chat, store } = await chatFor(c, c.req.param('id'));
  const b = await body(c);
  const db = c.env.DB;
  if (b.action === 'pause') {
    await cancelJobs(c.env, chat.id);
    await db.prepare("UPDATE chats SET bot_paused = 1, handler = 'asesora', updated_at = ? WHERE id = ?").bind(now(), chat.id).run();
  } else if (b.action === 'clear') {
    // Borra lo que hizo el bot en este chat: datos guardados, paso y seguimientos (no toca la conversación)
    await cancelJobs(c.env, chat.id);
    await db.prepare('UPDATE chats SET bot_flow_id = NULL, bot_node = NULL, bot_wait = 0, bot_vars = NULL, bot_ag = NULL, updated_at = ? WHERE id = ?').bind(now(), chat.id).run();
  } else if (b.action === 'resume' || b.action === 'seguir') {
    const r = await seguirBot(c.env, c.executionCtx, store, chat.id, { equipo: true });
    await bump(c.env, store.id);
    return c.json(r);
  } else if (b.action === 'start') {
    const f = b.flow_id
      ? await db.prepare('SELECT id FROM bot_flows WHERE id = ? AND store_id = ?').bind(Number(b.flow_id), store.id).first()
      : await db.prepare('SELECT id FROM bot_flows WHERE store_id = ? ORDER BY active DESC, id LIMIT 1').bind(store.id).first();
    if (!f) fail(400, 'Esta tienda todavía no tiene flujos. Créalo en Configuración → Bot Suyon AI.');
    if (!windowOpen(chat)) fail(409, 'La ventana de 24 h de este chat está cerrada: pide a la clienta (o a tu número de prueba) que escriba primero.');
    const flow = await loadFlow(c.env, f.id);
    flow.active = 1; // desde aquí se puede probar aunque el flujo esté apagado
    c.executionCtx.waitUntil(startFlow(c.env, c.executionCtx, store, chat.id, flow).catch((e) => console.error('bot start', e)));
  } else fail(400, 'Acción desconocida.');
  await bump(c.env, store.id);
  return c.json({ ok: true });
});

// Cuando la asesora escribe a mano en un chat del bot, el bot se pausa (para no responder los dos)
export async function pauseForHuman(env, chat) {
  if (chat.handler !== 'bot' || chat.bot_paused) return;
  await cancelJobs(env, chat.id);
  await env.DB.prepare("UPDATE chats SET bot_paused = 1, handler = 'asesora' WHERE id = ?").bind(chat.id).run();
}

/* ---------- Avisos ---------- */

const PEND_COLS = 'c.id, c.wa_id, c.name, c.profile_name, c.last_preview, c.last_msg_at, c.last_dir, c.unread';
// La asesora tiene algo pendiente si el último mensaje del chat no es suyo
const NEEDS_ASESORA = `COALESCE((SELECT sender FROM messages WHERE chat_id = c.id ORDER BY id DESC LIMIT 1), 'cli') NOT IN ('ase', 'cel')`;

export async function pendingCounts(db, storeIds) {
  if (!storeIds.length) return {};
  const [{ results: ev }, { results: ase }] = await Promise.all([db.prepare(
    `SELECT store_id, COUNT(*) AS n FROM notifications WHERE read_at IS NULL AND store_id IN (${inList(storeIds.length)}) GROUP BY store_id`
  ).bind(...storeIds).all(), db.prepare(
    // Solo chats con movimiento en los últimos 7 días (usa el índice por tienda y fecha; antes recorría TODOS los chats con ASESOR)
    `SELECT c.store_id, COUNT(*) AS n FROM chats c
     WHERE c.store_id IN (${inList(storeIds.length)}) AND c.last_msg_at > ? AND c.sim = 0
       AND EXISTS (SELECT 1 FROM chat_labels cl JOIN labels l ON l.id = cl.label_id WHERE cl.chat_id = c.id AND l.name = 'ASESOR')
       AND ${NEEDS_ASESORA} GROUP BY c.store_id`
  ).bind(...storeIds, now() - 3 * 864e5).all()]);
  const out = {};
  for (const x of ev) out[x.store_id] = (out[x.store_id] || 0) + x.n;
  for (const x of ase) out[x.store_id] = (out[x.store_id] || 0) + x.n;
  return out;
}

r.get('/stores/:id/avisos', async (c) => {
  const st = await storeFor(c, c.req.param('id'));
  const db = c.env.DB;
  const byLabel = async (name, onlyIn = false) =>
    (await db.prepare(
      `SELECT ${PEND_COLS}, cl.created_at AS since FROM chats c JOIN chat_labels cl ON cl.chat_id = c.id JOIN labels l ON l.id = cl.label_id
       WHERE c.store_id = ? AND c.sim = 0 AND l.name = ? ${onlyIn ? 'AND ' + NEEDS_ASESORA : ''} ORDER BY COALESCE(c.last_msg_at, c.created_at) DESC LIMIT 100`
    ).bind(st.id, name).all()).results;
  const { results: events } = await db.prepare(
    'SELECT id, kind, chat_id, title, body, created_at, read_at FROM notifications WHERE store_id = ? ORDER BY id DESC LIMIT 100'
  ).bind(st.id).all();
  return c.json({
    pending: { asesora: await byLabel('ASESOR', true), yape: await byLabel('YAPE PENDIENTE'), agendar: await byLabel('LIMA PENDIENTE') },
    events,
  });
});

r.post('/stores/:id/avisos/read', async (c) => {
  const st = await storeFor(c, c.req.param('id'));
  const b = await body(c);
  if (b.id) await c.env.DB.prepare('UPDATE notifications SET read_at = ? WHERE id = ? AND store_id = ? AND read_at IS NULL').bind(now(), Number(b.id), st.id).run();
  else await c.env.DB.prepare('UPDATE notifications SET read_at = ? WHERE store_id = ? AND read_at IS NULL').bind(now(), st.id).run();
  await bump(c.env, st.id);
  return c.json({ ok: true });
});

/* ---------- Llamadas (franja arriba de los chats) ---------- */

const CALL_LABELS = ['YAPE PENDIENTE', 'LIMA PENDIENTE', 'ATENDER PENDIENTE'];

r.get('/stores/:id/llamadas', async (c) => {
  const st = await storeFor(c, c.req.param('id'));
  const t0 = inicioHoy(st);
  const { results } = await c.env.DB.prepare(
    `SELECT c.id, c.wa_id, c.name, c.profile_name, c.last_preview, c.last_msg_at, l.name AS label, cl.created_at AS since,
       (SELECT result FROM calls WHERE chat_id = c.id AND created_at >= cl.created_at ORDER BY id DESC LIMIT 1) AS last_result,
       (SELECT created_at FROM calls WHERE chat_id = c.id AND created_at >= cl.created_at ORDER BY id DESC LIMIT 1) AS last_at,
       (SELECT u.name FROM calls x LEFT JOIN users u ON u.id = x.user_id WHERE x.chat_id = c.id AND x.created_at >= cl.created_at ORDER BY x.id DESC LIMIT 1) AS last_by,
       (SELECT COUNT(*) FROM calls WHERE chat_id = c.id AND created_at >= cl.created_at) AS tries
     FROM chats c JOIN chat_labels cl ON cl.chat_id = c.id JOIN labels l ON l.id = cl.label_id
     WHERE c.store_id = ? AND c.sim = 0 AND l.name IN ('YAPE PENDIENTE', 'LIMA PENDIENTE', 'ATENDER PENDIENTE') AND cl.created_at >= ? ORDER BY cl.created_at DESC LIMIT 300`
  ).bind(st.id, t0).all();
  return c.json({ t: now(), calls: results, meta: await metaLlamadas(c.env, st) });
});

// Total de HOY por llamar en todas las tiendas de quien entra (29 dic, pedido de Jordan): para el
// «(y N en todas tus tiendas)» del saludo. Dueño: «Mis tiendas» elegidas o las suyas; equipo: las que le dieron.
r.get('/llamadas-total', async (c) => {
  const { loadAccess } = await import('./auth.js');
  const { recordar } = await import('./dbwrap.js');
  const { stores, user } = await loadAccess(c);
  let el = null;
  try { el = JSON.parse(user?.mis_tiendas || 'null'); } catch {}
  let tiendas = stores.filter((s) => !s.company_blocked && !['despacho', 'despacho_prov'].includes(s.role));
  if (Array.isArray(el) && el.length) tiendas = tiendas.filter((s) => el.includes(s.id) || s.role !== 'dueno');
  else tiendas = tiendas.filter((s) => s.role !== 'dueno' || !s.ia_ajena);
  const data = await recordar(`llt:${user?.id}`, 30, async () => {
    const out = [];
    for (let i = 0; i < tiendas.length; i += 4) {
      out.push(...await Promise.all(tiendas.slice(i, i + 4).map(async (st) => {
        const m = await metaLlamadas(c.env, st);
        return { id: st.id, total: m.total, llamadas: m.llamadas };
      })));
    }
    return out;
  });
  const total = data.reduce((a, x) => a + x.total, 0);
  const llamadas = data.reduce((a, x) => a + x.llamadas, 0);
  return c.json({ total, llamadas, falta: total - llamadas, tiendas: data.filter((x) => x.total) });
});

// Solo lo de HOY (29 dic, pedido de Jordan): la franja de llamadas y «Clientes por llamar para cerrar»
// muestran las etiquetas pendientes puestas hoy (hora de la tienda), nunca las de días pasados.
function inicioHoy(st) {
  const tz = st.timezone || 'America/Lima';
  const [y, m, d] = localDay(now(), tz).split('-').map(Number);
  const g = Date.UTC(y, m - 1, d);
  return g - tzOffset(g, tz);
}

// «Clientes por llamar para cerrar» (pedido de Jordan, 29 dic): las que hoy están a una llamada de cerrar
// (YAPE/LIMA/ATENDER PENDIENTE puesta HOY, hora de la tienda) + las que ya se llamaron hoy.
// Verde = se llamó hoy (cualquier resultado), rojo = falta llamar. Cuenta llamadas, no ventas.
async function metaLlamadas(env, st) {
  const t0 = inicioHoy(st);
  const desde = t0;
  const db = env.DB;
  const [{ results: pend }, { results: hechas }] = await Promise.all([
    db.prepare(`SELECT DISTINCT cl.chat_id FROM chat_labels cl JOIN labels l ON l.id = cl.label_id JOIN chats c ON c.id = cl.chat_id
      WHERE l.store_id = ? AND c.sim = 0 AND l.name IN ('YAPE PENDIENTE', 'LIMA PENDIENTE', 'ATENDER PENDIENTE') AND cl.created_at >= ?`).bind(st.id, desde).all(),
    db.prepare(`SELECT x.chat_id, x.user_id, u.name FROM calls x LEFT JOIN users u ON u.id = x.user_id
      WHERE x.store_id = ? AND x.created_at >= ? AND COALESCE(x.label, '') <> 'PROVINCIA' ORDER BY x.id`).bind(st.id, t0).all(),
  ]);
  const todas = new Set(pend.map((r) => r.chat_id));
  const llamadas = new Set();
  const porQuien = {};
  for (const h of hechas) {
    todas.add(h.chat_id);
    if (llamadas.has(h.chat_id)) continue;
    llamadas.add(h.chat_id);
    const n = (h.name || 'Equipo').split(' ')[0];
    porQuien[n] = (porQuien[n] || 0) + 1;
  }
  return { total: todas.size, llamadas: llamadas.size, llamadas_ids: [...llamadas], ids: [...todas], por: porQuien, desde };
}

r.post('/chats/:id/llamada', async (c) => {
  const { chat, store } = await chatFor(c, c.req.param('id'));
  const u = await requireUser(c);
  const b = await body(c);
  const db = c.env.DB;
  // 📞 Provincia (30 dic): clientas con su pedido en la agencia que no recogen. Resultado: va el día X · no contestó · ya no quiere
  if (b.label === 'PROVINCIA') {
    if (!['va_dia', 'no_contesto', 'no_quiere'].includes(b.result)) fail(400, 'Elige el resultado de la llamada.');
    const o = await db.prepare("SELECT * FROM orders WHERE chat_id = ? AND modo = 'agencia' AND status IN ('enviado', 'en_camino', 'en_agencia', 'falta_abonar') ORDER BY id DESC LIMIT 1").bind(chat.id).first();
    if (!o) fail(404, 'Esta clienta no tiene un pedido de provincia en camino o en la agencia.');
    if (b.result === 'va_dia' && !/^\d{4}-\d{2}-\d{2}$/.test(String(b.dia || ''))) fail(400, 'Elige el día que va a recoger.');
    await db.prepare('INSERT INTO calls (store_id, chat_id, label, result, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?)').bind(store.id, chat.id, 'PROVINCIA', b.result, u.id, now()).run();
    const quien = String(u.name || 'El equipo').split(' ')[0];
    if (b.result === 'va_dia') {
      const { anotarDia } = await import('./cobranza.js');
      await anotarDia(c.env, store, chat, o, b.dia);
    } else {
      await db.prepare("INSERT INTO order_events (order_id, kind, detail, user_id, created_at) VALUES (?, 'nota', ?, ?, ?)")
        .bind(o.id, b.result === 'no_quiere' ? `📞 ${quien} la llamó: ya no quiere su pedido` : `📞 ${quien} la llamó: no contestó`, u.id, now()).run();
    }
    await db.prepare('UPDATE chats SET updated_at = ? WHERE id = ?').bind(now(), chat.id).run();
    await bump(c.env, store.id);
    return c.json({ ok: true });
  }
  if (!['cerro', 'lo_piensa', 'no_contesto'].includes(b.result)) fail(400, 'Elige el resultado de la llamada.');
  const label = CALL_LABELS.includes(b.label) ? b.label : null;
  await db.prepare('INSERT INTO calls (store_id, chat_id, label, result, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(store.id, chat.id, label, b.result, u.id, now()).run();
  if (b.result === 'cerro') {
    // Cerró: sale de la franja. Lima → ✅ LIMA · Yape → COMPRÓ
    const names = label ? [label] : CALL_LABELS.slice(0, 2);
    await db.prepare(`DELETE FROM chat_labels WHERE chat_id = ? AND label_id IN (SELECT id FROM labels WHERE store_id = ? AND name IN (${inList(names.length)}))`)
      .bind(chat.id, store.id, ...names).run();
    if (!label || label === 'LIMA PENDIENTE') await addLabel(c.env, store.id, chat.id, '✅ LIMA');
    if (label === 'YAPE PENDIENTE') await addLabel(c.env, store.id, chat.id, 'COMPRÓ');
  }
  await db.prepare('UPDATE chats SET updated_at = ? WHERE id = ?').bind(now(), chat.id).run();
  await bump(c.env, store.id);
  return c.json({ ok: true });
});

/* ---------- Simulador: chatea con el bot como si fueras clienta (no usa WhatsApp) ---------- */

async function simChat(c, st) {
  const u = await requireUser(c);
  const wa = 'sim' + u.id;
  const db = c.env.DB;
  await db.prepare(`INSERT OR IGNORE INTO chats (store_id, wa_id, name, sim, handler, created_at, updated_at) VALUES (?, ?, 'Simulador', 1, 'bot', ?, ?)`)
    .bind(st.id, wa, now(), now()).run();
  return db.prepare('SELECT * FROM chats WHERE store_id = ? AND wa_id = ?').bind(st.id, wa).first();
}

function parseExtra(x) {
  try {
    return x ? JSON.parse(x) : null;
  } catch {
    return null;
  }
}

async function simState(env, chatId) {
  const db = env.DB;
  const chat = await db.prepare('SELECT * FROM chats WHERE id = ?').bind(chatId).first();
  const { results: messages } = await db.prepare(
    'SELECT id, direction, sender, type, body, media_mime, media_key, bot_node, extra, created_at FROM messages WHERE chat_id = ? ORDER BY id DESC LIMIT 200'
  ).bind(chatId).all();
  const { results: labels } = await db.prepare('SELECT l.name, l.color FROM chat_labels cl JOIN labels l ON l.id = cl.label_id WHERE cl.chat_id = ?').bind(chatId).all();
  const { results: jobs } = await db.prepare(
    'SELECT id, kind, seq_id, step, node_id, run_at, flow_id FROM bot_jobs WHERE chat_id = ? AND done_at IS NULL AND canceled_at IS NULL ORDER BY run_at'
  ).bind(chatId).all();
  let flow = null;
  if (chat.bot_flow_id) flow = await loadFlow(env, chat.bot_flow_id);
  const node = flow && chat.bot_node ? flow.graph.nodes.find((n) => n.id === chat.bot_node) : null;
  return {
    chat: { id: chat.id, flow_id: chat.bot_flow_id, node: chat.bot_node, node_title: node?.title || null, wait: chat.bot_wait, paused: chat.bot_paused, vars: JSON.parse(chat.bot_vars || '{}') },
    messages: messages.reverse().map((m) => ({ ...m, media: !!m.media_key, media_key: undefined, extra: parseExtra(m.extra) })),
    labels,
    jobs: jobs.map((j) => {
      const seq = flow?.graph.sequences?.find((s) => s.id === j.seq_id);
      const label = j.kind === 'seq' ? `${seq?.name || 'Seguimiento'} · mensaje ${j.step + 1}` : j.kind === 'ia_follow' ? 'Seguimiento de la IA' : j.kind === 'fecha_rec' ? `Recordatorio de su día de entrega (${j.node_id})` : j.kind === 'postventa' ? 'Postventa' : j.kind === 'provincia_rec' ? 'Recordatorio de provincia' : 'Espera de tiempo';
      return { id: j.id, label, run_at: j.run_at };
    }),
  };
}

r.get('/stores/:id/sim', async (c) => {
  const st = await storeFor(c, c.req.param('id'), 'config');
  const chat = await simChat(c, st);
  return c.json(await simState(c.env, chat.id));
});

r.post('/stores/:id/sim/reset', async (c) => {
  const st = await storeFor(c, c.req.param('id'), 'config');
  const b = await body(c);
  const chat = await simChat(c, st);
  const db = c.env.DB;
  await db.batch([
    db.prepare('UPDATE bot_jobs SET canceled_at = ? WHERE chat_id = ? AND done_at IS NULL').bind(now(), chat.id),
    db.prepare('DELETE FROM messages WHERE chat_id = ?').bind(chat.id),
    db.prepare('DELETE FROM chat_labels WHERE chat_id = ?').bind(chat.id),
    db.prepare(`UPDATE chats SET bot_flow_id = NULL, bot_node = NULL, bot_wait = 0, bot_vars = NULL, bot_ag = NULL, bot_paused = 0, handler = 'bot',
      ad_id = 'SIMULADOR', referral_at = ?, last_inbound_at = ?, first_reply_at = NULL, updated_at = ? WHERE id = ?`).bind(now(), now(), now(), chat.id),
  ]);
  const f = b.flow_id ? await loadFlow(c.env, Number(b.flow_id)) : null;
  if (!f || f.store_id !== st.id) fail(400, 'Elige un flujo de esta tienda.');
  f.active = 1;
  await startFlow(c.env, c.executionCtx, st, chat.id, f);
  return c.json(await simState(c.env, chat.id));
});

r.post('/stores/:id/sim/send', async (c) => {
  const st = await storeFor(c, c.req.param('id'), 'config');
  const chat = await simChat(c, st);
  const db = c.env.DB;
  let type = 'text';
  let text = '';
  let file = null;
  let loc = null;
  if ((c.req.header('content-type') || '').includes('multipart/form-data')) {
    const form = await c.req.formData();
    file = form.get('file');
    text = String(form.get('text') || '').trim();
    if (file && typeof file !== 'string') {
      if (!/^image\/(jpeg|png|webp)$/.test(file.type)) fail(400, 'En el simulador solo se pueden mandar fotos (JPG o PNG).');
      if (file.size > 5 * 1048576) fail(413, 'La foto pasa de 5 MB.');
      type = 'image';
    } else file = null;
  } else {
    const b = await body(c);
    text = String(b.text || '').trim();
    // Ubicación de WhatsApp (para probar las agencias más cercanas)
    const lat = Number(b.location?.latitude), lng = Number(b.location?.longitude);
    if (Number.isFinite(lat) && Number.isFinite(lng) && (lat || lng)) {
      type = 'location';
      loc = { latitude: lat, longitude: lng, name: clip(String(b.location.name || ''), 100) || undefined };
      text = text || loc.name || 'Ubicación';
    }
  }
  if (!text && !file) fail(400, 'Escribe un mensaje.');
  const t = now();
  const ins = await db.prepare(
    `INSERT INTO messages (chat_id, store_id, direction, sender, type, body, media_mime, media_status, extra, created_at, updated_at) VALUES (?, ?, 'in', 'cli', ?, ?, ?, ?, ?, ?, ?)`
  ).bind(chat.id, st.id, type, clip(text, 4000) || null, file ? file.type : null, file ? 'ok' : null, loc ? JSON.stringify({ location: loc }) : null, t, t).run();
  const msgId = ins.meta.last_row_id;
  if (file) {
    const key = mediaKey(st.id, chat.id, msgId);
    await c.env.MEDIA.put(key, await file.arrayBuffer(), { httpMetadata: { contentType: file.type } });
    await db.prepare('UPDATE messages SET media_key = ? WHERE id = ?').bind(key, msgId).run();
  }
  await db.prepare("UPDATE chats SET last_inbound_at = ?, last_msg_at = ?, last_dir = 'in', updated_at = ? WHERE id = ?").bind(t, t, t, chat.id).run();
  await onInbound(c.env, c.executionCtx, st, chat.id, { id: msgId, type, body: text }, { sim: true });
  return c.json(await simState(c.env, chat.id));
});

// Adelanta el siguiente seguimiento programado (como si la clienta no hubiera respondido)
r.post('/stores/:id/sim/next', async (c) => {
  const st = await storeFor(c, c.req.param('id'), 'config');
  const chat = await simChat(c, st);
  const j = await c.env.DB.prepare('SELECT * FROM bot_jobs WHERE chat_id = ? AND done_at IS NULL AND canceled_at IS NULL ORDER BY run_at LIMIT 1').bind(chat.id).first();
  if (!j) fail(400, 'No hay seguimientos pendientes.');
  await c.env.DB.prepare('UPDATE bot_jobs SET done_at = ? WHERE id = ?').bind(now(), j.id).run();
  await runJob(c.env, j);
  return c.json(await simState(c.env, chat.id));
});

/* ---------- Admin: pasar el bot de una tienda a otra (reemplaza todo lo del destino) ---------- */
// Pedido de Jordan (13 nov): el 912 deja los vestidos y toma el abordaje de pantalón formal del 941.
// Sin «run»: solo muestra qué hay en cada tienda. Con «run»: borra flujos, archivos, asistente y respuestas
// rápidas del destino y copia los de la fuente (flujos apagados). Chats y pedidos de las clientas no se tocan.
// Lista propia de archivos de la tienda (stores.archivos = [[clave, descripción], …]); null = la de su plantilla
function listaArchivos(raw) {
  try {
    const l = JSON.parse(raw || 'null');
    return Array.isArray(l) && l.length ? l.filter((x) => Array.isArray(x) && x[0]).map(([k, d]) => [String(k), String(d || '')]) : null;
  } catch {
    return null;
  }
}

async function botResumen(env, id) {
  const db = env.DB;
  const st = await db.prepare('SELECT id, name, canal, rubro, setup, order_cfg, asistente FROM stores WHERE id = ?').bind(id).first();
  if (!st) fail(404, `La tienda ${id} no existe.`);
  const [fl, as, lb, qr, bs] = await Promise.all([
    db.prepare('SELECT id, name, active FROM bot_flows WHERE store_id = ? ORDER BY id').bind(id).all(),
    db.prepare('SELECT key, mime, size FROM bot_assets WHERE store_id = ? ORDER BY key').bind(id).all(),
    db.prepare('SELECT name, auto FROM labels WHERE store_id = ? ORDER BY sort, id').bind(id).all(),
    db.prepare('SELECT atajo, substr(texto, 1, 80) AS texto FROM quick_replies WHERE store_id = ? ORDER BY sort, id').bind(id).all(),
    db.prepare('SELECT bot_on, audience, ia_model, substr(ia_prompt, 1, 300) AS prompt, length(ia_prompt) AS prompt_len, length(ia_knowledge) AS know_len, pay_yape IS NOT NULL AND pay_yape <> \'\' AS tiene_yape FROM bot_settings WHERE store_id = ?').bind(id).first(),
  ]);
  let asis = null;
  try {
    const a = JSON.parse(st.asistente || 'null');
    asis = a ? { producto: a.respuestas?.producto, marca: a.respuestas?.marca, flow_id: a.flow_id } : null;
  } catch {}
  return { id: st.id, name: st.name, canal: st.canal, rubro: st.rubro, setup: st.setup, order_cfg: JSON.parse(st.order_cfg || '{}'), asistente: asis, flows: fl.results, assets: as.results, labels: lb.results, rapidas: qr.results, ajustes: bs };
}

// Admin: cambiar prompt, conocimiento o un flujo de cualquier tienda sin borrar nada más (tiendas de otras empresas)
// Solo admin: leer las conversaciones de cualquier tienda (para revisar cómo está atendiendo el bot)
r.get('/admin/tiendas/:id/conversaciones', async (c) => {
  const u = await requireUser(c);
  if (!u.is_admin) fail(403, 'Solo el administrador de Control Total puede hacer esto.');
  const id = Number(c.req.param('id'));
  const desde = Number(c.req.query('desde')) || now() - 2 * 864e5;
  const db = c.env.DB;
  const [st, chats, msgs, orders, labs] = await Promise.all([
    db.prepare(`SELECT id, name, company_id, phone_display, canal, waba_id, connected_via, token_enc IS NOT NULL AS token_propio,
      capi_on, capi_auto, capi_dataset, capi_last FROM stores WHERE id = ?`).bind(id).first(),
    db.prepare(`SELECT id, name, created_at, last_msg_at, bot_paused, bot_node, bot_vars, ctwa_clid IS NOT NULL AS ad FROM chats
      WHERE store_id = ? AND sim = 0 AND COALESCE(last_msg_at, created_at) >= ? ORDER BY created_at LIMIT 400`).bind(id, desde).all(),
    db.prepare(`SELECT chat_id, sender, type, body, transcript, media_key, bot_node, created_at FROM messages
      WHERE store_id = ? AND created_at >= ? ORDER BY id LIMIT 8000`).bind(id, desde).all(),
    db.prepare('SELECT id, number, chat_id, status, modo, total, items, created_at, capi_at, source FROM orders WHERE store_id = ? AND created_at >= ?').bind(id, desde).all(),
    db.prepare(`SELECT cl.chat_id, l.name FROM chat_labels cl JOIN labels l ON l.id = cl.label_id JOIN chats ch ON ch.id = cl.chat_id
      WHERE ch.store_id = ? AND COALESCE(ch.last_msg_at, ch.created_at) >= ?`).bind(id, desde).all(),
  ]);
  if (!st) fail(404, 'No existe esa tienda.');
  return c.json({ store: st, chats: chats.results, messages: msgs.results, orders: orders.results, labels: labs.results });
});

// (18 dic) Diagnóstico de la IA de una tienda (solo admin): ajustes sin el prompt, gasto por día, últimos avisos y una prueba de 1 token con SU clave
r.get('/admin/tiendas/:id/ia', async (c) => {
  const u = await requireUser(c);
  if (!u.is_admin) fail(403, 'Solo el administrador de Control Total puede hacer esto.');
  const id = Number(c.req.param('id'));
  const db = c.env.DB;
  const s = await loadSettings(c.env, id);
  const { ia_prompt, ia_knowledge, ...ajustes } = s || {};
  const [uso, avisos] = await Promise.all([
    db.prepare('SELECT day, cost, calls FROM ia_usage WHERE store_id = ? ORDER BY day DESC LIMIT 5').bind(id).all().catch(() => db.prepare('SELECT * FROM ia_usage WHERE store_id = ? ORDER BY day DESC LIMIT 5').bind(id).all()),
    db.prepare("SELECT kind, title, body, created_at FROM notifications WHERE store_id = ? ORDER BY id DESC LIMIT 15").bind(id).all(),
  ]);
  let prueba = null;
  if (c.req.query('probar')) {
    let model = IA_MODELS[s.ia_model] ? s.ia_model : 'claude-haiku-5-5';
    const secreto = s.ia_secret || 'ANTHROPIC_API_KEY';
    const key = s.__own ? c.env[secreto] : null;
    if (!key) prueba = { ok: false, msg: 'sin clave (' + secreto + ')' };
    else {
      const res = await fetch((c.env.ANTHROPIC_API || 'https://api.anthropic.com') + '/v1/messages', { method: 'POST', headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' }, body: JSON.stringify({ model: IA_MODELS[model].provider === 'anthropic' ? model : 'claude-haiku-5-5', max_tokens: 1, messages: [{ role: 'user', content: 'Hola' }] }) });
      const d = await res.json().catch(() => ({}));
      prueba = { ok: res.ok, status: res.status, msg: d?.error?.message || null, secreto };
    }
  }
  return c.json({ ajustes, uso: uso.results, avisos: avisos.results, prueba });
});

// (18 dic) Copiar un producto guardado de una tienda a la caja fuerte de otra (solo admin). Los archivos usan la misma copia en R2.
// 🖼️ Galería (26 dic, pedido de Jordan): todas las fotos del bot (activas y de productos guardados) de las tiendas cuyo prompt
// o producto coincide con «q» (ej. Orión). Solo admin. Los archivos se bajan con /admin/galeria/archivo?k=
const sinT = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
r.get('/admin/galeria', async (c) => {
  const u = await requireUser(c);
  if (!u.is_admin) fail(403, 'Solo el administrador de Control Total puede hacer esto.');
  const q = sinT(c.req.query('q') || '');
  const fotos = c.req.query('todo') !== '1';
  const db = c.env.DB;
  const [st, bs, as, gs] = await Promise.all([
    db.prepare('SELECT id, name, order_cfg FROM stores').all(),
    db.prepare('SELECT store_id, ia_prompt FROM bot_settings').all(),
    db.prepare('SELECT store_id, key, mime, r2_key, created_at FROM bot_assets').all(),
    db.prepare('SELECT id, store_id, name, data, created_at FROM bot_guardados').all(),
  ]);
  const tienda = new Map(st.results.map((s) => [s.id, s]));
  const prompt = new Map(bs.results.map((b) => [b.store_id, b.ia_prompt || '']));
  const prod = (cfg) => {
    try {
      return JSON.parse(cfg || '{}').producto || '';
    } catch {
      return '';
    }
  };
  const vale = (texto) => !q || sinT(texto).includes(q);
  const items = [];
  const visto = new Set();
  const add = (a, extra) => {
    if (!a.r2_key || visto.has(a.r2_key)) return;
    if (fotos && !/^image\/(jpe?g|png|webp)/.test(a.mime || '')) return;
    visto.add(a.r2_key);
    items.push({ key: a.key, mime: a.mime, k: a.r2_key, ...extra });
  };
  for (const g of gs.results) {
    let d = {};
    try {
      d = JSON.parse(g.data);
    } catch {}
    if (!vale(`${d.ajustes?.ia_prompt || ''} ${d.producto || ''} ${g.name}`)) continue;
    for (const a of d.assets || []) add(a, { store_id: g.store_id, tienda: tienda.get(g.store_id)?.name || '', producto: d.producto || g.name, origen: 'guardado', at: g.created_at });
  }
  for (const a of as.results) {
    const s = tienda.get(a.store_id);
    if (!s || !vale(`${prompt.get(a.store_id) || ''} ${prod(s.order_cfg)}`)) continue;
    add(a, { store_id: a.store_id, tienda: s.name, producto: prod(s.order_cfg), origen: 'activo', at: a.created_at });
  }
  return c.json({ items });
});
r.get('/admin/galeria/archivo', async (c) => {
  const u = await requireUser(c);
  if (!u.is_admin) fail(403, 'Solo el administrador de Control Total puede hacer esto.');
  const k = String(c.req.query('k') || '');
  if (!/^s\d+\/bot\//.test(k)) fail(400, 'Ese archivo no es del bot.');
  const obj = await c.env.MEDIA.get(k);
  if (!obj) fail(404, 'El archivo ya no está guardado.');
  return new Response(obj.body, { headers: { 'Content-Type': obj.httpMetadata?.contentType || 'application/octet-stream', 'Cache-Control': 'private, max-age=86400' } });
});

r.post('/admin/guardado-copiar', async (c) => {
  const u = await requireUser(c);
  if (!u.is_admin) fail(403, 'Solo el administrador de Control Total puede hacer esto.');
  const b = await body(c);
  const row = await c.env.DB.prepare('SELECT * FROM bot_guardados WHERE id = ?').bind(Number(b.gid)).first();
  if (!row) fail(404, 'No existe ese producto guardado.');
  const to = await c.env.DB.prepare('SELECT id, name FROM stores WHERE id = ?').bind(Number(b.to)).first();
  if (!to) fail(404, 'No existe esa tienda.');
  if (!b.run) return c.json({ prueba: true, de: row.store_id, guardado: row.name, a: to });
  const r2 = await c.env.DB.prepare('INSERT INTO bot_guardados (store_id, name, data, user_id, created_at) VALUES (?, ?, ?, ?, ?)').bind(to.id, String(b.name || row.name), row.data, u.id, now()).run();
  return c.json({ ok: true, gid: r2.meta.last_row_id, guardados: await listarGuardados(c.env, to.id) });
});

r.post('/admin/bot-ajustes', async (c) => {
  const u = await requireUser(c);
  if (!u.is_admin) fail(403, 'Solo el administrador de Control Total puede hacer esto.');
  const b = await body(c);
  const id = Number(b.store);
  const db = c.env.DB;
  const t = now();
  await botResumen(c.env, id);
  const sets = [];
  const vals = [];
  for (const k of ['ia_prompt', 'ia_knowledge']) if (typeof b[k] === 'string') { sets.push(`${k} = ?`); vals.push(b[k]); }
  // Días especiales (feriados) también en tiendas de otra empresa del grupo (Angelo)
  if ('dias_esp' in b) { sets.push('dias_esp = ?'); vals.push(SETTING_RULES.dias_esp(b.dias_esp)); }
  if (b.ver_settings) { const r0 = await db.prepare('SELECT dias_esp FROM bot_settings WHERE store_id = ?').bind(id).first(); if (!('dias_esp' in b)) return c.json({ ok: true, dias_esp: r0?.dias_esp || null }); }
  // Agregar o reemplazar una sección «## titulo» del prompt sin mandar el prompt entero
  if (typeof b.bloque_titulo === 'string' && typeof b.bloque === 'string' && typeof b.ia_prompt !== 'string') {
    const cur = (await db.prepare('SELECT ia_prompt FROM bot_settings WHERE store_id = ?').bind(id).first())?.ia_prompt || '';
    const head = `## ${b.bloque_titulo.trim()}`;
    const i = cur.indexOf(head);
    let next;
    if (i >= 0) {
      const j = cur.indexOf('\n## ', i + head.length);
      next = cur.slice(0, i).replace(/\s+$/, '') + `\n\n${head}\n${b.bloque.trim()}` + (j >= 0 ? cur.slice(j) : '');
    } else next = cur.replace(/\s+$/, '') + `\n\n${head}\n${b.bloque.trim()}`;
    sets.push('ia_prompt = ?');
    vals.push(next);
  }
  if (b.ver_prompt) {
    const r0 = await db.prepare('SELECT ia_prompt, ia_knowledge FROM bot_settings WHERE store_id = ?').bind(id).first();
    return c.json({ ia_prompt: r0?.ia_prompt || '', ia_knowledge: r0?.ia_knowledge || '' });
  }
  if (sets.length) await db.prepare(`UPDATE bot_settings SET ${sets.join(', ')}, updated_at = ? WHERE store_id = ?`).bind(...vals, t, id).run();
  if (b.flow_id && b.graph) {
    const f = await db.prepare('SELECT id FROM bot_flows WHERE id = ? AND store_id = ?').bind(Number(b.flow_id), id).first();
    if (!f) fail(404, 'Ese flujo no es de esa tienda.');
    await db.prepare('UPDATE bot_flows SET graph = ?, updated_at = ? WHERE id = ?').bind(JSON.stringify(validateGraph(typeof b.graph === 'string' ? JSON.parse(b.graph) : b.graph)), t, f.id).run();
  }
  if (b.flow_id && !b.graph) {
    const f = await db.prepare('SELECT graph FROM bot_flows WHERE id = ? AND store_id = ?').bind(Number(b.flow_id), id).first();
    if (!f) fail(404, 'Ese flujo no es de esa tienda.');
    return c.json({ graph: JSON.parse(f.graph), resumen: await botResumen(c.env, id) });
  }
  // Copiar archivos de otra tienda ({ from, keys: [claves] }): copia propia en R2; si ya existe la clave, se reemplaza
  if (b.copiar_archivos?.from && Array.isArray(b.copiar_archivos.keys)) {
    for (const k of b.copiar_archivos.keys.map(String)) {
      const a = await db.prepare('SELECT * FROM bot_assets WHERE store_id = ? AND key = ?').bind(Number(b.copiar_archivos.from), k).first();
      const obj = a && (await c.env.MEDIA.get(a.r2_key));
      if (!obj) continue;
      const r2 = `s${id}/bot/${k}-${t}`;
      await c.env.MEDIA.put(r2, await obj.arrayBuffer(), { httpMetadata: { contentType: a.mime } });
      await db.batch([
        db.prepare('DELETE FROM bot_assets WHERE store_id = ? AND key = ?').bind(id, k),
        db.prepare('INSERT INTO bot_assets (store_id, key, name, mime, size, r2_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(id, k, a.name, a.mime, a.size, r2, t),
      ]);
    }
  }
  // Borrar archivos del bot (true = todos; [claves] = esos). R2 no se toca: un producto guardado los puede seguir usando
  if (b.borrar_archivos) {
    if (Array.isArray(b.borrar_archivos)) for (const k of b.borrar_archivos) await db.prepare('DELETE FROM bot_assets WHERE store_id = ? AND key = ?').bind(id, String(k)).run();
    else await db.prepare('DELETE FROM bot_assets WHERE store_id = ?').bind(id).run();
  }
  // Lista propia de archivos de la tienda ([[clave, descripción], …]; null = la de su plantilla)
  if ('archivos_lista' in b) {
    const lista = Array.isArray(b.archivos_lista) ? JSON.stringify(b.archivos_lista.filter((x) => Array.isArray(x) && x[0]).map(([k, d]) => [String(k).slice(0, 40), String(d || '').slice(0, 120)])) : null;
    await db.prepare('UPDATE stores SET archivos = ? WHERE id = ?').bind(lista, id).run();
  }
  await db.prepare('UPDATE stores SET rev = rev + 1 WHERE id = ?').bind(id).run();
  return c.json({ ok: true, resumen: await botResumen(c.env, id) });
});

r.post('/admin/copiar-bot', async (c) => {
  const u = await requireUser(c);
  if (!u.is_admin) fail(403, 'Solo el administrador de Control Total puede hacer esto.');
  const b = await body(c);
  const from = Number(b.from);
  const to = Number(b.to);
  if (!from || !to || from === to) fail(400, 'Elige dos tiendas distintas.');
  const antes = { from: await botResumen(c.env, from), to: await botResumen(c.env, to) };
  if (!b.run) return c.json(antes);
  const db = c.env.DB;
  const t = now();
  // 1) Borrar lo del destino (los archivos en R2 se quedan: los mensajes ya enviados los siguen mostrando)
  const oldFlows = antes.to.flows.map((f) => f.id);
  const del = [
    db.prepare('UPDATE bot_jobs SET canceled_at = ? WHERE store_id = ? AND done_at IS NULL AND canceled_at IS NULL').bind(t, to),
    db.prepare('UPDATE chats SET bot_flow_id = NULL, bot_node = NULL, bot_wait = 0, bot_ag = NULL WHERE store_id = ?').bind(to),
    db.prepare('DELETE FROM bot_assets WHERE store_id = ?').bind(to),
    db.prepare('DELETE FROM bot_flows WHERE store_id = ?').bind(to),
  ];
  if (oldFlows.length) del.push(db.prepare(`DELETE FROM bot_counts WHERE flow_id IN (${inList(oldFlows.length)})`).bind(...oldFlows));
  if (b.rapidas) del.push(db.prepare('DELETE FROM quick_replies WHERE store_id = ?').bind(to));
  await db.batch(del);
  // 2) Ajustes de la IA (prompt, conocimiento, pagos, entregas); se respeta si el bot del destino estaba prendido
  const src = await db.prepare('SELECT * FROM bot_settings WHERE store_id = ?').bind(from).first();
  if (src) {
    // keep: columnas que se quedan como están en el destino (ej. sus datos de pago); ajustes: valores nuevos (prompt, conocimiento)
    const keep = new Set(['store_id', 'bot_on', 'audience', 'test_numbers', ...(Array.isArray(b.keep) ? b.keep.map(String) : [])]);
    const over = b.ajustes && typeof b.ajustes === 'object' ? b.ajustes : {};
    const cols = Object.keys(src).filter((k) => !keep.has(k));
    const val = (k) => (k === 'updated_at' ? t : k in over ? over[k] : src[k]);
    const has = await db.prepare('SELECT store_id FROM bot_settings WHERE store_id = ?').bind(to).first();
    if (has) await db.prepare(`UPDATE bot_settings SET ${cols.map((k) => `${k} = ?`).join(', ')} WHERE store_id = ?`).bind(...cols.map(val), to).run();
    else await db.prepare(`INSERT INTO bot_settings (store_id, ${cols.join(', ')}) VALUES (?, ${inList(cols.length)})`).bind(to, ...cols.map(val)).run();
  }
  // 3) Flujos (apagados) y archivos (copia propia en R2)
  const { results: flows } = await db.prepare('SELECT name, graph FROM bot_flows WHERE store_id = ? ORDER BY id').bind(from).all();
  const nuevos = [];
  // graphs: flujos ya adaptados (mismo orden que los de la fuente) con { name?, graph }
  const graphs = Array.isArray(b.graphs) ? b.graphs : [];
  for (const [i, f] of flows.entries()) {
    const g = graphs[i] || {};
    const graph = g.graph ? (typeof g.graph === 'string' ? g.graph : JSON.stringify(g.graph)) : f.graph;
    const res = await db.prepare('INSERT INTO bot_flows (store_id, name, active, graph, created_at, updated_at) VALUES (?, ?, 0, ?, ?, ?)').bind(to, String(g.name || f.name), graph, t, t).run();
    f.name = String(g.name || f.name);
    nuevos.push({ id: res.meta.last_row_id, name: f.name });
  }
  const { results: assets } = await db.prepare('SELECT * FROM bot_assets WHERE store_id = ? ORDER BY key').bind(from).all();
  const copiados = [];
  const soloArchivos = Array.isArray(b.archivos) ? new Set(b.archivos.map(String)) : null;
  for (const a of assets) {
    if (soloArchivos && !soloArchivos.has(a.key)) continue;
    const obj = await c.env.MEDIA.get(a.r2_key);
    if (!obj) continue;
    const r2 = `s${to}/bot/${a.key}-${t}`;
    await c.env.MEDIA.put(r2, await obj.arrayBuffer(), { httpMetadata: { contentType: a.mime } });
    await db.prepare('INSERT INTO bot_assets (store_id, key, name, mime, size, r2_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(to, a.key, a.name, a.mime, a.size, r2, t).run();
    copiados.push(a.key);
  }
  // 4) Respuestas rápidas de la fuente (si se pidió)
  let rapidas = 0;
  if (b.rapidas) {
    const { results } = await db.prepare('SELECT * FROM quick_replies WHERE store_id = ? ORDER BY sort, id').bind(from).all();
    const remp = Array.isArray(b.reemplazos) ? b.reemplazos.filter((x) => Array.isArray(x) && x.length === 2) : [];
    for (const x of results) {
      let texto = x.texto || '';
      for (const [a, z] of remp) texto = texto.split(String(a)).join(String(z));
      const ins = await db.prepare('INSERT INTO quick_replies (store_id, atajo, texto, sort, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').bind(to, x.atajo, texto, x.sort, t, t).run();
      const id = ins.meta.last_row_id;
      const media = [];
      for (const m of JSON.parse(x.media || '[]')) {
        const obj = await c.env.MEDIA.get(m.key);
        if (!obj) continue;
        const key = `qr/s${to}/q${id}/${m.id}`;
        await c.env.MEDIA.put(key, await obj.arrayBuffer(), { httpMetadata: { contentType: m.mime } });
        media.push({ ...m, key });
      }
      await db.prepare('UPDATE quick_replies SET media = ? WHERE id = ?').bind(JSON.stringify(media), id).run();
      rapidas++;
    }
  }
  // 5) La tienda: ropa, por mensajes, sin asistente; pedidos con los precios que se manden (o los de la fuente)
  const cfg = b.order_cfg && typeof b.order_cfg === 'object' ? b.order_cfg : antes.from.order_cfg;
  const lista = Array.isArray(b.archivos_lista) ? JSON.stringify(b.archivos_lista) : null;
  await db.prepare("UPDATE stores SET rubro = 'ropa', canal = 'mensajes', setup = 0, asistente = NULL, order_cfg = ?, archivos = ?, rev = rev + 1 WHERE id = ?").bind(JSON.stringify(cfg), lista, to).run();
  // 6) Etiquetas de talla que pone el bot
  const tallas = ['Talla XS', 'Talla S', 'Talla M', 'Talla L', 'Talla XL'];
  await db.batch(tallas.map((n, i) => db.prepare("INSERT INTO labels (store_id, name, color, auto, sort, created_at) VALUES (?, ?, '--t-grey', 1, ?, ?) ON CONFLICT (store_id, name) DO NOTHING").bind(to, n, 100 + i, t)));
  // activar: prende el bot para todas y el primer flujo copiado
  if (b.activar && nuevos.length) {
    await db.batch([
      db.prepare("UPDATE bot_settings SET bot_on = 1, audience = 'todas', updated_at = ? WHERE store_id = ?").bind(t, to),
      db.prepare('UPDATE bot_flows SET active = 1 WHERE id = ?').bind(nuevos[0].id),
    ]);
  }
  return c.json({ ok: true, flujos: nuevos, archivos: copiados, rapidas, despues: await botResumen(c.env, to) });
});

export default r;
