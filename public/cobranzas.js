// Provincia (antes «Cobranzas», 7 dic 2026, pedido de Jordan): TODOS los WhatsApp juntos en un solo lugar, como una
// bandeja: las clientas de provincia agendadas (por enviar guía), con guía en camino, en agencia, que falta abonar y
// las que recogieron hace poco. Arriba las que mandaron su captura o piden la clave (🔑). Tocar una abre su chat.
import { expandirFotos } from './unzip.js';
import { elegirHtml, guardarElegidas, candidatas, misTiendasDe } from './mistiendas.js';
let H;
export function initCobranzas(ctx) {
  H = ctx;
}
const CB = { data: null, f: 'todo', tienda: 0, q: '', up: null, subiendo: false, sig: '', cg: null, modo: 'hacer', hf: 'clave', phdia: 0, ct: null, ctf: 'todo', ctday: '', ctr: 'desde', ctd: '2026-12-06', cth: '', pick: false, pd: null, pde: 'pendiente', pdN: 0 };
export function resetCobranzas() {}
// Firma de la lista: si no cambió nada, no se redibuja (así no salta la pantalla)
const firma = (d) => d.lista.map((x) => `${x.id}.${x.status}.${x.unread}.${x.last_msg_at}.${x.pide_clave ? 1 : 0}${x.clave_pagado ? 1 : 0}${x.clave_dada ? 1 : 0}.${x.guia_codigo || ''}.${x.resolver_at || 0}.${x.pago_antes ? 1 : 0}.${x.llamada_at || 0}.${x.resuelto_at || 0}.${x.demora_at || 0}.${x.clave_dada_at || 0}`).join('|');
const e = (s) => H.esc(s ?? '');
const DAY = 864e5;
const RESM = { clave_mal: '🔑 La clave no funciona', otra_persona: '👥 Que recoja otra persona', sede: '🔁 Cambio de agencia o dirección', mal: '⚠️ Llegó mal o incompleto', no_llego: '📦 No le llegó', cambio: '👕 Cambio de talla o color', cancelar: '❌ Quiere cancelar o devolver', reclamo: '😡 Reclamo o queja', persona: '🙋 Pide hablar con una persona', asesora: '🙋 Necesita una asesora' };
// Estado de cada clienta (mismo nombre que en el filtro 🟢 Provincia de Chats)
const ST = {
  clave: ['🔑 Pide su clave', '#b07d00'],
  dada: ['🔑✅ Clave enviada', '#0f8a7a'],
  guia: ['📝 Por enviar guía', '#7a6a58'],
  camino: ['🚚 En camino', '#2f6fd0'],
  agencia: ['📦 En agencia', '#c78a0a'],
  abonar: ['💰 Recogió · falta abonar', '#7b4fc9'],
  recogido: ['✅ Recogió', '#2E9E5E'],
  no_recogido: ['↩️ No recogió', '#c0392b'],
};
const MAP = { validado: 'guia', enviado: 'camino', en_camino: 'camino', en_agencia: 'agencia', falta_abonar: 'abonar', recogido: 'recogido', no_recogido: 'no_recogido' };
const estado = (x) => (x.pide_clave ? 'clave' : x.clave_dada ? 'dada' : MAP[x.status] || 'guia');
const cerrado = (x) => ['recogido', 'no_recogido'].includes(x.status);
const soles = (n) => `S/${Number(n || 0).toLocaleString('es-PE', { maximumFractionDigits: 2 })}`;
const dias = (t) => (t ? Math.max(0, Math.floor((Date.now() - t) / DAY)) : null);
const hace = (t) => {
  const m = Math.max(0, Math.round((Date.now() - t) / 60000));
  return m < 60 ? `${m} min` : m < 1440 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} d`;
};
const hora = (t) => {
  if (!t) return '';
  const d = new Date(t);
  const hoy = new Date();
  if (d.toDateString() === hoy.toDateString()) return d.toLocaleTimeString('es-PE', { hour: 'numeric', minute: '2-digit' });
  if (Date.now() - t < 6 * DAY) return d.toLocaleDateString('es-PE', { weekday: 'short' });
  return d.toLocaleDateString('es-PE', { day: 'numeric', month: 'short' });
};
const AV = ['#7b1f3a', '#2f6fd0', '#2E9E5E', '#c78a0a', '#7b4fc9', '#c0392b', '#0f8a8a'];
const iniciales = (n) => String(n || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';

export const cobranzasLista = () => CB.data?.lista || [];
export async function cobranzasCount() {
  try {
    const r = await H.api('GET', '/cobranzas');
    CB.data = r;
    return r.lista.filter((x) => x.pide_clave || x.pago_antes).length;
  } catch {
    return 0;
  }
}

export async function renderCobranzas(content) {
  if (!CB.data) content.innerHTML = '<div class="empty"><span class="spin"></span></div>';
  else draw(content);
  try {
    CB.data = await H.api('GET', '/cobranzas');
    CB.sig = firma(CB.data);
    H.setCount(CB.data.lista.filter((x) => x.pide_clave || x.pago_antes).length);
  } catch (er) {
    if (!CB.data) content.innerHTML = `<div class="empty"><b>No se pudo cargar</b><span>${e(er.message)}</span></div>`;
    return;
  }
  if (H.S.view === 'cobranzas') draw(content);
  if (CB.modo === 'control') cargarControl(content);
  if (CB.modo === 'pend') cargarPend(content);
  else contarPend(content);
  vigilar();
}

// Se actualiza sola: cada 15 s mientras está abierta (y al volver a la pestaña). Así, apenas pones ✅ PROVINCIA
// en un chat o se registra una guía, la clienta aparece o cambia de estado aquí sin tocar nada.
let timer = null;
function vigilar() {
  if (timer) return;
  const tick = async () => {
    if (H.S.view !== 'cobranzas' || document.hidden || CB.subiendo || CB.cg) return;
    if (CB.modo === 'control') return cargarControl(document.querySelector('.content'), true);
    if (CB.modo === 'pend') {
      if (document.activeElement?.closest?.('.pdcard')) return;
      return cargarPend(document.querySelector('.content'), true);
    }
    const q = document.querySelector('#cobq');
    if (q && document.activeElement === q) return;
    try {
      const d = await H.api('GET', '/cobranzas');
      H.setCount(d.lista.filter((x) => x.pide_clave || x.pago_antes).length);
      const s = firma(d);
      if (s === CB.sig) return;
      CB.data = d;
      CB.sig = s;
      const content = document.querySelector('.content');
      if (H.S.view !== 'cobranzas' || !content) return;
      const box = content.querySelector('.cobinbox');
      const top = box ? box.scrollTop : 0;
      const ctop = content.scrollTop;
      const cl = content.querySelector('.cglist');
      const cltop = cl ? cl.scrollTop : 0;
      const wy = window.scrollY;
      draw(content);
      const nb = content.querySelector('.cobinbox');
      if (nb) nb.scrollTop = top;
      const ncl = content.querySelector('.cglist');
      if (ncl) ncl.scrollTop = cltop;
      content.scrollTop = ctop;
      if (window.scrollY !== wy) window.scrollTo(0, wy);
    } catch {
      /* sin conexión: se intenta en la siguiente vuelta */
    }
  };
  timer = setInterval(tick, 15e3);
  document.addEventListener('visibilitychange', () => !document.hidden && tick());
}

// Fotos de guías desde aquí: la IA lee cada una (orden, código, DNI), la cruza con su pedido en cualquiera de tus
// tiendas y el pedido pasa a 🚚 En camino. Si la tienda tiene prendido «Guía enviada», a la clienta le llega sola.
async function leerQRs(files) {
  if (!('BarcodeDetector' in window)) return files.map(() => '');
  try {
    const det = new window.BarcodeDetector({ formats: ['qr_code'] });
    return await Promise.all(files.map(async (f) => {
      try {
        const r = await det.detect(await createImageBitmap(f));
        return r[0]?.rawValue || '';
      } catch {
        return '';
      }
    }));
  } catch {
    return files.map(() => '');
  }
}
async function subirGuias(content, files) {
  files = await expandirFotos(files, (m) => H.toast(m));
  if (!files.length) return H.toast('Elige fotos de las guías (o la carpeta .zip)');
  CB.subiendo = true;
  CB.up = { total: files.length, hechas: 0, res: [], storeId: CB.tienda || H.S.storeId };
  draw(content);
  const storeId = CB.tienda || H.S.storeId;
  for (let i = 0; i < files.length; i += 10) {
    const lote = files.slice(i, i + 10);
    const qrs = await leerQRs(lote);
    const fd = new FormData();
    lote.forEach((f, j) => {
      fd.append('fotos', f, f.name || `guia-${i + j + 1}.jpg`);
      if (qrs[j]) fd.append(`qr${j}`, qrs[j]);
    });
    try {
      const r = await H.api('POST', `/stores/${storeId}/envios/fotos`, fd);
      CB.up.res.push(...r.resultados);
    } catch (er) {
      CB.up.res.push(...lote.map((f) => ({ ok: false, text: `${f.name || 'Foto'}: ${er.message}` })));
    }
    CB.up.hechas = Math.min(files.length, i + 10);
    if (H.S.view === 'cobranzas') draw(content);
  }
  CB.subiendo = false;
  try {
    CB.data = await H.api('GET', '/cobranzas');
    CB.sig = firma(CB.data);
  } catch {
    /* se actualiza en la siguiente vuelta */
  }
  if (H.S.view === 'cobranzas') draw(content);
  const ok = CB.up.res.filter((x) => x.ok).length;
  H.toast(`📸 ${ok} de ${files.length} guías registradas`);
  CB.pd = null;
  contarPend(content);
}
function panelSubida() {
  const u = CB.up;
  if (!u) return '';
  if (CB.subiendo) return `<div class="cobup"><span class="spin"></span> Leyendo las guías… ${u.hechas} de ${u.total}. No cierres esta pantalla.</div>`;
  const ok = u.res.filter((x) => x.ok);
  const mal = u.res.filter((x) => !x.ok);
  const sin = [...new Set(ok.filter((x) => !x.aviso).map((x) => x.tienda))];
  return `<div class="cobup">
    <div class="cobuph"><b>📸 ${ok.length} de ${u.total} guías registradas</b><button class="iconbtn sm" data-cobupx>Cerrar</button></div>
    ${ok.length ? `<p>${ok.length - ok.filter((x) => !x.aviso).length ? '📲 A cada clienta le llega sola «Tu pedido fue enviado» desde el WhatsApp de su tienda (una cada 2 minutos por número, de 8 a. m. a 10 p. m., para que WhatsApp no lo tome como spam). Ya están en 🚚 En camino.' : 'Ya están en 🚚 En camino.'}${sin.length ? ` <b>⚠️ En ${e(sin.join(', '))} el aviso «Guía enviada» está apagado:</b> a esas clientas no les llegó mensaje (se prende en Configuración → Pedidos).` : ''}</p>` : ''}
    ${mal.some((x) => x.pend_id) ? `<p>⚠️ Las que no se cruzaron quedan guardadas en <button class="linkbtn" data-cobmodo="pend">⚠️ Por resolver</button> para resolverlas después (no se pierden si cierras).</p>` : ''}
    ${mal.length ? `<p><b>Revisa estas ${mal.length}:</b> si abajo sale «¿Es esta?», toca la clienta correcta y queda registrada (la guía está a nombre de otra persona). Si no sale ninguna, escribe el DNI o carnet de extranjería que dice la guía (o su celular) y toca 🔎 Buscar.</p><ul class="mallist">${mal.map((x) => `<li class="malrow">${fotoPend(x.pend_id)}<div>${e(x.text)}${candHtml(x)}</div></li>`).join('')}</ul>` : ''}
    ${ok.length ? `<details><summary>Ver las que se registraron</summary><ul>${ok.map((x) => `<li>${e(x.text)}</li>`).join('')}</ul></details>` : ''}
  </div>`;
}

// 🧾 Boleta de Olva (11 dic): una boleta trae varios envíos. La IA lee cada uno (número, destino, nombre recortado
// y dónde está en la foto), se cruza con su pedido y a cada clienta se le manda SOLO su parte (recorte) o una tarjeta.
const cargarImg = (src) => new Promise((ok, mal) => {
  const im = new Image();
  im.onload = () => ok(im);
  im.onerror = () => mal(new Error('No se pudo abrir la foto'));
  im.src = src;
});
async function achicar(file) {
  const im = await cargarImg(URL.createObjectURL(file));
  const k = Math.min(1, 2000 / Math.max(im.naturalWidth, im.naturalHeight));
  const cv = document.createElement('canvas');
  cv.width = Math.round(im.naturalWidth * k);
  cv.height = Math.round(im.naturalHeight * k);
  cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height);
  const blob = await new Promise((ok) => cv.toBlob(ok, 'image/jpeg', 0.88));
  return { blob, img: await cargarImg(cv.toDataURL('image/jpeg', 0.92)) };
}
// Solo la franja de ESA clienta: desde la mitad entre el envío de arriba y el suyo, hasta la mitad con el de abajo
function recortar(img, lista, i) {
  const x = lista[i];
  if (x.y0 == null || x.y1 == null) return null;
  const orden = lista.filter((z) => z.y0 != null).sort((a, b) => a.y0 - b.y0);
  const k = orden.indexOf(x);
  const prev = orden[k - 1];
  const next = orden[k + 1];
  const top = Math.max(0, prev ? (prev.y1 + x.y0) / 2 : x.y0 - 0.02);
  const bot = Math.min(1, next ? (x.y1 + next.y0) / 2 : x.y1 + 0.03);
  if (bot - top < 0.02) return null;
  const H2 = img.naturalHeight;
  const cv = document.createElement('canvas');
  cv.width = img.naturalWidth;
  cv.height = Math.round((bot - top) * H2);
  cv.getContext('2d').drawImage(img, 0, Math.round(top * H2), img.naturalWidth, cv.height, 0, 0, cv.width, cv.height);
  return cv.toDataURL('image/jpeg', 0.9);
}
// Tarjeta limpia (por si el recorte salió torcido): solo sus datos
function tarjeta(x, fecha) {
  const cv = document.createElement('canvas');
  cv.width = 800;
  cv.height = 460;
  const g = cv.getContext('2d');
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, 800, 460);
  g.fillStyle = '#f5b400';
  g.fillRect(0, 0, 800, 90);
  g.fillStyle = '#1a1a1a';
  g.font = 'bold 40px system-ui, sans-serif';
  g.fillText('OLVA COURIER · Tu envío', 32, 60);
  g.font = '24px system-ui, sans-serif';
  g.fillStyle = '#555';
  g.fillText('N° de seguimiento', 32, 140);
  g.fillStyle = '#111';
  g.font = 'bold 64px system-ui, sans-serif';
  g.fillText(x.tracking, 32, 210);
  g.font = '28px system-ui, sans-serif';
  const f = fecha ? new Date(fecha).toLocaleString('es-PE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Lima' }) : '';
  [['Destino', x.destino], ['A nombre de', `${x.nombre}*****`], ['Recojo', `${x.entrega} | CON CLAVE`], ['Emitida', f]].forEach(([k, v], j) => {
    g.fillStyle = '#555';
    g.fillText(`${k}:`, 32, 270 + j * 46);
    g.fillStyle = '#111';
    g.fillText(String(v || ''), 230, 270 + j * 46);
  });
  return cv.toDataURL('image/jpeg', 0.92);
}
async function subirBoleta(content, file) {
  const storeId = CB.tienda || H.S.storeId;
  CB.ob = { cargando: true };
  draw(content);
  try {
    const { blob, img } = await achicar(file);
    const fd = new FormData();
    fd.append('foto', blob, 'boleta-olva.jpg');
    const r = await H.api('POST', `/stores/${storeId}/envios/olva`, fd);
    r.envios.forEach((x, i) => {
      x.recorte = recortar(img, r.envios, i);
      x.tarjeta = tarjeta(x, r.fecha);
      x.modo = x.recorte ? 'recorte' : 'tarjeta';
      x.pick = x.match || null;
      x.sel = !!x.match && !x.ya;
    });
    CB.ob = { storeId, fecha: r.fecha, envios: r.envios };
  } catch (er) {
    CB.ob = { error: er.message };
  }
  draw(content);
}
function panelOlva() {
  const o = CB.ob;
  if (!o) return '';
  const cerrar = '<button class="iconbtn sm" data-obx>Cerrar</button>';
  if (o.cargando) return '<div class="cobup"><span class="spin"></span> Leyendo la boleta de Olva…</div>';
  if (o.error) return `<div class="cobup"><div class="cobuph"><b>🧾 Boleta de Olva</b>${cerrar}</div><p>${e(o.error)}</p></div>`;
  const n = o.envios.filter((x) => x.sel && x.pick && !x.hecho).length;
  return `<div class="cobup"><div class="cobuph"><b>🧾 Boleta de Olva · ${o.envios.length} envíos</b>${cerrar}</div>
    <p>Revisa la foto de cada una: a cada clienta le llega <b>solo su parte</b>. Si el recorte muestra a otra clienta, toca <b>Tarjeta</b>.</p>
    <label class="cpf" style="max-width:320px"><span>🔒 Clave de recojo de esta boleta <small>(la que pusiste en Olva, 4 números)</small></span><input data-obclave inputmode="numeric" maxlength="4" placeholder="Ej. 5050" value="${e(o.clave || '')}"></label>
    ${o.envios.map((x, i) => `<div class="obrow${x.hecho ? ' ok' : ''}">
      <label class="obchk"><input type="checkbox" data-obsel="${i}" ${x.sel ? 'checked' : ''} ${!x.pick || x.ya || x.hecho ? 'disabled' : ''}></label>
      <div class="obimg"><img src="${x.modo === 'recorte' ? x.recorte : x.tarjeta}" alt="Parte de ${e(x.nombre)}">
        <div class="obmodo">${x.recorte ? `<button class="chip" data-obmodo="${i}:recorte" aria-pressed="${x.modo === 'recorte'}">Recorte</button>` : ''}<button class="chip" data-obmodo="${i}:tarjeta" aria-pressed="${x.modo === 'tarjeta'}">Tarjeta</button></div></div>
      <div class="obtxt"><b>${e(x.tracking)}</b> · ${e(x.destino)} · ${e(x.nombre)}*****
        ${x.ya ? `<div class="note">Ya registrada: ${e(x.ya)}</div>` : x.hecho ? `<div class="gpos">✅ ${e(x.hecho)}</div>` : x.err ? `<div class="needb">${e(x.err)}</div>` : ''}
        ${!x.ya && !x.hecho && x.pick ? `<div>→ <b>${e(x.pick.nombre)}</b> · #${x.pick.number} · ${e(x.pick.sede)} · ${e(x.pick.producto)} · ${e(x.pick.tienda)}</div>` : ''}
        ${!x.ya && !x.hecho && x.doble ? `<div class="needb">⚠️ <b>${e(x.doble.nombre)}</b> (#${x.doble.number} · ${e(x.doble.tienda)}) ya salió con su guía ${e(x.doble.guia)} · ${e(x.doble.estado)}${x.doble.at ? ` · agendado ${e(diaCorto(x.doble.at))}` : ''}. <b>Este paquete puede ser repetido</b>: revísalo antes de registrarlo.</div>` : ''}
        ${!x.ya && !x.hecho && !x.match && x.candidatos?.length ? `<div class="note">¿Es alguna de estas?</div>${x.candidatos.map((k, j) => (k.ya_guia ? `<span class="candya">✈️ Ya salió (${e(k.ya_guia)}) · ${e(k.nombre)} · #${k.number} · ${e(k.sede)}${k.at ? ` · agendado ${e(diaCorto(k.at))}` : ''}</span>` : `<button class="chip" data-obpick="${i}:${j}" aria-pressed="${x.pick?.order_id === k.order_id}">${e(k.nombre)} · #${k.number} · ${e(k.sede)}${k.at ? ` · agendado ${e(diaCorto(k.at))}` : ''} · ${e(k.tienda)}</button>`)).join(' ')}` : ''}
        ${!x.ya && !x.hecho && !x.match && !x.candidatos?.length ? '<div class="needb">No encontré su pedido (agendado y sin guía). Revísalo a mano.</div>' : ''}
      </div></div>`).join('')}
    <button class="iconbtn btn-solid" data-obenviar ${n ? '' : 'disabled'}>✅ Registrar y avisar a ${n} clienta${n === 1 ? '' : 's'}</button>
  </div>`;
}
async function enviarOlva(content) {
  const o = CB.ob;
  for (const x of o.envios.filter((z) => z.sel && z.pick && !z.hecho)) {
    try {
      const fd = new FormData();
      fd.append('order_id', x.pick.order_id);
      fd.append('store_id', x.pick.store_id);
      fd.append('tracking', x.tracking);
      if (o.fecha) fd.append('fecha', o.fecha);
      if (o.clave) fd.append('clave', o.clave);
      fd.append('foto', await (await fetch(x.modo === 'recorte' ? x.recorte : x.tarjeta)).blob(), 'olva.jpg');
      const r = await H.api('POST', `/stores/${o.storeId}/envios/olva/asignar`, fd);
      x.hecho = `${x.pick.nombre} · #${x.pick.number}${o.clave ? ` · 🔒 ${o.clave}` : ''}${r.aviso ? ' · le llega su aviso con su parte de la boleta' : ' · ⚠️ aviso «Guía enviada» apagado en esa tienda'}`;
      x.err = '';
    } catch (er) {
      x.err = er.message;
    }
    draw(content);
  }
  try {
    CB.data = await H.api('GET', '/cobranzas');
    CB.sig = firma(CB.data);
  } catch {}
  draw(content);
}

// 🚚 Crear guías en Shalom Pro (Shalom API): pedidos agendados sin guía de todas tus tiendas
async function abrirCrear(content) {
  CB.cg = { cargando: true };
  draw(content);
  try {
    const d = await H.api('GET', '/guias-pro');
    // Por defecto solo las agendadas desde ayer (las más viejas pueden haber salido ya con guía hecha a mano)
    const ayer = new Date(Date.now() - 5 * 3600e3);
    ayer.setUTCHours(0, 0, 0, 0);
    const desde = ayer.getTime() + 5 * 3600e3 - 864e5;
    d.lista.sort((a, b) => (b.agendado_at || 0) - (a.agendado_at || 0) || (b.number || 0) - (a.number || 0));
    CB.cg = { ...d, desde, sel: new Set(d.lista.filter((x) => !x.falta.length && !x.creando && x.agendado_at >= desde).map((x) => x.order_id)), rango: false, ancla: null, ult: null, tramo: null, fix: {}, todo: d.lista, cta: 0 };
  } catch (er) {
    CB.cg = { error: er.message };
  }
  draw(content);
}
function panelCrear() {
  const g = CB.cg;
  if (!g) return '';
  const cerrar = '<button class="iconbtn sm" data-cgx>Cerrar</button>';
  if (g.cargando) return '<div class="cobup"><span class="spin"></span> Buscando pedidos por enviar…</div>';
  if (g.error) return `<div class="cobup"><div class="cobuph"><b>🚚 Crear guías</b>${cerrar}</div><p>${e(g.error)}</p></div>`;
  if (g.creando) return `<div class="cobup"><span class="spin"></span> Creando guías en Shalom Pro… ${g.hechas} de ${g.total}. No cierres esta pantalla.</div>`;
  if (g.res) {
    const ok = g.res.filter((x) => x.ok);
    const mal = g.res.filter((x) => !x.ok && !x.fila);
    const fila = g.res.filter((x) => x.fila);
    return `<div class="cobup"><div class="cobuph"><b>🚚 ${ok.length} de ${g.res.length} guías creadas</b>${cerrar}</div>
      ${ok.length ? '<p>Ya están creadas en tu Shalom Pro. 📦 <b>Lleva los paquetes a la agencia</b>: apenas Shalom los reciba, a cada clienta le llega «Tu pedido fue enviado» con su <b>guía virtual</b> desde el WhatsApp de su tienda (una cada 2 minutos). La 🔒 clave sale arriba de su chat.</p>' : ''}
      ${fila.length ? `<p><b>⏳ ${fila.length} en fila:</b> Shalom pidió esperar un momento. <b>El sistema las crea solas</b> en unos minutos (no tienes que hacer nada; puedes cerrar esta pantalla).</p><ul>${fila.map((x) => `<li>${e(x.error)}</li>`).join('')}</ul>` : ''}
      ${mal.length ? `<p><b>No se crearon ${mal.length}:</b></p><ul>${mal.map((x) => `<li>${e(x.error)}</li>`).join('')}</ul>` : ''}
      ${ok.length ? `<details><summary>Ver las creadas</summary><ul>${ok.map((x) => `<li>${e(x.text)}${x.tienda ? ` · ${e(x.tienda)}` : ''}</li>`).join('')}</ul></details>` : ''}</div>`;
  }
  if (!g.conectado) return `<div class="cobup"><div class="cobuph"><b>🚚 Crear guías</b>${cerrar}</div><p>Primero conecta tu cuenta de Shalom Pro en <b>Configuración → Shalom Pro</b>.</p></div>`;
  if (!g.origen) return `<div class="cobup"><div class="cobuph"><b>🚚 Crear guías</b>${cerrar}</div><p>Falta elegir tu <b>agencia de origen</b> en Configuración → Shalom Pro.</p></div>`;
  const n = g.sel.size;
  return `<div class="cobup"><div class="cobuph"><b>🚚 Crear guías en Shalom Pro</b>${cerrar}</div>
    <p>Desde <b>${e(g.origen.name)}</b> · ${e(g.contenido || '')}${g.clave_hoy ? ` · clave de hoy 🔒 <b>${e(g.clave_hoy)}</b>` : ' · cada guía con su clave'} · cuenta ${e(g.cuenta?.usuario || g.cuenta?.empresa || '')}</p>
    ${chipsCuenta(g)}
    ${g.lista.length ? barraRango(g) : ''}
    ${g.lista.length ? `<div class="cglist${g.rango ? ' rango' : ''}">${g.lista.map((x, i) => {
      const dia = diaDe(x.agendado_at);
      const sep = i === 0 || diaDe(g.lista[i - 1].agendado_at) !== dia ? `<div class="cgday">📅 ${e(nombreDia(x.agendado_at))} <span>${g.lista.filter((y) => diaDe(y.agendado_at) === dia).length}</span></div>` : '';
      const extremo = g.ancla === i ? ' ancla' : g.tramo && (i === g.tramo[0] || i === g.tramo[1]) ? ' tope' : '';
      const dentro = g.tramo && i >= g.tramo[0] && i <= g.tramo[1] ? ' entra' : '';
      const arreglo = x.creando ? '' : cajaArreglo(g, x);
      return `${sep}<div class="cgrow${x.falta.length ? ' bad' : ''}${extremo}${dentro}${arreglo ? ' confix' : ''}" data-cgrow="${i}"><label class="cglab"><span class="cgn">${i + 1}</span><input type="checkbox" data-cgsel="${x.order_id}" data-cgi="${i}" ${g.sel.has(x.order_id) ? 'checked' : ''} ${x.falta.length || x.creando ? 'disabled' : ''}>
      <span><b>${e(x.nombre || 'Sin nombre')}</b> · #${x.number} · ${e(x.tienda)}${quienDe(g, x)} · ${x.prendas} prenda${x.prendas === 1 ? '' : 's'} · <span class="${x.agendado_at < g.desde ? 'needb' : 'note'}">agendado ${e(cuando(x.agendado_at))}</span>${g.ancla === i ? ' <b class="cgtag">Desde aquí</b>' : ''}<br><small>${x.aereo ? '<b>✈️ Aéreo</b> · ' : x.por_tierra ? '<b>🚛 Por tierra</b> · ' : ''}${x.agencia ? `📍 ${e(x.agencia.name)}` : `⚠️ Agencia: «${e(x.sede || 'vacía')}»`}${x.dni ? ` · DNI ${e(x.dni)}` : ''}${x.falta.length ? ` · <b>Falta ${e(x.falta.join(', '))}</b>${arreglo ? ' 👉' : ' (corrígelo en el pedido)'}` : ''}${x.creando ? ' · creándose…' : ''}</small></span></label><button class="cgup" data-cgup="${i}" title="Marca este pedido y todos los de arriba; desmarca los de abajo">⬆️ Desde aquí</button>${(x.aereo || x.por_tierra) && !x.creando ? `<button class="cgup" data-cgvia="${x.order_id}">${x.aereo ? '🚛 Cambiar a tierra' : '✈️ Volver a aéreo'}</button>` : ''}${arreglo}</div>`;
    }).join('')}</div>` : '<p>No hay pedidos agendados (Validado) sin guía.</p>'}
    ${g.lista.length ? `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px"><button class="iconbtn btn-solid" data-cgcrear ${n ? '' : 'disabled'}>Crear ${n} guía${n === 1 ? '' : 's'}</button><button class="iconbtn sm" data-cgtodo>${n ? 'Quitar todas' : 'Elegir todas'}</button></div>` : ''}
  </div>`;
}
// 👥 Las dos cuentas (Jordan y Angelo) se registran juntas; se puede elegir solo una
const primerNombre = (n) => String(n || '').trim().split(/\s+/)[0] || '';
function quienDe(g, x) {
  if ((g.cuentas || []).length < 2) return '';
  const c = g.cuentas.find((k) => k.id === x.company_id);
  return c ? ` · <span class="cgwho">👤 ${e(primerNombre(c.nombre))}</span>` : '';
}
function chipsCuenta(g) {
  const C = g.cuentas || [];
  if (C.length < 2) return '';
  const n = (id) => g.todo.filter((x) => !id || x.company_id === id).length;
  const chip = (id, txt) => `<button class="chip" data-cgcta="${id}" aria-pressed="${g.cta === id}">${txt} <span class="n">${n(id) || ''}</span></button>`;
  return `<div class="chips cgctas">${chip(0, '👥 Las dos cuentas')}${C.map((c) => chip(c.id, `👤 ${e(c.nombre)}`)).join('')}</div>
    <p class="note">Todas salen de tu cuenta de Shalom Pro, desde la misma agencia y con la misma clave del día. ${g.cta ? `Solo se ven los pedidos de las tiendas de <b>${e(C.find((c) => c.id === g.cta)?.nombre || '')}</b>: ${e((C.find((c) => c.id === g.cta)?.tiendas || []).join(', '))}.` : `Tiendas: ${C.map((c) => `<b>${e(primerNombre(c.nombre))}</b> (${e(c.tiendas.join(', '))})`).join(' · ')}.`}</p>`;
}
function elegirCuenta(content, id) {
  const g = CB.cg;
  g.cta = id;
  g.lista = g.todo.filter((x) => !id || x.company_id === id);
  const ver = new Set(g.lista.map((x) => x.order_id));
  g.sel = new Set([...g.sel].filter((o) => ver.has(o)));
  Object.assign(g, { rango: false, ancla: null, ult: null, tramo: null });
  draw(content);
}
// ✏️ Caja al costado para arreglar el DNI (y celular / nombre) sin salir: revisar con Shalom → «Sí, regístralo así»
const soloNum = (v) => String(v || '').replace(/\D/g, '');
function cajaArreglo(g, x) {
  const pide = ['DNI', 'celular', 'nombre', 'agencia'].filter((k) => x.falta.includes(k));
  if (!pide.length) return '';
  const f = (g.fix ||= {})[x.order_id] || {};
  const val = (k, def) => e(f[k] ?? def);
  const sug = (k) => (x.sugerencias?.[k] || []).map((n) => `<button class="cgsug" data-cgsug="${x.order_id}:${k}:${n}" title="Lo escribió en su chat">💬 ${e(n)}</button>`).join('');
  const dni = soloNum(f.dni ?? x.dni);
  const r = f.reniec;
  return `<div class="cgfix" data-cgfix="${x.order_id}">
    <b class="cgfixt">✏️ Arréglalo aquí</b>
    ${pide.includes('DNI') ? `<div class="cgfrow"><span>DNI</span><input data-cgfx="${x.order_id}:dni" inputmode="numeric" maxlength="12" placeholder="8 números" value="${val('dni', soloNum(x.dni))}">${dni.length === 8 ? `<button class="iconbtn sm" data-cgrev="${x.order_id}" ${f.busy ? 'disabled' : ''}>🔎 Revisar</button>` : ''}</div>
      <small class="note">Tiene: «${e(x.dni || 'vacío')}»${dni.length && dni.length !== 8 && !/^\d{9,12}$/.test(dni) ? ` · <b class="needb">${dni.length} números: el DNI tiene 8</b>` : ''}</small>${sug('dni') ? `<div class="cgsugs">En su chat escribió: ${sug('dni')}</div>` : ''}` : ''}
    ${pide.includes('celular') ? `<div class="cgfrow"><span>Celular</span><input data-cgfx="${x.order_id}:celular" inputmode="numeric" maxlength="12" placeholder="9 números" value="${val('celular', soloNum(x.celular))}"></div>${sug('celular') ? `<div class="cgsugs">En su chat: ${sug('celular')}</div>` : ''}` : ''}
    ${pide.includes('nombre') || (r?.nombre && !r.coinciden) ? `<div class="cgfrow"><span>Nombre</span><input data-cgfx="${x.order_id}:nombre" maxlength="80" placeholder="Nombre y apellido" value="${val('nombre', x.nombre || '')}"></div>` : ''}
    ${r ? (r.nombre ? `<div class="cgreniec${r.coinciden ? ' ok' : ' warn'}">🪪 Ese DNI es de <b>${e(r.nombre)}</b><br>${r.coinciden ? '✅ Coincide con el pedido.' : `⚠️ El pedido dice «${e(x.nombre || 'sin nombre')}». La guía sale a nombre del dueño del DNI.`}${!r.coinciden ? ` <button class="iconbtn sm" data-cgusar="${x.order_id}">Usar este nombre</button>` : ''}</div>` : `<div class="cgreniec warn">${e(r.error)}</div>`) : ''}
    ${pide.includes('agencia') ? cajaAgencia(x, f, val) : ''}
    ${f.err ? `<div class="cgreniec warn">${e(f.err)}</div>` : ''}
    <button class="iconbtn btn-solid sm" data-cgok="${x.order_id}" ${f.busy ? 'disabled' : ''}>✅ Sí, regístralo así</button>
  </div>`;
}
// Agencia que no se reconoce («Belén 102»): buscar la agencia de Shalom de verdad y elegirla con un toque
function cajaAgencia(x, f, val) {
  const id = x.order_id;
  const lista = f.agres ?? x.ag_sug ?? [];
  return `<div class="cgfrow"><span>Agencia</span><input data-cgfx="${id}:agq" maxlength="80" placeholder="Ciudad o distrito (ej. Iquitos Belén)" value="${val('agq', x.ciudad || '')}"><button class="iconbtn sm" data-cgagb="${id}" ${f.busy ? 'disabled' : ''}>🔎 Buscar</button></div>
    <small class="note">Escribió: «${e(x.sede || 'vacía')}»${x.ciudad ? ` · ciudad del pedido: ${e(x.ciudad)}` : ''}</small>
    ${f.agencia
      ? `<div class="cgreniec ok">📍 Elegiste <b>${e(f.agNom)}</b> <button class="iconbtn sm" data-cgagx="${id}">Cambiar</button></div>`
      : `<div class="cgags">${lista.length ? `<small class="note">Toca la agencia correcta:</small>${lista.map((a) => `<button class="cgag" data-cgagp="${id}:${a.id}"><b>${e(a.sede)}</b><small>${e(a.address || a.lugar)}</small></button>`).join('')}` : `<small class="note">${f.agres ? 'No encontré agencias con eso. Prueba solo con la ciudad o el distrito.' : 'Escribe la ciudad o el distrito y toca Buscar.'}</small>`}</div>`}`;
}
async function buscarAgencia(content, id) {
  const g = CB.cg;
  const x = g.lista.find((y) => y.order_id === id);
  const f = (g.fix[id] ||= {});
  const q = String(f.agq ?? x.ciudad ?? '').trim();
  if (q.length < 3) return H.toast('Escribe la ciudad o el distrito de la clienta.');
  Object.assign(f, { busy: true, err: '' });
  drawCg(content);
  try {
    f.agres = (await H.api('GET', `/guias-pro/agencias?q=${encodeURIComponent(q)}`)).agencias || [];
  } catch (er) {
    f.err = er.message;
  }
  f.busy = false;
  drawCg(content);
}
async function revisarDni(content, id) {
  const g = CB.cg;
  const x = g.lista.find((y) => y.order_id === id);
  const f = (g.fix[id] ||= {});
  const dni = soloNum(f.dni ?? x.dni);
  if (dni.length !== 8) return H.toast('El DNI tiene 8 números.');
  Object.assign(f, { busy: true, err: '' });
  drawCg(content);
  try {
    const r = await H.api('POST', '/guias-pro/datos', { order_id: id, store_id: x.store_id, dni });
    f.reniec = r.reniec || { error: 'No se pudo revisar ese DNI.' };
    f.reniecDe = dni;
  } catch (er) {
    f.err = er.message;
  }
  f.busy = false;
  drawCg(content);
}
async function guardarArreglo(content, id) {
  const g = CB.cg;
  const i = g.lista.findIndex((y) => y.order_id === id);
  const x = g.lista[i];
  const f = (g.fix[id] ||= {});
  const b = { order_id: id, store_id: x.store_id, guardar: true };
  if (x.falta.includes('DNI') || f.dni != null) b.dni = soloNum(f.dni ?? x.dni);
  if (f.celular != null) b.celular = soloNum(f.celular);
  if (f.nombre != null) b.nombre = f.nombre;
  if (f.reniec?.nombre && f.reniecDe === b.dni) b.verificado = f.reniec.nombre;
  if (f.agencia) b.agencia = f.agencia;
  else if (x.falta.includes('agencia') && x.falta.length === 1) return H.toast('Elige primero la agencia correcta (búscala por su ciudad o distrito).');
  Object.assign(f, { busy: true, err: '' });
  drawCg(content);
  try {
    const r = await H.api('POST', '/guias-pro/datos', b);
    g.lista[i] = r.fila;
    const j = g.todo.findIndex((y) => y.order_id === id);
    if (j >= 0) g.todo[j] = r.fila;
    delete g.fix[id];
    if (!r.fila.falta.length) {
      g.sel.add(id);
      H.toast(`✅ #${x.number} ${x.nombre || ''} listo · ya está marcado para crear su guía`);
    } else H.toast(`Guardado. Todavía falta: ${r.fila.falta.join(', ')}`);
  } catch (er) {
    f.err = er.message;
    f.busy = false;
  }
  drawCg(content);
}
// Día y hora en que se agendó (hora de Lima), para saber dónde empieza y dónde termina el rango
const cuando = (t) => new Date(t).toLocaleString('es-PE', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'America/Lima' });
const sePuede = (x) => !x.falta.length && !x.creando;
// Barra «Desde – hasta»: tocar el primero y el último, o escribir los números de fila
function barraRango(g) {
  const N = g.lista.length;
  return `<div class="cgrango">
    <button class="iconbtn sm${g.rango ? ' btn-solid' : ''}" data-cgrango>${g.rango ? (g.ancla == null ? '👆 Toca el PRIMER pedido…' : '👆 Ahora toca el ÚLTIMO…') : '↕️ Elegir desde – hasta'}</button>
    ${g.rango ? '<button class="iconbtn sm" data-cgrangox>Cancelar</button>' : ''}
    <span class="cgnum">o del n.º <input type="number" min="1" max="${N}" inputmode="numeric" id="cgdel" value="${g.tramo ? g.tramo[0] + 1 : ''}" placeholder="1"> al n.º <input type="number" min="1" max="${N}" inputmode="numeric" id="cgal" value="${g.tramo ? g.tramo[1] + 1 : ''}" placeholder="${N}"> <button class="iconbtn sm" data-cgmarcar>Marcar</button></span>
  </div>
  <p class="note">${g.rango ? 'Toca el primer pedido y luego el último: se marcan solos todos los del medio (y se desmarcan los demás).' : 'Más reciente arriba. Toca <b>⬆️ Desde aquí</b> en el pedido más antiguo que sale hoy: se marcan ese y todos los de arriba (los de días anteriores quedan sin marcar). Si alguno no va, quítale el check. En la PC también puedes hacer clic en uno y <b>Shift + clic</b> en otro.'}</p>
  <div id="cgsum">${resumenSel(g)}</div>`;
}
// Resumen de lo marcado: cuántos, desde quién hasta quién y cuántos se saltan
function resumenSel(g) {
  const marc = g.lista.map((x, i) => [x, i]).filter(([x]) => g.sel.has(x.order_id));
  if (!marc.length) return '';
  const p = ([x, i]) => `${i + 1}. ${x.nombre || 'Sin nombre'} (${cuando(x.agendado_at)})`;
  const salta = g.tramo ? g.lista.slice(g.tramo[0], g.tramo[1] + 1).filter((x) => !sePuede(x)).length : 0;
  return `<p class="cgres">✅ Marcados <b>${marc.length}</b> pedido${marc.length === 1 ? '' : 's'}${marc.length > 1 ? `: del <b>${e(p(marc[marc.length - 1]))}</b> al <b>${e(p(marc[0]))}</b>` : `: <b>${e(p(marc[0]))}</b>`}${salta ? ` · ⚠️ ${salta} se salta${salta === 1 ? '' : 'n'} porque le${salta === 1 ? '' : 's'} falta algo (arréglalo en su caja ✏️)` : ''}.</p>`;
}
// Día de Lima (para separar la lista) y su nombre: «Hoy · lunes, 14 dic», «Ayer · …», «Sábado, 12 dic»
const diaDe = (t) => new Date((t || 0) - 5 * 3600e3).toISOString().slice(0, 10);
function nombreDia(t) {
  const d = diaDe(t);
  const txt = new Date(t).toLocaleDateString('es-PE', { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'America/Lima' });
  return d === diaDe(Date.now()) ? `Hoy · ${txt}` : d === diaDe(Date.now() - 864e5) ? `Ayer · ${txt}` : txt.charAt(0).toUpperCase() + txt.slice(1);
}
// Marca ese pedido y todos los de arriba (más recientes); los de abajo (más antiguos) quedan sin marcar
function marcarHastaArriba(g, i) {
  g.sel = new Set(g.lista.slice(0, i + 1).filter(sePuede).map((x) => x.order_id));
  Object.assign(g, { tramo: [0, i], rango: false, ancla: null, ult: i });
}
// Pone los checks, el botón «Crear N guías» y el resumen SIN redibujar (la lista no se mueve)
function refrescarSel(content) {
  const g = CB.cg;
  for (const cb of content.querySelectorAll('[data-cgsel]')) cb.checked = g.sel.has(Number(cb.dataset.cgsel));
  for (const row of content.querySelectorAll('[data-cgrow]')) {
    const i = Number(row.dataset.cgrow);
    row.classList.toggle('entra', !!g.tramo && i >= g.tramo[0] && i <= g.tramo[1]);
    row.classList.toggle('tope', !!g.tramo && (i === g.tramo[0] || i === g.tramo[1]));
  }
  const n = g.sel.size;
  const cr = content.querySelector('[data-cgcrear]');
  if (cr) (cr.disabled = !n), (cr.textContent = `Crear ${n} guía${n === 1 ? '' : 's'}`);
  const td = content.querySelector('[data-cgtodo]');
  if (td) td.textContent = n ? 'Quitar todas' : 'Elegir todas';
  const sm = content.querySelector('#cgsum');
  if (sm) sm.innerHTML = resumenSel(g);
}
// Marca SOLO los pedidos entre a y b (incluidos); los que no se pueden crear se saltan
function marcarTramo(g, a, b) {
  if (a > b) [a, b] = [b, a];
  g.sel = new Set(g.lista.slice(a, b + 1).filter(sePuede).map((x) => x.order_id));
  g.tramo = [a, b];
  g.rango = false;
  g.ancla = null;
  g.ult = b;
}
// Redibuja sin que la lista salte al inicio
function drawCg(content) {
  const l = content.querySelector('.cglist');
  const top = l ? l.scrollTop : 0;
  const ctop = content.scrollTop;
  const wy = window.scrollY;
  draw(content);
  const nl = content.querySelector('.cglist');
  if (nl) nl.scrollTop = top;
  content.scrollTop = ctop;
  if (window.scrollY !== wy) window.scrollTo(0, wy);
}
async function crearSel(content) {
  const g = CB.cg;
  const items = g.lista.filter((x) => g.sel.has(x.order_id)).map((x) => ({ order_id: x.order_id, store_id: x.store_id }));
  if (!items.length) return;
  const marcadas = g.lista.filter((x) => g.sel.has(x.order_id));
  const pos = (x) => `${g.lista.indexOf(x) + 1}. ${x.nombre || 'Sin nombre'} (${cuando(x.agendado_at)})`;
  const deA = marcadas.length > 1 ? `\nDel ${pos(marcadas[0])}\nal ${pos(marcadas[marcadas.length - 1])}.` : `\n${pos(marcadas[0])}.`;
  const deQuien = (g.cuentas || []).length > 1 ? `\nDe: ${(g.cuentas || []).filter((c) => marcadas.some((x) => x.company_id === c.id)).map((c) => `${c.nombre} (${marcadas.filter((x) => x.company_id === c.id).length})`).join(' y ')}.` : '';
  if (!confirm(`Se crearán ${items.length} guía${items.length === 1 ? '' : 's'} REAL${items.length === 1 ? '' : 'ES'} en tu cuenta de Shalom Pro${g.cuenta?.usuario ? ` (${g.cuenta.usuario})` : ''}, desde ${g.origen.name}.${deQuien}${deA}\n\n¿Seguro?`)) return;
  CB.cg = { ...g, creando: true, hechas: 0, total: items.length };
  draw(content);
  const res = [];
  for (let i = 0; i < items.length; i += 10) {
    try {
      const r = await H.api('POST', '/guias-pro/crear', { items: items.slice(i, i + 10) });
      res.push(...r.resultados);
    } catch (er) {
      res.push(...items.slice(i, i + 10).map((x) => ({ ok: false, error: `Pedido ${x.order_id}: ${er.message}` })));
    }
    CB.cg.hechas = Math.min(items.length, i + 10);
    if (H.S.view === 'cobranzas') draw(content);
  }
  CB.cg = { res };
  try {
    CB.data = await H.api('GET', '/cobranzas');
    CB.sig = firma(CB.data);
  } catch {}
  if (H.S.view === 'cobranzas') draw(content);
  H.toast(`🚚 ${res.filter((x) => x.ok).length} de ${items.length} guías creadas`);
}

