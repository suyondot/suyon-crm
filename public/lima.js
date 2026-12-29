// 🛵 Lima (16 dic 2026, pedido de Jordan)
// 1) Despacho → Lima → «📦 Empacar»: cada paquete se escanea UNA vez (✅ Empacado). Si lo vuelven a pasar sale la alerta
//    con el día y la hora en que se empacó (y quién), para no armar dos veces el mismo pedido.
// 2) «🛵 Motorizados» (solo dueños): los pedidos de hoy (desde el corte de ayer hasta el de hoy), se escanea cada paquete
//    con el motorizado elegido, se ve qué lleva cada uno y cuánto cobra, se marca Entregado / No entregado / Reprogramado
//    y sale la tasa de entrega de cada motorizado. Lo que no se empacó (sin stock) sale aparte para avisar a la clienta.
import { CAMARA_HTML, abrirVideoQR, lectorQR } from './camara.js';
let H;
export function initLima(ctx) {
  H = ctx;
}
const e = (s) => H.esc(s ?? '');
const DAY = 864e5;
const hoyK = () => new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10);
const diaK = (t) => new Date(t - 5 * 3600e3).toISOString().slice(0, 10);
const sol = (n) => `S/${(Math.round((Number(n) || 0) * 100) / 100).toLocaleString('es-PE', { maximumFractionDigits: 2 })}`;
const fh = (t) => (t ? new Date(t).toLocaleString('es-PE', { timeZone: 'America/Lima', weekday: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');
const nomDia = (k) => {
  if (k === hoyK()) return 'Hoy';
  if (k === diaK(Date.now() - DAY)) return 'Ayer';
  if (k === diaK(Date.now() + DAY)) return 'Mañana';
  const s = new Date(`${k}T12:00:00-05:00`).toLocaleDateString('es-PE', { weekday: 'short', day: 'numeric', timeZone: 'America/Lima' });
  return s.charAt(0).toUpperCase() + s.slice(1);
};
const NO_SALE = { stock: '❌ Falta stock', cancelo: '🚫 Canceló', reprog: '📅 Reprogramado' };
const RES = { entregado: ['✔ Entregado', '#2E9E5E'], no_entregado: ['✖ No entregado', '#c0392b'], reprogramado: ['↻ Reprogramado', '#c78a0a'] };

/* ---------- Escáner seguido (cámara prendida: escanear, escanear, escanear) ---------- */
let audio = null;
function pito(bien = true) {
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    const o = audio.createOscillator();
    const g = audio.createGain();
    o.frequency.value = bien ? 880 : 220;
    g.gain.value = 0.15;
    o.connect(g).connect(audio.destination);
    o.start();
    o.stop(audio.currentTime + (bien ? 0.12 : 0.35));
  } catch {}
  if (navigator.vibrate) navigator.vibrate(bien ? 60 : [80, 60, 80]);
}
function cargarJS(url, global) {
  if (window[global]) return Promise.resolve();
  return new Promise((ok, ko) => {
    const s = document.createElement('script');
    s.src = url;
    s.onload = ok;
    s.onerror = () => ko(new Error('No se pudo cargar el lector.'));
    document.head.appendChild(s);
  });
}
let SC = null;
async function abrirCamara({ titulo, arriba = '', onCode, onClick, alCerrar }) {
  cerrarCamara();
  const ov = document.createElement('div');
  ov.className = 'despscanov';
  ov.innerHTML = `<div class="despscanbox empscan">
      <div class="desphead"><b>${titulo}</b><button class="iconbtn sm" data-sx>Listo, cerrar</button></div>
      <div class="limatop">${arriba}</div>
      ${CAMARA_HTML}
      <div class="despmanual"><input placeholder="O escribe el código (ej. M9EPXB)" maxlength="12"><button class="iconbtn sm" data-sman>Marcar</button></div>
      <div class="empult"></div>
    </div>`;
  document.body.appendChild(ov);
  const video = ov.querySelector('video');
  SC = { ov, video, stream: null, vistos: new Map(), ocupado: false, alCerrar };
  const leer = async (code) => {
    const k = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (k.length < 4 || !SC || SC.ocupado) return;
    if (SC.vistos.get(k) > Date.now() - 4000) return; // el mismo código frente a la cámara no se repite en 4 s
    SC.vistos.set(k, Date.now());
    SC.ocupado = true;
    try {
      await onCode(k, ov);
    } finally {
      if (SC) SC.ocupado = false;
    }
  };
  ov.onclick = (ev) => {
    const t = ev.target.closest('button');
    if (!t) return;
    if (t.hasAttribute('data-sx')) return cerrarCamara();
    if (t.hasAttribute('data-sman')) {
      const i = ov.querySelector('.despmanual input');
      leer(i.value);
      i.value = '';
      return;
    }
    onClick?.(t, ov);
  };
  ov.querySelector('.despmanual input').onkeydown = (ev) => {
    if (ev.key === 'Enter') {
      leer(ev.target.value);
      ev.target.value = '';
    }
  };
  let cam;
  try {
    cam = await abrirVideoQR(video);
  } catch {
    if (SC?.video !== video) return;
    ov.querySelector('.empult').innerHTML = '<div class="cobup">No se pudo abrir la cámara. Da permiso de cámara, o escribe el código de la etiqueta.</div>';
    return;
  }
  // La cerraron mientras abría
  if (SC?.video !== video) return cam.stream.getTracks().forEach((t) => t.stop());
  SC.stream = cam.stream;
  const mirar = await lectorQR();
  const loop = async () => {
    if (!SC || SC.video !== video) return;
    if (!SC.ocupado) {
      const code = await mirar(video, cam).catch(() => '');
      if (!SC || SC.video !== video) return;
      if (code) await leer(code);
    }
    setTimeout(loop, 120);
  };
  loop();
}
function nota(ov, html) {
  const ult = ov.querySelector('.empult');
  ult.insertAdjacentHTML('afterbegin', html);
  while (ult.children.length > 8) ult.lastElementChild.remove();
}
export function cerrarCamara() {
  if (!SC) return;
  try {
    SC.stream?.getTracks().forEach((t) => t.stop());
  } catch {}
  SC.ov.remove();
  const cb = SC.alCerrar;
  SC = null;
  cb?.();
}

/* ---------- 1) 📦 Empacar Lima (Despacho) ---------- */
const EL = { box: null, dia: '', data: null, firma: '' };
export async function renderEmpaqueLima(box, dia) {
  EL.box = box;
  if (EL.dia !== dia) EL.data = null;
  EL.dia = dia;
  if (!EL.data) box.innerHTML = '<div class="cobup"><span class="spin"></span> Armando los pedidos de Lima…</div>';
  else drawEL();
  await cargarEL(true);
}
export async function refrescarEmpaqueLima() {
  if (!EL.box?.isConnected || SC) return;
  await cargarEL(false);
}
async function cargarEL(forzar) {
  try {
    const d = await H.api('GET', `/despacho/lima-empaque?dia=${EL.dia}`);
    const firma = JSON.stringify([d.filas.map((x) => [x.order_id, x.desp, x.etiqueta_at, x.status]), (d.impresas || []).map((x) => [x.order_id, x.desp])]);
    if (!forzar && firma === EL.firma) return;
    EL.firma = firma;
    EL.data = d;
  } catch (er) {
    EL.data = { error: er.message };
  }
  drawEL();
}
const ventana = (d) => (d.desde ? `Pedidos agendados desde el <b>${e(fh(d.desde))}</b> hasta el <b>${e(fh(d.hasta))}</b> (corte), los que pidieron para este día y los que quedaron pendientes.` : '');
function filaEmp(x, botones) {
  const atr = x.tipo === 'atrasado' ? ' <span class="dtag">⏰ de antes</span>' : '';
  return `<div class="desprow ${x.desp === 'salio' ? 'ok' : x.desp ? 'bad' : ''}">
    <div class="despinfo"><b>#${x.number} ${e(x.nombre)} ${e(x.apellido)}</b>${atr}
      <span>${e(x.distrito || '—')} · <span class="despprend">${e(x.pedido)}</span></span>
      <small class="muted">${e(x.tienda)}${x.empaque ? ` · 📦 ${e(x.empaque)}` : ''}${x.desp === 'salio' ? ` · ✅ empacado ${e(fh(x.desp_at))}` : x.desp ? ` · ${NO_SALE[x.desp] || ''}${x.desp_nota ? ` (${e(x.desp_nota)})` : ''}` : ''}${!x.etiqueta_at ? ' · 🏷️ sin etiqueta' : ''}</small>
    </div>
    <div class="despacts">${botones}</div>
  </div>`;
}
const hora = (t) => new Date(t).toLocaleTimeString('es-PE', { timeZone: 'America/Lima', hour: 'numeric', minute: '2-digit' });
// Impresas ese día, en tandas (impresiones separadas por menos de 15 min = una tanda): cuántas tienen el check ✅ del QR
function bloqueImpresas(d) {
  const im = (d.impresas || []).filter((x) => x.status !== 'cancelado');
  const hoy = EL.dia === new Date().toLocaleDateString('en-CA', { timeZone: 'America/Lima' });
  if (!im.length) return `<div class="despsep">🖨️ Impresas ${hoy ? 'hoy' : 'este día'}: ninguna todavía</div>`;
  const tandas = [];
  for (const x of im) {
    const u = tandas[tandas.length - 1];
    if (u && x.etiqueta_at - u.fin < 15 * 60e3) {
      u.xs.push(x);
      u.fin = x.etiqueta_at;
    } else tandas.push({ ini: x.etiqueta_at, fin: x.etiqueta_at, xs: [x] });
  }
  const cuenta = (xs) => ({ ok: xs.filter((x) => x.desp === 'salio').length, no: xs.filter((x) => x.desp && x.desp !== 'salio').length, sin: xs.filter((x) => !x.desp) });
  const t = cuenta(im);
  const fila = (x) => `<div class="desprow ${x.desp === 'salio' ? 'ok' : x.desp ? 'bad' : ''}"><div class="despinfo"><b>#${x.number} ${e(x.nombre)} ${e(x.apellido)}</b>
      <span>${e(x.distrito || '—')} · <span class="despprend">${e(x.pedido)}</span></span>
      <small class="muted">${e(x.tienda)} · agendado ${e(fh(x.agendado_at))} · 🖨️ ${e(hora(x.etiqueta_at))}${x.desp === 'salio' ? ` · ✅ ${e(fh(x.desp_at))}` : x.desp ? ` · ${NO_SALE[x.desp] || ''}` : ' · ⏳ sin check'}</small></div></div>`;
  return `<div class="despsep">🖨️ Impresas ${hoy ? 'hoy' : 'este día'} y su check de empacado</div>
    <div class="despcards">
      <div><b>${im.length}</b><span>🖨️ Impresas</span></div>
      <div class="ok"><b>${t.ok}</b><span>✅ Con check (QR)</span></div>
      <div class="${t.sin.length ? 'warn' : ''}"><b>${t.sin.length}</b><span>⏳ Sin check</span></div>
      ${t.no ? `<div class="bad"><b>${t.no}</b><span>❌ No salen</span></div>` : ''}
    </div>
    ${tandas
      .map((tn) => {
        const c = cuenta(tn.xs);
        const rango = tn.ini === tn.fin ? hora(tn.ini) : `${hora(tn.ini)} a ${hora(tn.fin)}`;
        return `<details class="limtanda" ${c.sin.length ? 'open' : ''}><summary><b>🖨️ ${e(rango)}</b> · ${tn.xs.length} impresas · ✅ ${c.ok} con check${c.sin.length ? ` · <b style="color:#C0392B">⏳ ${c.sin.length} sin check</b>` : ''}${c.no ? ` · ❌ ${c.no}` : ''}</summary>
          ${c.sin.length ? `<div class="desplist">${c.sin.map(fila).join('')}</div>` : '<p class="muted">Todas con su check ✅</p>'}
          ${c.ok + c.no ? `<details><summary class="muted">Ver las ${c.ok + c.no} con check o marca</summary><div class="desplist">${tn.xs.filter((x) => x.desp).map(fila).join('')}</div></details>` : ''}
        </details>`;
      })
      .join('')}`;
}
function drawEL() {
  const d = EL.data;
  const box = EL.box;
  if (!box) return;
  if (d?.error) {
    box.innerHTML = `<div class="cobup">${e(d.error)}</div>`;
    return;
  }
  const xs = d.filas.filter((x) => x.status !== 'cancelado');
  const emp = xs.filter((x) => x.desp === 'salio');
  const no = xs.filter((x) => x.desp && x.desp !== 'salio');
  const falta = xs.filter((x) => !x.desp);
  const k = (x) => `data-o="${x.order_id}" data-s="${x.store_id}"`;
  box.innerHTML = `
    ${bloqueImpresas(d)}
    <div class="empexpl">${ventana(d)}<br>Pasa cada paquete <b>una sola vez</b> por la cámara. Si lo vuelven a pasar, sale la alerta con el día y la hora en que ya se empacó.</div>
    <div class="despcards">
      <div><b>${xs.length}</b><span>Pedidos de Lima</span></div>
      <div><b>${xs.filter((x) => x.etiqueta_at).length}</b><span>🏷️ Impresos</span></div>
      <div class="ok"><b>${emp.length}</b><span>✅ Empacados</span></div>
      <div><b>${falta.length}</b><span>⏳ Faltan empacar</span></div>
      <div class="bad"><b>${no.length}</b><span>❌ No salen</span></div>
    </div>
    <div class="despprint"><button class="iconbtn btn-solid despscan" data-lemp>📷 Escanear paquetes empacados (Lima)</button><button class="iconbtn despscan" data-lret>↩️ Retornos: paquetes que volvieron</button>
      <small>Si un pedido no se puede armar (no hay stock, canceló), márcalo abajo en «Faltan empacar»: así el dueño lo ve y se le avisa a la clienta.</small></div>
    ${falta.length ? `<div class="despsep">⏳ Faltan empacar (${falta.length})</div><div class="desplist">${falta.map((x) => filaEmp(x, `<button class="iconbtn sm" data-lno="stock" ${k(x)}>❌ Falta stock</button><button class="iconbtn sm" data-lno="cancelo" ${k(x)}>🚫 Canceló</button><button class="iconbtn sm" data-lno="reprog" ${k(x)}>📅 Reprogramado</button>`)).join('')}</div>` : ''}
    ${no.length ? `<div class="despsep">❌ No salen (${no.length})</div><div class="desplist">${no.map((x) => filaEmp(x, `<button class="iconbtn sm" data-lno="" ${k(x)}>↺ Quitar marca</button>`)).join('')}</div>` : ''}
    ${emp.length ? `<div class="despsep" style="color:#2E9E5E">✅ Empacados (${emp.length})</div><div class="desplist">${emp.map((x) => filaEmp(x, `<button class="iconbtn sm" data-lno="" ${k(x)}>↺ Quitar empacado</button>`)).join('')}</div>` : ''}
    ${!xs.length ? '<p class="muted">No hay pedidos de Lima para este día.</p>' : ''}`;
  box.onclick = async (ev) => {
    const t = ev.target.closest('button');
    if (!t) return;
    if (t.hasAttribute('data-lemp')) return escanearEmpaque();
    if (t.hasAttribute('data-lret')) return escanearRetornos(() => cargarEL(true));
    if (t.dataset.lno != null && t.dataset.o) {
      const estado = t.dataset.lno;
      let nota2 = '';
      if (estado === '' && !confirm('¿Quitar la marca? Ese pedido vuelve a «Faltan empacar».')) return;
      if (estado === 'stock') nota2 = prompt('¿Qué falta? (opcional, ej. «M Negro»)') || '';
      t.disabled = true;
      try {
        await H.api('POST', '/despacho/marcar', { order_id: t.dataset.o, store_id: t.dataset.s, estado, nota: nota2 });
      } catch (er) {
        H.toast(er.message);
      }
      cargarEL(true);
    }
  };
}
function escanearEmpaque() {
  const d = EL.data || { filas: [] };
  // (29 dic, Jordan) «1 de 70, 2 de 70…»: cuenta sobre las etiquetas de Lima impresas ese día
  const otros = new Set();
  const cuenta = () => {
    const imp = d.impresas || [];
    if (!imp.length) {
      const n = (d.filas || []).filter((x) => x.desp === 'salio').length;
      return `📦 Empacados Lima: <b>${n}</b> de ${(d.filas || []).length}`;
    }
    const n = imp.filter((x) => x.desp === 'salio').length;
    const falta = imp.filter((x) => !x.desp).length;
    return `📦 <b>${n}</b> de <b>${imp.length}</b> impresas hoy${falta ? ` · faltan ${falta}` : ' · ✅ todas'}${otros.size ? ` · +${otros.size} de otros días` : ''}`;
  };
  abrirCamara({
    titulo: '📦 Empacar Lima',
    arriba: `<div class="empcont">${cuenta()}</div>`,
    alCerrar: () => cargarEL(true),
    onCode: async (code, ov) => {
      try {
        const r = await H.api('POST', '/despacho/empacar', { code, dia: EL.dia });
        const p = r.pedido || {};
        const quien = `<b>#${p.number} ${e(p.nombre)}</b> <span>${e(p.lima ? '' : `Provincia · ${p.sede}`)} ${e(p.tienda)}</span>`;
        if (r.ya_salio) {
          pito(false);
          nota(ov, `<div class="empok mal">⛔ ${quien} · ${e(r.ya_salio)}</div>`);
        } else if (r.ya) {
          pito(false);
          nota(ov, `<div class="empok mal">⚠️ ${quien} · ${e(r.ya_txt || 'Ya estaba empacado')}. No lo armes otra vez.</div>`);
        } else {
          pito(true);
          nota(ov, `<div class="empok ${p.lima ? '' : 'lima'}">✅ Empacado · ${quien}${p.lima ? '' : ' · ⚠️ es de PROVINCIA'}</div>${r.ojo ? `<div class="empok ya">${e(r.ojo)}</div>` : ''}`);
          const f = (d.filas || []).find((x) => x.order_id === p.order_id);
          if (f) f.desp = 'salio';
          const fi = (d.impresas || []).find((x) => x.order_id === p.order_id);
          if (fi) fi.desp = 'salio';
          else if (p.lima) otros.add(p.order_id);
          ov.querySelector('.empcont').innerHTML = cuenta();
        }
      } catch (er) {
        pito(false);
        nota(ov, `<div class="empok mal">⚠️ ${e(er.message)}</div>`);
      }
    },
  });
}

/* ---------- ↩️ Retornos: paquetes que el motorizado trajo de vuelta ---------- */
// (29 dic, Jordan) Traen lo no entregado al día siguiente o a los 2 días: se pasa su QR y queda «no entregado»
// en el viaje de ese día + «volvió al almacén». Si ya lo habían marcado no entregado, solo se anota que volvió.
const MOT_RET = [['no_contesto', '📵 No contestó'], ['rechazo', '🚫 Rechazó'], ['otro_dia', '📅 Pidió otro día'], ['otro', '✏️ Otro']];
function escanearRetornos(alCerrar) {
  let mot = 'no_contesto';
  let n = 0;
  const chips = () => MOT_RET.map(([k, t]) => `<button class="chip ${k === mot ? 'on' : ''}" data-rmot="${k}">${t}</button>`).join('');
  abrirCamara({
    titulo: '↩️ Retornos de Lima',
    arriba: `<div class="empcont">¿Por qué volvió? (si no lo sabes, deja «No contestó»)</div><div class="limachips">${chips()}</div><div class="empcont" data-rcount>Pasa el QR de cada paquete que volvió.</div>`,
    alCerrar,
    onClick: (t, ov) => {
      if (!t.dataset.rmot) return;
      mot = t.dataset.rmot;
      ov.querySelector('.limachips').innerHTML = chips();
    },
    onCode: async (code, ov) => {
      try {
        const r = await H.api('POST', '/despacho/retorno', { code, motivo: mot });
        const p = r.pedido || {};
        const quien = `<b>#${p.number} ${e(p.nombre)} ${e(p.apellido || '')}</b> <span>${e(p.distrito || '')} · ${e(p.tienda || '')}</span>`;
        if (r.error || r.aviso) {
          pito(false);
          nota(ov, `<div class="empok mal">⚠️ ${quien} · ${e(r.error || r.aviso)}</div>`);
        } else if (r.ya) {
          pito(false);
          nota(ov, `<div class="empok ya">↺ ${quien} · ya se había registrado que volvió (${e(fh(r.retorno_at))})</div>`);
        } else {
          pito(true);
          n++;
          const txt = r.marcado ? `✖ No entregado · ${e(r.motivo)}${mot === 'no_contesto' || mot === 'otro_dia' ? ' · el bot le escribe para reagendar' : ''}` : `ya estaba como no entregado (${e(r.motivo)})`;
          nota(ov, `<div class="empok">↩️ Volvió · ${quien}${r.moto ? ` · lo trajo <b>${e(r.moto)}</b>${r.dia ? ` (salió ${e(nomDia(r.dia).toLowerCase())})` : ''}` : ''}<br><small>${txt}</small></div>`);
          ov.querySelector('[data-rcount]').innerHTML = `↩️ Retornos registrados ahora: <b>${n}</b>`;
        }
      } catch (er) {
        pito(false);
        nota(ov, `<div class="empok mal">⚠️ ${e(er.message)}</div>`);
      }
    },
  });
}
// Lo que salió, no se entregó y todavía no volvió al almacén, por motorizado
function retornosHtml(xs) {
  if (!xs.length) return '';
  const g = {};
  for (const x of xs) (g[x.moto || 'Sin motorizado'] = g[x.moto || 'Sin motorizado'] || []).push(x);
  return `<details class="limtanda" open><summary><b style="color:#c0392b">↩️ ${xs.length} paquete${xs.length === 1 ? '' : 's'} no entregado${xs.length === 1 ? '' : 's'} que falta${xs.length === 1 ? '' : 'n'} volver al almacén</b> · ${Object.entries(g).map(([m, ys]) => `${e(m)}: ${ys.length}`).join(' · ')}</summary>
    <small class="muted">Cuando el motorizado los traiga, toca «↩️ Retornos» y pasa su QR.</small>
    <div class="desplist">${xs.map((x) => `<div class="desprow bad"><div class="despinfo"><b>#${x.number} ${e(x.nombre)} ${e(x.apellido)}</b><span>${e(x.distrito || '—')} · <span class="despprend">${e(x.pedido)}</span></span><small class="muted">🛵 ${e(x.moto || '—')} · salió ${e(nomDia(x.dia_salio).toLowerCase())}${x.motivo_txt ? ` · ${e(x.motivo_txt)}` : ''} · ${e(x.tienda)}</small></div></div>`).join('')}</div></details>`;
}

/* ---------- 2) 🛵 Motorizados (solo dueños) ---------- */
const M = { lq: '', busca: [], dia: '', data: null, sel: null, dias: 7, timer: null, firma: '', abiertos: new Set(), content: null, vista: 'planilla' };
const vistaKey = 'scrm:moto-vista';
const selKey = 'scrm:moto-sel';
export async function renderMotos(content) {
  M.content = content;
  if (!M.dia) M.dia = hoyK();
  try {
    M.sel = Number(localStorage.getItem(selKey)) || null;
    M.vista = localStorage.getItem(vistaKey) || 'planilla';
  } catch {}
  content.innerHTML = '<div class="desp" id="motobox"><div class="cobup"><span class="spin"></span> Cargando pedidos de Lima…</div></div>';
  await cargarM(true);
  clearInterval(M.timer);
  M.timer = setInterval(() => {
    if (!document.body.contains(content.querySelector('#motobox'))) return clearInterval(M.timer);
    if (document.hidden || SC || document.activeElement?.matches?.('input,select,textarea')) return;
    cargarM(false);
  }, 30e3);
}
async function cargarM(forzar) {
  try {
    const d = await H.api('GET', `/motos/tablero?dia=${M.dia}&dias=${M.dias}`);
    const firma = JSON.stringify([d.filas.map((x) => [x.order_id, x.desp, x.moto_id, x.resultado, x.status, x.moto_aviso_at, x.recup]), d.motos, d.tasa, (d.recup || []).map((x) => [x.order_id, x.recup, x.respondio, x.entrega]), (d.impresas || []).map((x) => [x.order_id, x.desp, x.moto_id]), (d.retornos || []).map((x) => x.order_id)]);
    if (!forzar && firma === M.firma) return;
    M.firma = firma;
    M.data = d;
    const activos = d.motos.filter((m) => m.activo);
    if (!activos.some((m) => m.id === M.sel)) M.sel = activos[0]?.id || null;
  } catch (er) {
    M.data = { error: er.message };
  }
  drawM();
}
const motoDe = (id) => M.data?.motos.find((m) => m.id === id);
const MOTIVO = { no_contesto: '📵 No contestó', otro_dia: '📅 Pidió otro día', rechazo: '🚫 Rechazó en puerta', otro: '✏️ Otro motivo' };
function botonesRes(x) {
  const k = `data-o="${x.order_id}" data-s="${x.store_id}"`;
  if (x.resultado) {
    const col = RES[x.resultado][1];
    const txt = x.motivo ? MOTIVO[x.motivo] || RES[x.resultado][0] : RES[x.resultado][0];
    const rec = x.recup === 'recuperada' ? ' · ✅ recuperado' : ['activa', 'respondio', 'sin_respuesta'].includes(x.recup) ? ' · 🔁 recuperando' : '';
    return `<span class="dtag" style="border-color:${col};color:${col}">${e(txt)}${rec}</span><button class="iconbtn sm" data-mres="" ${k} title="Deshacer">↺</button>`;
  }
  const avisado = x.moto_aviso_at && Date.now() - x.moto_aviso_at < 3 * 3600e3 ? ` <small class="muted">avisado ${fh(x.moto_aviso_at).split(' ').slice(-2).join(' ')}</small>` : '';
  return `<button class="iconbtn sm" data-mres="entregado" ${k}>✔ Entregado</button><button class="iconbtn sm" data-mres="no_entregado" ${k}>✖ No se entregó</button><button class="iconbtn sm" data-mllama ${k} title="El motorizado no la ubica: le escribimos que esté atenta a su celular">📞 No contesta</button>${avisado}`;
}
function filaM(x, conMoto = true) {
  const k = `data-o="${x.order_id}" data-s="${x.store_id}"`;
  return `<tr class="${x.resultado ? `r-${x.resultado}` : ''}">
    <td>#${x.number}${x.tipo === 'atrasado' ? '<br><span class="dtag">⏰ de antes</span>' : ''}</td>
    <td><b>${e(x.nombre)}</b></td><td>${e(x.apellido)}</td><td>${e(x.distrito || '—')}</td>
    <td class="despprend">${e(x.pedido)}<br><small class="muted">${e(x.tienda)}</small></td>
    <td><b>${sol(x.cobrar)}</b>${x.adelanto ? `<br><small class="muted">total ${sol(x.total)}</small>` : ''}</td>
    ${conMoto ? `<td>${x.desp === 'salio' ? '✅' : x.desp ? NO_SALE[x.desp] || '' : '⏳'}</td><td>${x.moto ? `🛵 ${e(x.moto)}` : '—'}</td>` : ''}
    <td class="limares">${x.moto_id || x.resultado ? botonesRes(x) : ''}${!conMoto ? ` <button class="iconbtn sm" data-mquita ${k} title="Quitar de este motorizado">✕</button>` : ''}</td>
  </tr>`;
}
function tabla(xs, conMoto = true) {
  if (!xs.length) return '';
  return `<div class="limatbl"><table><thead><tr><th>#</th><th>Nombre</th><th>Apellido</th><th>Distrito</th><th>Pedido</th><th>Cobrar</th>${conMoto ? '<th>Empaque</th><th>Motorizado</th>' : ''}<th>Entrega</th></tr></thead><tbody>${xs.map((x) => filaM(x, conMoto)).join('')}</tbody></table></div>`;
}
function drawM() {
  const box = M.content?.querySelector('#motobox');
  if (!box) return;
  const d = M.data;
  if (d?.error) {
    box.innerHTML = `<div class="cobup">${e(d.error)}</div>`;
    return;
  }
  const xs = d.filas.filter((x) => x.status !== 'cancelado');
  const emp = xs.filter((x) => x.desp === 'salio');
  const sin = xs.filter((x) => x.desp !== 'salio' && !x.moto_id && x.status !== 'entregado');
  const asig = xs.filter((x) => x.moto_id);
  const porAsignar = emp.filter((x) => !x.moto_id && !x.resultado);
  const n = (r) => xs.filter((x) => x.resultado === r).length;
  const activos = d.motos.filter((m) => m.activo);
  const dias = [];
  for (let i = 6; i >= -1; i--) dias.push(diaK(Date.now() - i * DAY));
  const sel = motoDe(M.sel);
  const porMoto = activos.concat(d.motos.filter((m) => !m.activo && asig.some((x) => x.moto_id === m.id))).map((m) => {
    const ys = asig.filter((x) => x.moto_id === m.id);
    if (!ys.length) return '';
    const cob = ys.reduce((s, x) => s + x.cobrar, 0);
    const ok = ys.filter((x) => x.resultado === 'entregado').length;
    const fin = ys.filter((x) => x.resultado).length;
    return `<details class="limamoto" ${M.abiertos.has(m.id) ? 'open' : ''} data-mid="${m.id}"><summary><b>🛵 ${e(m.nombre)}</b> · ${ys.length} pedido${ys.length === 1 ? '' : 's'} · cobrar <b>${sol(cob)}</b> · ✔ ${ok} de ${ys.length}${fin < ys.length ? ` · ⏳ ${ys.length - fin} sin resultado` : ''}</summary>
      <div class="limamotobtns"><button class="iconbtn sm btn-solid" data-mruta="${m.id}">🛵 Ruta ${e(m.nombre)} · copiar uno por uno</button><button class="iconbtn sm" data-mcopy="${m.id}">📋 Copiar lista para ${e(m.nombre)}</button></div>
      ${tabla(ys, false)}</details>`;
  }).join('');
  const tasa = (d.tasa || []).map((t) => `<tr><td><b>${e(t.nombre)}</b>${t.activo ? '' : ' <small class="muted">(inactivo)</small>'}</td><td>${t.llevo}</td><td style="color:#2E9E5E">${t.entregados}</td><td style="color:#c0392b">${t.no_entregados}</td><td style="color:#c78a0a">${t.reprogramados}</td><td>${t.pendientes}</td>
    <td><b style="color:${t.tasa == null ? 'inherit' : t.tasa >= 85 ? '#2E9E5E' : t.tasa >= 70 ? '#c78a0a' : '#c0392b'}">${t.tasa == null ? '—' : `${t.tasa}%`}</b></td><td>${sol(t.cobrado)}</td></tr>`).join('');
  const cabeza = `
    <div class="desphead"><b>Pedidos de Lima del ${e(nomDia(M.dia).toLowerCase() === 'hoy' ? 'día de hoy' : nomDia(M.dia))}</b><span class="desphbtns"><button class="iconbtn sm" data-mret>↩️ Retornos</button><button class="iconbtn sm" data-mxls>⬇️ Descargar Excel</button><button class="iconbtn sm" data-msheet>🔗 Google Sheets</button><button class="iconbtn sm" data-mmotos>⚙️ Motorizados</button></span></div>
    <div class="despdays">${dias.map((k) => `<button class="despday ${k === M.dia ? 'on' : ''}" data-mdia="${k}"><b>${nomDia(k)}</b></button>`).join('')}</div>
    <div class="seg despvista"><button data-mvista="planilla" aria-pressed="${M.vista === 'planilla'}">📋 Planilla del día</button><button data-mvista="entregas" aria-pressed="${M.vista !== 'planilla'}">🛵 Entregas y recuperar</button></div>`;
  const ret = retornosHtml(d.retornos || []);
  if (M.vista === 'planilla') box.innerHTML = cabeza + ret + planilla(d);
  else box.innerHTML = cabeza + ret + `
    <div class="empexpl">${ventana(d)}</div>
    <div class="despcards">
      <div><b>${xs.length}</b><span>Pedidos de hoy</span></div>
      <div class="ok"><b>${emp.length}</b><span>✅ Empacados</span></div>
      <div class="bad"><b>${sin.length}</b><span>⚠️ Sin empacar</span></div>
      <div><b>${asig.length}</b><span>🛵 Con motorizado</span></div>
      <div class="ok"><b>${n('entregado')}</b><span>✔ Entregados</span></div>
    </div>
    <div class="limasel">
      <div class="limachips">${activos.length ? activos.map((m) => `<button class="chip ${m.id === M.sel ? 'on' : ''}" data-msel="${m.id}">🛵 ${e(m.nombre)} <span class="n">${asig.filter((x) => x.moto_id === m.id).length}</span></button>`).join('') : '<span class="muted">Primero agrega tus motorizados →</span>'}
        <button class="chip" data-madd>+ Agregar motorizado</button></div>
      <button class="iconbtn btn-solid despscan" data-mscan ${sel ? '' : 'disabled'}>📷 Escanear paquetes para ${sel ? e(sel.nombre) : '…'}</button>
      <small class="muted">Elige el motorizado y pasa sus paquetes por la cámara: cada QR queda para él (si no estaba empacado, queda empacado). Puedes cambiar de motorizado sin cerrar la cámara. ${porAsignar.length ? `<b>${porAsignar.length} empacado${porAsignar.length === 1 ? '' : 's'} todavía sin motorizado.</b>` : ''}</small>
    </div>
    <div class="limalive">
      <b>🔎 Buscar clienta de Lima</b>
      <input id="mlq" type="search" autocomplete="off" placeholder="Escribe su nombre, celular o n.º de pedido" value="${e(M.lq || '')}">
      <div id="mlres"></div>
      <small class="muted">✖ <b>No recibió</b>: eliges el motivo y, si no contestó o pidió otro día, el bot le escribe con cariño para reagendar (si rechazó, ya no le escribe). 📲 <b>El motorizado la llama</b>: le avisamos al toque que esté atenta a su celular.</small>
    </div>
    ${seccionRec(d)}
    ${sin.length ? `<div class="despsep">⚠️ No se empacaron (${sin.length}) · no salen hoy: avisa a la clienta</div><div class="limatbl"><table><tbody>${sin.map((x) => `<tr><td>#${x.number}</td><td><b>${e(x.nombre)} ${e(x.apellido)}</b><br><small class="muted">${e(x.tienda)}</small></td><td>${e(x.distrito || '—')}</td><td class="despprend">${e(x.pedido)}</td><td>${x.desp ? `${NO_SALE[x.desp] || ''}${x.desp_nota ? ` · ${e(x.desp_nota)}` : ''}` : x.etiqueta_at ? '⏳ Impreso, sin empacar' : '🏷️ Sin etiqueta'}</td><td>${x.chat_id && H.openIn ? `<button class="iconbtn sm" data-mchat="${x.store_id}:${x.chat_id}">💬 Abrir chat</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : ''}
    ${porMoto ? `<div class="despsep" style="color:inherit">🛵 Lo que lleva cada motorizado</div>${porMoto}` : ''}
    <div class="despsep" style="color:inherit">📋 Todos los pedidos de hoy (${xs.length})</div>
    ${tabla(xs) || '<p class="muted">No hay pedidos de Lima para este día.</p>'}
    <div class="despsep" style="color:inherit">📊 Tasa de entrega por motorizado · <select data-mdias>${[7, 15, 30].map((x) => `<option value="${x}" ${x === M.dias ? 'selected' : ''}>últimos ${x} días</option>`).join('')}</select></div>
    ${tasa ? `<div class="limatbl"><table><thead><tr><th>Motorizado</th><th>Llevó</th><th>✔ Entregó</th><th>✖ No entregó</th><th>↻ Reprogramó</th><th>⏳ Sin resultado</th><th>Tasa</th><th>Cobró</th></tr></thead><tbody>${tasa}</tbody></table></div><small class="muted">Tasa = entregados ÷ (entregados + no entregados + reprogramados). Cada día que un pedido sale con un motorizado cuenta como un viaje.</small>` : '<p class="muted">Todavía no hay viajes con motorizado.</p>'}`;
  box.ontoggle = null;
  box.querySelectorAll('details.limamoto').forEach((dt) => {
    dt.ontoggle = () => (dt.open ? M.abiertos.add(Number(dt.dataset.mid)) : M.abiertos.delete(Number(dt.dataset.mid)));
  });
  pintarLive(box);
  box.oninput = (ev) => {
    if (ev.target.id === 'mlq') {
      M.lq = ev.target.value;
      buscarLive(box);
    }
  };
  box.onchange = async (ev) => {
    if (ev.target.matches('[data-amoto]')) {
      const t = ev.target;
      t.disabled = true;
      try {
        const r = await H.api('POST', '/motos/asignar-pedido', { order_id: t.dataset.o, moto_id: t.value ? Number(t.value) : null, dia: M.dia });
        H.toast(t.value ? `🛵 Va con ${r.moto}${r.antes ? ` (antes ${r.antes})` : ''}${r.aviso ? ` · ⚠️ ${r.aviso}` : ''}` : 'Se quitó el motorizado');
      } catch (er) {
        H.toast(er.message);
      }
      return cargarM(true);
    }
    if (ev.target.matches('[data-mrdia]')) {
      const t = ev.target;
      if (!t.value) return;
      try {
        const r = await H.api('POST', '/motos/recuperar', { order_id: t.dataset.o, store_id: t.dataset.s, accion: 'dia', dia: t.value });
        H.toast(r.error ? `⚠️ ${r.error}` : `📅 Agendado para ${nomDia(t.value).toLowerCase()}${r.escribe ? ' · se lo confirmamos por WhatsApp' : ''}`);
      } catch (er) {
        H.toast(er.message);
      }
      return cargarM(true);
    }
    if (ev.target.matches('[data-mdias]')) {
      M.dias = Number(ev.target.value) || 7;
      cargarM(true);
    }
  };
  box.onclick = async (ev) => {
    const di = ev.target.closest('.limadia');
    if (di) {
      try {
        di.querySelector('input')?.showPicker?.();
      } catch {}
      return;
    }
    const t = ev.target.closest('button');
    if (!t) return;
    if (t.dataset.mdia) {
      M.dia = t.dataset.mdia;
      return cargarM(true);
    }
    if (t.dataset.mvista) {
      M.vista = t.dataset.mvista;
      try {
        localStorage.setItem(vistaKey, M.vista);
      } catch {}
      return drawM();
    }
    if (t.hasAttribute('data-mret')) return escanearRetornos(() => cargarM(true));
    if (t.hasAttribute('data-mxls')) return descargarExcel(t);
    if (t.hasAttribute('data-msheet')) return conectarSheet();
    if (t.hasAttribute('data-mpick')) return escanearElegir();
    if (t.dataset.msel) {
      M.sel = Number(t.dataset.msel);
      try {
        localStorage.setItem(selKey, String(M.sel));
      } catch {}
      return drawM();
    }
    if (t.hasAttribute('data-madd')) return agregarMoto();
    if (t.hasAttribute('data-mmotos')) return editarMotos();
    if (t.hasAttribute('data-mscan')) return escanearMoto();
    if (t.dataset.mcopy) return copiarLista(Number(t.dataset.mcopy));
    if (t.dataset.mruta) return rutaMoto(Number(t.dataset.mruta));
    if (t.dataset.mchat) {
      const [s, c] = t.dataset.mchat.split(':').map(Number);
      return H.openIn(s, c);
    }
    if (t.dataset.mres != null && t.dataset.o) return resultado(t);
    if (t.hasAttribute('data-mllama') && t.dataset.o) return llamada(t.dataset.o, t.dataset.s, t);
    if (t.hasAttribute('data-mrno') && t.dataset.o) {
      if (!confirm('¿Darlo por perdido? Ya no le escribimos más por este pedido.')) return;
      try {
        await H.api('POST', '/motos/recuperar', { order_id: t.dataset.o, store_id: t.dataset.s, accion: 'perdida' });
      } catch (er) {
        H.toast(er.message);
      }
      return cargarM(true);
    }
    if (t.hasAttribute('data-mquita') && t.dataset.o) {
      if (!confirm('¿Quitar este pedido de ese motorizado?')) return;
      try {
        await H.api('POST', '/motos/quitar', { order_id: t.dataset.o, dia: M.dia });
      } catch (er) {
        H.toast(er.message);
      }
      return cargarM(true);
    }
  };
}
async function resultado(t) {
  const estado = t.dataset.mres;
  const x = M.data.filas.find((y) => y.order_id === Number(t.dataset.o)) || (M.busca || []).find((y) => y.order_id === Number(t.dataset.o));
  let extra = {};
  if (estado === 'no_entregado' || estado === 'reprogramado') {
    const m = await elegirMotivo(x, estado === 'reprogramado' ? 'otro_dia' : null);
    if (!m) return;
    extra = m;
  }
  if (estado === '' && !confirm('¿Deshacer el resultado? El pedido vuelve a Confirmado y se cancelan los mensajes para recuperarlo.')) return;
  t.disabled = true;
  try {
    const r = await H.api('POST', '/motos/resultado', { order_id: t.dataset.o, store_id: t.dataset.s, estado, dia: M.dia, ...extra });
    avisoResultado(r);
  } catch (er) {
    H.toast(er.message);
  }
  await cargarM(true);
  if ((M.lq || '').trim().length >= 2) buscarLive(M.content?.querySelector('#motobox'));
}
export function avisoResultado(r) {
  if (!r) return;
  if (r.error) H.toast(`⚠️ ${r.error}`);
  else if (r.para) H.toast(`📅 Reprogramado para ${nomDia(r.para).toLowerCase()}${r.escribe ? ' · se lo confirmamos por WhatsApp' : ''}`);
  else if (r.recup) H.toast(r.primero && r.primero > Date.now() + 60e3 ? `🔁 Le escribimos ${fh(r.primero)} para volver a agendar` : '🔁 Ya le escribimos para volver a agendar su pedido');
  else if (r.estado === 'rechazado') H.toast('Listo: no le volvemos a escribir');
  else H.toast('Listo ✅');
}
// Ventanita: ¿por qué no se entregó? (el motivo decide si le volvemos a escribir)
export function elegirMotivo(x, inicio = null) {
  return new Promise((res) => {
    let done = false;
    const fin = (v) => {
      if (done) return;
      done = true;
      if (v) H.closeModal();
      res(v);
    };
    const man = diaK(Date.now() + DAY);
    H.modal(`<h3 style="margin:0 0 4px">¿Por qué no se entregó${x?.nombre ? ` el pedido de ${e(x.nombre)}` : ''}?</h3>
      <p class="note" style="margin:0 0 10px">Si no contestó o pidió otro día, le escribimos para volver a agendar. Si rechazó, ya no le escribimos.</p>
      <div class="motgrid">
        <button type="button" class="motbtn" data-mot="no_contesto"><b>📵 No contestó</b><small>Le escribimos hoy, mañana y pasado para volver a agendar.</small></button>
        <button type="button" class="motbtn" data-mot="otro_dia"><b>📅 Pidió otro día</b><small>Pon la fecha si la dijo; si no, le preguntamos qué día.</small></button>
        <div class="motfecha" hidden>
          <label>¿Para qué día? <input type="date" id="motdia" min="${man}" value="${man}"></label>
          <div class="row" style="gap:6px;flex-wrap:wrap"><button type="button" class="send" data-motok="fecha">📅 Agendar ese día y avisarle</button><button type="button" class="iconbtn" data-motok="sinfecha">No dijo fecha: pregúntale</button></div>
        </div>
        <button type="button" class="motbtn bad" data-mot="rechazo"><b>🚫 Rechazó en puerta</b><small>No le volvemos a escribir.</small></button>
        <button type="button" class="motbtn" data-mot="otro"><b>✏️ Otro motivo</b><small>No le escribimos (escribe el motivo abajo).</small></button>
      </div>
      <div class="field" style="margin-top:10px"><label for="motnota">Nota (opcional)</label><input id="motnota" maxlength="200" placeholder="Ej. no estaba en casa, dio otra dirección"></div>`, () => fin(null));
    const box = document.querySelector('#layer .modal');
    if (!box) return fin(null);
    const nota = () => box.querySelector('#motnota')?.value.trim() || '';
    const verFecha = () => {
      box.querySelector('.motfecha').hidden = false;
      box.querySelectorAll('.motbtn').forEach((b) => b.classList.toggle('on', b.dataset.mot === 'otro_dia'));
    };
    if (inicio === 'otro_dia') verFecha();
    box.addEventListener('click', (ev) => {
      const b = ev.target.closest('button');
      if (!b) return;
      if (b.dataset.mot === 'otro_dia') return verFecha();
      if (b.dataset.mot) return fin({ motivo: b.dataset.mot, nota: nota() });
      if (b.dataset.motok === 'fecha') {
        const d = box.querySelector('#motdia').value;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return H.toast('Elige el día');
        return fin({ motivo: 'otro_dia', para: d, nota: nota() });
      }
      if (b.dataset.motok === 'sinfecha') return fin({ motivo: 'otro_dia', nota: nota() });
    });
  });
}
// 📞 El motorizado no la ubica: le escribimos al toque que esté atenta a su celular
async function llamada(orderId, storeId, btn) {
  const x = M.data?.filas.find((y) => y.order_id === Number(orderId)) || (M.busca || []).find((y) => y.order_id === Number(orderId)) || M.data?.recup?.find((y) => y.order_id === Number(orderId));
  if (btn) btn.disabled = true;
  try {
    const r = await H.api('POST', '/motos/llamada', { order_id: orderId, store_id: storeId });
    if (r.ya) H.toast(`Ya le avisamos hace ${r.ya} min. Espera un poco antes de volver a avisarle.`);
    else H.toast(`📲 Listo: le escribimos a ${x?.nombre || 'la clienta'} que el motorizado la está llamando`);
  } catch (er) {
    H.toast(`⚠️ ${er.message}`);
  }
  if (btn) btn.disabled = false;
  await cargarM(true);
  if ((M.lq || '').trim().length >= 2) buscarLive(M.content?.querySelector('#motobox'));
}
let buscaT = null;
function buscarLive(box) {
  clearTimeout(buscaT);
  const q = (M.lq || '').trim();
  if (q.length < 2) {
    M.busca = [];
    return pintarLive(box);
  }
  buscaT = setTimeout(async () => {
    try {
      const r = await H.api('GET', `/motos/buscar?q=${encodeURIComponent(q)}`);
      if ((M.lq || '').trim() !== q) return;
      M.busca = r.lista || [];
    } catch (er) {
      M.busca = [];
      H.toast(er.message);
    }
    pintarLive(M.content?.querySelector('#motobox'));
  }, 300);
}
function estadoBusca(x) {
  if (x.status === 'entregado') return ['✔ Entregado', '#2E9E5E'];
  if (x.recup === 'recuperada') return [`✅ Reagendado para ${nomDia(x.entrega || x.dia_entrega).toLowerCase()}`, '#2E9E5E'];
  if (['activa', 'respondio', 'sin_respuesta'].includes(x.recup)) return [`🔁 ${MOTIVO[x.motivo] || 'No recibió'} · el bot le escribió para reagendar`, '#c78a0a'];
  if (x.status === 'rechazado') return [`✖ No recibió${x.motivo ? ` · ${MOTIVO[x.motivo]}` : ''}`, '#c0392b'];
  if (x.status === 'reprogramado') return [`📅 Reprogramado${x.entrega ? ` para ${nomDia(x.entrega).toLowerCase()}` : ''}`, '#c78a0a'];
  return [`🛵 Para entregar ${nomDia(x.dia_entrega).toLowerCase()}`, '#2f6fd0'];
}
function pintarLive(box) {
  const out = box?.querySelector('#mlres');
  if (!out) return;
  const q = (M.lq || '').trim();
  const xs = M.busca || [];
  if (q.length < 2) return (out.innerHTML = '');
  out.innerHTML = xs.length
    ? xs.map((x) => {
        const k = `data-o="${x.order_id}" data-s="${x.store_id}"`;
        const [txt, col] = estadoBusca(x);
        const abierto = !['entregado', 'rechazado'].includes(x.status) && !['activa', 'respondio', 'sin_respuesta', 'recuperada'].includes(x.recup);
        return `<div class="limalivei"><span><b>${e(x.nombre)} ${e(x.apellido)}</b> · #${x.number} · ${e(x.distrito || '—')}<br><small class="muted">${e(x.celular ? x.celular.replace(/(\d{3})(\d{3})(\d{3})/, '$1 $2 $3') : '')} · ${e(x.tienda)} · ${e(x.pedido)} · cobrar ${sol(x.cobrar)}</small><br><small style="color:${col}"><b>${e(txt)}</b>${x.moto_aviso_at ? ` · 📲 avisada ${fh(x.moto_aviso_at)}` : ''}</small></span>
          <span class="limares">${abierto ? `<button class="iconbtn sm" data-mres="no_entregado" ${k}>✖ No recibió</button><button class="iconbtn btn-solid sm" data-mllama ${k}>📲 El motorizado la llama</button><button class="iconbtn sm" data-mres="entregado" ${k}>✔ Entregado</button>` : `<button class="iconbtn sm" data-mres="" ${k} title="Deshacer: vuelve a Confirmado">↺ Deshacer</button>`}${x.chat_id && H.openIn ? `<button class="iconbtn sm" data-mchat="${x.store_id}:${x.chat_id}">💬 Chat</button>` : ''}</span></div>`;
      }).join('')
    : '<small class="muted">No encontré a nadie de Lima con eso en las últimas 3 semanas.</small>';
}
const REC = {
  activa: ['⏳ Le escribimos · esperando que responda', '#c78a0a'],
  respondio: ['💬 Respondió · contéstale', '#2f6fd0'],
  sin_respuesta: ['📞 No respondió a 3 mensajes · llámala', '#c0392b'],
  recuperada: ['✅ Recuperado', '#2E9E5E'],
  perdida: ['❌ Ya no lo quiere', '#7a6a58'],
  entregada: ['✔ Se entregó', '#2E9E5E'],
};
function filaRec(x) {
  const k = `data-o="${x.order_id}" data-s="${x.store_id}"`;
  const vivo = ['activa', 'respondio', 'sin_respuesta'].includes(x.recup);
  const [txt, col] = REC[x.recup] || [x.recup, '#7a6a58'];
  const estado = x.recup === 'recuperada' && x.entrega ? `${txt} · se entrega ${nomDia(x.entrega).toLowerCase()}` : txt;
  return `<tr class="${x.recup === 'respondio' ? 'r-resp' : ''}">
    <td>#${x.number}</td>
    <td><b>${e(x.nombre)}</b><br><small class="muted">${e(x.tienda)} · ${e(x.distrito || '—')}</small></td>
    <td>${e(MOTIVO[x.motivo] || '—')}<br><small class="muted">${fh(x.recup_at)}</small></td>
    <td><span style="color:${col}"><b>${e(estado)}</b></span>${x.ultimo && x.respondio ? `<br><small class="muted">«${e(x.ultimo.slice(0, 80))}»</small>` : ''}</td>
    <td><b>${sol(x.cobrar)}</b></td>
    <td class="limares">${x.chat_id && H.openIn ? `<button class="iconbtn sm" data-mchat="${x.store_id}:${x.chat_id}">💬 Chat</button>` : ''}
      ${vivo ? `<label class="iconbtn sm limadia">📅 Día <input type="date" data-mrdia ${k} min="${hoyK()}"></label><button class="iconbtn sm" data-mrno ${k}>❌ Ya no</button>` : ''}</td>
  </tr>`;
}
function seccionRec(d) {
  const xs = d.recup || [];
  if (!xs.length) return '';
  const ord = { respondio: 0, sin_respuesta: 1, activa: 2 };
  const vivos = xs.filter((x) => x.recup in ord).sort((a, b) => ord[a.recup] - ord[b.recup] || b.recup_at - a.recup_at);
  const cerrados = xs.filter((x) => !(x.recup in ord));
  const head = '<thead><tr><th>#</th><th>Clienta</th><th>No se entregó</th><th>En qué va</th><th>Cobrar</th><th></th></tr></thead>';
  const ok = cerrados.filter((x) => x.recup === 'recuperada' || x.recup === 'entregada').length;
  return `<div class="despsep" style="color:inherit">🔁 Recuperar entregas · ${vivos.length} en proceso${ok ? ` · ✅ ${ok} recuperado${ok === 1 ? '' : 's'}` : ''}</div>
    <small class="muted">A las que no contestaron o pidieron otro día les escribimos solos para volver a agendar. Si responden con un día («mañana», «el sábado») se agenda solo y aparece ese día en los pedidos. Si responden otra cosa, sale aquí en azul para que les contestes.</small>
    ${vivos.length ? `<div class="limatbl"><table>${head}<tbody>${vivos.map(filaRec).join('')}</tbody></table></div>` : '<p class="muted">Nadie esperando ahora.</p>'}
    ${cerrados.length ? `<details class="limamoto"><summary>Cerrados en los últimos 10 días (${cerrados.length})</summary><div class="limatbl"><table>${head}<tbody>${cerrados.map(filaRec).join('')}</tbody></table></div></details>` : ''}`;
}
async function agregarMoto() {
  const nombre = prompt('Nombre del motorizado (ej. Smith):');
  if (!nombre?.trim()) return;
  const celular = prompt('Su celular (opcional):') || '';
  try {
    const r = await H.api('POST', '/motos', { nombre, celular });
    M.sel = r.id;
    try {
      localStorage.setItem(selKey, String(r.id));
    } catch {}
  } catch (er) {
    H.toast(er.message);
  }
  cargarM(true);
}
function editarMotos() {
  const ov = document.createElement('div');
  ov.className = 'despscanov';
  const pintar = () => {
    ov.innerHTML = `<div class="despscanbox"><div class="desphead"><b>⚙️ Tus motorizados</b><button class="iconbtn sm" data-x>Cerrar</button></div>
      ${M.data.motos.map((m) => `<div class="desprow ${m.activo ? '' : 'bad'}"><div class="despinfo"><b>${e(m.nombre)}</b><small class="muted">${m.celular ? e(m.celular) : 'sin celular'}${m.activo ? '' : ' · ya no reparte'}</small></div>
        <div class="despacts"><button class="iconbtn sm" data-ed="${m.id}">✏️ Editar</button><button class="iconbtn sm" data-act="${m.id}">${m.activo ? '⏸ Ya no reparte' : '▶️ Vuelve a repartir'}</button></div></div>`).join('') || '<p class="muted">Todavía no agregas motorizados.</p>'}
      <button class="iconbtn btn-solid" data-add style="margin-top:8px">+ Agregar motorizado</button></div>`;
  };
  pintar();
  document.body.appendChild(ov);
  ov.onclick = async (ev) => {
    const t = ev.target.closest('button');
    if (!t) return;
    if (t.hasAttribute('data-x')) {
      ov.remove();
      return cargarM(true);
    }
    try {
      if (t.hasAttribute('data-add')) {
        const nombre = prompt('Nombre del motorizado:');
        if (!nombre?.trim()) return;
        await H.api('POST', '/motos', { nombre, celular: prompt('Su celular (opcional):') || '' });
      }
      if (t.dataset.ed) {
        const m = motoDe(Number(t.dataset.ed));
        const nombre = prompt('Nombre:', m.nombre);
        if (nombre == null) return;
        const celular = prompt('Celular:', m.celular || '');
        await H.api('POST', '/motos', { id: m.id, nombre, celular: celular ?? m.celular });
      }
      if (t.dataset.act) {
        const m = motoDe(Number(t.dataset.act));
        await H.api('POST', '/motos', { id: m.id, activo: !m.activo });
      }
      M.data.motos = (await H.api('GET', '/motos')).motos;
      pintar();
    } catch (er) {
      H.toast(er.message);
    }
  };
}
/* ---------- 📋 Planilla del día (como el Excel del equipo) ---------- */
const COLMOTO = ['#1f6b3a', '#1f4e9c', '#8a3b12', '#6b2c7a', '#0f6e6e', '#7a5a12'];
const porDistrito = (a, b) => (a.distrito || '').localeCompare(b.distrito || '', 'es') || (a.nombre || '').localeCompare(b.nombre || '', 'es');
const esHoy = () => M.dia === hoyK();
// Hora límite para despachar: corte + 30 min (1:30 p. m. con corte a la 1 p. m.)
function limiteDespacho(d) {
  const h = Number(d.corte ?? 13);
  return Date.parse(`${M.dia}T${String(h).padStart(2, '0')}:30:00-05:00`);
}
const horaTxt = (t) => new Date(t).toLocaleTimeString('es-PE', { timeZone: 'America/Lima', hour: 'numeric', minute: '2-digit' });
function datosPlanilla(d) {
  const imp = (d.impresas || []).slice().sort(porDistrito);
  const lim = limiteDespacho(d);
  const paso = Date.now() >= lim || !esHoy();
  const listos = imp.filter((x) => x.desp === 'salio' && x.status !== 'cancelado');
  const noSalen = imp.filter((x) => (x.desp && x.desp !== 'salio') || x.status === 'cancelado');
  const sinDesp = imp.filter((x) => !x.desp && x.status !== 'cancelado');
  // Lo que lleva cada motorizado ese día (de la lista del día: también lo impreso otro día)
  const motos = d.motos.filter((m) => m.activo || d.filas.some((x) => x.moto_id === m.id));
  const porMoto = motos.map((m, i) => ({ m, color: COLMOTO[i % COLMOTO.length], xs: d.filas.filter((x) => x.moto_id === m.id && x.status !== 'cancelado').sort(porDistrito) })).filter((g) => g.m.activo || g.xs.length);
  const sinMoto = listos.filter((x) => !d.filas.some((f) => f.order_id === x.order_id && f.moto_id));
  return { imp, lim, paso, listos, noSalen, sinDesp, porMoto, sinMoto };
}
const estDesp = (x) => (x.status === 'cancelado' ? '🚫 Canceló' : x.desp === 'salio' ? '✅ Despachado' : x.desp ? NO_SALE[x.desp] || '❌' : '⏳ Falta');
function tablaPl(xs, cols, color) {
  if (!xs.length) return '<p class="muted" style="margin:6px 0">Ninguno.</p>';
  const head = cols.map((c) => `<th>${c[0]}</th>`).join('');
  return `<div class="limatbl pltbl"><table><thead><tr${color ? ` style="background:${color};color:#fff"` : ''}>${head}</tr></thead><tbody>${xs.map((x) => `<tr class="${x.desp === 'salio' ? 'pl-ok' : x.desp || x.status === 'cancelado' ? 'pl-no' : 'pl-falta'}">${cols.map((c) => `<td>${c[1](x)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}
const C_DIS = ['Distrito', (x) => e(x.distrito || '—')];
const C_CLI = ['Cliente', (x) => `<b>${e(x.nombre)}</b>`];
const C_PED = ['Pedido', (x) => `<span title="${e(x.pedido)}">${e(x.empaque || x.pedido)}</span>`];
const C_PRE = ['Cobrar', (x) => sol(x.cobrar)];
const C_NUM = ['#', (x) => `#${x.number}`];
function planilla(d) {
  const P = datosPlanilla(d);
  const lim = horaTxt(P.lim);
  const nMoto = (x) => d.filas.find((f) => f.order_id === x.order_id)?.moto || x.moto || '';
  const despTit = P.paso ? `⚠️ Impresos que NO se despacharon (${P.sinDesp.length})` : `⏳ Impresos por despachar (${P.sinDesp.length}) · hasta las ${lim}`;
  const motoTabla = (g) => {
    const cob = g.xs.reduce((s, x) => s + x.cobrar, 0);
    return `<div class="plmoto"><div class="plmotot" style="background:${g.color}">${e(g.m.nombre.toUpperCase())} · ${g.xs.length} · ${sol(cob)}</div>
      ${tablaPl(g.xs, [C_DIS, C_CLI, C_PED, C_PRE, ['Tarifa', () => ''], ['Nota', (x) => e(x.resultado ? (RES[x.resultado] || [''])[0] : '')]], g.color)}
      <button class="iconbtn sm btn-solid" data-mruta="${g.m.id}" style="background:${g.color};border-color:${g.color}">🛵 Ruta ${e(g.m.nombre)} · copiar uno por uno</button>
      <button class="iconbtn sm" data-mcopy="${g.m.id}">📋 Copiar lista para ${e(g.m.nombre)}</button></div>`;
  };
  return `
    <div class="empexpl">Todo sale solo: lo que se imprime, lo que el equipo pasa por la cámara de empaque (✅ despachado) y para qué motorizado va cada paquete. Se actualiza cada 30 segundos.</div>
    <div class="despcards">
      <div><b>${P.imp.length}</b><span>🖨️ Impresos hoy</span></div>
      <div class="ok"><b>${P.listos.length}</b><span>✅ Despachados</span></div>
      <div class="${P.sinDesp.length ? (P.paso ? 'bad' : 'warn') : ''}"><b>${P.sinDesp.length}</b><span>${P.paso ? '⚠️ No despachados' : '⏳ Por despachar'}</span></div>
      <div class="${P.noSalen.length ? 'bad' : ''}"><b>${P.noSalen.length}</b><span>❌ Sin stock / no salen</span></div>
      <div class="${P.sinMoto.length ? 'warn' : 'ok'}"><b>${P.sinMoto.length}</b><span>🛵 Listos sin motorizado</span></div>
    </div>

    ${agendadosHtml(d)}

    <div class="despsep" style="color:inherit">1️⃣ 🖨️ Impresos del día (${P.imp.length})</div>
    ${tablaPl(P.imp, [C_DIS, C_CLI, C_PED, C_PRE, ['Despacho', (x) => estDesp(x)], ['Impreso', (x) => horaTxt(x.etiqueta_at)], C_NUM], '#5b2333')}

    <div class="plgrid">
      <div><div class="despsep">${despTit}</div>
        <small class="muted">${P.paso ? 'Se imprimieron pero nadie les pasó el QR de empaque. Si ya están armados, pásales el QR en Despacho → 🛵 Lima → 📦 Empacar Lima.' : `Después de las ${lim} los que sigan sin check pasan a «No despachados».`}</small>
        ${tablaPl(P.sinDesp, [C_DIS, C_CLI, C_PED, C_PRE, C_NUM])}</div>
      <div><div class="despsep">❌ Sin stock / no salen (${P.noSalen.length})</div>
        <small class="muted">Lo que el equipo marcó en el escáner (falta stock, canceló, reprogramado).</small>
        ${tablaPl(P.noSalen, [C_DIS, C_CLI, C_PED, ['Motivo', (x) => `${estDesp(x)}${x.desp_nota ? ` · ${e(x.desp_nota)}` : ''}`], C_NUM])}</div>
    </div>

    <div class="despsep" style="color:#2E9E5E">2️⃣ ✅ Despachados · listos para salir (${P.listos.length})</div>
    <div class="limasel"><button class="iconbtn btn-solid despscan" data-mpick>📷 Pasar QR y elegir motorizado</button>
      <small class="muted">Pasa cada paquete por la cámara y toca para quién va (${P.porMoto.map((g) => e(g.m.nombre)).join(' o ') || 'agrega tus motorizados en ⚙️'}). Abajo se arma la lista de cada uno.${P.sinMoto.length ? ` <b>${P.sinMoto.length} todavía sin motorizado.</b>` : ''}</small></div>
    ${tablaPl(P.listos, [C_DIS, C_CLI, C_PED, C_PRE, ['Motorizado', (x) => (nMoto(x) ? `🛵 ${e(nMoto(x))}` : '<b style="color:#c78a0a">— falta</b>')], C_NUM], '#2E9E5E')}

    <div class="despsep" style="color:inherit">3️⃣ 🛵 Lo que lleva cada motorizado · ${e(nomDia(M.dia))}</div>
    <div class="plmotos">${P.porMoto.map(motoTabla).join('') || '<p class="muted">Agrega tus motorizados en ⚙️ Motorizados.</p>'}</div>`;
}
function escanearElegir() {
  const motos = () => M.data.motos.filter((m) => m.activo);
  const cuenta = () => motos().map((m, i) => `<span class="chip" style="border-color:${COLMOTO[i % COLMOTO.length]}">🛵 ${e(m.nombre)} <span class="n">${M.data.filas.filter((x) => x.moto_id === m.id).length}</span></span>`).join('');
  let actual = null;
  abrirCamara({
    titulo: '🛵 Pasa el QR y elige el motorizado',
    arriba: `<div class="limachips">${cuenta()}</div><div class="empcont">Pasa un paquete por la cámara y toca para quién va.</div>`,
    alCerrar: () => cargarM(true),
    onClick: async (t, ov) => {
      if (!t.dataset.pick || !actual) return;
      const code = actual;
      const mid = Number(t.dataset.pick);
      ov.querySelectorAll('[data-pick]').forEach((b) => (b.disabled = true));
      try {
        const r = await H.api('POST', '/motos/asignar', { code, moto_id: mid, dia: M.dia });
        const p = r.pedido || {};
        const f = M.data.filas.find((x) => x.order_id === p.order_id);
        const m = motos().find((x) => x.id === mid);
        if (f && m) {
          f.moto_id = m.id;
          f.moto = m.nombre;
        } else if (m && p.order_id) M.data.filas.push({ ...p, moto_id: m.id, moto: m.nombre });
        pito(!r.aviso);
        ov.querySelector('.plpick')?.remove();
        nota(ov, (r.aviso ? `<div class="empok mal">⚠️ #${p.number} ${e(p.nombre)} · ${e(r.aviso)}</div>` : `<div class="empok">🛵 #${p.number} <b>${e(p.nombre)}</b> · ${e(p.distrito || '')} → <b>${e(r.moto)}</b>${r.antes ? ` (antes ${e(r.antes)})` : ''}</div>`) + (r.ojo ? `<div class="empok ya">${e(r.ojo)}</div>` : ''));
        ov.querySelector('.limatop .limachips').innerHTML = cuenta();
        actual = null;
      } catch (er) {
        pito(false);
        ov.querySelectorAll('[data-pick]').forEach((b) => (b.disabled = false));
        H.toast(er.message);
      }
    },
    onCode: async (code, ov) => {
      try {
        const r = await H.api('POST', '/motos/asignar', { code, ver: true, dia: M.dia });
        const p = r.pedido || {};
        ov.querySelector('.plpick')?.remove();
        if (r.aviso) {
          pito(false);
          actual = null;
          return nota(ov, `<div class="empok mal">⚠️ #${p.number || ''} ${e(p.nombre || '')} · ${e(r.aviso)}</div>`);
        }
        actual = code;
        pito(true);
        ov.querySelector('.limatop').insertAdjacentHTML('beforeend', `<div class="plpick"><div><b>#${p.number} ${e(p.nombre)} ${e(p.apellido || '')}</b> · ${e(p.distrito || '')} · ${e(p.empaque || p.pedido || '')} · cobrar ${sol(p.cobrar)}${r.moto ? `<br><small>Ahora va con <b>${e(r.moto)}</b></small>` : ''}${r.ojo ? `<br><b style="color:#6b2c7a">${e(r.ojo)}</b>` : ''}</div>
          <div class="plpickb">${motos().map((m, i) => `<button class="iconbtn" data-pick="${m.id}" style="background:${COLMOTO[i % COLMOTO.length]};color:#fff;border-color:transparent">🛵 ${e(m.nombre)}</button>`).join('')}</div></div>`);
      } catch (er) {
        pito(false);
        nota(ov, `<div class="empok mal">⚠️ ${e(er.message)}</div>`);
      }
    },
  });
}
// ⬇️ Excel con los 3 bloques y una tabla por motorizado (lado a lado), como el que armaba el equipo a mano
// 🔗 Planilla en el Google Sheet del equipo: el Apps Script pide los datos con el enlace secreto (17 dic)
async function conectarSheet(renovar = false) {
  let d;
  try {
    d = await H.api(renovar ? 'POST' : 'GET', renovar ? '/motos/sheet/renovar' : '/motos/sheet');
  } catch (er) {
    return H.toast(er.message);
  }
  H.modal(`<h3 style="margin:0 0 6px">🔗 Tu planilla en Google Sheets, sola</h3>
    <p class="note" style="margin:0 0 8px">Tu hoja le pregunta a Control Total cada 5 minutos y arma la pestaña del día («JUEVES 17 DE DIC»): una tabla por motorizado con Distrito, Cliente, Pedido, Precio, Tarifa y Nota, los listos sin motorizado, los que no salen y los de otro día. Lo que escribas en Tarifa y Nota se queda.</p>
    <ol class="note" style="margin:0 0 8px 18px;padding:0">
      <li>Abre tu Google Sheet (con la cuenta que puede editarla).</li>
      <li>Menú <b>Extensiones → Apps Script</b>.</li>
      <li>Borra lo que haya, pega el código de abajo y toca 💾 <b>Guardar</b>.</li>
      <li>Arriba elige la función <b>instalar</b> y toca <b>▶ Ejecutar</b>. Google te pide permiso: <b>Revisar permisos → tu cuenta → Avanzado → Ir (no seguro) → Permitir</b>.</li>
      <li>Listo: vuelve a la hoja y verás la pestaña de hoy.</li>
    </ol>
    <textarea id="shcode" readonly style="width:100%;height:150px;font:11px monospace">${e(d.script)}</textarea>
    <div class="row" style="gap:6px;flex-wrap:wrap;margin-top:8px"><button class="send" id="shcopy">📋 Copiar el código</button><button class="iconbtn" id="shnew">🔁 Cambiar el enlace secreto</button></div>
    <small class="muted">El código lleva un enlace secreto solo de tu empresa: no lo compartas. Si se filtra, toca «Cambiar el enlace» y vuelve a pegar el código.</small>`);
  const box = document.querySelector('#layer .modal');
  box?.querySelector('#shcopy')?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(d.script);
      H.toast('Código copiado ✅');
    } catch {
      box.querySelector('#shcode').select();
      document.execCommand('copy');
      H.toast('Código copiado ✅');
    }
  });
  box?.querySelector('#shnew')?.addEventListener('click', () => {
    if (!confirm('¿Cambiar el enlace? La hoja deja de actualizarse hasta que pegues el código nuevo.')) return;
    H.closeModal();
    conectarSheet(true);
  });
}
async function descargarExcel(btn) {
  btn.disabled = true;
  try {
    await cargarJS('https://cdn.jsdelivr.net/npm/xlsx-js-style@1.2.0/dist/xlsx.bundle.js', 'XLSX');
    const X = window.XLSX;
    const d = M.data;
    const P = datosPlanilla(d);
    const rows = [];
    const estilos = [];
    const merges = [];
    const put = (r, c, v, s) => {
      rows[r] = rows[r] || [];
      rows[r][c] = v;
      if (s) estilos.push([r, c, s]);
    };
    const borde = { top: { style: 'thin', color: { rgb: '999999' } }, bottom: { style: 'thin', color: { rgb: '999999' } }, left: { style: 'thin', color: { rgb: '999999' } }, right: { style: 'thin', color: { rgb: '999999' } } };
    const celda = { border: borde, alignment: { horizontal: 'center', vertical: 'center' }, font: { sz: 10 } };
    const head = (rgb) => ({ ...celda, fill: { fgColor: { rgb } }, font: { bold: true, color: { rgb: 'FFFFFF' }, sz: 10 } });
    const titulo = (rgb) => ({ ...celda, fill: { fgColor: { rgb } }, font: { bold: true, color: { rgb: 'FFFFFF' }, sz: 13 } });
    // Una tabla en (r, c): título + cabeceras + filas
    const tabla = (r, c, tit, rgb, cols, xs, pinta) => {
      const n = cols.length;
      put(r, c, tit, titulo(rgb));
      for (let k = 1; k < n; k++) put(r, c + k, '', titulo(rgb));
      merges.push({ s: { r, c }, e: { r, c: c + n - 1 } });
      cols.forEach((h, k) => put(r + 1, c + k, h[0], head(rgb)));
      xs.forEach((x, i) => {
        const fill = pinta?.(x);
        cols.forEach((h, k) => put(r + 2 + i, c + k, h[1](x), fill ? { ...celda, fill: { fgColor: { rgb: fill } } } : celda));
      });
      return r + 2 + xs.length;
    };
    const fecha = new Date(`${M.dia}T12:00:00-05:00`).toLocaleDateString('es-PE', { weekday: 'long', day: 'numeric', month: 'long' }).toUpperCase();
    put(0, 1, fecha, { font: { bold: true, sz: 12 }, fill: { fgColor: { rgb: 'D9E2F3' } }, border: borde, alignment: { horizontal: 'center' } });
    put(0, 2, '', { fill: { fgColor: { rgb: 'D9E2F3' } }, border: borde });
    merges.push({ s: { r: 0, c: 1 }, e: { r: 0, c: 2 } });
    const B = [['Distrito', (x) => x.distrito || ''], ['Cliente', (x) => x.nombre || ''], ['Pedido', (x) => x.empaque || x.pedido || ''], ['Precio', (x) => Number(x.cobrar) || 0]];
    const estado = (x) => estDesp(x).replace(/^[^\p{L}]+/u, '');
    const moto = (x) => d.filas.find((f) => f.order_id === x.order_id)?.moto || x.moto || '';
    // Bloque 1: impresos con su despacho
    let r = tabla(2, 1, `IMPRESOS DEL DÍA · ${P.imp.length}`, '5B2333', [...B, ['Despacho', estado], ['Motorizado', moto], ['Pedido #', (x) => x.number]], P.imp, (x) => (x.desp === 'salio' ? 'E2F0D9' : x.desp || x.status === 'cancelado' ? 'F8CBAD' : 'FFF2CC'));
    // Bloque 2: no despachados y sin stock, lado a lado
    const r2 = r + 2;
    const fin1 = tabla(r2, 1, `${P.paso ? 'NO DESPACHADOS' : 'POR DESPACHAR'} · ${P.sinDesp.length}`, 'C78A0A', [...B, ['Pedido #', (x) => x.number]], P.sinDesp);
    const fin2 = tabla(r2, 8, `SIN STOCK / NO SALEN · ${P.noSalen.length}`, 'C0392B', [...B, ['Motivo', (x) => `${estado(x)}${x.desp_nota ? ` (${x.desp_nota})` : ''}`]], P.noSalen);
    // Bloque 3: una tabla por motorizado, lado a lado (Distrito, Cliente, Pedido, Precio, Tarifa, Nota)
    const r3 = Math.max(fin1, fin2) + 2;
    put(r3, 1, `${nomDia(M.dia).toUpperCase()} · MOTORIZADOS`, { font: { bold: true, sz: 12 }, fill: { fgColor: { rgb: 'D9E2F3' } }, border: borde, alignment: { horizontal: 'center' } });
    put(r3, 2, '', { fill: { fgColor: { rgb: 'D9E2F3' } }, border: borde });
    merges.push({ s: { r: r3, c: 1 }, e: { r: r3, c: 2 } });
    P.porMoto.forEach((g, i) => {
      const c0 = 1 + i * 7;
      const fin = tabla(r3 + 2, c0, g.m.nombre.toUpperCase(), g.color.replace('#', '').toUpperCase(), [...B, ['Tarifa', () => ''], ['Nota', (x) => (x.resultado ? (RES[x.resultado] || [''])[0].replace(/^[^\p{L}]+/u, '') : '')]], g.xs);
      put(fin, c0 + 2, 'TOTAL', { ...celda, font: { bold: true, sz: 10 } });
      put(fin, c0 + 3, g.xs.reduce((s, x) => s + (Number(x.cobrar) || 0), 0), { ...celda, font: { bold: true, sz: 10 } });
    });
    const W = Math.max(...rows.map((x) => (x ? x.length : 0)));
    for (let k = 0; k < rows.length; k++) {
      rows[k] = rows[k] || [];
      for (let c = 0; c < W; c++) if (rows[k][c] === undefined) rows[k][c] = '';
    }
    const ws = X.utils.aoa_to_sheet(rows);
    for (const [rr, cc, st] of estilos) {
      const ref = X.utils.encode_cell({ r: rr, c: cc });
      if (ws[ref]) ws[ref].s = st;
    }
    ws['!merges'] = merges;
    ws['!cols'] = Array.from({ length: W }, (_, c) => ({ wch: c === 0 || c === 7 || c === 14 ? 3 : [16, 12, 22, 8, 14, 12][(c - 1) % 7] || 12 }));
    const wb = X.utils.book_new();
    X.utils.book_append_sheet(wb, ws, nomDia(M.dia).slice(0, 28) || 'Lima');
    X.writeFile(wb, `Lima ${M.dia}.xlsx`);
  } catch (er) {
    H.toast(`No se pudo armar el Excel: ${er.message}`);
  }
  btn.disabled = false;
}
// 📋 AGENDADOS del día (lo mismo que arriba de la hoja de Google): estado de despacho y el motorizado se elige aquí
const estAg = (x) => (x.desp === 'salio' ? ['✅ Empacado', '#2E9E5E'] : x.etiqueta_at ? ['⏳ Falta empacar', '#c78a0a'] : ['🏷️ Falta imprimir', '#c0392b']);
function agendadosHtml(d) {
  const xs = d.filas.filter((x) => x.tipo === 'hoy' && x.status !== 'cancelado' && !(x.desp && x.desp !== 'salio')).sort(porDistrito);
  const motos = d.motos.filter((m) => m.activo);
  const n = (f) => xs.filter(f).length;
  const sinM = n((x) => !x.moto_id);
  const filas = xs.map((x) => {
    const [et, col] = estAg(x);
    const ojo = x.quitado || (x.reprog ? `📅 Reprogramado · se agendó el ${nomDia(x.reprog)}` : '');
    return `<tr class="${x.quitado ? 'pl-no' : x.reprog ? 'pl-reprog' : x.desp === 'salio' ? 'pl-ok' : 'pl-falta'}"${x.reprog && !x.quitado ? ' style="background:#ece0fb"' : ''}>
      <td>${e(x.distrito || '—')}</td><td><b>${e(x.nombre)}</b> ${e(x.apellido || '')}<br><small class="muted">#${x.number} · ${e(x.tienda)}</small></td>
      <td><span title="${e(x.pedido)}">${e(x.empaque || x.pedido)}</span></td><td><b>${sol(x.cobrar)}</b></td>
      <td><span style="color:${col};font-weight:600">${et}</span></td>
      <td><select data-amoto data-o="${x.order_id}"><option value="">— elegir —</option>${motos.map((m) => `<option value="${m.id}" ${m.id === x.moto_id ? 'selected' : ''}>🛵 ${e(m.nombre)}</option>`).join('')}</select></td>
      <td>${ojo ? `<small style="color:${x.quitado ? '#c0392b' : '#5b2a86'};font-weight:600">${e(ojo)}</small>` : ''}</td></tr>`;
  }).join('');
  return `<div class="despsep" style="color:inherit">📋 AGENDADOS del ${e(nomDia(M.dia).toLowerCase() === 'hoy' ? 'día' : nomDia(M.dia))} · ${xs.length} · elige el motorizado ▼</div>
    <div class="despcards">
      <div><b>${xs.length}</b><span>📋 Agendados</span></div>
      <div class="ok"><b>${n((x) => x.desp === 'salio')}</b><span>✅ Empacados</span></div>
      <div class="warn"><b>${n((x) => x.desp !== 'salio' && x.etiqueta_at)}</b><span>⏳ Falta empacar</span></div>
      <div class="${n((x) => !x.etiqueta_at) ? 'bad' : ''}"><b>${n((x) => !x.etiqueta_at)}</b><span>🏷️ Falta imprimir</span></div>
      <div class="${sinM ? 'warn' : 'ok'}"><b>${sinM}</b><span>🛵 Sin motorizado</span></div>
    </div>
    ${xs.length ? `<div class="limatbl pltbl"><table><thead><tr style="background:#5b2333;color:#fff"><th>Distrito</th><th>Cliente</th><th>Pedido</th><th>Cobrar</th><th>Despacho</th><th>Motorizado</th><th>Ojo</th></tr></thead><tbody>${filas}</tbody></table></div>` : '<p class="muted">No hay pedidos agendados para este día.</p>'}
    <small class="muted">Los agendados que caen en este día por la hora de corte. Al elegir el motorizado, el pedido pasa a su ruta (también en la hoja de Google). Los morados son de días antes que se pasaron a este día: confírmale a la clienta.</small>`;
}

// 🛵 Ruta de un motorizado: un casillero por pedido con todo lo que necesita, para copiar y pegar uno por uno en su grupo
const telTxt = (c) => (String(c || '').replace(/\D/g, '').slice(-9).replace(/^(\d{3})(\d{3})(\d{3})$/, '$1 $2 $3'));
function textoRuta(x, i) {
  const dir = [x.direccion, x.distrito].filter(Boolean).join(', ');
  const mapa = dir ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${dir}, Lima, Perú`)}` : '';
  return [
    `${i}) 📦 *Pedido #${x.number}*`,
    `👤 ${[x.nombre, x.apellido].filter(Boolean).join(' ')}`,
    x.celular ? `📱 ${telTxt(x.celular)}` : '',
    `📍 ${x.distrito || '—'}`,
    x.direccion ? `🏠 ${x.direccion}` : '',
    x.referencia ? `🔎 Ref: ${x.referencia}` : '',
    mapa ? `🗺️ ${mapa}` : '',
    `🛍️ ${x.pedido}${x.empaque ? ` (${x.empaque})` : ''}`,
    x.cobrar > 0 ? `💰 *Cobrar: ${sol(x.cobrar)}*` : '✅ Ya pagó todo · no cobrar',
  ].filter(Boolean).join('\n');
}
const rutaKey = (motoId) => `scrm:ruta:${M.dia}:${motoId}`;
// (26 dic) Orden para copiar plantillas: NO es alfabético (el Excel, la hoja y la planilla sí). Cada pedido recibe su número
// una sola vez, por orden de asignación al motorizado; el que entra después sigue la secuencia (21, 22…) al final.
// `prev` = lo guardado {n: {order_id: número}, max}; la primera vez, los ya copiados conservan los primeros números.
export function numerarRuta(ys, prev, hechos = new Set()) {
  const n = {};
  let max = prev?.max || 0;
  for (const x of ys) if (prev?.n?.[x.order_id]) n[x.order_id] = prev.n[x.order_id];
  const llegada = (a, b) => (a.viaje_at || 0) - (b.viaje_at || 0) || a.order_id - b.order_id;
  const nuevos = ys.filter((x) => !n[x.order_id]);
  const antes = prev ? [] : nuevos.filter((x) => hechos.has(x.order_id)).sort(porDistrito);
  for (const x of [...antes, ...nuevos.filter((y) => !antes.includes(y)).sort(llegada)]) n[x.order_id] = ++max;
  return { n, max };
}
const leerLS = (k) => {
  try {
    return JSON.parse(localStorage.getItem(k) || 'null');
  } catch {
    return null;
  }
};
function ordenRuta(motoId) {
  const ys = M.data.filas.filter((x) => x.moto_id === motoId && x.status !== 'cancelado');
  const hechos = new Set(leerLS(rutaKey(motoId)) || []);
  const k = `${rutaKey(motoId)}:n`;
  const o = numerarRuta(ys, leerLS(k), hechos);
  if (ys.length) {
    try {
      localStorage.setItem(k, JSON.stringify(o));
    } catch {}
  }
  return { hechos, ys: ys.map((x) => ({ ...x, num: o.n[x.order_id] })).sort((a, b) => a.num - b.num) };
}
function rutaMoto(motoId) {
  const m = motoDe(motoId);
  let { ys, hechos } = ordenRuta(motoId);
  if (!ys.length) return H.toast(`${m?.nombre || 'Ese motorizado'} todavía no tiene pedidos este día.`);
  const total = ys.reduce((s, x) => s + x.cobrar, 0);
  const cab = `🛵 *Ruta ${m?.nombre || ''}* · ${nomDia(M.dia)} · ${ys.length} pedidos · cobrar ${sol(total)}`;
  const txts = ys.map((x) => textoRuta(x, x.num));
  H.modal(`<h3 style="margin:0 0 4px">🛵 Ruta ${e(m?.nombre || '')} · ${e(nomDia(M.dia))}</h3>
    <p class="note" style="margin:0 0 8px">${ys.length} pedidos · cobrar <b>${sol(total)}</b>. Toca «📋 Copiar» en cada casillero y pégalo en el grupo de ${e(m?.nombre || 'tu motorizado')}. Los que ya copiaste quedan en verde y los pedidos nuevos salen al final.</p>
    <div class="row" style="gap:6px;flex-wrap:wrap;margin-bottom:8px"><button class="iconbtn sm" data-rcab>📋 Copiar el encabezado</button><button class="iconbtn sm" data-rall>📋 Copiar todo junto</button><button class="iconbtn sm" data-rreset>↺ Desmarcar copiados</button></div>
    <div class="rutalist" style="display:flex;flex-direction:column;gap:8px;max-height:62vh;overflow:auto">
      ${ys.map((x, i) => `<div class="rutacard" data-ri="${i}" style="border:1px solid var(--line,#ddd);border-radius:10px;padding:8px 10px;background:${hechos.has(x.order_id) ? 'rgba(46,158,94,.18)' : 'var(--surface)'}">
        <pre style="white-space:pre-wrap;margin:0 0 6px;font:13px/1.35 inherit">${e(txts[i])}</pre>
        <button class="send" data-rcopy="${i}" style="padding:6px 12px">${hechos.has(x.order_id) ? '✅ Copiado · copiar otra vez' : '📋 Copiar'}</button></div>`).join('')}
    </div>`);
  const box = document.querySelector('#layer .modal');
  // Si ya copiaste algunos, la lista abre en el primero que falta
  const falta = ys.findIndex((x) => !hechos.has(x.order_id));
  const lista = box?.querySelector('.rutalist');
  if (falta > 0 && lista) lista.scrollTop = lista.children[falta].getBoundingClientRect().top - lista.getBoundingClientRect().top;
  const copiar = async (txt) => {
    try {
      await navigator.clipboard.writeText(txt);
      return true;
    } catch {
      prompt('Copia este texto:', txt);
      return false;
    }
  };
  const guardar = () => {
    try {
      localStorage.setItem(rutaKey(motoId), JSON.stringify([...hechos]));
    } catch {}
  };
  box?.addEventListener('click', async (ev) => {
    const t = ev.target.closest('button');
    if (!t) return;
    if (t.hasAttribute('data-rcab')) return (await copiar(cab)) && H.toast('📋 Encabezado copiado');
    if (t.hasAttribute('data-rall')) return (await copiar([cab, ...txts].join('\n\n'))) && H.toast(`📋 Ruta completa de ${m?.nombre || ''} copiada`);
    if (t.hasAttribute('data-rreset')) {
      hechos = new Set();
      guardar();
      box.querySelectorAll('.rutacard').forEach((c) => (c.style.background = 'var(--surface)'));
      box.querySelectorAll('[data-rcopy]').forEach((b) => (b.textContent = '📋 Copiar'));
      return;
    }
    if (t.dataset.rcopy != null) {
      const i = Number(t.dataset.rcopy);
      await copiar(txts[i]);
      hechos.add(ys[i].order_id);
      guardar();
      t.textContent = '✅ Copiado · copiar otra vez';
      t.closest('.rutacard').style.background = 'rgba(46,158,94,.18)';
      H.toast(`📋 Pedido #${ys[i].number} copiado (${[...hechos].filter((id) => ys.some((y) => y.order_id === id)).length} de ${ys.length})`);
    }
  });
}

function copiarLista(motoId) {
  const m = motoDe(motoId);
  const { ys } = ordenRuta(motoId);
  const total = ys.reduce((s, x) => s + x.cobrar, 0);
  const txt = [`🛵 ${m?.nombre || ''} · ${nomDia(M.dia)} · ${ys.length} pedidos · cobrar ${sol(total)}`, '']
    .concat(ys.map((x) => [`${x.num}) #${x.number} ${x.nombre} ${x.apellido}`.trim(), `📍 ${x.distrito}${x.direccion ? ` · ${x.direccion}` : ''}${x.referencia ? ` (${x.referencia})` : ''}`, x.celular ? `📱 ${x.celular}` : '', `🛍️ ${x.pedido}`, `💰 Cobrar ${sol(x.cobrar)}`, ''].filter((l, j) => l || j === 5).join('\n')))
    .join('\n');
  navigator.clipboard?.writeText(txt).then(() => H.toast(`📋 Lista de ${m?.nombre || ''} copiada`), () => prompt('Copia la lista:', txt));
}
function escanearMoto() {
  const chips = () => M.data.motos.filter((m) => m.activo).map((m) => `<button class="chip ${m.id === M.sel ? 'on' : ''}" data-csel="${m.id}">🛵 ${e(m.nombre)} <span class="n">${M.data.filas.filter((x) => x.moto_id === m.id).length}</span></button>`).join('');
  const arriba = () => `<div class="limachips">${chips()}</div><div class="empcont">Escaneando para <b>${e(motoDe(M.sel)?.nombre || '')}</b></div>`;
  abrirCamara({
    titulo: '🛵 Escanear para motorizado',
    arriba: arriba(),
    alCerrar: () => cargarM(true),
    onClick: (t, ov) => {
      if (t.dataset.csel) {
        M.sel = Number(t.dataset.csel);
        try {
          localStorage.setItem(selKey, String(M.sel));
        } catch {}
        ov.querySelector('.limatop').innerHTML = arriba();
        SC?.vistos.clear();
      }
    },
    onCode: async (code, ov) => {
      const moto = motoDe(M.sel);
      try {
        const r = await H.api('POST', '/motos/asignar', { code, moto_id: M.sel, dia: M.dia });
        const p = r.pedido || {};
        const quien = `<b>#${p.number} ${e(p.nombre)} ${e(p.apellido)}</b> <span>${e(p.distrito || '')} · ${e(p.tienda)}</span>`;
        if (r.aviso) {
          pito(false);
          nota(ov, `<div class="empok mal">⚠️ ${quien} · ${e(r.aviso)}</div>`);
        } else if (r.ya) {
          pito(false);
          nota(ov, `<div class="empok ya">↺ ${quien} · ya era de ${e(r.moto)}</div>`);
        } else {
          pito(true);
          nota(ov, `<div class="empok">🛵 Para <b>${e(r.moto)}</b> · ${quien}${r.antes ? ` · <b>antes era de ${e(r.antes)}</b>` : ''}</div>${r.ojo ? `<div class="empok ya">${e(r.ojo)}</div>` : ''}`);
          const f = M.data.filas.find((x) => x.order_id === p.order_id);
          if (f) {
            f.moto_id = moto?.id;
            f.moto = moto?.nombre;
          }
          ov.querySelector('.limatop .limachips').innerHTML = chips();
        }
      } catch (er) {
        pito(false);
        nota(ov, `<div class="empok mal">⚠️ ${e(er.message)}</div>`);
      }
    },
  });
}
