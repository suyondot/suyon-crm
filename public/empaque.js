// 📦 Empaque de provincia (15 dic 2026, pedido de Jordan). Dentro de Despacho → Provincia:
// 1) Se escanea cada paquete empacado (la cámara queda prendida: escanear, escanear, escanear) → ✅ Empacado.
// 2) El tablero del día se arma solo: impresas, empacadas, las que faltan (con su motivo).
// 3) «🚚 Registrar en Shalom» crea las guías SOLO de lo empacado (lo que no tiene stock no se registra).
// 4) «⚠️ No se registró hoy»: cada problema con su motivo, para arreglarlo ahí (DNI, celular, nombre, agencia) y «💬 Abrir chat».
let H;
export function initEmpaque(ctx) {
  H = ctx;
}
const E = { data: null, dia: '', box: null, fix: {}, abiertos: new Set(), reg: null, scan: null, firma: '', sel: new Set() };
const e = (s) => H.esc(s ?? '');
const dig = (s) => String(s || '').replace(/\D/g, '');

export async function renderEmpaque(box, dia) {
  E.box = box;
  if (E.dia !== dia) E.data = null;
  E.dia = dia;
  if (!E.data) box.innerHTML = '<div class="cobup"><span class="spin"></span> Armando el tablero…</div>';
  else draw();
  await cargar(true);
}
// Se llama cada 30 s: redibuja solo si cambió algo y nadie está escribiendo en una casilla
export async function refrescarEmpaque() {
  if (!E.box?.isConnected || E.reg || E.scan || E.sel.size) return;
  const a = document.activeElement;
  if (a && E.box.contains(a) && a.matches('input,select,textarea')) return;
  await cargar(false);
}
async function cargar(forzar) {
  try {
    const d = await H.api('GET', `/despacho/tablero?dia=${E.dia}`);
    const firma = JSON.stringify([d.cuenta, d.filas.map((x) => [x.order_id, x.estado, x.motivo])]);
    if (!forzar && firma === E.firma) return;
    E.firma = firma;
    E.data = d;
  } catch (er) {
    E.data = { error: er.message };
  }
  draw();
}

const ESTADO = {
  registrada: ['✅ Con guía en Shalom', '#2E9E5E'],
  ya_salio: ['⛔ YA SALIÓ ANTES', '#c0392b'],
  por_registrar: ['📦 Empacada · falta registrar', '#2f6fd0'],
  fila: ['⏳ En fila (Shalom pidió esperar)', '#c78a0a'],
  olva: ['📦 Empacada · va por Olva', '#7a6a58'],
  problema: ['⚠️ No se pudo registrar', '#c0392b'],
  no_empacada: ['⏳ Impresa · falta empacar', '#c78a0a'],
  no_sale: ['❌ No sale hoy', '#c0392b'],
};

