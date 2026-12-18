// 🛠️ Autogestión de guías en Shalom (17 dic 2026, pedido de Jordan): cambiar la clave de recojo, agregar a otra
// persona que recoge o cambiar la agencia de destino de una guía YA creada, sin entrar a Shalom Pro.
// Usa la Shalom API (shalom-api.lat) con la cuenta de Shalom Pro de la empresa (o de su grupo de guías):
//  · Clave: POST /shipments/pickup-code {instanceId, guia, codigo, clave} — un solo paso, sin código por SMS.
//  · Otra persona / otra agencia: POST /shipments/self-management (Shalom manda un código por SMS o correo) y
//    POST /shipments/self-management/confirm {challengeId, clave}. El código dura 10 minutos.
// Solo funciona con guías de la cuenta de Shalom Pro conectada (las que ella es remitente).
import { now, fail, armarSede } from './util.js';
import { shpInstanceFor, shpCall, shpError } from './shalompro.js';
import { addEvent } from './orders.js';
import { nombreDeDni } from './crearguias.js';

const ESTADOS = ['enviado', 'en_camino', 'en_agencia', 'falta_abonar'];

export async function guiaDeChat(env, chatId) {
  return env.DB.prepare(
    `SELECT * FROM orders WHERE chat_id = ? AND modo = 'agencia' AND guia IS NOT NULL AND COALESCE(courier, 'shalom') != 'olva'
       AND status IN (${ESTADOS.map(() => '?').join(',')}) ORDER BY id DESC LIMIT 1`
  ).bind(chatId, ...ESTADOS).first();
}

async function instancia(env, store) {
  const inst = await shpInstanceFor(env, store.company_id);
  if (!inst) fail(400, 'Falta conectar tu cuenta de Shalom Pro (Configuración → Shalom Pro).');
  return inst;
}
const guiaNum = (o) => String(o.guia || '').replace(/\D/g, '');
const codigoDe = (o) => (/^[A-Z0-9]{4,8}$/i.test(String(o.guia_codigo || '').trim()) ? String(o.guia_codigo).trim().toUpperCase() : undefined);
const leerAutog = (o) => {
  try {
    return JSON.parse(o.autog || 'null');
  } catch {
    return null;
  }
};
function errorShalom(r) {
  const d = r.data || {};
  const m = String(d.message || d.error || d.mensaje || '');
  if (r.status === 404 && /challenge/i.test(m)) return 'El código venció o ya se usó. Pide otro código.';
  if (r.status === 404) return 'Shalom no encuentra esa guía en tu cuenta de Shalom Pro (solo se pueden cambiar las guías que salieron de tu cuenta).';
  if (r.status === 409) return m ? `Shalom no lo permite ahora: ${m}` : 'Shalom no lo permite con la guía en este estado (o se cerró la sesión de Shalom Pro).';
  if (r.status === 429) return 'Muchos intentos seguidos. Espera 10 minutos y vuelve a intentar.';
  if (r.status === 502) return 'Shalom no respondió o no mandó el código. Vuelve a intentar.';
  return shpError(r);
}

// 🔑 Cambiar la clave de recojo (un paso)
export async function cambiarClave(env, store, o, clave, userId) {
  const v = String(clave || '').trim();
  if (!/^\d{4}$/.test(v)) fail(400, 'La clave son 4 números.');
  if (/^(\d)\1{3}$/.test(v) || ['1234', '4321', '0123'].includes(v)) fail(400, 'Shalom no acepta claves tan fáciles (1111, 1234…). Elige otra.');
  const inst = await instancia(env, store);
  const r = await shpCall(env, inst.key, 'POST', '/shipments/pickup-code', { instanceId: inst.instanceId, guia: guiaNum(o), codigo: codigoDe(o), clave: v });
  const resultado = r.data?.resultado;
  if (!r.ok || resultado?.success === false) fail(r.status >= 400 && r.status < 500 ? 400 : 502, errorShalom({ ...r, data: resultado?.success === false ? resultado : r.data }));
  await env.DB.prepare('UPDATE orders SET clave = ?, updated_at = ? WHERE id = ?').bind(v, now(), o.id).run();
  await addEvent(env, o.id, 'edicion', `🔑 Clave de recojo cambiada en Shalom a ${v} (guía ${o.guia})`, userId).catch(() => {});
  return { ok: true, clave: v };
}

