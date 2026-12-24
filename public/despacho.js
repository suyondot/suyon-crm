// 📦 Despacho (14 dic 2026, pedido de Jordan): etiquetas con QR de todos los pedidos agendados, impresas de una vez
// en la etiquetera (PDF de 76 × 100 mm, el formato que se probó en la 4BARCODE / RedPOS), escanear con el celular para
// marcar ✅ Salió / ❌ Falta stock / 🚫 Canceló / 📅 Reprogramado, y control por día de qué salió y qué no.
// Lima: los dueños marcan Entregado / No entregado / Reprogramado.
import { initEmpaque, renderEmpaque, refrescarEmpaque, cerrarEscaner as cerrarEmpaque } from './empaque.js';
import { initLima, renderEmpaqueLima, refrescarEmpaqueLima, elegirMotivo, avisoResultado } from './lima.js';
let H;
export function initDespacho(ctx) {
  H = ctx;
  initEmpaque(ctx);
  initLima(ctx);
}
const D = { modo: 'prov', desde: '', hasta: '', data: null, sel: new Set(), f: 'todo', cargando: false, atras: true, scan: null, nuevos: new Set(), timer: null, imprimiendo: false, vista: 'etiquetas', q: '', busca: null, cesta: new Map(), buscando: false };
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
// «Lun 21»: día corto de un AAAA-MM-DD
const diaTxt = (k) => {
  const t = new Date(`${k}T12:00:00-05:00`).toLocaleDateString('es-PE', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'America/Lima' });
  return t.charAt(0).toUpperCase() + t.slice(1);
};
const esFuturo = (x) => x.modo === 'lima' && /^\d{4}-\d{2}-\d{2}$/.test(x.entrega || '') && x.entrega > hoyK();
const DESP = { salio: ['✅ Salió', '#2E9E5E'], stock: ['❌ Falta stock', '#c0392b'], cancelo: ['🚫 Canceló', '#7a6a58'], reprog: ['📅 Reprogramado', '#c78a0a'] };
const ENTREGA = { entregado: ['✔ Entregado', '#2E9E5E'], rechazado: ['✖ No entregado', '#c0392b'], reprogramado: ['↻ Reprogramado', '#c78a0a'], en_ruta: ['🛵 En ruta', '#2f6fd0'] };
const destino = (x) => (x.modo === 'prov' ? `${x.courier === 'olva' ? 'Olva' : 'Shalom'}: ${x.sede || '—'}` : `Lima: ${x.distrito || '—'}`);
const prendasTxt = (x) => x.items.map((it) => `${it.cantidad > 1 ? `${it.cantidad} ` : ''}${[it.talla, it.color].filter(Boolean).join(' ')}`).join(' · ');

export async function renderDespacho(content) {
  if (!D.desde) D.desde = D.hasta = hoyK();
  content.innerHTML = '<div class="desp"><div id="despbody"><div class="cobup"><span class="spin"></span> Cargando pedidos…</div></div></div>';
  await cargar(content);
  // (14 dic) Se actualiza sola cada 30 s: los pedidos que se van agendando aparecen marcados para imprimir (🆕)
  clearInterval(D.timer);
  D.timer = setInterval(() => {
    if (!document.body.contains(content.querySelector('#despbody'))) return clearInterval(D.timer);
    if (document.hidden || D.imprimiendo || document.querySelector('.despscanov') || document.activeElement?.matches?.('[data-dq]')) return;
    if (D.modo === 'prov' && D.vista === 'empaque') refrescarEmpaque();
    else if (D.modo === 'lima' && D.vista === 'empaque') refrescarEmpaqueLima();
    else refrescar(content);
  }, 30e3);
}

const sinEtiqueta = (x) => !x.etiqueta_at && !x.desp;
// Más reciente arriba (como Crear guías): «⬆️ Desde aquí» marca ese y los de arriba
function ordenar(d) {
  if (!d || d.error) return d;
  const desc = (a, b) => b.agendado_at - a.agendado_at;
  (d.lista || []).sort(desc);
  (d.atras || []).sort(desc);
  return d;
}
// Por defecto solo las del día elegido: las de días anteriores no se marcan solas
const delDia = () => (D.data?.lista || []).filter(sinEtiqueta).map((x) => x.order_id);
async function cargar(content) {
  try {
    D.data = ordenar(await H.api('GET', `/despacho?modo=${D.modo}&desde=${D.desde}&hasta=${D.hasta}`));
    // Por defecto quedan marcadas las del día que aún no tienen etiqueta impresa
    D.sel = new Set(delDia());
    D.nuevos = new Set();
  } catch (er) {
    D.data = { error: er.message };
  }
  draw(content);
}

// Trae lo nuevo sin perder lo que la chica marcó ni dónde estaba
async function refrescar(content) {
  if (!D.data || D.data.error) return cargar(content);
  let d;
  try {
    d = await H.api('GET', `/despacho?modo=${D.modo}&desde=${D.desde}&hasta=${D.hasta}`);
  } catch {
    return;
  }
  const antes = new Set(todos().map((x) => x.order_id));
  D.data = ordenar(d);
  const llegaron = (d.lista || []).filter((x) => !antes.has(x.order_id) && sinEtiqueta(x));
  for (const x of llegaron) {
    D.sel.add(x.order_id);
    D.nuevos.add(x.order_id);
  }
  const vivos = new Set(conLuego().map((x) => x.order_id));
  for (const id of [...D.sel]) if (!vivos.has(id)) D.sel.delete(id);
  const y = window.scrollY;
  const sc = content.closest('.main, main') || content;
  const y2 = sc.scrollTop;
  draw(content);
  window.scrollTo(0, y);
  sc.scrollTop = y2;
  if (llegaron.length) H.toast(`🆕 ${llegaron.length === 1 ? `Llegó 1 pedido nuevo: ${llegaron[0].nombre || `#${llegaron[0].number}`}` : `Llegaron ${llegaron.length} pedidos nuevos`} · ya está marcado para imprimir`);
}

// Marca las del día sin etiqueta agendadas hasta una hora y desmarca las demás (días anteriores no)
function marcarHasta(t) {
  D.sel = new Set((D.data?.lista || []).filter((x) => sinEtiqueta(x) && x.agendado_at <= t).map((x) => x.order_id));
}
// «⬆️ Desde aquí»: ese pedido y todos los de arriba (agendados después, hasta ahora) sin etiqueta; desmarca los de abajo
function marcarDesde(t) {
  D.sel = new Set(todos().filter((x) => sinEtiqueta(x) && x.agendado_at >= t).map((x) => x.order_id));
}