function draw() {
  const box = E.box;
  if (!box?.isConnected) return;
  const d = E.data;
  if (!d) return;
  if (d.error) {
    box.innerHTML = `<div class="cobup">${e(d.error)}</div>`;
    return;
  }
  const c = d.cuenta;
  const f = (k) => d.filas.filter((x) => x.estado === k);
  const pct = c.impresas ? Math.min(100, Math.round((c.empacadas / c.impresas) * 100)) : 0;
  const problemas = f('problema');
  // Faltan empacar = impresas sin escanear, tengan o no su guía ya creada (hay que escanearlas igual)
  const noEmp = d.filas.filter((x) => x.estado === 'no_empacada' || (x.estado === 'registrada' && !x.desp));
  const noSale = f('no_sale');
  const porReg = f('por_registrar');
  const empGuia = d.filas.filter((x) => x.desp === 'salio' && x.estado === 'registrada').length;
  const yaSal = d.filas.filter((x) => x.estado === 'ya_salio');
  const regSinEmp = d.filas.filter((x) => x.desp !== 'salio' && x.estado === 'registrada').length;
  const empShalom = d.filas.filter((x) => x.desp === 'salio' && x.courier !== 'olva' && x.estado !== 'ya_salio').length;
  const empOlva = d.filas.filter((x) => x.desp === 'salio' && x.courier === 'olva').length;
  E.cnt = { empShalom, empGuia };
  box.innerHTML = `
    <div class="empcards">
      <div><b>${c.impresas}</b><span>🏷️ Etiquetas impresas</span></div>
      <div class="ok"><b>${empShalom}</b><span>📦 Empacados Shalom</span></div>
      <div class="ok"><b>${empGuia}</b><span>🚚 Registrados en Shalom</span></div>
      ${empOlva ? `<div><b>${empOlva}</b><span>📦 Empacados Olva</span></div>` : ''}
      <div class="${noEmp.length ? 'warn' : ''}"><b>${noEmp.length}</b><span>⏳ Faltan empacar</span></div>
      <div class="${problemas.length + noSale.length ? 'bad' : ''}"><b>${problemas.length + noSale.length}</b><span>⚠️ No salen / no se registraron</span></div>
    </div>
    <div class="empexpl">De tus <b>${c.empacadas}</b> empacadas: <b class="okt">✅ ${empGuia} ya tienen guía en Shalom</b> · <b class="${porReg.length ? 'warnt' : ''}">🚚 ${porReg.length} falta registrar</b>${problemas.length ? ` · <b class="badt">⚠️ ${problemas.length} con problema</b>` : ''}${yaSal.length ? ` · <b class="badt">⛔ ${yaSal.length} ya habían salido antes</b>` : ''}${regSinEmp ? `<br><span class="muted">Además hay ${regSinEmp} con guía ya creada que todavía no se escanean (están en «Impresas que faltan empacar»).</span>` : ''}</div>
    <div class="empbar"><div style="width:${pct}%"></div><span>${c.empacadas} de ${c.impresas} empacadas${c.impresas ? ` (${pct} %)` : ''}</span></div>
    <div class="empacts">
      <button class="iconbtn btn-solid empbig" data-escan>📷 Cámara 1 · Solo empacar</button>
      ${d.puede_registrar ? `<button class="iconbtn btn-solid empbig empreg" data-escanreg>📷 Cámara 2 · Registrar en Shalom</button>` : ''}
    </div>
    <div class="empacts">
      ${d.puede_registrar && leerLista().length ? `<button class="iconbtn sm btn-solid" data-eregl2>🚚 Registrar los ${leerLista().length} escaneados con la Cámara 2</button>` : ''}
      ${d.puede_registrar ? `<button class="iconbtn sm" data-ereg ${porReg.length ? '' : 'disabled'}>🚚 Registrar de una vez los ${porReg.length} empacados de Shalom</button>` : ''}
      ${empShalom + empOlva - empGuia > 0 ? `<button class="iconbtn sm" data-eborrar>↺ Borrar los empacados de este día (los que no tienen guía)</button>` : ''}
    </div>
    <small class="muted"><b>Cámara 1:</b> solo marca ✅ Empacado (Shalom y Olva). <b>Cámara 2:</b> escanea los paquetes ya empacados que van a Shalom; se juntan en una lista y al final tocas «🚚 Registrar en Shalom». Si un paquete no pasó por la Cámara 1, no entra. Olva y Lima no se registran.</small>
    ${E.reg ? `<div class="empres">${E.reg}</div>` : ''}
    ${seccion('⛔ Ya habían salido antes: NO los envíes otra vez', yaSal, 'Su guía ya está en camino, en su agencia o ya la recogieron. Si se empacó hoy, revisa: puede ser un paquete repetido.', false)}
    ${seccion('⚠️ No se registró hoy', problemas, 'Estas se empacaron pero Shalom no las aceptó o les falta un dato. Arréglalo aquí y toca «🔄 Registrar».', true)}
    ${seccion('❌ No salen hoy', noSale, 'Se imprimió la etiqueta pero se marcó que no sale (falta stock, canceló o se reprogramó).')}
    ${seccion('⏳ Impresas que faltan empacar', noEmp, 'Tienen etiqueta pero todavía no se escanearon. Si ya están empacadas, márcalas aquí sin escanear (una por una o varias juntas). Si no van a salir, marca el motivo.', false, false, true)}
    ${seccion('⏳ En fila', f('fila'), 'Shalom pidió esperar: el sistema las crea solo en unos minutos.')}
    ${seccion('📦 Por registrar', porReg, '')}
    ${seccion('📦 Olva', f('olva'), 'Olva no se registra desde aquí: sube su boleta en Provincia → 🧾 Boleta de Olva.')}
    ${seccion('✅ Empacadas y registradas en Shalom', d.filas.filter((x) => x.estado === 'registrada' && x.desp === 'salio'), '', false, true)}`;
  bind();
}