// Pedidos sin guía del mismo lugar, para elegir con un toque
// Botón «✅ Es …» de una clienta posible; las que ya salieron con guía se ven en gris y no se pueden elegir
const diaCorto = (t) => new Date(t).toLocaleDateString('es-PE', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'America/Lima' });
function candBtn(k, attr) {
  const info = `${e(k.nombre || 'ella')} · ${e(k.sede || '')} · #${k.number}${k.at ? ` · agendado ${e(diaCorto(k.at))}` : ''}${k.prod || k.producto ? ` · ${e(k.prod || k.producto)}` : ''}${k.tienda ? ` · ${e(k.tienda)}` : ''}`;
  if (k.ya_guia) return `<span class="candya" title="Este pedido ya salió con su guía">✈️ Ya salió (${e(k.ya_guia)}) · ${info}</span>`;
  return `<button class="iconbtn sm" ${attr}>✅ Es ${info}</button>`;
}
const fotoPend = (id) => (id ? `<a class="malfoto" href="/api/guias-pend/${id}/foto" target="_blank" rel="noopener" title="Ver la foto en grande"><img src="/api/guias-pend/${id}/foto" alt="Foto de la guía" loading="lazy"></a>` : '');
function candHtml(x) {
  const i = CB.up.res.indexOf(x);
  // Si no cruzó, se puede escribir el DNI o carnet (o el celular) que dice la guía y buscar otra vez
  const mano = x.guia ? `<div class="cobmano"><input inputmode="numeric" maxlength="14" placeholder="DNI o carnet de la guía" data-cobdni="${i}" value="${e(x.guia.dni || '')}"><input inputmode="numeric" maxlength="12" placeholder="Celular (opcional)" data-cobcel="${i}" value="${e(x.guia.celular || '')}"><button class="iconbtn sm" data-cobbus="${i}">🔎 Buscar</button></div>` : '';
  if (!x.candidatos?.length) return mano;
  const g = x.guia || {};
  const dia = (t) => new Date(t).toLocaleDateString('es-PE', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'America/Lima' });
  const de = [g.nombre && `a nombre de ${g.nombre}`, g.dni && `DNI ${g.dni}`, g.destino && `destino ${g.destino}`, g.fecha && Date.parse(g.fecha) && `enviada el ${dia(Date.parse(g.fecha))}`].filter(Boolean).join(' · ');
  return `<div class="cobcand">${de ? `<small>La guía dice: ${e(de)}</small>` : ''}${x.candidatos
    .map((k, j) => candBtn(k, `data-cobasig="${i}:${j}"`))
    .join('')}</div>${mano}`;
}
// Buscar otra vez con el DNI / carnet / celular escrito a mano
async function buscarMano(content, i, btn) {
  const x = CB.up.res[i];
  if (!x?.guia) return;
  const box = btn.closest('.cobmano');
  const dni = box.querySelector('[data-cobdni]').value.replace(/\D/g, '');
  const cel = box.querySelector('[data-cobcel]').value.replace(/\D/g, '');
  if (!dni && !cel) return H.toast('Escribe el DNI o carnet que sale en la guía (o el celular).');
  if (dni && !/^\d{8,12}$/.test(dni)) return H.toast('El DNI tiene 8 números y el carnet de extranjería 9 (o 12).');
  btn.disabled = true;
  try {
    const r = await H.api('POST', `/stores/${CB.up.storeId || H.S.storeId}/envios/cruzar`, { ...x.guia, dni, celular: cel || x.guia.celular, foto_key: x.foto_key, pend_id: x.pend_id });
    CB.up.res[i] = r.ok ? { ...r, ok: true } : { ...x, ...r, guia: { ...x.guia, dni, celular: cel || x.guia.celular }, foto_key: x.foto_key };
    H.toast(r.ok ? `✅ ${r.text}` : r.text, 5000);
    if (r.ok) {
      CB.data = await H.api('GET', '/cobranzas').catch(() => CB.data);
      CB.sig = firma(CB.data);
    }
  } catch (er) {
    H.toast(er.message);
  }
  draw(content);
}
async function asignar(content, i, j) {
  const x = CB.up.res[i];
  const k = x?.candidatos?.[j];
  if (!k) return;
  if (!confirm(`¿La guía${x.guia?.nombre ? ` de ${x.guia.nombre}` : ''} es de ${k.nombre} (pedido #${k.number})?\n\nSe registra, pasa a 🚚 En camino y le sale el aviso «Tu pedido fue enviado».`)) return;
  try {
    const r = await H.api('POST', `/stores/${k.store_id}/envios/asignar`, { order_id: k.order_id, store_id: k.store_id, guia: x.guia, foto_key: x.foto_key, pend_id: x.pend_id });
    CB.up.res[i] = { ...r, ok: true };
    H.toast(`✅ Guía registrada en el pedido #${k.number}`);
    CB.data = await H.api('GET', '/cobranzas').catch(() => CB.data);
    CB.sig = firma(CB.data);
  } catch (er) {
    H.toast(er.message);
  }
  draw(content);
}