const todos = () => [...(D.data?.lista || []), ...(D.atras ? D.data?.atras || [] : [])];
// + los pedidos para otros días (solo si los marcan a mano)
const conLuego = () => [...todos(), ...(D.data?.luego || [])];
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
  // Separador por hora en que se agendó («🕘 9 a. m. · 4 pedidos»), para guiarse al imprimir por tandas
  const horaK = (t) => new Date(t - 5 * 3600e3).toISOString().slice(0, 13);
  const horaTxt = (t) => {
    const h = new Date(t - 5 * 3600e3).getUTCHours();
    return `${h % 12 || 12} ${h < 12 ? 'a. m.' : 'p. m.'}`;
  };
  // 🏷️ Hasta dónde se imprimió: la impresa más arriba de la lista (la agendada más tarde) y las que faltan encima de ella
  const tod = todos();
  const impresas = tod.filter((x) => x.etiqueta_at);
  const ult = impresas.sort((a, b) => b.agendado_at - a.agendado_at)[0] || null;
  const faltan = tod.filter((x) => sinEtiqueta(x) && (!ult || x.agendado_at > ult.agendado_at)).sort((a, b) => b.agendado_at - a.agendado_at);
  const sueltas = ult ? (D.data?.lista || []).filter((x) => sinEtiqueta(x) && x.agendado_at < ult.agendado_at).length : 0;
  D.faltan = faltan;
  const hhmm = (t) => new Date(t).toLocaleTimeString('es-PE', { timeZone: 'America/Lima', hour: 'numeric', minute: '2-digit' });
  const btnFaltan = faltan.length ? `<button class="iconbtn btn-solid" data-dfaltan>🖨️ Imprimir las ${faltan.length} que faltan (de aquí para arriba)</button>` : '';
  const corte = ult
    ? `<div class="despult" style="margin:10px 0;padding:10px 12px;border:2px dashed #7a1f3d;border-radius:10px;background:var(--surface)">
        <div><b>🏷️ Hasta aquí se imprimió.</b> Última: <b>#${ult.number} ${e(ult.nombre || '')}</b> · agendado ${diaK(ult.agendado_at) === D.desde ? '' : `${nomDia(diaK(ult.agendado_at))} `}${hhmm(ult.agendado_at)} · impresa ${diaK(ult.etiqueta_at) === diaK(Date.now()) ? 'hoy' : nomDia(diaK(ult.etiqueta_at))} ${hhmm(ult.etiqueta_at)}</div>
        <div style="margin-top:6px">${faltan.length ? `⬆️ Arriba de esta línea faltan <b>${faltan.length}</b>. ${btnFaltan}` : '✅ No falta ninguna arriba de esta línea.'}</div>
      </div>`
    : '';
  const rows = (xs, titulo) => {
    if (!xs.length) return '';
    let out = titulo ? `<div class="despsep">${titulo}</div>` : '';
    let k0 = '';
    for (const x of xs) {
      const k = horaK(x.agendado_at);
      if (k !== k0) {
        const n2 = xs.filter((y) => horaK(y.agendado_at) === k);
        const fal = n2.filter((y) => !y.etiqueta_at).length;
        out += `<div class="desphora">${x.para_de ? '📅 La clienta lo pidió para este día (se agendó antes)' : x.para && titulo ? `📅 Para el ${diaTxt(x.para)}` : `🕘 ${diaK(x.agendado_at) === D.desde ? '' : `${nomDia(diaK(x.agendado_at))} · `}${horaTxt(x.agendado_at)}`} <span>${n2.length} pedido${n2.length === 1 ? '' : 's'}${fal ? ` · ${fal} sin etiqueta` : ' · ✅ todas impresas'}</span></div>`;
        k0 = k;
      }
      if (ult && x.order_id === ult.order_id) out += corte;
      out += fila(x, lima && d.dueno);
    }
    return out;
  };
  const horas = [];
  for (let h = 7; h <= 22; h++) horas.push(h);
  const esHoy = D.desde === D.hasta;
  const vis = filtrar(lista);
  const visA = D.atras ? filtrar(d.atras) : [];
  const nsel = D.sel.size;
  const head = `
    <div class="desphead">
      <div class="seg"><button data-dm="prov" aria-pressed="${!lima}">🚚 Provincia${d.por_imprimir?.prov ? ` <span class="despnb">${d.por_imprimir.prov} por imprimir</span>` : ''}</button><button data-dm="lima" aria-pressed="${lima}">🛵 Lima${d.por_imprimir?.lima ? ` <span class="despnb">${d.por_imprimir.lima} por imprimir</span>` : ''}</button></div>
      <span class="desphbtns"><button class="iconbtn" data-dfotos>🖼️ Fotos de productos</button><button class="iconbtn btn-solid despscan" data-dscan>📷 Escanear QR</button></span>
    </div>
    <div class="seg despvista"><button data-dv="etiquetas" aria-pressed="${D.vista !== 'empaque'}">🏷️ Etiquetas</button><button data-dv="empaque" aria-pressed="${D.vista === 'empaque'}">${lima ? '📦 Empacar Lima' : '📦 Empaque y registro en Shalom'}</button></div>
    <div class="despdays">${dias}</div>`;
  if (D.vista === 'empaque') {
    box.innerHTML = `${head}<div id="empbox"></div>`;
    bind(content);
    if (lima) renderEmpaqueLima(box.querySelector('#empbox'), D.desde);
    else renderEmpaque(box.querySelector('#empbox'), D.desde);
    return;
  }
  box.innerHTML = `
    ${head}
    <div class="despcards">
      <div><b>${lista.length}</b><span>Agendados</span></div>
      <div><b>${imp}</b><span>🏷️ Etiqueta impresa</span></div>
      <div class="ok"><b>${sal}</b><span>✅ Salieron</span></div>
      <div class="bad"><b>${no}</b><span>❌ No salieron</span></div>
      <div><b>${lista.length - sal - no}</b><span>⏳ Por escanear</span></div>
    </div>
    <div class="despult" style="margin:10px 0;padding:10px 12px;border-radius:10px;background:var(--surface);border:1px solid var(--line,#ddd)">
      ${ult ? `🏷️ <b>Última impresa:</b> #${ult.number} ${e(ult.nombre || '')} (agendado ${hhmm(ult.agendado_at)}, impresa ${hhmm(ult.etiqueta_at)}). ${faltan.length ? `Faltan <b>${faltan.length}</b> de ahí para arriba.` : '✅ Todas las de arriba ya están impresas.'} <button class="iconbtn sm" data-dirult>📍 Ver dónde quedó</button>` : `🏷️ Todavía no se imprimió ninguna${faltan.length ? `: faltan <b>${faltan.length}</b>.` : '.'}`}
      ${btnFaltan ? `<div style="margin-top:8px">${btnFaltan}</div>` : ''}
      ${sueltas ? `<div style="margin-top:6px;color:#b45309">⚠️ De este día hay ${sueltas} más abajo de la línea sin etiqueta (agendadas antes). Revisa si salen hoy.</div>` : ''}
    </div>
    <div class="despprint">
      <button class="iconbtn btn-solid" data-dprint ${nsel ? '' : 'disabled'}>🖨️ Imprimir ${nsel} etiqueta${nsel === 1 ? '' : 's'}</button>
      <button class="iconbtn sm" data-dselall>${nsel ? 'Quitar todas' : 'Marcar todas'}</button>
      <button class="iconbtn sm" data-dselnew>Las de este día sin etiqueta</button>
      ${esHoy ? `<label class="despchk">Marcar las sin etiqueta hasta las <select data-dhasta><option value="">—</option>${horas.map((h) => `<option value="${h}">${h % 12 || 12}:00 ${h < 12 ? 'a. m.' : 'p. m.'}</option>`).join('')}</select></label>` : ''}
      <label class="despchk"><input type="checkbox" data-datras ${D.atras ? 'checked' : ''}> Incluir los de los 3 días anteriores que no salieron (${d.atras.length})</label>
      <small>Sale un PDF de 76 × 100 mm. Ábrelo y mándalo a la etiquetera (4BARCODE) con «Tamaño real»: salen todas seguidas, en este orden. Lo más reciente va arriba. Esta pantalla se actualiza sola: los pedidos que se van agendando aparecen 🆕 arriba y ya marcados. «⬆️ Desde aquí» marca ese pedido y todos los de arriba (hasta ahora).</small>
    </div>
    ${buscadorHtml()}
    <div class="chips">${chips}</div>
    <div class="desplist">${rows(vis, '') || (visA.length ? '' : '<p class="muted">No hay pedidos en este día con este filtro.</p>')}${rows(visA, `⏰ De los 3 días anteriores sin salir (${visA.length})`)}${(d.luego || []).length ? rows(d.luego, `📅 Para otros días (${d.luego.length}) · NO se imprimen hoy: salen solos en la lista de su día`) : ''}</div>`;
  bind(content);
}

// En qué va el pedido, en palabras (para no mandar dos veces el mismo)
const dia2 = (t) => (t ? new Date(t).toLocaleDateString('es-PE', { timeZone: 'America/Lima', weekday: 'short', day: 'numeric', month: 'short' }) : '');
function estadoEnvio(x) {
  const ge = x.guia_estado || '';
  if (x.modo === 'lima') {
    const L = { confirmado: ['📝 Agendado · falta salir', '#2f6fd0'], en_ruta: ['🛵 En ruta', '#c78a0a'], reprogramado: ['📅 Reprogramado', '#c78a0a'], entregado: ['✅ Entregado', '#2E9E5E'], rechazado: ['✖ No entregado', '#c0392b'] };
    return { txt: (L[x.status] || [x.status])[0], color: (L[x.status] || [0, '#7a6a58'])[1], salio: ['en_ruta', 'entregado'].includes(x.status) };
  }
  const c = x.courier === 'olva' ? 'Olva' : 'Shalom';
  if (['recogido', 'entregado'].includes(x.status) || /entregad|recogi/i.test(ge)) return { txt: `✅ Ya lo recogió · salió el ${dia2(x.enviado_at)}`, color: '#2E9E5E', salio: true };
  if (x.status === 'no_recogido' || /devuelt/i.test(ge)) return { txt: `↩️ No lo recogió / devuelto · salió el ${dia2(x.enviado_at)}`, color: '#c0392b', salio: true };
  if (['en_agencia', 'falta_abonar'].includes(x.status) || /destino|reparto/i.test(ge)) return { txt: `📦 Ya está en su agencia (${c}) · salió el ${dia2(x.enviado_at)}`, color: '#c0392b', salio: true };
  if (x.status === 'en_camino' || /tr[aá]nsito/i.test(ge)) return { txt: `🚚 En camino por ${c} · salió el ${dia2(x.enviado_at)}`, color: '#c0392b', salio: true };
  if (x.guia) return { txt: `🧾 Guía creada el ${dia2(x.enviado_at)} · falta dejar el paquete en ${c}`, color: '#c78a0a', salio: false };
  return { txt: '📝 Falta enviar · todavía sin guía', color: '#2f6fd0', salio: false };
}

// 🔎 Buscar un pedido (también de días anteriores) para reimprimir su etiqueta con QR
function buscadorHtml() {
  const res = D.busca;
  const cesta = [...D.cesta.values()];
  const item = (x) => {
    const es = estadoEnvio(x);
    return `<div class="despbres${es.salio ? ' salio' : ''}"><div><b>#${x.number} ${e(x.nombre)}</b> <span class="muted">· ${e(x.tienda)} · agendado ${nomDia(diaK(x.agendado_at))} ${hora(x.agendado_at)}</span><br><span class="dtag" style="border-color:${es.color};color:${es.color};font-weight:600">${e(es.txt)}</span>${x.guia ? ` <span class="dtag">🧾 ${e(x.guia)}</span>` : ''}${x.qr ? ' <span class="dtag">QR ya impreso</span>' : ''}${x.desp === 'salio' ? ' <span class="dtag">📦 Empacado</span>' : ''}<br><span class="muted">${e(destino(x))} · ${e(x.empaque || prendasTxt(x))}</span>${es.salio ? '<br><b style="color:#c0392b">⛔ Este pedido ya salió: si lo vuelves a mandar sería repetido.</b>' : ''}</div>
    <span><button class="iconbtn sm btn-solid" data-bprint="${x.order_id}">🖨️ Imprimir</button> <button class="iconbtn sm" data-badd="${x.order_id}" ${D.cesta.has(x.order_id) ? 'disabled' : ''}>${D.cesta.has(x.order_id) ? '✓ En la lista' : '➕ A la lista'}</button></span></div>`;
  };
  return `<div class="despbusca">
    <div class="despbq"><input data-dq placeholder="🔎 Buscar por nombre, n.º de pedido, DNI o celular" value="${e(D.q)}"><button class="iconbtn sm" data-dqgo>Buscar</button>${D.q ? '<button class="iconbtn sm" data-dqx>✕</button>' : ''}</div>
    ${D.buscando ? '<div class="muted"><span class="spin"></span> Buscando…</div>' : ''}
    ${res ? (res.length ? res.map(item).join('') : '<div class="muted">No encontré pedidos agendados con eso en los últimos 30 días.</div>') : ''}
    ${cesta.length ? `<div class="despcesta"><b>🧺 Para imprimir (${cesta.length}):</b> ${cesta.map((x) => `<span class="dtag">#${x.number} ${e(x.nombre.split(' ')[0])} <a href="#" data-bdel="${x.order_id}">✕</a></span>`).join(' ')}
      <div><button class="iconbtn sm btn-solid" data-bcesta>🖨️ Imprimir ${cesta.length} etiqueta${cesta.length === 1 ? '' : 's'}</button> <button class="iconbtn sm" data-bvaciar>Vaciar</button></div></div>` : ''}
  </div>`;
}
async function buscarPedido(content) {
  const q = String(D.q || '').trim();
  if (q.length < 2) return H.toast('Escribe al menos 2 letras o el número del pedido.');
  D.buscando = true;
  draw(content);
  try {
    D.busca = (await H.api('GET', `/despacho/buscar?modo=${D.modo}&q=${encodeURIComponent(q)}`)).lista;
  } catch (er) {
    D.busca = [];
    H.toast(er.message);
  }
  D.buscando = false;
  draw(content);
  content.querySelector('[data-dq]')?.focus();
}