function seccion(titulo, xs, ayuda, arreglar = false, cerrada = false, elegir = false) {
  if (!xs.length) return '';
  E.sel = new Set([...E.sel].filter((k) => !elegir || xs.some((x) => `${x.order_id}:${x.store_id}` === k)));
  const barra = elegir
    ? `<div class="empselbar"><button class="iconbtn sm" data-eselall>☑️ Elegir todas (${xs.length})</button><button class="iconbtn sm btn-solid" data-eselok ${E.sel.size ? '' : 'disabled'}>✅ Marcar ${E.sel.size} elegida${E.sel.size === 1 ? '' : 's'} como empacada${E.sel.size === 1 ? '' : 's'}</button></div>`
    : '';
  const k = titulo;
  const abierta = cerrada ? E.abiertos.has(k) : !E.abiertos.has(`-${k}`);
  return `<details class="empsec" ${abierta ? 'open' : ''} data-esec="${e(k)}" data-ecerrada="${cerrada ? 1 : 0}"><summary><b>${titulo}</b> <span class="n">${xs.length}</span></summary>
    ${ayuda ? `<small class="muted">${ayuda}</small>` : ''}${barra}
    ${xs.map((x) => filaHtml(x, arreglar, elegir)).join('')}</details>`;
}

function filaHtml(x, arreglar, elegir = false) {
  const k = `${x.order_id}:${x.store_id}`;
  const es = ESTADO[x.estado] || ['', '#999'];
  const fx = E.fix[x.order_id] || {};
  const fixbox = arreglar && x.estado === 'problema' ? cajaArreglo(x, fx) : '';
  return `<div class="emprow" data-eid="${x.order_id}">
    ${elegir ? `<input type="checkbox" class="empsel" data-esel="${k}" ${E.sel.has(k) ? 'checked' : ''}>` : ''}
    <div class="empinfo">
      <div><b>#${x.number} ${e(x.nombre || '—')}</b> <span class="muted">· ${e(x.tienda)}</span></div>
      <div class="muted">${x.courier === 'olva' ? 'Olva' : 'Shalom'}: ${e(x.sede || '—')} · DNI ${e(x.dni || '—')} · ${e(x.celular || '—')}</div>
      <div><span class="dtag" style="border-color:${es[1]};color:${es[1]}">${es[0]}</span>${x.guia ? ` <span class="dtag">🧾 ${e(x.guia)}</span>` : ''}${x.aereo ? ' <span class="dtag">✈️ Aéreo</span>' : ''}</div>
      ${x.motivo ? `<div class="empmot">${e(x.motivo)}</div>` : ''}
    </div>
    <div class="empbtns">
      ${x.chat_id && H.puedeChat?.() !== false ? `<button class="iconbtn sm" data-echat="${x.store_id}:${x.chat_id}">💬 Abrir chat</button>` : ''}
      ${x.estado === 'no_empacada' || (x.estado === 'registrada' && !x.desp) ? ['stock', 'cancelo', 'reprog'].map((k) => `<button class="iconbtn sm" data-emark="${x.order_id}:${x.store_id}:${k}">${{ stock: '❌ Falta stock', cancelo: '🚫 Canceló', reprog: '📅 Reprogramado' }[k]}</button>`).join('') + `<button class="iconbtn sm" data-emark="${x.order_id}:${x.store_id}:salio">✅ Ya se empacó</button>` : ''}
      ${x.pasar_aereo && E.data.puede_registrar ? `<button class="iconbtn sm btn-solid" data-eaereo="${x.order_id}">✈️ Pasar a aéreo</button>` : ''}
      ${x.estado === 'no_sale' ? `<button class="iconbtn sm" data-emark="${x.order_id}:${x.store_id}:salio">✅ Sí se empacó</button>` : ''}
      ${x.desp === 'salio' ? `<button class="iconbtn sm" data-emark="${x.order_id}:${x.store_id}:">↺ Quitar empacado</button>` : ''}
    </div>
    ${fixbox}
  </div>`;
}