// Una fila por clienta (si tiene dos pedidos, el más reciente)
function porClienta(l) {
  const seen = new Map();
  for (const x of l) {
    const k = x.chat_id ? `c${x.chat_id}` : `o${x.id}`;
    // Con dos pedidos manda el que espera su clave (no la compra nueva)
    if (!seen.has(k) || (x.pide_clave && !seen.get(k).pide_clave)) seen.set(k, x);
  }
  return [...seen.values()];
}

function filtrar(l, f = CB.f) {
  const q = H.sinTildes(CB.q);
  return l.filter((x) => {
    if (CB.tienda && x.store_id !== CB.tienda) return false;
    const s = estado(x);
    if (f === 'todo' && (cerrado(x) || estado(x) === 'dada')) return false;
    if (f === 'siete' && !(x.status === 'en_agencia' && dias(x.status_at) >= 7)) return false;
    if (f === 'res' && !x.resolver_at) return false;
    if (!['todo', 'siete', 'res'].includes(f) && s !== f) return false;
    if (q && !H.sinTildes(`${x.nombre} ${x.chat_name} ${x.celular} ${x.dni} ${x.sede} ${x.guia_codigo} ${x.guia}`).includes(q)) return false;
    return true;
  });
}

const modoBar = () => `<div class="seg cobmodo" role="tablist"><button data-cobmodo="hacer" aria-pressed="${CB.modo === 'hacer'}">📋 Para hacer hoy${CB.pendN ? ` <span class="n pdn">${CB.pendN}</span>` : ''}</button><button data-cobmodo="bandeja" aria-pressed="${CB.modo === 'bandeja'}">👁 Seguimiento</button><button data-cobmodo="control" aria-pressed="${CB.modo === 'control'}">📋 Control de guías</button><button data-cobmodo="pend" aria-pressed="${CB.modo === 'pend'}">⚠️ Guías por resolver${CB.pdN ? ` <span class="n pdn">${CB.pdN}</span>` : ''}</button></div>`;

