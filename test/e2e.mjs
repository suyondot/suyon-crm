// Prueba de punta a punta con un WhatsApp simulado.
// Uso: npm test   (levanta wrangler dev con una base de datos temporal y un "Meta" falso)
import { spawn } from 'node:child_process';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const PORT = 8790;
const META_PORT = 9998;
const BASE = `http://127.0.0.1:${PORT}`;
const SECRET = 'appsecret-test';
const PHONE_ID = '111222333444555';
const WABA_ID = '999888777666';

/* ---------- Meta falso ---------- */
const calls = [];
const iaCalls = [];
let iaSinSaldo = false; // la clave del sistema se queda sin saldo
const iaKeys = []; // clave con la que llegó cada respuesta de la IA (alumnos: la suya)
let seq = 0;
const IMG2 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const IMG3 = Buffer.concat([IMG2, Buffer.from('PENDIENTE')]);
const IMG4 = Buffer.concat([IMG2, Buffer.from('CHATGUIA')]);
const IMG = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==', 'base64');
const meta = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const ch of req) chunks.push(ch);
  const raw = Buffer.concat(chunks);
  const url = new URL(req.url, 'http://x');
  const p = url.pathname.replace(/^\//, '');
  const auth = req.headers.authorization;
  const json = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
  let body = null;
  if ((req.headers['content-type'] || '').includes('json')) body = JSON.parse(raw.toString());
  calls.push({ method: req.method, path: p, body, ctype: req.headers['content-type'], size: raw.length });
  // Meta Ads (gasto por campaña): token de prueba «adstoken…»
  if (/^(me|me\/adaccounts|act_\d+\/insights)$/.test(p) && String(url.searchParams.get('access_token') || '').startsWith('adstoken')) {
    if (p === 'me') return json(200, { id: '9001', name: 'Usuario sistema Orión' });
    if (p === 'me/adaccounts') return json(200, { data: [{ id: 'act_111', name: 'cp1', currency: 'PEN', account_status: 1, business: { name: 'Orión' } }, { id: 'act_222', name: 'Cuenta USD', currency: 'USD', account_status: 1 }] });
    if (!url.searchParams.get('level')) return json(200, { data: [] });
    const tr = JSON.parse(url.searchParams.get('time_range') || '{}');
    const d = tr.until;
    if (p === 'act_111/insights') return json(200, { data: [
      { campaign_id: 'c1', campaign_name: 'TESTEO SHORT 16 dic', ad_id: 'a1', spend: '40.50', date_start: d },
      { campaign_id: 'c2', campaign_name: 'escala sirena cbo', ad_id: 'a2', spend: '20', date_start: d },
      { campaign_id: 'c3', campaign_name: 'campaña rara', ad_id: 'a3', spend: '7', date_start: d },
      // sin palabra en el nombre, pero su anuncio trajo a una clienta de la tienda principal (por el anuncio)
      { campaign_id: 'c4', campaign_name: 'testeo 9', ad_id: '120210000000001', spend: '5', date_start: d },
      { campaign_id: 'c4', campaign_name: 'testeo 9', ad_id: 'a4b', spend: '2', date_start: d },
    ] });
    return json(200, { data: [{ campaign_id: 'c9', campaign_name: 'Jeans Sirene USD', ad_id: 'a9', spend: '10', date_start: d }] });
  }
  if (p === 'v1/messages') {
    // IA falsa (Anthropic): responde según lo que escribió la clienta
    if (/Corrige la ortografía/.test(body.system || '')) {
      const raw = String(body.messages[0].content).replace(/<\/?mensaje>/g, '').trim();
      const fixed = /cambia palabra/.test(raw) ? 'Otra cosa distinta' : raw.charAt(0).toUpperCase() + raw.slice(1).replace(/\besta listo\b/, 'está listo').replace(/\bque color\b/, '¿qué color') + (/que color/.test(raw) ? '?' : '');
      return json(200, { content: [{ type: 'text', text: fixed }], usage: { input_tokens: 80, output_tokens: 20 } });
    }
    // ✨ Ponerle emojis: «cambia número» devuelve otro precio (debe rechazarse)
    if (/Devuélvelo más cálido/.test(body.system || '')) {
      const raw = String(body.messages[0].content).replace(/<\/?mensaje>/g, '').trim();
      const out = /cambia número/.test(raw) ? raw.replace(/\d+/, '999') + ' 😍' : '¡Claro que sí, preciosa! 😍 ' + raw + ' 💕✨';
      return json(200, { content: [{ type: 'text', text: out }], usage: { input_tokens: 90, output_tokens: 30 } });
    }
    // Clave de un alumno sin saldo en Anthropic
    if (String(req.headers['x-api-key']).startsWith('sk-ant-sinsaldo')) return json(400, { error: { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.' } });
    // Prueba de la clave al conectarla (1 token)
    if (body.max_tokens === 1 && body.messages?.[0]?.content === 'Hola') {
      if (globalThis.__iaCaida) return json(529, { error: { message: 'Overloaded' } });
      if (iaSinSaldo && req.headers['x-api-key'] === 'ia-test-key') return json(400, { error: { type: 'invalid_request_error', message: 'Your credit balance is too low. Please purchase credits.' } });
      if (req.headers['x-api-key'] === 'ia-test-key' || String(req.headers['x-api-key']).startsWith('sk-ant-alumna')) return json(200, { content: [{ type: 'text', text: 'Hola' }], usage: { input_tokens: 8, output_tokens: 1 } });
      return json(401, { error: { type: 'authentication_error', message: 'invalid x-api-key' } });
    }
    // ¿Captura de pago o foto de prendas? (la foto falsa de prendas trae «PRENDA» al final)
    if (/CLASIFICA (LA IMAGEN|EL ARCHIVO)/.test(body.system || '')) {
      const d = body.messages[0].content.find((x) => x.type === 'image')?.source?.data || '';
      const raw = Buffer.from(d, 'base64').toString('latin1');
      const prenda = raw.includes('PRENDA');
      const monto = Number((raw.match(/MONTO:([\d.]+)/) || [])[1]) || null;
      const op = (raw.match(/OP:(\w+)/) || [])[1] || null;
      return json(200, { content: [{ type: 'text', text: JSON.stringify({ tipo: prenda ? 'pedido' : 'pago', monto: prenda ? null : monto, op }) }], usage: { input_tokens: 300, output_tokens: 10 } });
    }
    if (iaSinSaldo && req.headers['x-api-key'] === 'ia-test-key') return json(400, { error: { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.' } });
    iaCalls.push(body);
    if (req.headers['x-api-key'] !== 'ia-test-key' && !String(req.headers['x-api-key']).startsWith('sk-ant-alumna')) return json(401, { error: { message: 'bad key' } });
    iaKeys.push(req.headers['x-api-key']);
    const last = body.messages[body.messages.length - 1];
    const txt = typeof last.content === 'string' ? last.content : last.content.map((x) => x.text || '').join(' ');
    // Como la IA real: no acepta que la conversación termine en un mensaje suyo
    if (last.role === 'assistant') return json(400, { error: { message: 'This model does not support assistant message prefill. The conversation must end with a user message.' } });
    if (/MODO POSTVENTA PROVINCIA/.test(body.system || '')) {
      // IA de provincia: responde con los datos del sistema y nunca da la clave
      globalThis.__provSystem = body.system;
      const sede = (body.system.match(/AGENCIA DE DESTINO: \S+ \*([^*]+)\*/) || [])[1] || '';
      if (/recoja mi hermana/i.test(txt) && /"otra_persona"/.test(body.system)) return json(200, { content: [{ type: 'text', text: JSON.stringify({ mensajes: [], caso: 'otra_persona', datos: { nombre_recoge: 'Ana Torres Ruiz', dni_recoge: '43330009' } }) }], usage: { input_tokens: 900, output_tokens: 30 } });
      const esClave = /clave/i.test(txt);
      const listo = /pon "caso": "clave"/.test(body.system);
      let texto;
      if (esClave) texto = listo ? 'Tu asesora te pasa tu clave en un momento 🔑' : 'Cuando tu pedido llegue a la agencia y termines de abonar el saldo, te mandamos tu clave por aquí 💕';
      else if (/direcci|ubicaci|queda/i.test(txt)) texto = `La agencia queda en ${(body.system.match(/Dirección: ([^·\n(]+)/) || [])[1] || sede}`;
      else if (/foto/i.test(txt)) texto = 'Perdóname, linda 🙏 Despachamos más de 100 pedidos al día…';
      else texto = /YA SALIÓ/.test(body.system) ? `Tu pedido va en camino a ${sede} 🚚 Apenas llegue te avisamos por aquí 💕` : /YA LLEGÓ/.test(body.system) ? `Tu pedido ya está en la agencia ${sede} 📦` : 'Tu pedido está separado 💕 apenas salga te mandamos tu guía';
      return json(200, { content: [{ type: 'text', text: JSON.stringify({ mensajes: [{ texto }], caso: esClave && listo ? 'clave' : /cancelar|reclamo/i.test(txt) ? 'asesora' : null, datos: {} }) }], usage: { input_tokens: 900, output_tokens: 30 } });
    }
    if (/MODO POSTVENTA/.test(body.system || '')) {
      // IA de postventa: responde la duda y recuerda el pedido; si quiere cambiar algo → caso cambio
      globalThis.__pvSystem = body.system;
      const cambio = /cambiar|cambio/i.test(txt);
      return json(200, { content: [{ type: 'text', text: JSON.stringify({ mensajes: cambio ? [{ texto: 'Ya le aviso a tu asesora para que lo revise 💕' }] : [{ texto: 'Mide 95 cm de largo 😊', archivo: null }, { texto: 'Tu pedido ya está separado 💕' }], caso: cambio ? 'cambio' : null, datos: {} }) }], usage: { input_tokens: 900, output_tokens: 40 } });
    }
    if (/sobrecarga/i.test(txt) && !globalThis.__sobre) { globalThis.__sobre = 1; return json(529, { error: { message: 'Overloaded' } }); }
    if ((/falla/i.test(txt) || globalThis.__iaCaida) && !globalThis.__iaArreglada) return json(500, { error: { message: 'overloaded' } });
    if (/lento/i.test(txt)) await new Promise((r) => setTimeout(r, 2500)); // la IA demora: la clienta escribe mientras piensa
    const img0 = Array.isArray(last.content) ? last.content.find((x) => x.type === 'image')?.source?.data : '';
    if (/BOLETA de OLVA COURIER/.test(txt)) {
      const f = new Date(Date.now() - 5 * 3600e3 + 3600e3).toISOString().slice(0, 16);
      return json(200, { content: [{ type: 'text', text: JSON.stringify({ fecha: f, envios: [
        { tracking: '03346961-26', paquete: 'XS', precio: 8, destino: 'PUNO, ILAVE', nombre: 'OLGA RAS', entrega: 'TIENDA', y0: 0.3, y1: 0.4 },
        { tracking: '03346962 - 26', paquete: 'XS', precio: 12, destino: 'UCAYALI, PUCALLPA', nombre: 'NADIE NAD', entrega: 'TIENDA', y0: 0.45, y1: 0.55 },
      ] }) }], usage: { input_tokens: 1500, output_tokens: 120 } });
    }
    if (/guías de envío peruanas/.test(txt) && img0 === IMG3.toString('base64')) return json(200, { content: [{ type: 'text', text: JSON.stringify([{ foto: 1, tipo: 'shalom', orden: '30000099', codigo: 'pend', dni: '71234599', nombre: 'PILAR SINPEDIDO', destino: 'Iquitos', fecha: '' }]) }], usage: { input_tokens: 1500, output_tokens: 80 } });
    if (/guías de envío peruanas/.test(txt) && img0 === IMG4.toString('base64')) return json(200, { content: [{ type: 'text', text: JSON.stringify([{ foto: 1, tipo: 'shalom', orden: '30000088', codigo: 'chgu', dni: '70000088', nombre: 'LUCIA CHAT GUIA', destino: 'Tacna', fecha: '' }]) }], usage: { input_tokens: 1500, output_tokens: 80 } });
    if (/guías de envío peruanas/.test(txt) && img0 === IMG2.toString('base64')) return json(200, { content: [{ type: 'text', text: JSON.stringify([{ foto: 1, tipo: 'shalom', orden: '30000077', codigo: 'gfot', dni: '70000077', nombre: 'ROSA GUIA', destino: 'Cusco', fecha: '' }]) }], usage: { input_tokens: 1500, output_tokens: 80 } });
    if (/guías de envío peruanas/.test(txt)) return json(200, { content: [{ type: 'text', text: 'Aquí está: ' + JSON.stringify([{ foto: 1, tipo: 'shalom', orden: '30000002', codigo: 'qwer', dni: '70000002', nombre: 'LUZ PEREZ', destino: 'Piura', fecha: '2026-11-04T18:00:00' }]) }], usage: { input_tokens: 1500, output_tokens: 80 } });
    const all = body.messages.map((m) => (typeof m.content === 'string' ? m.content : m.content.map((x) => x.text || '').join(' '))).join('\n');
    if (/siempre raro/i.test(all)) return json(200, { content: [{ type: 'text', text: 'Claro amiga, te paso: {"mensajes": [roto' }], usage: { input_tokens: 10, output_tokens: 10 } });
    if (/rarito/i.test(txt)) return json(200, { content: [{ type: 'text', text: '¡Hola! Te cuento los precios 😊' }], usage: { input_tokens: 10, output_tokens: 10 } });
    if (/formshalom/i.test(txt)) return json(200, { content: [{ type: 'text', text: JSON.stringify({ mensajes: [{ texto: 'Revisa tus datos 👇\nShalom: 🚚📦\nMonto total: S/109\nAdelanto: S/30\nMonto restante: S/79' }], caso: null, datos: {} }) }], usage: { input_tokens: 10, output_tokens: 10 } });
    if (/pidedatos/i.test(txt)) return json(200, { content: [{ type: 'text', text: JSON.stringify({ mensajes: [{ texto: 'Te lo enviamos GRATIS por Shalom 🚚' }, { texto: 'Separas con S/30 👇\nNombre y apellido:\nDNI:\nCelular:' }], caso: null, datos: {} }) }], usage: { input_tokens: 10, output_tokens: 10 } });
    if (/cuenta bcp/i.test(txt)) return json(200, { content: [{ type: 'text', text: JSON.stringify({ mensajes: [{ texto: 'Cuenta BCP: [FALTA BCP]' }], caso: null, datos: {} }) }], usage: { input_tokens: 10, output_tokens: 10 } });
    if (/sedelibre/i.test(txt)) return json(200, { content: [{ type: 'text', text: JSON.stringify({ mensajes: [{ texto: 'Revisa tus datos 👇\nShalom: 🚚📦\n➡️ Sede: Av. Brasil\nMonto total: S/109\nAdelanto: S/30\nMonto restante: S/79' }], caso: null, datos: { sede_shalom: 'Av. Brasil' } }) }], usage: { input_tokens: 10, output_tokens: 10 } });
    if (/para el sábado/i.test(txt)) {
      // Elige un día de la lista «Próximos días» del sistema (3 o más días adelante, no domingo)
      const dias = [...String(body.system).matchAll(/(\S+) \d+ \S+ = (\d{4}-\d{2}-\d{2})/g)];
      const f = dias.find((d, i) => i >= 3 && d[1] !== 'dom')[2];
      globalThis.__fechaIA = f;
      return json(200, { content: [{ type: 'text', text: JSON.stringify({ mensajes: [{ texto: '¡Claro! Te lo dejo separado para ese día 💕 Un día antes te escribo para confirmar.' }], caso: null, datos: { fecha_entrega: f, distrito: 'Los Olivos' } }) }], usage: { input_tokens: 10, output_tokens: 10 } });
    }
    if (/juliaca|miraflores|ancón|ancon|terminal|libertad|trujillo/i.test(txt)) {
      const sede = /terminal/i.test(txt) ? { sede_shalom: 'Juliaca Terminal' } : {};
      return json(200, { content: [{ type: 'text', text: JSON.stringify({ mensajes: [{ texto: /terminal/i.test(txt) ? '¡Listo! Anotado 💕' : '¡Sí enviamos! 📦 Va por Shalom, ¿qué agencia te queda mejor?' }], caso: null, datos: sede }) }], usage: { input_tokens: 10, output_tokens: 10 } });
    }
    const out = /yape/i.test(txt)
      ? { mensajes: [{ texto: '¡Perfecto! 📦 Sede: Av. Brasil. Mi compañera valida tu pago 💕', archivo: null }], caso: 'yape_sede', datos: { sede_shalom: 'Av. Brasil' } }
      : { mensajes: [{ texto: '¡Lindo! 😍 1 pantalón Negro talla S: S/89', archivo: null }, { texto: '¿A qué ciudad o distrito te lo enviamos? 😊', archivo: 'tabla-tallas' }], caso: null, datos: { colores: 'Negro', cantidad: '1' } };
    return json(200, { content: [{ type: 'text', text: JSON.stringify(out) }], usage: { input_tokens: 5000, output_tokens: 120 } });
  }
  if (req.method === 'POST' && p === 'upload:abc123') {
    if (auth !== 'OAuth test-token' || req.headers.file_offset !== '0' || !raw.length) return json(400, { error: { code: 100, message: 'bad upload' } });
    return json(200, { h: 'HANDLE1' });
  }
  if (p === 'olvatrack/') {
    // Página de rastreo de Olva: el estado va dentro de la página como «var OlvaTracking = {...}»
    const q = url.searchParams.get('q');
    const data = q === '26-42614211'
      ? { hasQuery: '1', queryType: 'remito', errorMsg: '', trackingData: { tracking: { number: q }, currentStatus: { code: 'EN_AGENCIA', name: 'Disponible para recoger en agencia', date: '2026-12-10T15:00:00+00:00' } } }
      : q === '26-42614212'
      // Caso real: Olva deja «En tránsito» aunque el último evento ya diga «Listo para recojo en TIENDA …»
      ? { hasQuery: '1', queryType: 'remito', errorMsg: '', trackingData: { tracking: { number: q }, currentStatus: { code: 'EN_TRANSITO', name: 'En tránsito', date: '2026-12-11T12:30:19+00:00' }, groups: [{ name: 'Entrega', events: [{ statusCode: 'REPARTO', title: 'En camino a tu domicilio', description: 'Listo para recojo en TIENDA OFICINA TIENDA JR TACNA NRO 727 TIENDA PUCALLPA CENTRO', date: '11/12/2026' }] }] } }
      : { hasQuery: '1', queryType: 'remito', errorMsg: 'No se encontró información para el criterio proporcionado.', trackingData: null };
    res.writeHead(200, { 'content-type': 'text/html' });
    return res.end(`<html><script>\nvar OlvaTracking = ${JSON.stringify(data)};\n</script></html>`);
  }
  if (p === 'olva/stores') {
    // Olva (página pública «Ubícanos»): { success, data: [...] }
    const hor = { monday: { open: '08:00', close: '19:00' }, tuesday: { open: '08:00', close: '19:00' }, wednesday: { open: '08:00', close: '19:00' }, thursday: { open: '08:00', close: '19:00' }, friday: { open: '08:00', close: '19:00' }, saturday: { open: '08:00', close: '14:30' }, sunday: { open: null, close: null } };
    const data = [
      { office_id: '900', nombres: 'TIENDA OLVA ILAVE - JR. HUANCANE 120', tipo: 'TIENDAS', direccion: 'JR. HUANCANE 120', lat: '-16.0860', lng: '-69.6390', department: 'PUNO', province: 'EL COLLAO', district: 'ILAVE', horario: hor },
      { office_id: '901', nombres: 'TIENDA JULIACA - AV. LOS INCAS 300', tipo: 'TIENDAS', direccion: 'AV. LOS INCAS 300', lat: '-15.4990', lng: '-70.1300', department: 'PUNO', province: 'SAN ROMAN', district: 'JULIACA', horario: hor },
      { office_id: '902', nombres: 'TIENDA BAGUA CHICA - PJ. ALFONSO UGARTE 171', tipo: 'TIENDAS', direccion: 'PJ ALFONSO UGARTE NRO 171', lat: '-5.6390', lng: '-78.5310', department: 'AMAZONAS', province: 'BAGUA', district: 'BAGUA', horario: hor },
      { office_id: '903', nombres: 'TIENDA AMAZONAS BAGUA GRANDE - JR. MESONES MURO 394', tipo: 'TIENDAS', direccion: 'JR MESONES MURO 394', lat: '-5.7560', lng: '-78.4410', department: 'AMAZONAS', province: 'UTCUBAMBA', district: 'BAGUA GRANDE', horario: hor },
      ...Array.from({ length: 25 }, (_, i) => ({ office_id: String(1000 + i), nombres: `AGENTE OLVA X${i} - BOTICA ${i}`, tipo: 'AGENTES', direccion: `CALLE ${i}`, lat: '-12.0', lng: '-77.0', department: 'AMAZONAS', province: 'CHACHAPOYAS', district: 'CHACHAPOYAS', horario: hor })),
    ];
    return json(200, { success: true, data });
  }
  if (p.startsWith('factiliza/')) {
    // Factiliza falso (RENIEC): DNI 43330201 y carnet 001234567
    if (req.headers.authorization !== 'Bearer fact-test') return json(401, { success: false, message: 'Token inválido' });
    globalThis.__factN = (globalThis.__factN || 0) + 1;
    if (p === 'factiliza/dni/info/43330201') return json(200, { success: true, data: { numero: '43330201', nombres: 'CARMEN ROSA', apellido_paterno: 'FLORES', apellido_materno: 'APAZA', nombre_completo: 'FLORES APAZA, CARMEN ROSA' } });
    if (p === 'factiliza/cee/info/001234567') return json(200, { success: true, data: { numero: '001234567', nombres: 'MARIA JOSE', apellido_paterno: 'PEREZ', apellido_materno: 'GOMEZ' } });
    return json(404, { success: false, message: 'No encontrado' });
  }
  if (p.startsWith('shpro/')) {
    // «Shalom API» (shalom-api.lat) falso: instancias de Shalom Pro
    if (req.headers['x-api-key'] !== 'sk_test_shalompro') return json(401, { error: 'API key inválida' });
    if (p === 'shpro/validate') return json(200, { valid: true });
    if (p === 'shpro/instances' && req.method === 'POST') return json(200, { status: 'created', instanceId: 'inst-1', name: body?.name });
    if (p === 'shpro/instances' && req.method === 'DELETE') return json(200, { status: 'closed' });
    if (p === 'shpro/instances/login') return body?.password === 'clave-buena' ? json(200, { success: true, message: 'Login successful' }) : json(401, { success: false, message: 'Credenciales incorrectas' });
    if (p === 'shpro/instances/status') return json(200, { isLoggedIn: true, sessionStatus: 'activa', username: 'tienda@correo.com' });
    if (p === 'shpro/instances/logout') return json(200, { success: true });
    if (p === 'shpro/account/register-bulk') return json(200, { success: true, results: (body.shipments || []).map((x, i) => {
      // 43330077: la 1.ª vez Shalom responde 429 · 43330088: Shalom no tiene a la persona (falta nombre)
      if (x.recipientDoc === '43330077' && !globalThis.__vez429) { globalThis.__vez429 = 1; return { index: i, success: false, error: 'SearchRecipient failed (429): {"success":false,"message":"Demasiadas solicitudes. Intentelo de nuevo más tarde."}' }; }
      if (x.recipientDoc === '43330099' && (globalThis.__vez429b = (globalThis.__vez429b || 0) + 1) <= 3) return { index: i, success: false, error: 'SearchRecipient failed (429): Demasiadas solicitudes' };
      if (x.recipientDoc === '43330055' && body.securityCode !== '2525') return { index: i, success: true, recipientDoc: x.recipientDoc, data: { success: false, message: 'No puede usar la clave del día anterior. Puede reutilizar claves de días anteriores, excepto la de ayer.' } };
      if (x.recipientDoc === '43330211' && String(x.destination).startsWith('0')) return { index: i, success: false, error: 'La ruta no admite envío aéreo', code: 'AIR_ROUTE_NOT_ALLOWED' };
      // 43330301: se corta la conexión pero Shalom SÍ la creó · 43330302: se corta y NO la creó (la 2.ª vez sale)
      if (x.recipientDoc === '43330301') { globalThis.__cortes = (globalThis.__cortes || 0) + 1; (globalThis.__pendObj ||= []).push({ guideNumber: '53000001', code: 'CRT1', serviceOrderIdEmpresarial: 9301, receiver: { document: '43330301' }, msg: '' }); return { index: i, success: false, error: 'La conexión con Shalom se cortó al crear la guía y no sabemos si quedó registrada.' }; }
      if (x.recipientDoc === '43330302' && !globalThis.__corte2) { globalThis.__corte2 = 1; return { index: i, success: false, error: 'La conexión con Shalom se cortó al crear la guía y no sabemos si quedó registrada.' }; }
      if (x.recipientDoc === '43330088') return { index: i, success: false, error: 'SavePerson failed (422): {"success":false,"message":"El nombre es obligatorio."}' };
      if (x.recipientDoc === '433300009') return { index: i, success: false, error: 'SearchRecipient failed (422): {"success":false,"message":"Documento de identidad no válido."}' };
      if (x.recipientDoc === '43330213') { const k = (globalThis.__tula = (globalThis.__tula || 0) + 1); return { index: i, success: true, recipientDoc: x.recipientDoc, data: { guia: 52000000 + k, codigo: 'TUL', ose_id: 9200 + k, clave: body.securityCode } }; } // todavía en origen: no se mueve
      return { index: i, success: true, recipientDoc: x.recipientDoc, data: { guia: 50000000 + i, codigo: 'BKX' + i, ose_id: 900 + i, clave: body.securityCode } };
    }) });
    if (p === 'shpro/account/pending-shipments') return req.method === 'DELETE' ? json(200, { success: true }) : json(200, { success: true, data: { guias: [...(globalThis.__pend || []).map((guia) => ({ guia })), ...(globalThis.__pendObj || [])] } });
    if (p === 'shpro/account/tracking-list') {
      // Guía hecha a mano en el mostrador (no está en ningún pedido): la clienta del DNI 43339966
      const d = new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 19).replace('T', ' ');
      return json(200, { success: true, data: { items: globalThis.__mostrador ? [{ id: 777001, serviceOrderIdEmpresarial: 777001, guideNumber: '108700001', code: 'TT11', shippingDate: d, destination: { name: 'Puno Av Costanera' }, receiver: { name: 'Mostrador', document: '43339966', phone: '919993366' } }] : [], meta: { last_page: 1 } } });
    }
    if (p === 'shpro/track/voucher') {
      if (!url.searchParams.get('instanceId') || url.searchParams.get('format') !== 'jpg') return json(400, { error: 'faltan datos' });
      res.writeHead(200, { 'content-type': 'image/jpeg' });
      return res.end(IMG);
    }
    if (p === 'shpro/track' || p === 'shpro/track/batch') {
      const one = (x) => {
        if (!/^\d{8,12}$/.test(String(x.orderNumber)) || String(x.orderCode).length !== 4) return { orderNumber: x.orderNumber, success: false, error: 'orderCode debe tener 4 caracteres' };
        const llego = x.orderNumber === '20000001';
        return { orderNumber: x.orderNumber, orderCode: x.orderCode, source: 'public', detailLevel: 'basic', search: { success: true }, statuses: { success: true, message: llego ? 'En destino' : 'En tránsito', data: { registrado: { fecha: '2026-10-30 19:29:17' }, origen: { fecha: '2026-10-30 19:29:17' }, transito: { fecha: '2026-10-31 10:24:35', completo: llego }, destino: llego ? { fecha: '2026-10-31 12:27:43' } : null, reparto: null, entregado: null, demora: null } } };
      };
      if (p === 'shpro/track') return json(200, one(body));
      return json(200, (body.orders || []).map(one));
    }
    if (p.startsWith('shpro/account/dni/')) {
      if (!url.searchParams.get('instanceId')) return json(400, { error: 'falta instanceId' });
      return p.endsWith('/43330009') ? json(200, { success: true, data: { nombres: 'ROSA ELENA', apellidoPaterno: 'QUISPE', apellidoMaterno: 'MAMANI' } }) : json(404, { success: false, message: 'DNI no encontrado' });
    }
    if (p === 'shpro/shipments/pickup-code') return json(200, { success: true, tipo: 'cambio_clave', guia: body?.guia, message: 'Clave de recojo actualizada', resultado: {} });
    if (p === 'shpro/shipments/self-management') return json(200, { success: true, challengeId: 'ch-1', expiresAt: 'x', tipo: body?.tipo, guia: body?.guia, canal: body?.canal || 'sms', mensaje: 'Código enviado' });
    if (p === 'shpro/shipments/self-management/confirm') return body?.clave === '123456' ? json(200, { success: true, tipo: 'cambiar_contacto', guia: '1', message: 'ok', resultado: {} }) : json(400, { success: false, message: 'Código incorrecto' });
    if (p === 'shpro/account/register') return json(200, { success: true, data: { guia: 51000000, codigo: 'UN1', ose_id: 990, precio: 8 } });
    return json(404, { error: 'no existe' });
  }
  if (p.startsWith('shalom/')) {
    // «Shalom API Peru» falso
    if (req.headers['x-api-key'] !== 'sh-test-key') return json(401, { error: 'API key inválida' });
    if (p === 'shalom/v1/agencies') {
      // Formato real: { items: [...] } y ?page=N (100 por página)
      const all = [
        { id: 1, nombre: 'PUNO / PUNO / PUNO / PUNO CENTRO', lugar_over: 'PUNO CENTRO', departamento: 'PUNO', provincia: 'PUNO', direccion: 'Jr. Lima 123', habilitado: true, latitud: '-15.8400', longitud: '-70.0230', horario: { hora_atencion: 'LUNES A SÁBADO 8 AM A 8 PM' } },
        { id: 2, nombre: 'PUNO / SAN ROMÁN / JULIACA / JULIACA TERMINAL', lugar_over: 'JULIACA TERMINAL', departamento: 'PUNO', provincia: 'SAN ROMÁN', direccion: 'Av. Circunvalación 45', habilitado: true, latitud: '-15.4960', longitud: '-70.1330' },
        { id: 3, nombre: 'AREQUIPA / AREQUIPA / CAYMA / AREQUIPA CAYMA', lugar_over: 'AREQUIPA CAYMA', departamento: 'AREQUIPA', provincia: 'AREQUIPA', direccion: 'Av. Ejército 900', habilitado: false },
        { id: 4, nombre: 'LIMA / LIMA / MIRAFLORES / AV LARCO', lugar_over: 'AV LARCO', departamento: 'LIMA', provincia: 'LIMA', direccion: 'Av. Larco 100', habilitado: true },
        { id: 5, nombre: 'LIMA / LIMA / ANCON / ANCON CENTRO', lugar_over: 'ANCON CENTRO', departamento: 'LIMA', provincia: 'LIMA', direccion: 'Jr. Ancón 5', habilitado: true },
        { id: 6, nombre: 'LIMA / LIMA / ATE-VITARTE / HUAYCAN', lugar_over: 'HUAYCAN', departamento: 'LIMA', provincia: 'LIMA', direccion: 'Av. J. C. Mariátegui 10', habilitado: true },
        // Cusco: departamento, provincia y distrito se llaman igual; Quillabamba es un pueblo (distrito Santa Ana)
        { id: 7, nombre: 'CUSCO / CUSCO / CUSCO / TICA TICA', lugar_over: 'TICA TICA', departamento: 'CUSCO', provincia: 'CUSCO', direccion: 'Av. Tica Tica 1', habilitado: true },
        { id: 8, nombre: 'CUSCO / CUSCO / SANTIAGO / SANTIAGO CENTRO', lugar_over: 'SANTIAGO CENTRO', departamento: 'CUSCO', provincia: 'CUSCO', direccion: 'Av. Antonio Lorena 2', habilitado: true },
        { id: 9, nombre: 'CUSCO / CUSCO / WANCHAQ / WANCHAQ', lugar_over: 'WANCHAQ', departamento: 'CUSCO', provincia: 'CUSCO', direccion: 'Av. Garcilaso 3', habilitado: true },
        { id: 10, nombre: 'CUSCO / LA CONVENCION / SANTA ANA / QUILLABAMBA', lugar_over: 'QUILLABAMBA', departamento: 'CUSCO', provincia: 'LA CONVENCION', direccion: 'Jr. Libertad 4', habilitado: true },
        // San Martín: «SAN MARTIN BELLAVISTA» no debe ganarle al distrito Tarapoto (pasó con una clienta real)
        { id: 11, nombre: 'SAN MARTIN / SAN MARTIN / TARAPOTO / JR. TAHUANTINSUYO', lugar_over: 'JR. TAHUANTINSUYO', departamento: 'SAN MARTIN', provincia: 'SAN MARTIN', direccion: 'Jr. Tahuantinsuyo 158', habilitado: true },
        { id: 12, nombre: 'SAN MARTIN / BELLAVISTA / BELLAVISTA / SAN MARTIN BELLAVISTA', lugar_over: 'SAN MARTIN BELLAVISTA', departamento: 'SAN MARTIN', provincia: 'BELLAVISTA', direccion: 'Jr. Bellavista 1', habilitado: true },
        // Cajamarca (caso real 14 dic): «Shalom av independencia barrio Santa Elena» = la agencia «Co» de Av. Independencia, no «Barrio San José»
        { id: 13, nombre: 'CAJAMARCA / CAJAMARCA / CAJAMARCA / CAJAMARCA CO', lugar_over: 'CAJAMARCA CO', departamento: 'CAJAMARCA', provincia: 'CAJAMARCA', direccion: 'Av. Independencia N° 787 Barrio Santa Elena', habilitado: true },
        { id: 14, nombre: 'CAJAMARCA / CAJAMARCA / CAJAMARCA / BARRIO SAN JOSE', lugar_over: 'BARRIO SAN JOSE', departamento: 'CAJAMARCA', provincia: 'CAJAMARCA', direccion: 'Jr. Chanchamayo N° 1162 - Barrio San José', habilitado: true },
        { id: 15, nombre: 'CAJAMARCA / CAJAMARCA / CAJAMARCA / BARRIO SAN MARTIN', lugar_over: 'BARRIO SAN MARTIN', departamento: 'CAJAMARCA', provincia: 'CAJAMARCA', direccion: 'Jr. San Martín 200 - Barrio San Martín', habilitado: true },
        // Ucayali (19 dic): las agencias de Pucallpa figuran como Coronel Portillo / Callería y Yarinacocha, sin «Pucallpa»
        { id: 16, nombre: 'UCAYALI / CORONEL PORTILLO / CALLERIA / JR. TACNA', lugar_over: 'JR. TACNA', departamento: 'UCAYALI', provincia: 'CORONEL PORTILLO', direccion: 'Jr. Tacna 500', habilitado: true },
        { id: 17, nombre: 'UCAYALI / CORONEL PORTILLO / YARINACOCHA / AV. YARINACOCHA', lugar_over: 'AV. YARINACOCHA', departamento: 'UCAYALI', provincia: 'CORONEL PORTILLO', direccion: 'Av. Yarinacocha 800', habilitado: true },
        // La Libertad: 12 agencias en 3 provincias (más de 10 → primero se pregunta la provincia)
        ...Array.from({ length: 12 }, (_, i) => {
          const [prov, dist] = i < 8 ? ['TRUJILLO', i < 5 ? 'TRUJILLO' : 'VICTOR LARCO'] : i < 11 ? ['PACASMAYO', 'PACASMAYO'] : ['CHEPEN', 'CHEPEN'];
          return { id: 100 + i, nombre: `LA LIBERTAD / ${prov} / ${dist} / AGENCIA ${i}`, lugar_over: `AGENCIA ${i}`, departamento: 'LA LIBERTAD', provincia: prov, direccion: `Calle ${i}`, habilitado: true };
        }),
      ];
      const page = Number(url.searchParams.get('page') || 1);
      return json(200, { items: page === 1 ? all.slice(0, 2) : page === 2 ? all.slice(2) : [] });
    }
    if (p === 'shalom/v1/tracking') {
      // Formato real (5 nov): ?numero=&codigo= → { detailed, status: { registrado, origen, transito, demora, destino, entregado, reparto } }
      const num = url.searchParams.get('numero'), cod = url.searchParams.get('codigo');
      if (!num || !cod) return json(400, { error: { code: 'bad_request', message: 'debe enviar numero+codigo, u ose_id' } });
      const llego = num === '20000001';
      return json(200, { detailed: false, status: { registrado: { fecha: '2026-10-30 19:29:17' }, origen: { fecha: '2026-10-30 19:29:17' }, transito: { fecha: '2026-10-31 10:24:35', completo: true }, demora: null, destino: llego ? { fecha: '2026-10-31 12:27:43', completo: true } : null, entregado: null, reparto: null }, degraded_reason: 'sin_credenciales' });
    }
    return json(404, { error: 'ruta no existe' });
  }
  if (p === '111222333444555/events') {
    // Meta: API de conversiones del píxel de la web
    const b = JSON.parse(raw.toString() || '{}');
    if (b.access_token !== 'px-token') return json(400, { error: { message: 'token' } });
    return json(200, { events_received: b.data?.length || 0 });
  }
  if (p === 'tiktok/event/track/') {
    if (req.headers['access-token'] !== 'tt-token') return json(200, { code: 40001, message: 'token' });
    return json(200, { code: 0, message: 'OK' });
  }
  if (p === 'v1/audio/transcriptions') {
    // OpenAI falso: pasa la nota de voz a texto
    if (auth !== 'Bearer oa-test-key') return json(401, { error: { message: 'bad key' } });
    if (!String(req.headers['content-type'] || '').includes('multipart/form-data') || !raw.includes(Buffer.from('gpt-4o-mini-transcribe'))) return json(400, { error: { message: 'falta archivo o modelo' } });
    return json(200, { text: 'Hola, soy talla M y quiero el negro para Los Olivos' });
  }
  if (p === 'oauth/access_token') {
    // Registro insertado: el código de la ventana de Meta se cambia por el token de la tienda
    if (url.searchParams.get('client_id') !== 'APP123' || url.searchParams.get('client_secret') !== SECRET) return json(400, { error: { message: 'bad app' } });
    // Código que Meta solo acepta con el mismo redirect_uri de la ventana (la raíz del dominio)
    if (url.searchParams.get('code') === 'es-code-redirect00') {
      const ru = url.searchParams.get('redirect_uri');
      if (!ru || !/^http:\/\/(localhost|127\.0\.0\.1):\d+\/$/.test(ru)) return json(400, { error: { code: 100, error_subcode: 36008, message: 'Error validating verification code. Please make sure your redirect_uri is identical to the one you used in the OAuth dialog request' } });
      return json(200, { access_token: 'es-token-1', token_type: 'bearer' });
    }
    if (url.searchParams.get('code') !== 'es-code-1234567890') return json(400, { error: { message: 'This authorization code has expired' } });
    return json(200, { access_token: 'es-token-1', token_type: 'bearer' });
  }
  if (auth === 'Bearer es-token-1') {
    if (req.method === 'POST' && p === '770000000001/subscribed_apps') return json(200, { success: true });
    if (req.method === 'POST' && p === '880000000001/register') return json(200, { success: /^\d{6}$/.test(body?.pin || '') });
    if (req.method === 'POST' && p === '880000000001/smb_app_data') return json(200, { messaging_product: 'whatsapp', request_id: 'REQ-' + body?.sync_type });
    if (req.method === 'GET' && p === '880000000001') return json(200, { display_phone_number: '+51 955 000 001', verified_name: 'Tienda Alumna', quality_rating: 'GREEN', id: '880000000001' });
    if (req.method === 'POST' && p === '770000000001/dataset') return json(200, { id: 'DS880' });
    if (req.method === 'GET' && p === 'debug_token') return json(200, { data: { app_id: 'APP123', expires_at: Math.floor(Date.now() / 1000) + 60 * 86400 } });
    return json(404, { error: { code: 100, message: 'Unknown path ' + p } });
  }
  if (auth !== 'Bearer test-token') return json(401, { error: { code: 190, message: 'Invalid OAuth access token' } });
  if (req.method === 'POST' && p === `${WABA_ID}/dataset`) return json(200, { id: 'DS777' });
  if (req.method === 'POST' && p === 'DS777/events') return json(200, { events_received: body?.data?.length || 0 });
  if (req.method === 'POST' && p === 'APP123/uploads') return json(200, { id: 'upload:abc123' });
  if (req.method === 'GET' && p === `${PHONE_ID}/whatsapp_business_profile`) return json(200, { data: [{ about: 'Hola', vertical: 'APPAREL', websites: ['https://instagram.com/x'], messaging_product: 'whatsapp' }] });
  if (req.method === 'POST' && p === `${PHONE_ID}/whatsapp_business_profile`) return json(200, { success: true });
  if (req.method === 'POST' && p === `${WABA_ID}/message_templates`) return json(200, { id: 'tpl_' + ++seq, status: 'PENDING', category: body.category });
  if (req.method === 'GET' && p === `${WABA_ID}/message_templates` && !url.searchParams.get('name')) {
    return json(200, { data: [
      { name: 'reactivar_clientas', status: 'APPROVED', category: 'MARKETING', language: 'es', components: [{ type: 'HEADER', format: 'IMAGE' }, { type: 'BODY', text: 'Hola {{1}} 👋 volvió el color {{2}}. ¿Te lo separo?', example: { body_text: [['María', 'vino']] } }, { type: 'BUTTONS', buttons: [{ type: 'QUICK_REPLY', text: 'Sí, quiero' }] }] },
      { name: 'en_revision', status: 'PENDING', category: 'UTILITY', language: 'es', components: [{ type: 'BODY', text: 'Tu pedido va en camino.' }] },
    ] });
  }
  if (req.method === 'DELETE' && p === `${WABA_ID}/message_templates`) return json(200, { success: true });
  if (req.method === 'GET' && p === `${WABA_ID}/message_templates`) return json(200, { data: [{ name: url.searchParams.get('name'), status: 'APPROVED', language: 'es' }] });
  if (p.startsWith('file/')) {
    res.writeHead(200, { 'content-type': 'image/jpeg' });
    const yp = p.match(/YAPE([\d.]+)_(\w+)/); // captura falsa de Yape con monto y número de operación
    return res.end(p.includes('PRENDA') ? Buffer.concat([IMG, Buffer.from('PRENDA')]) : yp ? Buffer.concat([IMG, Buffer.from(` MONTO:${yp[1]} OP:${yp[2]} `)]) : IMG);
  }
  if (req.method === 'GET' && p === PHONE_ID) return json(200, { display_phone_number: '+51 924 000 111', verified_name: 'Porte Perú', quality_rating: 'GREEN', name_status: 'APPROVED', new_name_status: 'APPROVED', new_display_name: 'Porte', id: PHONE_ID });
  if (req.method === 'POST' && p === `${WABA_ID}/subscribed_apps`) return json(200, { success: true });
  if (req.method === 'POST' && p.endsWith('/subscribed_apps')) return json(400, { error: { code: 100, message: 'Unsupported post request. Object does not exist' } });
  if (req.method === 'GET' && p === 'debug_token') return json(200, { data: { app_id: 'APP123', granular_scopes: [{ scope: 'whatsapp_business_management', target_ids: ['555', WABA_ID] }] } });
  if (req.method === 'GET' && p === '555/phone_numbers') return json(200, { data: [{ id: '777' }] });
  if (req.method === 'GET' && p === `${WABA_ID}/phone_numbers`) return json(200, { data: [{ id: PHONE_ID }] });
  if (req.method === 'POST' && p === `${PHONE_ID}/register`) return json(200, { success: body?.pin === '123456' });
  if (req.method === 'POST' && p === `${PHONE_ID}/media`) return json(200, { id: 'up_media_' + ++seq });
  if (req.method === 'POST' && p === `${PHONE_ID}/messages`) {
    if (body.status === 'read') return json(200, { success: true });
    if (body.to === '51900000000') return json(400, { error: { code: 131047, message: 'Re-engagement message' } });
    if (globalThis.__fListo != null && globalThis.__fListo < 3 && /PEDIDO LISTO/.test(body.text?.body || '')) { globalThis.__fListo++; return json(400, { error: { code: 131000, message: 'Something went wrong' } }); }
    if (/falla de meta/.test(body.text?.body || '') && !globalThis.__f131) { globalThis.__f131 = 1; return json(400, { error: { code: 131000, message: 'Something went wrong' } }); }
    return json(200, { messaging_product: 'whatsapp', messages: [{ id: 'wamid.OUT' + ++seq }] });
  }
  if (req.method === 'GET' && p.startsWith('MEDIA_')) return json(200, { url: `http://127.0.0.1:${META_PORT}/file/${p}`, mime_type: 'image/jpeg', file_size: IMG.length, id: p });
  json(404, { error: { code: 100, message: 'Unknown path ' + p } });
});

/* ---------- Ayudantes ---------- */
let cookie = '';
async function call(method, p, data, { raw, headers = {}, keepCookie = true, form } = {}) {
  const h = { 'x-crm': '1', ...headers };
  if (cookie && keepCookie) h.cookie = cookie;
  let b;
  if (form) b = form;
  else if (data !== undefined) { h['content-type'] = 'application/json'; b = JSON.stringify(data); }
  const res = await fetch(BASE + p, { method, headers: h, body: b, signal: AbortSignal.timeout(15000) });
  const sc = res.headers.get('set-cookie');
  if (sc && keepCookie) cookie = sc.split(';')[0];
  if (raw) return res;
  const j = await res.json().catch(() => ({}));
  return { status: res.status, ...j };
}
function sign(bodyStr, secret = SECRET) {
  return 'sha256=' + crypto.createHmac('sha256', secret).update(bodyStr).digest('hex');
}
async function hook(value, field = 'messages', secret) {
  const payload = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: WABA_ID, changes: [{ field, value }] }] });
  const res = await fetch(BASE + '/webhook', { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': sign(payload, secret) }, body: payload });
  return res.status;
}
const md = (extra = {}) => ({ messaging_product: 'whatsapp', metadata: { display_phone_number: '51924000111', phone_number_id: PHONE_ID }, ...extra });
const ts = () => String(Math.floor(Date.now() / 1000));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
async function step(name, fn) {
  try { await fn(); passed++; console.log('  ✓', name); }
  catch (e) { console.log('  ✗', name); throw e; }
}

/* ---------- Arranque ---------- */
const persist = fs.mkdtempSync(path.join(os.tmpdir(), 'scrm-'));
await new Promise((r) => meta.listen(META_PORT, '127.0.0.1', r));
const VARS = {
  GRAPH_API: `http://127.0.0.1:${META_PORT}`, ANTHROPIC_API: `http://127.0.0.1:${META_PORT}`, TEST_MODE: '1',
  WA_TOKEN: 'test-token', WA_VERIFY_TOKEN: 'verifica123', META_APP_SECRET: SECRET, SETUP_CODE: 'inicio-prueba', ANTHROPIC_API_KEY: 'ia-test-key', SHOPIFY_SECRET: 'shp-secret',
  OPENAI_API: `http://127.0.0.1:${META_PORT}`, OPENAI_API_KEY: 'oa-test-key', META_APP_ID: 'APP123', META_ES_CONFIG: 'CFG1',
  SHALOM_API_BASE: `http://127.0.0.1:${META_PORT}/shalom`, SHALOM_PRO_BASE: `http://127.0.0.1:${META_PORT}/shpro`, FACTILIZA_BASE: `http://127.0.0.1:${META_PORT}/factiliza`, FACTILIZA_TOKEN: 'fact-test', SHALOM_API_KEY: 'sh-test-key', OLVA_URL: `http://127.0.0.1:${META_PORT}/olva/stores`, OLVA_TRACK_URL: `http://127.0.0.1:${META_PORT}/olvatrack/`,
  META_PIXEL_TOKEN: 'px-token', TIKTOK_EVENTS_TOKEN: 'tt-token', TIKTOK_API: `http://127.0.0.1:${META_PORT}/tiktok`,
};
const wd = spawn('npx', ['wrangler', 'dev', '--local', '--port', String(PORT), '--persist-to', persist, ...Object.entries(VARS).flatMap(([k, v]) => ['--var', `${k}:${v}`]), '--show-interactive-dev-session=false'], { stdio: ['ignore', 'pipe', 'pipe'], detached: true, env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
let log = '';
wd.stdout.on('data', (d) => (log += d));
wd.stderr.on('data', (d) => (log += d));
for (let i = 0; i < 60; i++) {
  try { if ((await fetch(BASE + '/api/state')).ok) break; } catch {}
  await wait(500);
}

try {
  console.log('Cuenta y sesión');
  await step('pide configuración inicial', async () => {
    const s = await call('GET', '/api/state');
    assert.equal(s.setup, true);
  });
  await step('rechaza clave de inicio incorrecta', async () => {
    const r = await call('POST', '/api/setup', { code: 'mal', email: 'jordan@test.pe', password: '12345678', name: 'Jordan', company: 'Porte Perú' });
    assert.equal(r.status, 403);
  });
  await step('rechaza POST sin encabezado x-crm', async () => {
    const r = await fetch(BASE + '/api/setup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(r.status, 403);
  });
  await step('crea dueño + empresa', async () => {
    const r = await call('POST', '/api/setup', { code: 'inicio-prueba', email: 'Jordan@Test.pe', password: 'clave-segura-1', name: 'Jordan', company: 'Porte Perú' });
    assert.equal(r.status, 200, JSON.stringify(r));
    assert.equal(r.user.email, 'jordan@test.pe');
    assert.equal(r.companies[0].role, 'dueno');
  });
  await step('setup no se puede repetir', async () => {
    const r = await call('POST', '/api/setup', { code: 'inicio-prueba', email: 'x@test.pe', password: '12345678' }, { keepCookie: false });
    assert.equal(r.status, 409);
  });
  await step('logout y login', async () => {
    await call('POST', '/api/logout');
    cookie = '';
    assert.equal((await call('GET', '/api/me')).status, 401);
    assert.equal((await call('POST', '/api/login', { email: 'jordan@test.pe', password: 'mala' })).status, 401);
    const r = await call('POST', '/api/login', { email: 'JORDAN@test.pe', password: 'clave-segura-1' });
    assert.equal(r.status, 200);
  });

  console.log('Tiendas');
  let store, store2;
  await step('crea tienda con etiquetas por defecto', async () => {
    const me = await call('GET', '/api/me');
    const r = await call('POST', `/api/companies/${me.companies[0].id}/stores`, { name: 'Pantalón de rayas', color: '#2D5BA8', phone_number_id: PHONE_ID, waba_id: WABA_ID });
    assert.equal(r.status, 200, JSON.stringify(r));
    store = r.stores.find((s) => s.id === r.store_id);
    assert.equal(store.status, 'pendiente');
    const l = await call('GET', `/api/stores/${store.id}/labels`);
    assert.equal(l.labels.length, 13);
    const r2 = await call('POST', `/api/companies/${me.companies[0].id}/stores`, { name: 'Leggings cargo' });
    store2 = r2.stores.find((s) => s.id === r2.store_id);
  });
  await step('no deja repetir el mismo número', async () => {
    const me = await call('GET', '/api/me');
    const r = await call('POST', `/api/companies/${me.companies[0].id}/stores`, { name: 'Otra', phone_number_id: PHONE_ID });
    assert.equal(r.status, 409);
  });
  await step('no deja enviar si la tienda no está conectada', async () => {
    await hook(md({ contacts: [{ profile: { name: 'Antes' }, wa_id: '51922222222' }], messages: [{ from: '51922222222', id: 'wamid.PRE', timestamp: ts(), type: 'text', text: { body: 'hola' } }] }));
    const pre = (await call('GET', `/api/stores/${store.id}/chats`)).chats.find((c) => c.wa_id === '51922222222');
    const r = await call('POST', `/api/chats/${pre.id}/messages`, { text: 'hola' });
    assert.equal(r.status, 409);
    assert.match(r.error, /no está conectado/);
  });
  await step('no deja guardar dos identificadores iguales', async () => {
    const r = await call('PATCH', `/api/stores/${store.id}`, { phone_number_id: PHONE_ID, waba_id: PHONE_ID });
    assert.equal(r.status, 400);
  });
  await step('conecta con la cuenta equivocada: la encuentra sola', async () => {
    await call('PATCH', `/api/stores/${store.id}`, { phone_number_id: PHONE_ID, waba_id: '123456' });
    const r = await call('POST', `/api/stores/${store.id}/connect`);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.stores.find((x) => x.id === store.id).waba_id, WABA_ID);
  });
  await step('conecta el número (prueba token + suscribe la app)', async () => {
    const r = await call('POST', `/api/stores/${store.id}/connect`);
    assert.equal(r.ok, true, JSON.stringify(r));
    const s = r.stores.find((x) => x.id === store.id);
    assert.equal(s.status, 'activo');
    assert.equal(s.verified_name, 'Porte Perú');
    assert.ok(calls.some((c) => c.path === `${WABA_ID}/subscribed_apps`));
  });
  await step('activar número con PIN de 6 dígitos', async () => {
    assert.equal((await call('POST', `/api/stores/${store.id}/register`, { pin: '12' })).status, 400);
    const r = await call('POST', `/api/stores/${store.id}/register`, { pin: '123456' });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.ok(calls.some((c) => c.path === `${PHONE_ID}/register` && c.body?.messaging_product === 'whatsapp'));
  });
  await step('nombre visible: Meta aprobó uno nuevo → se activa con el PIN', async () => {
    const n = await call('GET', `/api/stores/${store.id}/nombre`);
    assert.equal(n.ok, true, JSON.stringify(n));
    assert.equal(n.actual, 'Porte Perú');
    assert.equal(n.nuevo, 'Porte');
    assert.equal(n.activar, true);
    assert.equal(n.calidad, 'Alta');
    assert.equal((await call('POST', `/api/stores/${store.id}/nombre/activar`, { pin: '12' })).status, 400);
    const antes = calls.filter((c) => c.path === `${PHONE_ID}/register`).length;
    const r = await call('POST', `/api/stores/${store.id}/nombre/activar`, { pin: '123 456' });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(calls.filter((c) => c.path === `${PHONE_ID}/register`).length, antes + 1);
  });
  await step('salud muestra URL del webhook y secretos', async () => {
    const h = await call('GET', `/api/stores/${store.id}/health`);
    assert.equal(h.webhook_url, `${BASE}/webhook`);
    assert.equal(h.secrets.WA_TOKEN, true);
    assert.equal(h.secrets.META_APP_SECRET, true);
  });

  console.log('Webhook');
  await step('verificación de Meta', async () => {
    const ok = await fetch(`${BASE}/webhook?hub.mode=subscribe&hub.verify_token=verifica123&hub.challenge=777`);
    assert.equal(await ok.text(), '777');
    const bad = await fetch(`${BASE}/webhook?hub.mode=subscribe&hub.verify_token=nop&hub.challenge=777`);
    assert.equal(bad.status, 403);
  });
  await step('rechaza firma falsa', async () => {
    assert.equal(await hook(md({ messages: [] }), 'messages', 'otro-secreto'), 401);
  });
  let chatId;
  await step('mensaje de texto desde anuncio crea el chat', async () => {
    const st = await hook(md({
      contacts: [{ profile: { name: 'María López' }, wa_id: '51987654321' }],
      messages: [{ from: '51987654321', id: 'wamid.IN1', timestamp: ts(), type: 'text', text: { body: 'Hola, quiero info del pantalón' },
        referral: { source_url: 'https://fb.me/x', source_id: '120210000000001', source_type: 'ad', headline: 'Pantalón formal stretch', body: 'Envío gratis', ctwa_clid: 'clid123' } }],
    }));
    assert.equal(st, 200);
    const r = await call('GET', `/api/stores/${store.id}/chats`);
    assert.equal(r.chats.length, 2);
    const c = r.chats.find((x) => x.wa_id === '51987654321');
    chatId = c.id;
    assert.equal(c.profile_name, 'María López');
    assert.equal(c.unread, 1);
    assert.equal(c.ad_id, '120210000000001');
    assert.equal(c.last_preview, 'Hola, quiero info del pantalón');
  });
  await step('Meta reenvía el mismo aviso: no se duplica', async () => {
    await hook(md({ contacts: [{ profile: { name: 'María López' }, wa_id: '51987654321' }],
      messages: [{ from: '51987654321', id: 'wamid.IN1', timestamp: ts(), type: 'text', text: { body: 'Hola, quiero info del pantalón' } }] }));
    const m = await call('GET', `/api/chats/${chatId}/messages`);
    assert.equal(m.messages.length, 1);
  });
  await step('foto entrante se baja a R2 y se puede ver', async () => {
    await hook(md({ contacts: [{ profile: { name: 'María López' }, wa_id: '51987654321' }],
      messages: [{ from: '51987654321', id: 'wamid.IN2', timestamp: ts(), type: 'image', image: { id: 'MEDIA_IMG1', mime_type: 'image/jpeg', caption: 'así lo quiero' } }] }));
    let m;
    for (let i = 0; i < 20; i++) {
      m = (await call('GET', `/api/chats/${chatId}/messages`)).messages.find((x) => x.wamid === 'wamid.IN2');
      if (m.media_status === 'ok') break;
      await wait(200);
    }
    assert.equal(m.media_status, 'ok');
    assert.equal(m.body, 'así lo quiero');
    const f = await call('GET', `/api/media/${m.id}`, undefined, { raw: true });
    assert.equal(f.status, 200);
    assert.equal(f.headers.get('content-type'), 'image/jpeg');
    assert.equal(Buffer.from(await f.arrayBuffer()).length, IMG.length);
    const part = await call('GET', `/api/media/${m.id}`, undefined, { raw: true, headers: { range: 'bytes=0-9' } });
    assert.equal(part.status, 206);
    assert.equal(Buffer.from(await part.arrayBuffer()).length, 10);
  });
  await step('audio, video, ubicación y botón se guardan', async () => {
    await hook(md({ contacts: [{ profile: { name: 'María López' }, wa_id: '51987654321' }], messages: [
      { from: '51987654321', id: 'wamid.IN3', timestamp: ts(), type: 'audio', audio: { id: 'MEDIA_AUD', mime_type: 'audio/ogg; codecs=opus', voice: true } },
      { from: '51987654321', id: 'wamid.IN4', timestamp: ts(), type: 'location', location: { latitude: -12.0, longitude: -77.0, name: 'Casa', address: 'Los Olivos' } },
      { from: '51987654321', id: 'wamid.IN5', timestamp: ts(), type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'b1', title: 'Talla M' } } },
      { from: '51987654321', id: 'wamid.IN6', timestamp: ts(), type: 'unsupported', errors: [{ code: 131051 }] },
    ] }));
    const m = (await call('GET', `/api/chats/${chatId}/messages`)).messages;
    assert.equal(m.find((x) => x.wamid === 'wamid.IN4').body, 'Casa · Los Olivos');
    assert.equal(m.find((x) => x.wamid === 'wamid.IN4').extra.location.latitude, -12);
    assert.equal(m.find((x) => x.wamid === 'wamid.IN5').body, 'Talla M');
    assert.equal(m.find((x) => x.wamid === 'wamid.IN3').extra.voice, true);
    assert.equal(m.length, 6);
  });
  await step('número desconocido queda registrado para revisar', async () => {
    const payload = { messaging_product: 'whatsapp', metadata: { phone_number_id: '000', display_phone_number: '51911' }, messages: [] };
    assert.equal(await hook(payload), 200);
    const h = await call('GET', `/api/stores/${store.id}/health`);
    assert.ok(h.log.some((l) => l.kind === 'tienda_desconocida'));
  });

  console.log('Enviar');
  let outId;
  await step('falla momentánea de Meta (131000): se reintenta sola', async () => {
    const r = await call('POST', `/api/chats/${chatId}/messages`, { text: 'prueba falla de meta' });
    assert.equal(r.status, 200, JSON.stringify(r));
    assert.equal(r.message.status, 'sent');
    assert.equal(globalThis.__f131, 1);
    assert.equal(calls.filter((c) => /falla de meta/.test(c.body?.text?.body || '')).length, 2);
  });
  await step('envía texto', async () => {
    const r = await call('POST', `/api/chats/${chatId}/messages`, { text: 'Hola María 👋' });
    assert.equal(r.status, 200, JSON.stringify(r));
    assert.equal(r.message.status, 'sent');
    assert.match(r.message.wamid, /^wamid\.OUT/);
    assert.equal(r.message.user_name, 'Jordan');
    outId = r.message.wamid;
    const last = calls.filter((c) => c.path === `${PHONE_ID}/messages`).pop();
    assert.equal(last.body.to, '51987654321');
    assert.equal(last.body.text.body, 'Hola María 👋');
    const c = (await call('GET', `/api/chats/${chatId}`)).chat;
    assert.equal(c.last_dir, 'out');
    assert.ok(c.first_reply_at);
  });
  await step('eliminar un mensaje como en WhatsApp y deshacer', async () => {
    const r = await call('POST', `/api/chats/${chatId}/messages`, { text: 'Mensaje para borrar' });
    const id = r.message.id;
    const n = calls.length;
    const d = await call('DELETE', `/api/messages/${id}`);
    assert.equal(d.message.type, 'eliminado', JSON.stringify(d));
    assert.equal(d.message.body, null);
    assert.equal(d.message.extra.eliminado.por, 'Jordan');
    assert.ok(!JSON.stringify(d).includes('para borrar'), 'el texto borrado no viaja al navegador');
    assert.equal(calls.length, n, 'no se le manda nada a la clienta');
    assert.notEqual((await call('GET', `/api/chats/${chatId}`)).chat.last_preview, 'Mensaje para borrar');
    const v = await call('POST', `/api/messages/${id}/restaurar`);
    assert.equal(v.message.body, 'Mensaje para borrar');
    assert.equal(v.message.type, 'text');
    await call('DELETE', `/api/messages/${id}`);
  });
  await step('estados entregado → leído (no retrocede)', async () => {
    await hook(md({ statuses: [{ id: outId, status: 'read', timestamp: ts(), recipient_id: '51987654321' }] }));
    await hook(md({ statuses: [{ id: outId, status: 'delivered', timestamp: ts(), recipient_id: '51987654321', pricing: { billable: false, category: 'referral_conversion', type: 'free_entry_point' } }] }));
    const m = (await call('GET', `/api/chats/${chatId}/messages`)).messages.find((x) => x.wamid === outId);
    assert.equal(m.status, 'read');
  });
  await step('reacción de la clienta queda en el mensaje', async () => {
    await hook(md({ messages: [{ from: '51987654321', id: 'wamid.R1', timestamp: ts(), type: 'reaction', reaction: { message_id: outId, emoji: '❤️' } }] }));
    const m = (await call('GET', `/api/chats/${chatId}/messages`)).messages.find((x) => x.wamid === outId);
    assert.equal(m.extra.reaction, '❤️');
  });
  await step('envía foto con texto', async () => {
    const form = new FormData();
    form.append('file', new Blob([IMG], { type: 'image/jpeg' }), 'colores.jpg');
    form.append('caption', 'Colores en talla M');
    const r = await call('POST', `/api/chats/${chatId}/media`, undefined, { form });
    assert.equal(r.status, 200, JSON.stringify(r));
    assert.equal(r.message.type, 'image');
    assert.equal(r.message.status, 'sent');
    const sent = calls.filter((c) => c.path === `${PHONE_ID}/messages`).pop();
    assert.equal(sent.body.type, 'image');
    assert.match(sent.body.image.id, /^up_media_/);
    assert.equal(sent.body.image.caption, 'Colores en talla M');
    const f = await call('GET', `/api/media/${r.message.id}`, undefined, { raw: true });
    assert.equal(f.status, 200);
  });
  await step('archivo no compatible se manda como documento', async () => {
    const form = new FormData();
    form.append('file', new Blob([Buffer.from('%PDF-1.4 hola')], { type: 'application/pdf' }), 'catalogo.pdf');
    const r = await call('POST', `/api/chats/${chatId}/media`, undefined, { form });
    assert.equal(r.message.type, 'document');
    const sent = calls.filter((c) => c.path === `${PHONE_ID}/messages`).pop();
    assert.equal(sent.body.document.filename, 'catalogo.pdf');
  });
  await step('foto de más de 5 MB pide mandarla como documento', async () => {
    const form = new FormData();
    form.append('file', new Blob([Buffer.alloc(5 * 1024 * 1024 + 10)], { type: 'image/png' }), 'grande.png');
    const r = await call('POST', `/api/chats/${chatId}/media`, undefined, { form });
    assert.equal(r.status, 413);
    assert.equal(r.can_document, true);
  });
  await step('error de Meta se muestra en palabras simples y se puede reintentar', async () => {
    await hook(md({ contacts: [{ profile: { name: 'Ana' }, wa_id: '51900000000' }], messages: [{ from: '51900000000', id: 'wamid.ANA1', timestamp: ts(), type: 'text', text: { body: 'hola' } }] }));
    const list = await call('GET', `/api/stores/${store.id}/chats`);
    const ana = list.chats.find((c) => c.wa_id === '51900000000');
    const r = await call('POST', `/api/chats/${ana.id}/messages`, { text: 'Hola Ana' });
    assert.equal(r.message.status, 'failed');
    assert.match(r.message.error, /24 h/);
    const rr = await call('POST', `/api/messages/${r.message.id}/retry`);
    assert.equal(rr.message.status, 'failed');
  });
  await step('ventana de 24 h cerrada: no deja enviar', async () => {
    await hook(md({ contacts: [{ profile: { name: 'Vieja' }, wa_id: '51911111111' }], messages: [{ from: '51911111111', id: 'wamid.OLD', timestamp: String(Math.floor(Date.now() / 1000) - 26 * 3600), type: 'text', text: { body: 'hola' } }] }));
    const list = await call('GET', `/api/stores/${store.id}/chats`);
    const old = list.chats.find((c) => c.wa_id === '51911111111');
    const r = await call('POST', `/api/chats/${old.id}/messages`, { text: 'hola' });
    assert.equal(r.status, 409);
  });
  await step('primer mensaje con fecha real (no la de hoy)', async () => {
    const list = await call('GET', `/api/stores/${store.id}/chats`);
    const old = list.chats.find((c) => c.wa_id === '51911111111');
    assert.ok(Date.now() - old.created_at > 25 * 3600e3);
  });
  await step('mensaje enviado desde el celular (coexistencia) aparece', async () => {
    await hook(md({ message_echoes: [{ from: '51924000111', to: '51987654321', id: 'wamid.ECHO1', timestamp: ts(), type: 'text', text: { body: 'Te mando la guía 📦' } }] }), 'smb_message_echoes');
    const m = (await call('GET', `/api/chats/${chatId}/messages`)).messages.find((x) => x.wamid === 'wamid.ECHO1');
    assert.equal(m.sender, 'cel');
    assert.equal(m.direction, 'out');
  });

  console.log('Leído, etiquetas, sincronización');
  await step('abrir chat lo marca leído y avisa a WhatsApp', async () => {
    await hook(md({ contacts: [{ profile: { name: 'María López' }, wa_id: '51987654321' }], messages: [{ from: '51987654321', id: 'wamid.IN7', timestamp: ts(), type: 'text', text: { body: 'ok gracias' } }] }));
    const before = calls.length;
    await call('POST', `/api/chats/${chatId}/read`);
    await wait(300);
    assert.ok(calls.slice(before).some((c) => c.body?.status === 'read' && c.body?.message_id === 'wamid.IN7'));
    const c = (await call('GET', `/api/chats/${chatId}`)).chat;
    assert.equal(c.unread, 0);
  });
  await step('poner y quitar etiquetas, filtrar por etiqueta', async () => {
    const { labels } = await call('GET', `/api/stores/${store.id}/labels`);
    const lima = labels.find((l) => l.name === 'LIMA PENDIENTE');
    const urg = labels.find((l) => l.name === '🔥 URGENTE');
    await call('PUT', `/api/chats/${chatId}/labels/${lima.id}`);
    await call('PUT', `/api/chats/${chatId}/labels/${urg.id}`);
    let r = await call('GET', `/api/stores/${store.id}/chats?labels=${lima.id},${urg.id}`);
    assert.deepEqual(r.chats.map((c) => c.id), [chatId]);
    await call('DELETE', `/api/chats/${chatId}/labels/${urg.id}`);
    r = await call('GET', `/api/stores/${store.id}/chats?labels=${lima.id},${urg.id}`);
    assert.equal(r.chats.length, 0);
    r = await call('GET', `/api/stores/${store.id}/chats?labels=${lima.id}`);
    assert.equal(r.chats.length, 1);
    assert.deepEqual(r.chats[0].labels, [lima.id]);
    // Al comprar (COMPRÓ / ✅ PROVINCIA) se quita YAPE PENDIENTE sola
    const yape = labels.find((l) => l.name === 'YAPE PENDIENTE');
    const compro = labels.find((l) => l.name === 'COMPRÓ');
    await call('PUT', `/api/chats/${chatId}/labels/${yape.id}`);
    await call('PUT', `/api/chats/${chatId}/labels/${compro.id}`);
    let lb = (await call('GET', `/api/chats/${chatId}`)).chat.labels;
    assert.ok(lb.includes(compro.id) && !lb.includes(yape.id), 'COMPRÓ quita YAPE PENDIENTE');
    await call('DELETE', `/api/chats/${chatId}/labels/${compro.id}`);
    // Quién está por agendar (etiqueta automática)
    const { pendienteDe } = await import('../src/bot.js');
    const st0 = { order_cfg: '{}' };
    assert.equal(pendienteDe(st0, { destino: 'Lima', distrito: 'San Juan de Lurigancho' }, ''), 'LIMA PENDIENTE');
    assert.equal(pendienteDe(st0, { destino: 'Los Olivos' }, ''), 'LIMA PENDIENTE');
    assert.equal(pendienteDe(st0, { destino: 'Arequipa', distrito: 'Miraflores' }, ''), null, 'Miraflores de Arequipa no es Lima');
    assert.equal(pendienteDe(st0, { destino: 'Lima', distrito: 'Lurín' }, ''), null, 'sin cobertura va por Shalom');
    assert.equal(pendienteDe(st0, { destino: 'Lima' }, ''), null, 'falta el distrito');
    assert.equal(pendienteDe(st0, {}, 'Shalom: 🚚📦\n➡️ Sede: X\nPedido: Leggings\nMonto restante: S/179'), 'YAPE PENDIENTE');
    assert.equal(pendienteDe(st0, {}, 'Envío para: Lima 📦\n➡️ Dirección: Av. 1\nPedido: Leggings'), 'LIMA PENDIENTE');
    assert.equal(pendienteDe(st0, {}, 'Envío para: Lima - Los Olivos 📦\n➡️ Dirección: Av. 1\nPedido: Leggings'), 'LIMA PENDIENTE');
    {
      const { formText, varsFromForm: vff } = await import('../src/orders.js');
      const ft = formText({ modo: 'lima', distrito: 'Los Olivos', direccion: 'Av. 1', nombre: 'Ana', items: [], total: 89 }, { producto: 'Jumper' });
      assert.match(ft, /^Envío para: Lima - Los Olivos 📦/);
      const fo = formText({ modo: 'agencia', courier: 'olva', sede: 'Olva Trujillo Centro', nombre: 'Ana', items: [], total: 89, adelanto: 30 }, { producto: 'Jumper' });
      assert.match(fo, /^Olva: Olva Trujillo Centro 🚚📦/);
      assert.equal(vff('Shalom: Piura Centro 🚚📦\n➡️ Nombre: Ana\nPedido: X ✨\n✅ Cantidad: 1').sede_shalom, 'Piura Centro');
      assert.equal(vff('Shalom: [sede elegida] 🚚📦\n➡️ Nombre: Ana\nPedido: X ✨\n✅ Cantidad: 1').sede_shalom, undefined);
    }
  });
  await step('crear, renombrar y borrar etiqueta; las automáticas están protegidas', async () => {
    assert.equal((await call('POST', `/api/stores/${store.id}/labels`, { name: 'VIP', color: '--t-blue' })).status, 200);
    assert.equal((await call('POST', `/api/stores/${store.id}/labels`, { name: 'VIP' })).status, 409);
    const { labels } = await call('GET', `/api/stores/${store.id}/labels`);
    const vip = labels.find((l) => l.name === 'VIP');
    assert.equal((await call('PATCH', `/api/labels/${vip.id}`, { name: 'Clienta VIP' })).status, 200);
    assert.equal((await call('DELETE', `/api/labels/${vip.id}`)).status, 200);
    const auto = labels.find((l) => l.name === 'ASESOR');
    assert.equal((await call('DELETE', `/api/labels/${auto.id}`)).status, 400);
    assert.equal((await call('PATCH', `/api/labels/${auto.id}`, { name: 'otro' })).status, 400);
  });
  await step('sync: rev cambia con mensajes nuevos y cuenta no leídos', async () => {
    const s1 = await call('GET', '/api/sync');
    const r1 = s1.stores.find((s) => s.id === store.id).rev;
    await hook(md({ contacts: [{ profile: { name: 'Lucía' }, wa_id: '51955555555' }], messages: [{ from: '51955555555', id: 'wamid.L1', timestamp: ts(), type: 'text', text: { body: 'precio?' } }] }));
    const s2 = await call('GET', '/api/sync');
    const st = s2.stores.find((s) => s.id === store.id);
    assert.ok(st.rev > r1);
    assert.ok(st.unread >= 1);
    const inc = await call('GET', `/api/stores/${store.id}/chats?after=${s1.t}`);
    assert.ok(inc.chats.some((c) => c.wa_id === '51955555555'));
    const msgs = await call('GET', `/api/chats/${chatId}/messages?after=${s2.t + 5000}`);
    assert.equal(msgs.messages.length, 0);
  });
  await step('buscar por nombre y por número', async () => {
    assert.equal((await call('GET', `/api/stores/${store.id}/chats?q=lucí`)).chats.length, 1);
    assert.equal((await call('GET', `/api/stores/${store.id}/chats?q=987654`)).chats.length, 1);
    // sin tilde ni mayúsculas, y con el nombre que dejó en sus datos
    assert.equal((await call('GET', `/api/stores/${store.id}/chats?q=LUCI`)).chats.length, 1, 'sin tilde');
    // 🔎 no está en esta tienda: dice en cuál está (con y sin espacios) y no inventa
    const otraT = (await call('GET', '/api/me')).stores.find((x) => x.id !== store.id);
    if (otraT) {
      const ot = await call('GET', `/api/stores/${otraT.id}/buscar-otras?q=${encodeURIComponent('955 555 555')}`);
      assert.ok(ot.otras?.some((x) => x.acceso && x.store_id === store.id && x.chat_id), JSON.stringify(ot));
      const on = await call('GET', `/api/stores/${otraT.id}/buscar-otras?q=lucia`);
      assert.ok(on.otras?.some((x) => /luc/i.test(x.nombre)), JSON.stringify(on));
      assert.equal((await call('GET', `/api/stores/${otraT.id}/buscar-otras?q=900000999`)).otras.length, 0);
    } else console.log('   (sin segunda tienda)');
    assert.equal((await call('GET', `/api/stores/${store.id}/chats?filter=unread`)).chats.every((c) => c.unread > 0), true);
  });

  console.log('Equipo y permisos');
  const ownerCookie = cookie;
  let inviteLink;
  await step('invita a una asesora solo a una tienda', async () => {
    const me = await call('GET', '/api/me');
    const r = await call('POST', `/api/companies/${me.companies[0].id}/invites`, { email: 'jade@test.pe', role: 'asesora', all_stores: false, store_ids: [store.id] });
    assert.equal(r.status, 200, JSON.stringify(r));
    inviteLink = r.link;
    assert.match(inviteLink, /\/invitacion\//);
  });
  await step('la asesora acepta y entra', async () => {
    cookie = '';
    const token = inviteLink.split('/invitacion/')[1];
    const info = await call('GET', `/api/invites/${token}`);
    assert.equal(info.email, 'jade@test.pe');
    assert.equal(info.has_account, false);
    const r = await call('POST', `/api/invites/${token}/accept`, { name: 'Jade', password: 'jade-clave-1' });
    assert.equal(r.status, 200, JSON.stringify(r));
    assert.equal(r.stores.length, 1);
    assert.equal(r.stores[0].role, 'asesora');
    assert.equal(r.stores[0].phone_number_id, undefined, 'la asesora no ve datos técnicos');
    assert.equal((await call('GET', `/api/invites/${token}`)).status, 404, 'la invitación no se reutiliza');
  });
  await step('asesora: ve chats, envía, pone etiquetas; no configura', async () => {
    assert.equal((await call('GET', `/api/stores/${store.id}/chats`)).status, 200);
    const r = await call('POST', `/api/chats/${chatId}/messages`, { text: 'Soy Jade' });
    assert.equal(r.message.user_name, 'Jade');
    assert.equal((await call('GET', `/api/stores/${store2.id}/chats`)).status, 404);
    assert.equal((await call('GET', `/api/stores/${store.id}/health`)).status, 403);
    assert.equal((await call('POST', `/api/stores/${store.id}/labels`, { name: 'X' })).status, 403);
    assert.equal((await call('PATCH', `/api/stores/${store.id}`, { name: 'X' })).status, 403);
    const me = await call('GET', '/api/me');
    assert.equal((await call('GET', `/api/companies/${me.companies[0].id}/team`)).status, 403);
  });
  await step('despacho no ve chats', async () => {
    cookie = ownerCookie;
    const me = await call('GET', '/api/me');
    const r0 = await call('POST', `/api/companies/${me.companies[0].id}/invites`, { email: 'nicole@test.pe', role: 'despacho', all_stores: true });
    assert.equal(r0.correo, false, 'sin Resend no se manda correo, queda el enlace');
    const inv = (await call('GET', `/api/companies/${me.companies[0].id}/team`)).invites.find((i) => i.email === 'nicole@test.pe');
    const r = await call('POST', `/api/companies/${me.companies[0].id}/invites/${inv.id}/reenviar`);
    assert.ok(r.link && r.link !== r0.link, JSON.stringify(r));
    cookie = '';
    assert.equal((await call('GET', `/api/invites/${r0.link.split('/invitacion/')[1]}`)).status, 404, 'el enlace viejo ya no sirve');
    await call('POST', `/api/invites/${r.link.split('/invitacion/')[1]}/accept`, { name: 'Nicole', password: 'nicole-clave' });
    assert.equal((await call('GET', `/api/stores/${store.id}/chats`)).status, 403);
    assert.equal((await call('GET', '/api/motos')).status, 403, 'la de despacho no ve los motorizados');
  });
  await step('dueño: cambia rol, genera enlace de clave y quita del equipo', async () => {
    cookie = ownerCookie;
    const me = await call('GET', '/api/me');
    const coId = me.companies[0].id;
    const team = await call('GET', `/api/companies/${coId}/team`);
    assert.equal(team.members.length, 3);
    const jade = team.members.find((m) => m.email === 'jade@test.pe');
    assert.deepEqual(jade.store_ids, [store.id]);
    assert.equal((await call('PATCH', `/api/companies/${coId}/members/${jade.id}`, { role: 'asesora', all_stores: true })).status, 200);
    const reset = await call('POST', `/api/companies/${coId}/members/${jade.id}/reset`);
    cookie = '';
    const tok = reset.link.split('/clave/')[1];
    assert.equal((await call('GET', `/api/resets/${tok}`)).email, 'jade@test.pe');
    const rr = await call('POST', `/api/resets/${tok}`, { password: 'nueva-clave-9' });
    assert.equal(rr.stores.length, 2);
    cookie = ownerCookie;
    const nicole = team.members.find((m) => m.email === 'nicole@test.pe');
    assert.equal((await call('DELETE', `/api/companies/${coId}/members/${nicole.id}`)).status, 200);
    const owner = team.members.find((m) => m.role === 'dueno');
    assert.equal((await call('DELETE', `/api/companies/${coId}/members/${owner.id}`)).status, 400, 'no puede quedar sin dueño');
  });
  await step('dueño de tienda: maneja solo su tienda, sin empresa, equipo ni número', async () => {
    cookie = ownerCookie;
    const me = await call('GET', '/api/me');
    const coId = me.companies[0].id;
    assert.equal(me.roles.tienda, 'Dueño de tienda');
    assert.equal((await call('POST', `/api/companies/${coId}/invites`, { email: 'henry@test.pe', role: 'tienda', all_stores: true })).status, 400, 'sin «Todas las tiendas»');
    const bot0 = (await call('GET', `/api/stores/${store.id}/bot`)).settings;
    assert.equal((await call('PATCH', `/api/stores/${store.id}/bot/settings`, { ia_secret: 'ANTHROPIC_API_KEY_HENRY' })).status, 200);
    const r = await call('POST', `/api/companies/${coId}/invites`, { email: 'henry@test.pe', role: 'tienda', all_stores: true, store_ids: [store.id] });
    assert.equal(r.status, 200, JSON.stringify(r));
    cookie = '';
    const acc = await call('POST', `/api/invites/${r.link.split('/invitacion/')[1]}/accept`, { name: 'Henry', password: 'henry-clave-1' });
    assert.equal(acc.status, 200, JSON.stringify(acc));
    assert.deepEqual(acc.stores.map((s) => s.id), [store.id], 'solo ve su tienda');
    assert.equal(acc.stores[0].role, 'tienda');
    assert.equal(acc.stores[0].phone_number_id, undefined, 'no ve datos técnicos del número');
    // Lo de su tienda: sí
    assert.equal((await call('GET', `/api/stores/${store.id}/chats`)).status, 200);
    assert.equal((await call('GET', `/api/stores/${store.id}/bot`)).status, 200);
    assert.equal((await call('GET', `/api/stores/${store.id}/reporte`)).status, 200);
    assert.equal((await call('GET', `/api/stores/${store.id}/pedidos`)).status, 200);
    assert.equal((await call('GET', `/api/stores/${store.id}/pagos`)).status, 200);
    assert.equal((await call('PATCH', `/api/stores/${store.id}`, { hour12: 1 })).status, 200);
    const lab = await call('POST', `/api/stores/${store.id}/labels`, { name: 'De Henry' });
    assert.equal(lab.status, 200, JSON.stringify(lab));
    // Lo del dueño de la empresa: no
    assert.equal((await call('PATCH', `/api/stores/${store.id}`, { phone_number_id: '123456' })).status, 403);
    assert.equal((await call('GET', `/api/stores/${store.id}/health`)).status, 403);
    assert.equal((await call('POST', `/api/stores/${store.id}/connect`)).status, 403);
    assert.equal((await call('DELETE', `/api/stores/${store.id}`, { confirm: store.name })).status, 403);
    assert.equal((await call('GET', `/api/companies/${coId}/team`)).status, 403);
    assert.equal((await call('POST', `/api/companies/${coId}/invites`, { email: 'x@test.pe', role: 'asesora', all_stores: true })).status, 403);
    assert.equal((await call('GET', `/api/companies/${coId}/plan`)).status, 403);
    assert.equal((await call('GET', `/api/stores/${store2.id}/chats`)).status, 404, 'no ve otras tiendas');
    // Sí puede agregar una tienda nueva: queda asignado a ella, sin conectar el número
    const nueva = await call('POST', `/api/companies/${coId}/stores`, { name: 'Tienda de Henry', phone_number_id: '999111' });
    assert.equal(nueva.status, 200, JSON.stringify(nueva));
    assert.deepEqual(nueva.stores.map((s) => s.id).sort(), [store.id, nueva.store_id].sort(), 've su tienda y la nueva');
    assert.equal(nueva.stores.find((s) => s.id === nueva.store_id).role, 'tienda');
    assert.equal((await call('GET', `/api/stores/${nueva.store_id}/chats`)).status, 200);
    assert.equal((await call('GET', `/api/stores/${nueva.store_id}/bot`)).settings.ia_secret, 'ANTHROPIC_API_KEY_HENRY', 'la tienda nueva usa su misma IA, no la del dueño');
    // Y nunca la clave de IA del dueño de la empresa
    assert.equal((await call('GET', `/api/stores/${nueva.store_id}/bot`)).ia_ajena, true);
    assert.equal((await call('PATCH', `/api/stores/${nueva.store_id}/bot/settings`, { ia_secret: 'ANTHROPIC_API_KEY' })).status, 400, 'no puede usar la clave del dueño');
    // Su número lo conecta con su propio Facebook (Conectar con un clic), no el número que puso el dueño
    assert.equal((await call('GET', `/api/stores/${nueva.store_id}/whatsapp/signup`)).status, 200);
    assert.equal((await call('POST', `/api/stores/${store.id}/whatsapp/signup`, { code: 'x' })).status, 403, 'no reemplaza el número del dueño');
    assert.equal(nueva.stores.find((s) => s.id === store.id).numero_propio, false);
    assert.equal(nueva.stores.find((s) => s.id === store.id).tiene_numero, true);
    cookie = ownerCookie;
    const ns = (await call('GET', '/api/me')).stores.find((s) => s.id === nueva.store_id);
    assert.ok(ns && !ns.phone_number_id, 'no conectó un número');
    assert.equal((await call('DELETE', `/api/stores/${nueva.store_id}`, { confirm: 'Tienda de Henry' })).status, 200);
    await call('PATCH', `/api/stores/${store.id}/bot/settings`, { ia_secret: bot0.ia_secret || 'ANTHROPIC_API_KEY' });
    const team = await call('GET', `/api/companies/${coId}/team`);
    const henry = team.members.find((m) => m.email === 'henry@test.pe');
    assert.deepEqual(henry.store_ids, [store.id]);
    assert.equal((await call('DELETE', `/api/companies/${coId}/members/${henry.id}`)).status, 200);
  });
  await step('recuperar cuenta de administrador con la clave de inicio', async () => {
    cookie = '';
    assert.equal((await call('POST', '/api/recover', { code: 'mal', email: 'jordan@test.pe', password: 'otra-clave-123' })).status, 403);
    const r = await call('POST', '/api/recover', { code: 'inicio-prueba', email: 'jordan@test.pe', password: 'otra-clave-123' });
    assert.equal(r.status, 200);
    assert.equal((await call('GET', '/api/me', undefined, { headers: { cookie: ownerCookie }, keepCookie: false })).status, 401, 'cierra sesiones viejas');
  });
  await step('segunda empresa (Orión) separada', async () => {
    const r = await call('POST', '/api/companies', { name: 'Orión' });
    assert.equal(r.companies.length, 2);
  });
  await step('borrar tienda pide escribir su nombre', async () => {
    assert.equal((await call('DELETE', `/api/stores/${store2.id}`, { confirm: 'nop' })).status, 400);
    const r = await call('DELETE', `/api/stores/${store2.id}`, { confirm: 'leggings cargo' });
    assert.equal(r.status, 200);
    assert.ok(!r.stores.some((s) => s.id === store2.id));
  });

  console.log('Bot Suyon AI');
  const until = async (fn, ms = 12000) => {
    const t0 = Date.now();
    for (;;) {
      const v = await fn();
      if (v) return v;
      if (Date.now() - t0 > ms) throw new Error('Se acabó el tiempo esperando al bot');
      await wait(300);
    }
  };
  const msgsOf = async (id) => (await call('GET', `/api/chats/${id}/messages`)).messages;
  const chatOf = async (wa) => (await call('GET', `/api/stores/${store.id}/chats?limit=200`)).chats.find((c) => c.wa_id === wa);
  const inbound = (wa, id, text, extra = {}) => hook(md({ contacts: [{ profile: { name: 'Prueba ' + wa.slice(-3) }, wa_id: wa }], messages: [{ from: wa, id, timestamp: ts(), type: 'text', text: { body: text }, ...extra }] }));
  let flowId, botChat;
  await step('reconocer talla sin IA (frases de Botcake y números de jean)', async () => {
    const { recognize, fitWindow, parseReply } = await import('../src/bot.js');
    const { TALLAS } = await import('../src/bot-template.js');
    const cases = { 'M': 'M', 'talla m': 'M', 'Soy M': 'M', '32': 'M', 'mediano': 'M', 'uso talla 30 porfa': 'S', 'small': 'S', '26': 'XS', 'XL': 'XL', '42': 'XL', 'xxl': 'XL', 'largue': 'L', '28 o 31': 'M', 'Hola, quiero info': null, 'sí, me gusta': null, 'precio?': null, 'Kieroven esmol': 'S', 'midium': 'M' };
    for (const [t, v] of Object.entries(cases)) assert.equal(recognize(t, TALLAS), v, t);
    // Seguimiento de la IA según el paso
    const { followText, avanceDe } = await import('../src/bot.js');
    const fx = { ia_follow_text: '¿Te quedó alguna duda, bella?' };
    assert.match(followText(fx, {}), /talla/);
    assert.match(followText(fx, { talla: 'M' }), /colores/);
    assert.match(followText(fx, { talla: 'M', colores: 'Negro' }), /distrito o ciudad/);
    assert.match(followText(fx, { talla: 'M', colores: 'Negro', destino: 'Piura' }), /Nombre y apellido/);
    assert.match(followText(fx, { talla: 'L', destino: 'Huancavelica' }), /colores/, 'sin colores pregunta colores aunque ya dijo su ciudad');
    assert.match(followText(fx, { talla: 'L', colores: 'Negro', destino: 'Lima' }), /En qué distrito/);
    assert.match(followText(fx, { talla: 'L', colores: 'Negro', distrito: 'Comas' }), /Dirección/);
    assert.match(followText(fx, { talla: 'L', colores: 'Negro', distrito: 'Comas' }), /\nNombre:\nDirección:/, 'Lima: solo el nombre, sin apellido');
    assert.match(followText(fx, { talla: 'M' }, { avance: avanceDe(['Delivery GRATIS 👇\nNombre:\nCelular:\nDirección:']) }), /\nNombre:\nDirección:/);
    assert.match(followText(fx, { destino: 'Piura', nombre: 'Ana', dni: '12345678', sede_shalom: 'X' }), /adelanto/);
    assert.equal(followText({ ...fx, ia_follow_auto: 0 }, {}), fx.ia_follow_text);
    const av = avanceDe(['¡Excelente elección, preciosa! 😍 2 leggings talla M. Total con tu promo: S/149', 'Separas con S/30 😊 Compárteme estos datos, linda 👇 Nombre y apellido: DNI:']);
    assert.match(followText(fx, { talla: 'M', destino: 'Cusco' }, { avance: av }), /DNI/, 'ya eligió colores (lo dijo la IA): no vuelve a preguntar colores');
    assert.match(followText(fx, { talla: 'M' }, { avance: avanceDe(['Delivery GRATIS y pagas al recibir. Compárteme estos datos 👇 Nombre y apellido: Dirección:']) }), /Dirección/);
    assert.match(followText(fx, { talla: 'M' }, { avance: avanceDe(['¿Cuáles te gustan más?']) }), /colores/);
    const { lugarLima } = await import('../src/orders.js');
    assert.equal(lugarLima('San antoño de huaruchiri'), 'prov');
    assert.equal(lugarLima('Lima Sjl'), 'metro');
    const { storeColors, colorQty } = await import('../src/orders.js');
    const own = storeColors({ order_cfg: JSON.stringify({ colores: ['Negro', 'Rojo', 'Rosado bebé', 'Marrón'] }) });
    assert.deepEqual(own, ['Negro', 'Rojo', 'Rosado bebé', 'Marrón']);
    assert.deepEqual(colorQty('1 Rojo y 1 Marrón', own).map((x) => x.color), ['Rojo', 'Marrón'], 'con colores propios, rojo no se vuelve Vino');
    // Formularios con varias tallas (D´Loire 24 nov: pedido de 6 salía de 10)
    const { itemsFromVars, varsFromForm: vff } = await import('../src/orders.js');
    const pol = ['Blanco', 'Café claro', 'Lila', 'Negro', 'Naranja'];
    const it6 = itemsFromVars({ colores: '4 polos talla M: Blanco, Café claro, Lila, Negro; 2 polos talla S: Negro, Blanco', cantidad: '6', talla: 'M, S' }, { producto: 'Polo' }, pol);
    assert.equal(it6.reduce((a, i) => a + i.cantidad, 0), 6, 'el 4 de «4 polos talla M:» no es la cantidad de un color');
    assert.deepEqual(it6.filter((i) => i.talla === 'S').map((i) => i.color), ['Negro', 'Blanco']);
    const it3 = itemsFromVars({ colores: 'Beige y Azul noche (talla S), Negro (talla M)', cantidad: '3', talla: '2 S y 1 M' }, { producto: 'Cargo' });
    assert.deepEqual(it3.map((i) => `${i.cantidad} ${i.talla}`), ['1 S', '1 S', '1 M'], 'la talla entre paréntesis vale para los colores de antes');
    const itp = itemsFromVars({ colores: 'Negro, Negro, Azul noche', cantidad: '3', talla: 'XL, M, S' }, { producto: 'Pantalón' });
    assert.deepEqual(itp.map((i) => `${i.talla} ${i.color}`), ['XL Negro', 'M Negro', 'S Azul noche'], '«Talla: XL, M, S» va prenda por prenda con los colores');
    assert.equal(itemsFromVars({ colores: 'Negro, Lila y Blanco', cantidad: '5', talla: 'M' }, { producto: 'Polo' }, pol).reduce((a, i) => a + i.cantidad, 0), 3, 'con varios colores no se inventan prendas');
    assert.equal(vff('Pedido: Cargo ✨\n✅ Cantidad: 2\n✅ Tallas y colores:\n- Talla M: Negro\n- Talla M: Beige\n💰 Monto total: S/169').colores, 'Talla M: Negro; Talla M: Beige');
    const { formularioNoCuadra } = await import('../src/bot.js');
    const cfgP = { precios: { 1: 35, 2: 59, 3: 79, 4: 89, 6: 109 } };
    assert.match(formularioNoCuadra([{ texto: 'Pedido: Polo ✨\n✅ Cantidad: 6\n✅ Color: Negro, Rojo, Naranja, Café claro (2) y Lila, Blanco\nMonto total: S/109' }], cfgP, pol) || '', /suman 7/);
    assert.match(formularioNoCuadra([{ texto: 'Pedido: Vestido ✨\n✅ Cantidad: 4\n✅ Color: 2 Negro, 1 Vino, 1 Celeste\nMonto total: S/209' }], { precios: { 4: 219 } }) || '', /S\/219/);
    assert.equal(formularioNoCuadra([{ texto: 'Pedido: Polo ✨\n✅ Cantidad: 6\n✅ Talla: 4 L y 2 M\n✅ Color: L: Blanco, Negro, Café claro, Naranja · M: Blanco, Naranja\nMonto total: S/109' }], cfgP, pol), null);
    assert.equal(formularioNoCuadra([{ texto: 'Pedido: Polo ✨\n✅ Cantidad: 5\n✅ Color: 5 Negro\nMonto total: S/120' }], cfgP, pol), null, 'sin precio exacto en la tabla no se revisa el total');
    // Salvia 2 dic: «resto S/123» con total S/159 y adelanto S/30; «Sede: 20 (Chancay)»
    const cfgJ = { precios: { 1: 79, 2: 129, 3: 159 }, adelanto: 30 };
    assert.match(formularioNoCuadra([{ texto: 'Shalom:\nSede: Chancay Centro\nPedido: Jumper\nCantidad: 3\nColor: Verde olivo, Negro, Rosado\nMonto total: S/159\nAdelanto: S/30\nMonto restante: S/123' }], cfgJ) || '', /S\/129/);
    assert.match(formularioNoCuadra([{ texto: 'Shalom:\nSede: 20 (Chancay)\nPedido: Jumper\nCantidad: 3\nColor: Verde olivo, Negro, Rosado\nMonto total: S/159\nAdelanto: S/30\nMonto restante: S/129' }], cfgJ) || '', /no es una agencia/);
    assert.equal(formularioNoCuadra([{ texto: 'Shalom:\nSede: [sede elegida]\nPedido: Jumper\nCantidad: 3\nColor: Verde olivo, Negro, Rosado\nMonto total: S/159\nAdelanto: S/30\nMonto restante: S/129' }], cfgJ), null);
    // Adelanto en % (Jean Sirena 21 dic: 50 % del total)
    const { adelantoPara } = await import('../src/orders.js');
    const cfgPct = { precios: { 1: 99, 2: 149, 3: 189 }, adelanto: 40, adelanto_pct: 50 };
    assert.equal(adelantoPara(cfgPct, 99), 49.5);
    assert.equal(adelantoPara(cfgPct, 189), 94.5);
    assert.equal(adelantoPara(cfgJ, 159), 30, 'sin % sigue el monto fijo');
    assert.match(formularioNoCuadra([{ texto: 'Shalom:\nSede: Chancay Centro\nPedido: Jean\nCantidad: 2\nColor: Negro, Gris\nMonto total: S/149\nAdelanto: S/40\nMonto restante: S/109' }], cfgPct) || '', /S\/74\.5/);
    assert.equal(formularioNoCuadra([{ texto: 'Shalom:\nSede: Chancay Centro\nPedido: Jean\nCantidad: 2\nColor: Negro, Gris\nMonto total: S/149\nMonto restante: S/74.50' }], cfgPct), null, 'sin línea Adelanto usa el 50 %');
    const { sedeValida } = await import('../src/bot.js');
    assert.ok(!sedeValida('20 (Chancay)') && !sedeValida('30') && sedeValida('CHANCAY CENTRO — Av. Lima 1') && sedeValida('Agencia Puno Centro'));
    assert.equal(followText(fx, {}, { ropa: false }), fx.ia_follow_text);
    // «Dijo que no»: se deja de insistir (casos reales del 912)
    const { esRechazo } = await import('../src/bot.js');
    for (const t of ['No gracias', 'No deseo', 'Está fuera de mi presupuesto Gracias.', 'no me interesa', 'Por ahora no', 'ya no gracias', 'No, gracias 🙏', 'Ya no lo quiero', 'ya no quiero']) assert.ok(esRechazo(t), t);
    for (const t of ['no sé mi talla', 'No es strech?', 'no tengo wsp en el otro cel, quiero 2 en talla M', 'No', '32', 'Precio', 'no me queda claro el precio', 'No gracias, quiero solo 1 en talla M']) assert.ok(!esRechazo(t), t);
    const t = Date.UTC(2026, 10, 3, 4, 0); // 11 p. m. en Lima
    assert.equal(new Date(fitWindow(t, 8, 22) - 5 * 3600e3).getUTCHours(), 8);
    assert.equal(fitWindow(t, 8, 22), Date.UTC(2026, 10, 3, 13, 0), 'Lima: 8 a. m. = 13:00 UTC');
    assert.equal(fitWindow(Date.UTC(2026, 10, 3, 12, 0), 8, 22, 'America/Mexico_City'), Date.UTC(2026, 10, 3, 14, 0), 'México: 6 a. m. → 8 a. m.');
    assert.equal(fitWindow(Date.UTC(2026, 10, 3, 15, 0), 8, 22, 'America/Bogota'), Date.UTC(2026, 10, 3, 15, 0), 'dentro del horario no cambia');
    const { entregaDia } = await import('../src/bot.js');
    const L = (d, h) => Date.UTC(2026, 10, d, h + 5, 0); // hora de Lima → UTC
    assert.equal(entregaDia(L(3, 10), 'America/Lima'), 'HOY', 'martes 10 a. m.');
    assert.equal(entregaDia(L(3, 14), 'America/Lima'), 'MAÑANA', 'martes 2 p. m.');
    assert.equal(entregaDia(L(6, 15), 'America/Lima'), 'MAÑANA', 'viernes 3 p. m. → sábado');
    assert.equal(entregaDia(L(7, 10), 'America/Lima'), 'HOY', 'sábado 10 a. m.');
    assert.equal(entregaDia(L(7, 14), 'America/Lima'), 'el LUNES', 'sábado 2 p. m.');
    assert.equal(entregaDia(L(8, 10), 'America/Lima'), 'MAÑANA lunes', 'domingo');
    assert.equal(entregaDia(L(3, 14), 'America/Lima', { corte_h: 15 }), 'HOY', 'corte a las 3 p. m.');
    const { localDay } = await import('../src/util.js');
    assert.equal(localDay(Date.UTC(2026, 10, 3, 3, 0)), '2026-11-02', 'el día es el de Lima');
    assert.equal(parseReply('hola').valid, false, 'texto suelto no se manda');
    assert.equal(parseReply('Te paso: {"mensajes": [roto').valid, false);
    const ok = parseReply('```json\n{"mensajes":[{"texto":"Hola"},{"texto":"{\\"caso\\": 1}"}],"caso":"inventado","datos":{"talla":"M","x":{"y":1}}}\n```', ['yape_sede']);
    assert.equal(ok.valid, true);
    assert.deepEqual(ok.mensajes.map((m) => m.texto), ['Hola'], 'restos de JSON no llegan a la clienta');
    assert.equal(ok.caso, null, 'caso que no existe se ignora');
    assert.deepEqual(ok.datos, { talla: 'M' });
  });
  await step('crea el flujo «Ventas pantalón» desde la plantilla', async () => {
    await call('POST', '/api/login', { email: 'jordan@test.pe', password: 'clave-segura-1' });
    const r = await call('POST', `/api/stores/${store.id}/bot/flows`, { template: 'pantalon' });
    assert.equal(r.status, 200, JSON.stringify(r));
    flowId = r.id;
    const f = await call('GET', `/api/bot/flows/${flowId}`);
    assert.equal(f.flow.active, 0);
    assert.ok(f.flow.graph.nodes.some((n) => n.type === 'ia' && n.cases.length === 4));
    const b = await call('GET', `/api/stores/${store.id}/bot`);
    assert.equal(b.settings.bot_on, 0);
    assert.match(b.settings.ia_prompt, /\{yape\}/);
    assert.ok(!/928 576/.test(b.settings.ia_prompt), 'los datos de pago no vienen en el código');
    assert.equal(b.template_assets.length, 14);
  });
  await step('sube archivos del bot', async () => {
    for (const key of ['precios', 'colores-S']) {
      const fd = new FormData();
      fd.append('key', key);
      fd.append('file', new Blob([IMG], { type: 'image/jpeg' }), key + '.jpg');
      const r = await call('POST', `/api/stores/${store.id}/bot/assets`, undefined, { form: fd });
      assert.equal(r.status, 200, JSON.stringify(r));
    }
    const fd = new FormData();
    fd.append('key', 'mal clave');
    fd.append('file', new Blob([IMG], { type: 'image/jpeg' }), 'x.jpg');
    assert.equal((await call('POST', `/api/stores/${store.id}/bot/assets`, undefined, { form: fd })).status, 400);
  });
  await step('enciende el bot solo para el número de prueba', async () => {
    const r = await call('PATCH', `/api/stores/${store.id}/bot/settings`, { bot_on: true, audience: 'equipo', test_numbers: '911111111', ia_delay_s: 0, pay_yape: '999 111 222', pay_titular: 'Prueba Titular' });
    assert.equal(r.settings.bot_on, 1);
    assert.equal((await call('PUT', `/api/bot/flows/${flowId}`, { active: true })).flow.active, 1);
  });
  await step('número que no es de prueba: el bot no responde', async () => {
    await inbound('51955500011', 'wamid.B0', 'Hola', { referral: { source_id: '120', source_type: 'ad', ctwa_clid: 'x' } });
    await wait(1500);
    const c = await chatOf('51955500011');
    assert.equal((await msgsOf(c.id)).filter((m) => m.direction === 'out').length, 0);
  });
  await step('clienta nueva por anuncio: foto + precios + pregunta de talla, sin IA', async () => {
    await inbound('51911111111', 'wamid.B1', 'Deseo mis pantalones formales', { referral: { source_id: '120249329319630533', source_type: 'ad', ctwa_clid: 'abc' } });
    botChat = await until(async () => { const c = await chatOf('51911111111'); return c?.bot_node === 'talla' && c.bot_wait === 1 ? c : null; });
    const out = (await msgsOf(botChat.id)).filter((m) => m.direction === 'out');
    assert.deepEqual(out.map((m) => m.type), ['image', 'text', 'text']);
    assert.ok(out.every((m) => m.sender === 'bot' && m.status === 'sent'));
    assert.match(out[2].body, /Qué talla usas/);
    // la pregunta de talla va como texto, sin botones (como en su Botcake: a las clientas no les gustan los botones)
    assert.match(out[2].body, /XS, S, M, L, XL o tu talla de jean/);
    assert.ok(!out[2].extra?.opciones, 'sin botones');
    assert.ok(!calls.some((x) => x.path === `${PHONE_ID}/messages` && x.body?.to === '51911111111' && x.body?.type === 'interactive'));
    const l = await call('GET', `/api/stores/${store.id}/labels`);
    assert.ok(l.labels.some((x) => x.name === 'pantalón prod'));
  });
  await step('responde «uso talla 30»: etiqueta Talla S y foto de colores S', async () => {
    await inbound('51911111111', 'wamid.B2', 'uso talla 30 porfa');
    const c = await until(async () => { const c = await chatOf('51911111111'); return c?.bot_node === 'colores' ? c : null; });
    assert.equal(JSON.parse(c.bot_vars).talla, 'S');
    const labels = (await call('GET', `/api/stores/${store.id}/labels`)).labels;
    assert.ok(c.labels.includes(labels.find((x) => x.name === 'Talla S').id));
    const out = (await msgsOf(c.id)).filter((m) => m.direction === 'out');
    assert.match(out[out.length - 1].body, /tu talla S/);
  });
  await step('elige color: entra la IA con el prompt copiado y los datos de pago', async () => {
    await inbound('51911111111', 'wamid.B3', 'me gusta el negro');
    const c = await until(async () => { const c = await chatOf('51911111111'); return c?.bot_node === 'bucle' && c.bot_wait === 1 ? c : null; });
    const sys = iaCalls[iaCalls.length - 1].system;
    assert.match(sys, /Eres la asesora de ventas de Porte Perú/);
    assert.match(sys, /999 111 222/);
    assert.match(sys, /ETIQUETAS DE ESTA CLIENTA: .*Talla S/);
    assert.ok(!/\{(entrega|ahora|etiquetas|yape)\}/.test(sys), 'las llaves se llenan');
    assert.match(sys, /escribe exactamente: (HOY|MAÑANA|MAÑANA lunes|el LUNES) \(/);
    assert.match(sys, /AHORA MISMO/);
    const ia = (await msgsOf(c.id)).filter((m) => m.sender === 'ia');
    assert.equal(ia.length, 2);
    assert.equal(JSON.parse(c.bot_vars).colores, 'Negro');
    const av = await call('GET', `/api/stores/${store.id}/avisos`);
    assert.ok(av.events.some((e) => /tabla-tallas/.test(e.title)), 'avisa que falta un archivo');
  });
  await step('caso especial Yape + sede: pasa a asesora con COMPRÓ y aviso', async () => {
    // Sin captura del pago ni datos: «Yape + sede» no pasa a la asesora
    const c0 = await chatOf('51911111111');
    const nOut = (await call('GET', `/api/chats/${c0.id}/messages`)).messages.length;
    await inbound('51911111111', 'wamid.B3b', 'ya te yapee, sede Shalom Av Brasil');
    await until(async () => ((await call('GET', `/api/chats/${c0.id}/messages`)).messages.length > nOut + 1 ? true : null));
    assert.equal((await chatOf('51911111111')).bot_paused, 0, 'sin captura ni datos sigue el bot');
    // Con datos y la captura: ahora sí pasa a la asesora con COMPRÓ
    await call('PUT', `/api/chats/${c0.id}/datos`, { datos: { ...JSON.parse((await chatOf('51911111111')).bot_vars || '{}'), nombre: 'Ana Pérez', dni: '70000003', sede_shalom: 'Av. Brasil' } });
    await hook(md({ contacts: [{ profile: { name: 'Prueba 111' }, wa_id: '51911111111' }], messages: [{ from: '51911111111', id: 'wamid.B3c', timestamp: ts(), type: 'image', image: { id: 'MEDIA_IMG1', mime_type: 'image/jpeg' } }] }));
    await wait(1500);
    await inbound('51911111111', 'wamid.B4', 'ya te yapee, sede Shalom Av Brasil');
    const c = await until(async () => { const c = await chatOf('51911111111'); return c?.bot_paused === 1 ? c : null; });
    assert.equal(c.handler, 'asesora');
    const names = (await call('GET', `/api/stores/${store.id}/labels`)).labels.filter((l) => c.labels.includes(l.id)).map((l) => l.name);
    assert.ok(names.includes('ASESOR') && names.includes('COMPRÓ'), names.join(','));
    const av = await call('GET', `/api/stores/${store.id}/avisos`);
    assert.ok(av.pending.asesora.some((x) => x.id === c.id));
    assert.ok(av.events.some((e) => e.kind === 'asesora' && e.chat_id === c.id));
    const sync = await call('GET', '/api/sync');
    assert.ok(sync.stores.find((s) => s.id === store.id).avisos > 0);
  });
  await step('números por bloque', async () => {
    const f = await call('GET', `/api/bot/flows/${flowId}`);
    assert.equal(f.stats.precios.sent, 1);
    assert.equal(f.stats.talla.replied, 1);
    assert.ok(f.stats.reconocer.entered >= 1);
  });
  await step('ya agendada: Lima no responde; provincia la responde la IA de provincia', async () => {
    const c = await chatOf('51911111111');
    assert.equal(c.bot_paused, 1);
    const ped = (await call('GET', `/api/chats/${c.id}/pedidos`)).pedidos[0];
    assert.ok(ped, 'la IA dejó el pedido');
    const outBot = async () => (await msgsOf(c.id)).filter((m) => m.direction === 'out' && ['ia', 'bot'].includes(m.sender)).length;
    // Provincia agendada (✅ = Validado)
    await call('PATCH', `/api/pedidos/${ped.id}`, { status: 'validado' });
    await call('POST', `/api/chats/${c.id}/messages`, { text: 'AGENDADO ✅ Sale hoy por Shalom' });
    let antes = await outBot();
    await inbound('51911111111', 'wamid.POSV1', '¿Ya enviaron mi pedido? ¿Y la boleta?');
    await wait(800);
    await call('POST', '/__test/jobs?shift=' + 3 * 60e3);
    assert.equal(await outBot(), antes + 1, 'provincia agendada: responde la IA de provincia (sin vender)');
    assert.match((await msgsOf(c.id)).filter((m) => m.sender === 'ia').pop().body, /separado/);
    assert.match(globalThis.__provSystem, /TODAVÍA NO SALE/);
    assert.equal((await chatOf('51911111111')).bot_paused, 1, 'el bot queda en pausa');
    // Otra persona recoge: el bot toma los datos y los anota (sin guía todavía)
    antes = await outBot();
    await inbound('51911111111', 'wamid.POSV1b', 'Quiero que recoja mi hermana Ana Torres Ruiz, DNI 43330009');
    await wait(800);
    await call('POST', '/__test/jobs?shift=' + 3 * 60e3);
    assert.equal(await outBot(), antes + 1);
    assert.match((await msgsOf(c.id)).filter((m) => m.sender === 'ia').pop().body, /Anotado.*43330009/s);
    assert.match((await call('GET', `/api/pedidos/${ped.id}`)).pedido.notas || '', /Que recoja.*43330009/);
    // Lima agendada: tampoco responde (antes respondía la postventa)
    await call('PATCH', `/api/pedidos/${ped.id}`, { modo: 'lima', distrito: 'Comas', direccion: 'Av. Lima 123' });
    await call('PATCH', `/api/pedidos/${ped.id}`, { status: 'confirmado' });
    antes = await outBot();
    await inbound('51911111111', 'wamid.POSV2', 'Amiga y cuánto mide de largo? A qué hora llega?');
    await wait(800);
    await call('POST', '/__test/jobs?shift=' + 3 * 60e3);
    assert.equal(await outBot(), antes, 'Lima agendada: el bot no responde');
    // Aunque le den «Seguir» al bot, con el pedido agendado vuelve a quedarse callado
    await call('POST', `/api/chats/${c.id}/bot`, { action: 'resume' });
    antes = await outBot();
    await inbound('51911111111', 'wamid.POSV3', '¿Me confirmas la hora?');
    await wait(800);
    await call('POST', '/__test/jobs?shift=' + 3 * 60e3);
    assert.equal(await outBot(), antes, 'con «Seguir» tampoco responde');
    assert.equal((await chatOf('51911111111')).bot_paused, 1);
    await call('PATCH', `/api/pedidos/${ped.id}`, { modo: 'agencia' });
    await call('PATCH', `/api/pedidos/${ped.id}`, { status: 'por_pagar' }); // como estaba (lo revisa otra prueba)
    const { esTrivial } = await import('../src/bot.js');
    assert.equal(esTrivial('Ok muchas gracias 🙏'), true);
    assert.equal(esTrivial('ya, gracias, que medida es?'), false);
  });
  await step('seguimiento: si no responde sale el mensaje de 15 min; falta el audio y avisa', async () => {
    await call('PATCH', `/api/stores/${store.id}/bot/settings`, { test_numbers: '911111111, 911111112' });
    await inbound('51911111112', 'wamid.C1', 'hola', { referral: { source_id: '1', source_type: 'ad', ctwa_clid: 'y' } });
    const c = await until(async () => { const c = await chatOf('51911111112'); return c?.bot_node === 'talla' ? c : null; });
    await call('POST', '/__test/jobs?shift=' + 41 * 60e3);
    const seq = (await msgsOf(c.id)).filter((m) => m.direction === 'out' && /Si no la sabes/.test(m.body || ''));
    assert.equal(seq.length, 1);
    const av = await call('GET', `/api/stores/${store.id}/avisos`);
    assert.ok(av.events.some((e) => /audio-talla/.test(e.title)));
  });
  await step('si la asesora escribe a mano, el bot se pausa; se puede reanudar', async () => {
    const c = await chatOf('51911111112');
    await call('POST', `/api/chats/${c.id}/messages`, { text: 'Hola, soy la asesora' });
    let x = await chatOf('51911111112');
    assert.equal(x.bot_paused, 1);
    await call('POST', `/api/chats/${c.id}/bot`, { action: 'resume' });
    x = await chatOf('51911111112');
    assert.equal(x.bot_paused, 0);
  });
  await step('si la IA falla: «Estamos validando…» y pasa a asesora', async () => {
    await call('PATCH', `/api/stores/${store.id}/bot/settings`, { test_numbers: '911111111, 911111112, 911111113' });
    await inbound('51911111113', 'wamid.D1', 'hola', { referral: { source_id: '1', source_type: 'ad', ctwa_clid: 'z' } });
    await until(async () => (await chatOf('51911111113'))?.bot_node === 'talla');
    await inbound('51911111113', 'wamid.D2', 'no sé, falla');
    // IA saturada (500): primero NO pasa a asesora, reintenta en 2 min (hasta 2 veces)
    await until(async () => { const c = await chatOf('51911111113'); return JSON.parse(c?.bot_vars || '{}').__iaRetry === 1 ? c : null; });
    assert.equal((await chatOf('51911111113')).bot_paused, 0, 'todavía no pasa a asesora');
    assert.ok(!(await msgsOf((await chatOf('51911111113')).id)).some((m) => /Estamos validando/.test(m.body || '')));
    await call('POST', '/__test/jobs?shift=' + 3 * 60e3);
    await until(async () => JSON.parse((await chatOf('51911111113'))?.bot_vars || '{}').__iaRetry === 2);
    await call('POST', '/__test/jobs?shift=' + 3 * 60e3);
    const c = await until(async () => { const c = await chatOf('51911111113'); return c?.bot_paused === 1 ? c : null; });
    assert.ok((await msgsOf(c.id)).some((m) => /Estamos validando/.test(m.body || '')));
    const av = await call('GET', `/api/stores/${store.id}/avisos`);
    assert.ok(av.events.some((e) => e.kind === 'ia'));
    await call('POST', `/api/stores/${store.id}/avisos/read`, {});
    assert.ok((await call('GET', `/api/stores/${store.id}/avisos`)).events.every((e) => e.read_at));
    // Rescate: mientras la IA sigue caída no se reactiva; cuando vuelve, el chat vuelve solo al bot (una vez)
    globalThis.__iaCaida = 1;
    let rs = await call('POST', '/__test/jobs?rescate=1&reprobar=1');
    assert.equal(rs.rescate, 0, JSON.stringify(rs));
    globalThis.__iaCaida = 0;
    globalThis.__iaArreglada = 1;
    rs = await call('POST', '/__test/jobs?rescate=1&reprobar=1');
    assert.ok(rs.rescate >= 1, JSON.stringify(rs));
    assert.equal((await call('POST', '/__test/jobs?rescate=1')).rescate, 0, 'no se repite');
    await call('POST', '/__test/jobs?shift=' + 2 * 60e3);
    const back = await until(async () => { const x = await chatOf('51911111113'); return x?.bot_paused === 0 ? x : null; });
    assert.ok(back, 'volvió al bot');
    globalThis.__iaArreglada = 0;
  });
  await step('dijo que no: la IA responde una vez y no se le mandan más seguimientos', async () => {
    await call('PATCH', `/api/stores/${store.id}/bot/settings`, { test_numbers: '911111111, 911111112, 911111113, 911111129' });
    await inbound('51911111129', 'wamid.NO1', 'hola', { referral: { source_id: '1', source_type: 'ad', ctwa_clid: 'no' } });
    await until(async () => (await chatOf('51911111129'))?.bot_node === 'talla');
    await inbound('51911111129', 'wamid.NO2', 'No gracias');
    const c = await until(async () => { const c = await chatOf('51911111129'); return JSON.parse(c?.bot_vars || '{}').__no ? c : null; });
    await until(async () => (await msgsOf(c.id)).filter((m) => m.direction === 'out').length >= 1);
    await wait(1500);
    const antes = (await msgsOf(c.id)).filter((m) => m.direction === 'out').length;
    await call('POST', '/__test/jobs?shift=' + 20 * 3600e3);
    await wait(800);
    const despues = (await msgsOf(c.id)).filter((m) => m.direction === 'out').length;
    assert.equal(despues, antes, 'no se mandan seguimientos a quien dijo que no');
    // Si vuelve a escribir otra cosa, se le atiende normal
    await inbound('51911111129', 'wamid.NO3', 'bueno, qué colores hay en M?');
    await until(async () => !JSON.parse((await chatOf('51911111129'))?.bot_vars || '{}').__no);
  });
  await step('IA responde raro: reintenta y nunca manda texto suelto', async () => {
    await call('PATCH', `/api/stores/${store.id}/bot/settings`, { test_numbers: '911111111, 911111112, 911111113, 911111114, 911111115' });
    await inbound('51911111114', 'wamid.E1', 'hola', { referral: { source_id: '1', source_type: 'ad', ctwa_clid: 'r' } });
    await until(async () => (await chatOf('51911111114'))?.bot_node === 'talla');
    await inbound('51911111114', 'wamid.E2', 'rarito, cuánto cuesta');
    let c = await until(async () => { const c = await chatOf('51911111114'); return c?.bot_node === 'bucle' && c.bot_wait === 1 ? c : null; });
    let ia = (await msgsOf(c.id)).filter((m) => m.sender === 'ia');
    assert.equal(ia.length, 2, 'al reintentar responde bien');
    assert.ok(!ia.some((m) => /Te cuento los precios/.test(m.body || '')));
    // Siempre raro: no manda nada de la IA, pasa a asesora con aviso
    await inbound('51911111115', 'wamid.F1', 'hola', { referral: { source_id: '1', source_type: 'ad', ctwa_clid: 's' } });
    await until(async () => (await chatOf('51911111115'))?.bot_node === 'talla');
    await inbound('51911111115', 'wamid.F2', 'siempre raro');
    c = await until(async () => { const c = await chatOf('51911111115'); return c?.bot_paused === 1 ? c : null; });
    const ms = await msgsOf(c.id);
    assert.ok(!ms.some((m) => m.sender === 'ia' && /mensajes|roto|Claro amiga/.test(m.body || '')), 'no manda el texto raro');
    assert.ok(ms.some((m) => /Estamos validando/.test(m.body || '')));
    const av = await call('GET', `/api/stores/${store.id}/avisos`);
    assert.ok(av.events.some((e) => /no se puede mandar/.test(e.title) && e.chat_id === c.id));
  });
  await step('dos mensajes seguidos: una sola respuesta de la IA (sin «Estamos validando») y talla reconocida', async () => {
    await call('PATCH', `/api/stores/${store.id}/bot/settings`, { test_numbers: '911111111, 911111112, 911111113, 911111114, 911111115, 911111116' });
    await inbound('51911111116', 'wamid.G1', 'hola', { referral: { source_id: '1', source_type: 'ad', ctwa_clid: 'g' } });
    await until(async () => (await chatOf('51911111116'))?.bot_node === 'talla');
    const n = iaCalls.length;
    await inbound('51911111116', 'wamid.G2', 'pecio, lento');
    await new Promise((r) => setTimeout(r, 900));
    await inbound('51911111116', 'wamid.G3', 'M');
    let c = await until(async () => { const c = await chatOf('51911111116'); return c?.bot_node === 'bucle' && c.bot_wait === 1 ? c : null; });
    await new Promise((r) => setTimeout(r, 3000));
    c = await chatOf('51911111116');
    const ms = await msgsOf(c.id);
    assert.ok(!ms.some((m) => /Estamos validando/.test(m.body || '')), 'no se cruzan las respuestas');
    assert.equal(c.bot_paused, 0);
    const rounds = iaCalls.slice(n);
    assert.ok(rounds.some((b) => !/TALLA YA/.test(b.system)) && /TALLA YA/.test(rounds[rounds.length - 1].system), 'la primera respuesta se descarta y se piensa de nuevo con los dos mensajes');
    const iaMsgs = ms.filter((m) => m.sender === 'ia').map((m) => m.body);
    assert.equal(new Set(iaMsgs).size, iaMsgs.length, 'responde una sola vez: ' + JSON.stringify(iaMsgs));
    const sys = iaCalls[iaCalls.length - 1].system;
    assert.match(sys, /TALLA YA ELEGIDA: M/);
    assert.match(sys, /esta vez son 2/);
    assert.equal(JSON.parse(c.bot_vars).talla, 'M');
    // «Seguir»: con el bot en pausa la clienta escribe; al tocar Seguir, la IA contesta lo pendiente
    await call('POST', `/api/chats/${c.id}/bot`, { action: 'pause' });
    await inbound('51911111116', 'wamid.G4', '¿hacen envíos a provincia?');
    await new Promise((r) => setTimeout(r, 1200));
    const before = (await msgsOf(c.id)).filter((m) => m.sender === 'ia').length;
    const r = await call('POST', `/api/chats/${c.id}/bot`, { action: 'resume' });
    assert.equal(r.respondio, true, JSON.stringify(r));
    await until(async () => (await msgsOf(c.id)).filter((m) => m.sender === 'ia').length > before);
    assert.equal((await chatOf('51911111116')).bot_paused, 0);
    await until(async () => { const x = await chatOf('51911111116'); return x?.bot_wait === 1; });
    await new Promise((r) => setTimeout(r, 2500));
    // 26 dic: la pasó a la asesora por su zona, el equipo contestó y tocó «Seguir»: la IA continúa la venta y se quita el 🆘
    await call('POST', `/api/chats/${c.id}/messages`, { text: 'Sí contamos con envío para hoy' });
    await call('POST', `/api/chats/${c.id}/bot`, { action: 'pause' });
    await call('POST', `/api/chats/${c.id}/resolver`, { marcar: true, motivo: 'asesora' });
    const antes = (await msgsOf(c.id)).filter((m) => m.sender === 'ia').length;
    const r2 = await call('POST', `/api/chats/${c.id}/bot`, { action: 'resume' });
    assert.equal(r2.respondio, true, JSON.stringify(r2));
    await until(async () => (await msgsOf(c.id)).filter((m) => m.sender === 'ia').length > antes);
    const ult = iaCalls[iaCalls.length - 1];
    assert.match(ult.system, /TU COMPAÑERA YA LE RESPONDIÓ/);
    assert.match(ult.system, /contamos con envío para hoy/);
    assert.equal(ult.messages[ult.messages.length - 1].role, 'user');
    c = await until(async () => { const x = await chatOf('51911111116'); return x?.bot_wait === 1 ? x : null; });
    assert.equal(c.resolver_at, null, 'se quita «Necesita una asesora»');
    assert.ok(!/__equipo/.test(c.bot_vars || ''), 'solo vale para esa respuesta');
    await new Promise((r) => setTimeout(r, 2500)); // que termine de mandar antes de la siguiente prueba
  });
  await step('la clienta escribe justo entre dos burbujas de la IA: se le responde (sin «Estamos validando»); IA saturada se reintenta', async () => {
    await call('PATCH', `/api/stores/${store.id}/bot/settings`, { test_numbers: '911111111, 911111112, 911111113, 911111114, 911111115, 911111116, 911111119' });
    await inbound('51911111119', 'wamid.Z1', 'hola', { referral: { source_id: '1', source_type: 'ad', ctwa_clid: 'w' } });
    let c = await until(async () => { const x = await chatOf('51911111119'); return x?.bot_node === 'talla' ? x : null; });
    await inbound('51911111119', 'wamid.Z2', 'M');
    await until(async () => (await chatOf('51911111119'))?.bot_wait === 1);
    const n = iaCalls.length;
    await inbound('51911111119', 'wamid.Z3', 'quiero el negro lento');
    // apenas sale la 1a burbuja de la IA, la clienta escribe otra vez
    const ia0 = (await msgsOf(c.id)).filter((m) => m.sender === 'ia').length;
    for (let t = 0; t < 200 && (await msgsOf(c.id)).filter((m) => m.sender === 'ia').length <= ia0; t++) await new Promise((r) => setTimeout(r, 40));
    await inbound('51911111119', 'wamid.Z4', 'Sede verdad');
    await new Promise((r) => setTimeout(r, 6000));
    console.log('    (entre burbujas:', iaCalls.slice(n).some((b) => /escribió mientras le respondías/.test(JSON.stringify(b.messages))), ')');
    c = await chatOf('51911111119');
    const ms = await msgsOf(c.id);
    assert.ok(!ms.some((m) => /Estamos validando/.test(m.body || '')), 'no sale «Estamos validando»: ' + JSON.stringify(ms.map((m) => m.body)));
    assert.equal(c.bot_paused, 0);
    assert.ok(iaCalls.slice(n).every((b) => b.messages[b.messages.length - 1].role === 'user'), 'la conversación siempre termina en la clienta');
    // IA saturada (529) una vez: se reintenta solo y responde
    const before = (await msgsOf(c.id)).filter((m) => m.sender === 'ia').length;
    await inbound('51911111119', 'wamid.Z5', 'sobrecarga ¿llega mañana?');
    await until(async () => (await msgsOf(c.id)).filter((m) => m.sender === 'ia').length > before);
    assert.ok(!(await msgsOf(c.id)).some((m) => /Estamos validando/.test(m.body || '')));
    await new Promise((r) => setTimeout(r, 2500));
  });
  await step('la clienta escribe mientras el bot manda la foto y los precios: no se pierde su mensaje', async () => {
    await call('PATCH', `/api/stores/${store.id}/bot/settings`, { test_numbers: '911111111, 911111112, 911111113, 911111114, 911111115, 911111116, 911111120' });
    const n = iaCalls.length;
    await inbound('51911111120', 'wamid.Y1', 'hola', { referral: { source_id: '1', source_type: 'ad', ctwa_clid: 'y' } });
    await new Promise((r) => setTimeout(r, 250));
    await inbound('51911111120', 'wamid.Y2', 'cuanto cuesta 3??');
    await until(async () => iaCalls.slice(n).some((b) => /cuanto cuesta 3/.test(JSON.stringify(b.messages))), 20000);
    const c = await until(async () => { const x = await chatOf('51911111120'); return x?.bot_node === 'bucle' && x.bot_wait === 1 ? x : null; });
    const ms = await msgsOf(c.id);
    assert.equal(ms.filter((m) => /Qué talla usas/.test(m.body || '')).length, 1, 'la pregunta de talla sale una vez');
    assert.equal(iaCalls.slice(n).filter((b) => /cuanto cuesta 3/.test(JSON.stringify(b.messages))).length >= 1, true);
    await new Promise((r) => setTimeout(r, 1500));
  });
  await step('clienta que vuelve por un anuncio nuevo: el bot la atiende otra vez; talla en el 1er mensaje; Yape tras el formulario', async () => {
    await call('PATCH', `/api/stores/${store.id}/bot/settings`, { test_numbers: '911111111, 911111112, 911111113, 911111114, 911111115, 911111116, 911111117, 911111118' });
    const ad = { referral: { source_id: '2', source_type: 'ad', ctwa_clid: 'v' } };
    await inbound('51911111117', 'wamid.V1', 'hola', ad);
    let c = await until(async () => { const x = await chatOf('51911111117'); return x?.bot_node === 'talla' ? x : null; });
    await call('POST', `/api/chats/${c.id}/bot`, { action: 'pause' });
    // Vuelve desde otro anuncio sin haber avanzado: empieza de nuevo (antes, en Botcake, nadie le contestaba)
    await inbound('51911111117', 'wamid.V2', 'Deseo mis pantalones formales', ad);
    c = await until(async () => { const x = await chatOf('51911111117'); return x?.bot_paused === 0 && x.bot_node === 'talla' ? x : null; });
    const prec = (await msgsOf(c.id)).filter((m) => m.sender === 'bot' && /Pantalón Formal Stretch/.test(m.body || ''));
    assert.equal(prec.length, 2, 'se le vuelve a presentar el producto');
    // Avanza (talla M), la asesora la pausa y vuelve desde otro anuncio: la IA la retoma con lo que ya eligió
    await inbound('51911111117', 'wamid.V3', 'M');
    await until(async () => (await chatOf('51911111117'))?.bot_node === 'colores');
    await call('POST', `/api/chats/${c.id}/bot`, { action: 'pause' });
    const n = iaCalls.length;
    await inbound('51911111117', 'wamid.V4', 'Deseo mis pantalones formales', ad);
    await until(async () => iaCalls.length > n);
    assert.match(iaCalls[iaCalls.length - 1].system, /VOLVIÓ DESDE UN ANUNCIO NUEVO/);
    c = await until(async () => { const x = await chatOf('51911111117'); return x?.bot_wait === 1 && x.bot_node === 'bucle' ? x : null; });
    assert.equal(c.bot_paused, 0);
    assert.ok(!('__volvio' in JSON.parse(c.bot_vars)), 'la marca temporal no queda en sus datos');
    // Formulario de Shalom sin Yape: el sistema agrega el mensaje de pago
    await inbound('51911111117', 'wamid.V5', 'formshalom');
    await until(async () => (await msgsOf(c.id)).some((m) => /999 111 222/.test(m.body || '')));
    const pago = (await msgsOf(c.id)).filter((m) => /999 111 222/.test(m.body || ''));
    assert.equal(pago.length, 1);
    assert.match(pago[0].body, /Prueba Titular/);
    // La IA pide los datos de Shalom sin el video de envíos: el sistema lo manda antes (una sola vez)
    const fdv2 = new FormData();
    fdv2.append('key', 'video-envios');
    fdv2.append('file', new Blob([new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70])], { type: 'video/mp4' }), 'envios.mp4');
    assert.equal((await call('POST', `/api/stores/${store.id}/bot/assets`, undefined, { form: fdv2 })).ok, true);
    await inbound('51911111117', 'wamid.V6', 'pidedatos');
    await until(async () => (await msgsOf(c.id)).some((m) => /DNI:/.test(m.body || '') && /Separas/.test(m.body || '')));
    let ms = await msgsOf(c.id);
    const iv = ms.findIndex((m) => m.direction === 'out' && m.type === 'video');
    assert.ok(iv >= 0 && iv < ms.findIndex((m) => /Separas/.test(m.body || '')), 'el video va antes del pedido de datos');
    await inbound('51911111117', 'wamid.V7', 'pidedatos otra vez');
    await until(async () => (await msgsOf(c.id)).filter((m) => /Separas/.test(m.body || '')).length === 2);
    ms = await msgsOf(c.id);
    assert.equal(ms.filter((m) => m.direction === 'out' && m.type === 'video').length, 1, 'el video no se repite');
    // El primer mensaje ya trae la talla: no se le pregunta, pasa directo a sus colores
    await inbound('51911111118', 'wamid.W1', 'precio y colores en talla L', ad);
    const w = await until(async () => { const x = await chatOf('51911111118'); return x?.bot_node === 'colores' ? x : null; });
    assert.equal(JSON.parse(w.bot_vars).talla, 'L');
    assert.ok(!(await msgsOf(w.id)).some((m) => /Qué talla usas/.test(m.body || '')), 'no se pregunta la talla');
    await new Promise((r) => setTimeout(r, 1500));
    await call('POST', `/api/stores/${store.id}/avisos/read`, {}); // avisos de archivos que faltan en esta prueba
    // 👍 al mensaje de la IA mientras el bot espera su respuesta = «sí»
    const ia = (await msgsOf(c.id)).filter((m) => m.sender === 'ia' && m.wamid).pop();
    const nIA = iaCalls.length;
    await hook(md({ messages: [{ from: '51911111117', id: 'wamid.RX1', timestamp: ts(), type: 'reaction', reaction: { message_id: ia.wamid, emoji: '👍' } }] }));
    await until(async () => iaCalls.length > nIA);
    assert.ok((await msgsOf(c.id)).some((m) => m.direction === 'in' && m.body === 'Sí 👍'), 'la reacción entra como «Sí 👍»');
    await until(async () => (await chatOf('51911111117'))?.bot_wait === 1);
    // Embudo: cuenta las conversaciones nuevas y hasta dónde llegaron
    const hoy = new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10);
    const emb = await call('GET', `/api/stores/${store.id}/embudo?desde=${hoy}&hasta=${hoy}`);
    assert.equal(emb.etapas[0].key, 'llegaron');
    assert.ok(emb.etapas[0].n >= 2, JSON.stringify(emb.etapas.map((x) => [x.key, x.n])));
    assert.ok(emb.etapas.find((x) => x.key === 'talla').n >= 2, 'las que dieron talla');
    assert.ok(emb.etapas.every((x, i, a) => !i || x.n <= a[i - 1].n), 'el embudo nunca sube');
    const st = emb.etapas.find((x) => x.quedaron);
    assert.ok(st.chats.length, 'muestra los chats que se quedaron');
    assert.ok(Array.isArray(emb.seguimientos));
    const soloAd = await call('GET', `/api/stores/${store.id}/embudo?desde=${hoy}&hasta=${hoy}&ad=sin`);
    assert.ok(soloAd.etapas[0].n < emb.etapas[0].n, 'filtra por anuncio');
  });
  await step('plantilla «Ventas leggings cargo»: talla 38+ es L y su prompt reemplaza al de pantalón', async () => {
    const { flowCargo, PROMPT_CARGO, TALLAS_CARGO } = await import('../src/bot-template.js');
    const { recognize } = await import('../src/bot.js');
    assert.equal(recognize('talla 40', TALLAS_CARGO), 'L');
    assert.equal(recognize('mi talla de jean es 33', TALLAS_CARGO), 'M');
    assert.equal(recognize('T 30', TALLAS_CARGO), 'S');
    assert.equal(recognize('talla 27', TALLAS_CARGO), 'XS');
    assert.equal(recognize('31', TALLAS_CARGO), 'M');
    assert.equal(recognize('mi jean es 34', TALLAS_CARGO), 'L');
    assert.equal(recognize('XS', TALLAS_CARGO), 'XS');
    assert.equal(recognize('S', TALLAS_CARGO), 'S');
    assert.ok(!/pantal[oó]n(?! formal stretch)/i.test(PROMPT_CARGO.replace(/Pantalón Formal/g, '')), 'el prompt del cargo no habla de pantalón');
    assert.match(PROMPT_CARGO, /\{yape\}/);
    assert.match(PROMPT_CARGO, /Confírmame con un \*SÍ\* si tus datos están correctos/);
    assert.match(PROMPT_CARGO, /Mensaje 1: "¡Genial! 🛵 A \[distrito\] te lo llevamos \[HOY\/MAÑANA\] con nuestro motorizado, entre 2 y 8 p\.m\."\nMensaje 2: "Delivery GRATIS/);
    assert.ok(!/\d{3} \d{3} \d{3}/.test(PROMPT_CARGO), 'sin números de pago en el código');
    const g = flowCargo();
    assert.deepEqual(g.nodes.find((x) => x.id === 'inicio').trigger.keywords, ['Deseo mis Leggins Cargo', 'Deseo mis Leggings Cargo']);
    const prec = g.nodes.find((x) => x.id === 'precios').items.find((i) => i.text).text;
    assert.match(prec, /3 leggings: S\/209\n⭐ La más elegida/);
    assert.ok(!/69\.67/.test(prec), 'sin precio por unidad en la línea de 3');
    const antes = (await call('GET', `/api/stores/${store.id}/bot`)).settings?.ia_prompt;
    const r = await call('POST', `/api/stores/${store.id}/bot/flows`, { template: 'cargo' });
    assert.ok(r.id, JSON.stringify(r));
    const f = await call('GET', `/api/bot/flows/${r.id}`);
    assert.equal(f.flow.name, 'Ventas leggings cargo');
    assert.equal(f.flow.active, 0, 'nace apagado');
    await call('DELETE', `/api/bot/flows/${r.id}`);
    await call('PATCH', `/api/stores/${store.id}/bot/settings`, { ia_prompt: antes ?? null });
  });
  let simCalls;
  await step('simulador: prueba el flujo como clienta sin WhatsApp', async () => {
    simCalls = calls.length;
    await call('PATCH', `/api/stores/${store.id}/bot/settings`, { bot_on: false });
    let s = await call('POST', `/api/stores/${store.id}/sim/reset`, { flow_id: flowId });
    assert.equal(s.status, 200, JSON.stringify(s));
    assert.deepEqual(s.messages.filter((m) => m.direction === 'out').map((m) => m.type), ['image', 'text', 'text']);
    assert.equal(s.chat.node, 'talla');
    assert.equal(s.chat.wait, 1);
    assert.ok(s.jobs.length >= 1 && /Seguimiento talla · mensaje 1/.test(s.jobs[0].label), JSON.stringify(s.jobs));
    s = await call('POST', `/api/stores/${store.id}/sim/send`, { text: 'soy M' });
    assert.equal(s.chat.vars.talla, 'M');
    assert.ok(s.labels.some((l) => l.name === 'Talla M'));
    assert.ok(s.messages.some((m) => m.sender === 'sys' && /colores-M/.test(m.body)), 'el aviso sale dentro del simulador');
    assert.ok(s.jobs.length && s.jobs.every((j) => /Seguimiento colores/.test(j.label)), 'al responder se cancela el de talla y empieza el de colores: ' + JSON.stringify(s.jobs));
    s = await call('POST', `/api/stores/${store.id}/sim/send`, { text: 'me gusta el negro' });
    assert.ok(!s.jobs.some((j) => /Seguimiento colores/.test(j.label)), 'eligió colores: se cancela el seguimiento de colores');
    assert.equal(s.messages.filter((m) => m.sender === 'ia').length, 2);
    assert.equal(s.chat.node, 'bucle');
    s = await call('POST', `/api/stores/${store.id}/sim/send`, { text: 'pásame la cuenta bcp' });
    assert.ok(!s.messages.some((m) => m.sender === 'ia' && /FALTA/.test(m.body || '')), 'no manda [FALTA …]');
    assert.ok(s.messages.some((m) => m.sender === 'sys' && /datos de pago/.test(m.body)));
    assert.equal(s.chat.paused, 1);
  });
  await step('entrega en el día que elige: guarda la fecha y le escribe cada día hasta la víspera', async () => {
    await call('PATCH', `/api/stores/${store.id}/bot/settings`, { bot_on: false });
    let s = await call('POST', `/api/stores/${store.id}/sim/reset`, { flow_id: flowId });
    await call('POST', `/api/stores/${store.id}/sim/send`, { text: 'soy M' });
    await call('POST', `/api/stores/${store.id}/sim/send`, { text: 'me gusta el negro' });
    const n = iaCalls.length;
    s = await call('POST', `/api/stores/${store.id}/sim/send`, { text: 'lo quiero para el sábado' });
    assert.match(iaCalls[n].system, /SI QUIERE SU PEDIDO OTRO DÍA/);
    const f = globalThis.__fechaIA;
    assert.equal(s.chat.vars.fecha_entrega, f, JSON.stringify(s.chat.vars));
    const recs = s.jobs.filter((j) => /Recordatorio de su día de entrega/.test(j.label));
    const dias = Math.round((Date.parse(f) - Date.parse(new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10))) / 864e5);
    assert.equal(recs.length, dias - 1, `un recordatorio por día hasta la víspera: ${JSON.stringify(s.jobs)}`);
    // La IA ya sabe su día en la siguiente respuesta
    await call('POST', `/api/stores/${store.id}/sim/send`, { text: 'ok' });
    assert.match(iaCalls[iaCalls.length - 1].system, /Esta clienta ya eligió: el \S+ \d+ de/);
    // Fecha inválida (pasada) no se guarda encima de la buena
    const { fechaValida, diaTexto } = await import('../src/fecha.js');
    assert.equal(fechaValida('2020-01-01', 'America/Lima'), null);
    assert.match(diaTexto('2026-12-05'), /^el sábado 5 de diciembre$/);
    // El mensajito del día no sale si conversaron hace poco (no molestar)
    for (let i = 0; i < 25 && s.jobs.some((j) => /Recordatorio de su día/.test(j.label)); i++) s = await call('POST', `/api/stores/${store.id}/sim/next`);
    assert.ok(!s.messages.some((m) => /Sigo separándote/.test(m.body || '')), 'conversaron hace poco: no se manda el mensajito');
    // Stock al día: lo que queda se descuenta con cada pedido nuevo y lo agotado sale como AGOTADO
    await call('PATCH', `/api/stores/${store.id}/pedidos-config`, { stock: { desde: Date.now() - 1000, colores: { Negro: 1, Malva: 4 }, alias: { rosado: 'Malva' } } });
    const sp = await call('POST', `/api/stores/${store.id}/pedidos`, { modo: 'lima', nombre: 'Stock Prueba', celular: '911222333', distrito: 'Lince', items: [{ producto: 'Pantalón formal', talla: 'M', color: 'Negro', cantidad: 1 }, { producto: 'Pantalón formal', talla: 'M', color: 'Rosado', cantidad: 1 }] });
    await call('POST', `/api/stores/${store.id}/sim/send`, { text: 'y qué colores hay' });
    const sy = iaCalls[iaCalls.length - 1].system;
    assert.match(sy, /## STOCK AHORA[^\n]*\nNegro: AGOTADO · Malva: quedan 3/, sy.slice(sy.indexOf('## STOCK'), sy.indexOf('## STOCK') + 200));
    assert.match(sy, /«rosado» = Malva/);
    await call('PATCH', `/api/stores/${store.id}/pedidos-config`, { stock: null });
    await call('DELETE', `/api/pedidos/${sp.pedido?.id}`);
    await call('PATCH', `/api/stores/${store.id}/bot/settings`, { bot_on: true });
  });
  await step('simulador: adelantar seguimiento, foto, y no ensucia bandeja ni números', async () => {
    let s = await call('POST', `/api/stores/${store.id}/sim/reset`, { flow_id: flowId });
    assert.equal(s.messages.filter((m) => m.direction === 'in').length, 0, 'empieza de cero');
    s = await call('POST', `/api/stores/${store.id}/sim/next`);
    assert.ok(s.messages.some((m) => /Si no la sabes/.test(m.body || '')));
    const fd = new FormData();
    fd.append('file', new Blob([IMG], { type: 'image/jpeg' }), 'yape.jpg');
    s = await call('POST', `/api/stores/${store.id}/sim/send`, undefined, { form: fd });
    const pic = s.messages.find((m) => m.direction === 'in' && m.type === 'image');
    assert.ok(pic?.media);
    assert.equal((await call('GET', `/api/media/${pic.id}`, undefined, { raw: true })).status, 200);
    assert.ok(!calls.slice(simCalls).some((x) => x.path.startsWith(PHONE_ID)), 'no llama a WhatsApp');
    const list = (await call('GET', `/api/stores/${store.id}/chats?limit=200`)).chats;
    assert.ok(!list.some((c) => c.wa_id.startsWith('sim')), 'no sale en la bandeja');
    const av = await call('GET', `/api/stores/${store.id}/avisos`);
    assert.ok(!av.events.some((e) => !e.read_at && /colores-M|datos de pago/.test(e.title)), 'los avisos del simulador no van a Avisos');
    const f = await call('GET', `/api/bot/flows/${flowId}`);
    assert.equal(f.stats.precios.sent, 11, 'los números por bloque no cuentan el simulador');
    assert.equal((await call('POST', `/api/stores/${store.id}/sim/send`, { text: '' })).status, 400);
    await call('PATCH', `/api/stores/${store.id}/bot/settings`, { bot_on: true });
  });
  await step('seguimiento «desde el mensaje anterior» y sticker WEBP en el bot', async () => {
    const f = (await call('GET', `/api/bot/flows/${flowId}`)).flow;
    const original = JSON.parse(JSON.stringify(f.graph));
    const seq = f.graph.sequences.find((x) => x.steps.length >= 3);
    seq.chain = true;
    seq.steps[0].items = [{ kind: 'file', asset: 'sticker-sigues' }];
    assert.equal((await call('PUT', `/api/bot/flows/${flowId}`, { name: f.name, graph: f.graph })).status, 200);
    // Sticker WEBP (RIFF....WEBP)
    const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.from([30, 0, 0, 0]), Buffer.from('WEBPVP8 '), Buffer.alloc(18)]);
    const fd = new FormData();
    fd.append('key', 'sticker-sigues');
    fd.append('file', new Blob([webp], { type: 'image/webp' }), 'sigues.webp');
    assert.equal((await call('POST', `/api/stores/${store.id}/bot/assets`, undefined, { form: fd })).status, 200);
    await call('PATCH', `/api/stores/${store.id}/bot/settings`, { bot_on: false });
    let s = await call('POST', `/api/stores/${store.id}/sim/reset`, { flow_id: flowId });
    const mine = (x) => x.jobs.filter((j) => new RegExp(seq.name).test(j.label));
    if (mine(s).length) {
      assert.equal(mine(s).length, 1, 'solo se programa el primero: ' + JSON.stringify(s.jobs));
      for (let i = 0; i < 6 && !s.messages.some((m) => m.type === 'sticker'); i++) s = await call('POST', `/api/stores/${store.id}/sim/next`);
      const stk = s.messages.find((m) => m.type === 'sticker');
      assert.ok(stk && !stk.body, 'sale como sticker, sin texto');
      assert.equal(mine(s).length, 1, 'al mandarse, se programa el siguiente: ' + JSON.stringify(s.jobs));
      assert.match(mine(s)[0].label, /mensaje 2/);
    }
    await call('PUT', `/api/bot/flows/${flowId}`, { name: f.name, graph: original });
    await call('PATCH', `/api/stores/${store.id}/bot/settings`, { bot_on: true });
  });
  await step('Configuración General: zona horaria, país, moneda e idioma', async () => {
    let me = await call('GET', '/api/me');
    let st = me.stores.find((s) => s.id === store.id);
    assert.equal(st.timezone, 'America/Lima');
    assert.equal(st.currency, 'PEN');
    assert.ok(me.general.countries.some((c) => c.id === 'MX'));
    assert.equal((await call('PATCH', `/api/stores/${store.id}`, { timezone: 'Marte/Base' })).status, 400);
    assert.equal((await call('PATCH', `/api/stores/${store.id}`, { language: 'xx' })).status, 400);
    me = await call('PATCH', `/api/stores/${store.id}`, { country: 'MX', timezone: 'America/Mexico_City', currency: 'MXN', language: 'en', hour12: false });
    st = me.stores.find((s) => s.id === store.id);
    assert.deepEqual([st.country, st.timezone, st.currency, st.language, st.hour12], ['MX', 'America/Mexico_City', 'MXN', 'en', 0]);
    const n = iaCalls.length;
    await call('POST', `/api/stores/${store.id}/sim/reset`, { flow_id: flowId });
    await call('POST', `/api/stores/${store.id}/sim/send`, { text: 'soy M' });
    await call('POST', `/api/stores/${store.id}/sim/send`, { text: 'me gusta el negro' });
    const sys = iaCalls.slice(n).pop().system;
    assert.match(sys, /IDIOMA: escribe los "texto" siempre en inglés/);
    assert.ok(!/a\. m\.|p\. m\./.test(sys.match(/AHORA[^\n]*/)?.[0] || ''), 'hora en 24 h');
    me = await call('PATCH', `/api/stores/${store.id}`, { country: 'PE', timezone: 'America/Lima', currency: 'PEN', language: 'es', hour12: true });
    assert.equal(me.stores.find((s) => s.id === store.id).timezone, 'America/Lima');
  });
  await step('entregas en Lima: hora de corte y días se guardan', async () => {
    const r = await call('PATCH', `/api/stores/${store.id}/bot/settings`, { corte_h: 14, entrega_sab: false, entrega_horario: 'de 3 a 9 p.m.' });
    assert.equal(r.settings.corte_h, 14);
    assert.equal(r.settings.entrega_sab, 0);
    assert.equal(r.settings.entrega_horario, 'de 3 a 9 p.m.');
    const b = await call('GET', `/api/stores/${store.id}/bot`);
    assert.ok(b.prompt_vars.some(([k]) => k === 'entrega'));
    assert.match(b.entrega_ahora, /HOY|MAÑANA|LUNES|MARTES/);
    await call('PATCH', `/api/stores/${store.id}/bot/settings`, { corte_h: 13, entrega_sab: true, entrega_horario: 'entre 2 y 8 p.m.' });
  });
  console.log('Pedidos y Shopify');
  const shopHook = async (topic, obj, secret = 'shp-secret', url) => {
    const raw = JSON.stringify(obj);
    const h = crypto.createHmac('sha256', secret).update(raw).digest('base64');
    return fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-shopify-topic': topic, 'x-shopify-hmac-sha256': h }, body: raw });
  };
  let shopUrl, limaOrder;
  await step('la IA dejó el pedido armado cuando la clienta yapeó (agencia)', async () => {
    const c = await chatOf('51911111111');
    const r = await call('GET', `/api/chats/${c.id}/pedidos`);
    assert.equal(r.pedidos.length, 1, JSON.stringify(r));
    const o = r.pedidos[0];
    assert.equal(o.source, 'ia');
    assert.equal(o.modo, 'agencia');
    assert.equal(o.status, 'por_pagar');
    assert.equal(o.sede, 'Av. Brasil');
    assert.equal(o.adelanto, 30);
    assert.equal(o.items[0].talla, 'S');
    assert.equal(o.items[0].color, 'Negro');
  });
  await step('pedido manual de Lima: precio por cantidad, día de entrega y copiar orden', async () => {
    const c = await chatOf('51911111112');
    const d = await call('GET', `/api/chats/${c.id}/pedido-borrador`);
    assert.equal(d.borrador.celular, '51911111112');
    // Ficha del chat: «Copiar formulario» arma el formulario completo
    const fm = await call('GET', `/api/chats/${c.id}/formulario`);
    assert.equal(fm.status, 200, JSON.stringify(fm));
    assert.match(fm.texto, /➡️ Nombre:/);
    assert.match(fm.texto, /Monto total:/);
    const { varsFromForm, colorQty, itemsFromVars, formText } = await import('../src/orders.js');
    // El formulario dice el producto de cada prenda, no el producto fijo de la tienda (941: cargo + pantalón formal)
    const ft = formText({ modo: 'lima', nombre: 'Ana', total: 278, items: [{ producto: 'Pantalón Formal Stretch', talla: 'M', color: 'Negro', cantidad: 2 }, { producto: 'Leggings Cargo', talla: 'S', color: 'Beige', cantidad: 1 }] }, { producto: 'Leggings Cargo' });
    assert.match(ft, /Pedido: Pantalón Formal Stretch ✨\n\n✅ Cantidad: 2\n✅ Talla: M\n✅ Color: 2 Negro/);
    assert.match(ft, /Pedido: Leggings Cargo ✨\n\n✅ Cantidad: 1/);
    assert.match(formText({ modo: 'lima', total: 89, items: [{ producto: 'Pantalón formal', talla: 'S', color: 'Vino', cantidad: 1 }] }, { producto: 'Leggings Cargo' }), /Pedido: Pantalón formal ✨/);
    // Código de empaque al final del formulario (12 dic)
    assert.match(ft, /Monto total: S\/278\n\n📦 Código de empaque: For M 2Neg \+ Leg Car S Bei$/);
    const { codigoEmpaque, conCodigoEmpaque } = await import('../src/empaque.js');
    assert.equal(codigoEmpaque([{ producto: 'Vestido Cuello Mao', talla: 'L', color: 'Negro' }, { producto: 'Vestido Cuello Mao', talla: 'L', color: 'Vino' }]), 'Ves Mao L Neg/Vin');
    assert.equal(codigoEmpaque([{ producto: 'Pantalón formal', talla: 'M', color: 'Azul noche' }, { producto: 'Pantalón formal', talla: 'M', color: 'Perla' }]), 'For M Azu/Per');
    assert.equal(codigoEmpaque([{ producto: 'Polo Cuello Mao', talla: 'M', color: 'Azul acero' }], { colores: ['Azul acero', 'Azul eléctrico'] }), 'Pol Mao M Azu Ace');
    const ia = conCodigoEmpaque('Pedido: Polo Cuello Mao ✨\n✅ Cantidad: 2\n✅ Talla: M\n✅ Color: Lila, Amarillo pato\nMonto total: S/79', (x) => itemsFromVars(varsFromForm(x), {}), {});
    assert.match(ia, /S\/79\n\n📦 Código de empaque: Pol Mao M Lil\/Ama$/);
    assert.equal(conCodigoEmpaque(ia, (x) => itemsFromVars(varsFromForm(x), {}), {}), ia, 'no se repite');
    assert.equal(itemsFromVars(varsFromForm('Pedido: Pantalón formal ✨\n✅ Cantidad: 1\n✅ Talla: M\n✅ Color: Vino'), { producto: 'Leggings Cargo' })[0].producto, 'Pantalón formal');
    const vf = varsFromForm('Shalom: 🚚📦\n\n➡️ Nombre: Ana Ruiz\n➡️ DNI: 45678912\n➡️ CEL: 912345678\n➡️ Sede: [sede elegida]\n\nPedido: Vestido ✨\n✅ Cantidad: 3\n✅ Talla: M\n✅ Color: 2 Vino, Celeste bebé');
    assert.equal(vf.dni, '45678912');
    assert.equal(vf.colores, '2 Vino, Celeste bebé');
    assert.equal(vf.sede_shalom, undefined, 'un hueco [..] no es dato');
    assert.deepEqual(colorQty('2 Vino, celeste bebe', ['Negro', 'Vino', 'Celeste bebé']), [{ color: 'Vino', n: 2 }, { color: 'Celeste bebé', n: 1 }], 'colores propios de la tienda y cantidades');
    const its = itemsFromVars({ colores: '2 Vino y Negro', talla: 'M' }, { producto: 'Vestido' });
    assert.deepEqual(its.map((i) => [i.color, i.cantidad]), [['Vino', 2], ['Negro', 1]]);
    assert.match(formText({ modo: 'agencia', nombre: 'Ana', dni: '1', celular: '51912345678', sede: 'X', items: its, total: 175, adelanto: 30 }, { producto: 'Vestido' }), /Color: 2 Vino, Negro[\s\S]*Adelanto: S\/30[\s\S]*Monto restante: S\/145/);
    let r = await call('POST', `/api/stores/${store.id}/pedidos`, { chat_id: c.id, modo: 'lima', nombre: 'Ana Pérez', celular: '911111112', distrito: 'Surco', direccion: 'Av. Primavera 123', items: [{ talla: 'M', color: 'Negro', cantidad: 1 }, { talla: 'M', color: 'Vino', cantidad: 1 }] });
    assert.equal(r.status, 200, JSON.stringify(r));
    limaOrder = r.pedido;
    assert.equal(limaOrder.total, 139);
    assert.equal(limaOrder.status, 'nuevo');
    assert.equal(limaOrder.celular, '51911111112');
    assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(limaOrder.entrega));
    assert.equal(limaOrder.number, 2);
    r = await call('GET', `/api/pedidos/${limaOrder.id}`);
    assert.ok(r.texto, JSON.stringify(r));
    assert.match(r.texto, /✅ AGENDADO · Pedido #2/);
    assert.match(r.texto, /Surco/);
    assert.equal((await call('PATCH', `/api/pedidos/${limaOrder.id}`, { status: 'recogido' })).status, 400, 'estado de agencia no vale en Lima');
  });
  await step('Compra a Meta: se avisa con el anuncio de origen, una sola vez', async () => {
    let r = await call('PATCH', `/api/stores/${store.id}/capi`, { on: true });
    assert.equal(r.status, 200, JSON.stringify(r));
    assert.equal(r.capi.on, true);
    assert.equal(r.capi.dataset, 'DS777');
    // al prender, revisa los pedidos de los últimos días que no se avisaron
    assert.ok(r.reenvio && typeof r.reenvio.revisados === 'number', JSON.stringify(r));
    assert.equal(r.reenvio.error, null);
    // clienta que llegó por anuncio (tiene ctwa_clid) → Purchase con su valor
    r = await call('POST', `/api/stores/${store.id}/pedidos`, { chat_id: botChat.id, modo: 'lima', nombre: 'Prueba Meta', distrito: 'Lince', direccion: 'Av. 1', items: [{ talla: 'S', color: 'Negro', cantidad: 1 }], forzar: true });
    // pedido Nuevo (sin agendar) → todavía no se avisa
    await new Promise((res) => setTimeout(res, 1500));
    assert.ok(!calls.some((x) => x.path === 'DS777/events' && x.body?.data?.[0]?.event_id === `ctw-${store.id}-${r.pedido.id}`), 'sin agendar no se manda');
    const t0 = Date.now();
    await call('PATCH', `/api/pedidos/${r.pedido.id}`, { status: 'confirmado' });
    const ev = await until(async () => calls.find((x) => x.path === 'DS777/events' && x.body?.data?.[0]?.event_id === `ctw-${store.id}-${r.pedido.id}`));
    const d = ev.body.data[0];
    assert.equal(d.custom_data.value, r.pedido.total);
    assert.ok(Math.abs(d.event_time * 1000 - t0) < 5000, 'hora en que se agendó');
    assert.equal(d.event_name, 'Purchase');
    assert.equal(d.action_source, 'business_messaging');
    assert.equal(d.messaging_channel, 'whatsapp');
    assert.equal(d.user_data.ctwa_clid, 'abc');
    assert.equal(d.user_data.whatsapp_business_account_id, WABA_ID);
    assert.equal(d.custom_data.currency, 'PEN');
    await until(async () => (await call('GET', `/api/pedidos/${r.pedido.id}`)).events.some((e) => /Compra avisada a Meta/.test(e.detail)));
    // clienta sin anuncio → no se manda
    const before = calls.filter((x) => x.path === 'DS777/events').length;
    const c2 = (await call('GET', `/api/stores/${store.id}/chats?limit=200`)).chats.find((x) => !x.ad_id);
    const r2 = await call('POST', `/api/stores/${store.id}/pedidos`, { chat_id: c2.id, modo: 'lima', nombre: 'Sin anuncio', distrito: 'Lince', direccion: 'Av. 2', items: [{ talla: 'S', color: 'Negro', cantidad: 1 }], forzar: true });
    await call('PATCH', `/api/pedidos/${r2.pedido.id}`, { status: 'confirmado' });
    await until(async () => (await call('GET', `/api/pedidos/${r2.pedido.id}`)).events.some((e) => /no llegó por un anuncio/.test(e.detail)));
    assert.equal(calls.filter((x) => x.path === 'DS777/events').length, before);
    const cfg = await call('GET', `/api/stores/${store.id}/pedidos-config`);
    assert.equal(cfg.capi.last.ok, true);
    // se borran para no cambiar las cuentas de las pruebas siguientes
    for (const id of [r.pedido.id, r2.pedido.id]) assert.equal((await call('DELETE', `/api/pedidos/${id}`)).ok, true);
    assert.equal((await call('PATCH', `/api/stores/${store.id}/capi`, { on: false })).capi.on, false);
  });
  await step('Publicidad y ganancia: gasto de Meta/TikTok, CPA y ganancia estimada', async () => {
    const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    assert.equal((await call('PUT', `/api/stores/${store.id}/gasto-ads`, { day: hoy, platform: 'google', monto: 5 })).status, 400);
    // antes de empezar pregunta el costo de la prenda (una vez por tienda)
    assert.equal((await call('GET', `/api/stores/${store.id}/ganancia?desde=${hoy}&hasta=${hoy}`)).pedir_costo, 'nuevo');
    let r = await call('PATCH', `/api/stores/${store.id}/costos`, { costo: '30', packaging: 1, envio_lima: 12, envio_prov: 13, tc: 3.8 });
    assert.equal(r.costos.costo, 30);
    assert.equal((await call('GET', `/api/stores/${store.id}/ganancia?desde=${hoy}&hasta=${hoy}`)).pedir_costo, false);
    r = await call('PUT', `/api/stores/${store.id}/gasto-ads`, { day: hoy, filas: [{ platform: 'meta', monto: '50' }, { platform: 'tiktok', moneda: 'USD', monto: '10' }] });
    assert.equal(r.ok, true, JSON.stringify(r));
    const o = await call('POST', `/api/stores/${store.id}/pedidos`, { chat_id: botChat.id, modo: 'lima', nombre: 'Prueba CPA', distrito: 'Lince', direccion: 'Av. 3', items: [{ talla: 'S', color: 'Negro', cantidad: 2 }], forzar: true });
    await call('PATCH', `/api/pedidos/${o.pedido.id}`, { status: 'entregado' });
    const g = await call('GET', `/api/stores/${store.id}/ganancia?desde=${hoy}&hasta=${hoy}`);
    assert.equal(g.totales.gasto, 88, JSON.stringify(g.totales));
    assert.equal(g.totales.meta, 50);
    assert.equal(g.totales.tiktok, 38);
    assert.ok(g.totales.agendados >= 1 && g.totales.entregados >= 1, JSON.stringify(g.totales));
    assert.equal(g.totales.cpa_agendado, Math.round((88 / g.totales.agendados) * 100) / 100);
    const total = (await call('GET', `/api/pedidos/${o.pedido.id}`)).pedido?.total ?? o.pedido.total;
    assert.ok(Math.abs(g.totales.ganancia_real - g.totales.ganancia_est) < 1e-6 || g.totales.pendientes > 0);
    assert.ok(g.dias.length === 1 && g.dias[0].day === hoy);
    assert.ok(total > 0);
    // la franja de arriba muestra el CPA al dueño
    const k = await call('GET', `/api/stores/${store.id}/kpi?p=7d`);
    assert.equal(k.gasto, 88, JSON.stringify(k));
    // todas mis tiendas juntas: suma lo de cada tienda
    const gt = await call('GET', `/api/ganancia-total?desde=${hoy}&hasta=${hoy}`);
    assert.equal(gt.totales.gasto, 88, JSON.stringify(gt.totales));
    assert.ok(gt.tiendas.length >= 1 && gt.tiendas.some((x) => x.id === store.id && x.gasto === 88), JSON.stringify(gt.tiendas));
    assert.equal(gt.totales.agendados, gt.tiendas.reduce((a, x) => a + x.agendados, 0));
    // Elegir a mano cuáles son mis tiendas: solo esas se suman (ids ajenos se ignoran); vacío = regla de siempre
    const mt = await call('PUT', '/api/me/mis-tiendas', { ids: [store.id, 999999] });
    assert.deepEqual(mt.user.mis_tiendas, [store.id]);
    const gt1 = await call('GET', `/api/ganancia-total?desde=${hoy}&hasta=${hoy}`);
    assert.deepEqual(gt1.tiendas.map((x) => x.id), [store.id]);
    const cg = await call('GET', `/api/control-guias?desde=${hoy}&hasta=${hoy}`);
    assert.ok(cg.tiendas.length === 1 && cg.tiendas[0].id === store.id && Array.isArray(cg.filas), JSON.stringify(cg).slice(0, 300));
    assert.equal((await call('PUT', '/api/me/mis-tiendas', { ids: [] })).user.mis_tiendas, null);
    // Orden propio de la lista de tiendas (ids ajenos se ignoran; vacío = orden de siempre)
    const ot = await call('PUT', '/api/me/orden-tiendas', { ids: [store.id, 999999] });
    assert.deepEqual(ot.user.orden_tiendas, [store.id]);
    assert.equal((await call('PUT', '/api/me/orden-tiendas', { ids: [] })).user.orden_tiendas, null);
    // Reportes de todas mis tiendas juntas: resumen, dinero y embudo
    const rt = await call('GET', `/api/reportes-total?tipo=resumen&desde=${hoy}&hasta=${hoy}`);
    assert.ok(rt.tiendas.some((x) => x.id === store.id && !x.error), JSON.stringify(rt.tiendas));
    assert.equal(rt.totales.ventas, rt.tiendas.filter((x) => !x.error).reduce((a, x) => a + x.ventas, 0));
    const rd = await call('GET', `/api/reportes-total?tipo=dinero&desde=${hoy}&hasta=${hoy}`);
    assert.ok(rd.totales && rd.semanas.length === 8 && rd.tiendas.some((x) => x.id === store.id), JSON.stringify(rd).slice(0, 300));
    const re2 = await call('GET', `/api/reportes-total?tipo=embudo&desde=${hoy}&hasta=${hoy}`);
    assert.ok(Array.isArray(re2.etapas) && re2.tiendas.length >= 1, JSON.stringify(re2).slice(0, 300));
    // borrar el gasto: monto vacío
    await call('PUT', `/api/stores/${store.id}/gasto-ads`, { day: hoy, filas: [{ platform: 'meta', monto: '' }, { platform: 'tiktok', monto: '' }] });
    assert.equal((await call('GET', `/api/stores/${store.id}/ganancia?desde=${hoy}&hasta=${hoy}`)).totales.gasto, 0);
    assert.equal((await call('DELETE', `/api/pedidos/${o.pedido.id}`)).ok, true);
  });
  await step('Gasto de Meta automático: token, palabras por tienda y lectura por campaña', async () => {
    const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const yo = await call('GET', '/api/me');
    const co = yo.companies[0].id;
    const otra = yo.stores.find((s) => s.company_id === co && s.id !== store.id) || await (async () => { const n = await call('POST', `/api/companies/${co}/stores`, { name: 'Jean Sirena prueba' }); return n.stores?.find((x) => x.id === n.store_id); })();
    assert.ok(otra?.id, JSON.stringify(yo.stores.map((x) => [x.id, x.company_id])));
    assert.equal((await call('GET', `/api/companies/${co}/meta-ads`)).conectado, false);
    assert.equal((await call('POST', `/api/companies/${co}/meta-ads/token`, { token: 'abc' })).status, 400);
    await call('PATCH', `/api/companies/${co}/meta-ads`, { palabras: { [store.id]: 'short', [otra.id]: 'sirena' } });
    const r = await call('POST', `/api/companies/${co}/meta-ads/token`, { token: 'adstoken0123456789012345678901234567' });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.cuentas, 2);
    assert.equal(r.info.conectado, true);
    assert.ok(!JSON.stringify(r.info).includes('adstoken0123'), 'el token no se devuelve');
    assert.ok(r.info.sin_tienda.some((x) => x.campana === 'campaña rara'), JSON.stringify(r.info.sin_tienda));
    const g1 = await call('GET', `/api/stores/${store.id}/gasto-ads?desde=${hoy}&hasta=${hoy}`);
    assert.equal(g1.gastos.find((x) => x.platform === 'meta')?.amount, 47.5, JSON.stringify(g1)); // 40.50 + 5 + 2 (por su anuncio y su campaña)
    const g2 = await call('GET', `/api/stores/${otra.id}/gasto-ads?desde=${hoy}&hasta=${hoy}`);
    assert.equal(g2.gastos.find((x) => x.platform === 'meta')?.amount, 58, JSON.stringify(g2)); // 20 + US$10 × 3.8
    // leer otra vez no duplica
    const s2 = await call('POST', `/api/companies/${co}/meta-ads/sync`, { dias: 1 });
    assert.equal(s2.campanas, 5, JSON.stringify(s2));
    assert.equal((await call('GET', `/api/stores/${store.id}/gasto-ads?desde=${hoy}&hasta=${hoy}`)).gastos.find((x) => x.platform === 'meta')?.amount, 47.5);
    // se limpia
    const tid = r.info.tokens[0].id;
    assert.equal((await call('DELETE', `/api/companies/${co}/meta-ads/token/${tid}`)).info.conectado, false);
    for (const sid of [store.id, otra.id]) await call('PUT', `/api/stores/${sid}/gasto-ads`, { day: hoy, filas: [{ platform: 'meta', monto: '' }] });
    await call('PATCH', `/api/companies/${co}/meta-ads`, { palabras: { [store.id]: '', [otra.id]: '' } });
  });
  await step('Seguridad: equipos con la cuenta abierta, cabeceras y archivos protegidos', async () => {
    const se = await call('GET', '/api/me/sesiones');
    assert.ok(se.sesiones.length >= 1 && se.sesiones.some((x) => x.actual), JSON.stringify(se));
    assert.ok(!JSON.stringify(se).includes('sc_sess'));
    const r = await fetch(`${BASE}/api/state`, { headers: { cookie } });
    assert.match(r.headers.get('strict-transport-security') || '', /max-age/);
    assert.equal(r.headers.get('x-frame-options'), 'SAMEORIGIN');
    assert.ok(r.headers.get('server-timing'));
    // No se puede cerrar este mismo equipo por esa vía
    const yo = se.sesiones.find((x) => x.actual);
    const er = await fetch(`${BASE}/api/me/sesiones/cerrar`, { method: 'POST', headers: { cookie, 'x-crm': '1', 'content-type': 'application/json' }, body: JSON.stringify({ id: yo.id }) });
    assert.equal(er.status, 400);
  });
  await step('Gestión Shalom: guía en fila, llegó a la agencia, captura → 🔑 para la asesora', async () => {
    const WA = '51916666666';
    const toWa = () => calls.filter((x) => x.path === `${PHONE_ID}/messages` && x.body.to === WA);
    await hook(md({ contacts: [{ profile: { name: 'Lucía Shalom' }, wa_id: WA }], messages: [{ from: WA, id: 'wamid.SH1', timestamp: ts(), type: 'text', text: { body: 'hola' } }] }));
    const ch = await until(async () => (await call('GET', `/api/stores/${store.id}/chats?q=916666666`)).chats[0]);
    await call('PATCH', `/api/stores/${store.id}/autos/enviado`, { on: true });
    await call('PATCH', `/api/stores/${store.id}/autos/en_agencia`, { on: true });
    const p = (await call('POST', `/api/stores/${store.id}/pedidos`, { chat_id: ch.id, modo: 'agencia', nombre: 'Lucía Pérez', celular: '916666666', dni: '45678911', ciudad: 'Trujillo', sede: 'TRUJILLO AV ESPAÑA', items: [{ talla: 'M', color: 'Negro', cantidad: 2 }], adelanto: 30, forzar: true })).pedido;
    await call('PATCH', `/api/pedidos/${p.id}`, { status: 'validado' });
    const n0 = toWa().length;
    await call('PATCH', `/api/pedidos/${p.id}`, { status: 'enviado' });
    assert.equal(toWa().length, n0, 'la guía va en fila, no sale al instante');
    await call('POST', '/__test/jobs');
    const g = await until(async () => toWa().length > n0 && toWa().pop());
    assert.match(g.body.text.body, /enviado con éxito por Shalom/);
    assert.match(g.body.text.body, /Trujillo Av España/);
    assert.match(g.body.text.body, /Respóndeme \*OK\*/);
    // Responde «OK»: abre la ventana, no se le contesta y no queda como «te necesita»
    const nOk = toWa().length;
    await hook(md({ contacts: [{ profile: { name: 'Lucía Shalom' }, wa_id: WA }], messages: [{ from: WA, id: 'wamid.SHok', timestamp: ts(), type: 'text', text: { body: 'Ok gracias 👍' } }] }));
    await until(async () => (await call('GET', `/api/stores/${store.id}/chats?filter=shalom`)).chats.find((x) => x.id === ch.id && x.unread === 0 && /Ok gracias/.test(x.last_preview || '')));
    await new Promise((r) => setTimeout(r, 600));
    assert.equal(toWa().length, nOk, 'al OK no se le responde');
    // Todavía no llega: «¿ya llegó?» → el bot responde que va en camino; la foto de sus prendas NO es «pide su clave»
    await hook(md({ contacts: [{ profile: { name: 'Lucía Shalom' }, wa_id: WA }], messages: [{ from: WA, id: 'wamid.SHq', timestamp: ts(), type: 'text', text: { body: 'Hola, ¿ya llegó mi pedido?' } }] }));
    const vc = await until(async () => {
      await call('POST', '/__test/jobs');
      return toWa().slice(nOk).find((x) => /va en camino a Trujillo Av España/.test(x.body.text?.body || ''));
    });
    assert.match(vc.body.text.body, /te avisamos por aquí/);
    assert.match(globalThis.__provSystem, /YA SALIÓ/);
    assert.ok(!/1010|5050/.test(globalThis.__provSystem), 'la IA no recibe ninguna clave');
    // Pide la clave antes de que llegue: la IA le explica que primero llega y abona; sin 🔑
    const nCl = toWa().length;
    await hook(md({ contacts: [{ profile: { name: 'Lucía Shalom' }, wa_id: WA }], messages: [{ from: WA, id: 'wamid.SHcl', timestamp: ts(), type: 'text', text: { body: '¿Y mi clave?' } }] }));
    const cl = await until(async () => {
      await call('POST', '/__test/jobs');
      return toWa().slice(nCl).find((x) => /termines de abonar/.test(x.body.text?.body || ''));
    });
    assert.ok(cl);
    assert.ok(!(await call('GET', `/api/stores/${store.id}/chats?filter=shalom`)).chats.find((x) => x.id === ch.id).clave_at, 'sin 🔑 antes de que llegue');
    await hook(md({ contacts: [{ profile: { name: 'Lucía Shalom' }, wa_id: WA }], messages: [{ from: WA, id: 'wamid.SHpr', timestamp: ts(), type: 'image', image: { id: 'MEDIA_PRENDA', mime_type: 'image/jpeg' } }] }));
    await until(async () => (await call('GET', `/api/stores/${store.id}/chats?filter=shalom`)).chats.find((x) => x.id === ch.id && x.unread > 0));
    await new Promise((r) => setTimeout(r, 400));
    const cbp = await call('GET', '/api/cobranzas');
    assert.equal(cbp.lista.find((x) => x.chat_id === ch.id)?.pide_clave, false, 'una foto de prendas no pide clave');
    assert.ok(!(await call('GET', `/api/stores/${store.id}/chats?filter=shalom`)).chats.find((x) => x.id === ch.id).clave_at, 'sin 🔑');
    // 🆘 Por resolver: ya compró y pide cambiar de agencia → queda arriba hasta que alguien toque «Ya lo resolví»
    await hook(md({ contacts: [{ profile: { name: 'Lucía Shalom' }, wa_id: WA }], messages: [{ from: WA, id: 'wamid.SHres', timestamp: ts(), type: 'text', text: { body: 'Disculpa, quiero cambiar mi agencia a la de Mansiche' } }] }));
    const rs = await until(async () => (await call('GET', `/api/stores/${store.id}/chats?filter=resolver`)).chats.find((x) => x.id === ch.id));
    assert.equal(rs.resolver_motivo, 'sede', JSON.stringify(rs));
    assert.match(rs.resolver_txt || '', /Mansiche/);
    assert.ok((await call('GET', `/api/stores/${store.id}/chats`)).chats.some((x) => x.id === ch.id && x.resolver_at), 'sale en la primera carga');
    assert.ok((await call('GET', '/api/cobranzas')).lista.find((x) => x.chat_id === ch.id)?.resolver_at, 'y en Provincia');
    const rok = await call('POST', `/api/chats/${ch.id}/resolver`, {});
    assert.ok(!rok.resolver_at && rok.resuelto_at, JSON.stringify(rok));
    assert.ok(!(await call('GET', `/api/stores/${store.id}/chats?filter=resolver`)).chats.some((x) => x.id === ch.id));
    // Paga el saldo ANTES de que llegue: se le agradece, no se le promete la clave «enseguida» y no sale el 🔑 todavía
    const nPa = toWa().length;
    await hook(md({ contacts: [{ profile: { name: 'Lucía Shalom' }, wa_id: WA }], messages: [{ from: WA, id: 'wamid.SHpa', timestamp: ts(), type: 'image', image: { id: 'MEDIA_IMG1', mime_type: 'image/jpeg' } }] }));
    const pa = await until(async () => toWa().slice(nPa).find((x) => /Recibimos tu captura/.test(x.body.text?.body || '')));
    assert.match(pa.body.text.body, /todavía va en camino a Trujillo Av España/);
    assert.ok(!/enseguida/.test(pa.body.text.body), 'no promete la clave enseguida');
    assert.ok(!(await call('GET', `/api/stores/${store.id}/chats?filter=shalom`)).chats.find((x) => x.id === ch.id).clave_at, 'sin 🔑 hasta que llegue');
    // …pero el equipo SÍ se entera: aviso «💸 mandó su pago» y en Provincia sale marcado
    assert.ok(JSON.stringify(await call('GET', `/api/stores/${store.id}/avisos`)).includes('mandó su pago'), 'aviso del pago antes de llegar');
    assert.equal((await call('GET', '/api/cobranzas')).lista.find((x) => x.chat_id === ch.id)?.pago_antes, true);
    await call('PATCH', `/api/pedidos/${p.id}`, { status: 'en_agencia' });
    await call('POST', '/__test/jobs?shift=' + 2 * 60e3);
    const a = await until(async () => toWa().find((x) => /ya te espera en la agencia/.test(x.body.text?.body || '')));
    // Recordatorios todos los días: día 1 una vez, día 2 dos veces, días 3 a 7 tres veces + aviso al equipo
    const oj = (await (await fetch(`${BASE}/__test/order-jobs/${p.id}`)).json()).jobs.filter((x) => !x.canceled_at);
    const cnt = (k) => oj.filter((x) => x.kind === k).length;
    for (const d of [1, 2, 3, 4, 5, 6, 7]) assert.equal(cnt(`cobro:${d}`), 5, `día ${d} ${JSON.stringify(oj)}`);
    assert.equal(cnt('cobro7'), 1);
    assert.match(a.body.text.body, /buenos días|buenas tardes|buenas noches/);
    assert.match(a.body.text.body, /ya recibimos la captura de tu pago/, 'si ya pagó no se le vuelve a pedir');
    assert.match(a.body.text.body, /te pasamos tu clave/);
    assert.match(a.body.text.body, /Escríbenos con tiempo antes de ir a la agencia/);
    const { templateFrom, TEXTO_EN_AGENCIA } = await import('../src/automations.js');
    const tf = templateFrom({ text: TEXTO_EN_AGENCIA }, {});
    assert.ok(!/antes de ir|⏰/.test(tf.body) && /\{\{1\}\}/.test(tf.body), 'la plantilla no lleva la nota ⏰: ' + tf.body);
    // (27 dic) La pidió en camino: al llegar entra sola a 🔑 «Piden su clave» y no sale aunque el equipo le escriba otra cosa
    const enCarpeta = async () => (await call('GET', '/api/cobranzas')).lista.find((x) => x.chat_id === ch.id);
    const enLista = async () => (await call('GET', `/api/stores/${store.id}/chats`)).chats.find((x) => x.id === ch.id)?.pide_clave_at;
    assert.equal((await enCarpeta()).pide_clave, true, 'al llegar entra a la carpeta');
    await call('POST', `/api/chats/${ch.id}/messages`, { text: 'Cuando abones te paso la clave, linda' });
    assert.equal((await enCarpeta()).pide_clave, true, 'el equipo contestó sin darle la clave: sigue');
    assert.equal((await enCarpeta()).clave_avisa, false, 'sin aviso flotante');
    // La vuelve a pedir y contesta el bot: sigue en la carpeta (también en Chats)
    const nBot = toWa().length;
    await hook(md({ contacts: [{ profile: { name: 'Lucía Shalom' }, wa_id: WA }], messages: [{ from: WA, id: 'wamid.SHcl2', timestamp: ts(), type: 'text', text: { body: 'Me pasa la clave por favor' } }] }));
    await until(async () => {
      await call('POST', '/__test/jobs');
      return toWa().length > nBot;
    });
    assert.equal((await enCarpeta()).pide_clave, true, 'contestó el bot: sigue');
    assert.ok(await enLista(), 'y en Chats');
    // Manda la captura del saldo: el bot no da la clave, dice que la asesora se la manda y queda 🔑 arriba
    await hook(md({ contacts: [{ profile: { name: 'Lucía Shalom' }, wa_id: WA }], messages: [{ from: WA, id: 'wamid.SH2', timestamp: ts(), type: 'image', image: { id: 'MEDIA_IMG1', mime_type: 'image/jpeg' } }] }));
    const rep = await until(async () => toWa().find((x) => /te mandará la clave enseguida/.test(x.body.text?.body || '')));
    assert.ok(rep);
    const sh = await call('GET', `/api/stores/${store.id}/chats?filter=shalom`);
    const c2 = sh.chats.find((x) => x.id === ch.id);
    assert.ok(c2 && c2.clave_at && c2.shalom === 'en_agencia', JSON.stringify(c2));
    const av = await call('GET', `/api/stores/${store.id}/avisos`);
    assert.ok(JSON.stringify(av).includes('mandó su captura'), 'aviso para el equipo');
    // Cobranzas: todas las tiendas juntas, la que pide clave arriba
    const cb = await call('GET', '/api/cobranzas');
    assert.equal(cb.lista[0].chat_id, ch.id, JSON.stringify(cb.lista[0]));
    assert.equal(cb.lista[0].pide_clave, true);
    assert.ok(cb.lista[0].saldo > 0);
    assert.equal(typeof cb.interno, 'boolean');
    // 📞 Para hacer hoy: llamada de provincia con su resultado (no cuenta en la franja de llamadas de ventas)
    await call('POST', `/api/chats/${ch.id}/llamada`, { label: 'PROVINCIA', result: 'no_contesto' });
    const cbl = (await call('GET', '/api/cobranzas')).lista.find((x) => x.chat_id === ch.id);
    assert.equal(cbl.llamada_res, 'no_contesto');
    assert.ok(cbl.llamada_at > 0 && cbl.llamada_por, JSON.stringify(cbl));
    assert.equal((await call('POST', `/api/chats/${ch.id}/llamada`, { label: 'PROVINCIA', result: 'va_dia' })).status, 400);
    assert.equal(typeof (await call('POST', '/__test/jobs?demoras=1')).demoras, 'number', 'aviso de demora corre');
    // 🟢 Provincia en Chats: la clienta sale con su estado (prov) y el filtro la encuentra
    const pv = await call('GET', `/api/stores/${store.id}/chats?filter=provincia`);
    const pvc = pv.chats.find((x) => x.id === ch.id);
    assert.ok(pvc && ['enviado', 'en_camino', 'en_agencia'].includes(pvc.prov), JSON.stringify(pvc && pvc.prov));
    // «Lo recojo el sábado»: se anota, se responde una vez y en Cobranzas sale el día
    const nd = toWa().length;
    await hook(md({ contacts: [{ profile: { name: 'Lucía Shalom' }, wa_id: WA }], messages: [{ from: WA, id: 'wamid.SHdia', timestamp: ts(), type: 'text', text: { body: 'lo recojo pasado mañana' } }] }));
    const an = await until(async () => toWa().slice(nd).find((x) => /Anotado/.test(x.body.text?.body || '')));
    assert.match(an.body.text.body, /te escribo para recordarte/);
    const cb2 = await call('GET', '/api/cobranzas');
    assert.ok(cb2.lista.find((x) => x.chat_id === ch.id)?.recoge_at > Date.now(), 'Cobranzas muestra el día');
    // Con su día elegido: nada antes de ese día; ese día «hoy es el día» y después siguen
    const oj2 = (await (await fetch(`${BASE}/__test/order-jobs/${p.id}`)).json()).jobs.filter((x) => !x.canceled_at && !x.done_at);
    const dj = oj2.find((x) => x.kind === 'cobro_dia');
    assert.ok(dj, JSON.stringify(oj2));
    assert.ok(oj2.filter((x) => x.kind.startsWith('cobro:')).every((x) => x.run_at > dj.run_at), 'ningún recordatorio antes de su día');
    assert.ok(oj2.some((x) => x.kind.startsWith('cobro:')), 'después de su día siguen');
    // Una segunda foto no repite la respuesta
    const nr = toWa().length;
    await hook(md({ contacts: [{ profile: { name: 'Lucía Shalom' }, wa_id: WA }], messages: [{ from: WA, id: 'wamid.SH3', timestamp: ts(), type: 'image', image: { id: 'MEDIA_IMG1', mime_type: 'image/jpeg' } }] }));
    await new Promise((r) => setTimeout(r, 800));
    assert.equal(toWa().length, nr);
    // La asesora le da la clave: ya no sale «🔑 pide su clave», ni aunque ella mande la foto de su pedido después
    await call('POST', `/api/chats/${ch.id}/messages`, { text: '🔑 Tu clave para recoger tu pedido en la agencia es: *1234*' });
    const cb3 = await call('GET', '/api/cobranzas');
    assert.equal(cb3.lista.find((x) => x.chat_id === ch.id)?.pide_clave, false, 'tras darle la clave');
    assert.ok(!(await enLista()), 'sale también de Chats');
    await hook(md({ contacts: [{ profile: { name: 'Lucía Shalom' }, wa_id: WA }], messages: [{ from: WA, id: 'wamid.SH4', timestamp: ts(), type: 'image', image: { id: 'MEDIA_PRENDA', mime_type: 'image/jpeg' } }] }));
    // (17 dic) Con la clave dada el chat no se vuelve a abrir: su foto queda leída, sin 🔑 ni 💸
    await until(async () => (await call('GET', `/api/stores/${store.id}/chats?filter=shalom`)).chats.find((x) => x.id === ch.id && x.last_dir === 'in' && x.unread === 0));
    const cb4 = await call('GET', '/api/cobranzas');
    assert.equal(cb4.lista.find((x) => x.chat_id === ch.id)?.pide_clave, false, 'su foto después de la clave no vuelve a pedirla');
    const c4 = cb4.lista.find((x) => x.chat_id === ch.id);
    assert.ok(c4.clave_dada && !c4.escribio && !c4.pago_antes, JSON.stringify(c4));
    // Solo 3 quejas alertan tras la clave: «la clave es incorrecta» → 🆘
    await hook(md({ contacts: [{ profile: { name: 'Lucía Shalom' }, wa_id: WA }], messages: [{ from: WA, id: 'wamid.SH5', timestamp: ts(), type: 'text', text: { body: 'En la agencia me dicen que la clave es incorrecta' } }] }));
    const rk = await until(async () => (await call('GET', `/api/stores/${store.id}/chats?filter=resolver`)).chats.find((x) => x.id === ch.id && x.resolver_motivo === 'clave_mal'));
    assert.ok(rk, 'clave incorrecta = 🆘');
    const c5 = (await call('GET', '/api/cobranzas')).lista.find((x) => x.chat_id === ch.id);
    assert.ok(c5.escribio, JSON.stringify(c5));
    await call('POST', `/api/chats/${ch.id}/resolver`, {});
    // «Te paso la clave cuando abones» NO cuenta como clave dada (antes la marcaba y su captura ya no avisaba)
    const chk = await call('POST', `/api/chats/${ch.id}/messages`, { text: 'Cuando abones te paso la clave, linda' });
    assert.ok(chk);
    // 📋 Control de guías: el pedido sale como Enviado (tiene guía) con su paso
    const hoyL = new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10);
    const ctl = await call('GET', `/api/control-guias?desde=${hoyL}&hasta=${hoyL}`);
    const fc = ctl.filas.find((x) => x.id === p.id);
    assert.ok(fc && fc.estado === 'enviado' && fc.proceso && ['camino', 'agencia', 'abonar'].includes(fc.etapa) && typeof fc.saldo === 'number', JSON.stringify(ctl).slice(0, 600));
    await call('PATCH', `/api/stores/${store.id}/autos/enviado`, { on: false });
    await call('PATCH', `/api/stores/${store.id}/autos/en_agencia`, { on: false });
    assert.equal((await call('DELETE', `/api/pedidos/${p.id}`)).ok, true);
  });
  await step('🔑 Piden su clave: sin pagar y contestada por el bot, sigue en la carpeta hasta que se le da', async () => {
    const WA = '51916660001';
    const toWa = () => calls.filter((x) => x.path === `${PHONE_ID}/messages` && x.body.to === WA);
    const dice = (id, body) => hook(md({ contacts: [{ profile: { name: 'Nora Clave' }, wa_id: WA }], messages: [{ from: WA, id, timestamp: ts(), type: 'text', text: { body } }] }));
    await dice('wamid.CK1', 'hola');
    const ch = await until(async () => (await call('GET', `/api/stores/${store.id}/chats?q=916660001`)).chats[0]);
    const p = (await call('POST', `/api/stores/${store.id}/pedidos`, { chat_id: ch.id, modo: 'agencia', nombre: 'Nora Clave Ríos', celular: '916660001', dni: '45678922', ciudad: 'Trujillo', sede: 'TRUJILLO AV ESPAÑA', items: [{ talla: 'M', color: 'Negro', cantidad: 2 }], adelanto: 30, forzar: true })).pedido;
    for (const status of ['validado', 'enviado', 'en_agencia']) await call('PATCH', `/api/pedidos/${p.id}`, { status });
    const fila = async () => (await call('GET', '/api/cobranzas')).lista.find((x) => x.chat_id === ch.id);
    assert.equal((await fila()).pide_clave, false, 'todavía no la pide');
    const n = toWa().length;
    await dice('wamid.CK2', 'Buenas, me pasa mi clave para recoger');
    await until(async () => {
      await call('POST', '/__test/jobs');
      return toWa().slice(n).some((x) => /abonar/.test(x.body.text?.body || ''));
    });
    const f = await fila();
    assert.ok(f.pide_clave && !f.clave_pagado && !f.clave_avisa, JSON.stringify(f));
    // Se le da: recién ahí sale
    await call('POST', `/api/chats/${ch.id}/messages`, { text: 'Tu clave para recoger es 1234' });
    assert.equal((await fila()).pide_clave, false);
    assert.equal((await fila()).clave_dada, true);
    assert.equal((await call('DELETE', `/api/pedidos/${p.id}`)).ok, true);
  });
  await step('Guía por WhatsApp: pedir que escriba antes de que se cierre la ventana y mandar la foto de la guía', async () => {
    const WA = '51917771234';
    const toWa = () => calls.filter((x) => x.path === `${PHONE_ID}/messages` && x.body.to === WA);
    const old = String(Math.floor((Date.now() - 21 * 3600e3) / 1000)); // su último mensaje fue hace 21 h
    await hook(md({ contacts: [{ profile: { name: 'Rosa Guía' }, wa_id: WA }], messages: [{ from: WA, id: 'wamid.GV1', timestamp: old, type: 'text', text: { body: 'Ya pagué' } }] }));
    const ch = await until(async () => (await call('GET', `/api/stores/${store.id}/chats?q=917771234`)).chats[0]);
    await call('PATCH', `/api/stores/${store.id}/autos/enviado`, { on: true });
    const p = (await call('POST', `/api/stores/${store.id}/pedidos`, { chat_id: ch.id, modo: 'agencia', nombre: 'Rosa Guía Flores', celular: '917771234', dni: '70000077', ciudad: 'Cusco', sede: 'Cusco Centro', items: [{ talla: 'M', color: 'Negro', cantidad: 1 }], adelanto: 30, forzar: true })).pedido;
    await call('PATCH', `/api/pedidos/${p.id}`, { status: 'validado' });
    const n0 = toWa().length;
    const j1 = await call('POST', '/__test/jobs');
    assert.ok(j1.ventanas >= 1, JSON.stringify(j1));
    const pide = await until(async () => toWa().slice(n0).find((x) => /Escríbeme cualquier cosita/.test(x.body.text?.body || '')));
    assert.match(pide.body.text.body, /Hola Rosa/);
    await call('POST', '/__test/jobs');
    assert.equal(toWa().slice(n0).filter((x) => /Escríbeme cualquier cosita/.test(x.body.text?.body || '')).length, 1, 'no se le repite hasta que escriba');
    // Responde «Holaa»: se le agradece y no queda para la asesora
    await hook(md({ contacts: [{ profile: { name: 'Rosa Guía' }, wa_id: WA }], messages: [{ from: WA, id: 'wamid.GV2', timestamp: ts(), type: 'text', text: { body: 'Holaa' } }] }));
    await until(async () => toWa().find((x) => /Apenas salga tu pedido te mando tu guía/.test(x.body.text?.body || '')));
    const c1 = (await call('GET', `/api/stores/${store.id}/chats?q=917771234`)).chats[0];
    assert.equal(c1.unread, 0);
    // Se sube la foto de la guía: con la ventana abierta el aviso sale como FOTO con el texto debajo
    const fd = new FormData();
    fd.append('fotos', new Blob([IMG2], { type: 'image/png' }), 'guia-rosa.png');
    const ft = await call('POST', `/api/stores/${store.id}/envios/fotos`, undefined, { form: fd });
    assert.equal(ft.resultados[0].ok, true, JSON.stringify(ft));
    await call('POST', '/__test/jobs?shift=' + 2 * 60e3);
    const foto = await until(async () => toWa().find((x) => x.body.type === 'image'));
    assert.match(foto.body.image.caption, /enviado con éxito por Shalom/);
    const ped = (await call('GET', `/api/pedidos/${p.id}`)).pedido;
    assert.ok(ped.guia_foto_at, 'la foto quedó marcada como enviada');
    await call('PATCH', `/api/stores/${store.id}/autos/enviado`, { on: false });
    assert.equal((await call('DELETE', `/api/pedidos/${p.id}`)).ok, true);
  });
  await step('Lima no entregado: el motivo decide si le escribimos; responde con un día y se agenda solo; 📞 el motorizado la llama', async () => {
    const WA = '51917772345';
    const toWa = () => calls.filter((x) => x.path === `${PHONE_ID}/messages` && x.body.to === WA);
    const txt = (x) => x.body.text?.body || '';
    await hook(md({ contacts: [{ profile: { name: 'Karina Lima' }, wa_id: WA }], messages: [{ from: WA, id: 'wamid.RC1', timestamp: ts(), type: 'text', text: { body: 'Hola, ya confirmé' } }] }));
    const ch = await until(async () => (await call('GET', `/api/stores/${store.id}/chats?q=917772345`)).chats[0]);
    const nuevo = async (nombre) => {
      const p = (await call('POST', `/api/stores/${store.id}/pedidos`, { chat_id: ch.id, modo: 'lima', nombre, celular: '917772345', distrito: 'Los Olivos', direccion: 'Av. Lima 1', total: 139, items: [{ producto: 'Pantalón formal', talla: 'M', color: 'Negro', cantidad: 2 }], forzar: true })).pedido;
      await call('PATCH', `/api/pedidos/${p.id}`, { status: 'confirmado' });
      return p;
    };
    const p = await nuevo('Karina Lima Paz');
    // 🔎 Se la encuentra por nombre (sin tildes), por celular y por n.º de pedido
    assert.ok((await call('GET', '/api/motos/buscar?q=karina paz')).lista.some((x) => x.order_id === p.id), 'por nombre');
    assert.ok((await call('GET', '/api/motos/buscar?q=772345')).lista.some((x) => x.order_id === p.id), 'por celular');
    // 📞 El motorizado no la ubica: se le escribe al toque (una vez cada 10 min)
    let n0 = toWa().length;
    const ll = await call('POST', '/api/motos/llamada', { order_id: p.id, store_id: store.id });
    assert.equal(ll.ok, true, JSON.stringify(ll));
    assert.ok(toWa().slice(n0).some((x) => /intentando comunicarse contigo/.test(txt(x)) && /atenta a tu celular/.test(txt(x))));
    assert.ok((await call('POST', '/api/motos/llamada', { order_id: p.id, store_id: store.id })).ya, 'no se repite enseguida');
    // ✖ No contestó → le escribimos para volver a agendar + 2 mensajes más y aviso al equipo programados
    n0 = toWa().length;
    const r1 = await call('POST', '/api/motos/resultado', { order_id: p.id, store_id: store.id, estado: 'no_entregado', motivo: 'no_contesto' });
    assert.equal(r1.recup, true, JSON.stringify(r1));
    assert.ok(toWa().slice(n0).some((x) => /no pudimos comunicarnos contigo/.test(txt(x))), 'mensaje para recuperar');
    let pd = (await call('GET', `/api/pedidos/${p.id}`)).pedido;
    assert.equal(pd.status, 'reprogramado');
    assert.equal(pd.recup, 'activa');
    const jobs = (await (await fetch(`${BASE}/__test/order-jobs/${p.id}`)).json()).jobs.filter((x) => !x.canceled_at && !x.done_at).map((x) => x.kind);
    assert.deepEqual(jobs.sort(), ['recup:2', 'recup:3', 'recup:fin'], JSON.stringify(jobs));
    const hoyK = new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10);
    const tb = await call('GET', `/api/motos/tablero?dia=${hoyK}`);
    assert.ok(tb.recup.some((x) => x.order_id === p.id && x.recup === 'activa' && x.motivo === 'no_contesto'), JSON.stringify(tb.recup));
    // Responde «Mañana sí puedo» → se agenda solo para mañana (o el siguiente día de reparto) y se le confirma
    n0 = toWa().length;
    await hook(md({ contacts: [{ profile: { name: 'Karina Lima' }, wa_id: WA }], messages: [{ from: WA, id: 'wamid.RC2', timestamp: ts(), type: 'text', text: { body: 'Mañana sí puedo, disculpa' } }] }));
    const ok = await until(async () => toWa().slice(n0).find((x) => /Te llevamos tu pedido/.test(txt(x))));
    assert.match(txt(ok), /S\/139/);
    pd = (await call('GET', `/api/pedidos/${p.id}`)).pedido;
    assert.equal(pd.recup, 'recuperada');
    assert.ok(pd.entrega > hoyK, pd.entrega);
    assert.ok(!(await (await fetch(`${BASE}/__test/order-jobs/${p.id}`)).json()).jobs.some((x) => x.kind.startsWith('recup:') && !x.canceled_at && !x.done_at), 'se cancelan los mensajes que faltaban');
    const tb2 = await call('GET', `/api/motos/tablero?dia=${pd.entrega}`);
    assert.ok(tb2.filas.some((x) => x.order_id === p.id), 'sale en los pedidos de ese día');
    // 📋 Planilla para Google Sheets: enlace secreto + datos del día (el reagendado sale en «Para el …»)
    const sh = await call('GET', '/api/motos/sheet');
    assert.match(sh.url, /\/planilla\/\d+\/[a-z0-9]{16,}$/);
    assert.match(sh.script, /function instalar/);
    const camino = sh.url.replace(/^https?:\/\/[^/]+/, '');
    const pl = await (await fetch(`${BASE}${camino}?dia=${hoyK}`)).json();
    assert.ok(pl.titulo && Array.isArray(pl.motos), JSON.stringify(pl).slice(0, 300));
    assert.ok(pl.otro_dia.some((g) => g.filas.some((x) => x.id === p.id)), JSON.stringify(pl.otro_dia));
    assert.equal((await fetch(`${BASE}${camino.replace(/[a-z0-9]+$/, 'x'.repeat(20))}`)).status, 403);
    // Domingo sin reparto: el día va vacío para que la hoja no cree su pestaña
    {
      let t = Date.parse(`${hoyK}T12:00:00-05:00`);
      while (new Date(t).getUTCDay() !== 0) t += 864e5;
      const dom = await (await fetch(`${BASE}${camino}?dia=${new Date(t).toISOString().slice(0, 10)}`)).json();
      assert.ok(dom.sin_reparto && /^DOMINGO/.test(dom.titulo), JSON.stringify(dom).slice(0, 300));
      assert.ok(!dom.motos.some((g) => g.filas.length) && !dom.sin_moto.length && !dom.impresos && !dom.agendados.length && !dom.quitados.length);
      const lun = await (await fetch(`${BASE}${camino}?dia=${new Date(t + 864e5).toISOString().slice(0, 10)}`)).json();
      assert.ok(!lun.sin_reparto, 'el lunes sí sale');
    }
    // La hoja muestra los AGENDADOS con su estado de empaque y desde la hoja se elige el motorizado
    {
      const mh = await call('POST', '/api/motos', { nombre: 'Hoja Prueba' });
      const p3 = await nuevo('Karina Hoja Ruiz');
      let dh = null;
      let ph = null;
      for (let k = 0; k < 4 && !dh; k++) {
        const dk = new Date(Date.now() + k * 864e5 - 5 * 3600e3).toISOString().slice(0, 10);
        ph = await (await fetch(`${BASE}${camino}?dia=${dk}`)).json();
        if ((ph.agendados || []).some((x) => x.id === p3.id)) dh = dk;
      }
      assert.ok(dh, 'sale en agendados ' + JSON.stringify(ph).slice(0, 300));
      assert.equal(ph.agendados.find((x) => x.id === p3.id).despacho, 'FALTA IMPRIMIR');
      assert.ok(ph.motos_nombres.includes('Hoja Prueba'));
      const post = (b) => fetch(`${BASE}${camino}/asignar`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
      assert.match((await post({ id: p3.id, moto: 'Nadie', dia: dh })).error || '', /No hay un motorizado/);
      const as = await post({ id: p3.id, moto: 'hoja prueba', dia: dh });
      assert.ok(as.ok && as.moto === 'Hoja Prueba', JSON.stringify(as));
      ph = await (await fetch(`${BASE}${camino}?dia=${dh}`)).json();
      assert.ok(!ph.agendados.some((x) => x.id === p3.id));
      assert.ok(ph.motos.find((g) => g.nombre === 'Hoja Prueba').filas.some((x) => x.id === p3.id));
      assert.ok((await post({ id: p3.id, moto: '', dia: dh })).ok);
      ph = await (await fetch(`${BASE}${camino}?dia=${dh}`)).json();
      assert.ok(ph.agendados.some((x) => x.id === p3.id), 'quitado vuelve a agendados');
      // Desde Control Total («📋 Agendados»): elegir el motorizado por id, sin QR
      const mhId = (await call('GET', `/api/motos/tablero?dia=${dh}`)).motos.find((m) => m.nombre === 'Hoja Prueba').id;
      const ap = await call('POST', '/api/motos/asignar-pedido', { order_id: p3.id, moto_id: mhId, dia: dh });
      assert.equal(ap.moto, 'Hoja Prueba', JSON.stringify(ap));
      assert.equal((await call('GET', `/api/motos/tablero?dia=${dh}`)).filas.find((x) => x.order_id === p3.id)?.moto, 'Hoja Prueba');
      assert.ok((await call('POST', '/api/motos/asignar-pedido', { order_id: p3.id, moto_id: null, dia: dh })).ok);
      assert.ok(!(await call('GET', `/api/motos/tablero?dia=${dh}`)).filas.find((x) => x.order_id === p3.id)?.moto_id, 'se quitó');
      // 🚫 La asesora le quita el ✅ LIMA → deja de estar agendado, sale en rojo en «NO VAN» y la cámara no lo empaca
      const labsH = (await call('GET', `/api/stores/${store.id}/labels`)).labels;
      const lima = labsH.find((l) => l.name === '✅ LIMA');
      await call('PUT', `/api/chats/${ch.id}/labels/${lima.id}`);
      const qd = await call('DELETE', `/api/chats/${ch.id}/labels/${lima.id}`);
      assert.equal(qd.quitado?.id, p3.id, JSON.stringify(qd));
      const p3b = (await call('GET', `/api/pedidos/${p3.id}`)).pedido;
      assert.equal(p3b.status, 'nuevo');
      ph = await (await fetch(`${BASE}${camino}?dia=${dh}`)).json();
      assert.ok(!ph.agendados.some((x) => x.id === p3.id));
      assert.match(ph.quitados.find((x) => x.id === p3.id)?.nota || '', /quitó el ✅ LIMA/);
      const qrH = (await call('POST', '/api/despacho/etiquetas', { pedidos: [{ order_id: p3.id, store_id: store.id }] })).pedidos[0].qr;
      const emH = await call('POST', '/api/despacho/empacar', { code: qrH });
      assert.match(emH.ya_salio || '', /quitó el ✅ LIMA/, JSON.stringify(emH));
      assert.ok(!(await call('GET', `/api/pedidos/${p3.id}`)).pedido.desp, 'no se empaca');
      // Se vuelve a poner ✅ LIMA → agendado otra vez
      await call('PUT', `/api/chats/${ch.id}/labels/${lima.id}`);
      assert.equal((await call('GET', `/api/pedidos/${p3.id}`)).pedido.status, 'confirmado');
      await call('DELETE', `/api/chats/${ch.id}/labels/${lima.id}`);
      // 📅 Reprogramado de días antes → marcado en la hoja y aviso al escanear
      // 📅 (21 dic) Pedido de Lima que la clienta pidió para otro día: no sale en las etiquetas de hoy sino en las de su día,
      // la cámara no lo empaca hoy, y desde el escáner «📅 Reprogramado» con día lo pasa a ese día
      {
        const dK = (n) => new Date(Date.now() + n * 864e5 - 5 * 3600e3).toISOString().slice(0, 10);
        let fut = dK(4);
        if (new Date(`${fut}T12:00:00Z`).getUTCDay() === 0) fut = dK(5);
        const fp = await call('POST', `/api/stores/${store.id}/pedidos`, { modo: 'lima', nombre: 'Rosa Futuro Diaz', celular: '911222555', distrito: 'Comas', direccion: 'Av. Sol 2', total: 89, entrega: fut, items: [{ producto: 'Pantalón formal', talla: 'S', color: 'Negro', cantidad: 1 }] });
        const fid2 = fp.pedido?.id || fp.id;
        await call('PATCH', `/api/pedidos/${fid2}`, { status: 'confirmado' });
        const dl = await call('GET', '/api/despacho?modo=lima');
        assert.ok(!dl.lista.some((x) => x.order_id === fid2), 'no sale en la lista de hoy');
        assert.equal(dl.luego.find((x) => x.order_id === fid2)?.para, fut, JSON.stringify(dl.luego).slice(0, 300));
        const dF = await call('GET', `/api/despacho?modo=lima&desde=${fut}&hasta=${fut}`);
        assert.ok(dF.lista.find((x) => x.order_id === fid2)?.para_de, 'sale en la lista de su día');
        const qrF = (await call('POST', '/api/despacho/etiquetas', { pedidos: [{ order_id: fid2, store_id: store.id }] })).pedidos[0];
        assert.equal(qrF.entrega, fut);
        const eF = await call('POST', '/api/despacho/empacar', { code: qrF.qr });
        assert.match(eF.ya_salio || '', /NO sale hoy/, JSON.stringify(eF));
        assert.ok(!(await call('GET', `/api/pedidos/${fid2}`)).pedido.desp, 'hoy no se empaca');
        assert.ok((await call('POST', '/api/despacho/empacar', { code: qrF.qr, dia: fut })).ok, 'ese día sí');
        // Escáner: «📅 Reprogramado» con día
        const rp = await call('POST', `/api/stores/${store.id}/pedidos`, { modo: 'lima', nombre: 'Ana Reprog Soto', celular: '911222666', distrito: 'Comas', direccion: 'Av. Sol 3', total: 89, items: [{ producto: 'Pantalón formal', talla: 'M', color: 'Negro', cantidad: 1 }] });
        const rid = rp.pedido?.id || rp.id;
        await call('PATCH', `/api/pedidos/${rid}`, { status: 'confirmado' });
        const mr = await call('POST', '/api/despacho/marcar', { order_id: rid, store_id: store.id, estado: 'reprog', dia: fut });
        assert.equal(mr.para, fut, JSON.stringify(mr));
        const rr = (await call('GET', `/api/pedidos/${rid}`)).pedido;
        assert.equal(rr.entrega, fut);
        assert.ok(!rr.desp, 'sin marca: ese día se empaca normal');
        assert.match((await call('POST', '/api/despacho/marcar', { order_id: rid, store_id: store.id, estado: 'reprog', dia: dK(0) })).error || '', /desde mañana/);
        const { formText, shape } = await import('../src/orders.js');
        assert.match(formText(shape({ ...rr, items: JSON.stringify(rr.items) }), {}), /📅 PARA EL /);
        const { varsFromForm } = await import('../src/orders.js');
        assert.equal(varsFromForm(formText(shape({ ...rr, items: JSON.stringify(rr.items) }), {})).fecha_entrega, fut);
        for (const id of [rid, fid2]) await call('DELETE', `/api/pedidos/${id}`);
      }
      const { ojoPedido } = await import('../src/motorizados.js');
      assert.equal(typeof ojoPedido, 'function');
      assert.equal((await fetch(`${BASE}${camino.replace(/[a-z0-9]+$/, 'x'.repeat(20))}/asignar`, { method: 'POST', body: '{}' })).status, 403);
      await call('POST', '/api/motos', { id: mh.id, nombre: 'Hoja Prueba', activo: false });
      await call('DELETE', `/api/pedidos/${p3.id}`);
    }
    // 🚫 Rechazó en puerta → no se le escribe
    await call('POST', '/api/motos/resultado', { order_id: p.id, store_id: store.id, estado: '' });
    n0 = toWa().length;
    const r2 = await call('POST', '/api/motos/resultado', { order_id: p.id, store_id: store.id, estado: 'no_entregado', motivo: 'rechazo' });
    assert.equal(r2.estado, 'rechazado');
    assert.equal((await call('GET', `/api/pedidos/${p.id}`)).pedido.status, 'rechazado');
    assert.equal(toWa().length, n0, 'no se le escribe');
    // 📅 Pidió otro día con fecha → reprogramado y se le confirma el día
    const p2 = await nuevo('Karina Segunda');
    const dia = new Date(Date.now() + 3 * 864e5 - 5 * 3600e3).toISOString().slice(0, 10);
    n0 = toWa().length;
    const r3 = await call('POST', '/api/motos/resultado', { order_id: p2.id, store_id: store.id, estado: 'no_entregado', motivo: 'otro_dia', para: dia });
    assert.equal(r3.para, dia, JSON.stringify(r3));
    assert.ok(toWa().slice(n0).some((x) => /quedó reprogramado para/.test(txt(x))));
    assert.equal((await call('GET', `/api/pedidos/${p2.id}`)).pedido.entrega, dia);
    // Pidió otro día sin fecha y luego dice que ya no lo quiere → se cierra
    await call('POST', '/api/motos/resultado', { order_id: p2.id, store_id: store.id, estado: '' });
    await call('POST', '/api/motos/resultado', { order_id: p2.id, store_id: store.id, estado: 'no_entregado', motivo: 'otro_dia' });
    assert.ok(toWa().some((x) => /Qué día te queda mejor/.test(txt(x))));
    await hook(md({ contacts: [{ profile: { name: 'Karina Lima' }, wa_id: WA }], messages: [{ from: WA, id: 'wamid.RC3', timestamp: ts(), type: 'text', text: { body: 'Ya no lo quiero, gracias' } }] }));
    await until(async () => (await call('GET', `/api/pedidos/${p2.id}`)).pedido.recup === 'perdida');
    assert.equal((await call('GET', `/api/pedidos/${p2.id}`)).pedido.status, 'rechazado');
    for (const x of [p, p2]) await call('DELETE', `/api/pedidos/${x.id}`);
  });
  await step('La asesora manda la foto de la guía por el chat: el pedido queda enviado con esa guía y no se le manda otra vez', async () => {
    const WA = '51917778888';
    const toWa = () => calls.filter((x) => x.path === `${PHONE_ID}/messages` && x.body.to === WA);
    await hook(md({ contacts: [{ profile: { name: 'Lucía' }, wa_id: WA }], messages: [{ from: WA, id: 'wamid.CG1', timestamp: ts(), type: 'text', text: { body: 'Ya pagué' } }] }));
    const ch = await until(async () => (await call('GET', `/api/stores/${store.id}/chats?q=917778888`)).chats[0]);
    await call('PATCH', `/api/stores/${store.id}/autos/enviado`, { on: true });
    const p = (await call('POST', `/api/stores/${store.id}/pedidos`, { chat_id: ch.id, modo: 'agencia', nombre: 'Lucía Chat Guía', celular: '917778888', dni: '70000088', ciudad: 'Tacna', sede: 'Tacna Centro', items: [{ talla: 'M', color: 'Negro', cantidad: 1 }], adelanto: 30, forzar: true })).pedido;
    await call('PATCH', `/api/pedidos/${p.id}`, { status: 'validado' });
    const fd = new FormData();
    fd.append('file', new Blob([IMG4], { type: 'image/jpeg' }), 'guia.jpg');
    assert.equal((await call('POST', `/api/chats/${ch.id}/media`, undefined, { form: fd })).status, 200);
    const n0 = toWa().length;
    const j = await call('POST', '/__test/jobs');
    assert.ok(j.chatGuias.some((x) => x.ok && x.guia === '30000088'), JSON.stringify(j.chatGuias));
    const ped = (await call('GET', `/api/pedidos/${p.id}`)).pedido;
    assert.equal(ped.guia, '30000088');
    assert.ok(['enviado', 'en_camino'].includes(ped.status), ped.status);
    await call('POST', '/__test/jobs?shift=' + 5 * 60e3);
    assert.equal(toWa().slice(n0).length, 0, 'no se le manda la guía otra vez');
    // La foto no se vuelve a leer
    const j2 = await call('POST', '/__test/jobs');
    assert.ok(!j2.chatGuias.some((x) => x.guia === '30000088'));
    await call('PATCH', `/api/stores/${store.id}/autos/enviado`, { on: false });
    assert.equal((await call('DELETE', `/api/pedidos/${p.id}`)).ok, true);
  });
  await step('Guía en camino: pedir que escriba antes de que se cierre la ventana para avisarle gratis cuando llegue', async () => {
    const WA = '51917772345';
    const toWa = () => calls.filter((x) => x.path === `${PHONE_ID}/messages` && x.body.to === WA);
    const old = String(Math.floor((Date.now() - 22 * 3600e3) / 1000)); // le quedan ~2 h de ventana
    await hook(md({ contacts: [{ profile: { name: 'Elsa Camino' }, wa_id: WA }], messages: [{ from: WA, id: 'wamid.GC1', timestamp: old, type: 'text', text: { body: 'Gracias' } }] }));
    const ch = await until(async () => (await call('GET', `/api/stores/${store.id}/chats?q=917772345`)).chats[0]);
    await call('PATCH', `/api/stores/${store.id}/autos/en_agencia`, { on: true });
    const p = (await call('POST', `/api/stores/${store.id}/pedidos`, { chat_id: ch.id, modo: 'agencia', nombre: 'Elsa Camino Ruiz', celular: '917772345', dni: '70000078', ciudad: 'Piura', sede: 'Piura Centro', items: [{ talla: 'M', color: 'Negro', cantidad: 1 }], adelanto: 30, forzar: true })).pedido;
    await call('PATCH', `/api/pedidos/${p.id}`, { status: 'validado' });
    await call('PATCH', `/api/pedidos/${p.id}`, { guia: '30000001', guia_codigo: 'QWZX', status: 'enviado' });
    const n0 = toWa().length;
    await call('POST', '/__test/jobs');
    const pide = await until(async () => toWa().slice(n0).find((x) => /te aviso por aquí apenas llegue a tu agencia/.test(x.body.text?.body || '')));
    assert.match(pide.body.text.body, /Hola Elsa/);
    assert.match(pide.body.text.body, /va en camino a Piura Centro/);
    await hook(md({ contacts: [{ profile: { name: 'Elsa Camino' }, wa_id: WA }], messages: [{ from: WA, id: 'wamid.GC2', timestamp: ts(), type: 'text', text: { body: 'ok' } }] }));
    await until(async () => toWa().find((x) => /Apenas llegue a tu agencia te aviso/.test(x.body.text?.body || '')));
    await call('PATCH', `/api/stores/${store.id}/autos/en_agencia`, { on: false });
    assert.equal((await call('DELETE', `/api/pedidos/${p.id}`)).ok, true);
  });
  await step('mensajes por estado: apagados no salen; encendidos salen gratis en la ventana', async () => {
    const before = calls.filter((x) => x.path === `${PHONE_ID}/messages`).length;
    await call('PATCH', `/api/pedidos/${limaOrder.id}`, { status: 'confirmado' });
    assert.equal(calls.filter((x) => x.path === `${PHONE_ID}/messages`).length, before, 'apagado no manda');
    const a = await call('PATCH', `/api/stores/${store.id}/autos/en_ruta`, { on: true });
    assert.equal(a.auto.on, true);
    const r = await call('PATCH', `/api/pedidos/${limaOrder.id}`, { status: 'en_ruta' });
    assert.equal(r.pedido.status, 'en_ruta');
    const sent = calls.filter((x) => x.path === `${PHONE_ID}/messages`).pop();
    assert.equal(sent.body.type, 'text');
    assert.match(sent.body.text.body, /en camino/);
    assert.match(sent.body.text.body, /S\/139/);
    const ev = await call('GET', `/api/pedidos/${limaOrder.id}`);
    assert.ok(ev.events.some((e) => /Se mandó «En ruta»/.test(e.detail)));
    const dup = await call('POST', `/api/pedidos/${limaOrder.id}/duplicar`);
    assert.equal(dup.pedido.number, 3);
    assert.equal(dup.pedido.status, 'nuevo');
    assert.match(dup.pedido.notas, /Recompra del pedido #2/);
    const list = await call('GET', `/api/stores/${store.id}/pedidos?grupo=lima`);
    assert.ok(list.pedidos.length >= 2 && list.dias.length === 14);
    assert.equal(list.estados.en_ruta.n, 1);
  });
  await step('Shopify: enlace, firma y pedido que entra solo (Lima → confirmar)', async () => {
    // tienda por mensajes: no hay enlace de Shopify; se cambia a «Por Shopify» en General
    const me0 = await call('GET', '/api/me');
    assert.equal(me0.stores.find((x) => x.id === store.id).canal, 'mensajes');
    assert.equal((await call('POST', `/api/stores/${store.id}/shopify/enlace`)).status, 400);
    assert.equal((await call('PATCH', `/api/stores/${store.id}`, { canal: 'web' })).status, 400);
    const ch = await call('PATCH', `/api/stores/${store.id}`, { canal: 'shopify' });
    assert.equal(ch.stores.find((x) => x.id === store.id).canal, 'shopify');
    const r = await call('POST', `/api/stores/${store.id}/shopify/enlace`);
    shopUrl = r.shopify.url.replace(/^https?:\/\/[^/]+/, BASE);
    assert.ok(r.shopify.secret_ok);
    await call('PATCH', `/api/stores/${store.id}/autos/confirmar`, { on: true });
    const order = { id: 5551, name: '#1001', total_price: '175.00', phone: '+51 917 777 777', note: 'Tocar timbre', checkout_token: 'ck1',
      shipping_address: { first_name: 'Rosa', last_name: 'Díaz', phone: '917777777', address1: 'Jr. Lima 456', city: 'Miraflores', province: 'Lima', company: '45678912' },
      line_items: [{ title: 'Pantalón formal', variant_title: 'L / Gris oscuro', quantity: 3, price: '58.33' }] };
    assert.equal((await shopHook('orders/create', order, 'mala', shopUrl)).status, 401);
    assert.equal((await shopHook('orders/create', order, 'shp-secret', shopUrl)).status, 200);
    const o = await until(async () => (await call('GET', `/api/stores/${store.id}/pedidos?q=Rosa`)).pedidos[0]);
    assert.equal(o.source, 'shopify');
    assert.equal(o.ext_name, '#1001');
    assert.equal(o.modo, 'lima');
    assert.equal(o.distrito, 'Miraflores');
    assert.equal(o.celular, '51917777777');
    assert.deepEqual([o.items[0].talla, o.items[0].color, o.items[0].cantidad], ['L', 'Gris oscuro', 3]);
    assert.equal(o.total, 175);
    await shopHook('orders/create', order, 'shp-secret', shopUrl);
    await wait(800);
    assert.equal((await call('GET', `/api/stores/${store.id}/pedidos?q=Rosa`)).pedidos.length, 1, 'no se duplica');
    // Clienta nueva: ventana cerrada y sin plantilla → aviso, no se manda nada
    await wait(1500);
    const avx = await call('GET', `/api/stores/${store.id}/avisos`);
    assert.ok(avx.events.some((e) => /No se mandó «Confirmar pedido contra entrega \(Lima\)» del pedido/.test(e.title)), JSON.stringify(avx.events.slice(0, 4).map((e) => e.title + ' :: ' + e.body)));
  });
  await step('plantilla de Meta: se pide, se aprueba y el siguiente pedido sale con plantilla', async () => {
    let r = await call('POST', `/api/stores/${store.id}/autos/confirmar/plantilla`);
    assert.equal(r.status, 200, JSON.stringify(r));
    assert.equal(r.auto.tpl_status, 'PENDING');
    const created = calls.filter((x) => x.path === `${WABA_ID}/message_templates` && x.method === 'POST').pop();
    assert.equal(created.body.category, 'UTILITY');
    assert.match(created.body.components[0].text, /\{\{1\}\}/);
    assert.deepEqual(created.body.components[1].buttons.map((b) => b.text), ['Sí, confirmo', 'No']);
    r = await call('POST', `/api/stores/${store.id}/autos/sync`);
    assert.equal(r.autos.find((a) => a.key === 'confirmar').tpl_status, 'APPROVED');
    await shopHook('orders/create', { id: 5552, name: '#1002', total_price: '89.00', shipping_address: { first_name: 'Luz', phone: '912345678', address1: 'Calle 1', city: 'Comas', province: 'Lima' }, line_items: [{ title: 'Pantalón formal', variant_title: 'S / Negro', quantity: 1 }] }, 'shp-secret', shopUrl);
    const sent = await until(() => calls.filter((x) => x.path === `${PHONE_ID}/messages` && x.body?.type === 'template').pop());
    assert.equal(sent.body.to, '51912345678');
    assert.equal(sent.body.template.name, created.body.name);
    assert.ok(sent.body.template.components[0].parameters.some((p) => p.text === 'Luz'), JSON.stringify(sent.body.template.components[0].parameters));
    assert.ok(sent.body.template.components[0].parameters.every((p) => String(p.text).trim()), 'sin variables vacías');
    // Meta la rechaza por el pago (131042) → «Reintentar» vuelve a mandar la MISMA plantilla aunque la ventana esté cerrada
    const lc = await until(async () => (await call('GET', `/api/stores/${store.id}/chats?q=Luz`)).chats?.[0]);
    const tmsg = await until(async () => (await call('GET', `/api/chats/${lc.id}/messages?limit=20`)).messages.find((m) => m.extra?.template && m.wamid));
    await hook(md({ statuses: [{ id: tmsg.wamid, status: 'failed', timestamp: ts(), recipient_id: '51912345678', errors: [{ code: 131042, title: 'Business eligibility payment issue' }] }] }));
    await until(async () => (await call('GET', `/api/chats/${lc.id}/messages?limit=20`)).messages.find((m) => m.id === tmsg.id && m.status === 'failed'));
    const nTpl = calls.filter((x) => x.path === `${PHONE_ID}/messages` && x.body?.type === 'template').length;
    const rr = await call('POST', `/api/messages/${tmsg.id}/retry`);
    assert.equal(rr.message.status, 'sent', JSON.stringify(rr));
    assert.equal(calls.filter((x) => x.path === `${PHONE_ID}/messages` && x.body?.type === 'template').length, nTpl + 1, 'se volvió a mandar la plantilla');
    // Pedir otra plantilla (texto nuevo): mientras Meta la revisa, los avisos siguen saliendo con la aprobada
    const oldTpl = rr.message.extra?.template || tmsg.extra.template;
    const np = await call('POST', `/api/stores/${store.id}/autos/confirmar/plantilla`);
    assert.equal(np.auto.tpl_status, 'PENDING');
    assert.equal(np.auto.tpl_prev?.name, oldTpl);
    const newTpl = calls.filter((x) => x.path === `${WABA_ID}/message_templates` && x.method === 'POST').pop();
    assert.ok(/\n\n\*¿Confirmas que te llegue \{\{\d+\}\} de 2 a 8 p\.m\.\?\*/.test(newTpl.body.components[0].text), newTpl.body.components[0].text);
    await hook(md({ statuses: [{ id: (await call('GET', `/api/chats/${lc.id}/messages?limit=20`)).messages.find((m) => m.id === tmsg.id).wamid, status: 'failed', timestamp: ts(), recipient_id: '51912345678', errors: [{ code: 131042 }] }] }));
    await until(async () => (await call('GET', `/api/chats/${lc.id}/messages?limit=20`)).messages.find((m) => m.id === tmsg.id && m.status === 'failed'));
    const rr2 = await call('POST', `/api/messages/${tmsg.id}/retry`);
    assert.equal(rr2.message.status, 'sent', JSON.stringify(rr2));
    assert.equal(calls.filter((x) => x.path === `${PHONE_ID}/messages` && x.body?.type === 'template').pop().body.template.name, oldTpl, 'usa la aprobada mientras la nueva está en revisión');
    // Cambió el texto de «Llegó a la agencia» para todas: se pide sola la plantilla nueva y la aprobada sigue saliendo
    await call('PATCH', `/api/stores/${store.id}/autos/en_agencia`, { on: true });
    await call('POST', `/api/stores/${store.id}/autos/en_agencia/plantilla`);
    const ea = (await call('POST', `/api/stores/${store.id}/autos/sync`)).autos.find((a) => a.key === 'en_agencia');
    assert.equal(ea.tpl_status, 'APPROVED');
    const rn = await call('POST', '/__test/jobs?renovar=1');
    assert.equal(rn.renovadas, 1, JSON.stringify(rn));
    const ultima = calls.filter((x) => x.path === `${WABA_ID}/message_templates` && x.method === 'POST').pop();
    assert.match(ultima.body.components[0].text, /ya te espera en la agencia/);
    assert.doesNotMatch(ultima.body.components[0].text, /antes de ir/, 'la nota ⏰ no va en la plantilla');
    assert.equal(ultima.body.category, 'UTILITY');
    const eb = (await call('PATCH', `/api/stores/${store.id}/autos/en_agencia`, { on: false })).auto || {};
    if (eb.key) assert.equal(eb.tpl_prev?.name, ea.tpl_name, 'la anterior sigue disponible');
    await call('POST', `/api/stores/${store.id}/autos/sync`);
  });
  await step('la clienta toca «Sí, confirmo»: queda «Dijo Sí» (Nuevo) y se agenda recién con ✅ LIMA', async () => {
    const o = (await call('GET', `/api/stores/${store.id}/pedidos?q=Luz`)).pedidos[0];
    assert.equal(o.status, 'nuevo');
    // compra confirmada a los píxeles de Meta y TikTok (solo al quedar 100% confirmado)
    const bad = await call('PATCH', `/api/stores/${store.id}/conversiones`, { meta_pixel: 'abc' });
    assert.equal(bad.status, 400);
    const cv = await call('PATCH', `/api/stores/${store.id}/conversiones`, { meta_pixel: '111222333444555', tiktok_pixel: 'CABC123DEF456GHI789', tiktok_event: 'PlaceAnOrder', tiktok_map: 'cargo = CCARGO1234567890XYZ\nformal = CFORMAL123456789XYZ' });
    assert.deepEqual(cv.conv.cfg.tiktok_map.map((m) => m.p), ['cargo', 'formal']);
    assert.equal(cv.conv.meta_token, true);
    assert.equal(calls.filter((x) => x.path === '111222333444555/events').length, 0, 'al crear el pedido todavía no');
    await hook(md({ contacts: [{ profile: { name: 'Luz' }, wa_id: '51912345678' }], messages: [{ from: '51912345678', id: 'wamid.BTN1', timestamp: ts(), type: 'button', button: { text: 'Sí, confirmo', payload: 'Sí, confirmo' } }] }));
    // El «Sí» no agenda: el pedido sigue Nuevo, el chat muestra LEAD SHOPIFY + «Dijo Sí» y no sale compra a los píxeles
    const lz = await until(async () => { const x = await chatOf('51912345678'); return x?.dijo_si ? x : null; });
    assert.equal(lz.shop_lead, 1);
    assert.equal((await call('GET', `/api/stores/${store.id}/pedidos?q=Luz`)).pedidos[0].status, 'nuevo');
    assert.equal(calls.filter((x) => x.path === '111222333444555/events').length, 0, 'con el Sí todavía no');
    assert.equal((await call('GET', `/api/stores/${store.id}/kpi?p=hoy`)).dijo_si >= 1, true);
    // Jade pone ✅ LIMA → recién ahí queda agendado (Confirmado)
    const labsL = (await call('GET', `/api/stores/${store.id}/labels`)).labels;
    // Mensaje al agendar prendido: al poner ✅ LIMA le llega «PEDIDO LISTO» (HOY o MAÑANA) como mensaje de la asesora
    const ag = await call('PATCH', `/api/stores/${store.id}/pedidos-config`, { al_agendar: { on: true } });
    assert.equal(ag.cfg.al_agendar.on, 1);
    assert.match(ag.cfg.al_agendar.lima_manana, /\{entrega\}/);
    const nTxt = calls.filter((x) => x.body?.to === '51912345678' && x.body?.type === 'text').length;
    // WhatsApp caído al agendar: el mensaje falla (3 intentos) y queda programado para reintentarse solo
    globalThis.__fListo = 0;
    // 🆘 de antes de agendar: al poner ✅ LIMA se quita solo
    const enResolver = async () => (await call('GET', `/api/stores/${store.id}/chats?filter=resolver`)).chats.find((x) => x.id === lz.id);
    await call('POST', `/api/chats/${lz.id}/resolver`, { marcar: true, txt: 'L · Azul noche · Celeste' });
    assert.ok(await enResolver(), 'quedó por resolver');
    const put = await call('PUT', `/api/chats/${lz.id}/labels/${labsL.find((l) => l.name === '✅ LIMA').id}`);
    assert.ok(!(await enResolver()), 'venta cerrada: sin aviso de asesora');
    assert.equal(put.pedido?.estado, 'confirmado', JSON.stringify(put));
    assert.match(String(put.pedido?.mensaje), /131000/, JSON.stringify(put));
    assert.equal(globalThis.__fListo, 3);
    await call('POST', '/__test/jobs');
    const listo = await until(async () => { const l = calls.filter((x) => x.body?.to === '51912345678' && x.body?.type === 'text' && /PEDIDO LISTO/.test(x.body.text.body)).slice(3); return l.length ? l : null; });
    globalThis.__fListo = null;
    await call('POST', '/__test/jobs');
    assert.equal(calls.filter((x) => x.body?.to === '51912345678' && x.body?.type === 'text' && /PEDIDO LISTO/.test(x.body.text.body)).length, 4, 'se reintenta una sola vez');
    assert.equal(calls.filter((x) => x.body?.to === '51912345678' && x.body?.type === 'text').slice(nTxt).filter((x) => !/PEDIDO LISTO/.test(x.body.text.body)).length, 0, 'sin el «Pedido confirmado» repetido');
    assert.match(listo[0].body.text.body, /PEDIDO LISTO[\s\S]*(HOY|MAÑANA|LUNES)/);
    assert.ok(!/\{entrega\}/.test(listo[0].body.text.body));
    const { cfgForChat, preciosAntiguos } = await import('../src/orders.js');
    const stP = { order_cfg: JSON.stringify({ precios: { 1: 99, 2: 159, 3: 209 }, precios_antes: { 1: 109, 2: 169, 3: 209 }, precios_desde: 1000 }) };
    assert.equal(cfgForChat(stP, { created_at: 500 }).precios[1], 109, 'clienta antigua: precio de antes');
    assert.equal(cfgForChat(stP, { created_at: 2000 }).precios[1], 99, 'clienta nueva: precio nuevo');
    assert.equal(preciosAntiguos(cfgForChat(stP, null), { created_at: 500, sim: 1 }), false, 'el simulador usa los nuevos');
    const stT = { order_cfg: JSON.stringify({ precios: { 1: 89 }, precios_tramos: [{ hasta: 2000, precios: { 1: 99 } }, { hasta: 1000, precios: { 1: 109 } }] }) };
    assert.equal(cfgForChat(stT, { created_at: 500 }).precios[1], 109, 'primer tramo');
    assert.equal(cfgForChat(stT, { created_at: 1500 }).precios[1], 99, 'segundo tramo');
    assert.equal(cfgForChat(stT, { created_at: 2500 }).precios[1], 89, 'clienta nueva');
    const { textoAlAgendar } = await import('../src/agendar.js');
    const st0 = { id: 0, timezone: 'America/Lima', order_cfg: JSON.stringify({ al_agendar: { on: 1 } }) };
    const lima = (h, d = '2026-11-18') => new Date(`${d}T${String(h).padStart(2, '0')}:00:00-05:00`).getTime();
    const fakeEnv = { DB: { prepare: () => ({ bind: () => ({ first: async () => null }) }) } };
    assert.match(await textoAlAgendar(fakeEnv, st0, 'provincia', lima(11)), /enviado HOY/);
    assert.match(await textoAlAgendar(fakeEnv, st0, 'provincia', lima(15)), /enviado MAÑANA/);
    assert.match(await textoAlAgendar(fakeEnv, st0, 'provincia', lima(15, '2026-11-21')), /enviado el LUNES/);
    assert.match(await textoAlAgendar(fakeEnv, st0, 'lima', lima(11)), /Entrega HOY/);
    assert.match(await textoAlAgendar(fakeEnv, st0, 'lima', lima(15)), /Entrega MAÑANA/);
    // Ya agendada: un «gracias» no avisa; pedir cancelar sí vuelve a avisar (el cambio de talla en Shopify lo atiende el bot)
    const escribe = (id, body) => hook(md({ contacts: [{ profile: { name: 'Luz' }, wa_id: '51912345678' }], messages: [{ from: '51912345678', id, timestamp: ts(), type: 'text', text: { body } }] }));
    await escribe('wamid.AVgracias', 'Gracias linda');
    await new Promise((r) => setTimeout(r, 500));
    assert.ok(!(await enResolver()), 'un gracias no avisa');
    await escribe('wamid.AVcancela', 'Deseo cancelar mi pedido');
    assert.equal((await until(enResolver)).resolver_motivo, 'cancelar');
    await call('POST', `/api/chats/${lz.id}/resolver`, {});
    await call('PATCH', `/api/stores/${store.id}/pedidos-config`, { al_agendar: { on: false } });
    // Reportes → Dinero: el pedido agendado cuenta completo en el bruto, con su ticket y su promo
    const din = await call('GET', `/api/stores/${store.id}/dinero`);
    assert.ok(din.totales.bruto >= 89, JSON.stringify(din.totales));
    assert.ok(din.totales.ventas >= 1 && din.totales.ticket > 0);
    assert.ok(din.promos.some((x) => x.n >= 1));
    assert.equal(din.semanas.length, 8);
    assert.equal(din.proyeccion.x2, Math.round(din.proyeccion.proxima * 2 * 100) / 100);
    assert.ok(din.totales.por_cobrar >= 0 && din.totales.cobrado <= din.totales.bruto);
    const ok = await until(async () => { const x = (await call('GET', `/api/stores/${store.id}/pedidos?q=Luz`)).pedidos[0]; return x.status === 'confirmado' ? x : null; });
    assert.equal(ok.status, 'confirmado');
    assert.equal((await chatOf('51912345678')).dijo_si, 0);
    const pe = await until(() => calls.find((x) => x.path === '111222333444555/events'));
    assert.equal(pe.body.data[0].event_name, 'CompraConfirmada');
    assert.equal(pe.body.data[0].custom_data.value, 89);
    assert.ok(/^[0-9a-f]{64}$/.test(pe.body.data[0].user_data.ph[0]));
    const te = await until(() => calls.find((x) => x.path === 'tiktok/event/track/'));
    assert.equal(te.body.event_source_id, 'CFORMAL123456789XYZ', 'el pantalón formal va a su píxel');
    assert.equal(te.body.data[0].event, 'PlaceAnOrder');
    assert.equal(te.body.data[0].properties.currency, 'PEN');
    assert.ok((await until(async () => (await call('GET', `/api/stores/${store.id}/pedidos-config`)).conv.last)).ok);
    // y con el botón del mensaje gratis (ord:edit) pasa a asesora
    await hook(md({ contacts: [{ profile: { name: 'Luz' }, wa_id: '51912345678' }], messages: [{ from: '51912345678', id: 'wamid.BTN2', timestamp: ts(), type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: `ord:edit:${ok.id}`, title: 'Cambiar algo' } } }] }));
    const c = await until(async () => { const x = await chatOf('51912345678'); return x?.bot_paused === 1 ? x : null; });
    assert.equal(c.handler, 'asesora');
  });
  await step('Shopify: si dijo «No» y luego toca «Sí», no se confirma solo (lo revisa el equipo)', async () => {
    await shopHook('orders/create', { id: 5554, name: '#1004', total_price: '169.00', note: '4567 8912', shipping_address: { first_name: 'Carmen', last_name: 'Calsin', phone: '967856123', address1: 'Urb. María Auxiliadora', city: 'San Juan de Miraflores', province: 'Lima' }, line_items: [{ title: 'Leggings Cargo', variant_title: 'M / Negro', quantity: 2 }, { title: 'Pantalón formal', variant_title: 'S / Vino', quantity: 1 }] }, 'shp-secret', shopUrl);
    const o = await until(async () => (await call('GET', `/api/stores/${store.id}/pedidos?q=Carmen`)).pedidos[0]);
    assert.equal(o.dni, '45678912', 'DNI del campo «Nota» de EasySell');
    const tc = await until(() => calls.find((x) => x.path === `${PHONE_ID}/messages` && x.body?.to === '51967856123' && x.body?.type === 'template'));
    // leggings + pantalón formal en el mismo pedido: la plantilla lo dice bien
    const tv = JSON.stringify(tc.body.template.components);
    assert.ok(tv.includes('2 Leggings Cargo + 1 Pantalón formal'), tv);
    assert.ok(tv.includes('Pantalón formal: talla S · Vino'), tv);
    const btn = (id, text) => hook(md({ contacts: [{ profile: { name: 'Carmen' }, wa_id: '51967856123' }], messages: [{ from: '51967856123', id, timestamp: ts(), type: 'button', button: { text, payload: text } }] }));
    await btn('wamid.CN1', 'No');
    await until(async () => (await chatOf('51967856123'))?.bot_paused === 1);
    await btn('wamid.CN2', 'Sí, confirmo');
    await until(() => calls.some((x) => x.body?.to === '51967856123' && /asesora revisa tu pedido/.test(x.body?.text?.body || '')));
    const x = (await call('GET', `/api/pedidos/${o.id}`)).pedido;
    assert.equal(x.status, 'nuevo', 'no se confirmó solo');
    await shopHook('orders/cancelled', { id: 5554, cancelled_at: new Date().toISOString() }, 'shp-secret', shopUrl);
    await until(async () => (await call('GET', `/api/pedidos/${o.id}`)).pedido.status === 'cancelado');
  });
  await step('Shopify Lima: responde la confirmación con «Los 3 colores» → se pregunta, se cambia y el total se recalcula', async () => {
    await shopHook('orders/create', { id: 5580, name: '#1030', total_price: '139.00', shipping_address: { first_name: 'Nely', last_name: 'Quispe', phone: '917777777', address1: 'Av. Perú 200', city: 'Los Olivos', province: 'Lima' }, line_items: [{ title: 'Pantalón formal', variant_title: 'M / Negro', quantity: 1 }, { title: 'Pantalón formal', variant_title: 'M / Vino', quantity: 1 }] }, 'shp-secret', shopUrl);
    const o = await until(async () => (await call('GET', `/api/stores/${store.id}/pedidos?q=Nely`)).pedidos[0]);
    await until(() => calls.some((x) => x.path === `${PHONE_ID}/messages` && x.body?.to === '51917777777' && x.body?.type === 'template'));
    const said = (id, body) => hook(md({ contacts: [{ profile: { name: 'Nely' }, wa_id: '51917777777' }], messages: [{ from: '51917777777', id, timestamp: ts(), type: 'text', text: { body } }] }));
    const lastText = () => calls.filter((x) => x.path === `${PHONE_ID}/messages` && x.body?.to === '51917777777' && x.body?.type === 'text').pop()?.body.text.body || '';
    await said('wamid.NQ1', 'Los 3 colores');
    await until(() => /Ahora tienes: \*M · Negro, Vino\*/.test(lastText()));
    await said('wamid.NQ2', 'negro, vino y perla');
    const x = await until(async () => { const p = (await call('GET', `/api/pedidos/${o.id}`)).pedido; return p.items.length === 3 ? p : null; });
    assert.equal(x.total, 175, 'precio de 3');
    await until(() => /quedó confirmado:\n3 Pantalón formal talla M · Negro, Vino, Perla · Total \*S\/175\*/.test(lastText()));
    const ch = await chatOf('51917777777');
    assert.ok(ch.listo_at > (ch.pin_visto || 0), '📌 para agendar');
    await call('DELETE', `/api/pedidos/${o.id}`);
  });
  await step('Shopify provincia: confirma con botones y el bot pide DNI → agencia → adelanto; captura a Pagos; gasto de WhatsApp', async () => {
    await call('PATCH', `/api/stores/${store.id}/autos/confirmar_agencia`, { on: true });
    let r = await call('POST', `/api/stores/${store.id}/autos/confirmar_agencia/plantilla`);
    assert.equal(r.status, 200, JSON.stringify(r));
    const created = calls.filter((x) => x.path === `${WABA_ID}/message_templates` && x.method === 'POST').pop();
    assert.deepEqual(created.body.components[1].buttons.map((b) => b.text), ['Sí, confirmo', 'No']);
    await call('POST', `/api/stores/${store.id}/autos/sync`);
    // video del adelanto (opcional): si existe, el adelanto va como video con el texto debajo
    const fdv = new FormData();
    fdv.append('key', 'video-adelanto');
    fdv.append('file', new Blob([IMG], { type: 'video/mp4' }), 'adelanto.mp4');
    assert.equal((await call('POST', `/api/stores/${store.id}/bot/assets`, undefined, { form: fdv })).status, 200);
    await shopHook('orders/create', { id: 5560, name: '#1010', total_price: '139.00', shipping_address: { first_name: 'Rosa', last_name: 'Quispe', phone: '915555555', address1: 'Jr. Lima 120', city: 'Piura', province: 'Piura' }, line_items: [{ title: 'Pantalón formal', variant_title: 'M / Negro', quantity: 2 }] }, 'shp-secret', shopUrl);
    const o = await until(async () => (await call('GET', `/api/stores/${store.id}/pedidos?q=Rosa`)).pedidos[0]);
    assert.equal(o.modo, 'agencia');
    const tpl = await until(() => calls.filter((x) => x.path === `${PHONE_ID}/messages` && x.body?.to === '51915555555' && x.body?.type === 'template').pop());
    assert.equal(tpl.body.template.name, created.body.name);
    const said = (id, body) => hook(md({ contacts: [{ profile: { name: 'Rosa' }, wa_id: '51915555555' }], messages: [{ from: '51915555555', id, timestamp: ts(), type: 'text', text: { body } }] }));
    const lastText = () => calls.filter((x) => x.path === `${PHONE_ID}/messages` && x.body?.to === '51915555555' && x.body?.type === 'text').pop()?.body.text.body || '';
    // «Sí» escrito (no con el botón) también vale porque lo último que le mandamos fue el «¿Tus datos están correctos?»
    await said('wamid.PV1', 'Sí 👍');
    // Pidió 2 y los 2 salieron Negro (el color marcado por defecto en la web): se le pregunta antes de seguir
    const colQ = await until(() => calls.filter((x) => x.path === `${PHONE_ID}/messages` && x.body?.to === '51915555555' && x.body?.type === 'interactive' && x.body.interactive.type === 'button').pop());
    assert.match(colQ.body.interactive.body.text, /Pediste \*2 Pantalón formal talla M\*, los 2 en \*Negro\*/);
    assert.deepEqual(colQ.body.interactive.action.buttons.map((b) => b.reply.title), ['Así está bien', 'Colores distintos']);
    // corrige la talla primero → se cambia y se vuelve a preguntar por los colores
    await said('wamid.PV1b', 'Pedí talla S');
    await until(async () => (await call('GET', `/api/pedidos/${o.id}`)).pedido.items.every((i) => i.talla === 'S'));
    await said('wamid.PV1c', 'el color es negro y azul');
    const oc = await until(async () => { const x = (await call('GET', `/api/pedidos/${o.id}`)).pedido; return x.items.length === 2 ? x : null; });
    assert.deepEqual(oc.items.map((i) => `${i.cantidad} ${i.talla} ${i.color}`).sort(), ['1 S Azul noche', '1 S Negro']);
    await until(() => /DNI/.test(lastText()));
    await said('wamid.PV2', 'mi dni es 41 085 894');
    await until(async () => (await call('GET', `/api/pedidos/${o.id}`)).pedido.dni === '41085894');
    await until(() => /agencia Shalom|Elige la agencia/i.test(lastText()) || calls.some((x) => x.body?.to === '51915555555' && x.body?.type === 'interactive' && x.body.interactive.type === 'list'));
    const listas = () => calls.filter((x) => x.body?.to === '51915555555' && x.body?.type === 'interactive' && x.body.interactive.type === 'list');
    if (!listas().length) await said('wamid.PV3', 'Agencia Piura Centro');
    else {
      const lst = listas().pop();
      const row = lst.body.interactive.action.sections[0].rows[0];
      await hook(md({ contacts: [{ profile: { name: 'Rosa' }, wa_id: '51915555555' }], messages: [{ from: '51915555555', id: 'wamid.PV3', timestamp: ts(), type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: row.id, title: row.title } } }] }));
    }
    const o2 = await until(async () => { const x = (await call('GET', `/api/pedidos/${o.id}`)).pedido; return x.sede ? x : null; });
    assert.ok(o2.sede);
    // «Copiar formulario» del chat sale del pedido de Shopify, con el formato Shalom de siempre
    const chf = await chatOf('51915555555');
    const fm = await call('GET', `/api/chats/${chf.id}/formulario`);
    assert.ok(/^Shalom: [^\n]*[A-Za-z][^\n]*🚚📦/.test(fm.texto) && !/➡️ Sede:/.test(fm.texto) && /➡️ DNI: 41085894/.test(fm.texto) && /Monto total: S\/139/.test(fm.texto), fm.texto);
    assert.equal(fm.pedido, o.number);
    assert.match(fm.texto, /✅ Color: Negro, Azul noche|✅ Color: Azul noche, Negro/);
    const vid = () => calls.filter((x) => x.path === `${PHONE_ID}/messages` && x.body?.to === '51915555555' && x.body?.type === 'video').pop();
    await until(() => /adelanto de \*S\/30\*/.test(vid()?.body.video.caption || '') || /asesora te env/i.test(lastText()));
    if (vid()) assert.ok(/Yape o Plin/.test(vid().body.video.caption) && !/adelanto de/.test(lastText()), 'el adelanto va una sola vez, con el video');
    // Pidiendo el adelanto escribe «El color se puede cambiar» → se le pregunta, se cambia y se le recuerda el adelanto
    await said('wamid.PV3c', 'El color se puede cambiar');
    await until(() => /Ahora tienes: \*S · Negro, Azul noche\*/.test(lastText()));
    await said('wamid.PV3d', 'negro y beige');
    await until(async () => (await call('GET', `/api/pedidos/${o.id}`)).pedido.items.some((i) => i.color === 'Beige'));
    await until(() => /El adelanto sigue siendo \*S\/30\*/.test(lastText()));
    assert.ok(calls.some((x) => x.body?.to === '51915555555' && /Tu pedido quedó así:\n2 Pantalón formal talla S · Negro, Beige/.test(x.body?.text?.body || '')));
    let ch = await chatOf('51915555555');
    const labs = (await call('GET', `/api/stores/${store.id}/labels`)).labels;
    assert.ok(ch.labels.includes(labs.find((l) => l.name === 'YAPE PENDIENTE').id), 'queda YAPE PENDIENTE');
    // la captura cae en Pagos y sube a 📌
    await hook(md({ contacts: [{ profile: { name: 'Rosa' }, wa_id: '51915555555' }], messages: [{ from: '51915555555', id: 'wamid.PV4', timestamp: ts(), type: 'image', image: { id: 'MEDIA_IMG2', mime_type: 'image/jpeg' } }] }));
    const pg = await until(async () => (await call('GET', `/api/stores/${store.id}/pagos`)).pendientes.find((x) => x.chat_id === ch.id && x.captura));
    assert.equal(pg.order.id, o.id);
    assert.ok(!/Recibido/.test(lastText()), 'a la captura no se le responde nada');
    ch = await until(async () => {
      const x = await chatOf('51915555555');
      return x.listo_at > (x.pin_visto || 0) && x;
    });
    assert.ok(ch, 'nombre completo + DNI + captura → 📌');
    // Si pregunta algo, el bot no contesta: queda ATENDER PENDIENTE (y sale en la franja de llamadas)
    await said('wamid.PV5', '¿A qué hora abre la agencia?');
    const atl = labs.find((l) => l.name === 'ATENDER PENDIENTE') || (await call('GET', `/api/stores/${store.id}/labels`)).labels.find((l) => l.name === 'ATENDER PENDIENTE');
    await until(async () => (await chatOf('51915555555')).labels.includes(atl.id));
    assert.ok((await call('GET', `/api/stores/${store.id}/llamadas`)).calls.some((x) => x.wa_id === '51915555555' && x.label === 'ATENDER PENDIENTE'));
    // la asesora le escribe → se quita
    await call('POST', `/api/chats/${ch.id}/messages`, { text: 'Abre de 9 a 6 😊', raw: true });
    await until(async () => !(await chatOf('51915555555')).labels.includes(atl.id));
    // gasto de WhatsApp: Meta avisa que la plantilla se cobró como utilidad
    const msgs = (await call('GET', `/api/chats/${ch.id}/messages?limit=50`)).messages;
    const tm = msgs.find((m) => m.direction === 'out' && m.wamid);
    await hook(md({ statuses: [{ id: tm.wamid, status: 'delivered', timestamp: ts(), recipient_id: '51915555555', pricing: { billable: true, category: 'utility', type: 'regular' } }] }));
    const ms2 = msgs.filter((m) => m.direction === 'out' && m.wamid && m.id !== tm.id)[0];
    if (ms2) await hook(md({ statuses: [{ id: ms2.wamid, status: 'delivered', timestamp: ts(), recipient_id: '51915555555', pricing: { billable: false, category: 'service', type: 'free_customer_service' } }] }));
    const g = await until(async () => { const x = await call('GET', `/api/chats/${ch.id}/wa-gasto`); return x.cobrados ? x : null; });
    assert.equal(g.plantillas.utility, 1);
    assert.ok(g.pen > 0.1 && g.pen < 0.2, JSON.stringify(g));
    const G = await call('GET', `/api/stores/${store.id}/wa-gasto`);
    assert.equal(G.gratis, 1000);
    assert.ok(G.quedan <= 1000 && G.plantillas.utility >= 1, JSON.stringify(G));
    const { resumirGasto } = await import('../src/api-gasto.js');
    const R = resumirGasto([{ cat: 'service', typ: 'regular', bill: 0, n: 1000 }, { cat: 'service', typ: 'regular', bill: 1, n: 10 }, { cat: 'marketing', typ: 'regular', bill: 1, n: 2 }], { marketing: 0.07, utility: 0.03, service: 0.03, gratis: 1000, tc: 3.8 });
    assert.equal(R.quedan, 0);
    assert.equal(R.usd, 0.44);
    await call('DELETE', `/api/pedidos/${o.id}`);
  });
  await step('Shopify provincia: ✅ PROVINCIA sin agencia → se le manda la lista de agencias; recordatorio si no responde', async () => {
    await shopHook('orders/create', { id: 5570, name: '#1020', total_price: '139.00', note: '41234567', shipping_address: { first_name: 'Lucia', last_name: 'Mamani', phone: '916666666', address1: 'Jr. Puno 5', city: 'Puno', province: 'Puno' }, line_items: [{ title: 'Pantalón formal', variant_title: 'S / Negro', quantity: 2 }] }, 'shp-secret', shopUrl);
    const o = await until(async () => (await call('GET', `/api/stores/${store.id}/pedidos?q=Lucia`)).pedidos[0]);
    assert.equal(o.modo, 'agencia');
    assert.ok(!o.sede);
    const said = (id, body) => hook(md({ contacts: [{ profile: { name: 'Lucia' }, wa_id: '51916666666' }], messages: [{ from: '51916666666', id, timestamp: ts(), type: 'text', text: { body } }] }));
    await said('wamid.LU1', 'Hola, ya pagué el adelanto');
    const ch = await until(async () => chatOf('51916666666'));
    const labs = (await call('GET', `/api/stores/${store.id}/labels`)).labels;
    const prov = labs.find((l) => l.name === '✅ PROVINCIA');
    // Sin agencia ni segundo apellido no se agenda: sale la ventanita (409) con lo que falta
    const r0 = await call('PUT', `/api/chats/${ch.id}/labels/${prov.id}`);
    assert.equal(r0.status, 409, JSON.stringify(r0));
    assert.deepEqual(r0.revisar.falta, ['apellidos', 'agencia']);
    assert.ok(r0.revisar.shopify);
    // Completa el segundo apellido en la ventanita; la agencia se la pide el sistema (Shopify)
    const g = await call('POST', `/api/chats/${ch.id}/datos-provincia`, { nombre: 'Lucia Mamani Quispe' });
    assert.deepEqual(g.falta, ['agencia'], JSON.stringify(g));
    assert.equal((await call('GET', `/api/pedidos/${o.id}`)).pedido.nombre, 'Lucia Mamani Quispe');
    const r = await call('PUT', `/api/chats/${ch.id}/labels/${prov.id}?pedir=1`);
    assert.equal(r.pedido?.sede, 'pedida', JSON.stringify(r));
    const toLu = () => calls.filter((x) => x.path === `${PHONE_ID}/messages` && x.body?.to === '51916666666');
    const pide = () => toLu().filter((x) => x.body?.type === 'interactive' || /agencia Shalom/i.test(x.body?.text?.body || ''));
    await until(() => pide().length >= 1);
    // no responde → 1 recordatorio (una sola vez)
    const antes = pide().length;
    await call('POST', '/__test/jobs?shift=' + 15 * 3600e3);
    await until(() => pide().length === antes + 1);
    await call('POST', '/__test/jobs?shift=' + 15 * 3600e3);
    await wait(300);
    assert.equal(pide().length, antes + 1, 'el recordatorio va una sola vez');
    // Solo se ofrece Shalom; si ELLA escribe «Olva» → el pedido pasa a Olva y se le piden las agencias de Olva
    assert.ok(!toLu().some((x) => /Olva/.test(x.body?.interactive?.body?.text || x.body?.text?.body || '')), 'no se ofrece Olva');
    await said('wamid.LU1b', 'Mejor por Olva');
    await until(async () => (await call('GET', `/api/pedidos/${o.id}`)).pedido.courier === 'olva');
    await until(() => toLu().some((x) => /agencia Olva|Agencias? Olva/i.test(x.body?.text?.body || x.body?.interactive?.body?.text || '')));
    const lst = toLu().filter((x) => x.body?.type === 'interactive' && /Olva/.test(x.body.interactive.body?.text || '')).pop();
    if (lst) {
      const row = lst.body.interactive.action.sections[0].rows[0];
      await hook(md({ contacts: [{ profile: { name: 'Lucia' }, wa_id: '51916666666' }], messages: [{ from: '51916666666', id: 'wamid.LU2', timestamp: ts(), type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: row.id, title: row.title } } }] }));
    } else await said('wamid.LU2', 'Agencia Puno Centro');
    const o2 = await until(async () => { const x = (await call('GET', `/api/pedidos/${o.id}`)).pedido; return x.sede ? x : null; });
    assert.equal(o2.status, 'validado', 'sigue agendado: no se le pide adelanto otra vez');
    await until(() => toLu().some((x) => /sale a la agencia Olva/.test(x.body?.text?.body || '')));
    assert.ok(!toLu().some((x) => /adelanto de/.test(x.body?.text?.body || x.body?.video?.caption || '')), 'no pide adelanto');
    const fo = await call('GET', `/api/chats/${ch.id}/formulario`);
    assert.match(fo.texto, /^Olva: /);
    // La asesora manda un formulario con lo que la clienta cambió → el pedido se actualiza solo
    const form = `Olva: ${o2.sede} 🚚📦\n\n➡️ Nombre: Lucia Mamani\n➡️ DNI: 41234567\n➡️ CEL: 916666666\n\nPedido: Pantalón formal ✨\n\n✅ Cantidad: 3\n✅ Talla: S\n✅ Color: Negro, Vino, Perla\n\nMonto total: S/175\nAdelanto: S/30\nMonto restante: S/145`;
    const sent = await call('POST', `/api/chats/${ch.id}/messages`, { text: form, raw: true });
    assert.equal(sent.pedido_actualizado?.num, o.number, JSON.stringify(sent));
    const o3 = (await call('GET', `/api/pedidos/${o.id}`)).pedido;
    assert.equal(o3.total, 175);
    assert.deepEqual(o3.items.map((i) => `${i.cantidad} ${i.talla} ${i.color}`).sort(), ['1 S Negro', '1 S Perla', '1 S Vino']);
    assert.match((await call('GET', `/api/chats/${ch.id}/formulario`)).texto, /✅ Cantidad: 3[\s\S]*Monto total: S\/175/);
    await call('DELETE', `/api/pedidos/${o.id}`);
  });
  await step('Shopify: provincia va por agencia, cancelar y carrito abandonado', async () => {
    await shopHook('orders/create', { id: 5553, name: '#1003', total_price: '139.00', shipping_address: { first_name: 'Eva', phone: '913333333', address1: 'Av. Sol 1', city: 'Cusco', province: 'Cusco' }, line_items: [{ title: 'Pantalón formal', variant_title: 'M / Perla', quantity: 2 }] }, 'shp-secret', shopUrl);
    const o = await until(async () => (await call('GET', `/api/stores/${store.id}/pedidos?q=Eva`)).pedidos[0]);
    assert.equal(o.modo, 'agencia');
    assert.equal(o.status, 'por_pagar');
    assert.equal(o.adelanto, 30);
    await shopHook('orders/cancelled', { id: 5553, cancelled_at: new Date().toISOString() }, 'shp-secret', shopUrl);
    // Departamento de Lima pero fuera de Lima Metropolitana (Oyón, Huacho, Cañete…) → provincia por agencia
    await shopHook('orders/create', { id: 5556, name: '#1006', total_price: '169.00', shipping_address: { first_name: 'Jesus', last_name: 'Espinoza', phone: '912457351', address1: 'Nuevo horizonte', city: 'Oyón', province: 'Lima' }, line_items: [{ title: 'Leggings Cargo', variant_title: 'M / Beige', quantity: 2 }] }, 'shp-secret', shopUrl);
    const oy = await until(async () => (await call('GET', `/api/stores/${store.id}/pedidos?q=Jesus`)).pedidos[0]);
    assert.equal(oy.modo, 'agencia', 'Oyón es provincia');
    // La clienta escribe (ventana abierta) y la asesora toca «Seguir: sede y adelanto» → el sistema pide el DNI (no hay)
    await hook(md({ contacts: [{ profile: { name: 'Jesus' }, wa_id: '51912457351' }], messages: [{ from: '51912457351', id: 'wamid.OY1', timestamp: ts(), type: 'text', text: { body: 'No, quiero otro color' } }] }));
    const jc = await until(async () => (await call('GET', `/api/stores/${store.id}/chats?q=Jesus`)).chats?.[0]);
    const sg = await call('POST', `/api/chats/${jc.id}/provincia-seguir`);
    assert.equal(sg.ok, true, JSON.stringify(sg));
    assert.equal(sg.paso, 'dni');
    assert.ok(await until(() => calls.some((x) => x.path === `${PHONE_ID}/messages` && x.body?.to === '51912457351' && /DNI/.test(x.body?.text?.body || ''))));
    await shopHook('orders/cancelled', { id: 5556, cancelled_at: new Date().toISOString() }, 'shp-secret', shopUrl);
    await until(async () => (await call('GET', `/api/pedidos/${oy.id}`)).pedido.status === 'cancelado');
    await until(async () => (await call('GET', `/api/stores/${store.id}/pedidos?q=Eva`)).pedidos[0]?.status === 'cancelado');
    await call('PATCH', `/api/stores/${store.id}/autos/carrito`, { on: true, delay_min: 30 });
    await shopHook('checkouts/create', { token: 'ck-abc', total_price: '89.00', shipping_address: { first_name: 'Noa', phone: '914444444' }, line_items: [{ title: 'Pantalón formal', variant_title: 'XS / Vino', quantity: 1 }] }, 'shp-secret', shopUrl);
    await wait(800);
    await call('POST', '/__test/jobs?shift=' + 31 * 60e3);
    await until(async () => (await call('GET', `/api/stores/${store.id}/avisos`)).events.some((e) => /No se mandó «Carrito abandonado/.test(e.title)));
    // sección Carritos: la clienta que dejó su compra a medias
    let K = await call('GET', `/api/stores/${store.id}/carritos?f=todos`);
    const kk = K.carritos.find((x) => x.nombre === 'Noa');
    assert.ok(kk, JSON.stringify(K));
    assert.equal(kk.total, 89);
    assert.equal(kk.items[0].talla, 'XS');
    assert.equal(K.aviso.on, true);
    assert.ok(K.resumen.total >= 1);
    assert.equal((await call('GET', `/api/stores/${store.id}/carritos?q=noa`)).carritos.length, 1);
    const sendNow = await call('POST', `/api/carritos/${kk.id}/aviso`);
    assert.equal(sendNow.status, 400, 'el número de prueba no está conectado: explica el motivo');
    assert.ok(sendNow.error);
    // reporte de tiendas Shopify: pedidos de la web, cancelados y carritos
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date());
    const W = await call('GET', `/api/stores/${store.id}/reporte-web?desde=${today}&hasta=${today}`);
    assert.ok(W.totales.web >= 1, JSON.stringify(W.totales));
    assert.ok(W.totales.cancelados >= 1);
    assert.ok(W.carritos.abandonados >= 1);
    assert.ok(W.productos.some((x) => /Pantalón/i.test(x.name)));
    assert.equal(W.series.length, 24);
    // si la tienda vuelve a «por mensajes», lo que mande Shopify no crea pedidos
    await call('PATCH', `/api/stores/${store.id}`, { canal: 'mensajes' });
    const before = (await call('GET', `/api/stores/${store.id}/pedidos?vista=pendientes`)).pedidos.length;
    const res = await shopHook('orders/create', { id: 7777, name: '#1099', total_price: '89.00', phone: '+51 913 333 333', shipping_address: { first_name: 'Eva', phone: '913333333', city: 'Lince', province: 'Lima' }, line_items: [{ title: 'Pantalón formal', variant_title: 'M / Negro', quantity: 1 }] }, 'shp-secret', shopUrl);
    assert.equal(res.status, 200);
    assert.equal((await call('GET', `/api/stores/${store.id}/pedidos?vista=pendientes`)).pedidos.length, before);
    assert.ok((await call('GET', `/api/stores/${store.id}/avisos`)).events.some((e) => /no se guardó/.test(e.title)));
  });
  await step('guardar el lienzo valida los bloques', async () => {
    const f = await call('GET', `/api/bot/flows/${flowId}`);
    const g = f.flow.graph;
    g.nodes.find((n) => n.id === 'precios').x = 500;
    assert.equal((await call('PUT', `/api/bot/flows/${flowId}`, { graph: g })).flow.graph.nodes.find((n) => n.id === 'precios').x, 500);
    assert.equal((await call('PUT', `/api/bot/flows/${flowId}`, { graph: { nodes: [{ id: 'a', type: 'raro' }] } })).status, 400);
  });
  await step('franja de llamadas: pendientes por día y resultado', async () => {
    const labels = (await call('GET', `/api/stores/${store.id}/labels`)).labels;
    const lima = labels.find((l) => l.name === 'LIMA PENDIENTE');
    const c = await chatOf('51911111112');
    await call('PUT', `/api/chats/${c.id}/labels/${lima.id}`);
    let r = await call('GET', `/api/stores/${store.id}/llamadas`);
    const row = r.calls.find((x) => x.id === c.id && x.label === 'LIMA PENDIENTE');
    assert.ok(row && !row.last_result && row.tries === 0);
    // «Clientes por llamar para cerrar»: está en el total del día y todavía no se le llamó
    assert.ok(r.meta.ids.includes(c.id) && !r.meta.llamadas_ids.includes(c.id));
    const antes = r.meta.llamadas;
    await call('POST', `/api/chats/${c.id}/llamada`, { result: 'no_contesto', label: 'LIMA PENDIENTE' });
    r = await call('GET', `/api/stores/${store.id}/llamadas`);
    assert.ok(r.meta.llamadas_ids.includes(c.id) && r.meta.llamadas === antes + 1 && r.meta.total >= r.meta.llamadas);
    assert.equal(r.calls.find((x) => x.id === c.id).last_result, 'no_contesto');
    assert.equal(r.calls.find((x) => x.id === c.id).tries, 1);
    await call('POST', `/api/chats/${c.id}/llamada`, { result: 'cerro', label: 'LIMA PENDIENTE' });
    r = await call('GET', `/api/stores/${store.id}/llamadas`);
    assert.ok(!r.calls.some((x) => x.id === c.id));
    assert.ok(r.meta.ids.includes(c.id), 'la que cerró sigue contando en las llamadas de hoy');
    const tot = await call('GET', '/api/llamadas-total');
    assert.ok(tot.total >= 1 && tot.llamadas >= 1 && tot.falta === tot.total - tot.llamadas);
    const after = await chatOf('51911111112');
    assert.ok(after.labels.includes(labels.find((l) => l.name === '✅ LIMA').id));
    assert.equal((await call('POST', `/api/chats/${c.id}/llamada`, { result: 'raro' })).status, 400);
    // ⏱ Mi equipo: latido, horario y el día de cada persona
    assert.equal((await call('POST', '/api/me/latido', { store_id: store.id })).ok, true);
    const me = await call('GET', '/api/me');
    const coId = me.companies[0].id;
    const team = await call('GET', `/api/companies/${coId}/team`);
    const otra = team.members.find((m) => m.id !== me.user.id);
    if (otra) {
      assert.equal((await call('PUT', '/api/equipo/horarios', { company_id: coId, user_id: otra.id, entra: '7:00', sale: '15:00', descansos: [{ nombre: 'Desayuno', de: '09:00', a: '09:30' }] })).ok, true);
      assert.equal((await call('PUT', '/api/equipo/horarios', { company_id: coId, user_id: otra.id, entra: 'x', sale: '15:00' })).status, 400);
    }
    const pr = await call('GET', '/api/equipo/productividad');
    assert.ok(Array.isArray(pr.personas) && pr.t0 > 0);
    const { analizar } = await import('../src/productividad.js');
    const t0 = Date.UTC(2026, 11, 29, 5);
    const at = (h, m) => t0 + (h * 60 + m) * 60e3;
    const a = analizar([{ k: 'msg', t: at(7, 12) }, { k: 'abre', c: 5, t: at(7, 30) }, { k: 'msg', c: 5, t: at(7, 45) }, { k: 'msg', c: 9, t: at(8, 30) }],
      { entra: '07:00', sale: '15:00', descansos: [{ nombre: 'Desayuno', de: '09:00', a: '09:30' }] }, t0, at(16, 0));
    assert.equal(a.tarde, 12);
    assert.ok(a.huecos.some((g) => g.tipo === 'chat' && g.min === 15), 'abrir y actuar en el chat = en chat');
    assert.ok(a.huecos.some((g) => g.tipo === 'muerto' && g.min === 45), 'de 7:45 a 8:30 sin acciones');
    assert.equal(a.huecos.find((g) => g.final).min, 360, 'hasta las 15:00 menos el desayuno');
  });
  await step('Reportes: mensajes, ventas, Lima/provincia, tallas, colores y anuncios', async () => {
    const { colorsOf, tallaOf } = await import('../src/api-reportes.js');
    assert.deepEqual(colorsOf('negro, plomo claro y guinda'), ['Negro', 'Gris claro', 'Vino']);
    assert.deepEqual(colorsOf('2 azul + blanco'), ['Azul noche', 'Perla']);
    assert.equal(tallaOf('m'), 'M');
    assert.equal(tallaOf('30'), 'S');
    const r = await call('GET', `/api/stores/${store.id}/reporte`);
    assert.equal(r.status, 200, JSON.stringify(r));
    assert.ok(r.oneDay && r.series.length === 24);
    assert.ok(r.totales.mensajes > 0 && r.totales.chats > 0);
    // la tienda ya tiene pedidos: las ventas salen de Pedidos (sin cancelados)
    assert.equal(r.fuente, 'pedidos');
    assert.equal(r.totales.ventas, 5, JSON.stringify(r.totales));
    assert.equal(r.totales.lima, 4);
    assert.equal(r.totales.provincia, 1);
    assert.equal(r.totales.monto, 631);
    assert.equal(r.tallas.reduce((a, x) => a + x.value, 0), r.totales.unidades);
    assert.ok(r.tallas.some((x) => x.name === 'S'));
    assert.ok(r.colores.some((x) => x.name === 'Negro'));
    assert.ok(r.anuncios.some((a) => a.ventas > 0));
    assert.equal(r.llamadas.cerro, 1);
    assert.equal(r.series.reduce((a, x) => a + x.ventas, 0), 5);
    const w = await call('GET', `/api/stores/${store.id}/reporte?desde=2026-01-01&hasta=2026-01-07`);
    assert.equal(w.series.length, 7);
    assert.equal(w.totales.ventas, 0);
    assert.equal((await call('GET', `/api/stores/${store.id}/reporte?desde=2026-02-01&hasta=2026-01-01`)).status, 400);
  });
  await step('Clientes: lista, buscar por datos, editar datos, borrar lo del bot', async () => {
    let r = await call('GET', `/api/stores/${store.id}/clientes?limit=200`);
    assert.ok(r.total >= 5 && r.clientes.every((c) => !c.wa_id.startsWith('sim')), 'el simulador no sale');
    const c = r.clientes.find((x) => x.wa_id === '51911111111');
    assert.ok(c.msgs > 0 && Array.isArray(c.labels));
    // números y segmentos (salen de los pedidos)
    assert.ok(r.kpis && r.kpis.compraron >= 1 && r.kpis.pedidos >= 5 && r.kpis.ticket > 0, JSON.stringify(r.kpis));
    assert.equal(r.kpis.total, r.total);
    assert.equal(r.kpis.nueva + r.kpis.una + r.kpis.frecuente + r.kpis.vip + r.kpis.reactivar, r.kpis.total);
    const buyer = r.clientes.find((x) => x.compras > 0);
    assert.ok(buyer && buyer.gastado > 0);
    const seg = await call('GET', `/api/stores/${store.id}/clientes?seg=nueva&limit=200`);
    assert.equal(seg.total, r.kpis.nueva);
    assert.ok(seg.clientes.every((x) => x.compras === 0));
    const one = await call('GET', `/api/stores/${store.id}/clientes?seg=una&limit=200`);
    assert.ok(one.clientes.every((x) => x.compras === 1));
    r = await call('GET', `/api/stores/${store.id}/clientes?q=Negro`);
    assert.ok(r.clientes.some((x) => x.id === c.id), 'busca dentro de los datos del bot');
    assert.equal((await call('PUT', `/api/chats/${c.id}/datos`, { datos: { 'mal dato!': 'x' } })).status, 400);
    r = await call('PUT', `/api/chats/${c.id}/datos`, { datos: { talla: 'L', distrito: 'Los Olivos', vacio: '' } });
    assert.deepEqual(r.datos, { talla: 'L', distrito: 'Los Olivos' });
    assert.equal(JSON.parse((await call('GET', `/api/chats/${c.id}`)).chat.bot_vars).distrito, 'Los Olivos');
    const csv = await (await call('GET', `/api/stores/${store.id}/clientes.csv`, undefined, { raw: true })).text();
    assert.match(csv, /Celular/);
    assert.match(csv, /Los Olivos/);
    await call('POST', `/api/chats/${c.id}/bot`, { action: 'clear' });
    const after = (await call('GET', `/api/chats/${c.id}`)).chat;
    assert.equal(after.bot_vars, null);
    assert.equal(after.bot_flow_id, null);
  });
  await step('notas de voz: se pasan a texto y se ven en el chat', async () => {
    const wa = '51933333333';
    await hook(md({ contacts: [{ profile: { name: 'Voz' }, wa_id: wa }], messages: [{ from: wa, id: 'wamid.VOZ1', timestamp: ts(), type: 'audio', audio: { id: 'MEDIA_AUD1', mime_type: 'audio/ogg; codecs=opus', voice: true } }] }));
    const c = await until(async () => chatOf(wa));
    const m = await until(async () => (await msgsOf(c.id)).find((x) => x.type === 'audio' && x.transcript));
    assert.match(m.transcript, /talla M/);
    assert.match((await chatOf(wa)).last_preview, /^🎤 Hola, soy talla M/);
    // apagado: llega el audio sin texto
    await call('PATCH', `/api/stores/${store.id}/bot/settings`, { voz_on: false });
    await hook(md({ contacts: [{ profile: { name: 'Voz' }, wa_id: wa }], messages: [{ from: wa, id: 'wamid.VOZ2', timestamp: ts(), type: 'audio', audio: { id: 'MEDIA_AUD2', mime_type: 'audio/ogg', voice: true } }] }));
    const m2 = await until(async () => (await msgsOf(c.id)).find((x) => x.wamid === 'wamid.VOZ2' && x.media_status === 'ok'));
    await wait(500);
    assert.equal((await msgsOf(c.id)).find((x) => x.id === m2.id).transcript, null);
    assert.equal((await call('PATCH', `/api/stores/${store.id}/bot/settings`, { voz_on: true })).settings.voz_on, 1);
  });
  await step('Clientes: vaciar conversación y borrar clienta', async () => {
    const c = await chatOf('51911111114');
    assert.ok((await msgsOf(c.id)).length > 0);
    assert.equal((await call('DELETE', `/api/chats/${c.id}/messages`)).ok, true);
    assert.equal((await msgsOf(c.id)).length, 0);
    assert.ok(await chatOf('51911111114'), 'la clienta se queda');
    const d = await chatOf('51911111115');
    assert.equal((await call('DELETE', `/api/chats/${d.id}`)).ok, true);
    assert.equal(await chatOf('51911111115'), undefined);
    assert.equal((await call('GET', `/api/chats/${d.id}`)).status, 404);
  });
  await step('Perfil de WhatsApp: leer, guardar y cambiar foto', async () => {
    let r = await call('GET', `/api/stores/${store.id}/perfil`);
    assert.equal(r.status, 200, JSON.stringify(r));
    assert.equal(r.profile.about, 'Hola');
    assert.equal(r.profile.vertical, 'APPAREL');
    assert.ok(r.verticals.APPAREL);
    assert.equal((await call('PATCH', `/api/stores/${store.id}/perfil`, { about: 'x'.repeat(140) })).status, 400);
    assert.equal((await call('PATCH', `/api/stores/${store.id}/perfil`, { websites: ['instagram.com/x'] })).status, 400);
    assert.equal((await call('PATCH', `/api/stores/${store.id}/perfil`, { vertical: 'RARO' })).status, 400);
    r = await call('PATCH', `/api/stores/${store.id}/perfil`, { about: 'Pantalones formales', description: 'Envío gratis', websites: ['https://instagram.com/porte', ''], vertical: 'APPAREL', email: 'hola@porte.pe' });
    assert.equal(r.ok, true);
    const sent = calls.filter((x) => x.method === 'POST' && x.path === `${PHONE_ID}/whatsapp_business_profile`).pop();
    assert.equal(sent.body.messaging_product, 'whatsapp');
    assert.deepEqual(sent.body.websites, ['https://instagram.com/porte']);
    const fd = new FormData();
    fd.append('file', new Blob([IMG], { type: 'image/jpeg' }), 'perfil.jpg');
    r = await call('POST', `/api/stores/${store.id}/perfil/foto`, undefined, { form: fd });
    assert.equal(r.ok, true, JSON.stringify(r));
    const pic = calls.filter((x) => x.method === 'POST' && x.path === `${PHONE_ID}/whatsapp_business_profile`).pop();
    assert.equal(pic.body.profile_picture_handle, 'HANDLE1');
  });
  await step('conectar WhatsApp con un clic (Registro insertado)', async () => {
    const me = await call('GET', '/api/me');
    const n = await call('POST', `/api/companies/${me.companies[0].id}/stores`, { name: 'Alumna', canal: 'mensajes' });
    const sid = n.store_id;
    const info = await call('GET', `/api/stores/${sid}/whatsapp/signup`);
    assert.equal(info.ready, true, JSON.stringify(info));
    assert.equal(info.app_id, 'APP123');
    assert.equal(info.config_id, 'CFG1');
    // código vencido → no se conecta y queda el error
    let r = await call('POST', `/api/stores/${sid}/whatsapp/signup`, { code: 'es-code-expired000', phone_number_id: '880000000001', waba_id: '770000000001' });
    assert.equal(r.ok, false);
    assert.match(r.error, /30 segundos/);
    // Meta pide el mismo redirect_uri de la ventana (subcódigo 36008): se prueba hasta dar con el correcto
    const { redirectCandidates } = await import('../src/signup.js');
    assert.deepEqual(redirectCandidates('https://x.com/config?a=1', 'https://x.com'), [null, 'https://x.com/config', 'https://x.com/', 'https://x.com', '']);
    const xd = 'https://staticxx.facebook.com/x/connect/xd_arbiter/?version=46#cb=f1&domain=x.com';
    assert.equal(redirectCandidates('https://x.com/', 'https://x.com', xd)[0], xd, 'primero la dirección que usó la ventana de Meta');
    assert.equal(redirectCandidates('https://x.com/', 'https://x.com', 'https://malo.com/x')[0], null, 'nunca una dirección de otro sitio');
    const nr = calls.length;
    r = await call('POST', `/api/stores/${sid}/whatsapp/signup`, { code: 'es-code-redirect00', phone_number_id: '880000000001', waba_id: '770000000001', page_url: `${BASE}/configuracion` });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.ok(calls.slice(nr).filter((x) => x.path === 'oauth/access_token').length >= 2, 'reintentó con otro redirect_uri');
    r = await call('POST', `/api/stores/${sid}/whatsapp/signup`, { code: 'es-code-1234567890', phone_number_id: '880000000001', waba_id: '770000000001' });
    assert.equal(r.ok, true, JSON.stringify(r));
    const st = r.stores.find((x) => x.id === sid);
    assert.equal(st.status, 'activo');
    assert.equal(st.connected_via, 'embedded');
    assert.equal(st.verified_name, 'Tienda Alumna');
    assert.ok(st.token_exp > Date.now() + 59 * 864e5, 'guarda cuándo vence el permiso de Meta (60 días)');
    assert.ok(r.steps.some((x) => /vence el/.test(x)));
    assert.ok(r.steps.some((x) => /Compra a Meta \(anuncios\): prendida/.test(x)), 'la Compra a Meta se prende sola al conectar');
    const cfgA = await call('GET', `/api/stores/${sid}/pedidos-config`);
    assert.equal(cfgA.capi.on, true);
    assert.equal(cfgA.capi.dataset, 'DS880');
    await call('PATCH', `/api/stores/${sid}/capi`, { on: false });
    await call('POST', `/api/stores/${sid}/connect`);
    assert.equal((await call('GET', `/api/stores/${sid}/pedidos-config`)).capi.on, false, 'si la apagó a mano, al volver a conectar no se prende');
    const { tokenReminders } = await import('../src/signup.js');
    assert.equal(typeof tokenReminders, 'function');
    const reg = calls.filter((x) => x.path === '880000000001/register').pop();
    assert.ok(/^\d{6}$/.test(reg.body.pin));
    // el token quedó guardado cifrado y se usa después (Probar conexión)
    const before = calls.length;
    await call('POST', `/api/stores/${sid}/connect`);
    assert.ok(calls.slice(before).some((x) => x.path === '880000000001'), 'usa el token de la tienda');
    // el mismo número no puede ir en otra tienda
    const n2 = await call('POST', `/api/companies/${me.companies[0].id}/stores`, { name: 'Alumna 2' });
    r = await call('POST', `/api/stores/${n2.store_id}/whatsapp/signup`, { code: 'es-code-1234567890', phone_number_id: '880000000001', waba_id: '770000000001' });
    assert.equal(r.ok, false);
    assert.match(r.error, /ya está en la tienda/);
    assert.equal((await call('DELETE', `/api/stores/${sid}`, { confirm: 'Alumna' })).status, 200);
    assert.equal((await call('DELETE', `/api/stores/${n2.store_id}`, { confirm: 'Alumna 2' })).status, 200);
  });
  await step('coexistencia: conectar, traer contactos e historial, y desconexión desde el celular', async () => {
    const me = await call('GET', '/api/me');
    const n = await call('POST', `/api/companies/${me.companies[0].id}/stores`, { name: 'Coex', canal: 'mensajes' });
    const sid = n.store_id;
    const before = calls.length;
    let r = await call('POST', `/api/stores/${sid}/whatsapp/signup`, { code: 'es-code-1234567890', phone_number_id: '880000000001', waba_id: '770000000001', coexistencia: true });
    assert.equal(r.ok, true, JSON.stringify(r));
    const mine = calls.slice(before);
    assert.ok(!mine.some((x) => x.path === '880000000001/register'), 'en coexistencia NO se registra el número');
    const syncs = mine.filter((x) => x.path === '880000000001/smb_app_data').map((x) => x.body.sync_type);
    assert.deepEqual(syncs.sort(), ['history', 'smb_app_state_sync']);
    let st = r.stores.find((x) => x.id === sid);
    assert.equal(st.connected_via, 'coexistencia');
    assert.equal(st.coex_sync.contacts.ok, true);
    assert.equal(st.coex_sync.history.request_id, 'REQ-history');
    // reintentar no vuelve a pedir lo que ya salió bien (Meta deja una sola vez)
    const b2 = calls.length;
    r = await call('POST', `/api/stores/${sid}/whatsapp/coex-sync`);
    assert.equal(r.ok, true);
    assert.equal(calls.slice(b2).filter((x) => x.path === '880000000001/smb_app_data').length, 0);
    const mdx = (extra) => ({ messaging_product: 'whatsapp', metadata: { display_phone_number: '51955000001', phone_number_id: '880000000001' }, ...extra });
    // contactos del celular: el nombre guardado aparece en el chat
    await hook(mdx({ state_sync: [{ type: 'contact', contact: { full_name: 'Rosa Clienta', first_name: 'Rosa', phone_number: '51977000111' }, action: 'add', metadata: { timestamp: ts() } }] }), 'smb_app_state_sync');
    // historial: un chat viejo con mensajes de ida y vuelta (no despierta al bot ni suma no leídos)
    const old = Math.floor(Date.now() / 1000) - 5 * 86400;
    await hook(mdx({ history: [{ metadata: { phase: 2, chunk_order: 1, progress: 100 }, threads: [{ id: '51977000111', messages: [
      { from: '51977000111', id: 'wamid.H1', timestamp: String(old), type: 'text', text: { body: 'Hola, ¿tienen talla M?' }, history_context: { status: 'read' } },
      { from: '51955000001', to: '51977000111', id: 'wamid.H2', timestamp: String(old + 60), type: 'text', text: { body: 'Sí hay 😊' }, history_context: { status: 'read' } },
      { from: '51977000111', id: 'wamid.H3', timestamp: String(old + 120), type: 'media_placeholder', history_context: { status: 'played' } },
    ] }] }] }), 'history');
    await wait(300);
    const list = await call('GET', `/api/stores/${sid}/chats`);
    const ch = list.chats.find((x) => x.wa_id === '51977000111');
    assert.ok(ch, 'el chat del historial aparece');
    assert.equal(ch.name, 'Rosa Clienta');
    assert.equal(ch.unread, 0);
    assert.ok(Date.now() - ch.created_at > 4 * 864e5, 'con la fecha real del primer mensaje');
    const msgs = (await call('GET', `/api/chats/${ch.id}/messages`)).messages;
    assert.equal(msgs.find((x) => x.wamid === 'wamid.H2').sender, 'cel');
    assert.equal(msgs.find((x) => x.wamid === 'wamid.H1').direction, 'in');
    st = (await call('GET', '/api/me')).stores.find((x) => x.id === sid);
    assert.ok(st.coex_sync.history.done, 'historial completo');
    assert.equal(st.coex_sync.contacts.n, 1);
    // se desconecta desde la app del celular → queda pendiente con aviso
    const payload = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: 'PARTNER1', changes: [{ field: 'account_update', value: { event: 'PARTNER_REMOVED', waba_info: { waba_id: '770000000001', owner_business_id: 'B1' }, disconnection_info: { reason: 'PRIMARY_INACTIVITY', initiated_by: 'SYSTEM' } } }] }] });
    await fetch(BASE + '/webhook', { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': sign(payload) }, body: payload });
    st = (await call('GET', '/api/me')).stores.find((x) => x.id === sid);
    assert.equal(st.status, 'pendiente');
    assert.match(st.connect_error, /celular/);
    assert.equal((await call('DELETE', `/api/stores/${sid}`, { confirm: 'Coex' })).status, 200);
  });
  await step('alumnos: registro con prueba gratis, precio, Panel Suyon y bloqueo', async () => {
    const { statusOf, priceOf, DEFAULT_PLAN } = await import('../src/billing.js');
    const T = Date.now();
    assert.equal(statusOf({ plan_status: 'trial', trial_ends_at: T - 1 }, DEFAULT_PLAN, T).state, 'trial_over');
    assert.equal(statusOf({ plan_status: 'trial', trial_ends_at: T - 1 }, DEFAULT_PLAN, T).blocked, true);
    assert.equal(statusOf({ plan_status: 'active', paid_until: T - 864e5 }, DEFAULT_PLAN, T).state, 'grace');
    assert.equal(statusOf({ plan_status: 'active', paid_until: T - 5 * 864e5 }, DEFAULT_PLAN, T).blocked, true);
    assert.equal(priceOf(DEFAULT_PLAN, { numbers: 2, users: 3 }).total, 60, 'base + 1 número en pack (S/15) + 2 trabajadoras (S/10)');
    // las empresas de Jordan quedan sin cobro
    let me = await call('GET', '/api/me');
    assert.ok(me.companies.every((x) => x.plan.state === 'free'));
    // un alumno se registra solo (con su propia sesión)
    let jar = '';
    const as = async (method, path, data) => {
      const res = await fetch(BASE + path, { method, headers: { 'x-crm': '1', 'content-type': 'application/json', ...(jar ? { cookie: jar } : {}) }, body: data ? JSON.stringify(data) : undefined });
      const sc = res.headers.get('set-cookie');
      if (sc) jar = sc.split(';')[0];
      return { status: res.status, ...(await res.json().catch(() => ({}))) };
    };
    assert.equal((await as('GET', '/api/registro')).open, true);
    assert.equal((await as('POST', '/api/registro', { name: 'Ana', email: 'ana@alumna.pe', password: 'corta', company: 'Ana Store' })).status, 400);
    let r = await as('POST', '/api/registro', { name: 'Ana', email: 'ana@alumna.pe', password: 'clave-segura-9', company: 'Ana Store', phone: '999 111 222', canal: 'mensajes', rubro: 'simple' });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal((await as('POST', '/api/registro', { name: 'Ana', email: 'ana@alumna.pe', password: 'clave-segura-9', company: 'Otra' })).status, 409);
    me = await as('GET', '/api/me');
    const co = me.companies[0];
    assert.equal(co.role, 'dueno');
    assert.equal(co.plan.state, 'trial');
    assert.equal(co.plan.days_left, 15);
    assert.equal(me.user.is_admin, false);
    // su primera tienda nace sola con lo que eligió, y con el asistente pendiente
    assert.equal(me.stores.length, 1);
    const s1 = { store_id: me.stores[0].id };
    assert.equal(me.stores[0].rubro, 'simple');
    assert.equal(me.stores[0].canal, 'mensajes');
    assert.equal(me.stores[0].setup, 1);
    assert.equal(me.stores[0].name, 'Ana Store');
    const lb = await as('GET', `/api/stores/${s1.store_id}/labels`);
    assert.ok(!lb.labels.some((l) => l.name.startsWith('Talla ')), 'sin variantes: sin etiquetas de talla');
    // asistente: preguntas → bot, IA y precios
    const pre = await as('GET', `/api/stores/${s1.store_id}/bot`);
    assert.doesNotMatch(pre.settings.ia_prompt, /Porte/, 'sin el prompt de Porte');
    assert.ok(!pre.template_assets.some((x) => x.key === 'colores-XS'), 'sin la lista de archivos de Porte');
    let A = await as('GET', `/api/stores/${s1.store_id}/asistente`);
    assert.equal(A.respuestas, null);
    assert.equal((await as('POST', `/api/stores/${s1.store_id}/asistente`, { producto: 'Cápsulas', precios: {} })).status, 400);
    A = await as('POST', `/api/stores/${s1.store_id}/asistente`, {
      marca: 'Ana Store', producto: 'Cápsulas de colágeno', descripcion: '60 cápsulas, 1 mes', beneficios: 'Piel\nUñas',
      precios: { 1: '59', 2: '99', 3: '129.90' }, lima: true, provincia: true, adelanto: 20, faq: '¿Cuántas al día? → 2', trato: 'cercano', palabra: 'Quiero colágeno',
    });
    assert.ok(A.flow_id, JSON.stringify(A));
    assert.equal(A.respuestas.producto, 'Cápsulas de colágeno');
    assert.deepEqual(A.assets.map((x) => x.key), ['precios', 'producto', 'audio-seguimiento', 'video-producto', 'fotos-pedidos', 'confianza-lima', 'video-envios', 'confianza-provincia', 'foto-despacho']);
    assert.equal(A.assets[0].need, 'si');
    // antes del asistente, la tienda de una alumna NO trae el prompt ni la plantilla de las marcas de Jordan
    assert.equal((await as('POST', `/api/stores/${s1.store_id}/bot/flows`, { template: 'pantalon' })).status, 403);
    const clave = await call('POST', `/api/admin/empresas/${co.id}`, { action: 'clave' });
    assert.match(clave.link, /\/clave\/[\w-]+$/);
    assert.equal(clave.email, 'ana@alumna.pe');
    let bot = await as('GET', `/api/stores/${s1.store_id}/bot`);
    assert.match(bot.settings.ia_prompt, /Vendes Cápsulas de colágeno\./);
    assert.match(bot.settings.ia_prompt, /S\/129\.90/);
    assert.match(bot.settings.ia_prompt, /separas con S\/20/);
    assert.match(bot.settings.ia_knowledge, /Cuántas al día/);
    assert.equal(bot.rubro, 'simple');
    assert.deepEqual(bot.template_assets.map((x) => x.key), A.assets.map((x) => x.key));
    let fl = await as('GET', `/api/bot/flows/${A.flow_id}`);
    assert.equal(fl.flow.active, 0, 'nace apagado');
    assert.equal(fl.flow.name, 'Ventas Cápsulas de colágeno');
    const g = fl.flow.graph;
    assert.deepEqual(g.sequences[0].steps.map((x) => x.after_min), [15, 40, 180, 900], 'mismo orden que el abordaje de Jordan');
    assert.ok(g.sequences[0].steps[1].items[0].opcional, 'el audio es opcional');
    assert.deepEqual(g.nodes.find((n) => n.type === 'ia').cases.map((c) => c.id), ['yape_sede', 'lima_ok', 'persona', 'yape_luego']);
    assert.deepEqual(g.nodes.find((n) => n.id === 'inicio').trigger.keywords, ['Quiero colágeno']);
    // probar en el simulador: precios (falta la foto → aviso) y la pregunta con botones
    let sm = await as('POST', `/api/stores/${s1.store_id}/sim/reset`, { flow_id: A.flow_id });
    sm = await as('POST', `/api/stores/${s1.store_id}/sim/send`, { text: 'hola' });
    const outs = sm.messages.filter((m) => m.direction === 'out').map((m) => m.body || '');
    assert.ok(outs.some((t) => /Cápsulas de colágeno/.test(t) && /S\/99/.test(t)), JSON.stringify(outs));
    assert.ok(outs.some((t) => /Cuántas unidades/.test(t)), JSON.stringify(outs));
    // la segunda vez, el asistente actualiza el mismo flujo (no crea otro)
    const A2 = await as('POST', `/api/stores/${s1.store_id}/asistente`, { ...A.respuestas, precios: { 1: 49 }, provincia: false });
    assert.equal(A2.flow_id, A.flow_id);
    assert.ok(!A2.assets.some((x) => x.key === 'foto-despacho'), 'sin provincia no pide foto de despacho');
    bot = await as('GET', `/api/stores/${s1.store_id}/bot`);
    assert.equal(bot.flows.length, 1);
    assert.doesNotMatch(bot.settings.ia_prompt, /FORMULARIO SHALOM/);
    // IA del alumno: sin su clave de Anthropic la IA no responde (nunca usa la clave ni el saldo de Jordan)
    me = await as('GET', '/api/me');
    assert.equal(me.companies[0].ia_conectada, false);
    assert.equal(me.companies[0].ia_saldo, undefined, 'ya no hay billetera');
    assert.equal((await call('GET', '/api/me')).companies[0].ia_conectada, null, 'las empresas de Jordan usan la IA del sistema');
    let pl = await as('GET', `/api/companies/${co.id}/plan`);
    assert.equal(pl.ia.propia, true);
    assert.equal(pl.ia.conectada, false);
    assert.equal((await as('GET', `/api/stores/${s1.store_id}/asistente`)).ia.conectada, false, 'el asistente pide conectar la IA');
    assert.equal((await as('GET', `/api/stores/${s1.store_id}/bot`)).ia_propia.conectada, false);
    const keysAntes = iaKeys.length;
    sm = await as('POST', `/api/stores/${s1.store_id}/sim/send`, { text: 'quiero 2' });
    assert.ok(!sm.messages.slice(-3).some((m) => m.sender === 'ia' && m.direction === 'out'), 'sin su IA no responde la IA');
    assert.ok(sm.messages.some((m) => m.sender === 'sys' && /Conecta tu IA/.test(m.body || '')), JSON.stringify(sm.messages.slice(-3)));
    assert.equal(iaKeys.length, keysAntes, 'no se usó la clave de Jordan');
    // conectar: formato, clave mala, sin saldo y buena
    assert.equal((await as('PUT', `/api/companies/${co.id}/ia`, { key: 'hola' })).status, 400);
    const mala = await as('PUT', `/api/companies/${co.id}/ia`, { key: 'sk-ant-mala-1234567890abcdefghij' });
    assert.equal(mala.status, 400);
    assert.match(mala.error, /no funciona/);
    const sinSaldo = await as('PUT', `/api/companies/${co.id}/ia`, { key: 'sk-ant-sinsaldo-1234567890abcdef' });
    assert.equal(sinSaldo.status, 400);
    assert.match(sinSaldo.error, /no tiene saldo/);
    const ok = await as('PUT', `/api/companies/${co.id}/ia`, { key: 'sk-ant-alumna-1234567890abcdefghijk' });
    assert.equal(ok.ia.conectada, true);
    assert.match(ok.ia.hint, /^sk-ant-alu…hijk$/);
    assert.equal((await as('GET', '/api/me')).companies[0].ia_conectada, true);
    assert.equal((await call('GET', `/api/companies/${co.id}/ia`)).status, 404, 'Jordan no ve la clave del alumno');
    const gastoJordan = async () => (await call('GET', '/api/admin/ia-saldo')).proveedores.find((x) => x.id === 'anthropic').ultimos_30;
    const spend0 = await gastoJordan();
    sm = await as('POST', `/api/stores/${s1.store_id}/sim/reset`, { flow_id: A.flow_id });
    sm = await as('POST', `/api/stores/${s1.store_id}/sim/send`, { text: 'hola' });
    sm = await as('POST', `/api/stores/${s1.store_id}/sim/send`, { text: 'quiero 2' });
    assert.ok(iaKeys.slice(keysAntes).length && iaKeys.slice(keysAntes).every((k) => k.startsWith('sk-ant-alumna')), 'la IA del alumno usa SU clave: ' + iaKeys.slice(keysAntes));
    assert.equal(await gastoJordan(), spend0, 'lo del alumno no cuenta en el saldo de Jordan');
    // desconectar
    assert.equal((await as('DELETE', `/api/companies/${co.id}/ia`)).ia.conectada, false);
    await as('PUT', `/api/companies/${co.id}/ia`, { key: 'sk-ant-alumna-1234567890abcdefghijk' });
    assert.equal((await fetch(BASE + '/api/correo/clave', { method: 'POST', headers: { 'x-crm': '1', 'content-type': 'application/json' }, body: '{"email":"ana@alumna.pe"}' })).status, 400, 'sin correo configurado');
    assert.equal((await as('POST', `/api/stores/${s1.store_id}/asistente/listo`)).ok, true);
    me = await as('GET', '/api/me');
    assert.equal(me.stores[0].setup, 0);
    let plan = await as('GET', `/api/companies/${co.id}/plan`);
    assert.equal(plan.plan.price.total, 25);
    assert.equal(plan.plan.price.currency, 'PEN');
    assert.deepEqual(plan.plan.options.map((o) => o.total), [25, 69, 132, 240], 'base sola: 1, 3, 6 y 12 meses');
    await as('POST', `/api/companies/${co.id}/stores`, { name: 'Ana · Blusas' });
    plan = await as('GET', `/api/companies/${co.id}/plan`);
    assert.equal(plan.plan.price.total, 43, '1 número extra suelto = S/18');
    await as('POST', `/api/companies/${co.id}/stores`, { name: 'Ana · Polos' });
    plan = await as('GET', `/api/companies/${co.id}/plan`);
    assert.equal(plan.plan.price.monthly, 55, '2 extras = pack a S/15');
    assert.ok(plan.plan.price.pack);
    assert.deepEqual(plan.plan.options.map((o) => o.monthly), [55, 51, 48, 44]);
    assert.equal(plan.plan.options[3].total, 528);
    assert.equal(plan.plan.options[3].saving, 204);
    // Una clave de Anthropic para todas sus tiendas, gasto por tienda
    const iaCo = (await as('GET', `/api/companies/${co.id}/ia`)).ia;
    assert.equal(iaCo.conectada, true);
    assert.equal(iaCo.tiendas.length, 3, 'las 3 tiendas de la alumna');
    assert.ok(iaCo.tiendas.find((t) => t.id === s1.store_id).respuestas_30 > 0, 'el gasto queda en la tienda que respondió');
    assert.ok(iaCo.tiendas.filter((t) => t.id !== s1.store_id).every((t) => t.respuestas_30 === 0));
    const misTiendas = (await call('GET', '/api/admin/ia-saldo')).tiendas;
    assert.ok(misTiendas.length && !misTiendas.some((t) => t.company_id === co.id), 'en tu saldo solo salen tus tiendas');
    assert.equal((await as('GET', '/api/admin/empresas')).status, 403, 'solo el administrador');
    // Panel Suyon
    let pn = await call('GET', '/api/admin/empresas');
    const row = pn.empresas.find((x) => x.id === co.id);
    assert.equal(row.state, 'trial');
    assert.equal(row.owner_email, 'ana@alumna.pe');
    assert.equal(row.monthly, 55);
    // Configuración → Alumnos: sus tiendas por correo, botar / volver a dejar entrar, descartar, pasar tiendas
    let al = await call('GET', '/api/admin/alumnos');
    let ana = al.alumnos.find((x) => x.id === co.id);
    assert.equal(ana.owner_email, 'ana@alumna.pe');
    assert.equal(ana.tiendas.length, 3);
    assert.ok(!al.alumnos.some((x) => al.empresas.find((y) => y.id === x.id)?.mia), 'mis empresas no salen como alumnos');
    assert.ok(al.mis_tiendas.length > 0);
    assert.equal((await as('GET', '/api/admin/alumnos')).status, 403);
    await call('POST', `/api/admin/empresas/${co.id}`, { action: 'botar' });
    assert.equal((await as('GET', `/api/stores/${s1.store_id}/chats`)).status, 402, 'botado no entra');
    await call('POST', `/api/admin/empresas/${co.id}`, { action: 'readmitir' });
    assert.equal((await as('GET', `/api/stores/${s1.store_id}/chats`)).status, 200, 'vuelve a entrar');
    await call('POST', `/api/admin/empresas/${co.id}`, { action: 'descartar' });
    ana = (await call('GET', '/api/admin/alumnos')).alumnos.find((x) => x.id === co.id);
    assert.ok(ana.descartada && ana.botado);
    await call('POST', `/api/admin/empresas/${co.id}`, { action: 'recuperar' });
    ana = (await call('GET', '/api/admin/alumnos')).alumnos.find((x) => x.id === co.id);
    assert.ok(!ana.descartada && !ana.botado && ana.state === 'trial');
    // Pasar una tienda de la alumna a otra empresa y devolverla
    const otra = al.empresas.find((x) => x.mia);
    const prev = await call('POST', `/api/admin/tiendas/${s1.store_id}/mover`, { company_id: otra.id });
    assert.equal(prev.run, false);
    assert.equal((await call('POST', `/api/admin/tiendas/${s1.store_id}/mover`, { company_id: otra.id, run: true })).ok, true);
    assert.ok((await call('GET', '/api/admin/alumnos')).mis_tiendas.some((t) => t.id === s1.store_id));
    assert.equal((await as('GET', `/api/stores/${s1.store_id}/chats`)).status, 404, 'la alumna ya no la ve');
    assert.equal((await call('POST', `/api/admin/tiendas/${s1.store_id}/mover`, { company_id: co.id, run: true })).ok, true);
    assert.equal((await as('GET', `/api/stores/${s1.store_id}/chats`)).status, 200);
    assert.equal(row.options.find((o) => o.months === 3).total, 153);
    assert.ok(pn.resumen.prueba >= 1);
    // pausar acceso → la alumna no entra a su tienda (402), pero ve su plan
    await call('POST', `/api/admin/empresas/${co.id}`, { action: 'bloquear' });
    assert.equal((await as('GET', `/api/stores/${s1.store_id}/chats`)).status, 402);
    assert.equal((await as('GET', `/api/companies/${co.id}/plan`)).status, 200);
    assert.equal((await as('GET', '/api/me')).companies[0].plan.blocked, true);
    // pagó por Yape → 1 mes activo
    await call('POST', `/api/admin/empresas/${co.id}`, { action: 'pagado', months: 1, amount: 12, method: 'yape' });
    me = await as('GET', '/api/me');
    assert.equal(me.companies[0].plan.state, 'active');
    assert.ok(me.companies[0].plan.days_left >= 29);
    // sin monto: se calcula el precio de 3 meses y suma 90 días
    await call('POST', `/api/admin/empresas/${co.id}`, { action: 'pagado', months: 3, method: 'yape' });
    plan = await as('GET', `/api/companies/${co.id}/plan`);
    assert.equal(plan.pagos[0].amount, 153);
    assert.equal(plan.pagos[0].currency, 'PEN');
    assert.ok(plan.plan.days_left >= 119);
    assert.equal((await as('GET', `/api/stores/${s1.store_id}/chats`)).status, 200);
    plan = await as('GET', `/api/companies/${co.id}/plan`);
    assert.equal(plan.pagos.length, 2);
    assert.equal(plan.pagos[1].amount, 12);
    // rebajas por meses editables
    const per = await call('PATCH', '/api/admin/plan', { periods: [{ months: 12, base_off: 4, extra_off: 3, pack_off: 7 }], currency: 'USD' });
    assert.equal(per.plan.currency, 'PEN', 'siempre soles');
    assert.equal(per.plan.periods.find((x) => x.months === 12).pack_off, 7);
    assert.equal(per.plan.periods.find((x) => x.months === 3).pack_off, 4, 'los demás no cambian');
    await call('PATCH', '/api/admin/plan', { periods: [{ months: 12, base_off: 5, extra_off: 3, pack_off: 6 }] });
    assert.equal((await call('GET', '/api/admin/plan')).plan.per_user, 10, 'trabajadora extra S/10');
    // precios y registro cerrado
    const cfg = await call('PATCH', '/api/admin/plan', { base: 9, signup_open: false, pay_info: 'Yape al 999 000 111', contact: '51999000111' });
    assert.equal(cfg.plan.base, 9);
    assert.equal((await fetch(BASE + '/api/registro', { method: 'POST', headers: { 'x-crm': '1', 'content-type': 'application/json' }, body: JSON.stringify({ name: 'X', email: 'x@y.pe', password: 'clave-segura-1', company: 'X' }) })).status, 403);
    assert.equal((await call('GET', '/api/state', undefined, { keepCookie: false })).signup_open, false);
    await call('PATCH', '/api/admin/plan', { base: 25, signup_open: true });
  });
  await step('página pública y agenda de demos', async () => {
    const home = await (await fetch(BASE + '/inicio')).text();
    assert.match(home, /Vende ropa por WhatsApp/);
    assert.match(home, /S\/25/);
    assert.ok(!/US\$/.test(home), 'nada en dólares');
    assert.ok(!/IA Suyon/.test(home), 'la página pública no dice IA Suyon');
    const ag = await call('PATCH', '/api/admin/agenda', { days: [0, 1, 2, 3, 4, 5, 6], from: '00:00', to: '23:30', pausa_from: '', min_hours: 0, max_days: 3, dur_min: 30, slot_min: 30 });
    assert.equal(ag.agenda.days.length, 7);
    const pub = await call('GET', '/api/agenda', undefined, { keepCookie: false });
    assert.equal(pub.on, true);
    const t = pub.days[pub.days.length - 1].slots[0].t;
    const anon = (d) => call('POST', '/api/agenda', d, { keepCookie: false });
    assert.equal((await anon({ t, name: 'Ana', phone: '12' })).status, 400, 'pide WhatsApp válido');
    const ok = await anon({ t, name: 'Ana Prueba', phone: '987 654 321', brand: 'Mi marca', sells: 'polos', volume: '20 a 50' });
    assert.equal(ok.status, 200);
    assert.match(ok.demo.gcal, /calendar\.google\.com/);
    assert.equal((await anon({ t, name: 'Otra', phone: '987000111' })).status, 409, 'horario ocupado');
    const t2 = pub.days[pub.days.length - 1].slots[3].t;
    assert.equal((await anon({ t: t2, name: 'Ana', phone: '51987654321' })).status, 409, 'una demo pendiente por número');
    assert.equal((await anon({ t: t2, name: 'Robot', phone: '987000222', website: 'x' })).status, 400, 'trampa para robots');
    const again = await call('GET', '/api/agenda', undefined, { keepCookie: false });
    assert.ok(!again.days.some((d) => d.slots.some((s) => s.t === t)), 'el horario ya no sale');
    assert.equal((await call('GET', '/api/admin/demos', undefined, { keepCookie: false })).status, 401);
    let list = await call('GET', '/api/admin/demos');
    assert.equal(list.nuevas, 1);
    assert.equal(list.demos[0].phone, '51987654321');
    assert.equal((await call('GET', '/api/me')).demos_nuevas, 1);
    await call('PATCH', `/api/admin/demos/${list.demos[0].id}`, { status: 'cancelada' });
    list = await call('GET', '/api/admin/demos');
    assert.equal(list.nuevas, 0);
    assert.ok((await call('GET', '/api/agenda', undefined, { keepCookie: false })).days.some((d) => d.slots.some((s) => s.t === t)), 'cancelar libera el horario');
    await call('PATCH', '/api/admin/agenda', { on: false });
    assert.equal((await anon({ t, name: 'Ana', phone: '987654333' })).status, 403);
  });
  await step('página pública: video, testimonios y comparación', async () => {
    let home = await (await fetch(BASE + '/inicio')).text();
    assert.match(home, /Herramientas sueltas/);
    assert.ok(!/id="video"/.test(home) && !/id="testimonios"/.test(home), 'sin video ni testimonios no salen');
    const fd = new FormData();
    fd.append('file', new Blob([new Uint8Array(4000).fill(7)], { type: 'video/mp4' }), 'demo.mp4');
    const up = await call('POST', '/api/admin/landing/video', undefined, { form: fd });
    assert.equal(up.status, 200, JSON.stringify(up));
    const vname = up.landing.video.name;
    const part = await fetch(BASE + `/inicio/media/${vname}`, { headers: { range: 'bytes=0-99' } });
    assert.equal(part.status, 206);
    assert.equal((await part.arrayBuffer()).byteLength, 100);
    const bad = new FormData();
    bad.append('name', 'Carla');
    bad.append('text', 'Me ahorra horas cada día');
    assert.equal((await call('POST', '/api/admin/landing/testimonios', undefined, { form: bad })).status, 400, 'pide permiso');
    bad.append('permiso', '1');
    bad.append('brand', 'Carla Store');
    const tt = await call('POST', '/api/admin/landing/testimonios', undefined, { form: bad });
    assert.equal(tt.landing.testimonios.length, 1);
    home = await (await fetch(BASE + '/inicio')).text();
    assert.match(home, /id="video"/);
    assert.match(home, /Me ahorra horas cada día/);
    await call('DELETE', `/api/admin/landing/testimonios/${tt.landing.testimonios[0].id}`);
    const rm = await call('DELETE', '/api/admin/landing/video');
    assert.equal(rm.landing.video, null);
    assert.equal((await fetch(BASE + `/inicio/media/${vname}`)).status, 404);
  });
  await step('plantilla «Ventas Control Total»: precios del plan en el prompt', async () => {
    const me = await call('GET', '/api/me');
    const r = await call('POST', `/api/companies/${me.companies[0].id}/stores`, { name: 'Control Total · Ventas' });
    const sid = r.store_id;
    const f = await call('POST', `/api/stores/${sid}/bot/flows`, { template: 'ventas_ct' });
    const flow = await call('GET', `/api/bot/flows/${f.id}`);
    assert.equal(flow.flow.name, 'Ventas Control Total');
    assert.ok(flow.flow.graph.nodes.some((n) => n.type === 'ia'));
    assert.match(JSON.stringify(flow.flow.graph.sequences), /\/inicio#demo/);
    const bot = await call('GET', `/api/stores/${sid}/bot`);
    assert.match(bot.settings.ia_prompt, /asistente de ventas de Control Total/);
    const n = iaCalls.length;
    await call('POST', `/api/stores/${sid}/sim/reset`, { flow_id: f.id });
    await call('POST', `/api/stores/${sid}/sim/send`, { text: '¿Cuánto cuesta?' });
    const sys = iaCalls.slice(n).pop()?.system || '';
    assert.match(sys, /Plan base S\/25 al mes/);
    assert.match(sys, /12 meses: plan base S\/20 al mes/);
    assert.match(sys, /\/inicio#demo/);
  });
  await step('Shalom: probar, guardar agencias, buscar y rastrear', async () => {
    const st = await call('GET', '/api/admin/shalom');
    assert.equal(st.key, true);
    assert.ok(!JSON.stringify(st).includes('sh-test-key'), 'nunca devuelve la clave');
    const pr = await call('POST', '/api/admin/shalom/probar', { path: '/v1/agencies' });
    assert.equal(pr.status, 200);
    assert.match(pr.body, /JULIACA TERMINAL/);
    assert.equal(pr.shape.items, 'lista de 2');
    assert.equal((await call('POST', '/api/admin/shalom/probar', { path: 'http://otro.com/x' })).status, 400, 'solo rutas del servicio');
    const sy = await call('POST', '/api/admin/shalom/agencias');
    assert.equal(sy.total, 29);
    let f = await call('GET', '/api/shalom/agencias?q=juliaca');
    assert.equal(f.agencias.length, 1);
    assert.equal(f.agencias[0].prov, 'SAN ROMÁN');
    assert.equal(f.agencias[0].dist, 'JULIACA');
    assert.equal(f.agencias[0].name, 'JULIACA TERMINAL');
    assert.equal((await call('GET', '/api/shalom/agencias?q=cayma')).agencias[0].habilitado, false);
    const lim = (await call('GET', '/api/shalom/agencias?q=lima')).agencias;
    assert.equal(lim[0].dep, 'LIMA');
    assert.equal(lim[lim.length - 1].dep, 'PUNO', 'solo en la dirección (Jr. Lima) también sale, pero al final');
    assert.match((await call('GET', '/api/shalom/agencias?q=puno centro')).agencias[0].horario, /LUNES/);
    f = await call('GET', '/api/shalom/agencias?q=puno');
    assert.equal(f.agencias.length, 2, 'por departamento');
    f = await call('GET', '/api/shalom/agencias?q=san roman');
    assert.equal(f.agencias.length, 1, 'sin tildes');
    const tr = await call('POST', '/api/admin/shalom/rastrear', { guia: '12345678', codigo: 'npjk' });
    assert.equal(tr.estado, 'En tránsito');
    assert.equal(tr.summary.pasos.find((x) => x.k === 'destino').ok, false);
    // Pedido de agencia con su guía: el rastreo lo pasa solo a «En agencia»
    const ped = (await call('POST', `/api/stores/${store.id}/pedidos`, { modo: 'agencia', nombre: 'Rosa', celular: '987111222', ciudad: 'Chimbote', sede: 'AV JOSE GALVEZ', items: [{ talla: 'M', color: 'Negro', cantidad: 1 }] })).pedido;
    await call('PATCH', `/api/pedidos/${ped.id}`, { status: 'validado' });
    let up = await call('PATCH', `/api/pedidos/${ped.id}`, { guia: '2000 0001', guia_codigo: 'npjk' });
    assert.equal(up.pedido.guia, '20000001');
    assert.equal(up.pedido.guia_codigo, 'NPJK');
    const rr = await call('POST', `/api/pedidos/${ped.id}/rastrear`);
    assert.equal(rr.ok, true);
    assert.equal(rr.pedido.status, 'en_agencia', 'llegó a destino → en agencia');
    assert.match(rr.pedido.guia_estado, /agencia de destino/);
    const ev = await call('GET', `/api/pedidos/${ped.id}`);
    assert.ok(ev.events.some((x) => /según el rastreo de Shalom/.test(x.detail)));
    // Sin código no rastrea; con «Yape por validar» nunca avanza solo
    const p2 = (await call('POST', `/api/stores/${store.id}/pedidos`, { modo: 'agencia', nombre: 'Ana', celular: '987111333', items: [{ talla: 'S', cantidad: 1 }], guia: '20000001', guia_codigo: 'ABCD' })).pedido;
    assert.equal((await call('POST', `/api/pedidos/${p2.id}/rastrear`)).pedido.status, 'por_pagar', 'no salta la validación del adelanto');
    assert.equal((await call('POST', '/api/admin/shalom/rastrear', { guia: 'a b' })).status, 400);
    assert.equal((await call('GET', '/api/admin/shalom', undefined, { keepCookie: false })).status, 401);
    // El bot ofrece las agencias de provincia (y nunca en Lima con cobertura)
    const me = await call('GET', '/api/me');
    const sid = (await call('POST', `/api/companies/${me.companies[0].id}/stores`, { name: 'Prueba agencias' })).store_id;
    const fl = await call('POST', `/api/stores/${sid}/bot/flows`, { template: 'ventas_ct' });
    await call('POST', `/api/stores/${sid}/sim/reset`, { flow_id: fl.id });
    let n = iaCalls.length;
    let sm = await call('POST', `/api/stores/${sid}/sim/send`, { text: 'hola' });
    const conDatos = (x) => call('PUT', `/api/chats/${x.chat.id}/datos`, { datos: { nombre: 'Ana Pérez', dni: '70000003', celular: '987654321' } });
    // Sin datos todavía: no ofrece agencias (primero nombre, DNI y celular)
    sm = await call('POST', `/api/stores/${sid}/sim/send`, { text: 'Vivo en Juliaca, ¿envían?' });
    assert.match(iaCalls.slice(n).pop().system, /AGENCIA SHALOM: TODAVÍA NO/);
    assert.ok(!sm.messages.some((m) => /Agencias Shalom en/.test(m.body || '')), 'sin datos no manda la lista');
    await conDatos(sm);
    n = iaCalls.length;
    sm = await call('POST', `/api/stores/${sid}/sim/send`, { text: 'Vivo en Juliaca, ¿envían?' });
    assert.match(iaCalls.slice(n).pop().system, /AGENCIAS SHALOM EN JULIACA[\s\S]*JULIACA TERMINAL/i);
    const list = sm.messages.filter((m) => m.sender === 'bot').pop();
    assert.match(list.body, /Agencias Shalom en JULIACA/i);
    assert.ok(JSON.stringify(list.extra || '').toLowerCase().includes('juliaca terminal'), 'lista para tocar');
    sm = await call('POST', `/api/stores/${sid}/sim/send`, { text: 'JULIACA TERMINAL' });
    assert.equal(sm.chat.vars.sede_shalom, 'Juliaca Terminal', 'queda la sede corta (ciudad + agencia), sin dirección');
    // Manda su ubicación de WhatsApp (cerca de Juliaca): las agencias más cercanas, la primera Juliaca Terminal
    await call('POST', `/api/stores/${sid}/sim/reset`, { flow_id: fl.id });
    sm = await call('POST', `/api/stores/${sid}/sim/send`, { text: 'hola' });
    await conDatos(sm);
    n = iaCalls.length;
    sm = await call('POST', `/api/stores/${sid}/sim/send`, { location: { latitude: -15.50, longitude: -70.14 } });
    assert.match(iaCalls.slice(n).pop().system, /AGENCIAS SHALOM EN cerca de tu ubicación \(JULIACA, PUNO\)[\s\S]*1\. JULIACA TERMINAL/i);
    const lst2 = sm.messages.filter((m) => m.sender === 'bot').pop();
    assert.ok(/cerca de tu ubicación/.test(lst2.body) && /a 0\.\d km/.test(JSON.stringify(lst2.extra || '')), lst2.body + JSON.stringify(lst2.extra));
    assert.equal(sm.chat.vars.distrito, 'Juliaca');
    // Olva: se traen de su página pública; el bot las ofrece solo si ella pide Olva o si en su lugar no hay Shalom
    const ov = await call('POST', '/api/admin/olva/agencias');
    assert.equal(ov.total, 29, JSON.stringify(ov));
    assert.equal((await call('GET', '/api/admin/shalom')).olva.total, 29);
    await call('POST', `/api/stores/${sid}/sim/reset`, { flow_id: fl.id });
    sm = await call('POST', `/api/stores/${sid}/sim/send`, { text: 'hola' });
    await conDatos(sm);
    n = iaCalls.length;
    sm = await call('POST', `/api/stores/${sid}/sim/send`, { text: 'Soy de Ilave, ¿envían?' });
    assert.match(iaCalls.slice(n).pop().system, /AGENCIAS OLVA EN ILAVE[\s\S]*ILAVE — JR\. HUANCANE 120/i, 'en Ilave no hay Shalom → Olva');
    let lo = sm.messages.filter((m) => m.sender === 'bot').pop();
    assert.match(lo.body, /Agencias Olva en ILAVE/i);
    sm = await call('POST', `/api/stores/${sid}/sim/send`, { text: 'ILAVE' });
    assert.equal(sm.chat.vars.sede_shalom, 'Puno Ilave');
    assert.equal(sm.chat.vars.courier, 'olva');
    // En Juliaca hay Shalom: va Shalom, salvo que pida Olva
    await call('POST', `/api/stores/${sid}/sim/reset`, { flow_id: fl.id });
    sm = await call('POST', `/api/stores/${sid}/sim/send`, { text: 'hola' });
    await conDatos(sm);
    n = iaCalls.length;
    sm = await call('POST', `/api/stores/${sid}/sim/send`, { text: 'Vivo en Juliaca, lo quiero por Olva' });
    assert.match(iaCalls.slice(n).pop().system, /AGENCIAS OLVA EN JULIACA/i);
    lo = sm.messages.filter((m) => m.sender === 'bot').pop();
    assert.ok(/Agencias Olva/.test(lo.body) && /JULIACA/i.test(JSON.stringify(lo.extra || '')), lo.body);
    // Lima con cobertura: no ofrece agencias
    await call('POST', `/api/stores/${sid}/sim/reset`, { flow_id: fl.id });
    await call('POST', `/api/stores/${sid}/sim/send`, { text: 'hola' });
    n = iaCalls.length;
    sm = await call('POST', `/api/stores/${sid}/sim/send`, { text: 'soy de Miraflores, Lima' });
    assert.ok(!/AGENCIAS SHALOM/.test(iaCalls.slice(n).pop().system), 'en Lima no se mete');
    assert.ok(!sm.messages.some((m) => /Agencias Shalom en/.test(m.body || '')));
    // Lima con cobertura, pero la clienta pide Shalom: se respeta y sí se ofrecen agencias de Lima
    await conDatos(sm);
    sm = await call('POST', `/api/stores/${sid}/sim/send`, { text: 'mejor por Shalom, Miraflores' });
    assert.ok(sm.messages.some((m) => /Agencias Shalom en MIRAFLORES/i.test(m.body || '')), 'pidió Shalom: ofrece agencias de Lima');
    // Un apellido que coincide con una agencia de Lima («Huaycán», caso real «Flores») no frena la búsqueda de su ciudad
    await call('POST', `/api/stores/${sid}/sim/reset`, { flow_id: fl.id });
    sm = await call('POST', `/api/stores/${sid}/sim/send`, { text: 'hola' });
    await conDatos(sm);
    sm = await call('POST', `/api/stores/${sid}/sim/send`, { text: 'Rosa Huaycan, soy de Trujillo' });
    assert.ok(sm.messages.some((m) => /Agencias Shalom en TRUJILLO/i.test(m.body || '')), 'apellido de Lima no tapa Trujillo');
    // Celular del propio WhatsApp y candado de colores
    const { celularWa, coloresNoPedidos } = await import('../src/bot.js');
    assert.equal(celularWa('51912502934'), '912502934');
    assert.equal(celularWa('sim3'), null, 'usuario sin número: se le pide');
    assert.deepEqual(coloresNoPedidos('Vino, Negro, Celeste bebé', ['quiero rojo y negro']), ['Celeste bebé'], 'no pidió celeste');
    assert.deepEqual(coloresNoPedidos('Vino y Negro', ['rojo y negro']), [], 'rojo = vino');
    // «Ate» (cobertura parcial): sin pedir Shalom no ofrece agencias; si pide Shalom, encuentra ATE-VITARTE
    await call('POST', `/api/stores/${sid}/sim/reset`, { flow_id: fl.id });
    await conDatos(await call('POST', `/api/stores/${sid}/sim/send`, { text: 'hola' }));
    sm = await call('POST', `/api/stores/${sid}/sim/send`, { text: 'soy de Ate' });
    assert.ok(!sm.messages.some((m) => /Agencias Shalom en/.test(m.body || '')), 'Ate: primero pregunta en qué parte');
    sm = await call('POST', `/api/stores/${sid}/sim/send`, { text: 'quiero por shalom' });
    assert.ok(sm.messages.some((m) => /Agencias Shalom en ATE-VITARTE/i.test(m.body || '')), 'Ate + Shalom: lista de Ate-Vitarte');
    // «Cusco» (departamento = provincia = distrito): todas las del departamento, no solo la del distrito
    await call('POST', `/api/stores/${sid}/sim/reset`, { flow_id: fl.id });
    await conDatos(await call('POST', `/api/stores/${sid}/sim/send`, { text: 'hola' }));
    sm = await call('POST', `/api/stores/${sid}/sim/send`, { text: 'soy de Cusco' });
    let cl = sm.messages.filter((m) => m.sender === 'bot').pop();
    assert.match(cl.body, /Agencias Shalom en CUSCO \(4 de 4\)|Agencias Shalom en CUSCO\./i, 'Cusco: todas las del departamento');
    assert.ok(JSON.stringify(cl.extra || '').toLowerCase().includes("quillabamba"));
    // «Quillabamba» no es distrito: se encuentra por el nombre de la agencia
    await call('POST', `/api/stores/${sid}/sim/reset`, { flow_id: fl.id });
    await conDatos(await call('POST', `/api/stores/${sid}/sim/send`, { text: 'hola' }));
    sm = await call('POST', `/api/stores/${sid}/sim/send`, { text: 'Es para Quillabamba cusco' });
    cl = sm.messages.filter((m) => m.sender === 'bot').pop();
    assert.match(cl.body, /Agencias Shalom en QUILLABAMBA \(CUSCO\)/i);
    // «Pucallpa» no figura en las agencias de Shalom (son Coronel Portillo): igual salen las Shalom, no solo Olva
    await call('POST', `/api/stores/${sid}/sim/reset`, { flow_id: fl.id });
    await conDatos(await call('POST', `/api/stores/${sid}/sim/send`, { text: 'hola' }));
    sm = await call('POST', `/api/stores/${sid}/sim/send`, { text: 'soy de Pucallpa' });
    cl = sm.messages.filter((m) => m.sender === 'bot').pop();
    assert.match(cl.body, /Agencias Shalom en CORONEL PORTILLO/i, 'Pucallpa → agencias Shalom de Coronel Portillo');
    // «Tarapoto San Martín»: el distrito manda (antes salía solo «SAN MARTIN BELLAVISTA»)
    await call('POST', `/api/stores/${sid}/sim/reset`, { flow_id: fl.id });
    await conDatos(await call('POST', `/api/stores/${sid}/sim/send`, { text: 'hola' }));
    sm = await call('POST', `/api/stores/${sid}/sim/send`, { text: 'Jiménez Pimentel 922, Tarapoto San Martín' });
    cl = sm.messages.filter((m) => m.sender === 'bot').pop();
    assert.match(cl.body, /Agencias Shalom en TARAPOTO \(SAN MARTIN\)/i);
    // Reglas para responder: todo junto, corto, sin «déjame confirmar»
    assert.match(iaCalls[iaCalls.length - 1].system, /CÓMO RESPONDER[\s\S]*déjame confirmar/);
    // Cobertura parcial (Ate después del Real Plaza…): no es agencia hasta saber en qué parte está
    const { zonasSin, modoFor, DEFAULT_CFG } = await import('../src/orders.js');
    assert.equal(zonasSin(DEFAULT_CFG.sin_cobertura).find((z) => z.name === 'ate').parcial, true);
    assert.equal(modoFor({ distrito: 'Ate' }, DEFAULT_CFG), 'lima');
    assert.equal(modoFor({ distrito: 'Lurín' }, DEFAULT_CFG), 'agencia');
    // Lima sin cobertura (Ancón) sí va por agencia
    await call('POST', `/api/stores/${sid}/sim/reset`, { flow_id: fl.id });
    await conDatos(await call('POST', `/api/stores/${sid}/sim/send`, { text: 'hola' }));
    sm = await call('POST', `/api/stores/${sid}/sim/send`, { text: 'es para Ancón' });
    assert.ok(sm.messages.some((m) => /Agencias Shalom en ANCON/i.test(m.body || '')), 'Ancón no tiene motorizado: ofrece agencia');
    // Solo dijo el departamento y hay muchas agencias: primero pregunta la provincia
    await call('POST', `/api/stores/${sid}/sim/reset`, { flow_id: fl.id });
    await conDatos(await call('POST', `/api/stores/${sid}/sim/send`, { text: 'hola' }));
    n = iaCalls.length;
    sm = await call('POST', `/api/stores/${sid}/sim/send`, { text: 'soy de La Libertad' });
    assert.match(iaCalls.slice(n).pop().system, /Hay 12 agencias Shalom en LA LIBERTAD[\s\S]*pregúntale en qué provincia/i);
    const zl = sm.messages.filter((m) => m.sender === 'bot').pop();
    assert.match(zl.body, /¿En qué provincia estás\?/);
    assert.ok(/TRUJILLO · 8 agencias/i.test(JSON.stringify(zl.extra || '')), 'provincias para tocar con cuántas agencias tiene');
    sm = await call('POST', `/api/stores/${sid}/sim/send`, { text: 'TRUJILLO' });
    const al = sm.messages.filter((m) => m.sender === 'bot').pop();
    assert.match(al.body, /Agencias Shalom en TRUJILLO \(LA LIBERTAD\) \(8 de 8\)|Agencias Shalom en TRUJILLO \(LA LIBERTAD\)\./i);
    assert.ok(/VICTOR LARCO/i.test(JSON.stringify(al.extra || '')), 'tocó la provincia: salen todas las de la provincia, no solo el distrito');
    // La clienta escribe su agencia junto con sus datos (caso real «Shalom Av grau»): si es UNA agencia real de su zona, se guarda exacta
    await call('POST', `/api/stores/${sid}/sim/reset`, { flow_id: fl.id });
    await conDatos(await call('POST', `/api/stores/${sid}/sim/send`, { text: 'hola' }));
    n = iaCalls.length;
    sm = await call('POST', `/api/stores/${sid}/sim/send`, { text: 'Ana Pérez\n70000003\nRecojo en Shalom terminal de Juliaca' });
    assert.match(sm.chat.vars.sede_shalom, /^Juliaca Terminal$/i, 'la que escribió = la agencia real');
    assert.match(iaCalls.slice(n).pop().system, /ELEGIR SU AGENCIA: JULIACA TERMINAL[\s\S]*La escribió ella/i);
    assert.ok(!sm.messages.some((m) => /Agencias Shalom en/.test(m.body || '')), 'ya la eligió: no manda la lista');
    // Cajamarca: escribe la dirección de la agencia («Av independencia barrio Santa Elena») → esa agencia, sin prometer motorizado de Lima
    await call('POST', `/api/stores/${sid}/sim/reset`, { flow_id: fl.id });
    await conDatos(await call('POST', `/api/stores/${sid}/sim/send`, { text: 'hola' }));
    await call('POST', `/api/stores/${sid}/sim/send`, { text: 'Para Cajamarca' });
    n = iaCalls.length;
    sm = await call('POST', `/api/stores/${sid}/sim/send`, { text: 'Shalom av independencia barrio  Santa Elena' });
    assert.match(sm.chat.vars.sede_shalom || '', /Cajamarca Co/i, JSON.stringify(sm.chat.vars));
    assert.doesNotMatch(iaCalls.slice(n).pop().system, /LA CLIENTA ES DE INDEPENDENCIA/, 'no es el distrito limeño');
    assert.ok(!sm.messages.some((m) => /motorizado/i.test(m.body || '') && m.sender !== 'cli'), 'no le promete motorizado');
    // Escribe una agencia que no está en el sistema: no se guarda, sale la lista y el formulario espera a que elija
    await call('POST', `/api/stores/${sid}/sim/reset`, { flow_id: fl.id });
    await conDatos(await call('POST', `/api/stores/${sid}/sim/send`, { text: 'hola' }));
    sm = await call('POST', `/api/stores/${sid}/sim/send`, { text: 'sedelibre Trujillo, Shalom Av. Brasil' });
    assert.ok(!sm.chat.vars.sede_shalom, 'Av. Brasil no es una agencia de Trujillo');
    assert.ok(sm.messages.some((m) => /Agencias Shalom en TRUJILLO/i.test(m.body || '')), 'sale la lista para tocar');
    assert.ok(!sm.messages.some((m) => /Monto restante/.test(m.body || '')), 'el formulario espera a que elija');
    assert.ok(sm.messages.some((m) => /elige la agencia Shalom/.test(m.body || '')));
  });
  await step('Envíos a provincia: formularios, cruzar guía, fotos, ya recogió e importar del artifact', async () => {
    const me = await call('GET', '/api/me');
    const sid = (await call('POST', `/api/companies/${me.companies[0].id}/stores`, { name: 'Prueba envíos' })).store_id;
    let aj = await call('PATCH', `/api/stores/${sid}/envios-config`, {
      productos: [{ nombre: 'Pantalón formal', precios: { 1: 89, 2: 139, 3: 175 }, colores: 'Negro, Plomo claro, Guinda', tallas: 'XS, S, M, L, XL' }, { nombre: 'Leggings cargo', precios: { 1: 109 }, colores: ['Negro', 'Celeste bebé'] }],
      extras: [{ nombre: 'Polo', precio: 25 }], remitentes: [{ nombre: 'REMITENTE UNO', dni: '11112222', cel: '999888777' }], origen: 'Lima / Comas', dias_aviso: 20, dias_devolver: 25,
    });
    assert.equal(aj.cfg.productos[0].colores[1], 'Plomo claro');
    const form = `🚚 Envío Shalom: Arequipa (Av. Ejército)\nNombre: maria lopez\nDNI: 70000001\nCel: 987 000 001\nPedido: pantalones formales\nCantidad: 3\nTalla: 2 M y 1 L\nColores: guinda, gris claro y negro\nAdelanto: 30\n\nShalom: Piura\nNombre: Luz Perez\nDNI: 70000002\nCel: 987000002\nPedido: leggings cargo\nTalla: S\nColor: celeste`;
    let fr = await call('POST', `/api/stores/${sid}/envios/formularios`, { text: form });
    assert.equal(fr.resultados.length, 2);
    assert.ok(fr.resultados.every((x) => x.ok), JSON.stringify(fr.resultados));
    const kp = await call('GET', `/api/stores/${sid}/kpi?p=hoy`);
    assert.ok(kp.leads >= 0 && kp.confirmados >= 0 && 'tasa' in kp && kp.antes, 'franja de leads y tasa');
    assert.ok((await call('GET', `/api/stores/${sid}/kpi?p=7d`)).confirmados >= 2, 'los envíos validados cuentan como confirmados');
    assert.ok(fr.resultados.every((x) => x.envio?.id === x.id && x.envio.status === 'validado'), 'devuelve el envío creado para la pantalla');
    let L = (await call('GET', `/api/stores/${sid}/envios`)).envios;
    const maria = L.find((x) => x.nombre === 'Maria Lopez');
    assert.equal(maria.status, 'validado');
    assert.equal(maria.total, 175, 'precio por 3');
    assert.deepEqual(maria.items.map((i) => `${i.talla} ${i.color}`), ['M Guinda', 'M Plomo claro', 'L Negro'], 'colores con el nombre del producto');
    assert.equal(L.find((x) => x.nombre === 'Luz Perez').items[0].color, 'Celeste bebé');
    fr = await call('POST', `/api/stores/${sid}/envios/formularios`, { text: form.split('\n\n')[0] });
    assert.equal(fr.resultados[0].dup, true, 'no duplica a la misma clienta');
    fr = await call('POST', `/api/stores/${sid}/envios/formularios`, { text: 'Nombre: Rosa Pegada Dos\nDNI: 71112223\nCel: 912 333 444\nShalom: Piura\n\nNombre: Rosa Pegada Dos\nDNI: 71112223\nCel: 912 333 444\nShalom: Piura' });
    assert.deepEqual(fr.resultados.map((x) => !!x.ok), [true, false], 'el mismo formulario dos veces en un pegado = duplicado');
    await call('DELETE', `/api/pedidos/${fr.resultados[0].id}`);
    // Cruzar a mano (código + DNI + orden)
    let cg = await call('POST', `/api/stores/${sid}/envios/cruzar`, { codigo: 'npjk', dni: '70000001', orden: '2000 0001' });
    assert.equal(cg.ok, true, cg.text);
    cg = await call('POST', `/api/stores/${sid}/envios/cruzar`, { codigo: 'npjk', dni: '70000001', orden: '20000001' });
    assert.equal(cg.ok, false, 'la misma guía no se registra dos veces');
    assert.equal((await call('POST', `/api/stores/${sid}/envios/cruzar`, { codigo: 'zzzz', dni: '11112222', orden: '1' })).ok, false, 'el DNI del remitente no cruza');
    // Pedido que quedó como Lima pero llegó su guía de Shalom con su DNI: pasa a Agencia y se cruza
    const pl = await call('POST', `/api/stores/${sid}/pedidos`, { modo: 'lima', status: 'confirmado', nombre: 'Noe Lima Mal', dni: '70828561', celular: '910129241', distrito: 'Wanchaq', items: [{ talla: 'S', color: 'Negro', cantidad: 1 }] });
    cg = await call('POST', `/api/stores/${sid}/envios/cruzar`, { codigo: 'nlmx', dni: '70828561', orden: '20000077' });
    assert.equal(cg.ok, true, cg.text);
    const plo = (await call('GET', `/api/pedidos/${pl.pedido.id}`)).pedido;
    assert.equal(plo.modo, 'agencia', 'pasó a agencia');
    assert.equal(plo.guia, '20000077');
    await call('DELETE', `/api/pedidos/${pl.pedido.id}`);
    // Guía a nombre/DNI de otra persona: se cruza por el nombre (segunda vuelta) y queda anotado
    fr = await call('POST', `/api/stores/${sid}/envios/formularios`, { text: 'Nombre: Ana Torres Rojas\nDNI: 70000009\nCel: 912 000 009\nShalom: Cusco' });
    assert.equal(fr.resultados[0].ok, true);
    cg = await call('POST', `/api/stores/${sid}/envios/cruzar`, { codigo: 'anat', dni: '45454545', orden: '20000009', nombre: 'TORRES ROJAS ANA' });
    assert.equal(cg.ok, true, cg.text);
    assert.match(cg.text, /revisa que sea ella/, 'avisa que la guía está a nombre de otra persona');
    assert.match((await call('GET', `/api/pedidos/${fr.resultados[0].id}`)).pedido.notas || '', /DNI 45454545/, 'la nota del pedido guarda el DNI de la guía');
    assert.equal((await call('POST', `/api/stores/${sid}/envios/cruzar`, { codigo: 'xxxx', dni: '45454546', orden: '20000010', nombre: 'PEDRO NADIE' })).ok, false, 'sin DNI ni nombre parecido no cruza');
    // Carnet de extranjería de 9 dígitos: cruza por el carnet; y una guía sin documento leído cruza por el celular
    const ce = (await call('POST', `/api/stores/${sid}/pedidos`, { modo: 'agencia', nombre: 'Yelitza Mora', celular: '912000077', dni: '001234567', sede: 'Ica Centro', ciudad: 'Ica', items: [{ talla: 'M', color: 'Negro', cantidad: 1 }] })).pedido;
    await call('PATCH', `/api/pedidos/${ce.id}`, { status: 'validado' });
    cg = await call('POST', `/api/stores/${sid}/envios/cruzar`, { codigo: 'cext', dni: '001234567', orden: '20000077' });
    assert.equal(cg.ok, true, cg.text);
    const sd = (await call('POST', `/api/stores/${sid}/pedidos`, { modo: 'agencia', nombre: 'Rocio Sindoc', celular: '912000078', dni: '70000078', sede: 'Ica Centro', ciudad: 'Ica', items: [{ talla: 'M', color: 'Negro', cantidad: 1 }], forzar: true })).pedido;
    await call('PATCH', `/api/pedidos/${sd.id}`, { status: 'validado' });
    cg = await call('POST', `/api/stores/${sid}/envios/cruzar`, { codigo: 'sdoc', dni: '', orden: '20000078', celular: '912000078' });
    assert.equal(cg.ok, true, 'sin DNI leído igual cruza por el celular: ' + cg.text);
    // Otro nombre y otro DNI, mismo lugar: no se cruza sola, se ofrece «¿Es esta?» y se asigna con un toque
    fr = await call('POST', `/api/stores/${sid}/envios/formularios`, { text: 'Shalom: Tambopata\nNombre: Rosa Molina Aragon\nDNI: 40109610\nCel: 912 000 010' });
    assert.equal(fr.resultados[0].ok, true, JSON.stringify(fr));
    const gT = { codigo: 'tamb', dni: '47474747', orden: '20000011', nombre: 'JESSICA JIMENEZ ZUÑIGA', destino: 'MADRE DE DIOS / TAMBOPATA / PUERTO MALDONADO' };
    const viejo = new Date(Date.now() - 6 * 86400e3).toISOString().slice(0, 10);
    cg = await call('POST', `/api/stores/${sid}/envios/cruzar`, { ...gT, fecha: `${viejo}T10:00:00-05:00` });
    assert.ok(!cg.candidatos?.length, 'una guía enviada hace 6 días no ofrece pedidos agendados hoy');
    cg = await call('POST', `/api/stores/${sid}/envios/cruzar`, { ...gT, fecha: new Date(Date.now() - 3600e3).toISOString() });
    assert.ok(!cg.candidatos?.some((k) => k.order_id === fr.resultados[0].id), 'una guía enviada antes de agendar el pedido no lo ofrece');
    cg = await call('POST', `/api/stores/${sid}/envios/cruzar`, { ...gT, fecha: new Date(Date.now() + 60e3).toISOString() });
    assert.ok(cg.candidatos?.some((k) => k.order_id === fr.resultados[0].id), 'con la hora de la guía después del pedido sí la ofrece');
    cg = await call('POST', `/api/stores/${sid}/envios/cruzar`, gT);
    assert.equal(cg.ok, false, 'no se cruza sola por el lugar');
    assert.ok(cg.candidatos?.some((k) => k.order_id === fr.resultados[0].id), `ofrece a la clienta de Tambopata: ${JSON.stringify(cg)}`);
    const as = await call('POST', `/api/stores/${sid}/envios/asignar`, { order_id: fr.resultados[0].id, store_id: sid, guia: gT });
    assert.equal(as.ok, true, as.text);
    const pT = (await call('GET', `/api/pedidos/${fr.resultados[0].id}`)).pedido;
    assert.equal(pT.guia, '20000011');
    assert.ok(['enviado', 'en_camino'].includes(pT.status), pT.status);
    assert.match(pT.notas || '', /Jessica Jimenez/i, 'anota a nombre de quién está la guía');
    // DNI con un número distinto (foto mal leída): se cruza solo y queda anotado
    fr = await call('POST', `/api/stores/${sid}/envios/formularios`, { text: 'Shalom: Iquitos\nNombre: Lucia Casi Igual\nDNI: 41109610\nCel: 912 000 012' });
    assert.equal(fr.resultados[0].ok, true, JSON.stringify(fr));
    cg = await call('POST', `/api/stores/${sid}/envios/cruzar`, { codigo: 'casi', dni: '41100610', orden: '20000012', nombre: 'OTRA PERSONA' });
    assert.equal(cg.ok, true, cg.text);
    assert.equal(cg.id, fr.resultados[0].id);
    assert.match(cg.text, /un número distinto/);
    // Otro nombre y otro DNI pero el celular de la guía es el del pedido: se cruza solo
    fr = await call('POST', `/api/stores/${sid}/envios/formularios`, { text: 'Shalom: Juliaca\nNombre: Carmen Celular Igual\nDNI: 42220001\nCel: 912 000 013' });
    cg = await call('POST', `/api/stores/${sid}/envios/cruzar`, { codigo: 'celu', dni: '48880001', orden: '20000013', nombre: 'MARIO OTRO', celular: '912000013' });
    assert.equal(cg.ok, true, cg.text);
    assert.equal(cg.id, fr.resultados[0].id, 'cruza por el celular');
    // Misma ciudad, dos agencias: solo se ofrece la de la agencia exacta de la guía
    const f1 = await call('POST', `/api/stores/${sid}/envios/formularios`, { text: 'Shalom: Asoc Las Flores Av 54 (Cerro Colorado, Arequipa)\nNombre: Elena Sanz Vera\nDNI: 42220002\nCel: 912 000 014' });
    const f2 = await call('POST', `/api/stores/${sid}/envios/formularios`, { text: 'Shalom: Cerro Colorado Zamacola (Cerro Colorado, Arequipa)\nNombre: Otra Clienta Zamacola\nDNI: 42220003\nCel: 912 000 015' });
    cg = await call('POST', `/api/stores/${sid}/envios/cruzar`, { codigo: 'flor', dni: '48880002', orden: '20000014', nombre: 'NADIE NADIE', destino: 'AREQUIPA / CERRO COLORADO / ASOC LAS FLORES - AV 54' });
    assert.equal(cg.ok, false);
    assert.deepEqual(cg.candidatos.map((k) => k.order_id), [f1.resultados[0].id], `solo la agencia exacta: ${JSON.stringify(cg.candidatos)} (otra ${f2.resultados[0].id})`);
    // Grupo de guías (admin): se guarda y se lee
    assert.deepEqual((await call('PUT', '/api/admin/grupo-guias', { companies: [1, 2, 2] })).companies, [1, 2]);
    assert.deepEqual((await call('GET', '/api/admin/grupo-guias')).companies, [1, 2]);
    // Shalom Pro: clave de Shalom API + cuenta de Shalom Pro (la contraseña no se guarda en Control Total)
    {
      const coId = (await call('GET', '/api/me')).companies.find((x) => x.role === 'dueno').id;
      assert.equal((await call('GET', `/api/companies/${coId}/shalom-pro`)).shalom.clave, null);
      assert.match((await call('PUT', `/api/companies/${coId}/shalom-pro/clave`, { key: 'sk_mala_123456789' })).error || '', /no funciona/);
      let sp = (await call('PUT', `/api/companies/${coId}/shalom-pro/clave`, { key: 'sk_test_shalompro' })).shalom;
      assert.equal(sp.clave.propia, true);
      assert.match((await call('POST', `/api/companies/${coId}/shalom-pro/conectar`, { usuario: 'tienda@correo.com', clave: 'mala' })).error || '', /no aceptó/);
      sp = (await call('POST', `/api/companies/${coId}/shalom-pro/conectar`, { usuario: 'tienda@correo.com', clave: 'clave-buena' })).shalom;
      assert.equal(sp.cuenta.usuario, 'tienda@correo.com');
      assert.equal(sp.cuenta.estado, 'activa');
      const login = calls.filter((x) => x.path === 'shpro/instances/login').pop();
      assert.equal(login.body.instanceId, 'inst-1');
      assert.equal((await call('POST', `/api/companies/${coId}/shalom-pro/revisar`)).shalom.cuenta.estado, 'activa');
      assert.equal((await call('POST', `/api/companies/${coId}/shalom-pro/desconectar`)).shalom.cuenta, null);
      sp = (await call('POST', `/api/companies/${coId}/shalom-pro/conectar`, { usuario: 'tienda@correo.com', clave: 'clave-buena' })).shalom;
      assert.equal(sp.cuenta.estado, 'activa');
    }
    // Crear guías en Shalom Pro: clave por día, en lote, y la 🔒 clave en Provincia
    {
      const coId = (await call('GET', '/api/me')).companies.find((x) => x.role === 'dueno').id;
      let aj = await call('PUT', `/api/companies/${coId}/shalom-pro/ajustes`, { origen: '1', contenido: 'PAQUETE XS', claves: { lmv: '1010', mjs: '5050' } });
      assert.equal(aj.ajustes.origen.ter_id, 1, JSON.stringify(aj));
      assert.match((await call('PUT', `/api/companies/${coId}/shalom-pro/ajustes`, { claves: { lmv: '1234', mjs: '5050' } })).error || '', /seguidas/);
      const fr = await call('POST', `/api/stores/${sid}/envios/formularios`, { text: 'Shalom: Puno Centro\nNombre: Maria Quispe Mamani\nDNI: 43330001\nCel: 912 000 020' });
      const oid = fr.resultados[0].id;
      const gp = await call('GET', '/api/guias-pro');
      const it = gp.lista.find((x) => x.order_id === oid);
      assert.ok(it && it.agencia?.ter_id === 1 && !it.falta.length, JSON.stringify(it));
      assert.ok(gp.cuentas?.length >= 1 && it.company_id, 'cuentas del registro masivo ' + JSON.stringify(gp.cuentas));
      const dow = new Date(Date.now() - 5 * 3600e3).getUTCDay();
      const esperada = [1, 3, 5].includes(dow) ? '1010' : '5050';
      assert.equal(gp.clave_hoy, esperada);
      const cr = await call('POST', '/api/guias-pro/crear', { items: [{ order_id: oid, store_id: sid }] });
      assert.equal(cr.resultados[0].ok, true, JSON.stringify(cr));
      assert.equal(cr.resultados[0].clave, esperada);
      const bulk = calls.filter((x) => x.path === 'shpro/account/register-bulk').pop();
      assert.equal(bulk.body.securityCode, esperada);
      assert.equal(bulk.body.shipments[0].destination, '1');
      assert.equal(bulk.body.shipments[0].origin, '1');
      const pd = (await call('GET', `/api/pedidos/${oid}`)).pedido;
      assert.ok(pd.guia && ['enviado', 'en_camino'].includes(pd.status), JSON.stringify(pd));
      assert.match(pd.notas || '', /Clave de recojo/);
      assert.equal(pd.aviso_espera, 1, 'el aviso espera a que Shalom reciba el paquete');
      const cob = (await call('GET', '/api/cobranzas')).lista.find((x) => x.id === oid);
      assert.equal(cob?.clave_recojo, esperada);
      assert.equal((await call('POST', '/api/guias-pro/crear', { items: [{ order_id: oid, store_id: sid }] })).resultados[0].ok, false, 'no se crea dos veces');
      // (16 dic) Shalom rechaza la clave porque es la del último día registrado → se usa la de reserva (2525)
      {
        const fa = await call('POST', `/api/stores/${sid}/envios/formularios`, { text: 'Shalom: Puno Centro\nNombre: Ana Ccori Mamani\nDNI: 43330055\nCel: 912 000 055' });
        const ca = await call('POST', '/api/guias-pro/crear', { items: [{ order_id: fa.resultados[0].id, store_id: sid }] });
        assert.equal(ca.resultados[0].ok, true, JSON.stringify(ca));
        assert.equal(ca.resultados[0].clave, '2525');
        assert.equal((await call('GET', `/api/pedidos/${fa.resultados[0].id}`)).pedido.clave, '2525');
      }
      // (16 dic) Agencia que no se reconoce («circunvalacion» en Juliaca): el sistema la busca en su zona y la corrige solo
      {
        const fc = await call('POST', `/api/stores/${sid}/envios/formularios`, { text: 'Shalom: Puno Centro\nNombre: Luz Pari Condori\nDNI: 43330066\nCel: 912 000 066' });
        const cid = fc.resultados[0].id;
        await call('PATCH', `/api/pedidos/${cid}`, { sede: 'circunvalacion', ciudad: 'Juliaca' });
        const cc = await call('POST', '/api/guias-pro/crear', { items: [{ order_id: cid, store_id: sid }] });
        assert.equal(cc.resultados[0].ok, true, JSON.stringify(cc));
        const pc = (await call('GET', `/api/pedidos/${cid}`)).pedido;
        assert.match(pc.sede || '', /Juliaca/i, JSON.stringify(pc.sede));
      }
      // (26 dic) Selva y Arequipa: solo aéreo (destino con 0 delante), con la clave del día; el resto por tierra
      {
        const fa = await call('POST', `/api/stores/${sid}/envios/formularios`, { text: 'Shalom: Puno Centro\nNombre: Iris Selva Prueba\nDNI: 43330210\nCel: 912 000 210\n\nShalom: Puno Centro\nNombre: Olga Selva Prueba\nDNI: 43330211\nCel: 912 000 211\n\nShalom: Puno Centro\nNombre: Eva Sierra Prueba\nDNI: 43330212\nCel: 912 000 212' });
        const [a, b, d] = fa.resultados.map((x) => x.id);
        for (const id of [a, b]) await call('PATCH', `/api/pedidos/${id}`, { sede: 'Tarapoto Jr. Tahuantinsuyo', ciudad: 'Tarapoto' });
        const L = (await call('GET', '/api/guias-pro')).lista;
        assert.deepEqual([a, b, d].map((id) => L.find((x) => x.order_id === id)?.aereo), [true, true, false], JSON.stringify(L.filter((x) => [a, b, d].includes(x.order_id))));
        const n = calls.length;
        const cr2 = (await call('POST', '/api/guias-pro/crear', { items: [a, b, d].map((order_id) => ({ order_id, store_id: sid })) })).resultados;
        const de = (id) => cr2.find((x) => x.order_id === id);
        const env1 = calls.slice(n).find((x) => x.path === 'shpro/account/register-bulk').body.shipments;
        assert.deepEqual(env1.map((x) => x.destination), ['011', '011', '1']);
        assert.ok(de(a).ok && de(a).aereo && de(a).clave === esperada, JSON.stringify(de(a)));
        assert.ok(de(d).ok && !de(d).aereo);
        // Shalom no acepta aéreo ahí → sale por tierra en el mismo registro, con la misma clave (nunca queda sin guía)
        assert.ok(de(b).ok && !de(b).aereo && de(b).cayo_tierra && de(b).clave === esperada, JSON.stringify(de(b)));
        assert.equal(calls.filter((x) => x.path === 'shpro/account/register-bulk').pop().body.shipments[0].destination, '11');
        assert.equal((await call('GET', `/api/pedidos/${b}`)).pedido.por_tierra, 2);
        // Esa guía ya salió por tierra → pasarla a aéreo: crea la aérea y recién después anula la terrestre
        const vieja = (await call('GET', `/api/pedidos/${b}`)).pedido;
        assert.equal((await call('POST', '/api/guias-pro/aereo', { items: [{ order_id: b, store_id: sid }] })).resultados[0].ok, false, 'su agencia no acepta aéreo');
        const ft = await call('POST', `/api/stores/${sid}/envios/formularios`, { text: 'Shalom: Puno Centro\nNombre: Tula Cambio Prueba\nDNI: 43330213\nCel: 912 000 213' });
        const tid = ft.resultados[0].id;
        await call('POST', '/api/guias-pro/crear', { items: [{ order_id: tid, store_id: sid }] });
        assert.equal((await call('POST', '/api/guias-pro/aereo', { items: [{ order_id: tid, store_id: sid }] })).resultados[0].ok, false, 'Puno va por tierra');
        await call('PATCH', `/api/pedidos/${tid}`, { sede: 'Tarapoto Jr. Tahuantinsuyo', ciudad: 'Tarapoto' });
        assert.ok((await call('POST', '/api/guias-pro/aereo', {})).lista.some((x) => x.order_id === tid), JSON.stringify((await call('GET', `/api/pedidos/${tid}`)).pedido));
        assert.match((await call('POST', '/api/guias-pro/aereo', { items: [{ order_id: tid, store_id: sid }] })).resultados[0].error || '', /ya recibió/);
        const gv = (await call('GET', `/api/pedidos/${tid}`)).pedido;
        globalThis.__pend = [gv.guia];
        const n2 = calls.length;
        const pa = (await call('POST', '/api/guias-pro/aereo', { items: [{ order_id: tid, store_id: sid }] })).resultados[0];
        assert.ok(pa.ok && pa.anulada && pa.antes === gv.guia, JSON.stringify(pa));
        const cs = calls.slice(n2);
        const iC = cs.findIndex((x) => x.path === 'shpro/account/register-bulk');
        const iD = cs.findIndex((x) => x.path === 'shpro/account/pending-shipments' && x.method === 'DELETE');
        assert.ok(iC >= 0 && iD > iC, 'primero crea y después anula: ' + JSON.stringify(cs.map((x) => [x.method, x.path])));
        assert.equal(cs[iC].body.shipments[0].destination, '011');
        assert.equal(cs[iC].body.securityCode, gv.clave, 'misma clave');
        const nu = (await call('GET', `/api/pedidos/${tid}`)).pedido;
        assert.equal((nu.notas.match(/Clave de recojo/g) || []).length, 1, nu.notas);
        assert.equal(nu.guia_aerea, 1);
        assert.equal(nu.aviso_espera, 1);
        assert.equal((await call('POST', '/api/guias-pro/aereo', { items: [{ order_id: tid, store_id: sid }] })).resultados[0].ok, false, 'no se cambia dos veces');
        assert.ok(vieja.guia);
        globalThis.__pend = [];
      }
      // Se corta la conexión al crear: si Shalom sí la hizo se pone esa guía (no se crean dos); si no, se crea
      {
        const fc = await call('POST', `/api/stores/${sid}/envios/formularios`, { text: 'Shalom: Puno Centro\nNombre: Corta Uno Prueba\nDNI: 43330301\nCel: 912 000 301\n\nShalom: Puno Centro\nNombre: Corta Dos Prueba\nDNI: 43330302\nCel: 912 000 302' });
        const ids = fc.resultados.map((x) => x.id);
        const rc = (await call('POST', '/api/guias-pro/crear', { items: ids.map((order_id) => ({ order_id, store_id: sid })) })).resultados;
        const uno = rc.find((x) => x.order_id === ids[0]), dos = rc.find((x) => x.order_id === ids[1]);
        assert.ok(uno?.ok && uno.rescatada && uno.guia === '53000001' && uno.codigo === 'CRT1', JSON.stringify(rc));
        assert.equal(globalThis.__cortes, 1, 'no se crea dos veces');
        assert.ok(dos?.ok && !dos.rescatada, JSON.stringify(rc));
        assert.equal((await call('GET', `/api/pedidos/${ids[0]}`)).pedido.clave, uno.clave);
        globalThis.__pendObj = [];
      }
      // DNI mal escrito: se revisa con Shalom y se arregla desde «Crear guías» sin abrir el pedido
      {
        const fm = await call('POST', `/api/stores/${sid}/envios/formularios`, { text: 'Shalom: Puno Centro\nNombre: Rosa Quispe\nDNI: 4333009\nCel: 912 000 021' });
        const mid = fm.resultados[0].id;
        let fila = (await call('GET', '/api/guias-pro')).lista.find((x) => x.order_id === mid);
        assert.ok(fila?.falta.includes('DNI'), JSON.stringify(fila));
        assert.match((await call('POST', '/api/guias-pro/datos', { order_id: mid, store_id: sid, dni: '43330' })).error || '', /8 números/);
        const rv = await call('POST', '/api/guias-pro/datos', { order_id: mid, store_id: sid, dni: '43330009' });
        assert.equal(rv.reniec?.nombre, 'ROSA ELENA QUISPE MAMANI', JSON.stringify(rv));
        assert.ok(rv.reniec.coinciden >= 2);
        assert.match((await call('POST', '/api/guias-pro/datos', { order_id: mid, store_id: sid, dni: '43330003' })).reniec?.error || '', /no encontró/);
        const gd = await call('POST', '/api/guias-pro/datos', { order_id: mid, store_id: sid, dni: '43330009', guardar: true, verificado: rv.reniec.nombre });
        assert.deepEqual(gd.fila?.falta, [], JSON.stringify(gd));
        assert.equal(gd.fila.dni, '43330009');
        const pdm = (await call('GET', `/api/pedidos/${mid}`)).pedido;
        assert.equal(pdm.dni, '43330009');
      }
      // Shalom con «429 Demasiadas solicitudes» se reintenta solo, y la clienta que Shalom no tiene se crea con su nombre
      {
        const fm = await call('POST', `/api/stores/${sid}/envios/formularios`, { text: 'Shalom: Puno Centro\nNombre: Ana Limite Prueba\nDNI: 43330077\nCel: 912 000 041\n\nShalom: Puno Centro\nNombre: Bea Nueva Prueba\nDNI: 43330088\nCel: 912 000 042' });
        const ids = fm.resultados.map((x) => x.id);
        const cr = await call('POST', '/api/guias-pro/crear', { items: ids.map((order_id) => ({ order_id, store_id: sid })) });
        assert.ok(cr.resultados.every((x) => x.ok), JSON.stringify(cr));
        assert.ok(calls.some((x) => x.path === 'shpro/account/register' && x.body.documento === '43330088' && x.body.name), 'la nueva va sola con su nombre');
        // Shalom sigue pidiendo esperar: queda en fila y el SISTEMA la crea solo después
        const f2 = await call('POST', `/api/stores/${sid}/envios/formularios`, { text: 'Shalom: Puno Centro\nNombre: Cata Espera Prueba\nDNI: 43330099\nCel: 912 000 043' });
        const cid = f2.resultados[0].id;
        const c2 = await call('POST', '/api/guias-pro/crear', { items: [{ order_id: cid, store_id: sid }] });
        assert.ok(c2.resultados[0].fila, JSON.stringify(c2));
        const j = await call('POST', '/__test/jobs?shift=' + 4 * 60e3);
        assert.ok(j.fila.some((x) => x.order_id === cid && x.ok), JSON.stringify(j.fila));
      }
      // 📦 Despacho: etiquetas con QR propio (solo letras), buscar por QR y marcar «Salió»
      {
        const fm = await call('POST', `/api/stores/${sid}/envios/formularios`, { text: 'Shalom: Puno Centro\nNombre: Dora Despacho Prueba\nDNI: 43330111\nCel: 912 000 051' });
        const oid = fm.resultados[0].id;
        const d = await call('GET', '/api/despacho?modo=prov');
        const x = [...d.lista, ...d.atras].find((y) => y.order_id === oid);
        assert.ok(x && Array.isArray(d.dias), JSON.stringify(d).slice(0, 400));
        const et = await call('POST', '/api/despacho/etiquetas', { pedidos: [{ order_id: oid, store_id: sid }] });
        const qr = et.pedidos[0].qr;
        assert.match(qr, /^[A-Z0-9]{6}$/);
        const otra = await call('POST', '/api/despacho/etiquetas', { pedidos: [{ order_id: oid, store_id: sid }] });
        assert.equal(otra.pedidos[0].qr, qr, 'el QR no cambia al reimprimir');
        assert.ok(otra.pedidos[0].reimpresa);
        // 🔎 Buscar para reimprimir: por nombre (sin tildes) y por número de pedido
        const bn = await call('GET', '/api/despacho/buscar?q=dora%20despacho');
        assert.ok(bn.lista.some((y) => y.order_id === oid), JSON.stringify(bn).slice(0, 300));
        const nro = bn.lista.find((y) => y.order_id === oid).number;
        assert.ok((await call('GET', `/api/despacho/buscar?q=%23${nro}`)).lista.some((y) => y.order_id === oid));
        assert.ok((await call('GET', '/api/despacho/buscar?q=43330111')).lista.some((y) => y.order_id === oid), 'por DNI');
        const p = (await call('GET', `/api/despacho/qr/${qr.toLowerCase()}`)).pedido;
        assert.equal(p.order_id, oid);
        // Foto del producto: se sube una vez y sale arriba al escanear
        const fp = new FormData();
        fp.append('store_id', String(sid));
        fp.append('producto', p.items[0].producto || 'Pantalón formal');
        fp.append('foto', new Blob([IMG], { type: 'image/jpeg' }), 'prod.jpg');
        const up = await call('POST', '/api/despacho/fotos', undefined, { form: fp });
        assert.equal(up.status, 200, JSON.stringify(up));
        const p2 = (await call('GET', `/api/despacho/qr/${qr}`)).pedido;
        assert.equal(p2.fotos.producto, `/api/despacho/foto/${up.id}`, JSON.stringify(p2.fotos));
        assert.equal((await call('GET', p2.fotos.producto, undefined, { raw: true })).status, 200);
        assert.ok((await call('GET', '/api/despacho/fotos')).productos.some((x) => x.foto === up.id));
        const mk = await call('POST', '/api/despacho/marcar', { order_id: oid, store_id: sid, estado: 'salio' });
        assert.equal(mk.pedido.desp, 'salio');
        const d2 = await call('GET', '/api/despacho?modo=prov');
        assert.equal([...d2.lista, ...d2.atras].find((y) => y.order_id === oid)?.desp, 'salio');
        // 📦 Empaque de provincia: escanear = empacado; a Shalom solo se registra lo empacado; lo que falla queda con su motivo
        const fe = await call('POST', `/api/stores/${sid}/envios/formularios`, { text: 'Shalom: Puno Centro\nNombre: Rosa Quispe Tablero\nDNI: 433300009\nCel: 912 000 061\n\nShalom: Puno Centro\nNombre: Fede Sin Empacar\nDNI: 43330112\nCel: 912 000 062' });
        const [eid, fid] = fe.resultados.map((y) => y.id);
        const et2 = await call('POST', '/api/despacho/etiquetas', { pedidos: [{ order_id: eid, store_id: sid }, { order_id: fid, store_id: sid }] });
        const qrE = et2.pedidos.find((y) => y.order_id === eid).qr;
        const em = await call('POST', '/api/despacho/empacar', { code: qrE });
        assert.equal(em.ok, true, JSON.stringify(em));
        assert.ok(!em.ya && em.cuenta.empacadas >= 1 && em.cuenta.impresas >= 2, JSON.stringify(em));
        assert.equal((await call('POST', '/api/despacho/empacar', { code: qrE })).ya, true, 'el mismo paquete no cuenta dos veces');
        assert.match((await call('POST', '/api/despacho/empacar', { code: 'ZZZZZZ' })).error || '', /no es de un pedido/);
        let tb = await call('GET', '/api/despacho/tablero');
        const est = (id) => tb.filas.find((y) => y.order_id === id)?.estado;
        assert.equal(est(fid), 'no_empacada', JSON.stringify(tb.filas.map((y) => [y.order_id, y.estado])));
        assert.equal(est(eid), 'por_registrar');
        assert.equal(est(oid), 'por_registrar');
        assert.equal(tb.puede_registrar, true);
        assert.match((await call('POST', '/api/despacho/registrar', { items: [{ order_id: fid, store_id: sid }] })).error || '', /empacados/, 'lo que no se empacó no se registra');
        const rg = await call('POST', '/api/despacho/registrar', { items: [{ order_id: oid, store_id: sid }, { order_id: eid, store_id: sid }] });
        assert.ok(rg.resultados.find((y) => y.order_id === oid)?.ok, JSON.stringify(rg));
        assert.equal(rg.resultados.find((y) => y.order_id === eid)?.ok, false);
        tb = await call('GET', '/api/despacho/tablero');
        assert.equal(est(oid), 'registrada');
        const fe2 = tb.filas.find((y) => y.order_id === eid);
        assert.equal(fe2.estado, 'problema');
        assert.match(fe2.motivo, /Documento de identidad no válido/);
        // 🪪 Factiliza (RENIEC): DNI y carnet → nombre; cada documento se consulta una sola vez
        {
          const n0 = globalThis.__factN || 0;
          const fd2 = await call('POST', '/api/guias-pro/datos', { order_id: eid, store_id: sid, dni: '43330201' });
          assert.equal(fd2.reniec?.nombre, 'CARMEN ROSA FLORES APAZA', JSON.stringify(fd2));
          await call('POST', '/api/guias-pro/datos', { order_id: eid, store_id: sid, dni: '43330201' });
          assert.equal(globalThis.__factN, n0 + 1, 'el mismo DNI no se consulta dos veces');
          const ce = await call('POST', '/api/guias-pro/datos', { order_id: eid, store_id: sid, dni: '001234567' });
          assert.equal(ce.reniec?.nombre, 'MARIA JOSE PEREZ GOMEZ', JSON.stringify(ce));
        }
        // 🔁 DNI parecido: 433300009 tiene un número de más → 43330009 sale a nombre de Rosa Quispe
        const par = await call('POST', '/api/guias-pro/dni-parecido', { order_id: eid, store_id: sid });
        assert.equal(par.hallados[0]?.dni, '43330009', JSON.stringify(par));
        await call('POST', '/api/guias-pro/datos', { order_id: eid, store_id: sid, dni: '43330009', guardar: true });
        assert.equal((await call('GET', '/api/despacho/tablero')).filas.find((y) => y.order_id === eid)?.estado, 'por_registrar', 'al corregir se borra el error viejo');
        assert.ok((await call('POST', '/api/despacho/registrar', { items: [{ order_id: eid, store_id: sid }] })).resultados[0].ok);
        await call('POST', '/api/despacho/marcar', { order_id: fid, store_id: sid, estado: 'stock', nota: 'M Negro' });
        const ff = (await call('GET', '/api/despacho/tablero')).filas.find((y) => y.order_id === fid);
        assert.equal(ff.estado, 'no_sale');
        assert.match(ff.motivo, /Falta stock · M Negro/);
        // ↺ Borrar los empacados del día (sin guía) y 🚚 Cámara 2: escanear = registrar en Shalom al toque
        {
          const fg = await call('POST', `/api/stores/${sid}/envios/formularios`, { text: 'Shalom: Puno Centro\nNombre: Gina Paz Torres\nDNI: 43330114\nCel: 912 000 063' });
          const gid = fg.resultados[0].id;
          const qrG = (await call('POST', '/api/despacho/etiquetas', { pedidos: [{ order_id: gid, store_id: sid }] })).pedidos[0].qr;
          await call('POST', '/api/despacho/empacar', { code: qrG });
          const qe = await call('POST', '/api/despacho/quitar-empacados', {});
          assert.ok(qe.quitados >= 1, JSON.stringify(qe));
          assert.equal((await call('GET', '/api/despacho/tablero')).filas.find((y) => y.order_id === gid)?.estado, 'no_empacada');
          assert.equal((await call('GET', '/api/despacho/tablero')).filas.find((y) => y.order_id === oid)?.estado, 'registrada', 'lo que ya tiene guía no se toca');
          assert.match((await call('POST', '/api/despacho/registrar-qr', { code: qrG })).aviso || '', /NO está empacado/, 'la Cámara 2 no junta lo que no se empacó');
          await call('POST', '/api/despacho/empacar', { code: qrG });
          const rq = await call('POST', '/api/despacho/registrar-qr', { code: qrG });
          assert.equal(rq.listo, true, JSON.stringify(rq));
          assert.equal((await call('GET', '/api/despacho/tablero')).filas.find((y) => y.order_id === gid)?.estado, 'por_registrar', 'escanear con la Cámara 2 no registra: espera el botón');
          const rgq = await call('POST', '/api/despacho/registrar', { items: [{ order_id: gid, store_id: sid }] });
          assert.ok(rgq.resultados[0].ok, JSON.stringify(rgq));
          assert.equal((await call('POST', '/api/despacho/registrar-qr', { code: qrG })).ya, true, 'escanear otra vez no crea otra guía');
          const qrF = (await call('POST', '/api/despacho/etiquetas', { pedidos: [{ order_id: fid, store_id: sid }] })).pedidos[0].qr;
          assert.match((await call('POST', '/api/despacho/registrar-qr', { code: qrF })).aviso || '', /no sale/, 'lo marcado sin stock no se registra');
        }
        // ⛔ Un paquete cuya guía ya salió (en agencia) no se marca como empacado otra vez: se avisa
        await call('PATCH', `/api/pedidos/${oid}`, { status: 'en_agencia' });
        const ys = await call('POST', '/api/despacho/empacar', { code: qr, dia: new Date(Date.now() + 864e5 - 5 * 3600e3).toISOString().slice(0, 10) });
        assert.ok(ys.ya_salio, JSON.stringify(ys));
        assert.equal((await call('GET', '/api/despacho/tablero')).filas.find((y) => y.order_id === oid)?.estado, 'registrada', 'guía de hoy que ya va en camino = normal');
      }
      // 🛵 Lima: empacar una sola vez (con fecha si lo vuelven a pasar) y repartir a motorizados con tasa de entrega
      {
        const lp = await call('POST', `/api/stores/${sid}/pedidos`, { modo: 'lima', nombre: 'Lucia Moto Prueba', celular: '911222444', distrito: 'Los Olivos', direccion: 'Av. Lima 1', total: 139, items: [{ producto: 'Pantalón formal', talla: 'M', color: 'Negro', cantidad: 2 }] });
        const lid = lp.pedido?.id || lp.id;
        assert.ok(lid, JSON.stringify(lp).slice(0, 300));
        await call('PATCH', `/api/pedidos/${lid}`, { status: 'confirmado' });
        const qrL = (await call('POST', '/api/despacho/etiquetas', { pedidos: [{ order_id: lid, store_id: sid }] })).pedidos[0].qr;
        const smith = await call('POST', '/api/motos', { nombre: 'smith' });
        const victor = await call('POST', '/api/motos', { nombre: 'Víctor', celular: '999 111 222' });
        assert.ok(smith.id && victor.id && smith.id !== victor.id);
        let dia = null;
        let tb = null;
        for (let k = 0; k < 4 && !dia; k++) {
          const dk = new Date(Date.now() + k * 864e5 - 5 * 3600e3).toISOString().slice(0, 10);
          tb = await call('GET', `/api/motos/tablero?dia=${dk}`);
          if (tb.filas?.some((x) => x.order_id === lid)) dia = dk;
        }
        assert.ok(dia, 'el pedido de Lima sale en su día de reparto ' + JSON.stringify(tb).slice(0, 300));
        const fl = tb.filas.find((x) => x.order_id === lid);
        assert.equal(fl.nombre, 'Lucia');
        assert.equal(fl.apellido, 'Moto Prueba');
        assert.match(fl.pedido, /2 Pantalón formal: 2 M Negro/);
        assert.ok(tb.motos.some((m) => m.nombre === 'Smith'), 'nombre con mayúscula');
        assert.ok((await call('GET', `/api/despacho/lima-empaque?dia=${dia}`)).filas.some((x) => x.order_id === lid));
        // Pasar el QR para un motorizado sin empacar: lo cuenta como empacado y lo asigna (21 dic)
        const a0 = await call('POST', '/api/motos/asignar', { code: qrL, moto_id: smith.id, dia });
        assert.ok(a0.ok && a0.empaco && a0.moto === 'Smith', JSON.stringify(a0));
        await call('POST', '/api/motos/quitar', { order_id: lid, dia }).catch(() => {});
        const um = await call('POST', '/api/despacho/marcar', { order_id: lid, store_id: fl.store_id, estado: '' });
        assert.ok(um.ok, JSON.stringify(um));
        const e1 = await call('POST', '/api/despacho/empacar', { code: qrL });
        assert.ok(e1.ok && !e1.ya && e1.pedido.lima, JSON.stringify(e1));
        const e2 = await call('POST', '/api/despacho/empacar', { code: qrL });
        assert.equal(e2.ya, true);
        assert.match(e2.ya_txt, /Ya fue empacado el /);
        const a1 = await call('POST', '/api/motos/asignar', { code: qrL, moto_id: smith.id, dia });
        assert.equal(a1.moto, 'Smith', JSON.stringify(a1));
        assert.equal((await call('POST', '/api/motos/asignar', { code: qrL, moto_id: smith.id, dia })).ya, true);
        const a2 = await call('POST', '/api/motos/asignar', { code: qrL, moto_id: victor.id, dia });
        assert.equal(a2.antes, 'Smith');
        // Escanear y elegir después: solo mira, no cambia
        const vv = await call('POST', '/api/motos/asignar', { code: qrL, ver: true, dia });
        assert.ok(vv.ver && vv.moto === 'Víctor' && vv.pedido.order_id === lid, JSON.stringify(vv));
        // Planilla: impresos del día (por la hora de la etiqueta) con su despacho y motorizado
        const hoyImp = new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10);
        const ti = await call('GET', `/api/motos/tablero?dia=${hoyImp}`);
        const im = (ti.impresas || []).find((x) => x.order_id === lid);
        assert.ok(im && im.desp === 'salio' && im.empaque, 'impreso hoy con check ' + JSON.stringify(ti.impresas).slice(0, 300));
        let t2 = await call('GET', `/api/motos/tablero?dia=${dia}`);
        assert.equal(t2.filas.find((x) => x.order_id === lid).moto, 'Víctor');
        assert.equal(t2.tasa.find((x) => x.nombre === 'Víctor').pendientes, 1);
        // ↩️ Retorno: pasar el QR del paquete que volvió = no entregado en el viaje de ese día + volvió al almacén
        const rt = await call('POST', '/api/despacho/retorno', { code: qrL, motivo: 'rechazo' });
        assert.ok(rt.ok && rt.marcado && rt.moto === 'Víctor' && rt.dia === dia, JSON.stringify(rt));
        assert.equal((await call('GET', `/api/pedidos/${lid}`)).pedido.status, 'rechazado');
        assert.equal((await call('POST', '/api/despacho/retorno', { code: qrL })).ya, true, 'no se registra dos veces');
        assert.ok(!(await call('GET', `/api/motos/tablero?dia=${dia}`)).retornos.some((x) => x.order_id === lid), 'ya volvió');
        await call('POST', '/api/motos/resultado', { order_id: lid, store_id: sid, estado: 'no_entregado', nota: 'No contestó', dia });
        assert.equal((await call('GET', `/api/pedidos/${lid}`)).pedido.status, 'rechazado');
        t2 = await call('GET', `/api/motos/tablero?dia=${dia}`);
        assert.equal(t2.tasa.find((x) => x.nombre === 'Víctor').tasa, 0);
        await call('POST', '/api/motos/resultado', { order_id: lid, store_id: sid, estado: 'entregado', dia });
        assert.equal((await call('GET', `/api/pedidos/${lid}`)).pedido.status, 'entregado');
        t2 = await call('GET', `/api/motos/tablero?dia=${dia}`);
        const tv = t2.tasa.find((x) => x.nombre === 'Víctor');
        assert.equal(tv.tasa, 100);
        assert.equal(tv.cobrado, 139);
        assert.match((await call('POST', '/api/motos/asignar', { code: qrL, moto_id: smith.id, dia })).aviso || '', /YA FUE ENTREGADO/);
        await call('POST', '/api/motos', { id: victor.id, activo: false });
        assert.equal((await call('GET', '/api/motos')).motos.find((m) => m.id === victor.id).activo, 0);
      }
      // Agencia que no existe («Belén 102»): se busca la agencia real y se elige desde «Crear guías»
      {
        const fm = await call('POST', `/api/stores/${sid}/envios/formularios`, { text: 'Shalom: Belén 102\nNombre: Maria Luz Monroy\nDNI: 43330011\nCel: 912 000 031' });
        const mid = fm.resultados[0].id;
        const fila = (await call('GET', '/api/guias-pro')).lista.find((x) => x.order_id === mid);
        assert.ok(fila?.falta.includes('agencia'), JSON.stringify(fila));
        assert.ok(Array.isArray(fila.ag_sug));
        const ags = (await call('GET', '/api/guias-pro/agencias?q=puno')).agencias;
        assert.ok(ags.length && ags[0].sede, JSON.stringify(ags));
        const gd = await call('POST', '/api/guias-pro/datos', { order_id: mid, store_id: sid, agencia: ags[0].id, guardar: true });
        assert.deepEqual(gd.fila?.falta, [], JSON.stringify(gd));
        assert.equal((await call('GET', `/api/pedidos/${mid}`)).pedido.sede, ags[0].sede);
      }
      // Guía hecha a mano en el mostrador: el sistema la encuentra en la cuenta de Shalom, la junta por DNI y baja su guía virtual
      {
        const fm2 = await call('POST', `/api/stores/${sid}/envios/formularios`, { text: 'Shalom: Puno Av Costanera\nNombre: Rosa Mostrador Quispe\nDNI: 43339966\nCel: 919 993 366' });
        const mo = fm2.resultados[0].id;
        globalThis.__mostrador = 1;
        const vista = await call('POST', '/api/admin/mostrador', {});
        assert.ok(vista.puestas.some((x) => x.guia === '108700001' && x.prueba), JSON.stringify(vista));
        assert.ok(!(await call('GET', `/api/pedidos/${mo}`)).pedido.guia, 'en prueba no cambia nada');
        const hecho = await call('POST', '/api/admin/mostrador', { run: true });
        assert.ok(hecho.puestas.some((x) => x.guia === '108700001'), JSON.stringify(hecho));
        const pm = (await call('GET', `/api/pedidos/${mo}`)).pedido;
        assert.ok(pm.guia === '108700001' && pm.guia_codigo === 'TT11' && ['enviado', 'en_camino'].includes(pm.status) && /virtual/.test(pm.guia_foto || ''), JSON.stringify(pm));
        // la segunda vez ya no la vuelve a tocar
        assert.equal((await call('POST', '/api/admin/mostrador', { run: true })).revisadas, 0);
        globalThis.__mostrador = 0;
        assert.ok(typeof (await call('POST', '/api/admin/mostrador', { no_dejadas: true })).total === 'number');
      }
      // Rastreo con la Shalom API nueva: una guía sola al crearla y luego en lote (1 operación por 50)
      const antes = calls.filter((x) => x.path === 'shpro/track/batch').length;
      const tj = await call('POST', '/__test/jobs?track=1');
      const lote = calls.filter((x) => x.path === 'shpro/track/batch');
      assert.ok(lote.length > antes, 'rastrea en lote ' + JSON.stringify(tj) + JSON.stringify(calls.filter((x) => x.path.startsWith('shpro/')).slice(-4).map((x) => x.path)));
      assert.ok(lote.pop().body.orders.some((x) => x.orderNumber === '50000000' && x.orderCode === 'BKX0'));
      const pd2 = (await call('GET', `/api/pedidos/${oid}`)).pedido;
      assert.match(pd2.guia_estado || '', /tránsito/i);
      // Shalom ya lo recibió: se baja la guía virtual y recién ahí sale el aviso «Guía enviada»
      assert.ok(!pd2.aviso_espera && /virtual/.test(pd2.guia_foto || ''), JSON.stringify({ e: pd2.aviso_espera, f: pd2.guia_foto }));
      const vc = calls.filter((x) => x.path === 'shpro/track/voucher').pop();
      assert.ok(vc, 'pidió la guía virtual');
      // Olva: el rastreo lee la página pública de Olva (guía «42614211-26» → «26-42614211»)
      const fo3 = await call('POST', `/api/stores/${sid}/envios/formularios`, { text: 'Olva: Ilave Centro\nNombre: Olga Rastreo Olva\nDNI: 43330003\nCel: 913 333 333' });
      const oo = fo3.resultados[0].id;
      await call('PATCH', `/api/pedidos/${oo}`, { courier: 'olva', guia: '42614211-26', status: 'enviado' });
      const ro = await call('POST', `/api/pedidos/${oo}/rastrear`);
      assert.equal(ro.ok, true, JSON.stringify(ro));
      assert.equal(ro.pedido.status, 'en_agencia', JSON.stringify(ro.pedido));
      assert.match(ro.pedido.guia_estado || '', /Olva: Disponible/);
      const fo4 = await call('POST', `/api/stores/${sid}/envios/formularios`, { text: 'Olva: Ilave Centro\nNombre: Olinda Tienda Pucallpa\nDNI: 43330013\nCel: 913 333 313' });
      const oo4 = fo4.resultados[0].id;
      await call('PATCH', `/api/pedidos/${oo4}`, { courier: 'olva', guia: '42614212-26', status: 'enviado' });
      const ro4 = await call('POST', `/api/pedidos/${oo4}/rastrear`);
      assert.equal(ro4.pedido.status, 'en_agencia', JSON.stringify(ro4.pedido));
      assert.match(ro4.pedido.guia_estado || '', /Listo para recoger/);
      // Boleta de Olva con varios envíos: cada uno se cruza por nombre recortado + destino y lleva SOLO su recorte
      const fb = await call('POST', `/api/stores/${sid}/envios/formularios`, { text: 'Olva: Ilave Centro\nNombre: Olga Rasmussen Quispe\nDNI: 43330004\nCel: 914 444 444' });
      const ob = fb.resultados[0].id;
      const bfd = new FormData();
      bfd.append('foto', new Blob([IMG], { type: 'image/jpeg' }), 'boleta.jpg');
      const bl = await call('POST', `/api/stores/${sid}/envios/olva`, undefined, { form: bfd });
      assert.equal(bl.envios.length, 2, JSON.stringify(bl));
      assert.equal(bl.envios[0].match?.order_id, ob, JSON.stringify(bl.envios[0]));
      assert.ok(!bl.envios[1].match, 'el que no tiene pedido no se cruza');
      assert.equal(bl.envios[1].tracking, '03346962-26');
      assert.ok(bl.envios[1].pend_id, 'el envío sin dueña queda en Guías por resolver');
      const gpb = (await call('GET', '/api/guias-pend')).lista.find((x) => x.id === bl.envios[1].pend_id);
      assert.ok(gpb?.guia?.boleta && gpb.foto_key?.startsWith('guias/tmp/boleta-'), JSON.stringify(gpb));
      const afd = new FormData();
      afd.append('order_id', String(ob));
      afd.append('store_id', String(sid));
      afd.append('tracking', bl.envios[0].tracking);
      afd.append('fecha', bl.fecha);
      afd.append('clave', '5050');
      afd.append('foto', new Blob([IMG], { type: 'image/jpeg' }), 'olva.jpg');
      const as2 = await call('POST', `/api/stores/${sid}/envios/olva/asignar`, undefined, { form: afd });
      assert.equal(as2.ok, true, JSON.stringify(as2));
      const pob = (await call('GET', `/api/pedidos/${ob}`)).pedido;
      assert.equal(pob.guia, '03346961-26');
      assert.equal(pob.courier, 'olva');
      assert.equal(pob.clave, '5050', 'guarda la clave de la boleta de Olva');
      assert.match(pob.guia_foto || '', /olva-recorte/);
      assert.equal((await call('POST', `/api/stores/${sid}/envios/olva/asignar`, undefined, { form: afd })).error ? 1 : 0, 1, 'no se registra dos veces');
      // Clave a mano (2525) en una guía con chat
      const fr2 = await call('POST', `/api/stores/${sid}/envios/formularios`, { text: 'Shalom: Puno Centro\nNombre: Rosa Clave Manual\nDNI: 43330002\nCel: 911 111 111' });
      const ch2 = (await call('GET', `/api/pedidos/${fr2.resultados[0].id}`)).pedido.chat_id;
      if (ch2) {
        await call('POST', '/api/guias-pro/crear', { items: [{ order_id: fr2.resultados[0].id, store_id: sid }] });
        assert.equal((await call('POST', `/api/chats/${ch2}/clave`, { clave: '2525' })).ok, true);
        const cl = (await call('GET', `/api/stores/${sid}/chats?q=911111111`)).chats.find((x) => x.id === ch2);
        assert.equal(cl?.clave_recojo, '2525', JSON.stringify(cl));
        assert.match((await call('POST', `/api/chats/${ch2}/clave`, { clave: '12' })).error || '', /4 números/);
        // 🛠️ Gestionar la guía en Shalom: cambiar la clave (un paso) y que recoja otra persona (con código)
        const gg = await call('GET', `/api/chats/${ch2}/guia-gestion`);
        assert.ok(gg.guia?.guia && gg.shalom_pro, JSON.stringify(gg));
        const ck = await call('POST', `/api/chats/${ch2}/guia-clave`, { clave: '4826' });
        assert.equal(ck.clave, '4826', JSON.stringify(ck));
        assert.ok(calls.some((x) => x.path === 'shpro/shipments/pickup-code' && x.body.clave === '4826' && x.body.instanceId), 'cambió la clave en Shalom');
        assert.match((await call('POST', `/api/chats/${ch2}/guia-clave`, { clave: '1111' })).error || '', /fáciles/);
        const sm = await call('POST', `/api/chats/${ch2}/guia-gestion`, { tipo: 'cambiar_contacto', dni: '43330009', telefono: '987 654 321' });
        assert.equal(sm.a, '987654321', JSON.stringify(sm));
        assert.equal((await call('GET', `/api/chats/${ch2}/guia-gestion`)).pendiente?.dni, '43330009');
        assert.match((await call('POST', `/api/chats/${ch2}/guia-gestion/confirmar`, { codigo: '999999' })).error || '', /no es correcto/);
        const cf = await call('POST', `/api/chats/${ch2}/guia-gestion/confirmar`, { codigo: '123 456' });
        assert.equal(cf.ok, true, JSON.stringify(cf));
        assert.match((await call('GET', `/api/pedidos/${fr2.resultados[0].id}`)).pedido.notas || '', /Puede recoger.*43330009/);
        // ♻️ Reiniciar el envío (guía que nunca se dejó en Shalom): sin guía, sin etiqueta y agendado de nuevo
        const oidR = fr2.resultados[0].id;
        assert.equal((await call('POST', '/api/admin/reiniciar-envio', { order_ids: [oidR] })).prueba, true);
        assert.equal((await call('POST', '/api/admin/reiniciar-envio', { order_ids: [oidR], run: true })).ok, true);
        const pr = (await call('GET', `/api/pedidos/${oidR}`)).pedido;
        assert.ok(!pr.guia && pr.status === 'validado' && !pr.etiqueta_at && !pr.desp && pr.reagendado_at, JSON.stringify(pr));
      }
    }
    // Avisos de otra tienda (admin): sin run solo muestra
    assert.ok(Array.isArray((await call('POST', '/api/admin/avisos', { store: sid, keys: ['enviado'] })).avisos));
    // Fotos: la IA lee la guía y se cruza sola
    const fd = new FormData();
    fd.append('fotos', new Blob([IMG], { type: 'image/jpeg' }), 'guia1.jpg');
    const ft = await call('POST', `/api/stores/${sid}/envios/fotos`, undefined, { form: fd });
    assert.equal(ft.resultados[0].ok, true, JSON.stringify(ft));
    await wait(400);
    L = (await call('GET', `/api/stores/${sid}/envios`)).envios;
    const m2 = L.find((x) => x.nombre === 'Maria Lopez');
    assert.equal(m2.guia, '20000001');
    assert.ok(['enviado', 'en_camino', 'en_agencia'].includes(m2.status), m2.status);
    const luz = L.find((x) => x.nombre === 'Luz Perez');
    assert.equal(luz.guia_codigo, 'QWER');
    assert.equal(luz.enviado_at, Date.parse('2026-11-04T18:00:00-05:00'));
    // Guía que no se cruza: queda en «Guías por resolver» con su foto; se descarta, se reabre y se resuelve con el DNI
    const fdp = new FormData();
    fdp.append('fotos', new Blob([IMG3], { type: 'image/png' }), 'guia-pend.png');
    const fp = await call('POST', `/api/stores/${sid}/envios/fotos`, undefined, { form: fdp });
    assert.equal(fp.resultados[0].ok, false, JSON.stringify(fp));
    const pid = fp.resultados[0].pend_id;
    assert.ok(pid, 'quedó guardada');
    let gp = await call('GET', '/api/guias-pend');
    assert.ok(gp.lista.some((x) => x.id === pid && x.guia.dni === '71234599' && x.motivo), JSON.stringify(gp));
    assert.ok(gp.cuenta.pendiente >= 1);
    assert.equal((await call('GET', `/api/guias-pend/${pid}/foto`, undefined, { raw: true })).status, 200);
    // subirla otra vez no la duplica
    const fdp2 = new FormData();
    fdp2.append('fotos', new Blob([IMG3], { type: 'image/png' }), 'guia-pend.png');
    await call('POST', `/api/stores/${sid}/envios/fotos`, undefined, { form: fdp2 });
    assert.equal((await call('GET', '/api/guias-pend')).lista.filter((x) => x.orden === '30000099').length, 1, 'no se repite');
    await call('POST', `/api/guias-pend/${pid}/descartar`, { nota: 'prueba' });
    assert.ok((await call('GET', '/api/guias-pend?estado=descartada')).lista.some((x) => x.id === pid && x.nota === 'prueba'));
    await call('POST', `/api/guias-pend/${pid}/reabrir`);
    gp = await call('GET', '/api/guias-pend');
    const pp = gp.lista.find((x) => x.id === pid);
    assert.ok(pp, 'volvió a pendientes');
    const fpil = await call('POST', `/api/stores/${sid}/envios/formularios`, { text: 'Shalom: Iquitos Centro\nNombre: Pilar Sinpedido Ruiz\nDNI: 71234599\nCel: 915 555 599' });
    const pilId = fpil.resultados[0].id;
    const cp = await call('POST', `/api/stores/${sid}/envios/cruzar`, { ...pp.guia, foto_key: pp.foto_key, pend_id: pid });
    assert.equal(cp.ok, true, JSON.stringify(cp));
    const res = (await call('GET', '/api/guias-pend?estado=resuelta')).lista.find((x) => x.id === pid);
    assert.ok(res, 'quedó resuelta');
    assert.equal(res.order_id, pilId);
    assert.ok(res.resuelto_at && res.como);
    assert.match((await call('GET', `/api/pedidos/${pilId}`)).pedido.guia_foto || '', /^guias\/o/);
    // Seguimiento y no quiere recoger
    let ac = await call('POST', `/api/pedidos/${luz.id}/envio`, { accion: 'seg_add' });
    assert.equal(ac.envio.seg.length, 1);
    ac = await call('POST', `/api/pedidos/${luz.id}/envio`, { accion: 'no_quiere' });
    assert.equal(ac.envio.no_quiere, true);
    ac = await call('POST', `/api/pedidos/${luz.id}/envio-estado`, { status: 'falta_abonar' });
    assert.equal(ac.envio.status, 'falta_abonar');
    // Ya recogió: pegar código y DNI
    const bs = await call('POST', `/api/stores/${sid}/envios/buscar`, { text: 'QWER\n70000001\nXXXX' });
    assert.equal(bs.resultados[0].items[0].id, luz.id);
    assert.equal(bs.resultados[1].how, 'DNI');
    assert.equal(bs.resultados[2].items.length, 0);
    const ids = bs.resultados.flatMap((r) => r.items.filter((i) => i.ck).map((i) => i.id));
    assert.equal((await call('POST', `/api/stores/${sid}/envios/recogido`, { ids })).marcados, 2);
    // Importar del artifact (repetible, sin duplicar)
    const art = { pr: { 'Pantalón formal': { 1: 89 } }, remitentes: [{ id: 'x', nombre: 'OTRO', dni: '1', cel: '2' }],
      g: [{ o: '96000001', c: 'ab12', n: 'Rocio Diaz', d: 'Chiclayo (J. L. Ortiz)', e: '2026-09-01T10:00:00-05:00', s: 'age', q: '965/document/1/', p: 'Pantalón formal', pr: 2, cl: ['Negro', 'Guinda'], tl: ['M', 'M'], t: 139, a: 30, dni: '70000009', wf: '987000009', sg: ['2026-09-20T10:00:00-05:00'], po: [{ k: 'Polo', c: 'Lila', t: 'M', v: 25 }] },
        { o: '96000002', c: 'cd34', n: 'Ana Ruiz', d: 'Piura', e: '2026-08-01T10:00:00-05:00', s: 'rec', p: 'Pantalón formal', pr: 1, cl: ['Negro'], tl: ['S'], t: 89, a: 30 }],
      r: [{ id: 'r50', n: 'Eva Sol', d: 'Tacna', dni: '70000010', cel: '987000010', p: 'Pantalón formal', pr: 1, cl: ['Perla'], tl: ['L'], t: 89, a: 30, f: '2026-11-03T19:00:00-05:00' }] };
    let im = await call('POST', `/api/stores/${sid}/envios/importar`, art);
    assert.equal(im.guias, 2);
    assert.equal(im.registro, 1);
    im = await call('POST', `/api/stores/${sid}/envios/importar`, { ...art, g: [{ ...art.g[0], s: 'rec' }, art.g[1]], r: [] });
    assert.equal(im.nuevos, 0, 'no duplica');
    assert.equal(im.actualizados, 1);
    assert.equal(im.quitados, 1, 'el del registro que ya tiene guía en el artifact se quita');
    const E = await call('GET', `/api/stores/${sid}/envios`);
    const roc = E.envios.find((x) => x.nombre === 'Rocio Diaz');
    assert.equal(roc.status, 'recogido');
    assert.equal(roc.guia_codigo, 'AB12');
    assert.equal(roc.items.find((i) => i.producto === 'Polo').color, 'Lila');
    assert.equal(roc.seg.length, 1);
    assert.equal(E.cfg.remitentes[0].nombre, 'REMITENTE UNO', 'no pisa los ajustes que ya había');
    // El rastreo que llega a destino deja un aviso
    const p3 = (await call('POST', `/api/stores/${sid}/pedidos`, { modo: 'agencia', nombre: 'Aviso Test', items: [{ talla: 'M', cantidad: 1 }] })).pedido;
    await call('PATCH', `/api/pedidos/${p3.id}`, { status: 'validado', guia: '20000001', guia_codigo: 'ZZZZ' });
    await call('POST', `/api/pedidos/${p3.id}/rastrear`);
    const av = await call('GET', `/api/stores/${sid}/avisos`);
    assert.ok(JSON.stringify(av).includes('Llegó a la agencia: Aviso Test'), 'aviso de llegada');
  });
  await step('chats: «Por confirmar» cuando la clienta tiene un pedido nuevo o con Yape por validar', async () => {
    const me = await call('GET', '/api/me');
    const st = me.stores[0];
    const chats = (await call('GET', `/api/stores/${st.id}/chats`)).chats;
    const ch = chats[0];
    const before = (await call('GET', `/api/stores/${st.id}/chats?filter=confirmar`)).chats.length;
    const o = (await call('POST', `/api/stores/${st.id}/pedidos`, { chat_id: ch.id, modo: 'lima', nombre: 'Por Confirmar', distrito: 'Lince', items: [{ talla: 'M', color: 'Negro', cantidad: 1 }] })).pedido;
    let L = (await call('GET', `/api/stores/${st.id}/chats?filter=confirmar`)).chats;
    assert.ok(L.some((x) => x.id === ch.id && x.por_confirmar > 0), 'sale en Por confirmar');
    const sync = (await call('GET', `/api/stores/${st.id}/chats?after=${Date.now() - 5000}`)).chats;
    assert.ok(sync.some((x) => x.id === ch.id), 'el chat se actualiza en la bandeja al crear el pedido');
    await call('PATCH', `/api/pedidos/${o.id}`, { status: 'confirmado' });
    L = (await call('GET', `/api/stores/${st.id}/chats?filter=confirmar`)).chats;
    assert.ok(!L.some((x) => x.id === ch.id && x.por_confirmar > 0) || before > 0, 'al confirmar sale de la lista');
    await call('DELETE', `/api/pedidos/${o.id}`);
  });
  await step('✅ PROVINCIA crea el pedido con el formulario de la asesora; la lista solo muestra ASESOR cuando falta responder', async () => {
    const me = await call('GET', '/api/me');
    const st = me.stores[0];
    await inbound('51911111130', 'wamid.AG1', 'Tarapoto');
    const ch = await until(async () => (await call('GET', `/api/stores/${st.id}/chats?q=911111130`)).chats?.[0]);
    const form = 'Shalom:  JR TAHUANTINSUYO Tarapoto San Martín 🚚📦\n\n➡️ Nombre: Adelmith García\n➡️ DNI: 41085893\n➡️ CEL: 949617856\n\nPedido: Leggins Cargo ✨\n\n✅ Cantidad:4\n✅ Talla: L\n✅ Color: Negro / Beige / Celeste bebe / Azul Noche\n\nMonto total: S/265.00\nAdelanto: S/100\nMonto restante: S/165.00';
    await call('POST', `/api/chats/${ch.id}/messages`, { text: form });
    const labels = (await call('GET', `/api/stores/${st.id}/labels`)).labels;
    const prov = labels.find((l) => /✅\s*PROVINCIA/i.test(l.name));
    // Falta el segundo apellido: se completa en la ventanita y recién ahí se agenda (manda sobre el formulario)
    const r0 = await call('PUT', `/api/chats/${ch.id}/labels/${prov.id}`);
    assert.deepEqual(r0.revisar?.falta, ['apellidos'], JSON.stringify(r0));
    assert.equal((await call('POST', `/api/chats/${ch.id}/datos-provincia`, { nombre: 'Adelmith García Ríos' })).ok, true);
    const r = await call('PUT', `/api/chats/${ch.id}/labels/${prov.id}`);
    assert.ok(r.pedido?.id, JSON.stringify(r));
    const o = (await call('GET', `/api/pedidos/${r.pedido.id}`)).pedido;
    assert.equal(o.nombre, 'Adelmith García Ríos');
    assert.equal(o.modo, 'agencia');
    assert.equal(o.status, 'validado');
    assert.equal(o.adelanto, 100);
    assert.match(o.sede || '', /TAHUANTINSUYO/);
    assert.equal(o.dni, '41085893');
    const items = typeof o.items === 'string' ? JSON.parse(o.items) : o.items;
    assert.equal(items.reduce((a, i) => a + i.cantidad, 0), 4, JSON.stringify(items));
    // Volver a poner la etiqueta no crea otro pedido
    await call('DELETE', `/api/chats/${ch.id}/labels/${prov.id}`);
    const r2 = await call('PUT', `/api/chats/${ch.id}/labels/${prov.id}`);
    assert.equal(r2.pedido?.ya, true);
    // La bandeja trae quién escribió lo último (para mostrar ASESOR solo si falta responder)
    const row = (await call('GET', `/api/stores/${st.id}/chats?q=911111130`)).chats[0];
    assert.equal(row.last_sender, 'ase');
    await call('DELETE', `/api/pedidos/${o.id}`);
    // 🟡 Terminar de agendar: pedido que dejó la IA en «Yape por validar» → ✅ PROVINCIA lo pasa a Validado
    await inbound('51911111131', 'wamid.AG2', 'Ya yapeé');
    const ch2 = await until(async () => (await call('GET', `/api/stores/${st.id}/chats?q=911111131`)).chats?.[0]);
    const np = await call('POST', `/api/stores/${st.id}/pedidos`, { chat_id: ch2.id, modo: 'agencia', nombre: 'Rosa Q', dni: '41085894', celular: '949617857', ciudad: 'Piura', sede: 'Piura Centro', items: [{ talla: 'M', color: 'Negro', cantidad: 1 }] });
    assert.equal(np.pedido.status, 'por_pagar');
    assert.equal((await call('GET', `/api/stores/${st.id}/chats?q=911111131`)).chats[0].por_confirmar, 1);
    // La agencia «Piura Centro» no existe y falta el apellido: se elige una agencia real en la ventanita
    const r30 = await call('PUT', `/api/chats/${ch2.id}/labels/${prov.id}`);
    assert.deepEqual(r30.revisar?.falta, ['apellidos', 'agencia'], JSON.stringify(r30));
    const ags = (await call('GET', '/api/agencias-buscar?q=puno')).agencias;
    assert.ok(ags.length, 'busca agencias');
    const fx = await call('POST', `/api/chats/${ch2.id}/datos-provincia`, { nombre: 'Rosa Quispe Mamani', agencia: ags[0].id });
    assert.equal(fx.ok, true, JSON.stringify(fx));
    assert.equal((await call('GET', `/api/pedidos/${np.pedido.id}`)).pedido.sede, ags[0].sede);
    // Olva: «Bagua Capital» no figura con ese nombre (es «Bagua Chica») → sale sugerida primero y con tocarla queda
    await call('POST', '/api/admin/olva/agencias');
    await call('PATCH', `/api/pedidos/${np.pedido.id}`, { courier: 'olva', sede: 'Bagua Capital', ciudad: 'Bagua Capital' });
    const rb = await call('PUT', `/api/chats/${ch2.id}/labels/${prov.id}`);
    assert.deepEqual(rb.revisar?.falta, ['agencia'], JSON.stringify(rb));
    assert.equal(rb.revisar.ag_courier, 'olva');
    assert.match(rb.revisar.ag_sug[0].sede, /Bagua Chica/);
    const bo = async (q) => (await call('GET', `/api/agencias-buscar?courier=olva&q=${encodeURIComponent(q)}`)).agencias.map((x) => x.sede);
    assert.match((await bo('Bagua Capital'))[0], /Bagua Chica/);
    assert.equal((await bo('Bagua')).length, 2);
    assert.match((await bo('Olva Juliaka centro'))[0], /Juliaca/);
    assert.deepEqual(await bo('Zzzzzz'), []);
    const sh = await call('POST', `/api/chats/${ch2.id}/datos-provincia`, { courier: 'shalom' });
    assert.equal(sh.ag_courier, 'shalom', 'sugiere las del courier elegido');
    const fb = await call('POST', `/api/chats/${ch2.id}/datos-provincia`, { courier: 'olva', olva: rb.revisar.ag_sug[0].id });
    assert.equal(fb.ok, true, JSON.stringify(fb));
    const pb = (await call('GET', `/api/pedidos/${np.pedido.id}`)).pedido;
    assert.equal(pb.courier, 'olva');
    assert.match(pb.sede, /Bagua Chica/);
    const r3 = await call('PUT', `/api/chats/${ch2.id}/labels/${prov.id}`);
    assert.equal(r3.pedido?.estado, 'validado', JSON.stringify(r3));
    assert.equal((await call('GET', `/api/pedidos/${np.pedido.id}`)).pedido.status, 'validado');
    await call('DELETE', `/api/pedidos/${np.pedido.id}`);
  });
  await step('✅ LIMA / ✅ PROVINCIA: la etiqueta tiene que ser la del formulario y cada prenda con talla y color', async () => {
    const me = await call('GET', '/api/me');
    const st = me.stores[0];
    const labels = (await call('GET', `/api/stores/${st.id}/labels`)).labels;
    const lima = labels.find((l) => /✅\s*LIMA/i.test(l.name));
    const prov = labels.find((l) => /✅\s*PROVINCIA/i.test(l.name));
    // Formulario de provincia (Shalom + DNI) → ✅ LIMA no se puede
    await inbound('51911111140', 'wamid.ZN1', 'Soy de Piura');
    const ch = await until(async () => (await call('GET', `/api/stores/${st.id}/chats?q=911111140`)).chats?.[0]);
    await call('POST', `/api/chats/${ch.id}/messages`, { text: 'Shalom: Piura Centro 🚚📦\n\n➡️ Nombre: Ana Ruiz Soto\n➡️ DNI: 41085811\n➡️ CEL: 949617811\n\nPedido: Pantalón formal ✨\n\n✅ Cantidad: 2\n✅ Talla: M\n✅ Color: Negro, Perla\n\nMonto total: S/139\nAdelanto: S/30\nMonto restante: S/109' });
    const z = await call('PUT', `/api/chats/${ch.id}/labels/${lima.id}`);
    assert.equal(z.status, 409, JSON.stringify(z));
    assert.equal(z.agendar?.tipo, 'zona');
    assert.equal(z.agendar?.es, 'provincia');
    assert.ok(!(await call('GET', `/api/stores/${st.id}/chats?q=911111140`)).chats[0].labels.includes(lima.id), 'no quedó la etiqueta');
    // Formulario de Lima → ✅ PROVINCIA no se puede
    await inbound('51911111141', 'wamid.ZN2', 'Soy de Los Olivos');
    const ch2 = await until(async () => (await call('GET', `/api/stores/${st.id}/chats?q=911111141`)).chats?.[0]);
    await call('POST', `/api/chats/${ch2.id}/messages`, { text: 'Envío para: Lima - Los Olivos 📦\n\n➡️ Nombre: Rosa\n➡️ CEL: 949617812\n➡️ Dirección: Av. Naranjal 123, Los Olivos\n\nPedido: Pantalón formal ✨\n\n✅ Cantidad: 3\n✅ Talla: M (Negro), S (Negro), M (Perla)\n✅ Color: Negro x2, Perla x1\n\nMonto total: S/175' });
    const z2 = await call('PUT', `/api/chats/${ch2.id}/labels/${prov.id}`);
    assert.equal(z2.agendar?.tipo, 'zona', JSON.stringify(z2));
    assert.equal(z2.agendar?.es, 'lima');
    // ✅ LIMA sí: cada prenda sale con su talla (la talla traía el color entre paréntesis)
    const ok = await call('PUT', `/api/chats/${ch2.id}/labels/${lima.id}`);
    assert.ok(ok.pedido?.id, JSON.stringify(ok));
    const it = (await call('GET', `/api/pedidos/${ok.pedido.id}`)).pedido.items.map((i) => `${i.cantidad} ${i.talla} ${i.color}`).sort();
    assert.deepEqual(it, ['1 M Negro', '1 M Perla', '1 S Negro']);
    await call('DELETE', `/api/pedidos/${ok.pedido.id}`);
    // (16 dic) Pedido de Shalom y DESPUÉS la clienta pasa a Lima (formulario nuevo): ✅ LIMA vale y el pedido pasa a Lima
    await inbound('51911111143', 'wamid.ZN4', 'Mejor a Lima');
    const ch4 = await until(async () => (await call('GET', `/api/stores/${st.id}/chats?q=911111143`)).chats?.[0]);
    const np4 = await call('POST', `/api/stores/${st.id}/pedidos`, { chat_id: ch4.id, modo: 'agencia', nombre: 'Sofia Trucios Flores', dni: '40726971', celular: '982039015', ciudad: 'Piura', sede: 'Piura Centro', items: [{ talla: 'M', color: 'Gris', cantidad: 2 }, { talla: 'S', color: 'Azul noche', cantidad: 1 }] });
    assert.equal(np4.pedido.status, 'por_pagar');
    await new Promise((r) => setTimeout(r, 30));
    await call('POST', `/api/chats/${ch4.id}/messages`, { text: 'Envío para: Lima - San Juan de Lurigancho 📦\n\n➡️ Nombre: Sofía Trucios Flores\n➡️ CEL: 982039015\n➡️ Dirección: Paradero 3 de Huáscar, San Juan de Lurigancho\n\nPedido: Pantalón formal ✨\n\n✅ Cantidad: 3\n✅ Talla: M (Gris), M (Azul noche), S (Azul noche)\n✅ Color: Gris, Azul noche, Azul noche\n\nMonto total: S/175' });
    const zp = await call('PUT', `/api/chats/${ch4.id}/labels/${prov.id}`);
    assert.equal(zp.agendar?.es, 'lima', JSON.stringify(zp));
    const ok4 = await call('PUT', `/api/chats/${ch4.id}/labels/${lima.id}`);
    assert.equal(ok4.pedido?.estado, 'confirmado', JSON.stringify(ok4));
    const o4 = (await call('GET', `/api/pedidos/${np4.pedido.id}`)).pedido;
    assert.equal(o4.modo, 'lima');
    assert.equal(o4.status, 'confirmado');
    assert.ok(/lurigancho/i.test(o4.distrito || ''), JSON.stringify(o4));
    assert.ok(!o4.sede);
    assert.equal(o4.adelanto, 0);
    await call('DELETE', `/api/pedidos/${o4.id}`);
    // (24 dic, caso Geraldinne) Formulario de Lima y DESPUÉS el pedido quedó guardado como agencia: ✅ LIMA vale de frente
    const casoLima = async (cel, extra) => {
      await inbound(`51${cel}`, `wamid.GE${cel}`, 'Sí');
      const cc = await until(async () => (await call('GET', `/api/stores/${st.id}/chats?q=${cel}`)).chats?.[0]);
      await call('POST', `/api/chats/${cc.id}/messages`, { text: `Envío para: Lima - San Miguel 📦\n\n➡️ Nombre: Geraldinne\n➡️ CEL: ${cel}\n➡️ Dirección: Jr. Prolongación Cusco 660, San Miguel\n\nPedido: Short Jean Stretch ✨\n\n✅ Cantidad: 1\n✅ Talla: M\n✅ Color: Negro\n\nMonto total: S/89` });
      await new Promise((r) => setTimeout(r, 30));
      const np = await call('POST', `/api/stores/${st.id}/pedidos`, { chat_id: cc.id, modo: 'agencia', nombre: 'Geraldinne', celular: cel, ciudad: 'San Miguel', items: [{ talla: 'M', color: 'Negro', cantidad: 1 }], ...extra });
      return { cc, id: np.pedido.id };
    };
    const g1 = await casoLima('911111144', {});
    assert.equal((await call('PUT', `/api/chats/${g1.cc.id}/labels/${prov.id}`)).agendar?.es, 'lima');
    const gk = await call('PUT', `/api/chats/${g1.cc.id}/labels/${lima.id}`);
    assert.equal(gk.pedido?.estado, 'confirmado', JSON.stringify(gk));
    const go = (await call('GET', `/api/pedidos/${g1.id}`)).pedido;
    assert.deepEqual([go.modo, go.status, go.distrito, go.adelanto, go.sede || ''], ['lima', 'confirmado', 'San Miguel', 0, '']);
    assert.match(go.direccion, /Cusco 660/);
    await call('DELETE', `/api/pedidos/${g1.id}`);
    // Con agencia y DNI en el pedido hay duda: pregunta, y «Es de Lima» lo agenda en Lima
    const g2 = await casoLima('911111145', { sede: 'Piura Centro', dni: '41085812' });
    const gz = await call('PUT', `/api/chats/${g2.cc.id}/labels/${lima.id}`);
    assert.deepEqual([gz.agendar?.es, gz.agendar?.puede_lima], ['provincia', true], JSON.stringify(gz));
    const gf = await call('PUT', `/api/chats/${g2.cc.id}/labels/${lima.id}?es=lima`);
    assert.equal(gf.pedido?.estado, 'confirmado', JSON.stringify(gf));
    const go2 = (await call('GET', `/api/pedidos/${g2.id}`)).pedido;
    assert.deepEqual([go2.modo, go2.sede || ''], ['lima', '']);
    await call('DELETE', `/api/pedidos/${g2.id}`);
    // «Lima - Huacho» no es del motorizado: sigue siendo de provincia
    const { esFormLima } = await import('../src/orders.js');
    assert.equal(esFormLima('Envío para: Lima - Huacho 📦', {}), false);
    assert.equal(esFormLima('Envío para: Lima - San Miguel 📦\nAdelanto: S/30', {}), true);
    assert.equal(esFormLima('Envío para: Lima - San Miguel\n➡️ DNI: 41085812', {}), false);
    // Formulario con tallas que no cuadran → ventanita de prendas; se completa a mano y recién se agenda
    await inbound('51911111142', 'wamid.ZN3', 'Soy de Surco');
    const ch3 = await until(async () => (await call('GET', `/api/stores/${st.id}/chats?q=911111142`)).chats?.[0]);
    await call('POST', `/api/chats/${ch3.id}/messages`, { text: 'Envío para: Lima - Surco 📦\n\n➡️ Nombre: Lu\n➡️ CEL: 949617813\n➡️ Dirección: Jr. Lima 1, Surco\n\nPedido: Pantalón formal ✨\n\n✅ Cantidad: 3\n✅ Talla: S y M\n✅ Color: Negro, Azul noche (S, L)\n\nMonto total: S/175' });
    const p0 = await call('PUT', `/api/chats/${ch3.id}/labels/${lima.id}`);
    assert.equal(p0.agendar?.tipo, 'prendas', JSON.stringify(p0));
    assert.ok(p0.agendar.falta.length && p0.agendar.form);
    assert.ok(!p0.agendar.items.some((i) => /\)/.test(i.color)), 'no sale un color «L)»');
    const bad = await call('POST', `/api/chats/${ch3.id}/prendas`, { items: [{ talla: 'S', color: '', cantidad: 1 }] });
    assert.equal(bad.status, 400);
    const sv = await call('POST', `/api/chats/${ch3.id}/prendas`, { items: [{ talla: 'S', color: 'Negro', cantidad: 1 }, { talla: 'S', color: 'Azul noche', cantidad: 1 }, { talla: 'L', color: 'Azul noche', cantidad: 1 }] });
    assert.equal(sv.ok, true, JSON.stringify(sv));
    const ok3 = await call('PUT', `/api/chats/${ch3.id}/labels/${lima.id}`);
    const o3 = (await call('GET', `/api/pedidos/${ok3.pedido.id}`)).pedido;
    assert.deepEqual(o3.items.map((i) => `${i.cantidad} ${i.talla} ${i.color}`).sort(), ['1 L Azul noche', '1 S Azul noche', '1 S Negro']);
    assert.equal(o3.total, 175);
    // Lo completado a mano ya no queda en el chat (no se usa en otra compra)
    await call('DELETE', `/api/pedidos/${o3.id}`);
  });
  await step('talla con su número de jean «S (28)»: del chat al pedido, formulario, código de empaque y etiqueta', async () => {
    const { numerosDeJean, ponerCintura } = await import('../src/cintura.js');
    const { itemsFromVars, varsFromForm, formText } = await import('../src/orders.js');
    for (const [txt, ns] of [['28', [28]], ['S 28', [28]], ['Soy talla 30 de jean', [30]], ['uso 28 o 30', [28, 30]], ['30/32', [30, 32]], ['Quiero una S, soy 28', [28]],
      ['tengo 28 años', []], ['Mz 28 lt 30', []], ['jean a 34 soles', []], ['Para el 28', []], ['Av. Uso 30', [30]], ['soy de la av Perú 30', []], ['987654328', []], ['Talla S', []], ['peso 30 kilos', []]]) assert.deepEqual(numerosDeJean(txt), ns, txt);
    const de = (n) => (n <= 30 ? 'S' : n <= 33 ? 'M' : 'L');
    const c = (its, tx) => ponerCintura(its.map((talla) => ({ talla })), tx, de).map((i) => i.cintura || '');
    assert.deepEqual(c(['S'], ['quiero talla S', '28']), ['28']);
    assert.deepEqual(c(['S'], ['mejor 30', '28']), ['30'], 'manda lo último que dijo');
    assert.deepEqual(c(['M'], ['30']), ['30'], 'en el límite vale la que eligió');
    assert.deepEqual(c(['L'], ['28']), [''], 'no cuadra: no se adivina');
    assert.deepEqual(c(['S', 'L'], ['34', '28']), ['28', '34']);
    const f = 'Envío para: Lima - Surco\n\nPedido: Short Jean ✨\n\n✅ Cantidad: 2\n✅ Talla: 1 S (28) y 1 L (34)\n✅ Color: S (28): Negro · L (34): Celeste\n\nMonto total: S/119';
    const its = itemsFromVars(varsFromForm(f), { producto: 'X' }, ['Negro', 'Celeste']);
    assert.deepEqual(its.map((i) => [i.talla, i.cintura, i.color, i.cantidad]), [['S', '28', 'Negro', 1], ['L', '34', 'Celeste', 1]]);
    const otra = itemsFromVars(varsFromForm(formText({ items: its, modo: 'lima', total: 119 }, { producto: 'X' })), { producto: 'X' }, ['Negro', 'Celeste']);
    assert.deepEqual(otra, its, 'el formulario copiado se vuelve a leer igual');
    // De punta a punta: dijo 28 arriba, el formulario dice S
    const st = (await call('GET', '/api/me')).stores[0];
    const lima = (await call('GET', `/api/stores/${st.id}/labels`)).labels.find((l) => /✅\s*LIMA/i.test(l.name));
    await inbound('51911111146', 'wamid.CI1', 'Soy talla 28');
    const ch = await until(async () => (await call('GET', `/api/stores/${st.id}/chats?q=911111146`)).chats?.[0]);
    await call('POST', `/api/chats/${ch.id}/messages`, { text: 'Envío para: Lima - Surco 📦\n\n➡️ Nombre: Eva\n➡️ CEL: 911111146\n➡️ Dirección: Jr. Uno 1, Surco\n\nPedido: Pantalón formal ✨\n\n✅ Cantidad: 1\n✅ Talla: S\n✅ Color: Negro\n\nMonto total: S/89' });
    const ok = await call('PUT', `/api/chats/${ch.id}/labels/${lima.id}`);
    assert.ok(ok.pedido?.id, JSON.stringify(ok));
    const o = (await call('GET', `/api/pedidos/${ok.pedido.id}`)).pedido;
    assert.deepEqual([o.items[0].talla, o.items[0].cintura], ['S', '28']);
    const tx = (await call('GET', `/api/chats/${ch.id}/formulario`)).texto;
    assert.match(tx, /Talla: S \(28\)/);
    assert.match(tx, /empaque: .*S \(28\) Neg/);
    const et = await call('POST', '/api/despacho/etiquetas', { pedidos: [{ order_id: o.id, store_id: st.id }] });
    assert.match(JSON.stringify(et), /"talla":"S \(28\)"/);
    // Corregido a mano en el editor: manda ese; borrado = no se vuelve a buscar
    await call('PATCH', `/api/pedidos/${o.id}`, { items: [{ ...o.items[0], cintura: '30' }] });
    assert.equal((await call('GET', `/api/pedidos/${o.id}`)).pedido.items[0].cintura, '30');
    await call('PATCH', `/api/pedidos/${o.id}`, { items: [{ ...o.items[0], cintura: '' }] });
    assert.match(JSON.stringify(await call('POST', '/api/despacho/etiquetas', { pedidos: [{ order_id: o.id, store_id: st.id }] })), /"talla":"S"/);
    await call('DELETE', `/api/pedidos/${o.id}`);
  });
  await step('validación de pagos: captura + pago de la app del celular → confirmar crea el pedido agendado', async () => {
    const me = await call('GET', '/api/me');
    const st = me.stores[0];
    await inbound('51911111132', 'wamid.PG1', 'Soy de Piura');
    const ch = await until(async () => (await call('GET', `/api/stores/${st.id}/chats?q=911111132`)).chats?.[0]);
    const form = 'Shalom: 🚚📦\n\n➡️ Nombre: Ana Ruiz Soto\n➡️ DNI: 41085895\n➡️ CEL: 949617858\n➡️ Sede: Puno Centro\n\nPedido: Leggins Cargo ✨\n\n✅ Cantidad: 3\n✅ Talla: M\n✅ Color: Negro, Beige, Azul noche\n\nMonto total: S/209\nAdelanto: S/30\nMonto restante: S/179';
    await call('POST', `/api/chats/${ch.id}/messages`, { text: form });
    let r = await call('GET', `/api/stores/${st.id}/pagos`);
    assert.ok(!r.pendientes.some((p) => p.chat_id === ch.id), 'sin captura no hay nada que validar');
    await hook(md({ contacts: [{ profile: { name: 'Ana Ruiz' }, wa_id: '51911111132' }], messages: [{ from: '51911111132', id: 'wamid.PG2', timestamp: ts(), type: 'image', image: { id: 'MEDIA_IMG1', mime_type: 'image/jpeg' } }] }));
    const p = await until(async () => (await call('GET', `/api/stores/${st.id}/pagos`)).pendientes.find((x) => x.chat_id === ch.id));
    assert.ok(p.captura?.id, JSON.stringify(p));
    // 📌 Nombre completo + DNI + captura → arriba hasta que alguien abre el chat
    let rowL = await until(async () => {
      const x = (await call('GET', `/api/stores/${st.id}/chats?q=911111132`)).chats[0];
      return x.listo_at > (x.pin_visto || 0) && x;
    });
    assert.ok(rowL, 'la captura con todos los datos lo sube');
    await call('POST', `/api/chats/${ch.id}/read`);
    rowL = (await call('GET', `/api/stores/${st.id}/chats?q=911111132`)).chats[0];
    assert.ok(rowL.pin_visto >= rowL.listo_at, 'abrirlo lo baja');
    const { marcarListo } = await import('../src/bot.js');
    assert.equal(typeof marcarListo, 'function');
    assert.equal(p.esperado.adelanto, 30);
    assert.equal(p.esperado.total, 209);
    assert.equal(p.zona, 'provincia');
    // La app del celular manda la notificación de Yape
    const app = await call('POST', `/api/stores/${st.id}/pagos-app`, {});
    const url = app.url.replace(/^https?:\/\/[^/]+/, BASE);
    assert.equal((await fetch(url.replace(/\/[^/]+$/, '/malo'), { method: 'POST', body: 'x' })).status, 404, 'enlace con clave mala');
    const pr = await (await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ texto: 'Yape! Ana Ruiz te envió un pago por S/ 30. El cód. de seguridad es: 123' }) })).json();
    assert.equal(pr.monto, 30);
    assert.equal(pr.nombre, 'Ana Ruiz');
    const dup = await (await fetch(url, { method: 'POST', body: 'Yape! Ana Ruiz te envió un pago por S/ 30. El cód. de seguridad es: 123' })).json();
    assert.equal(dup.repetido, true, 'la misma notificación no se guarda dos veces');
    r = await call('GET', `/api/stores/${st.id}/pagos`);
    const p2 = r.pendientes.find((x) => x.chat_id === ch.id);
    assert.equal(p2.sugerido?.monto, 30, JSON.stringify(p2));
    assert.equal(p2.sugerido.nombre_ok, true);
    assert.equal(r.app.on, true);
    // Confirmar: se crea el pedido ya validado, con el adelanto, y el chat queda ✅ PROVINCIA
    const ok = await call('POST', `/api/chats/${ch.id}/pago`, { accion: 'ok', msg_id: p2.captura.id, monto: 30, pago_id: p2.sugerido.id });
    assert.equal(ok.status, 200, JSON.stringify(ok));
    const o = (await call('GET', `/api/pedidos/${ok.pedido.id}`)).pedido;
    assert.equal(o.status, 'validado');
    assert.equal(o.adelanto, 30);
    const labels = (await call('GET', `/api/stores/${st.id}/labels`)).labels;
    const row = (await call('GET', `/api/stores/${st.id}/chats?q=911111132`)).chats[0];
    assert.ok(row.labels.includes(labels.find((l) => /✅\s*PROVINCIA/.test(l.name)).id));
    r = await call('GET', `/api/stores/${st.id}/pagos?tab=ok`);
    assert.ok(!r.pendientes.some((x) => x.chat_id === ch.id));
    const mk = r.marcas.find((x) => x.chat_id === ch.id);
    assert.equal(mk.monto, 30);
    assert.equal(r.pagos.find((x) => x.monto === 30).chat_id, ch.id, 'el pago de la app quedó cruzado');
    assert.equal((await call('POST', `/api/chats/${ch.id}/pago`, { accion: 'ok', msg_id: p2.captura.id })).status, 409, 'no se valida dos veces');
    // No se duplica el pedido a mano si el chat ya tiene uno en curso (salvo que sea otra compra)
    const dupP = await call('POST', `/api/stores/${st.id}/pedidos`, { chat_id: ch.id, modo: 'agencia', nombre: 'Ana Ruiz', items: [{ talla: 'M', color: 'Negro', cantidad: 1 }] });
    assert.equal(dupP.status, 409, JSON.stringify(dupP));
    assert.equal(dupP.abierto.id, ok.pedido.id);
    const otra = await call('POST', `/api/stores/${st.id}/pedidos`, { chat_id: ch.id, modo: 'agencia', nombre: 'Ana Ruiz', items: [{ talla: 'M', color: 'Negro', cantidad: 1 }], forzar: true });
    assert.equal(otra.status, 200);
    await call('DELETE', `/api/pedidos/${otra.pedido.id}`);
    // Deshacer vuelve a «Por validar»: provincia ya agendada (✅) sigue pidiendo ver que el adelanto llegó (9 dic)
    await call('DELETE', `/api/pago-marks/${mk.id}`);
    r = await call('GET', `/api/stores/${st.id}/pagos`);
    const back = r.pendientes.find((x) => x.chat_id === ch.id);
    assert.equal(back?.agendado, true, 'agendada por el equipo pero sin confirmar el pago → Por validar');
    r = await call('GET', `/api/stores/${st.id}/pagos?tab=ok`);
    assert.ok(!r.marcas.some((x) => x.chat_id === ch.id), 'ya no sale como «agendado por tu equipo»');
    assert.equal(r.pagos.find((x) => x.monto === 30).chat_id, null);
    const ok2 = await call('POST', `/api/chats/${ch.id}/pago`, { accion: 'ok', msg_id: back.captura.id, monto: 30 });
    assert.equal(ok2.pedido.ya, true, 'el pedido ya estaba agendado: no se vuelve a mandar el mensaje');
    r = await call('GET', `/api/stores/${st.id}/pagos`);
    assert.ok(!r.pendientes.some((x) => x.chat_id === ch.id));
    await call('DELETE', `/api/pedidos/${o.id}`);
    const { parsePago } = await import('../src/api-pagos.js');
    assert.deepEqual(parsePago('Te plinearon S/ 30.00, Ana Ruiz'), { monto: 30, nombre: 'Ana Ruiz' });
    assert.deepEqual(parsePago('Recibiste S/ 1,234.50 de Rosa Quispe'), { monto: 1234.5, nombre: 'Rosa Quispe' });
  });
  await step('yapes: pagó menos → se le dice cuánto falta · Yape repetido → 🆘 y Pagos no deja confirmar · botón del adelanto', async () => {
    const me = await call('GET', '/api/me');
    const st = me.stores[0];
    const form = (n) => `Shalom: Piura Centro 🚚📦\n\n➡️ Nombre: ${n}\n➡️ DNI: 41085811\n➡️ CEL: 949617811\n\nPedido: Leggins Cargo ✨\n\n✅ Cantidad: 2\n✅ Talla: M\n✅ Color: Negro, Beige\n\nMonto total: S/149\nAdelanto: S/74.50\nMonto restante: S/74.50`;
    const img = (wa, id, media) => hook(md({ contacts: [{ profile: { name: 'Yape ' + wa.slice(-3) }, wa_id: wa }], messages: [{ from: wa, id, timestamp: ts(), type: 'image', image: { id: media, mime_type: 'image/jpeg' } }] }));
    const A = '51911111140', B = '51911111141';
    const toA = () => calls.filter((x) => x.path === `${PHONE_ID}/messages` && x.body.to === A);
    await inbound(A, 'wamid.YA1', 'Soy de Piura');
    const ca = await until(async () => (await call('GET', `/api/stores/${st.id}/chats?q=911111140`)).chats?.[0]);
    await call('POST', `/api/chats/${ca.id}/messages`, { text: form('Rosa Paz Lima') });
    // Manda S/10 → el bot le dice cuánto falta
    await img(A, 'wamid.YA2', 'MEDIA_YAPE10_OPAA12345678');
    const falta = await until(async () => toA().find((x) => /te faltan/.test(x.body.text?.body || '')));
    assert.match(falta.body.text.body, /Recibimos tu pago de S\/10/);
    assert.match(falta.body.text.body, /adelanto es \*S\/74\.50\*: te faltan \*S\/64\.50\*/);
    const pa = await until(async () => (await call('GET', `/api/stores/${st.id}/pagos`)).pendientes.find((x) => x.chat_id === ca.id && x.captura?.pago?.monto));
    assert.equal(pa.captura.pago.monto, 10);
    assert.equal(pa.captura.pago.op, 'OPAA12345678');
    // Completa con S/64.50 → ya no se le pide nada más
    const n1 = toA().length;
    await img(A, 'wamid.YA3', 'MEDIA_YAPE64.5_OPBB76543210');
    await until(async () => (await call('GET', `/api/stores/${st.id}/pagos`)).pendientes.find((x) => x.chat_id === ca.id && x.captura?.pago?.op === 'OPBB76543210'));
    await new Promise((r) => setTimeout(r, 400));
    assert.ok(!toA().slice(n1).some((x) => /te faltan/.test(x.body.text?.body || '')), 'con todo pagado no se le pide más');
    // Otra clienta manda el MISMO Yape (mismo número de operación) → 🆘 Yape repetido, sin decirle nada
    await inbound(B, 'wamid.YB1', 'Soy de Piura');
    const cb = await until(async () => (await call('GET', `/api/stores/${st.id}/chats?q=911111141`)).chats?.[0]);
    await call('POST', `/api/chats/${cb.id}/messages`, { text: form('Juana Ríos Vera') });
    const nB = calls.filter((x) => x.path === `${PHONE_ID}/messages` && x.body.to === B).length;
    await img(B, 'wamid.YB2', 'MEDIA_YAPE74.5_OPAA12345678');
    const rs = await until(async () => (await call('GET', `/api/stores/${st.id}/chats?filter=resolver`)).chats.find((x) => x.id === cb.id));
    assert.equal(rs.resolver_motivo, 'yape_dup', JSON.stringify(rs));
    assert.match(rs.resolver_txt || '', /Yape 140|Rosa/);
    assert.equal(calls.filter((x) => x.path === `${PHONE_ID}/messages` && x.body.to === B).length, nB, 'a la clienta no se le dice nada');
    const pb = await until(async () => (await call('GET', `/api/stores/${st.id}/pagos`)).pendientes.find((x) => x.chat_id === cb.id));
    assert.ok(pb.captura.pago?.dup, JSON.stringify(pb));
    const no = await call('POST', `/api/chats/${cb.id}/pago`, { accion: 'ok', msg_id: pb.captura.id, monto: 74.5 });
    assert.equal(no.status, 409);
    assert.ok(no.dup && /ya se usó/.test(no.error || no.message || ''), JSON.stringify(no));
    // 💸 Botón del adelanto: sin pedido queda guardado y el formulario lo usa
    const f0 = await call('GET', `/api/chats/${ca.id}/formulario`);
    assert.equal(f0.modo, 'agencia', JSON.stringify(f0));
    assert.ok(f0.total > 0);
    const ad = await call('POST', `/api/chats/${ca.id}/adelanto`, { monto: 50 });
    assert.ok(ad.ok && ad.adelanto === 50 && !ad.pedido, JSON.stringify(ad));
    const f1 = await call('GET', `/api/chats/${ca.id}/formulario`);
    assert.equal(f1.adelanto, 50, JSON.stringify(f1));
    assert.match(f1.texto, /Adelanto: S\/50/);
  });
  await step('ortografía: lo que escribe el equipo sale con mayúscula y tildes, sin cambiar palabras', async () => {
    const me = await call('GET', '/api/me');
    const st = me.stores[0];
    const ch = (await call('GET', `/api/stores/${st.id}/chats`)).chats[0];
    await hook(md({ contacts: [{ wa_id: ch.wa_id, profile: { name: 'x' } }], messages: [{ from: ch.wa_id, id: 'wamid.orto' + Date.now(), timestamp: ts(), type: 'text', text: { body: 'hola' } }] }));
    let r = await call('POST', `/api/chats/${ch.id}/messages`, { text: 'hola amiga, esta listo tu pedido' });
    assert.equal(r.message.body, 'Hola amiga, está listo tu pedido');
    r = await call('POST', `/api/chats/${ch.id}/messages`, { text: 'esto cambia palabra' });
    assert.equal(r.message.body, 'esto cambia palabra', 'si la IA cambia palabras se manda tal cual');
    r = await call('POST', `/api/chats/${ch.id}/messages`, { text: 'mira https://porte.pe/x' });
    assert.equal(r.message.body, 'mira https://porte.pe/x', 'los enlaces no se tocan');
    await call('PATCH', `/api/stores/${st.id}`, { autocorrect: false });
    r = await call('POST', `/api/chats/${ch.id}/messages`, { text: 'hola amiga, esta listo' });
    assert.equal(r.message.body, 'hola amiga, esta listo', 'apagado: tal cual');
    await call('PATCH', `/api/stores/${st.id}`, { autocorrect: true });
    // ✨ Ponerle emojis al mensaje (no lo manda; los números no cambian)
    const ca = await call('POST', `/api/chats/${ch.id}/calido`, { text: 'tu pedido de S/139 llega mañana' });
    assert.match(ca.text, /S\/139/);
    assert.match(ca.text, /😍/);
    assert.equal((await call('POST', `/api/chats/${ch.id}/calido`, { text: 'cambia número 139' })).status, 400, 'si cambia un número no se usa');
    assert.equal((await call('POST', `/api/chats/${ch.id}/calido`, { text: '' })).status, 400);
    // Nota de voz grabada en la app: sale como nota de voz (voice: true), no como archivo
    const fd = new FormData();
    fd.append('file', new Blob([Buffer.from('OggS fake')], { type: 'audio/ogg' }), 'nota-de-voz.ogg');
    const n0 = calls.length;
    const au = await call('POST', `/api/chats/${ch.id}/media`, undefined, { form: fd });
    assert.equal(au.message.type, 'audio');
    const sent = calls.slice(n0).find((x) => x.body?.type === 'audio');
    assert.equal(sent?.body?.audio?.voice, true, 'voice: true');
  });
  await step('respuestas rápidas, stickers y plantillas', async () => {
    const expectErr = async (p, re) => {
      const r = await p;
      assert.ok(r.status >= 400 && re.test(r.error || ''), `esperaba error ${re}: ${JSON.stringify(r).slice(0, 200)}`);
    };
    const me = await call('GET', '/api/me');
    const st = me.stores[0];
    const ch = (await call('GET', `/api/stores/${st.id}/chats`)).chats[0];
    await hook(md({ contacts: [{ wa_id: ch.wa_id, profile: { name: 'x' } }], messages: [{ from: ch.wa_id, id: 'wamid.qr' + Date.now(), timestamp: ts(), type: 'text', text: { body: 'hola' } }] }));
    // Crear: texto + 2 fotos
    let fd = new FormData();
    fd.append('atajo', '/precios');
    fd.append('texto', 'Estas son las promos 🔥');
    fd.append('files', new Blob([IMG], { type: 'image/jpeg' }), 'a.jpg');
    fd.append('files', new Blob([IMG], { type: 'image/jpeg' }), 'b.jpg');
    let r = await call('POST', `/api/stores/${st.id}/rapidas`, undefined, { form: fd });
    const q = r.rapida;
    assert.equal(q.atajo, 'precios', 'sin la barra');
    assert.equal(q.media.length, 2);
    assert.ok(!('key' in q.media[0]), 'no muestra la ruta interna');
    await expectErr(call('POST', `/api/stores/${st.id}/rapidas`, { atajo: 'Precios', texto: 'x' }), /Ya existe/);
    r = await call('POST', `/api/stores/${st.id}/rapidas`, { atajo: 'cuentas', texto: 'Yape a nombre de la tienda' });
    // Editar: quitar la 1a foto y dejar solo la 2a
    fd = new FormData();
    fd.append('atajo', 'precios');
    fd.append('texto', 'Promos de hoy');
    fd.append('keep', JSON.stringify([q.media[1].id]));
    r = await call('PUT', `/api/rapidas/${q.id}`, undefined, { form: fd });
    assert.equal(r.rapida.media.length, 1);
    assert.equal(r.rapida.media[0].id, q.media[1].id);
    let list = (await call('GET', `/api/stores/${st.id}/rapidas`)).rapidas;
    assert.deepEqual(list.map((x) => x.atajo), ['precios', 'cuentas']);
    await call('POST', `/api/stores/${st.id}/rapidas/orden`, { ids: [list[1].id, list[0].id] });
    list = (await call('GET', `/api/stores/${st.id}/rapidas`)).rapidas;
    assert.deepEqual(list.map((x) => x.atajo), ['cuentas', 'precios']);
    // Usar en el chat: 1 foto + texto → una sola burbuja con pie de foto
    let n0 = calls.length;
    r = await call('POST', `/api/chats/${ch.id}/rapida`, { id: q.id, texto: 'Hola María, promos de hoy' });
    assert.equal(r.messages.length, 1);
    assert.equal(r.messages[0].type, 'image');
    assert.equal(r.messages[0].body, 'Hola María, promos de hoy');
    const sent = calls.slice(n0).find((x) => x.body?.type === 'image');
    assert.equal(sent?.body?.image?.caption, 'Hola María, promos de hoy');
    // Borrar la respuesta no borra la foto del chat
    await call('DELETE', `/api/rapidas/${q.id}`);
    const pic = await fetch(BASE + `/api/media/${r.messages[0].id}`, { headers: { cookie } });
    assert.equal(pic.status, 200, 'la foto del chat sigue');
    // Stickers: subir un WEBP y mandarlo
    const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.from([30, 0, 0, 0]), Buffer.from('WEBPVP8 '), Buffer.alloc(22, 1)]);
    fd = new FormData();
    fd.append('file', new Blob([webp], { type: 'image/webp' }), 's.webp');
    r = await call('POST', `/api/stores/${st.id}/stickers`, undefined, { form: fd });
    assert.equal(r.sticker.animated, 0);
    fd = new FormData();
    fd.append('file', new Blob([IMG], { type: 'image/webp' }), 'no.webp');
    await expectErr(call('POST', `/api/stores/${st.id}/stickers`, undefined, { form: fd }), /WEBP/);
    n0 = calls.length;
    const sm = await call('POST', `/api/chats/${ch.id}/sticker`, { sticker_id: r.sticker.id });
    assert.equal(sm.message.type, 'sticker');
    assert.ok(calls.slice(n0).some((x) => x.body?.type === 'sticker' && x.body.sticker?.id), 'se mandó como sticker');
    // Guardar el sticker que llegó en el chat
    const saved = await call('POST', `/api/stores/${st.id}/stickers`, { message_id: sm.message.id });
    assert.ok(saved.sticker.id);
    assert.equal((await call('GET', `/api/stores/${st.id}/stickers`)).stickers.length, 2);
    // Plantillas: listar, crear con foto, mandar y borrar
    r = await call('GET', `/api/stores/${st.id}/plantillas`);
    assert.ok(r.conectado);
    const tp = r.plantillas.find((x) => x.name === 'reactivar_clientas');
    assert.deepEqual(tp.vars, [1, 2]);
    assert.equal(tp.header.format, 'IMAGE');
    fd = new FormData();
    fd.append('name', 'Volvió tu color');
    fd.append('category', 'MARKETING');
    fd.append('body', '{{1}} volvió');
    await expectErr(call('POST', `/api/stores/${st.id}/plantillas`, undefined, { form: fd }), /empiece o termine/);
    fd.set('body', 'Hola {{1}}, volvió tu color favorito.');
    fd.append('examples', JSON.stringify(['María']));
    fd.append('header', 'IMAGE');
    fd.append('file', new Blob([IMG], { type: 'image/jpeg' }), 'p.jpg');
    fd.append('buttons', JSON.stringify([{ type: 'QUICK_REPLY', text: 'Sí, quiero' }, { type: 'URL', text: 'Ver', url: 'https://porte.pe' }]));
    n0 = calls.length;
    r = await call('POST', `/api/stores/${st.id}/plantillas`, undefined, { form: fd });
    assert.equal(r.name, 'volvio_tu_color');
    const cr = calls.slice(n0).find((x) => x.method === 'POST' && x.path === `${WABA_ID}/message_templates`);
    assert.equal(cr.body.components[0].example.header_handle[0], 'HANDLE1');
    assert.deepEqual(cr.body.components.find((x) => x.type === 'BODY').example.body_text, [['María']]);
    assert.equal(cr.body.components.find((x) => x.type === 'BUTTONS').buttons[1].url, 'https://porte.pe');
    await expectErr(call('POST', `/api/chats/${ch.id}/plantilla`, { name: 'reactivar_clientas', params: ['María'] }), /Llena todos/);
    await expectErr(call('POST', `/api/chats/${ch.id}/plantilla`, { name: 'reactivar_clientas', params: ['María', 'vino'] }), /elige la foto/);
    fd = new FormData();
    fd.append('data', JSON.stringify({ name: 'reactivar_clientas', language: 'es', params: ['María', 'vino'] }));
    fd.append('file', new Blob([IMG], { type: 'image/jpeg' }), 'f.jpg');
    n0 = calls.length;
    r = await call('POST', `/api/chats/${ch.id}/plantilla`, undefined, { form: fd });
    assert.equal(r.message.status, 'sent');
    assert.equal(r.message.type, 'image');
    assert.ok(r.message.body.includes('Hola María 👋 volvió el color vino'));
    const tm = calls.slice(n0).find((x) => x.body?.type === 'template');
    assert.equal(tm.body.template.name, 'reactivar_clientas');
    assert.equal(tm.body.template.components[0].parameters[0].image.id.startsWith('up_media_'), true);
    assert.deepEqual(tm.body.template.components[1].parameters.map((x) => x.text), ['María', 'vino']);
    await expectErr(call('POST', `/api/chats/${ch.id}/plantilla`, { name: 'en_revision' }), /no está aprobada/);
    await call('DELETE', `/api/stores/${st.id}/plantillas/volvio_tu_color`);
  });
  await step('celular (9 dígitos, empieza con 9) vs DNI (8) vs carnet de extranjería (12)', async () => {
    const { fixIds } = await import('../src/bot.js');
    assert.deepEqual(fixIds({ celular: '73559594' }, 'Jordan Suyon 73559594'), { dni: '73559594' });
    assert.deepEqual(fixIds({ dni: '987654321' }, ''), { celular: '987654321' });
    assert.deepEqual(fixIds({}, 'Yelitza Mora 001234567 987654321'), { celular: '987654321', dni: '001234567' }, 'carnet de extranjería de 9 dígitos');
    assert.deepEqual(fixIds({}, 'JHORDAN SUYON\n73559594\n987 654 321'), { celular: '987654321', dni: '73559594' });
    assert.deepEqual(fixIds({}, 'ce 001234567890'), { dni: '001234567890' });
  });
  await step('saldo de la IA: pongo el saldo y se descuenta lo que gasta el sistema', async () => {
    let r = await call('PATCH', '/api/admin/ia-saldo', { provider: 'anthropic', saldo: '10.00' });
    assert.equal(r.proveedores.find((p) => p.id === 'anthropic').saldo, 10);
    const me = await call('GET', '/api/me');
    const st = me.stores[0];
    const ch = (await call('GET', `/api/stores/${st.id}/chats`)).chats[0];
    await call('POST', `/api/chats/${ch.id}/messages`, { text: 'hola amiga, esta listo tu pedido' });
    r = await call('GET', '/api/admin/ia-saldo');
    const a = r.proveedores.find((p) => p.id === 'anthropic');
    assert.ok(a.saldo < 10 && a.saldo > 9.99, String(a.saldo));
    assert.ok(me.ia_saldo, 'va en /api/me para el admin');
    assert.equal((await call('PATCH', '/api/admin/ia-saldo', { provider: 'anthropic', saldo: 'abc' })).status, 400);
  });
  await step('asistente de ropa y referencias del Panel', async () => {
    const { parseTallas, cleanAsistente, flowAsistente, assetsFor } = await import('../src/bot-template.js');
    const T = parseTallas('S · Jean 28-30\nM\nL · 34 a 36');
    assert.deepEqual(T.map((t) => t.value), ['S', 'M', 'L']);
    assert.ok(T[0].words.includes('29') && T[2].words.includes('35'));
    assert.deepEqual(parseTallas('S, M, L').map((t) => t.value), ['S', 'M', 'L']);
    assert.throws(() => cleanAsistente({ producto: 'Jogger', precios: { 1: 69 }, tallas: 'S', colores: '' }, 'ropa'), /colores/);
    const a = cleanAsistente({ producto: 'Jogger', precios: { 1: 69, 3: 159 }, tallas: 'S\nM', colores: 'Negro, Beige', lima: true, provincia: false }, 'ropa');
    const g = flowAsistente(a, 'ropa');
    assert.deepEqual(g.nodes.find((n) => n.type === 'recognize').options.map((o) => o.value), ['S', 'M']);
    assert.ok(!g.nodes.some((n) => n.id === 'yape_pendiente'), 'sin provincia no hay pago pendiente');
    assert.deepEqual(assetsFor('ropa', a).filter((x) => x.key.startsWith('colores-')).map((x) => x.key), ['colores-S', 'colores-M']);
    // Panel: subir un ejemplo y tomar los de una tienda
    const me = await call('GET', '/api/me');
    const st = me.stores[0];
    const fd = new FormData();
    fd.append('key', 'simple:precios');
    fd.append('file', new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])], { type: 'image/jpeg' }), 'ej.jpg');
    assert.equal((await call('POST', '/api/admin/referencias', undefined, { form: fd })).ok, true);
    let R = await call('GET', '/api/admin/referencias');
    assert.equal(R.keys.find((k) => k.key === 'simple:precios').mime, 'image/jpeg');
    const img = await call('GET', '/api/referencias/simple%3Aprecios', undefined, { raw: true });
    assert.equal(img.status, 200);
    assert.equal(img.headers.get('content-type'), 'image/jpeg');
    const cp = await call('POST', '/api/admin/referencias/copiar', { store_id: st.id });
    assert.ok(cp.copiadas >= 1, JSON.stringify(cp));
    R = await call('GET', '/api/admin/referencias');
    assert.ok(R.keys.find((k) => k.key === 'ropa:precios').mime, 'la foto de precios de Porte queda como ejemplo');
    assert.equal((await call('DELETE', '/api/admin/referencias/simple%3Aprecios')).ok, true);
    assert.equal((await call('GET', '/api/referencias/simple%3Aprecios')).status, 404);
    // «Ver como» del admin: el asistente en vista previa no guarda nada
    const before = await call('GET', `/api/stores/${st.id}/bot`);
    const pv = await call('POST', `/api/stores/${st.id}/asistente?preview=1`, { rubro: 'simple', producto: 'Parlante', precios: { 1: 99 } });
    assert.equal(pv.preview, true);
    assert.equal(pv.flow_id, null);
    assert.equal(pv.rubro, 'simple');
    assert.ok(pv.assets.some((x) => x.key === 'producto'));
    const after = await call('GET', `/api/stores/${st.id}/bot`);
    assert.equal(after.settings.ia_prompt, before.settings.ia_prompt, 'su prompt no cambia');
    assert.equal(after.flows.length, before.flows.length, 'no crea flujo');
    assert.equal((await call('GET', '/api/me')).stores[0].rubro, 'ropa', 'su tienda sigue siendo de ropa');
    // una tienda nueva de ropa nace con el asistente pendiente
    const ns = await call('POST', `/api/companies/${st.company_id}/stores`, { name: 'Prueba ropa', rubro: 'ropa' });
    const nst = ns.stores.find((x) => x.id === ns.store_id);
    assert.equal(nst.rubro, 'ropa');
    assert.equal(nst.setup, 1);
    assert.equal((await call('POST', `/api/companies/${st.company_id}/stores`, { name: 'Mal', rubro: 'zapatos' })).status, 400);
    // Admin: pasar el bot de una tienda a otra (vestidos → pantalón formal)
    const ver = await call('POST', '/api/admin/copiar-bot', { from: st.id, to: ns.store_id });
    assert.ok(ver.from.flows.length >= 1 && ver.to.flows.length === 0, JSON.stringify(ver.to.flows));
    const cpb = await call('POST', '/api/admin/copiar-bot', { from: st.id, to: ns.store_id, run: true, order_cfg: { producto: 'Pantalón formal', precios: { 1: 89 } } });
    assert.equal(cpb.ok, true);
    assert.equal(cpb.despues.flows.length, ver.from.flows.length);
    assert.ok(cpb.despues.flows.every((f) => !f.active), 'los flujos quedan apagados');
    assert.equal(cpb.despues.setup, 0);
    assert.equal(cpb.despues.order_cfg.producto, 'Pantalón formal');
    assert.equal(cpb.despues.ajustes.prompt_len, ver.from.ajustes.prompt_len, 'mismo prompt');
    assert.deepEqual(cpb.archivos, ver.from.assets.map((a) => a.key));
    assert.ok(cpb.despues.labels.some((l) => l.name === 'Talla M'));
    assert.equal((await call('POST', '/api/admin/copiar-bot', { from: st.id, to: st.id })).status, 400);
    // con prompt propio, flujo adaptado, solo algunos archivos y prendido
    const cp2 = await call('POST', '/api/admin/copiar-bot', { from: st.id, to: ns.store_id, run: true, ajustes: { ia_prompt: 'Vendes el Jumper Jean' }, keep: ['pay_yape'], graphs: [{ name: 'Ventas Jumper Jean' }], archivos: [], activar: true, archivos_lista: [['precios', 'Abordaje'], ['colores', 'Colores']] });
    assert.equal(cp2.despues.ajustes.prompt_len, 'Vendes el Jumper Jean'.length);
    assert.equal(cp2.despues.flows[0].name, 'Ventas Jumper Jean');
    assert.equal(cp2.despues.flows[0].active, 1);
    assert.equal(cp2.despues.ajustes.bot_on, 1);
    assert.equal(cp2.archivos.length, 0);
    assert.deepEqual((await call('GET', `/api/stores/${ns.store_id}/bot`)).template_assets.map((a) => a.key), ['precios', 'colores'], 'lista propia de archivos');
    const ba = await call('POST', '/api/admin/bot-ajustes', { store: ns.store_id, flow_id: cp2.flujos[0].id });
    assert.ok(ba.graph.nodes.length > 0);
    const ba2 = await call('POST', '/api/admin/bot-ajustes', { store: ns.store_id, ia_prompt: 'Jean stretch', flow_id: cp2.flujos[0].id, graph: ba.graph });
    assert.equal(ba2.resumen.ajustes.prompt_len, 'Jean stretch'.length);
    // Productos guardados: guardar el Jumper, armar otro producto y volver a activar el Jumper con todo
    await call('PATCH', `/api/stores/${ns.store_id}/pedidos-config`, { producto: 'Jumper Jean', precios: { 1: 89, 2: 129 } });
    const g1 = await call('POST', `/api/stores/${ns.store_id}/guardados`, { name: 'Jumper Jean' });
    assert.equal(g1.guardados.length, 1);
    assert.equal(g1.guardados[0].name, 'Jumper Jean');
    assert.equal(g1.guardados[0].flujos[0], 'Ventas Jumper Jean');
    await call('POST', '/api/admin/bot-ajustes', { store: ns.store_id, ia_prompt: 'Polo cuello mao', borrar_archivos: true });
    const conArch = await call('POST', '/api/admin/bot-ajustes', { store: ns.store_id, copiar_archivos: { from: st.id, keys: [ver.from.assets[0]?.key].filter(Boolean) } });
    assert.deepEqual(conArch.resumen.assets.map((x) => x.key), ver.from.assets.slice(0, 1).map((x) => x.key), 'copia archivos de otra tienda');
    await call('POST', '/api/admin/bot-ajustes', { store: ns.store_id, borrar_archivos: true });
    await call('PATCH', `/api/stores/${ns.store_id}/pedidos-config`, { producto: 'Polo Cuello Mao', precios: { 2: 79, 3: 99 } });
    const act = await call('POST', `/api/stores/${ns.store_id}/guardados/${g1.guardados[0].id}/activar`);
    assert.equal(act.activo, 'Jumper Jean', JSON.stringify(act));
    assert.equal(act.guardado.name, 'Polo Cuello Mao', 'el actual se guarda solo con el nombre de su producto');
    const desp = await call('POST', '/api/admin/bot-ajustes', { store: ns.store_id, ver_prompt: true });
    assert.equal(desp.ia_prompt, 'Jean stretch');
    const bres = (await call('POST', '/api/admin/bot-ajustes', { store: ns.store_id })).resumen;
    assert.equal(bres.order_cfg.producto, 'Jumper Jean');
    assert.equal(bres.flows[0].name, 'Ventas Jumper Jean');
    assert.equal(bres.flows[0].active, 1, 'el flujo vuelve como estaba');
    assert.deepEqual(act.guardados.map((x) => x.name), ['Polo Cuello Mao']);
    assert.equal((await call('DELETE', `/api/stores/${ns.store_id}/guardados/${act.guardados[0].id}`)).guardados.length, 0);
    await call('DELETE', `/api/stores/${ns.store_id}`).catch(() => {});
  });
  await step('alerta de saldo de Anthropic: se cae, avisa al admin y vuelve solo', async () => {
    let s = await call('POST', `/api/stores/${store.id}/sim/reset`, { flow_id: flowId });
    s = await call('POST', `/api/stores/${store.id}/sim/send`, { text: 'soy M' });
    iaSinSaldo = true;
    s = await call('POST', `/api/stores/${store.id}/sim/send`, { text: 'me gusta el negro' });
    let sy = await call('GET', '/api/sync');
    assert.ok(sy.ia?.caido, 'el admin ve que el bot se cayó: ' + JSON.stringify(sy.ia));
    assert.equal(sy.ia.saldo, 0);
    const mal = await call('POST', '/api/admin/ia-saldo/probar');
    assert.equal(mal.status, 400, 'sin recargar todavía dice que no hay saldo');
    iaSinSaldo = false;
    const ok = await call('POST', '/api/admin/ia-saldo/probar');
    assert.equal(ok.ok, true, JSON.stringify(ok));
    sy = await call('GET', '/api/sync');
    assert.ok(!sy.ia.caido && sy.ia.recargo, 'volvió: pide el saldo nuevo ' + JSON.stringify(sy.ia));
    await call('PATCH', '/api/admin/ia-saldo', { provider: 'anthropic', saldo: '1.50' });
    sy = await call('GET', '/api/sync');
    assert.ok(sy.ia.bajo && !sy.ia.recargo && sy.ia.saldo === 1.5, 'saldo bajo: ' + JSON.stringify(sy.ia));
    await call('PATCH', '/api/admin/ia-saldo', { provider: 'anthropic', saldo: '' });
  });
  await step('páginas para Meta', async () => {
    for (const p of ['/privacidad', '/eliminar-datos', '/terminos', '/planes']) assert.equal((await fetch(BASE + p)).status, 200);
    const planes = await (await fetch(BASE + '/planes')).text();
    assert.match(planes, /S\/25 al mes/);
    assert.match(planes, /12 meses/);
    assert.match(planes, /48 horas/);
    assert.match(planes, /Reembolsos/);
    const app = await fetch(BASE + '/invitacion/abc');
    assert.equal(app.status, 200, 'la app web carga en rutas propias');
  });
  // Para revisar pantallas con la base de prueba: SCRM_HOLD=/ruta/script.mjs npm test
  if (process.env.SCRM_HOLD) await (await import(process.env.SCRM_HOLD)).default({ BASE, cookie, call });
  console.log(`\nTodo bien: ${passed} pruebas pasaron.`);
} catch (e) {
  console.error('\nFALLÓ:', e.message, (e.stack || '').split('\n').find((l) => l.includes('e2e.mjs')));
  console.error(log.split('\n').filter((l) => /error|Error|✘/.test(l)).slice(-15).join('\n'));
  process.exitCode = 1;
} finally {
  try { process.kill(-wd.pid, 'SIGTERM'); } catch {}
  meta.close();
  fs.rmSync(persist, { recursive: true, force: true });
}