function cajaArreglo(x, fx) {
  const pideAg = x.falta.includes('agencia') || x.sin_aereo;
  const pideDni = x.falta.includes('DNI') || /dni|document|reniec|destinatario|persona/i.test(x.motivo);
  const chips = (arr, k) => (arr || []).map((n) => `<button class="chip" data-esug="${x.order_id}:${k}:${n}">${n}</button>`).join('');
  return `<div class="empfix">
    <div class="empfixrow">
      <label>DNI / carnet <input data-ef="${x.order_id}:dni" value="${e(fx.dni ?? x.dni)}" inputmode="numeric" maxlength="12"></label>
      <label>Celular <input data-ef="${x.order_id}:celular" value="${e(fx.celular ?? x.celular)}" inputmode="numeric" maxlength="11"></label>
      <label class="wide">Nombre y apellidos <input data-ef="${x.order_id}:nombre" value="${e(fx.nombre ?? x.nombre)}"></label>
    </div>
    ${x.sugerencias?.dni?.length || x.sugerencias?.celular?.length ? `<div class="empsug"><small>Lo que ella escribió en su chat:</small> ${chips(x.sugerencias.dni, 'dni')}${chips(x.sugerencias.celular, 'celular')}</div>` : ''}
    ${pideAg ? `<div class="empfixrow"><label class="wide">Buscar agencia de Shalom <input data-eagq="${x.order_id}" value="${e(fx.agq || '')}" placeholder="Ciudad o distrito"></label><button class="iconbtn sm" data-eagb="${x.order_id}">🔎 Buscar</button></div>
      ${fx.ags ? `<div class="empsug">${fx.ags.length ? fx.ags.map((a) => `<button class="chip ${fx.agencia === a.id ? 'on' : ''}" data-eag="${x.order_id}:${a.id}" title="${e(a.address)}">📍 ${e(a.sede)} <small>${e(a.lugar)}</small></button>`).join('') : '<small>No encontré agencias con eso.</small>'}</div>` : ''}` : ''}
    ${fx.msg ? `<div class="empmsg">${fx.msg}</div>` : ''}
    <div class="empfixbtns">
      ${pideDni || dig(fx.dni ?? x.dni).length === 8 ? `<button class="iconbtn sm" data-erev="${x.order_id}">🔎 ¿De quién es el DNI?</button><button class="iconbtn sm" data-epar="${x.order_id}">🔁 Buscar DNI parecido</button>` : ''}
      ${x.sin_aereo ? `<button class="iconbtn sm" data-etierra="${x.order_id}">🚛 Registrar por tierra</button>` : ''}
      <button class="iconbtn sm btn-solid" data-eok="${x.order_id}">✅ Guardar y registrar</button>
    </div>
  </div>`;
}

const filaDe = (id) => E.data?.filas.find((x) => x.order_id === Number(id));
function leerFix(id) {
  const fx = (E.fix[id] = E.fix[id] || {});
  for (const i of E.box.querySelectorAll(`[data-ef^="${id}:"]`)) fx[i.dataset.ef.split(':')[1]] = i.value.trim();
  const q = E.box.querySelector(`[data-eagq="${id}"]`);
  if (q) fx.agq = q.value.trim();
  return fx;
}