/* ---------- ⚠️ Guías por resolver: las que no se cruzaron solas, guardadas hasta resolverlas (con su historial) ---------- */
async function contarPend(content) {
  try {
    const d = await H.api('GET', '/guias-pend');
    const n = d.cuenta.pendiente || 0;
    if (n !== CB.pdN) {
      CB.pdN = n;
      if (content && H.S.view === 'cobranzas' && CB.modo !== 'pend') draw(content);
    }
  } catch {}
}
async function cargarPend(content, quieto) {
  if (!CB.pd && !quieto) {
    content.innerHTML = `<div class="cobwrap">${modoBar()}<div class="empty"><span class="spin"></span></div></div>`;
  }
  try {
    const d = await H.api('GET', `/guias-pend?estado=${CB.pde}`);
    const sig = JSON.stringify([d.cuenta, d.lista.map((x) => [x.id, x.updated_at])]);
    CB.pdN = d.cuenta.pendiente || 0;
    if (quieto && sig === CB.pd?.sig) return;
    CB.pd = { ...d, sig, msg: CB.pd?.msg || {} };
  } catch (er) {
    if (!quieto) content.innerHTML = `<div class="cobwrap">${modoBar()}<div class="empty"><b>No se pudo cargar</b><span>${e(er.message)}</span></div></div>`;
    return;
  }
  if (H.S.view === 'cobranzas' && CB.modo === 'pend') drawPend(content);
}
const diaHora = (t) => (t ? new Date(t).toLocaleString('es-PE', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'America/Lima' }) : '');
function pendCard(x) {
  const g = x.guia || {};
  const dia = (t) => new Date(t).toLocaleDateString('es-PE', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'America/Lima' });
  const dice = [g.nombre && `a nombre de ${g.nombre}`, g.dni && `DNI ${g.dni}`, g.celular && `cel. ${g.celular}`, g.destino && `destino ${g.destino}`, g.orden && `orden ${g.orden}`, g.codigo && `código ${g.codigo}`, g.fecha && Date.parse(g.fecha) && `enviada el ${dia(Date.parse(g.fecha))}`].filter(Boolean).join(' · ');
  const foto = x.foto_key ? `<a class="pdfoto" href="/api/guias-pend/${x.id}/foto" target="_blank" rel="noopener"><img src="/api/guias-pend/${x.id}/foto" alt="Foto de la guía" loading="lazy"></a>` : '<div class="pdfoto vacia">Sin foto</div>';
  const quien = `Subida ${diaHora(x.created_at)}${x.subio ? ` por ${e(x.subio)}` : ''}${x.tienda ? ` · desde ${e(x.tienda)}` : ''}`;
  const msg = CB.pd.msg[x.id] ? `<div class="pdmsg">${e(CB.pd.msg[x.id])}</div>` : '';
  if (x.estado === 'resuelta') {
    return `<div class="pdcard ok">${foto}<div class="pdtxt"><b>✅ Resuelta</b> · ${diaHora(x.resuelto_at)}${x.resolvio ? ` por ${e(x.resolvio)}` : ''}
      <div>Pedido <b>#${x.order_number || '?'}</b> ${e(x.order_nombre || '')}${x.order_tienda ? ` · ${e(x.order_tienda)}` : ''}${x.como ? ` · <span class="note">${e(x.como)}</span>` : ''}</div>
      ${dice ? `<small>La guía dice: ${e(dice)}</small>` : ''}<small>${quien}</small>
      ${x.order_chat ? `<div><button class="iconbtn sm" data-pdchat="${x.order_chat}" data-pdst="${x.order_store_id}">💬 Abrir chat</button></div>` : ''}</div></div>`;
  }
  if (x.estado === 'descartada') {
    return `<div class="pdcard no">${foto}<div class="pdtxt"><b>🗑️ Descartada</b> · ${diaHora(x.resuelto_at)}${x.resolvio ? ` por ${e(x.resolvio)}` : ''}${x.nota ? `<div>Motivo: ${e(x.nota)}</div>` : ''}
      ${dice ? `<small>La guía dice: ${e(dice)}</small>` : ''}<small>${quien}</small>
      <div><button class="iconbtn sm" data-pdreabrir="${x.id}">↩️ Volver a pendientes</button></div></div></div>`;
  }
  const olva = g.courier === 'olva' || /^\d{8}-\d{2}$/.test(g.orden || '');
  const cands = (x.candidatos || []).map((k, j) => candBtn(k, `data-pdasig="${x.id}:${j}"`)).join('');
  return `<div class="pdcard" data-pdid="${x.id}">${foto}<div class="pdtxt">
    <b>⚠️ ${e(g.nombre ? titulo(g.nombre) : 'Guía sin leer')}</b>${dice ? `<small>La guía dice: ${e(dice)}</small>` : ''}
    <small class="needtxt">${e(x.motivo || '')}</small><small>${quien}</small>${msg}
    ${cands ? `<div class="cobcand"><small>${olva ? `¿Es alguna de estas? Pedidos de ${e(g.destino || 'ese lugar')} agendados en los 8 días antes de la guía (Olva no sale todos los días). Los grises ya salieron con su guía.` : '¿Es alguna de estas?'}</small>${cands}</div>` : ''}
    <div class="cobmano"><input inputmode="numeric" maxlength="14" placeholder="DNI o carnet de la guía" data-pddni value="${e(g.dni || '')}"><input inputmode="numeric" maxlength="12" placeholder="Celular (opcional)" data-pdcel value="${e(g.celular || '')}"><button class="iconbtn sm" data-pdbus="${x.id}">🔎 Buscar</button></div>
    ${g.boleta ? '<small>🧾 Viene de una boleta de Olva: a la clienta le llega solo su parte de la boleta.</small>' : ''}
    <div class="pdacc">${x.foto_key && !g.boleta ? `<button class="iconbtn sm" data-pdleer="${x.id}">🔄 Leer otra vez</button>` : ''}<button class="iconbtn sm" data-pddesc="${x.id}">🗑️ Descartar</button></div>
  </div></div>`;
}
const titulo = (s) => String(s).toLowerCase().replace(/(^|\s)\S/g, (m) => m.toUpperCase());
function drawPend(content) {
  const d = CB.pd;
  const c = d.cuenta || {};
  const chips = [['pendiente', '⚠️ Pendientes'], ['resuelta', '✅ Resueltas'], ['descartada', '🗑️ Descartadas']];
  content.innerHTML = `<div class="cobwrap">${modoBar()}
    <p class="rsub" style="margin:8px 0 10px">Las guías que subiste y no se cruzaron solas con su pedido quedan guardadas aquí hasta resolverlas: elige a la clienta, escribe el DNI o celular que sale en la guía, léela otra vez o descártala. Queda el historial de quién la resolvió y cómo (últimos 30 días).</p>
    <div class="chips" style="margin:0 0 10px">${chips.map(([k, l]) => `<button class="chip" data-pde="${k}" aria-pressed="${CB.pde === k}">${l} <span class="n">${c[k] || ''}</span></button>`).join('')}</div>
    <div class="pdlist">${d.lista.length ? d.lista.map(pendCard).join('') : `<div class="empty"><b>${CB.pde === 'pendiente' ? '🎉 No hay guías por resolver' : 'Nada aquí todavía'}</b><span>${CB.pde === 'pendiente' ? 'Cuando subas fotos de guías y alguna no se cruce sola, aparece aquí.' : ''}</span></div>`}</div></div>`;
  content.onclick = pendClick(content);
}
const pendDeId = (id) => CB.pd.lista.find((x) => x.id === Number(id));
// Franja de UNA clienta dentro de la foto guardada de la boleta de Olva (y0–y1 que leyó la IA)
async function recortePend(x) {
  const g = x.guia || {};
  if (g.y0 == null || g.y1 == null) return null;
  const im = await cargarImg(`/api/guias-pend/${x.id}/foto`);
  const top = Math.max(0, g.y0 - 0.02);
  const bot = Math.min(1, g.y1 + 0.03);
  const cv = document.createElement('canvas');
  cv.width = im.naturalWidth;
  cv.height = Math.max(1, Math.round((bot - top) * im.naturalHeight));
  cv.getContext('2d').drawImage(im, 0, Math.round(top * im.naturalHeight), im.naturalWidth, cv.height, 0, 0, cv.width, cv.height);
  return new Promise((ok) => cv.toBlob(ok, 'image/jpeg', 0.9));
}
async function trasResolver(content, id, r) {
  CB.pd.msg[id] = '';
  H.toast(`✅ ${r.text || 'Guía registrada'}${r.aviso === false ? ' · ⚠️ el aviso «Guía enviada» está apagado en esa tienda' : ''}`, 6000);
  CB.data = await H.api('GET', '/cobranzas').catch(() => CB.data);
  CB.sig = CB.data ? firma(CB.data) : CB.sig;
  await cargarPend(content, true);
  drawPend(content);
}
function pendClick(content) {
  return async (ev) => {
    const mo = ev.target.closest('[data-cobmodo]');
    if (mo) return cambiarModo(content, mo.dataset.cobmodo);
    const ch = ev.target.closest('[data-pde]');
    if (ch) {
      CB.pde = ch.dataset.pde;
      CB.pd = null;
      return cargarPend(content);
    }
    const op = ev.target.closest('[data-pdchat]');
    if (op) return H.openIn(Number(op.dataset.pdst), Number(op.dataset.pdchat), 'provincia');
    const ra = ev.target.closest('[data-pdreabrir]');
    if (ra) {
      await H.api('POST', `/guias-pend/${ra.dataset.pdreabrir}/reabrir`).catch((er) => H.toast(er.message));
      return cargarPend(content, true);
    }
    const de = ev.target.closest('[data-pddesc]');
    if (de) {
      const nota = prompt('¿Por qué la descartas? (ej.: ya la registré a mano, está repetida, no es de nuestras tiendas)');
      if (nota === null) return;
      await H.api('POST', `/guias-pend/${de.dataset.pddesc}/descartar`, { nota }).catch((er) => H.toast(er.message));
      H.toast('🗑️ Guía descartada (queda en el historial)');
      return cargarPend(content, true);
    }
    const as = ev.target.closest('[data-pdasig]');
    if (as) {
      const [id, j] = as.dataset.pdasig.split(':').map(Number);
      const x = pendDeId(id);
      const k = x?.candidatos?.[j];
      if (!k) return;
      if (!confirm(`¿La guía${x.guia?.nombre ? ` de ${x.guia.nombre}` : ''} es de ${k.nombre} (pedido #${k.number})?

Se registra, pasa a 🚚 En camino y le sale el aviso «Tu pedido fue enviado».`)) return;
      as.disabled = true;
      try {
        if (x.guia?.boleta) {
          // Boleta de Olva: se recorta SU franja de la boleta guardada y se registra con ese recorte
          const fd = new FormData();
          fd.append('order_id', k.order_id);
          fd.append('store_id', k.store_id);
          fd.append('tracking', x.guia.orden);
          if (x.guia.fecha) fd.append('fecha', x.guia.fecha);
          const parte = await recortePend(x).catch(() => null);
          if (parte) fd.append('foto', parte, 'olva.jpg');
          const r = await H.api('POST', `/stores/${k.store_id}/envios/olva/asignar`, fd);
          return trasResolver(content, id, { ...r, text: `Olva ${x.guia.orden} registrada en el pedido #${k.number}` });
        }
        const r = await H.api('POST', `/stores/${k.store_id}/envios/asignar`, { order_id: k.order_id, store_id: k.store_id, guia: x.guia, foto_key: x.foto_key, pend_id: x.id });
        return trasResolver(content, id, r);
      } catch (er) {
        as.disabled = false;
        return H.toast(er.message);
      }
    }
    const bu = ev.target.closest('[data-pdbus]');
    if (bu) {
      const x = pendDeId(bu.dataset.pdbus);
      const box = bu.closest('.cobmano');
      const dni = box.querySelector('[data-pddni]').value.replace(/\D/g, '');
      const cel = box.querySelector('[data-pdcel]').value.replace(/\D/g, '');
      if (!dni && !cel) return H.toast('Escribe el DNI o carnet que sale en la guía (o el celular).');
      if (dni && !/^\d{8,12}$/.test(dni)) return H.toast('El DNI tiene 8 números y el carnet de extranjería 9 (o 12).');
      bu.disabled = true;
      try {
        const r = await H.api('POST', `/stores/${x.store_id}/envios/cruzar`, { ...x.guia, dni, celular: cel || x.guia.celular, foto_key: x.foto_key, pend_id: x.id });
        if (r.ok) return trasResolver(content, x.id, r);
        CB.pd.msg[x.id] = r.text;
        await cargarPend(content, true);
        drawPend(content);
      } catch (er) {
        bu.disabled = false;
        H.toast(er.message);
      }
      return;
    }
    const le = ev.target.closest('[data-pdleer]');
    if (le) {
      le.disabled = true;
      le.innerHTML = '<span class="spin"></span> Leyendo…';
      try {
        const r = await H.api('POST', `/guias-pend/${le.dataset.pdleer}/leer`);
        if (r.ok) return trasResolver(content, Number(le.dataset.pdleer), r);
        CB.pd.msg[le.dataset.pdleer] = r.text;
        await cargarPend(content, true);
        drawPend(content);
      } catch (er) {
        H.toast(er.message);
        drawPend(content);
      }
    }
  };
}