function fila(x, entregas) {
  const ds = DESP[x.desp];
  const en = ENTREGA[x.status];
  const nuevo = D.nuevos.has(x.order_id) && !x.etiqueta_at;
  return `<div class="desprow ${x.desp === 'salio' ? 'ok' : x.desp ? 'bad' : ''}${nuevo ? ' nuevo' : ''}">
    <label class="despsel"><input type="checkbox" data-dsel="${x.order_id}" ${D.sel.has(x.order_id) ? 'checked' : ''}></label>
    <div class="despinfo">
      <div class="desptop">${x.para ? `<span class="despt" style="background:#ece0fb;color:#5b2a86">📅 Para el ${diaTxt(x.para)} · agendado ${nomDia(diaK(x.para_de || x.agendado_at))} ${hora(x.para_de || x.agendado_at)}</span>` : `<span class="despt">🕘 ${diaK(x.agendado_at) === hoyK() ? 'Hoy' : nomDia(diaK(x.agendado_at))} ${hora(x.agendado_at)}</span>`}${nuevo ? '<span class="despnew">🆕 Nuevo</span>' : ''} <b>#${x.number} ${e(x.nombre)}</b> <span class="muted">· ${e(x.tienda)}</span></div>
      <div>${e(destino(x))}${x.modo === 'lima' && x.direccion ? ` · <span class="muted">${e(x.direccion)}</span>` : ''}</div>
      <div class="despprend">📦 ${e(x.empaque || prendasTxt(x))} <span class="muted">(${x.prendas} prenda${x.prendas === 1 ? '' : 's'})</span></div>
      <div class="desptags">${x.etiqueta_at ? '<span class="dtag">🏷️ Impresa</span>' : '<span class="dtag off">🏷️ Sin etiqueta</span>'}${ds ? `<span class="dtag" style="background:${ds[1]};color:#fff">${ds[0]}${x.desp_nota ? ` · ${e(x.desp_nota)}` : ''}</span>` : ''}${en ? `<span class="dtag" style="border-color:${en[1]};color:${en[1]}">${en[0]}</span>` : ''}${x.guia ? `<span class="dtag">🧾 ${e(x.guia)}</span>` : ''}</div>
    </div>
    <div class="despacts">
      ${!x.etiqueta_at && !x.desp ? `<button class="iconbtn sm" data-ddesde="${x.agendado_at}" title="Marca este y todos los de arriba (agendados después, hasta ahora) que no tienen etiqueta. Los de abajo se desmarcan.">⬆️ Desde aquí</button>` : ''}
      ${Object.entries(DESP).map(([k, v]) => `<button class="iconbtn sm ${x.desp === k ? 'btn-solid' : ''}" data-dmark="${x.order_id}:${x.store_id}:${k}" title="${v[0]}">${v[0].split(' ')[0]}</button>`).join('')}
      ${entregas ? `<span class="despent">${[['entregado', '✔'], ['no_entregado', '✖'], ['reprogramado', '↻']].map(([k, ic]) => `<button class="iconbtn sm" data-dent="${x.order_id}:${x.store_id}:${k}" title="${k === 'entregado' ? 'Entregado' : k === 'no_entregado' ? 'No entregado' : 'Reprogramado'}">${ic}</button>`).join('')}</span>` : ''}
    </div>
  </div>`;
}