function bind() {
  const box = E.box;
  box.ontoggle = null;
  for (const dt of box.querySelectorAll('details.empsec')) {
    dt.addEventListener('toggle', () => {
      const k = dt.dataset.esec;
      if (dt.dataset.ecerrada === '1') dt.open ? E.abiertos.add(k) : E.abiertos.delete(k);
      else dt.open ? E.abiertos.delete(`-${k}`) : E.abiertos.add(`-${k}`);
    });
  }
  box.onchange = (ev) => {
    const t = ev.target;
    if (!t.dataset.esel) return;
    t.checked ? E.sel.add(t.dataset.esel) : E.sel.delete(t.dataset.esel);
    pintarSel();
  };
  box.oninput = (ev) => {
    const t = ev.target;
    if (t.dataset.ef || t.dataset.eagq) leerFix(Number((t.dataset.ef || t.dataset.eagq).split(':')[0]));
  };
  box.onkeydown = (ev) => {
    if (ev.key !== 'Enter') return;
    const t = ev.target;
    if (t.dataset.eagq) box.querySelector(`[data-eagb="${t.dataset.eagq}"]`)?.click();
  };
  box.onclick = async (ev) => {
    const t = ev.target.closest('button');
    if (!t) return;
    if (t.hasAttribute('data-escan')) return abrirEscaner('emp');
    if (t.hasAttribute('data-escanreg')) return abrirEscaner('reg');
    if (t.hasAttribute('data-eborrar')) return borrarEmpacados(t);
    if (t.hasAttribute('data-eselall')) {
      const cs = [...box.querySelectorAll('[data-esel]')];
      const todas = cs.every((c) => c.checked);
      for (const c of cs) {
        c.checked = !todas;
        todas ? E.sel.delete(c.dataset.esel) : E.sel.add(c.dataset.esel);
      }
      return pintarSel();
    }
    if (t.hasAttribute('data-eselok')) return marcarElegidas(t);
    if (t.hasAttribute('data-eregl2')) {
      const xs = leerLista();
      if (!confirm(`¿Registrar en Shalom los ${xs.length} paquetes que escaneaste con la Cámara 2?`)) return;
      guardarLista([]);
      return registrar(xs, true);
    }
    if (t.hasAttribute('data-ereg')) return registrar(E.data.filas.filter((x) => x.estado === 'por_registrar'));
    if (t.dataset.echat) {
      const [s, ch] = t.dataset.echat.split(':').map(Number);
      return H.openIn(s, ch, 'validado');
    }
    if (t.dataset.emark) {
      const [order_id, store_id, estado] = t.dataset.emark.split(':');
      let nota = '';
      if (!estado) {
        if (!confirm('¿Quitar la marca de empacado? Este pedido no se registrará en Shalom hasta que lo vuelvas a escanear.')) return;
      } else if (estado !== 'salio') {
        nota = prompt(estado === 'stock' ? '¿Qué falta? (ej. «M Negro»)' : estado === 'reprog' ? '¿Para cuándo? (opcional)' : '¿Algún detalle? (opcional)');
        if (nota === null) return;
      }
      try {
        await H.api('POST', '/despacho/marcar', { order_id, store_id, estado, nota });
        return cargar(true);
      } catch (er) {
        return H.toast(er.message);
      }
    }
    if (t.dataset.eaereo) {
      const x = filaDe(t.dataset.eaereo);
      if (!x || !confirm(`¿Pasar a AÉREO el pedido #${x.number} de ${x.nombre}? Se crea su guía aérea y se anula la de tierra. Solo si el paquete todavía NO se dejó en Shalom.`)) return;
      t.disabled = true;
      t.textContent = '⏳ Cambiando…';
      try {
        const y = (await H.api('POST', '/guias-pro/aereo', { items: [{ order_id: x.order_id, store_id: x.store_id }] })).resultados[0];
        H.toast(y.ok ? `✈️ #${x.number} ya va por aéreo · guía ${y.guia}${y.aviso ? ` · ⚠️ ${y.aviso}` : ''}` : `⚠️ ${y.error}`);
      } catch (er) {
        H.toast(er.message);
      }
      return cargar(true);
    }
    if (t.dataset.etierra) {
      const x = filaDe(t.dataset.etierra);
      if (!x || !confirm(`¿Registrar el pedido #${x.number} de ${x.nombre} por TIERRA? Puede demorar varios días más.`)) return;
      t.disabled = true;
      try {
        await H.api('POST', '/guias-pro/tierra', { order_id: x.order_id, store_id: x.store_id, tierra: true });
        return await registrar([x]);
      } catch (er) {
        t.disabled = false;
        return H.toast(er.message);
      }
    }
    if (t.dataset.esug) {
      const [id, k, n] = t.dataset.esug.split(':');
      leerFix(id)[k] = n;
      return draw();
    }
    if (t.dataset.eagb) {
      const id = Number(t.dataset.eagb);
      const fx = leerFix(id);
      if (!fx.agq) return H.toast('Escribe la ciudad o el distrito.');
      try {
        fx.ags = (await H.api('GET', `/guias-pro/agencias?q=${encodeURIComponent(fx.agq)}`)).agencias.slice(0, 12);
      } catch (er) {
        fx.msg = e(er.message);
      }
      return draw();
    }
    if (t.dataset.eag) {
      const [id, ag] = t.dataset.eag.split(':').map(Number);
      const fx = leerFix(id);
      fx.agencia = ag;
      const a = fx.ags?.find((y) => y.id === ag);
      fx.msg = a ? `📍 Elegiste <b>${e(a.sede)}</b> · ${e(a.address)}` : '';
      return draw();
    }
    if (t.dataset.erev) return revisarDni(Number(t.dataset.erev), t);
    if (t.dataset.epar) return parecidos(Number(t.dataset.epar), t);
    if (t.dataset.eusar) {
      const [id, k, ...v] = t.dataset.eusar.split(':');
      leerFix(id)[k] = v.join(':');
      return draw();
    }
    if (t.dataset.eok) return guardar(Number(t.dataset.eok), t);
  };
}

async function revisarDni(id, btn) {
  const x = filaDe(id);
  const fx = leerFix(id);
  const dni = dig(fx.dni ?? x.dni);
  if (dni.length !== 8) return H.toast('El DNI tiene 8 números.');
  btn.disabled = true;
  btn.textContent = '⏳ Revisando…';
  try {
    const r = await H.api('POST', '/guias-pro/datos', { order_id: id, store_id: x.store_id, dni });
    const n = r.reniec;
    fx.msg = n?.nombre
      ? `🪪 El DNI ${dni} es de <b>${e(n.nombre)}</b> ${n.coinciden >= 2 ? '· ✅ coincide' : `· ⚠️ el pedido dice «${e(x.nombre)}»`} <button class="iconbtn sm" data-eusar="${id}:nombre:${e(n.nombre)}">Usar este nombre</button>`
      : `⚠️ ${e(n?.error || 'No encontré ese DNI.')}`;
    if (n?.nombre) fx.ok_dni = n.nombre;
  } catch (er) {
    fx.msg = `⚠️ ${e(er.message)}`;
  }
  draw();
}