/* ---------- 📋 Control de guías: cada pedido agendado de MIS tiendas, por fecha, con su estado y su paso ---------- */
const ymd = (t) => new Date(t - 5 * 3600e3).toISOString().slice(0, 10);
function rangoControl() {
  const hoy = ymd(Date.now());
  if (CB.ctr === 'hoy') return [hoy, hoy];
  if (CB.ctr === 'ayer') return [ymd(Date.now() - 864e5), ymd(Date.now() - 864e5)];
  if (CB.ctr === 'rango') return [CB.ctd || hoy, CB.cth || hoy];
  const sem = ymd(Date.now() - 6 * 864e5);
  return [sem > '2026-12-06' ? sem : '2026-12-06', hoy];
}
async function cargarControl(content, quieto) {
  const [d0, d1] = rangoControl();
  if (!quieto) {
    CB.ct = { cargando: true };
    if (content) drawControl(content);
  }
  try {
    const d = await H.api('GET', `/control-guias?desde=${d0}&hasta=${d1}`);
    const sig = d.filas.map((f) => `${f.id}.${f.estado}.${f.proceso}`).join('|');
    if (quieto && sig === CB.ct?.sig) return;
    CB.ct = { ...d, sig };
  } catch (er) {
    if (!quieto) CB.ct = { error: er.message };
  }
  if (content && H.S.view === 'cobranzas' && CB.modo === 'control') drawControl(content);
}
const TONO = { ok: '#2E9E5E', espera: '#c78a0a', mal: '#c0392b' };
// Etapas del tablero por día (pedido de Jordan, 10 dic: «tipo lunes, todos los pedidos y su estado»)
const ETAPAS = [
  ['sin_guia', '📝 Sin guía', '#9a8a78'],
  ['camino', '🚚 En camino', '#2f6fd0'],
  ['agencia', '📦 En agencia', '#d9822b'],
  ['abonar', '💰 Falta abonar', '#b8860b'],
  ['recogido', '✅ Recogido', '#2E9E5E'],
  ['devuelto', '↩️ Devuelto', '#c0392b'],
];
const ETQ = Object.fromEntries(ETAPAS.map(([k, l, c]) => [k, { l, c }]));
const PASOS = ['sin_guia', 'camino', 'agencia', 'recogido'];
function baseCt(f) {
  const q = H.sinTildes(CB.q);
  if (CB.tienda && f.store_id !== CB.tienda) return false;
  if (q && !H.sinTildes(`${f.nombre} ${f.dni} ${f.celular} ${f.destino} ${f.number} ${f.guia} ${f.guia_codigo} ${f.producto}`).includes(q)) return false;
  return true;
}
function filtroCt(f) {
  if (!baseCt(f)) return false;
  if (CB.ctday && ymd(f.agendado) !== CB.ctday) return false;
  const k = CB.ctf;
  if (k === 'todo') return true;
  if (k === 'mal') return f.tono === 'mal';
  if (k === 'espera') return f.etapa !== 'sin_guia' && f.tono === 'espera';
  if (k === 'atrasado') return f.etapa === 'sin_guia' && f.dias_sin_guia >= 1;
  return f.etapa === k;
}
// Paso a paso de cada pedido: Agendado → Guía → En camino → En agencia → Recogido
function stepper(f) {
  if (f.etapa === 'devuelto') return '<span class="ctstep"><i class="on" style="--c:#c0392b"></i><b style="color:#c0392b">↩️ Devuelto</b></span>';
  const idx = f.etapa === 'abonar' ? 2 : PASOS.indexOf(f.etapa);
  const c = ETQ[f.etapa]?.c || '#888';
  return `<span class="ctstep" title="${e(ETQ[f.etapa]?.l || '')}">${PASOS.map((p, i) => `<i class="${i <= idx ? 'on' : ''}" style="--c:${c}"></i>`).join('')}<b style="color:${c}">${e(ETQ[f.etapa]?.l || '')}</b></span>`;
}
function drawControl(content) {
  const g = CB.ct;
  const dia = (t) => new Date(t).toLocaleDateString('es-PE', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'America/Lima' });
  const hm = (t) => new Date(t).toLocaleTimeString('es-PE', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Lima' });
  const mias = misTiendasDe(H.S.me);
  const head = `<div class="cobwrap ctwide">${modoBar()}
    <p class="rsub" style="margin:8px 0 10px">Cada pedido de provincia agendado (✅) de tus tiendas, día por día. Toca un día para ver sus pedidos y en qué estado está cada uno.</p>
    <div class="gscope"><span class="note">Tus tiendas: <b>${H.esc(mias.map((s) => s.name).join(', ') || '—')}</b></span>${candidatas(H.S.me).length > 1 ? '<button class="chip" data-mtpick>✏️ Elegir mis tiendas</button>' : ''}</div>
    ${CB.pick ? elegirHtml(H.S.me) : ''}
    <div class="rephead"><div class="seg">${[['desde', 'Última semana'], ['hoy', 'Hoy'], ['ayer', 'Ayer'], ['rango', 'Elegir fechas']].map(([k, l]) => `<button data-ctr="${k}" aria-pressed="${CB.ctr === k}">${l}</button>`).join('')}</div>
      <div class="repdates" ${CB.ctr === 'rango' ? '' : 'hidden'}><input type="date" id="ctd0" value="${e(rangoControl()[0])}"><span>a</span><input type="date" id="ctd1" value="${e(rangoControl()[1])}"></div>
      <span class="grow"></span><button class="iconbtn sm" data-ctre>↻ Actualizar</button></div>`;
  if (!g || g.cargando) return (content.innerHTML = `${head}<div class="empty"><span class="spin"></span></div></div>`);
  if (g.error) return (content.innerHTML = `${head}<div class="empty"><b>No se pudo cargar</b><span>${e(g.error)}</span></div></div>`);
  const base = g.filas.filter(baseCt);
  // Días con pedidos (tarjetas de arriba)
  const porDia = new Map();
  for (const f of base) {
    const k = ymd(f.agendado);
    if (!porDia.has(k)) porDia.set(k, []);
    porDia.get(k).push(f);
  }
  if (CB.ctday && !porDia.has(CB.ctday)) CB.ctday = '';
  const dias = [...porDia.keys()].sort().reverse();
  const hoyK = ymd(Date.now());
  const ayerK = ymd(Date.now() - 864e5);
  const nomDia = (k) => (k === hoyK ? 'Hoy' : k === ayerK ? 'Ayer' : new Date(Date.parse(k + 'T12:00:00-05:00')).toLocaleDateString('es-PE', { weekday: 'long', timeZone: 'America/Lima' }));
  const numDia = (k) => new Date(Date.parse(k + 'T12:00:00-05:00')).toLocaleDateString('es-PE', { day: 'numeric', month: 'short', timeZone: 'America/Lima' });
  const barra = (l) => `<span class="ctbar">${ETAPAS.map(([k, , c]) => {
    const n = l.filter((f) => f.etapa === k).length;
    return n ? `<i style="flex:${n};background:${c}" title="${n} ${e(ETQ[k].l)}"></i>` : '';
  }).join('')}</span>`;
  const mini = (l) => ETAPAS.map(([k, lab]) => {
    const n = l.filter((f) => f.etapa === k).length;
    return n ? `<span>${lab.split(' ')[0]} ${n}</span>` : '';
  }).join('');
  const strip = `<div class="ctdays">
    <button class="ctdaycard${!CB.ctday ? ' sel' : ''}" data-ctday=""><span class="ctdn">Todos</span><b>${base.length}</b><small>pedidos</small>${barra(base)}<span class="ctmini">${mini(base)}</span></button>
    ${dias.map((k) => {
      const l = porDia.get(k);
      const sg = l.filter((f) => f.etapa === 'sin_guia').length;
      return `<button class="ctdaycard${CB.ctday === k ? ' sel' : ''}${sg && k < hoyK ? ' warn' : ''}" data-ctday="${k}"><span class="ctdn">${e(nomDia(k))}</span><small>${e(numDia(k))}</small><b>${l.length}</b>${barra(l)}<span class="ctmini">${mini(l)}</span>${sg && k < hoyK ? `<em>${sg} sin guía</em>` : ''}</button>`;
    }).join('')}
  </div>`;
  const sel = CB.ctday ? porDia.get(CB.ctday) || [] : base;
  const n = (k) => sel.filter((f) => f.etapa === k).length;
  const saldo = sel.reduce((s, f) => s + (f.saldo || 0), 0);
  const vendido = sel.reduce((s, f) => s + (f.total || 0), 0);
  const tiles = `<div class="cobtiles cttiles">
    <button class="cobtile" data-ctf="todo"><b>${sel.length}</b><span>${CB.ctday ? `Agendados ${e(nomDia(CB.ctday).toLowerCase())}` : 'Agendados'}</span></button>
    ${ETAPAS.map(([k, l, c]) => (n(k) || ['sin_guia', 'camino', 'agencia', 'recogido'].includes(k) ? `<button class="cobtile" data-ctf="${k}" style="--c:${c}"><b style="color:${c}">${n(k)}</b><span>${l}</span></button>` : '')).join('')}
    <div class="cobtile ctmoney"><b>${soles(saldo)}</b><span>💰 Por cobrar · vendido ${soles(vendido)}</span></div>
  </div>`;
  const cnt = (k) => sel.filter((f) => (k === 'todo' ? true : k === 'mal' ? f.tono === 'mal' : k === 'espera' ? f.etapa !== 'sin_guia' && f.tono === 'espera' : k === 'atrasado' ? f.etapa === 'sin_guia' && f.dias_sin_guia >= 1 : f.etapa === k)).length;
  const chips = [['todo', 'Todos'], ...ETAPAS.map(([k, l]) => [k, l]), ['atrasado', '⏰ Sin guía de días antes'], ['espera', '⏳ No contesta el aviso'], ['mal', '❌ Con problema']]
    .filter(([k]) => k === 'todo' || cnt(k) || CB.ctf === k)
    .map(([k, l]) => `<button class="chip" data-ctf="${k}" aria-pressed="${CB.ctf === k}">${l} <span class="n">${cnt(k) || ''}</span></button>`).join('');
  const filas = g.filas.filter(filtroCt);
  const grupos = new Map();
  for (const f of filas) {
    const k = ymd(f.agendado);
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push(f);
  }
  const tabla = (l) => `<div class="rtable ctable"><table><thead><tr><th>Hora</th><th>Clienta</th><th>Destino</th><th>Pedido</th><th>Estado</th><th>Proceso</th></tr></thead><tbody>
      ${l.map((f) => `<tr ${f.chat_id ? `data-ctchat="${f.chat_id}" data-ctstore="${f.store_id}"` : ''}>
        <td class="mono">${hm(f.agendado)}</td>
        <td><b>${e(f.nombre || '—')}</b><br><small class="mono">${e(f.dni || '—')}</small></td>
        <td>${e(f.destino || '—')}${f.courier === 'Olva' ? ' <span class="ctolva">Olva</span>' : ''}</td>
        <td><span class="mono">#${f.number}</span>${g.tiendas.length > 1 ? ` <small class="cobst" style="--c:${e(f.color || '#888')}">${e(f.tienda)}</small>` : ''}<br><small>${e(f.producto || '—')}</small>${f.saldo ? `<br><small class="note">Saldo ${soles(f.saldo)}</small>` : ''}</td>
        <td>${stepper(f)}${f.etapa === 'sin_guia' && f.dias_sin_guia >= 1 ? `<br><small style="color:#c0392b">⏰ ${f.dias_sin_guia} día${f.dias_sin_guia === 1 ? '' : 's'} sin guía</small>` : ''}${f.guia_codigo ? `<br><small class="mono">${e(f.guia)} · ${e(f.guia_codigo)}</small>` : ''}</td>
        <td><span style="color:${TONO[f.tono]}">${e(f.proceso)}</span></td>
      </tr>`).join('')}</tbody></table></div>`;
  content.innerHTML = `${head}
    ${strip}
    ${tiles}
    <div class="cobbar">
      <div class="search"><span aria-hidden="true">⌕</span><input id="cobq" type="search" placeholder="Buscar nombre, DNI, destino, pedido" value="${e(CB.q)}" autocomplete="off"></div>
      ${g.tiendas.length > 1 ? `<select id="cobt" aria-label="Tienda"><option value="0">Todas mis tiendas</option>${g.tiendas.map((t) => `<option value="${t.id}" ${CB.tienda === t.id ? 'selected' : ''}>${e(t.name)}</option>`).join('')}</select>` : ''}
    </div>
    <div class="chips" style="margin:8px 0 10px">${chips}</div>
    ${filas.length ? (CB.ctday ? tabla(filas) : [...grupos.entries()].map(([k, l]) => `<h4 class="ctday">${e(nomDia(k))} · ${e(numDia(k))} · ${l.length} pedido${l.length === 1 ? '' : 's'}</h4>${tabla(l)}`).join('')) : '<div class="empty"><b>Nada aquí</b><span>Prueba con otro día u otro estado.</span></div>'}
  </div>`;
  const q = content.querySelector('#cobq');
  let deb;
  q.oninput = () => {
    CB.q = q.value.trim();
    clearTimeout(deb);
    deb = setTimeout(() => {
      drawControl(content);
      const n = content.querySelector('#cobq');
      n.focus();
      n.setSelectionRange(n.value.length, n.value.length);
    }, 250);
  };
  const ts = content.querySelector('#cobt');
  if (ts) ts.onchange = () => ((CB.tienda = Number(ts.value)), drawControl(content));
  const d0 = content.querySelector('#ctd0');
  const d1 = content.querySelector('#ctd1');
  if (d0) d0.onchange = d1.onchange = () => ((CB.ctd = d0.value), (CB.cth = d1.value), cargarControl(content));
  content.onclick = async (ev) => {
    const m = ev.target.closest('[data-cobmodo]');
    if (m) return cambiarModo(content, m.dataset.cobmodo);
    if (ev.target.closest('[data-mtpick]')) return ((CB.pick = !CB.pick), drawControl(content));
    if (ev.target.closest('[data-mtx]')) return ((CB.pick = false), drawControl(content));
    if (ev.target.closest('[data-mtsave]')) {
      try {
        await guardarElegidas(content, H);
        CB.pick = false;
        return cargarControl(content);
      } catch (er) {
        return H.toast(er.message);
      }
    }
    if (ev.target.closest('[data-ctre]')) return cargarControl(content);
    const rr = ev.target.closest('[data-ctr]');
    if (rr) return ((CB.ctr = rr.dataset.ctr), cargarControl(content));
    const dd = ev.target.closest('[data-ctday]');
    if (dd) return ((CB.ctday = dd.dataset.ctday), (CB.ctf = 'todo'), drawControl(content));
    const f = ev.target.closest('[data-ctf]');
    if (f) return ((CB.ctf = f.dataset.ctf), drawControl(content));
    const row = ev.target.closest('[data-ctchat]');
    if (row && !ev.target.closest('input,select')) H.openIn(Number(row.dataset.ctstore), Number(row.dataset.ctchat), 'provincia');
  };
}
/* ---------- 📋 Para hacer hoy (30 dic, pedido de Jordan): lo que le toca a la asesora con provincia, en casilleros ----------
   🔑 Piden su clave · 🆘 Quejas y problemas · 📞 En agencia 5+ días sin pagar (llamar) · 🚚 Retrasados en camino (el
   sistema les avisa solo) · 📝 Sin guía 2+ días (revisión interna: solo dueño). Arriba la franja: cuántas van y cuántas faltan. */