// Solo cambia los checks y el botón de imprimir (no redibuja la lista: no salta arriba)
function pintarSel(content) {
  const box = content.querySelector('#despbody');
  if (!box) return;
  for (const i of box.querySelectorAll('[data-dsel]')) i.checked = D.sel.has(Number(i.dataset.dsel));
  const n = D.sel.size;
  const b = box.querySelector('[data-dprint]');
  if (b) {
    b.disabled = !n;
    b.textContent = `🖨️ Imprimir ${n} etiqueta${n === 1 ? '' : 's'}`;
  }
  const a = box.querySelector('[data-dselall]');
  if (a) a.textContent = n ? 'Quitar todas' : 'Marcar todas';
}

function bind(content) {
  const box = content.querySelector('#despbody');
  box.onkeydown = (ev) => {
    if (ev.key === 'Enter' && ev.target.matches('[data-dq]')) {
      D.q = ev.target.value;
      buscarPedido(content);
    }
  };
  box.onchange = (ev) => {
    const s2 = ev.target.closest('[data-dhasta]');
    if (!s2 || !s2.value) return;
    marcarHasta(Date.parse(`${D.desde}T${String(s2.value).padStart(2, '0')}:59:59-05:00`));
    pintarSel(content);
    const n = D.sel.size;
    H.toast(n ? `Marcadas ${n}: las sin etiqueta agendadas hasta las ${s2.selectedOptions[0].textContent}` : 'No hay pedidos sin etiqueta hasta esa hora');
  };
  box.onclick = async (ev) => {
    const ab = ev.target.closest('a[data-bdel]');
    if (ab) {
      ev.preventDefault();
      D.cesta.delete(Number(ab.dataset.bdel));
      return draw(content);
    }
    const t = ev.target.closest('button,input');
    if (!t) return;
    if (t.hasAttribute('data-dqgo')) {
      D.q = content.querySelector('[data-dq]')?.value || '';
      return buscarPedido(content);
    }
    if (t.hasAttribute('data-dqx')) {
      D.q = '';
      D.busca = null;
      return draw(content);
    }
    if (t.dataset.bprint || t.dataset.badd) {
      const x = (D.busca || []).find((y) => y.order_id === Number(t.dataset.bprint || t.dataset.badd));
      const es = x && estadoEnvio(x);
      if (es?.salio && !confirm(`#${x.number} ${x.nombre}: ${es.txt}.\n\nEste pedido YA SALIÓ. ¿Seguro que quieres su etiqueta otra vez?`)) return;
    }
    if (t.dataset.bprint) {
      const x = (D.busca || []).find((y) => y.order_id === Number(t.dataset.bprint));
      if (x) return imprimir(content, [x]);
    }
    if (t.dataset.badd) {
      const x = (D.busca || []).find((y) => y.order_id === Number(t.dataset.badd));
      if (x) D.cesta.set(x.order_id, x);
      return draw(content);
    }
    if (t.hasAttribute('data-bcesta')) return imprimir(content, [...D.cesta.values()], true);
    if (t.hasAttribute('data-bvaciar')) {
      D.cesta.clear();
      return draw(content);
    }
    if (t.dataset.dm) {
      D.modo = t.dataset.dm;
      D.f = 'todo';
      return cargar(content);
    }
    if (t.dataset.dv) {
      D.vista = t.dataset.dv;
      return draw(content);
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
      return pintarSel(content);
    }
    if (t.hasAttribute('data-dfaltan')) {
      const L = D.faltan || [];
      if (!L.length) return;
      if (!confirm(`¿Imprimir las ${L.length} etiquetas que faltan (desde la última impresa hacia arriba)?`)) return;
      return imprimir(content, L);
    }
    if (t.hasAttribute('data-dirult')) {
      content.querySelector('.desplist .despult')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    if (t.dataset.ddesde) {
      marcarDesde(Number(t.dataset.ddesde));
      pintarSel(content);
      const n = D.sel.size;
      return H.toast(n ? `Marcadas ${n}: desde este pedido hasta ahora. Los de abajo quedaron sin marcar.` : 'No hay pedidos sin etiqueta desde aquí');
    }
    if (t.hasAttribute('data-datras')) {
      D.atras = t.checked;
      return draw(content);
    }
    if (t.hasAttribute('data-dselall')) {
      D.sel = D.sel.size ? new Set() : new Set(todos().map((x) => x.order_id));
      return pintarSel(content);
    }
    if (t.hasAttribute('data-dselnew')) {
      D.sel = new Set(delDia());
      return pintarSel(content);
    }
    if (t.hasAttribute('data-dprint')) return imprimir(content);
    if (t.hasAttribute('data-dscan')) return abrirScanner(content);
    if (t.hasAttribute('data-dfotos')) return abrirFotos();
    if (t.dataset.dmark) {
      const [order_id, store_id, estado] = t.dataset.dmark.split(':');
      const x = conLuego().find((y) => y.order_id === Number(order_id));
      return marcar(content, { order_id, store_id, estado: x?.desp === estado ? '' : estado, lima: x?.modo === 'lima', nombre: x?.nombre });
    }
    if (t.dataset.dent) {
      const [order_id, store_id, estado] = t.dataset.dent.split(':');
      let extra = {};
      if (estado !== 'entregado') {
        const x = todos().find((y) => y.order_id === Number(order_id));
        const m = await elegirMotivo({ nombre: x?.nombre || x?.cliente || '' }, estado === 'reprogramado' ? 'otro_dia' : null);
        if (!m) return;
        extra = m;
      }
      try {
        avisoResultado(await H.api('POST', '/despacho/entrega', { order_id, store_id, estado, ...extra }));
        return cargar(content);
      } catch (er) {
        return H.toast(er.message);
      }
    }
  };
}

// Ventanita: ¿para qué día? (mañana, pasado, el sábado… o una fecha)
function elegirDia(nombre) {
  return new Promise((ok) => {
    const ov = document.createElement('div');
    ov.className = 'despzoom';
    ov.style.cssText += ';display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.55)';
    const dias = [];
    for (let i = 1; i <= 7; i++) {
      const k = diaK(Date.now() + i * DAY);
      if (new Date(`${k}T12:00:00-05:00`).getUTCDay() === 0) continue; // domingo no se reparte
      dias.push(k);
    }
    ov.innerHTML = `<div style="background:var(--surface);color:var(--text);border-radius:14px;padding:16px;max-width:360px;width:92%" onclick="event.stopPropagation()">
      <b>📅 ¿Para qué día lo pidió${nombre ? ` ${e(nombre.split(' ')[0])}` : ''}?</b>
      <p class="muted" style="margin:6px 0 10px">Hoy no sale. El pedido pasa a ese día: sale en la lista de etiquetas, en el empaque y en la hoja de Lima de ese día.</p>
      <div style="display:flex;flex-wrap:wrap;gap:6px">${dias.map((k, i) => `<button class="iconbtn" data-dd="${k}">${i === 0 ? 'Mañana · ' : ''}${diaTxt(k)}</button>`).join('')}</div>
      <label style="display:block;margin-top:10px">Otra fecha <input type="date" data-dfecha min="${diaK(Date.now() + DAY)}"></label>
      <input data-dnota placeholder="Nota (opcional)" style="width:100%;margin-top:8px">
      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px"><button class="iconbtn" data-dno>Cancelar</button><button class="iconbtn btn-solid" data-dok>Guardar</button></div>
    </div>`;
    let elegido = '';
    const fin = (v) => {
      ov.remove();
      ok(v);
    };
    ov.onclick = (ev) => {
      const t = ev.target.closest('button');
      if (!t) return ev.target === ov ? fin(null) : null;
      if (t.hasAttribute('data-dno')) return fin(null);
      if (t.dataset.dd) {
        elegido = t.dataset.dd;
        ov.querySelectorAll('[data-dd]').forEach((b) => b.classList.toggle('btn-solid', b === t));
        ov.querySelector('[data-dfecha]').value = '';
        return;
      }
      if (t.hasAttribute('data-dok')) {
        const f = ov.querySelector('[data-dfecha]').value || elegido;
        if (!f) return H.toast('Elige el día.');
        return fin({ dia: f, nota: ov.querySelector('[data-dnota]').value.trim() });
      }
    };
    document.body.appendChild(ov);
  });
}

async function marcar(content, b) {
  // (21 dic) Lima «📅 Reprogramado»: se elige el día y el pedido pasa a ese día (etiquetas, empaque y la hoja)
  if (b.estado === 'reprog' && b.lima) {
    const dia = await elegirDia(b.nombre);
    if (!dia) return null;
    try {
      const r = await H.api('POST', '/despacho/marcar', { order_id: b.order_id, store_id: b.store_id, estado: 'reprog', dia: dia.dia, nota: dia.nota });
      H.toast(`📅 Listo: sale el ${r.para_txt || r.para}. Aparece en la lista y en la hoja de ese día.`, 6000);
      if (content) await cargar(content);
      return r.pedido;
    } catch (er) {
      H.toast(er.message);
      return null;
    }
  }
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

async function imprimir(content, lista = null, vaciarCesta = false) {
  const pedidos = lista || conLuego().filter((x) => D.sel.has(x.order_id));
  if (!pedidos.length) return;
  const ya = pedidos.filter((x) => x.etiqueta_at).length;
  if (ya && !confirm(`${ya} de estas ${pedidos.length} ya tenían su etiqueta impresa. ¿Imprimirlas otra vez?`)) return;
  const btn = content.querySelector('[data-dprint]');
  if (btn) {
    btn.disabled = true;
    btn.textContent = '⏳ Armando el PDF…';
  }
  D.imprimiendo = true;
  try {
    await Promise.all([cargarJS('https://cdn.jsdelivr.net/npm/jspdf@2.5.1/dist/jspdf.umd.min.js', 'jspdf'), cargarJS('https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js', 'qrcode')]);
    const r = await H.api('POST', '/despacho/etiquetas', { pedidos: pedidos.map((x) => ({ order_id: x.order_id, store_id: x.store_id })) });
    // Mismo orden de la lista
    const pos = Object.fromEntries(pedidos.map((x, i) => [x.order_id, i]));
    const ps = r.pedidos.sort((a, b) => pos[a.order_id] - pos[b.order_id]);
    const doc = pdfEtiquetas(ps);
    doc.save(`etiquetas-${D.modo === 'lima' ? 'lima' : 'provincia'}-${D.desde}${D.hasta !== D.desde ? `-al-${D.hasta}` : ''}.pdf`);
    H.toast(`🖨️ ${ps.length} etiqueta${ps.length === 1 ? '' : 's'} lista${ps.length === 1 ? '' : 's'}. Abre el PDF y mándalo a la etiquetera.`);
    if (vaciarCesta) D.cesta.clear();
    if (lista && D.busca) for (const p of ps) { const b = D.busca.find((y) => y.order_id === p.order_id); if (b) b.qr = p.qr; }
  } catch (er) {
    H.toast(er.message);
  }
  D.imprimiendo = false;
  await cargar(content);
}

// «Jean Corte Sirena» / «Cantidad: 3 · Talla: L y XL» / «L: Negro» / «XL: 2 Azul noche» (por producto)
const ORDEN_TALLA = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL'];
export function lineasPedido(items) {
  const out = [];
  const prods = new Map();
  for (const it of items) {
    const k = String(it.producto || '').trim() || 'Pedido';
    if (!prods.has(k)) prods.set(k, []);
    prods.get(k).push(it);
  }
  for (const [prod, its] of prods) {
    const cant = its.reduce((n, it) => n + (Number(it.cantidad) || 1), 0);
    const porTalla = new Map();
    for (const it of its) {
      const t = String(it.talla || '').trim().toUpperCase();
      if (!porTalla.has(t)) porTalla.set(t, new Map());
      const cs = porTalla.get(t);
      const c = String(it.color || '').trim() || 'sin color';
      cs.set(c, (cs.get(c) || 0) + (Number(it.cantidad) || 1));
    }
    const tallas = [...porTalla.keys()].filter(Boolean).sort((a, b) => {
      const ia = ORDEN_TALLA.indexOf(a.split(' ')[0]), ib = ORDEN_TALLA.indexOf(b.split(' ')[0]); // «S (28)»
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
    });
    const colores = (cs) => [...cs].map(([c, n]) => (n > 1 ? `${n} ${c}` : c)).join(', ');
    out.push({ t: prod, b: true });
    out.push({ t: `Cantidad: ${cant}`, b: false });
    if (tallas.length) out.push({ t: `Talla: ${tallas.length > 1 ? `${tallas.slice(0, -1).join(', ')} y ${tallas[tallas.length - 1]}` : tallas[0]}`, b: false });
    for (const t of tallas) out.push({ t: `${t}: ${colores(porTalla.get(t))}`, b: true });
    const sinTalla = porTalla.get('');
    if (sinTalla && !(sinTalla.size === 1 && sinTalla.has('sin color'))) out.push({ t: `${tallas.length ? 'Sin talla: ' : 'Color: '}${colores(sinTalla)}`, b: true });
  }
  return out;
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
    // (21 dic) La clienta lo pidió para otro día: franja negra arriba para que no salga antes
    if (esFuturo(x)) {
      doc.setFillColor(0, 0, 0);
      doc.rect(m, y, maxw, 7.5, 'F');
      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(14);
      doc.text(`PARA EL ${diaTxt(x.entrega).toUpperCase().replace(/\./g, '')}`, W / 2, y + 5.4, { align: 'center' });
      doc.setTextColor(0, 0, 0);
      y += 8.5;
    }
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
    const qs = 24;
    const qx = W - m - qs;
    const qy = Hh - m - qs;
    // Al costado del QR: el pedido (producto, cantidad, tallas y el color de cada talla) para empacar sin abrir nada
    const lineas = lineasPedido(x.items || []);
    if (lineas.length) {
      const top = Math.max(y + 3, 58);
      const ancho = qx - 2 - m;
      const alto = Hh - m - top;
      let fs = 11;
      let partes = [];
      for (; fs >= 6; fs -= 0.5) {
        doc.setFontSize(fs);
        partes = lineas.flatMap((l) => doc.splitTextToSize(l.t, ancho).map((t) => ({ t, b: l.b })));
        if (partes.length * fs * 1.15 * PT <= alto) break;
      }
      const max = Math.max(1, Math.floor(alto / (fs * 1.15 * PT)));
      if (partes.length > max) partes = [...partes.slice(0, max - 1), { t: '… ver el resto en el escáner', b: false }];
      let yy = top;
      for (const pz of partes) {
        yy += fs * 1.15 * PT;
        doc.setFont('helvetica', pz.b ? 'bold' : 'normal');
        doc.setFontSize(fs);
        doc.text(pz.t, m, yy);
      }
    }
    const q = window.qrcode(0, 'M');
    q.addData(x.qr);
    q.make();
    const nmod = q.getModuleCount();
    const cel = qs / (nmod + 2);
    doc.setFillColor(0, 0, 0);
    for (let r0 = 0; r0 < nmod; r0++) for (let c0 = 0; c0 < nmod; c0++) if (q.isDark(r0, c0)) doc.rect(qx + (c0 + 1) * cel, qy + (r0 + 1) * cel, cel + 0.02, cel + 0.02, 'F');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.text(`Pedido #${x.number} · ${x.qr}`, W - m, qy + 0.6, { align: 'right' });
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
      if (!D.scan.stream) return abrirScanner(D.scan.content);
      res.innerHTML = '';
      D.scan.pausa = false;
      D.scan.ultimo = '';
      return;
    }
    if (t.dataset.szoom) return verGrande(t.dataset.szoom);
    if (t.dataset.smark) {
      const [order_id, store_id, estado] = t.dataset.smark.split(':');
      const marcadas = ov.querySelectorAll('[data-sitem]');
      if (estado === 'salio' && [...marcadas].some((c) => !c.checked) && !confirm('Falta marcar alguna prenda. ¿Igual salió completo?')) return;
      const sp = D.scan.p || {};
      const p = await marcar(D.scan.content, { order_id, store_id, estado, lima: sp.modo === 'lima', nombre: sp.nombre });
      if (p) {
        res.innerHTML = `<div class="despok">${estado === 'reprog' && p.entrega ? `📅 Pasa al ${diaTxt(p.entrega)}` : DESP[estado][0]} · #${p.number} ${e(p.nombre)}</div><button class="iconbtn btn-solid despnext" data-sseguir>📷 Escanear el siguiente</button>`;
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
    D.scan.p = p;
    apagarCamara();
    const ds = DESP[p.desp];
    const fo = p.fotos || {};
    const fotoTop = fo.producto || fo.items?.find(Boolean);
    res.innerHTML = `<div class="despcard">
        ${fotoTop ? `<button class="despfoto" data-szoom="${e(fotoTop)}"><img src="${e(fotoTop)}" alt=""></button>${fo.ref ? '<small class="muted">Foto de referencia (la de colores del bot). Sube la del producto en «🖼️ Fotos de productos».</small>' : ''}` : ''}
        <div class="desptop"><b>#${p.number} ${e(p.nombre)}</b> <span class="muted">· ${e(p.tienda)}</span></div>
        <div>${e(destino(p))}</div>
        ${esFuturo(p) ? `<div class="cobup" style="background:#ece0fb;color:#5b2a86;font-weight:700">📅 Este pedido es para el ${diaTxt(p.entrega)}: NO sale hoy. Guárdalo para ese día.</div>` : ''}
        ${ds ? `<div class="dtag" style="background:${ds[1]};color:#fff">Ya marcado: ${ds[0]}${p.desp_nota ? ` · ${e(p.desp_nota)}` : ''}</div>` : '<div class="dtag" style="border-color:#b26a00;color:#b26a00;font-weight:600">⏳ Todavía NO está marcado · toca «✅ Salió» abajo</div>'}
        <div class="despemp">📦 ${e(p.empaque)}</div>
        ${p.incompleto ? '<div class="cobup">⚠️ A una prenda le falta la talla o el color: revisa el formulario de abajo.</div>' : ''}
        <div class="despitems">${p.items.map((it, i) => `<label><input type="checkbox" data-sitem="${i}">${fo.items?.[i] ? `<img class="despmini" src="${e(fo.items[i])}" alt="">` : `<span class="despsw" style="background:${colorHex(it.color)}"></span>`}<span><b>${it.cantidad}×</b> ${e(it.producto)} · talla <b>${e(it.talla || '—')}</b> · <b>${e(it.color || '—')}</b></span></label>`).join('')}</div>
        ${p.formulario ? `<details class="despform" ${p.incompleto ? 'open' : ''}><summary>📋 Ver el formulario completo</summary><pre>${e(p.formulario)}</pre></details>` : ''}
        <div class="despbtns">
          <button class="iconbtn${p.desp === 'salio' ? ' btn-solid' : ''}" data-smark="${p.order_id}:${p.store_id}:salio">✅ Salió${p.desp === 'salio' ? ' (marcado)' : ''}</button>
          <button class="iconbtn${p.desp === 'stock' ? ' btn-solid' : ''}" data-smark="${p.order_id}:${p.store_id}:stock">❌ Falta stock</button>
          <button class="iconbtn${p.desp === 'cancelo' ? ' btn-solid' : ''}" data-smark="${p.order_id}:${p.store_id}:cancelo">🚫 Canceló</button>
          <button class="iconbtn${p.desp === 'reprog' ? ' btn-solid' : ''}" data-smark="${p.order_id}:${p.store_id}:reprog">📅 Reprogramado</button>
        </div>
        <button class="iconbtn despnext" data-sseguir>📷 Escanear otro</button>
      </div>`;
  } catch (er) {
    res.innerHTML = `<div class="cobup">${e(er.message)}</div><button class="iconbtn sm" data-sseguir>📷 Seguir escaneando</button>`;
  }
}

// Al encontrar el pedido se apaga la cámara y se esconde: arriba queda el producto
function apagarCamara() {
  if (!D.scan) return;
  try {
    D.scan.stream?.getTracks().forEach((t) => t.stop());
  } catch {}
  D.scan.stream = null;
  D.scan.ov.querySelector('.despscanbox')?.classList.add('found');
}
function verGrande(src) {
  const ov = document.createElement('div');
  ov.className = 'despzoom';
  ov.innerHTML = `<img src="${e(src)}" alt="">`;
  ov.onclick = () => ov.remove();
  document.body.appendChild(ov);
}
// Color de la bolita junto a cada prenda (aproximado, por el nombre)
const HEX = [
  ['negro', '#151515'], ['blanco', '#f6f4ef'], ['perla', '#efe9dc'], ['hueso', '#eee6d3'], ['gris claro', '#c8c8c8'], ['plomo claro', '#c8c8c8'],
  ['gris oscuro', '#4b4b4b'], ['plomo', '#8a8a8a'], ['gris', '#8a8a8a'], ['azul noche', '#1c2847'], ['azul petroleo', '#1f4f5c'], ['azul acero', '#4a6a8c'],
  ['azul electrico', '#2445d6'], ['azul claro', '#8fb4dc'], ['azul medio', '#3d6aa8'], ['azul', '#2b4f8f'], ['celeste', '#9fcbea'], ['vino', '#6a1a2c'],
  ['guinda', '#6a1a2c'], ['rojo', '#c0392b'], ['beige', '#d9c4a3'], ['camel', '#c19a6b'], ['marron', '#6b4226'], ['cafe', '#6b4226'], ['verde botella', '#1f4a33'],
  ['verde olivo', '#5d6532'], ['oliva', '#5d6532'], ['verde claro', '#9bc995'], ['verde', '#2f7a45'], ['rosado', '#f2a9c0'], ['rosa', '#f2a9c0'], ['palo rosa', '#d8a0a3'],
  ['malva', '#b48aa8'], ['lila', '#b9a2dd'], ['fucsia', '#d6268a'], ['magenta', '#c2185b'], ['amarillo', '#f2c230'], ['mostaza', '#cc9a2a'], ['naranja', '#e67e22'],
];
function colorHex(c) {
  const n = String(c || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  return (HEX.find(([k]) => n.includes(k)) || [0, 'transparent'])[1];
}

/* ---------- 🖼️ Fotos de productos (una por producto y, si quieres, una por color) ---------- */
async function abrirFotos() {
  const ov = document.createElement('div');
  ov.className = 'despscanov';
  ov.innerHTML = `<div class="despscanbox despfotosbox"><div class="desphead"><b>🖼️ Fotos de productos</b><button class="iconbtn sm" data-fx>Cerrar</button></div>
    <p class="muted" style="margin:4px 0 10px">La empaquetadora ve esta foto arriba al escanear la etiqueta. Sube una por producto; si quieres, también una por color.</p>
    <div class="despfl"><span class="spin"></span> Cargando…</div></div>`;
  document.body.appendChild(ov);
  const list = ov.querySelector('.despfl');
  const pintar = async () => {
    try {
      const { productos } = await H.api('GET', '/despacho/fotos');
      if (!productos.length) {
        list.innerHTML = '<p class="muted">No hay productos vendidos en los últimos 30 días.</p>';
        return;
      }
      let tienda = '';
      list.innerHTML = productos
        .map((p) => {
          const sep = p.tienda !== tienda ? `<div class="despsep">${e((tienda = p.tienda))}</div>` : '';
          const subir = (color, foto) => `<label class="iconbtn sm despup">${foto ? 'Cambiar' : 'Subir foto'}<input type="file" accept="image/*" hidden data-fup="${p.store_id}" data-prod="${e(p.producto)}" data-color="${e(color)}"></label>${foto ? `<button class="linkbtn" data-fdel="${foto}">Quitar</button>` : ''}`;
          return `${sep}<div class="despfp">
            <div class="despfpm">${p.foto ? `<img src="/api/despacho/foto/${p.foto}" alt="">` : '<span class="despnof">Sin foto</span>'}<div><b>${e(p.producto)}</b><br><small class="muted">${p.n} prenda${p.n === 1 ? '' : 's'} en 30 días</small><div>${subir('', p.foto)}</div></div></div>
            ${p.colores.length ? `<details><summary>Fotos por color (opcional)</summary>${p.colores.map((c) => `<div class="despfc">${c.foto ? `<img src="/api/despacho/foto/${c.foto}" alt="">` : `<span class="despsw" style="background:${colorHex(c.color)}"></span>`}<span>${e(c.color)}</span>${subir(c.color, c.foto)}</div>`).join('')}</details>` : ''}
          </div>`;
        })
        .join('');
    } catch (er) {
      list.innerHTML = `<div class="cobup">${e(er.message)}</div>`;
    }
  };
  ov.onclick = async (ev) => {
    const t = ev.target.closest('button');
    if (!t) return;
    if (t.hasAttribute('data-fx')) return ov.remove();
    if (t.dataset.fdel) {
      if (!confirm('¿Quitar esta foto?')) return;
      try {
        await H.api('DELETE', `/despacho/fotos/${t.dataset.fdel}`);
        pintar();
      } catch (er) {
        H.toast(er.message);
      }
    }
  };
  ov.onchange = async (ev) => {
    const inp = ev.target.closest('input[data-fup]');
    if (!inp || !inp.files[0]) return;
    const fd = new FormData();
    fd.append('store_id', inp.dataset.fup);
    fd.append('producto', inp.dataset.prod);
    fd.append('color', inp.dataset.color || '');
    fd.append('foto', await achicar(inp.files[0]));
    inp.closest('label').textContent = '⏳ Subiendo…';
    try {
      await H.api('POST', '/despacho/fotos', fd);
      H.toast('Foto guardada ✅');
    } catch (er) {
      H.toast(er.message);
    }
    pintar();
  };
  pintar();
}
// Fotos del celular pesan mucho: se achican a 1200 px en JPG antes de subir
async function achicar(file) {
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 1200 / Math.max(bmp.width, bmp.height));
    const cv = document.createElement('canvas');
    cv.width = Math.round(bmp.width * k);
    cv.height = Math.round(bmp.height * k);
    cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
    const b = await new Promise((ok) => cv.toBlob(ok, 'image/jpeg', 0.85));
    return b ? new File([b], 'foto.jpg', { type: 'image/jpeg' }) : file;
  } catch {
    return file;
  }
}

export function cerrarScanner() {
  cerrarEmpaque();
  if (!D.scan) return;
  try {
    D.scan.stream?.getTracks().forEach((t) => t.stop());
  } catch {}
  const content = D.scan.content;
  D.scan.ov.remove();
  D.scan = null;
  if (content?.isConnected) draw(content);
}