async function parecidos(id, btn) {
  const x = filaDe(id);
  leerFix(id);
  btn.disabled = true;
  btn.textContent = '⏳ Probando DNIs parecidos…';
  const fx = E.fix[id];
  try {
    const r = await H.api('POST', '/guias-pro/dni-parecido', { order_id: id, store_id: x.store_id });
    if (r.hallados.length) {
      fx.msg = `Encontré ${r.hallados.length === 1 ? 'este DNI' : 'estos DNIs'} a nombre de ella:<br>${r.hallados
        .map((h) => `<button class="chip" data-eusar="${id}:dni:${h.dni}">🪪 ${h.dni} · ${e(h.nombre)}</button>`)
        .join(' ')}<br><small>Toca el correcto y luego «✅ Guardar y registrar».</small>`;
    } else fx.msg = r.error ? `⚠️ ${e(r.error)}` : `Probé ${r.probados} DNIs parecidos y ninguno sale a nombre de ella. Pídeselo por el chat (💬 Abrir chat).`;
  } catch (er) {
    fx.msg = `⚠️ ${e(er.message)}`;
  }
  draw();
}

async function guardar(id, btn) {
  const x = filaDe(id);
  const fx = leerFix(id);
  btn.disabled = true;
  btn.textContent = '⏳ Guardando…';
  try {
    const b = { order_id: id, store_id: x.store_id, guardar: true, verificado: fx.ok_dni || undefined };
    for (const k of ['dni', 'celular', 'nombre']) if (fx[k] != null && fx[k] !== String(x[k] ?? '')) b[k] = fx[k];
    if (fx.agencia) b.agencia = fx.agencia;
    await H.api('POST', '/guias-pro/datos', b);
    delete E.fix[id];
    await registrar([x]);
  } catch (er) {
    fx.msg = `⚠️ ${e(er.message)}`;
    draw();
  }
}

// Registra en Shalom de 10 en 10 (el servidor solo acepta lo que está ✅ empacado)
async function registrar(xs, sinPreguntar = false) {
  if (!xs.length) return;
  if (!sinPreguntar && xs.length > 1 && !confirm(`¿Registrar ${xs.length} guías en Shalom? Solo van los paquetes que ya escaneaste como empacados.`)) return;
  const ok = [];
  const mal = [];
  const fila = [];
  for (let i = 0; i < xs.length; i += 10) {
    E.reg = `<span class="spin"></span> Registrando en Shalom… ${Math.min(i, xs.length)} de ${xs.length}`;
    draw();
    try {
      const r = await H.api('POST', '/despacho/registrar', { items: xs.slice(i, i + 10).map((x) => ({ order_id: x.order_id, store_id: x.store_id })) });
      for (const y of r.resultados) (y.ok ? ok : y.fila ? fila : mal).push(y);
    } catch (er) {
      mal.push({ error: er.message });
    }
  }
  E.reg = null;
  const tierra = ok.filter((y) => y.cayo_tierra).length;
  const msg = [ok.length ? `✅ ${ok.length} registrada${ok.length === 1 ? '' : 's'} en Shalom${tierra ? ` (🚛 ${tierra} por tierra: su agencia no acepta aéreo)` : ''}` : '', fila.length ? `⏳ ${fila.length} en fila (el sistema las crea solo)` : '', mal.length ? `⚠️ ${mal.length} no se pudo: revisa «No se registró hoy»` : ''].filter(Boolean).join(' · ');
  H.toast(msg || 'Listo');
  await cargar(true);
}

/* ---------- 📷 Escáner seguido: escanear, escanear, escanear ---------- */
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

async function borrarEmpacados(btn) {
  if (!confirm('¿Borrar todos los empacados de este día que todavía no tienen guía? Tendrás que volver a escanearlos. Los que ya se registraron en Shalom no se tocan.')) return;
  btn.disabled = true;
  try {
    const r = await H.api('POST', '/despacho/quitar-empacados', { dia: E.dia });
    H.toast(`↺ Se borraron ${r.quitados} empacado${r.quitados === 1 ? '' : 's'}. Ya puedes volver a escanear.`);
  } catch (er) {
    H.toast(er.message);
  }
  await cargar(true);
}

