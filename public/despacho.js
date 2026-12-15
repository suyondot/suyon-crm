// 📦 Despacho (14 dic 2026, pedido de Jordan): etiquetas con QR de todos los pedidos agendados, impresas de una vez
// en la etiquetera (PDF de 76 × 100 mm, el formato que se probó en la 4BARCODE / RedPOS), escanear con el celular para
// marcar ✅ Salió / ❌ Falta stock / 🚫 Canceló / 📅 Reprogramado, y control por día de qué salió y qué no.
// Lima: los dueños marcan Entregado / No entregado / Reprogramado.
let H;
export function initDespacho(ctx) {
  H = ctx;
}
const D = { modo: 'prov', desde: '', hasta: '', data: null, sel: new Set(), f: 'todo', cargando: false, atras: true, scan: null };
const e = (s) => H.esc(s ?? '');
const DAY = 864e5;
const hoyK = () => new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10);
const diaK = (t) => new Date(t - 5 * 3600e3).toISOString().slice(0, 10);
const hora = (t) => new Date(t).toLocaleTimeString('es-PE', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Lima' });
const nomDia = (k) => {
  if (k === hoyK()) return 'Hoy';
  if (k === diaK(Date.now() - DAY)) return 'Ayer';
  const s = new Date(`${k}T12:00:00-05:00`).toLocaleDateString('es-PE', { weekday: 'short', day: 'numeric', timeZone: 'America/Lima' });
  return s.charAt(0).toUpperCase() + s.slice(1);
};
const DESP = { salio: ['✅ Salió', '#2E9E5E'], stock: ['❌ Falta stock', '#c0392b'], cancelo: ['🚫 Canceló', '#7a6a58'], reprog: ['📅 Reprogramado', '#c78a0a'] };
const ENTREGA = { entregado: ['✔ Entregado', '#2E9E5E'], rechazado: ['✖ No entregado', '#c0392b'], reprogramado: ['↻ Reprogramado', '#c78a0a'], en_ruta: ['🛵 En ruta', '#2f6fd0'] };
const destino = (x) => (x.modo === 'prov' ? `${x.courier === 'olva' ? 'Olva' : 'Shalom'}: ${x.sede || '—'}` : `Lima: ${x.distrito || '—'}`);
const prendasTxt = (x) => x.items.map((it) => `${it.cantidad > 1 ? `${it.cantidad} ` : ''}${[it.talla, it.color].filter(Boolean).join(' ')}`).join(' · ');

export async function renderDespacho(content) {
  if (!D.desde) D.desde = D.hasta = hoyK();
  content.innerHTML = '<div class="desp"><div id="despbody"><div class="cobup"><span class="spin"></span> Cargando pedidos…</div></div></div>';
  await cargar(content);
}

async function cargar(content) {
  try {
    D.data = await H.api('GET', `/despacho?modo=${D.modo}&desde=${D.desde}&hasta=${D.hasta}`);
    // Por defecto quedan marcadas las que aún no tienen etiqueta impresa
    D.sel = new Set(todos().filter((x) => !x.etiqueta_at && !x.desp).map((x) => x.order_id));
  } catch (er) {
    D.data = { error: er.message };
  }
  draw(content);
}

const todos = () => [...(D.data?.lista || []), ...(D.atras ? D.data?.atras || [] : [])];
function filtrar(xs) {
  if (D.f === 'sin') return xs.filter((x) => !x.desp);
  if (D.f === 'salio') return xs.filter((x) => x.desp === 'salio');
  if (D.f === 'no') return xs.filter((x) => x.desp && x.desp !== 'salio');
  if (D.f === 'noimp') return xs.filter((x) => !x.etiqueta_at);
  return xs;
}

function draw(content) {
  const box = content.querySelector('#despbody');
  if (!box) return;
  const d = D.data;
  if (d?.error) {
    box.innerHTML = `<div class="cobup">${e(d.error)}</div>`;
    return;
  }
  const lista = d.lista;
  const n = (f) => lista.filter(f).length;
  const sal = n((x) => x.desp === 'salio');
  const no = n((x) => x.desp && x.desp !== 'salio');
  const imp = n((x) => x.etiqueta_at);
  const lima = D.modo === 'lima';
  const dias = (d.dias || []).map((x) => `<button class="despday ${D.desde === x.dia && D.hasta === x.dia ? 'on' : ''}" data-dday="${x.dia}"><b>${nomDia(x.dia)}</b><span>${x.total} ped.</span><small>✅ ${x.salio}${x.no ? ` · ❌ ${x.no}` : ''}${x.total - x.salio - x.no > 0 ? ` · ⏳ ${x.total - x.salio - x.no}` : ''}</small></button>`).join('');
  const chips = [
    ['todo', 'Todos', lista.length + (D.atras ? d.atras.length : 0)],
    ['sin', '⏳ Por escanear', null],
    ['salio', '✅ Salieron', null],
    ['no', '❌ No salieron', null],
    ['noimp', '🏷️ Sin etiqueta', null],
  ].map(([k, l, c]) => `<button class="chip" data-df="${k}" aria-pressed="${D.f === k}">${l}${c != null ? ` <span class="n">${c}</span>` : ''}</button>`).join('');
  const rows = (xs, titulo) => (xs.length ? `${titulo ? `<div class="despsep">${titulo}</div>` : ''}${xs.map((x) => fila(x, lima && d.dueno)).join('')}` : '');
  const vis = filtrar(lista);
  const visA = D.atras ? filtrar(d.atras) : [];
  const nsel = D.sel.size;
  box.innerHTML = `
    <div class="desphead">
      <div class="seg"><button data-dm="prov" aria-pressed="${!lima}">🚚 Provincia</button><button data-dm="lima" aria-pressed="${lima}">🛵 Lima</button></div>
      <button class="iconbtn btn-solid despscan" data-dscan>📷 Escanear QR</button>
    </div>
    <div class="despdays">${dias}</div>
    <div class="despcards">
      <div><b>${lista.length}</b><span>Agendados</span></div>
      <div><b>${imp}</b><span>🏷️ Etiqueta impresa</span></div>
      <div class="ok"><b>${sal}</b><span>✅ Salieron</span></div>
      <div class="bad"><b>${no}</b><span>❌ No salieron</span></div>
      <div><b>${lista.length - sal - no}</b><span>⏳ Por escanear</span></div>
    </div>
    <div class="despprint">
      <button class="iconbtn btn-solid" data-dprint ${nsel ? '' : 'disabled'}>🖨️ Imprimir ${nsel} etiqueta${nsel === 1 ? '' : 's'}</button>
      <button class="iconbtn sm" data-dselall>${nsel ? 'Quitar todas' : 'Marcar todas'}</button>
      <button class="iconbtn sm" data-dselnew>Solo las sin etiqueta</button>
      <label class="despchk"><input type="checkbox" data-datras ${D.atras ? 'checked' : ''}> Incluir los de días anteriores que no salieron (${d.atras.length})</label>
      <small>Sale un PDF de 76 × 100 mm. Ábrelo y mándalo a la etiquetera (4BARCODE) con «Tamaño real»: salen todas seguidas, en este orden.</small>
    </div>
    <div class="chips">${chips}</div>
    <div class="desplist">${rows(vis, '') || (visA.length ? '' : '<p class="muted">No hay pedidos en este día con este filtro.</p>')}${rows(visA, `⏰ De días anteriores sin salir (${visA.length})`)}</div>`;
  bind(content);
}

function fila(x, entregas) {
  const ds = DESP[x.desp];
  const en = ENTREGA[x.status];
  return `<div class="desprow ${x.desp === 'salio' ? 'ok' : x.desp ? 'bad' : ''}">
    <label class="despsel"><input type="checkbox" data-dsel="${x.order_id}" ${D.sel.has(x.order_id) ? 'checked' : ''}></label>
    <div class="despinfo">
      <div class="desptop"><b>#${x.number} ${e(x.nombre)}</b> <span class="muted">· ${e(x.tienda)} · ${diaK(x.agendado_at) === hoyK() ? '' : `${nomDia(diaK(x.agendado_at))} `}${hora(x.agendado_at)}</span></div>
      <div>${e(destino(x))}${x.modo === 'lima' && x.direccion ? ` · <span class="muted">${e(x.direccion)}</span>` : ''}</div>
      <div class="despprend">📦 ${e(x.empaque || prendasTxt(x))} <span class="muted">(${x.prendas} prenda${x.prendas === 1 ? '' : 's'})</span></div>
      <div class="desptags">${x.etiqueta_at ? '<span class="dtag">🏷️ Impresa</span>' : '<span class="dtag off">🏷️ Sin etiqueta</span>'}${ds ? `<span class="dtag" style="background:${ds[1]};color:#fff">${ds[0]}${x.desp_nota ? ` · ${e(x.desp_nota)}` : ''}</span>` : ''}${en ? `<span class="dtag" style="border-color:${en[1]};color:${en[1]}">${en[0]}</span>` : ''}${x.guia ? `<span class="dtag">🧾 ${e(x.guia)}</span>` : ''}</div>
    </div>
    <div class="despacts">
      ${Object.entries(DESP).map(([k, v]) => `<button class="iconbtn sm ${x.desp === k ? 'btn-solid' : ''}" data-dmark="${x.order_id}:${x.store_id}:${k}" title="${v[0]}">${v[0].split(' ')[0]}</button>`).join('')}
      ${entregas ? `<span class="despent">${[['entregado', '✔'], ['no_entregado', '✖'], ['reprogramado', '↻']].map(([k, ic]) => `<button class="iconbtn sm" data-dent="${x.order_id}:${x.store_id}:${k}" title="${k === 'entregado' ? 'Entregado' : k === 'no_entregado' ? 'No entregado' : 'Reprogramado'}">${ic}</button>`).join('')}</span>` : ''}
    </div>
  </div>`;
}

function bind(content) {
  const box = content.querySelector('#despbody');
  box.onclick = async (ev) => {
    const t = ev.target.closest('button,input');
    if (!t) return;
    if (t.dataset.dm) {
      D.modo = t.dataset.dm;
      D.f = 'todo';
      return cargar(content);
    }
    if (t.dataset.dday) {
      D.desde = D.hasta = t.dataset.dday;
      return cargar(content);
    }
    if (t.dataset.df) {
      D.f = t.dataset.df;
      return draw(content);
    }
    if (t.dataset.dsel) {
      const id = Number(t.dataset.dsel);
      t.checked ? D.sel.add(id) : D.sel.delete(id);
      return draw(content);
    }
    if (t.hasAttribute('data-datras')) {
      D.atras = t.checked;
      return draw(content);
    }
    if (t.hasAttribute('data-dselall')) {
      D.sel = D.sel.size ? new Set() : new Set(todos().map((x) => x.order_id));
      return draw(content);
    }
    if (t.hasAttribute('data-dselnew')) {
      D.sel = new Set(todos().filter((x) => !x.etiqueta_at && !x.desp).map((x) => x.order_id));
      return draw(content);
    }
    if (t.hasAttribute('data-dprint')) return imprimir(content);
    if (t.hasAttribute('data-dscan')) return abrirScanner(content);
    if (t.dataset.dmark) {
      const [order_id, store_id, estado] = t.dataset.dmark.split(':');
      const x = todos().find((y) => y.order_id === Number(order_id));
      return marcar(content, { order_id, store_id, estado: x?.desp === estado ? '' : estado });
    }
    if (t.dataset.dent) {
      const [order_id, store_id, estado] = t.dataset.dent.split(':');
      let nota = '';
      if (estado !== 'entregado') {
        nota = prompt(estado === 'no_entregado' ? '¿Por qué no se entregó? (opcional)' : '¿Para cuándo se reprogramó? (opcional)') ?? null;
        if (nota === null) return;
      }
      try {
        await H.api('POST', '/despacho/entrega', { order_id, store_id, estado, nota });
        H.toast('Listo ✅');
        return cargar(content);
      } catch (er) {
        return H.toast(er.message);
      }
    }
  };
}

async function marcar(content, b) {
  if (b.estado && b.estado !== 'salio') {
    const nota = prompt(b.estado === 'stock' ? '¿Qué falta? (ej. «M Negro»)' : b.estado === 'reprog' ? '¿Para cuándo? (opcional)' : '¿Algún detalle? (opcional)');
    if (nota === null) return null;
    b.nota = nota;
  }
  try {
    const r = await H.api('POST', '/despacho/marcar', b);
    if (D.data && !D.data.error) {
      for (const k of ['lista', 'atras']) D.data[k] = D.data[k].map((x) => (x.order_id === r.pedido.order_id ? { ...x, ...r.pedido, agendado_at: x.agendado_at } : x));
      if (content) draw(content);
    }
    return r.pedido;
  } catch (er) {
    H.toast(er.message);
    return null;
  }
}

/* ---------- 🖨️ Etiquetas en PDF (76 × 100 mm, una por página, en orden) ---------- */
const libs = {};
function cargarJS(url, global) {
  if (window[global]) return Promise.resolve();
  if (!libs[url]) {
    libs[url] = new Promise((ok, ko) => {
      const s = document.createElement('script');
      s.src = url;
      s.onload = ok;
      s.onerror = () => {
        libs[url] = null;
        ko(new Error('No se pudo cargar. Revisa tu internet y vuelve a intentar.'));
      };
      document.head.appendChild(s);
    });
  }
  return libs[url];
}
const PT = 0.3528; // 1 punto en mm

async function imprimir(content) {
  const pedidos = todos().filter((x) => D.sel.has(x.order_id));
  if (!pedidos.length) return;
  const ya = pedidos.filter((x) => x.etiqueta_at).length;
  if (ya && !confirm(`${ya} de estas ${pedidos.length} ya tenían su etiqueta impresa. ¿Imprimirlas otra vez?`)) return;
  const btn = content.querySelector('[data-dprint]');
  if (btn) {
    btn.disabled = true;
    btn.textContent = '⏳ Armando el PDF…';
  }
  try {
    await Promise.all([cargarJS('https://cdn.jsdelivr.net/npm/jspdf@2.5.1/dist/jspdf.umd.min.js', 'jspdf'), cargarJS('https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js', 'qrcode')]);
    const r = await H.api('POST', '/despacho/etiquetas', { pedidos: pedidos.map((x) => ({ order_id: x.order_id, store_id: x.store_id })) });
    // Mismo orden de la lista
    const pos = Object.fromEntries(pedidos.map((x, i) => [x.order_id, i]));
    const ps = r.pedidos.sort((a, b) => pos[a.order_id] - pos[b.order_id]);
    const doc = pdfEtiquetas(ps);
    doc.save(`etiquetas-${D.modo === 'lima' ? 'lima' : 'provincia'}-${D.desde}${D.hasta !== D.desde ? `-al-${D.hasta}` : ''}.pdf`);
    H.toast(`🖨️ ${ps.length} etiquetas listas. Abre el PDF y mándalo a la etiquetera.`);
  } catch (er) {
    H.toast(er.message);
  }
  await cargar(content);
}

function pdfEtiquetas(ps) {
  const { jsPDF } = window.jspdf;
  const W = 76;
  const Hh = 100;
  const m = 4;
  const doc = new jsPDF({ unit: 'mm', format: [W, Hh], orientation: 'portrait' });
  ps.forEach((x, i) => {
    if (i) doc.addPage([W, Hh], 'portrait');
    let y = m;
    const maxw = W - 2 * m;
    const bloque = (tit, val, fs, lineas = 2) => {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(fs * 0.85);
      y += fs * PT;
      doc.text(tit, m, y);
      doc.setFontSize(fs);
      for (const ln of doc.splitTextToSize(String(val || '—'), maxw).slice(0, lineas)) {
        y += fs * 1.1 * PT;
        doc.text(ln, m, y);
      }
      y += fs * 0.5 * PT;
    };
    if (x.modo === 'prov') {
      bloque(`${x.courier === 'olva' ? 'Olva' : 'Shalom'}:`, x.sede, 15);
      bloque('Cliente:', x.nombre, 15);
      doc.setFontSize(17);
      y += 18 * PT;
      doc.text(`DNI: ${x.dni || '—'}`, m, y);
      y += 22 * PT;
      doc.text(`CEL: ${x.celular || '—'}`, m, y);
    } else {
      bloque('Lima:', x.distrito, 15, 1);
      bloque('Dirección:', [x.direccion, x.referencia].filter(Boolean).join(' · '), 12, 3);
      bloque('Cliente:', x.nombre, 14);
      doc.setFontSize(17);
      y += 18 * PT;
      doc.text(`CEL: ${x.celular || '—'}`, m, y);
    }
    // QR: solo el código del pedido (sin enlace ni marca)
    const q = window.qrcode(0, 'M');
    q.addData(x.qr);
    q.make();
    const nmod = q.getModuleCount();
    const qs = 24;
    const cel = qs / (nmod + 2);
    const qx = W - m - qs;
    const qy = Hh - m - qs;
    doc.setFillColor(0, 0, 0);
    for (let r0 = 0; r0 < nmod; r0++) for (let c0 = 0; c0 < nmod; c0++) if (q.isDark(r0, c0)) doc.rect(qx + (c0 + 1) * cel, qy + (r0 + 1) * cel, cel + 0.02, cel + 0.02, 'F');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.text(`Pedido #${x.number} · ${x.qr}`, m, Hh - m - 0.7);
  });
  return doc;
}

/* ---------- 📷 Escanear (cámara del celular o PC) ---------- */
async function abrirScanner(content) {
  cerrarScanner();
  const ov = document.createElement('div');
  ov.className = 'despscanov';
  ov.innerHTML = `<div class="despscanbox">
      <div class="desphead"><b>📷 Escanear etiqueta</b><button class="iconbtn sm" data-sx>Cerrar</button></div>
      <video playsinline muted></video>
      <div class="despmanual"><input placeholder="O escribe el código (ej. M9EPXB)" maxlength="12"><button class="iconbtn sm" data-sman>Buscar</button></div>
      <div class="despres"></div>
    </div>`;
  document.body.appendChild(ov);
  const video = ov.querySelector('video');
  const res = ov.querySelector('.despres');
  D.scan = { ov, video, stream: null, pausa: false, ultimo: '', content };
  ov.onclick = async (ev) => {
    const t = ev.target.closest('button');
    if (!t) return;
    if (t.hasAttribute('data-sx')) return cerrarScanner();
    if (t.hasAttribute('data-sman')) return buscar(ov.querySelector('.despmanual input').value);
    if (t.hasAttribute('data-sseguir')) {
      res.innerHTML = '';
      D.scan.pausa = false;
      D.scan.ultimo = '';
      return;
    }
    if (t.dataset.smark) {
      const [order_id, store_id, estado] = t.dataset.smark.split(':');
      const marcadas = ov.querySelectorAll('[data-sitem]');
      if (estado === 'salio' && [...marcadas].some((c) => !c.checked) && !confirm('Falta marcar alguna prenda. ¿Igual salió completo?')) return;
      const p = await marcar(D.scan.content, { order_id, store_id, estado });
      if (p) {
        res.innerHTML = `<div class="despok">${DESP[estado][0]} · #${p.number} ${e(p.nombre)}</div><button class="iconbtn btn-solid" data-sseguir>📷 Escanear el siguiente</button>`;
        if (navigator.vibrate) navigator.vibrate(80);
      }
    }
  };
  ov.querySelector('.despmanual input').onkeydown = (ev) => {
    if (ev.key === 'Enter') buscar(ev.target.value);
  };
  try {
    D.scan.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
    video.srcObject = D.scan.stream;
    await video.play();
  } catch {
    res.innerHTML = '<div class="cobup">No se pudo abrir la cámara. Da permiso de cámara a esta página, o escribe el código de la etiqueta.</div>';
    return;
  }
  let det = null;
  if ('BarcodeDetector' in window) {
    try {
      det = new window.BarcodeDetector({ formats: ['qr_code'] });
    } catch {
      det = null;
    }
  }
  if (!det) await cargarJS('https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js', 'jsQR').catch(() => {});
  const cv = document.createElement('canvas');
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  const loop = async () => {
    if (!D.scan || D.scan.video !== video) return;
    if (!D.scan.pausa && video.readyState >= 2) {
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
      if (code && code !== D.scan.ultimo) {
        D.scan.ultimo = code;
        await buscar(code);
      }
    }
    setTimeout(loop, 250);
  };
  loop();
}

async function buscar(code) {
  if (!D.scan) return;
  const res = D.scan.ov.querySelector('.despres');
  const limpio = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (limpio.length < 4) return;
  D.scan.pausa = true;
  res.innerHTML = '<span class="spin"></span> Buscando…';
  try {
    const { pedido: p } = await H.api('GET', `/despacho/qr/${encodeURIComponent(limpio)}`);
    const ds = DESP[p.desp];
    res.innerHTML = `<div class="despcard">
        <div class="desptop"><b>#${p.number} ${e(p.nombre)}</b> <span class="muted">· ${e(p.tienda)}</span></div>
        <div>${e(destino(p))}</div>
        ${ds ? `<div class="dtag" style="background:${ds[1]};color:#fff">Ya marcado: ${ds[0]}${p.desp_nota ? ` · ${e(p.desp_nota)}` : ''}</div>` : ''}
        <div class="despemp">📦 ${e(p.empaque)}</div>
        <div class="despitems">${p.items.map((it, i) => `<label><input type="checkbox" data-sitem="${i}"> <b>${it.cantidad}×</b> ${e(it.producto)} · talla <b>${e(it.talla || '—')}</b> · <b>${e(it.color || '—')}</b></label>`).join('')}</div>
        <div class="despbtns">
          <button class="iconbtn btn-solid" data-smark="${p.order_id}:${p.store_id}:salio">✅ Salió</button>
          <button class="iconbtn" data-smark="${p.order_id}:${p.store_id}:stock">❌ Falta stock</button>
          <button class="iconbtn" data-smark="${p.order_id}:${p.store_id}:cancelo">🚫 Canceló</button>
          <button class="iconbtn" data-smark="${p.order_id}:${p.store_id}:reprog">📅 Reprogramado</button>
        </div>
        <button class="linkbtn" data-sseguir>Escanear otro</button>
      </div>`;
  } catch (er) {
    res.innerHTML = `<div class="cobup">${e(er.message)}</div><button class="iconbtn sm" data-sseguir>📷 Seguir escaneando</button>`;
  }
}

export function cerrarScanner() {
  if (!D.scan) return;
  try {
    D.scan.stream?.getTracks().forEach((t) => t.stop());
  } catch {}
  const content = D.scan.content;
  D.scan.ov.remove();
  D.scan = null;
  if (content?.isConnected) draw(content);
}
