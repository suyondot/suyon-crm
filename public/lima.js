// 🛵 Lima (16 dic 2026, pedido de Jordan)
// 1) Despacho → Lima → «📦 Empacar»: cada paquete se escanea UNA vez (✅ Empacado). Si lo vuelven a pasar sale la alerta
//    con el día y la hora en que se empacó (y quién), para no armar dos veces el mismo pedido.
// 2) «🛵 Motorizados» (solo dueños): los pedidos de hoy (desde el corte de ayer hasta el de hoy), se escanea cada paquete
//    con el motorizado elegido, se ve qué lleva cada uno y cuánto cobra, se marca Entregado / No entregado / Reprogramado
//    y sale la tasa de entrega de cada motorizado. Lo que no se empacó (sin stock) sale aparte para avisar a la clienta.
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
      <video playsinline muted></video>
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
  try {
    SC.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
    video.srcObject = SC.stream;
    await video.play();
  } catch {
    ov.querySelector('.empult').innerHTML = '<div class="cobup">No se pudo abrir la cámara. Da permiso de cámara, o escribe el código de la etiqueta.</div>';
    return;
  }
  let det = null;
  if ('BarcodeDetector' in window) {
    try {
      det = new window.BarcodeDetector({ formats: ['qr_code'] });
    } catch {}
  }
  if (!det) await cargarJS('https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js', 'jsQR').catch(() => {});
  const cv = document.createElement('canvas');
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  const loop = async () => {
    if (!SC || SC.video !== video) return;
    if (!SC.ocupado && video.readyState >= 2) {
      let code = '';
      try {
        if (det) code = (await det.detect(video))[0]?.rawValue || '';
        else if (window.jsQR) {
          cv.width = video.videoWidth;
          cv.height = video.videoHeight;
          ctx.drawImage(video, 0, 0);
          code = window.jsQR(ctx.getImageData(0, 0, cv.width, cv.height).data, cv.width, cv.height)?.data || '';
        }
      } catch {}
      if (code) await leer(code);
    }
    setTimeout(loop, 200);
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
    <div class="despprint"><button class="iconbtn btn-solid despscan" data-lemp>📷 Escanear paquetes empacados (Lima)</button>
      <small>Si un pedido no se puede armar (no hay stock, canceló), márcalo abajo en «Faltan empacar»: así el dueño lo ve y se le avisa a la clienta.</small></div>
    ${falta.length ? `<div class="despsep">⏳ Faltan empacar (${falta.length})</div><div class="desplist">${falta.map((x) => filaEmp(x, `<button class="iconbtn sm" data-lno="stock" ${k(x)}>❌ Falta stock</button><button class="iconbtn sm" data-lno="cancelo" ${k(x)}>🚫 Canceló</button><button class="iconbtn sm" data-lno="reprog" ${k(x)}>📅 Reprogramado</button>`)).join('')}</div>` : ''}
    ${no.length ? `<div class="despsep">❌ No salen (${no.length})</div><div class="desplist">${no.map((x) => filaEmp(x, `<button class="iconbtn sm" data-lno="" ${k(x)}>↺ Quitar marca</button>`)).join('')}</div>` : ''}
    ${emp.length ? `<div class="despsep" style="color:#2E9E5E">✅ Empacados (${emp.length})</div><div class="desplist">${emp.map((x) => filaEmp(x, `<button class="iconbtn sm" data-lno="" ${k(x)}>↺ Quitar empacado</button>`)).join('')}</div>` : ''}
    ${!xs.length ? '<p class="muted">No hay pedidos de Lima para este día.</p>' : ''}`;
  box.onclick = async (ev) => {
    const t = ev.target.closest('button');
    if (!t) return;
    if (t.hasAttribute('data-lemp')) return escanearEmpaque();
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
  const cuenta = () => {
    const n = (d.filas || []).filter((x) => x.desp === 'salio').length;
    return `📦 Empacados Lima: <b>${n}</b> de ${(d.filas || []).length}`;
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
          nota(ov, `<div class="empok ${p.lima ? '' : 'lima'}">✅ Empacado · ${quien}${p.lima ? '' : ' · ⚠️ es de PROVINCIA'}</div>`);
          const f = (d.filas || []).find((x) => x.order_id === p.order_id);
          if (f) f.desp = 'salio';
          if (r.cuenta && p.lima) ov.querySelector('.empcont').innerHTML = `📦 Empacados Lima hoy: <b>${r.cuenta.empacadas}</b>`;
        }
      } catch (er) {
        pito(false);
        nota(ov, `<div class="empok mal">⚠️ ${e(er.message)}</div>`);
      }
    },
  });
}

/* ---------- 2) 🛵 Motorizados (solo dueños) ---------- */
const M = { lq: '', busca: [], dia: '', data: null, sel: null, dias: 7, timer: null, firma: '', abiertos: new Set(), content: null };
const selKey = 'scrm:moto-sel';
export async function renderMotos(content) {
  M.content = content;
  if (!M.dia) M.dia = hoyK();
  try {
    M.sel = Number(localStorage.getItem(selKey)) || null;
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
    const firma = JSON.stringify([d.filas.map((x) => [x.order_id, x.desp, x.moto_id, x.resultado, x.status, x.moto_aviso_at, x.recup]), d.motos, d.tasa, (d.recup || []).map((x) => [x.order_id, x.recup, x.respondio, x.entrega])]);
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
      <div class="limamotobtns"><button class="iconbtn sm" data-mcopy="${m.id}">📋 Copiar lista para ${e(m.nombre)}</button></div>
      ${tabla(ys, false)}</details>`;
  }).join('');
  const tasa = (d.tasa || []).map((t) => `<tr><td><b>${e(t.nombre)}</b>${t.activo ? '' : ' <small class="muted">(inactivo)</small>'}</td><td>${t.llevo}</td><td style="color:#2E9E5E">${t.entregados}</td><td style="color:#c0392b">${t.no_entregados}</td><td style="color:#c78a0a">${t.reprogramados}</td><td>${t.pendientes}</td>
    <td><b style="color:${t.tasa == null ? 'inherit' : t.tasa >= 85 ? '#2E9E5E' : t.tasa >= 70 ? '#c78a0a' : '#c0392b'}">${t.tasa == null ? '—' : `${t.tasa}%`}</b></td><td>${sol(t.cobrado)}</td></tr>`).join('');
  box.innerHTML = `
    <div class="desphead"><b>Pedidos de Lima del ${e(nomDia(M.dia).toLowerCase() === 'hoy' ? 'día de hoy' : nomDia(M.dia))}</b><span class="desphbtns"><button class="iconbtn sm" data-mmotos>⚙️ Motorizados</button></span></div>
    <div class="despdays">${dias.map((k) => `<button class="despday ${k === M.dia ? 'on' : ''}" data-mdia="${k}"><b>${nomDia(k)}</b></button>`).join('')}</div>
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
      <small class="muted">Elige el motorizado y pasa sus paquetes por la cámara: cada QR queda para él. Puedes cambiar de motorizado sin cerrar la cámara. ${porAsignar.length ? `<b>${porAsignar.length} empacado${porAsignar.length === 1 ? '' : 's'} todavía sin motorizado.</b>` : ''}</small>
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
function copiarLista(motoId) {
  const m = motoDe(motoId);
  const ys = M.data.filas.filter((x) => x.moto_id === motoId && x.status !== 'cancelado');
  const total = ys.reduce((s, x) => s + x.cobrar, 0);
  const txt = [`🛵 ${m?.nombre || ''} · ${nomDia(M.dia)} · ${ys.length} pedidos · cobrar ${sol(total)}`, '']
    .concat(ys.map((x, i) => [`${i + 1}) #${x.number} ${x.nombre} ${x.apellido}`.trim(), `📍 ${x.distrito}${x.direccion ? ` · ${x.direccion}` : ''}${x.referencia ? ` (${x.referencia})` : ''}`, x.celular ? `📱 ${x.celular}` : '', `🛍️ ${x.pedido}`, `💰 Cobrar ${sol(x.cobrar)}`, ''].filter((l, j) => l || j === 5).join('\n')))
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
          nota(ov, `<div class="empok">🛵 Para <b>${e(r.moto)}</b> · ${quien}${r.antes ? ` · <b>antes era de ${e(r.antes)}</b>` : ''}</div>`);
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