// Cámara 2: lista de paquetes escaneados para registrar al final con un botón (queda guardada en este equipo)
function listaKey() {
  return `scrm:emp-lista:${E.dia || ''}`;
}
function leerLista() {
  try {
    return JSON.parse(localStorage.getItem(listaKey()) || '[]');
  } catch {
    return [];
  }
}
function guardarLista(xs) {
  try {
    localStorage.setItem(listaKey(), JSON.stringify(xs));
  } catch {}
}
function pintarLista() {
  const s = E.scan;
  if (!s || s.modo !== 'reg') return;
  const xs = leerLista();
  s.ov.querySelector('.empcont').innerHTML = `🧺 Escaneados para registrar: <b>${xs.length}</b>`;
  const box = s.ov.querySelector('.emplista');
  box.innerHTML = xs.length
    ? xs.map((p) => `<div class="empok ya"><b>#${p.number} ${e(p.nombre)}</b> <span>${e(p.sede)} · ${e(p.tienda)}</span> <button class="iconbtn sm" data-equita="${p.order_id}:${p.store_id}">✕</button></div>`).join('')
    : '<small class="muted">Escanea los paquetes empacados. Al final toca el botón de abajo.</small>';
  const b = s.ov.querySelector('[data-eregl]');
  b.disabled = !xs.length;
  b.textContent = `🚚 Registrar en Shalom los ${xs.length} escaneados`;
}
async function registrarLista() {
  const xs = leerLista();
  if (!xs.length) return;
  if (!confirm(`¿Registrar en Shalom los ${xs.length} paquetes que escaneaste?`)) return;
  guardarLista([]);
  cerrarEscaner();
  await registrar(xs, true);
}

async function abrirEscaner(modo = 'emp') {
  cerrarEscaner();
  const reg = modo === 'reg';
  const ov = document.createElement('div');
  ov.className = 'despscanov';
  ov.innerHTML = `<div class="despscanbox empscan">
      <div class="desphead"><b>${reg ? '🚚 Cámara 2 · Registrar en Shalom' : '📦 Cámara 1 · Solo empacar'}</b><button class="iconbtn sm" data-sx>Listo, cerrar</button></div>
      <div class="empcont">${reg ? '' : `📦 Empacados Shalom: <b>${E.cnt?.empShalom || 0}</b> · de ${E.data?.cuenta?.impresas || 0} impresas`}</div>
      <video playsinline muted></video>
      <div class="despmanual"><input placeholder="O escribe el código (ej. M9EPXB)" maxlength="12"><button class="iconbtn sm" data-sman>Marcar</button></div>
      <div class="empult"></div>
      ${reg ? `<div class="emplista"></div><button class="btn-solid iconbtn" data-eregl disabled>🚚 Registrar en Shalom</button>` : ''}
    </div>`;
  document.body.appendChild(ov);
  const video = ov.querySelector('video');
  E.scan = { ov, video, stream: null, vistos: new Map(), ocupado: false, modo };
  pintarLista();
  ov.onclick = (ev) => {
    const t = ev.target.closest('button');
    if (!t) return;
    if (t.hasAttribute('data-sx')) return cerrarEscaner();
    if (t.dataset.edes) return deshacerEmpaque(t);
    if (t.hasAttribute('data-eregl')) return registrarLista();
    if (t.dataset.equita) {
      guardarLista(leerLista().filter((p) => `${p.order_id}:${p.store_id}` !== t.dataset.equita));
      E.scan.vistos.clear();
      return pintarLista();
    }
    if (t.hasAttribute('data-sman')) {
      const i = ov.querySelector('.despmanual input');
      leido(i.value);
      i.value = '';
    }
  };
  ov.querySelector('.despmanual input').onkeydown = (ev) => {
    if (ev.key === 'Enter') {
      leido(ev.target.value);
      ev.target.value = '';
    }
  };
  try {
    E.scan.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
    video.srcObject = E.scan.stream;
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
    if (!E.scan || E.scan.video !== video) return;
    if (!E.scan.ocupado && video.readyState >= 2) {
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
      if (code) await leido(code);
    }
    setTimeout(loop, 200);
  };
  loop();
}