// Paso 1: pedir a Shalom el código (otra persona recoge / otra agencia)
export async function iniciarGestion(env, store, o, b, userId) {
  const tipo = b.tipo === 'cambio_destino' ? 'cambio_destino' : 'cambiar_contacto';
  const telefono = String(b.telefono || '').replace(/\D/g, '').slice(-9);
  const canal = b.canal === 'email' ? 'email' : 'sms';
  const email = String(b.email || '').trim();
  if (canal === 'sms' && !/^9\d{8}$/.test(telefono)) fail(400, 'Escribe el celular (9 números, empieza con 9) donde Shalom te mandará el código.');
  if (canal === 'email' && !/^\S+@\S+\.\S+$/.test(email)) fail(400, 'Escribe el correo donde Shalom te mandará el código.');
  const body = { instanceId: null, guia: guiaNum(o), tipo, telefono: /^9\d{8}$/.test(telefono) ? telefono : undefined, codigo: codigoDe(o), canal, email: canal === 'email' ? email : undefined };
  const pend = { tipo, at: now() };
  if (tipo === 'cambiar_contacto') {
    const dni = String(b.dni || '').replace(/\D/g, '');
    if (!/^\d{7,12}$/.test(dni)) fail(400, 'Escribe el DNI (o carnet) de la persona que va a recoger.');
    body.destinatario = dni;
    pend.dni = dni;
    pend.nombre = String(b.nombre || '').trim().slice(0, 80) || (await nombreDeDni(env, store.company_id, dni).catch(() => null))?.nombre || '';
  } else {
    const a = await env.DB.prepare('SELECT * FROM shalom_agencies WHERE id = ?').bind(Number(b.agencia_id) || 0).first();
    if (!a?.ext_id) fail(400, 'Elige la agencia nueva de la lista.');
    body.destino = String(a.ext_id);
    pend.agencia_id = a.id;
    pend.sede = armarSede(a.name, a.dist || a.prov, a.dep);
  }
  if (!body.telefono) {
    // Shalom pide un celular aunque el código vaya al correo
    fail(400, 'Escribe también un celular de 9 números (Shalom lo pide aunque el código vaya al correo).');
  }
  const inst = await instancia(env, store);
  body.instanceId = inst.instanceId;
  const r = await shpCall(env, inst.key, 'POST', '/shipments/self-management', body);
  if (!r.ok || !r.data?.challengeId) fail(r.status >= 400 && r.status < 500 ? 400 : 502, errorShalom(r));
  pend.challengeId = r.data.challengeId;
  pend.expira = r.data.expiresAt || null;
  pend.canal = r.data.canal || canal;
  pend.a = canal === 'email' ? email : telefono;
  await env.DB.prepare('UPDATE orders SET autog = ? WHERE id = ?').bind(JSON.stringify(pend), o.id).run();
  await addEvent(env, o.id, 'nota', `Se pidió a Shalom el código para ${tipo === 'cambiar_contacto' ? `que recoja ${pend.nombre || 'otra persona'} (DNI ${pend.dni})` : `cambiar la agencia a ${pend.sede}`} · llega a ${pend.a}`, userId).catch(() => {});
  return { ok: true, tipo, canal: pend.canal, a: pend.a, nombre: pend.nombre || null, sede: pend.sede || null, mensaje: r.data.mensaje || null };
}

// Paso 2: confirmar con el código que llegó
export async function confirmarGestion(env, store, o, codigo, userId) {
  const pend = leerAutog(o);
  if (!pend?.challengeId) fail(400, 'Primero pide el código.');
  if (now() - (pend.at || 0) > 11 * 60e3) {
    await env.DB.prepare('UPDATE orders SET autog = NULL WHERE id = ?').bind(o.id).run();
    fail(400, 'El código ya venció (dura 10 minutos). Pide otro.');
  }
  const cod = String(codigo || '').replace(/[\s-]/g, '');
  if (!/^[A-Za-z0-9]{4,8}$/.test(cod)) fail(400, 'Escribe el código que te llegó (4 a 8 caracteres).');
  const inst = await instancia(env, store);
  const r = await shpCall(env, inst.key, 'POST', '/shipments/self-management/confirm', { instanceId: inst.instanceId, challengeId: pend.challengeId, clave: cod });
  if (!r.ok) {
    if (r.status === 429 || (r.status === 404 && /challenge/i.test(JSON.stringify(r.data || {})))) await env.DB.prepare('UPDATE orders SET autog = NULL WHERE id = ?').bind(o.id).run();
    fail(r.status >= 400 && r.status < 500 ? 400 : 502, r.status === 400 ? 'El código no es correcto. Revísalo y vuelve a escribirlo.' : errorShalom(r));
  }
  const t = now();
  if (pend.tipo === 'cambio_destino') {
    await env.DB.prepare('UPDATE orders SET sede = ?, autog = NULL, updated_at = ? WHERE id = ?').bind(pend.sede, t, o.id).run();
    await addEvent(env, o.id, 'edicion', `📍 Agencia cambiada en Shalom: ${o.sede || '—'} → ${pend.sede}`, userId).catch(() => {});
  } else {
    const nota = `👥 Puede recoger: ${pend.nombre || 'otra persona'} · DNI ${pend.dni} (autorizado en Shalom)`;
    await env.DB.prepare("UPDATE orders SET notas = TRIM(COALESCE(notas, '') || char(10) || ?), autog = NULL, updated_at = ? WHERE id = ?").bind(nota, t, o.id).run();
    await addEvent(env, o.id, 'edicion', nota, userId).catch(() => {});
  }
  if (o.chat_id) await env.DB.prepare('UPDATE chats SET updated_at = ? WHERE id = ?').bind(t, o.chat_id).run();
  return { ok: true, tipo: pend.tipo, nombre: pend.nombre || null, dni: pend.dni || null, sede: pend.sede || null };
}

export function estadoGestion(o) {
  const p = leerAutog(o);
  if (!p?.challengeId || now() - (p.at || 0) > 11 * 60e3) return null;
  return { tipo: p.tipo, a: p.a, canal: p.canal, nombre: p.nombre || null, dni: p.dni || null, sede: p.sede || null, at: p.at };
}