const EN_AG = ['en_agencia', 'falta_abonar'];
const hoy0 = () => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};
const NOCONT_H = 4; // «No contestó»: a las 4 h vuelve a salir para llamarla otra vez (en otro turno a veces contesta)
function grupos(L) {
  const h0 = hoy0();
  const t = Date.now();
  const q = H.sinTildes(CB.q);
  const G = { clave: [], quejas: [], llamar: [], camino: [], guia: [], guiaViejos: [], hecho: { clave: [], quejas: [], llamar: [] } };
  for (const x of L) {
    if (CB.tienda && x.store_id !== CB.tienda) continue;
    if (q && !H.sinTildes(`${x.nombre} ${x.chat_name} ${x.celular} ${x.dni} ${x.sede} ${x.guia_codigo} ${x.guia}`).includes(q)) continue;
    const ag = EN_AG.includes(x.status);
    const llamoHoy = x.llamada_at >= h0;
    if (x.resuelto_at >= h0 && !x.resolver_at) G.hecho.quejas.push(x);
    if (x.clave_dada_at >= h0 && !x.pide_clave && (ag || x.status === 'recogido')) G.hecho.clave.push(x);
    // Ya recogió (o no recogió): su queja vieja no cuenta; solo si se quejó después de recoger
    if (x.resolver_at && (!cerrado(x) || x.resolver_at > (x.status_at || 0))) G.quejas.push(x);
    else if (cerrado(x)) continue;
    else if (x.pide_clave) G.clave.push(x);
    else if (ag && !x.clave_dada && dias(x.status_at) >= 5) {
      const espera = x.recoge_at && x.recoge_at > t;
      const nc = x.llamada_res === 'no_contesto' && t - x.llamada_at < NOCONT_H * 36e5;
      if (llamoHoy) G.hecho.llamar.push(x);
      if (!espera && !nc && x.llamada_res !== 'no_quiere') G.llamar.push(x);
    } else if (['enviado', 'en_camino'].includes(x.status) && !x.aviso_espera && dias(x.enviado_at || x.status_at) >= 3 && !/destino|reparto/i.test(x.guia_estado || '')) G.camino.push(x);
    else if (x.status === 'validado' && dias(x.status_at) >= 2) (dias(x.status_at) > 10 ? G.guiaViejos.push(x) : G.guia.push(x));
  }
  const antiguo = (k) => (a, b) => (a[k] || 0) - (b[k] || 0);
  G.clave.sort((a, b) => b.clave_pagado - a.clave_pagado || antiguo('clave_at')(a, b));
  G.quejas.sort(antiguo('resolver_at'));
  G.llamar.sort(antiguo('status_at'));
  G.camino.sort((a, b) => (a.enviado_at || a.status_at) - (b.enviado_at || b.status_at));
  G.guia.sort(antiguo('status_at'));
  return G;
}
const PH = [
  ['clave', 'URGENTE', '#E5484D', 'Piden su clave', (G) => `${G.clave.filter((x) => x.clave_pagado).length} ya pagaron: pásales su clave`],
  ['quejas', 'RESOLVER', '#F0803C', 'Quejas y problemas', () => 'Clave incorrecta, otra persona recoge, cambio de agencia, no llegó'],
  ['llamar', 'LLAMAR', '#E5A50A', 'En agencia 5+ días sin pagar', (G) => `${G.llamar.filter((x) => !x.last_msg_at || dias(x.last_msg_at) >= 3).length} no escriben hace 3+ días`],
  ['camino', 'AUTOMÁTICO', '#3E8BE0', 'Retrasados en camino', () => 'El sistema les avisa sola la demora. No cuenta para ti.'],
  ['guia', 'REVISIÓN INTERNA', '#8E6FD8', 'Sin guía 2+ días', (G) => `¿Falló el registro, salió sin subir la guía o no se empacó?${G.guiaViejos.length ? ` · ${G.guiaViejos.length} más viejos de 10 días (al final)` : ''}`],
];
function hacerHtml(d, G) {
  const pend = G.clave.length + G.quejas.length + G.llamar.length;
  const hechas = new Set([...G.hecho.clave, ...G.hecho.quejas, ...G.hecho.llamar].map((x) => x.id)).size;
  const total = pend + hechas;
  const pct = total ? Math.round((hechas / total) * 100) : 100;
  const cobrar = [...G.clave, ...G.llamar].reduce((s, x) => s + (x.saldo || 0), 0);
  const por = {};
  for (const x of G.hecho.llamar) if (x.llamada_por) por[x.llamada_por] = (por[x.llamada_por] || 0) + 1;
  const casillas = PH.filter(([k]) => k !== 'guia' || d.interno);
  if (!casillas.find(([k]) => k === CB.hf)) CB.hf = 'clave';
  const monto = (k) => soles((G[k] || []).reduce((s, x) => s + (x.saldo || 0), 0));
  return `<section class="phfranja" aria-label="Lo de hoy">
      <div class="phhola">👋 ${d.yo ? `${e(d.yo)}, hoy` : 'Hoy'} tienes clientas de provincia por gestionar</div>
      <div class="phnum"><b>${hechas}</b> <span>de ${total}</span> <em>gestionadas · ${pend ? `<strong class="bad">faltan ${pend}</strong>` : '<strong class="ok">¡todo al día!</strong>'}${cobrar ? ` · por cobrar <strong>${soles(cobrar)}</strong>` : ''}</em></div>
      <div class="phbar" role="img" aria-label="${hechas} de ${total} gestionadas"><i style="width:${pct}%"></i></div>
      <div class="phhoy">Hoy: ${G.hecho.clave.length} clave${G.hecho.clave.length === 1 ? '' : 's'} enviada${G.hecho.clave.length === 1 ? '' : 's'} · ${G.hecho.quejas.length} queja${G.hecho.quejas.length === 1 ? '' : 's'} resuelta${G.hecho.quejas.length === 1 ? '' : 's'} · ${G.hecho.llamar.length} llamada${G.hecho.llamar.length === 1 ? '' : 's'}${Object.keys(por).length ? ` (${Object.entries(por).map(([n, k]) => `${e(n)} ${k}`).join(', ')})` : ''}</div>
    </section>
    <div class="phcards">${casillas.map(([k, tag, col, tit, sub]) => `<button class="phcard" data-phf="${k}" aria-pressed="${CB.hf === k}" style="--c:${col}">
        <span class="phtag">${tag}</span><span class="phtit">${tit}</span>
        <span class="phn"><b>${G[k].length}</b> <small>${k === 'guia' ? '' : monto(k)}</small></span>
        <span class="phsub">${e(sub(G))}</span></button>`).join('')}</div>`;
}
const fechaDia = (n) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d;
};
const ymdLocal = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function diasElegir(x) {
  const opts = [];
  for (let n = 0; opts.length < 6 && n < 9; n++) {
    const d = fechaDia(n);
    if (d.getDay() === 0) continue; // domingo no atienden las agencias para nosotros
    opts.push([ymdLocal(d), n === 0 ? 'Hoy' : n === 1 ? 'Mañana' : d.toLocaleDateString('es-PE', { weekday: 'short', day: 'numeric' })]);
  }
  return `<span class="phdias">¿Qué día va? ${opts.map(([v, l]) => `<button class="iconbtn sm" data-phdd="${x.chat_id}:${x.store_id}:${v}">${l}</button>`).join('')}<button class="iconbtn sm" data-phdia="0" aria-label="Cerrar">✕</button></span>`;
}
const motivoGuia = (x) => {
  if (x.guia_error) return `⚠️ Shalom no la registró: ${String(x.guia_error).slice(0, 90)}`;
  if (x.desp === 'stock') return '❌ Marcado: falta stock';
  if (x.desp === 'cancelo') return '🚫 Marcado: canceló';
  if (x.desp === 'reprog') return '📅 Marcado: reprogramado';
  if (x.desp === 'salio' && x.courier === 'olva') return `📦 Empacado ${x.desp_at ? hora(x.desp_at) : ''} · Olva: falta subir la boleta`;
  if (x.desp === 'salio') return `📦 Empacado ${x.desp_at ? hora(x.desp_at) : ''} · nadie lo registró en Shalom (¿salió con guía a mano sin subir?)`;
  if (x.etiqueta_at) return `🏷️ Etiqueta impresa ${hora(x.etiqueta_at)} · nunca se empacó`;
  return '🏷️ Nunca se imprimió su etiqueta';
};
function filaHacer(x, k, tname, d, hecho) {
  const t = tname[x.store_id];
  const nombre = x.nombre || x.chat_name || x.celular || 'Sin nombre';
  const tel = String(x.celular || x.wa_id || '').replace(/\D/g, '');
  const ndias = k === 'clave' ? hace(x.clave_at) : k === 'quejas' ? hace(x.resolver_at) : k === 'camino' ? `${dias(x.enviado_at || x.status_at)} d` : `${dias(x.status_at)} d`;
  const lbl = { clave: 'esperando', quejas: 'esperando', llamar: 'en agencia', camino: 'en camino', guia: 'sin guía' }[k];
  let info = '';
  let btns = '';
  if (k === 'clave') {
    info = x.clave_pagado ? (x.saldo ? '💸 Mandó su pago · revísalo y pásale la clave' : '✅ Pagado · pásale la clave') : `💰 Pide su clave pero falta que pague ${soles(x.saldo)}`;
    if (hecho) info = `🔑✅ Clave enviada ${hora(x.clave_dada_at)}`;
    else if (x.clave_recojo && x.clave_pagado) btns = `<button class="iconbtn sm btn-solid" data-phclave="${x.chat_id}:${x.store_id}:${e(x.clave_recojo)}">📤 Enviar clave ${e(x.clave_recojo)}</button>`;
  } else if (k === 'quejas') {
    info = hecho ? '✅ Resuelta hoy' : `🆘 ${e(RESM[x.resolver_motivo] || RESM.asesora)}${x.resolver_txt ? ` · «${e(String(x.resolver_txt).slice(0, 80))}»` : ''}`;
    if (!hecho) btns = `<button class="iconbtn sm btn-solid" data-phres="${x.chat_id}">✅ Ya lo resolví</button>`;
  } else if (k === 'llamar') {
    const ult = x.llamada_at ? `📞 ${e(x.llamada_por || 'Equipo')}: ${x.llamada_res === 'va_dia' ? 'va a recoger' : x.llamada_res === 'no_quiere' ? 'ya no quiere' : 'no contestó'} (${hora(x.llamada_at)})` : '';
    info = `${x.last_msg_at ? `Última vez que escribió: hace ${hace(x.last_msg_at)}` : 'Nunca escribió'}${ult ? ` · ${ult}` : ''}${x.recoge_at ? ` · 📅 recoge ${new Date(x.recoge_at).toLocaleDateString('es-PE', { weekday: 'short', day: 'numeric' })}` : ''}`;
    if (!hecho || x.llamada_res === 'no_contesto') {
      btns = CB.phdia === x.chat_id
        ? diasElegir(x)
        : `${tel ? `<a class="iconbtn sm btn-solid" href="tel:+${tel}">📞 Llamar</a>` : ''}<button class="iconbtn sm" data-phdia="${x.chat_id}">📅 Va el día…</button><button class="iconbtn sm" data-phll="${x.chat_id}:${x.store_id}:no_contesto">📵 No contestó</button><button class="iconbtn sm danger" data-phll="${x.chat_id}:${x.store_id}:no_quiere">🚫 Ya no quiere</button>`;
    }
  } else if (k === 'camino') {
    const dd = dias(x.enviado_at || x.status_at);
    info = `${x.courier === 'olva' ? 'Olva' : 'Shalom'}: ${e(x.guia_estado || 'en camino')} · ${x.demora_at ? `✅ Avisada sola de la demora (${hora(x.demora_at)})` : '⏳ Se le avisará sola la demora apenas su chat esté abierto'}${dd >= 8 ? ' · ⚠️ 8+ días: reclama a Shalom' : ''}`;
  } else {
    info = motivoGuia(x);
  }
  return `<div class="phrow${hecho ? ' done' : ''}" ${x.chat_id ? `data-cobchat="${x.chat_id}" data-cobstore="${x.store_id}" data-cobst="provincia"` : ''}>
      <span class="av" style="background:${AV[(x.chat_id || x.id) % AV.length]}">${e(iniciales(nombre))}</span>
      <span class="phmid"><span class="cobtop"><b>${e(nombre)}</b>${d.tiendas.length > 1 ? `<span class="cobst" style="--c:${e(t?.color || '#888')}">${e(t?.name || '')} #${x.number}</span>` : ` <small>#${x.number}</small>`}</span>
        <span class="coblm">${e(x.sede || x.ciudad || '')}</span><span class="phinfo">${info}</span></span>
      <span class="phdd"><b>${ndias}</b><small>${lbl}</small></span>
      <span class="phsaldo"><b>${x.saldo ? soles(x.saldo) : 'Pagado'}</b><small>${x.saldo ? 'por cobrar' : ''}</small></span>
      <span class="phbtns">${btns}${x.chat_id ? `<button class="iconbtn sm" data-phabrir>💬 Chat</button>` : ''}</span>
    </div>`;
}
function listaHacer(d, G, tname) {
  const k = CB.hf;
  const pend = k === 'guia' ? [...G.guia, ...G.guiaViejos] : G[k] || [];
  const hechos = (G.hecho[k] || []).filter((x) => !pend.includes(x));
  const head = {
    clave: ['Piden su clave', 'Primero las que ya pagaron. Al enviarle la clave se quita de aquí.'],
    quejas: ['Quejas y problemas', 'Cada una dice qué pasó. Cuando lo arregles, toca «Ya lo resolví».'],
    llamar: ['En agencia 5+ días sin pagar', 'Llámalas de la más antigua a la más nueva y toca el resultado para que cuente. Las que no contestan vuelven a salir a las 4 horas.'],
    camino: ['Retrasados en camino · automático', 'A los 3 días en tránsito el sistema le escribe sola (si su chat está abierto) para que no se preocupe y la ventana de 24 h no se cierre. Solo intervienes si pasan 8 días.'],
    guia: ['Sin guía 2+ días · revisión interna', 'Agendados que no tienen guía. Cada uno dice dónde se quedó.'],
  }[k];
  return `<section class="phlist" aria-label="${e(head[0])}"><div class="phlhead"><b>${e(head[0])} · ${pend.length}</b><span>${e(head[1])}</span></div>
    ${pend.length || hechos.length ? [...pend.slice(0, 300).map((x) => filaHacer(x, k, tname, d, false)), ...hechos.map((x) => filaHacer(x, k, tname, d, true))].join('') : '<div class="empty"><b>Nada aquí</b><span>Todo al día en este casillero.</span></div>'}</section>`;
}
async function recargar(content) {
  CB.data = await H.api('GET', '/cobranzas');
  CB.sig = firma(CB.data);
  draw(content);
}
function clicHacer(content, ev) {
  const f = ev.target.closest('[data-phf]');
  if (f) return ((CB.hf = f.dataset.phf), (CB.phdia = 0), draw(content), true);
  const di = ev.target.closest('[data-phdia]');
  if (di) return ((CB.phdia = Number(di.dataset.phdia)), draw(content), true);
  if (ev.target.closest('a[href^="tel:"]')) return true;
  const ab = ev.target.closest('[data-phabrir]');
  if (ab) {
    const r = ab.closest('[data-cobchat]');
    H.openIn(Number(r.dataset.cobstore), Number(r.dataset.cobchat), 'provincia');
    return true;
  }
  const ll = ev.target.closest('[data-phll],[data-phdd]');
  if (ll) {
    const [chat, , a] = (ll.dataset.phll || ll.dataset.phdd).split(':');
    const body = ll.dataset.phdd ? { label: 'PROVINCIA', result: 'va_dia', dia: a } : { label: 'PROVINCIA', result: a };
    if (body.result === 'no_quiere' && !confirm('¿Segura que ya no quiere su pedido? Queda anotado en el pedido.')) return true;
    ll.disabled = true;
    H.api('POST', `/chats/${chat}/llamada`, body)
      .then(() => ((CB.phdia = 0), H.toast(body.result === 'va_dia' ? '📅 Anotado: se le recuerda ese día' : 'Listo, quedó anotado'), recargar(content)))
      .catch((er) => ((ll.disabled = false), H.toast(er.message)));
    return true;
  }
  const cl = ev.target.closest('[data-phclave]');
  if (cl) {
    const [chat, , clave] = cl.dataset.phclave.split(':');
    const text = `🔑 Tu clave para recoger tu pedido en la agencia es: *${clave}*\nLlévala junto con tu DNI 🪪\n\n📸 Cuando lo recojas, tómale una fotito a tu pedido y envíanosla por aquí para compartirla en nuestras redes 💕`;
    cl.disabled = true;
    H.api('POST', `/chats/${chat}/messages`, { text })
      .then(() => (H.toast('🔑 Clave enviada'), recargar(content)))
      .catch((er) => ((cl.disabled = false), H.toast(er.message)));
    return true;
  }
  const rs = ev.target.closest('[data-phres]');
  if (rs) {
    rs.disabled = true;
    H.api('POST', `/chats/${rs.dataset.phres}/resolver`, {})
      .then(() => (H.toast('✅ Resuelto'), recargar(content)))
      .catch((er) => ((rs.disabled = false), H.toast(er.message)));
    return true;
  }
  return false;
}

function cambiarModo(content, modo) {
  if (CB.modo === modo) return;
  CB.modo = modo;
  CB.q = '';
  if (modo === 'control') return cargarControl(content);
  if (modo === 'pend') return cargarPend(content);
  draw(content);
}

function draw(content) {
  if (CB.modo === 'control') return drawControl(content);
  if (CB.modo === 'pend') return CB.pd ? drawPend(content) : cargarPend(content);
  const d = CB.data;
  const tname = Object.fromEntries(d.tiendas.map((t) => [t.id, t]));
  const L = porClienta(d.lista);
  const cnt = (f) => filtrar(L, f).length;
  const lista = filtrar(L).sort((a, b) => ((!!b.resolver_at) - (!!a.resolver_at)) || (b.pide_clave - a.pide_clave) || (b.pago_antes - a.pago_antes) || (b.escribio - a.escribio) || ((b.unread > 0) - (a.unread > 0)) || ((b.last_msg_at || 0) - (a.last_msg_at || 0)));
  const porCobrar = filtrar(L, 'todo').reduce((s, x) => s + (['en_agencia', 'falta_abonar'].includes(x.status) ? x.saldo : 0), 0);
  const chips = [['todo', 'En proceso'], ['res', '🆘 Quejas y problemas'], ['clave', '🔑 Piden su clave'], ['guia', '📝 Por enviar guía'], ['camino', '🚚 En camino'], ['agencia', '📦 En agencia'], ['abonar', '💰 Falta abonar'], ['siete', '📞 7+ días en agencia'], ['dada', '🔑✅ Clave enviada'], ['recogido', '✅ Recogieron'], ['no_recogido', '↩️ No recogieron']];
  const G = grupos(L);
  CB.pendN = G.clave.length + G.quejas.length + G.llamar.length;
  const barra = `<div class="cobbar">
      <div class="search"><span aria-hidden="true">⌕</span><input id="cobq" type="search" placeholder="Buscar nombre, celular, DNI, código" value="${e(CB.q)}" autocomplete="off"></div>
      ${d.tiendas.length > 1 ? `<select id="cobt" aria-label="Tienda"><option value="0">Todas las tiendas</option>${d.tiendas.map((t) => `<option value="${t.id}" ${CB.tienda === t.id ? 'selected' : ''}>${e(t.name)}</option>`).join('')}</select>` : ''}
    </div>`;
  const manuales = `<div class="cobguias">
      <label class="iconbtn btn-solid cobupbtn${CB.subiendo ? ' off' : ''}"><input type="file" id="cobfotos" accept="image/*,.zip,application/zip" multiple hidden ${CB.subiendo ? 'disabled' : ''}>📸 Subir fotos de guías hechas a mano</label>
      <label class="iconbtn btn-solid cobupbtn${CB.ob?.cargando ? ' off' : ''}"><input type="file" id="cobolva" accept="image/*" hidden>🧾 Boleta de Olva</label>
      <span>Las guías de Shalom se crean solas en Despacho al registrar lo empacado. Aquí solo subes las que se hicieron a mano en el mostrador (sueltas o la carpeta .zip de WhatsApp) y las boletas de Olva.</span>
    </div>
    ${panelOlva()}
    ${panelSubida()}`;
  if (CB.modo === 'hacer') {
    content.innerHTML = `<div class="cobwrap">${modoBar()}${manuales}${hacerHtml(d, G, tname)}${barra}${listaHacer(d, G, tname)}</div>`;
    return enlazar(content, L);
  }
  content.innerHTML = `<div class="cobwrap">${modoBar()}
    <p class="rsub" style="margin:8px 0 10px">Seguimiento de todas tus tiendas juntas: las clientas de provincia desde que las agendas hasta que recogen. Solo para mirar; el trabajo del día está en «Para hacer hoy».</p>
    <div class="cobtiles">
      ${cnt('res') ? `<button class="cobtile res" data-cobf="res"><b>${cnt('res')}</b><span>🆘 Quejas y problemas</span></button>` : ''}
      <button class="cobtile key" data-cobf="clave"><b>${cnt('clave')}</b><span>🔑 Piden su clave</span></button>
      <button class="cobtile" data-cobf="guia"><b>${cnt('guia')}</b><span>📝 Por enviar guía</span></button>
      <button class="cobtile" data-cobf="agencia"><b>${cnt('agencia')}</b><span>📦 En agencia</span></button>
      <button class="cobtile" data-cobf="dada"><b>${cnt('dada')}</b><span>🔑✅ Clave enviada${filtrar(L, 'dada').filter((x) => x.escribio).length ? ` · <em style="color:#c0392b;font-style:normal">💬 ${filtrar(L, 'dada').filter((x) => x.escribio).length} escribieron</em>` : ''}</span></button>
      <div class="cobtile"><b>${soles(porCobrar)}</b><span>Por cobrar en agencia</span></div>
    </div>
    ${manuales}
    ${barra}
    <div class="chips" style="margin:8px 0 10px">${chips.map(([k, l]) => `<button class="chip${k === 'clave' ? ' keychip' : ''}" data-cobf="${k}" aria-pressed="${CB.f === k}">${l} <span class="n">${cnt(k) || ''}</span></button>`).join('')}</div>
    <div class="cobinbox">${lista.length ? lista.slice(0, 500).map((x) => {
      const t = tname[x.store_id];
      const s = estado(x);
      const [stx, col] = ST[s];
      const dd = x.status === 'en_agencia' ? dias(x.status_at) : null;
      const nombre = x.nombre || x.chat_name || x.celular || 'Sin nombre';
      return `<button class="cobitem${x.pide_clave ? ' key' : ''}${x.resolver_at ? ' res' : ''}" ${x.chat_id ? `data-cobchat="${x.chat_id}" data-cobstore="${x.store_id}" data-cobst="${s}"` : 'disabled'}>
        <span class="av" style="background:${AV[(x.chat_id || x.id) % AV.length]}">${e(iniciales(nombre))}</span>
        <span class="cobmid">
          <span class="cobtop"><b>${e(nombre)}</b>${d.tiendas.length > 1 ? `<span class="cobst" style="--c:${e(t?.color || '#888')}">${e(t?.name || '')}</span>` : ''}</span>
          <span class="coblm">${x.last_preview ? `${x.last_dir === 'out' ? 'Tú: ' : ''}${e(String(x.last_preview).slice(0, 90))}` : `${e(x.sede || x.ciudad || '')}`}</span>
          <span class="cobinfo">${x.pago_antes ? `<span class="keyb">💸 Mandó su pago · ${hace(x.pago_at)}</span>` : ''}${x.resolver_at ? `<span class="resb" title="${e(x.resolver_txt || '')}">🆘 ${e(RESM[x.resolver_motivo] || RESM.asesora)}</span>` : ''}<span class="cobpill" style="--c:${col}">${stx}${x.pide_clave ? ` · ${hace(x.clave_at)}` : dd != null ? ` · ${dd === 0 ? 'hoy' : `${dd} día${dd === 1 ? '' : 's'}`}` : ''}</span>${x.pide_clave ? (x.clave_pagado ? `<span class="shb">${x.saldo ? '💸 Mandó su pago · revísalo y pásale la clave' : '✅ Pagado · pásale la clave'}</span>` : `<span class="needb">💰 Falta que pague ${soles(x.saldo)}</span>`) : ''}${x.falta_dejar ? '<span class="needb">📦 Falta que Shalom reciba el paquete</span>' : ''}${x.recoge_at ? `<span class="shb">📅 Recoge ${new Date(x.recoge_at).toLocaleDateString('es-PE', { weekday: 'short', day: 'numeric' })}</span>` : ''}${dd >= 7 && !x.recoge_at ? '<span class="needb">📞 Llamar</span>' : ''}${s === 'dada' ? `<span class="${x.escribio ? 'needb' : 'shb'}">${x.escribio ? '💬 Escribió después de la clave' : `🔑 Clave dada hace ${hace(x.clave_dada_at)}`}</span>` : ''}${x.guia_codigo ? `<span class="cobcode">${e(x.guia_codigo)}</span>` : ''}${x.clave_recojo ? `<span class="cobcode">🔒 ${e(x.clave_recojo)}</span>` : ''}</span>
        </span>
        <span class="cobend"><small>${hora(x.last_msg_at)}</small>${x.unread ? `<span class="unread">${x.unread}</span>` : ''}<b class="${x.saldo ? '' : 'gpos'}">${x.saldo ? soles(x.saldo) : 'Pagado'}</b></span>
      </button>`;
    }).join('') : '<div class="empty"><b>Nada aquí</b><span>Cuando agendes con ✅ PROVINCIA o registres guías en Envíos, las clientas aparecen aquí solas.</span></div>'}</div></div>`;
  enlazar(content, L);
}

function enlazar(content, L) {
  const q = content.querySelector('#cobq');
  let deb;
  q.oninput = () => {
    CB.q = q.value.trim();
    clearTimeout(deb);
    deb = setTimeout(() => {
      draw(content);
      const n = content.querySelector('#cobq');
      n.focus();
      n.setSelectionRange(n.value.length, n.value.length);
    }, 250);
  };
  const ts = content.querySelector('#cobt');
  if (ts) ts.onchange = () => ((CB.tienda = Number(ts.value)), draw(content));
  const fi = content.querySelector('#cobfotos');
  if (fi) fi.onchange = () => {
    const files = [...fi.files];
    fi.value = '';
    if (files.length) subirGuias(content, files);
  };
  const fo = content.querySelector('#cobolva');
  if (fo) fo.onchange = () => {
    const f = fo.files[0];
    fo.value = '';
    if (f) subirBoleta(content, f);
  };
  // Lo escrito en las cajas ✏️ se guarda (no se pierde si la pantalla se refresca); Enter = revisar o registrar
  content.oninput = (ev) => {
    if (ev.target.matches?.('[data-obclave]') && CB.ob) CB.ob.clave = ev.target.value.replace(/\D/g, '').slice(0, 4);
    const t = ev.target.closest?.('[data-cgfx]');
    if (!t || !CB.cg) return;
    const [id, k] = t.dataset.cgfx.split(':');
    const f = ((CB.cg.fix ||= {})[id] ||= {});
    f[k] = t.value;
    if (k === 'dni') {
      const n = soloNum(t.value);
      const box = t.closest('.cgfrow');
      if (f.reniec && f.reniecDe !== n) delete f.reniec;
      if (box && (n.length === 8) !== !!box.querySelector('[data-cgrev]')) {
        drawCg(content);
        const el = content.querySelector(`[data-cgfx="${id}:dni"]`);
        if (el) el.focus(), el.setSelectionRange(el.value.length, el.value.length);
      }
    }
  };
  content.onkeydown = (ev) => {
    const t = ev.target.closest?.('[data-cgfx]');
    if (!t || ev.key !== 'Enter') return;
    ev.preventDefault();
    const [id, k] = t.dataset.cgfx.split(':');
    const f = CB.cg.fix[id] || {};
    if (k === 'dni' && soloNum(t.value).length === 8 && !f.reniec) return revisarDni(content, Number(id));
    if (k === 'agq') return buscarAgencia(content, Number(id));
    return guardarArreglo(content, Number(id));
  };
  content.onclick = (ev) => {
    if (clicHacer(content, ev)) return;
    if (ev.target.closest('[data-obx]')) return ((CB.ob = null), draw(content));
    if (ev.target.closest('[data-obenviar]')) {
      const cl = CB.ob?.clave || '';
      if (cl && !/^\d{4}$/.test(cl)) return H.toast('La clave de recojo son 4 números.');
      if (!cl && !confirm('No pusiste la clave de recojo de Olva. ¿Registrar igual sin clave?')) return;
      return enviarOlva(content);
    }
    const om = ev.target.closest('[data-obmodo]');
    if (om) {
      const [i, m] = om.dataset.obmodo.split(':');
      CB.ob.envios[Number(i)].modo = m;
      return draw(content);
    }
    const op = ev.target.closest('[data-obpick]');
    if (op) {
      const [i, j] = op.dataset.obpick.split(':').map(Number);
      const x = CB.ob.envios[i];
      x.pick = x.candidatos[j];
      x.sel = true;
      return draw(content);
    }
    const os = ev.target.closest('[data-obsel]');
    if (os) {
      CB.ob.envios[Number(os.dataset.obsel)].sel = os.checked;
      return draw(content);
    }
    const mo = ev.target.closest('[data-cobmodo]');
    if (mo) return cambiarModo(content, mo.dataset.cobmodo);
    if (ev.target.closest('[data-cobupx]')) return ((CB.up = null), draw(content));
    if (ev.target.closest('[data-cgopen]')) return abrirCrear(content);
    if (ev.target.closest('[data-cgx]')) return ((CB.cg = null), draw(content));
    if (ev.target.closest('[data-cgcrear]')) return crearSel(content);
    if (ev.target.closest('[data-cgtodo]')) {
      const g = CB.cg;
      if (g.sel.size) g.sel.clear();
      else for (const x of g.lista) if (sePuede(x)) g.sel.add(x.order_id);
      g.tramo = null;
      return refrescarSel(content);
    }
    const up = ev.target.closest('[data-cgup]');
    if (up) {
      const enRango = CB.cg.rango;
      marcarHastaArriba(CB.cg, Number(up.dataset.cgup));
      return enRango ? drawCg(content) : refrescarSel(content);
    }
    if (ev.target.closest('[data-cgrango]')) {
      const g = CB.cg;
      if (!g.rango) Object.assign(g, { rango: true, ancla: null });
      return drawCg(content);
    }
    if (ev.target.closest('[data-cgrangox]')) return (Object.assign(CB.cg, { rango: false, ancla: null }), drawCg(content));
    if (ev.target.closest('[data-cgmarcar]')) {
      const g = CB.cg;
      const N = g.lista.length;
      const a = Number(content.querySelector('#cgdel')?.value);
      const b = Number(content.querySelector('#cgal')?.value);
      if (!Number.isInteger(a) || !Number.isInteger(b) || a < 1 || b < 1 || a > N || b > N) return H.toast(`Escribe dos números de fila entre 1 y ${N}.`);
      marcarTramo(g, a - 1, b - 1);
      return refrescarSel(content);
    }
    const ct = ev.target.closest('[data-cgcta]');
    if (ct) return elegirCuenta(content, Number(ct.dataset.cgcta));
    // ✈️/🚛 Selva y Arequipa salen por aéreo; aquí se puede cambiar un pedido
    const via = ev.target.closest('[data-cgvia]');
    if (via) {
      const x = CB.cg.lista.find((y) => y.order_id === Number(via.dataset.cgvia));
      if (!x || (x.aereo && !confirm(`¿Mandar el pedido #${x.number} de ${x.nombre || ''} por TIERRA? Puede demorar varios días más.`))) return;
      via.disabled = true;
      return H.api('POST', '/guias-pro/tierra', { order_id: x.order_id, store_id: x.store_id, tierra: x.aereo })
        .then((r) => (Object.assign(x, r.fila), drawCg(content)))
        .catch((er) => ((via.disabled = false), H.toast(er.message)));
    }
    // ✏️ Arreglar el DNI al costado
    const rv = ev.target.closest('[data-cgrev]');
    if (rv) return revisarDni(content, Number(rv.dataset.cgrev));
    const okb = ev.target.closest('[data-cgok]');
    if (okb) return guardarArreglo(content, Number(okb.dataset.cgok));
    const sg = ev.target.closest('[data-cgsug]');
    if (sg) {
      const [id, k, n] = sg.dataset.cgsug.split(':');
      const f = (CB.cg.fix[id] ||= {});
      f[k] = n;
      if (k === 'dni') delete f.reniec;
      return k === 'dni' && n.length === 8 ? revisarDni(content, Number(id)) : drawCg(content);
    }
    const agb = ev.target.closest('[data-cgagb]');
    if (agb) return buscarAgencia(content, Number(agb.dataset.cgagb));
    const agp = ev.target.closest('[data-cgagp]');
    if (agp) {
      const [id, aid] = agp.dataset.cgagp.split(':').map(Number);
      const x = CB.cg.lista.find((y) => y.order_id === id);
      const f = (CB.cg.fix[id] ||= {});
      const a = (f.agres ?? x?.ag_sug ?? []).find((z) => z.id === aid);
      if (a) Object.assign(f, { agencia: a.id, agNom: a.sede, err: '' });
      return drawCg(content);
    }
    const agx = ev.target.closest('[data-cgagx]');
    if (agx) {
      const f = CB.cg.fix[agx.dataset.cgagx];
      if (f) delete f.agencia;
      return drawCg(content);
    }
    const us = ev.target.closest('[data-cgusar]');
    if (us) {
      const f = CB.cg.fix[us.dataset.cgusar];
      f.nombre = f.reniec.nombre;
      f.reniec = { ...f.reniec, coinciden: 1 };
      return drawCg(content);
    }
    if (ev.target.closest('.cgfix')) return;
    // Modo «desde – hasta» o Shift + clic: la fila entera marca el rango (no se marca/desmarca una sola)
    const fila = ev.target.closest('[data-cgrow]');
    if (fila && CB.cg && (CB.cg.rango || (ev.shiftKey && CB.cg.ult != null))) {
      ev.preventDefault();
      const g = CB.cg;
      const i = Number(fila.dataset.cgrow);
      if (g.rango) {
        if (g.ancla == null) g.ancla = i;
        else marcarTramo(g, g.ancla, i);
      } else {
        // Shift + clic: del último que tocó hasta este, todos quedan como queda este
        const poner = !g.sel.has(g.lista[i].order_id);
        const [a, b] = g.ult < i ? [g.ult, i] : [i, g.ult];
        for (const x of g.lista.slice(a, b + 1)) if (sePuede(x)) poner ? g.sel.add(x.order_id) : g.sel.delete(x.order_id);
        g.tramo = poner ? [a, b] : null;
        g.ult = i;
        return refrescarSel(content);
      }
      return drawCg(content);
    }
    const cs = ev.target.closest('[data-cgsel]');
    if (cs) {
      const id = Number(cs.dataset.cgsel);
      if (cs.checked) CB.cg.sel.add(id);
      else CB.cg.sel.delete(id);
      CB.cg.ult = Number(cs.dataset.cgi);
      return refrescarSel(content);
    }
    const bu = ev.target.closest('[data-cobbus]');
    if (bu) return buscarMano(content, Number(bu.dataset.cobbus), bu);
    const as = ev.target.closest('[data-cobasig]');
    if (as) {
      const [i, j] = as.dataset.cobasig.split(':').map(Number);
      return asignar(content, i, j);
    }
    const f = ev.target.closest('[data-cobf]');
    if (f) {
      CB.f = f.dataset.cobf;
      return draw(content);
    }
    const b = ev.target.closest('[data-cobchat]');
    if (b) {
      const it = L.find((x) => x.chat_id === Number(b.dataset.cobchat));
      if (it) it.unread = 0;
      H.openIn(Number(b.dataset.cobstore), Number(b.dataset.cobchat), b.dataset.cobst);
    }
  };
}