async function leido(code) {
  const s = E.scan;
  if (!s) return;
  const k = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (k.length < 4) return;
  // El mismo código frente a la cámara: no se repite en 4 s
  if (s.vistos.get(k) > Date.now() - 4000) return;
  s.vistos.set(k, Date.now());
  s.ocupado = true;
  const ult = s.ov.querySelector('.empult');
  if (s.modo === 'reg') {
    try {
      const r = await H.api('POST', '/despacho/registrar-qr', { code: k });
      const p = r.pedido || {};
      const quien = `<b>#${p.number} ${e(p.nombre)}</b> <span>${e(p.sede)} · ${e(p.tienda)}</span>`;
      let html;
      if (r.aviso) {
        pito(false);
        html = `<div class="empok mal">⚠️ ${e(r.aviso)} · ${quien}</div>`;
      } else if (r.ya) {
        pito(false);
        html = `<div class="empok ya">↺ Ya tiene su guía ${e(r.guia)}: no va en la lista · ${quien}</div>`;
      } else {
        const xs = leerLista();
        const ya = xs.some((x) => x.order_id === p.order_id && x.store_id === p.store_id);
        if (!ya) guardarLista([p, ...xs]);
        pito(true);
        html = `<div class="empok ${ya ? 'ya' : ''}">${ya ? '↺ Ya estaba en la lista' : '🧺 A la lista'} · ${quien}</div>`;
      }
      ult.innerHTML = html;
      pintarLista();
    } catch (er) {
      pito(false);
      ult.innerHTML = `<div class="empok mal">⚠️ ${e(er.message)}</div>`;
    }
    s.ocupado = false;
    return;
  }
  try {
    const r = await H.api('POST', '/despacho/empacar', { code: k, dia: E.dia });
    const p = r.pedido;
    if (r.ya_salio) {
      pito(false);
      ult.insertAdjacentHTML('afterbegin', `<div class="empok mal">⛔ <b>#${p.number} ${e(p.nombre)}</b> · ${e(r.ya_salio)} <span>${e(p.sede)} · ${e(p.tienda)}</span></div>`);
      s.ov.querySelector('.empcont').innerHTML = `<b>${r.cuenta.empacadas}</b> empacados (Shalom y Olva) de ${r.cuenta.impresas} impresas`;
      while (ult.children.length > 8) ult.lastElementChild.remove();
      s.ocupado = false;
      return;
    }
    pito(!p.lima && !r.ya);
    ult.insertAdjacentHTML(
      'afterbegin',
      `<div class="empok ${r.ya ? 'ya' : ''} ${p.lima ? 'lima' : ''}">${p.lima ? '⚠️ Es de LIMA' : r.ya ? `↺ ${e(r.ya_txt || 'Ya estaba empacado')} (no cuenta dos veces)` : '✅ Empacado'} · <b>#${p.number} ${e(p.nombre)}</b> <span>${e(p.sede)} · ${e(p.tienda)}</span>${p.lima ? '' : ` <button class="iconbtn sm" data-edes="${p.order_id}:${p.store_id}">↺ Deshacer</button>`}</div>`
    );
    s.ov.querySelector('.empcont').innerHTML = `<b>${r.cuenta.empacadas}</b> empacados (Shalom y Olva) de ${r.cuenta.impresas} impresas`;
  } catch (er) {
    pito(false);
    ult.insertAdjacentHTML('afterbegin', `<div class="empok mal">⚠️ ${e(er.message)}</div>`);
  }
  while (ult.children.length > 8) ult.lastElementChild.remove();
  s.ocupado = false;
}

// Se escaneó por error: quita la marca de empacado (no se registrará en Shalom hasta escanearlo otra vez)
async function deshacerEmpaque(btn) {
  const [order_id, store_id] = btn.dataset.edes.split(':');
  btn.disabled = true;
  try {
    await H.api('POST', '/despacho/marcar', { order_id, store_id, estado: '' });
    const row = btn.closest('.empok');
    row.classList.add('mal');
    row.firstChild.textContent = '↩️ Se quitó el empacado · ';
    btn.remove();
    E.scan?.vistos.clear();
    const c = E.scan?.ov.querySelector('.empcont b');
    if (c) c.textContent = Math.max(0, Number(c.textContent) - 1);
  } catch (er) {
    btn.disabled = false;
    H.toast(er.message);
  }
}

function pintarSel() {
  const b = E.box?.querySelector('[data-eselok]');
  if (!b) return;
  const n = E.sel.size;
  b.disabled = !n;
  b.textContent = `✅ Marcar ${n} elegida${n === 1 ? '' : 's'} como empacada${n === 1 ? '' : 's'}`;
}
// Ya están empacadas pero no se escanearon: se marcan juntas sin volver a escanear
async function marcarElegidas(btn) {
  const ks = [...E.sel];
  if (!ks.length) return;
  if (!confirm(`¿Marcar ${ks.length} pedido${ks.length === 1 ? '' : 's'} como empacado${ks.length === 1 ? '' : 's'}? Solo hazlo si de verdad ya están empacados.`)) return;
  btn.disabled = true;
  let ok = 0;
  for (const k of ks) {
    const [order_id, store_id] = k.split(':');
    btn.textContent = `⏳ Marcando ${ok + 1} de ${ks.length}…`;
    try {
      await H.api('POST', '/despacho/marcar', { order_id, store_id, estado: 'salio' });
      ok++;
      E.sel.delete(k);
    } catch {}
  }
  H.toast(`✅ ${ok} marcado${ok === 1 ? '' : 's'} como empacado${ok === 1 ? '' : 's'}${ok < ks.length ? ` · ${ks.length - ok} no se pudo` : ''}`);
  await cargar(true);
}

export function cerrarEscaner() {
  if (!E.scan) return;
  try {
    E.scan.stream?.getTracks().forEach((t) => t.stop());
  } catch {}
  E.scan.ov.remove();
  E.scan = null;
  if (E.box?.isConnected) cargar(true);
}
