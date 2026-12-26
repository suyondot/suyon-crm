// ✅ PROVINCIA solo con datos completos (14 dic 2026, pedido de Jordan): si al poner la etiqueta falta la agencia real,
// el DNI, el celular o los dos apellidos, sale esta ventanita en el medio del chat. Se completa (o se le pide a la clienta
// por el chat) y recién ahí se agenda. Devuelve 'ok' (ya está completo: volver a agendar), 'pedir' (Shopify: que el bot
// se lo pida) o null (cerró sin terminar).
export function completarProvincia(H, chatId, rv, opts = {}) {
  const e = (s) => H.esc(s ?? '');
  return new Promise((resolve) => {
    let r = rv;
    let elegida = null; // { id, sede, courier }
    let courier = r.datos?.courier === 'olva' ? 'olva' : 'shalom';
    let agencias = (r.ag_courier || 'shalom') === courier ? r.ag_sug || [] : [];
    let q0 = null; // lo que se escribió en el buscador
    const ov = document.createElement('div');
    ov.className = 'cpov';
    document.body.appendChild(ov);
    const cerrar = (v) => {
      ov.remove();
      resolve(v);
    };
    const NOM = { dni: 'DNI', celular: 'celular', nombre: 'nombre y apellido', apellidos: 'los dos apellidos', agencia: 'la agencia' };
    const falta = () => r.falta || [];
    const pedirTexto = () => {
      const f = falta();
      const lineas = [];
      if (f.includes('nombre') || f.includes('apellidos')) lineas.push('👤 Nombre completo (con tus dos apellidos)');
      if (f.includes('dni')) lineas.push('🪪 DNI');
      if (f.includes('celular')) lineas.push('📱 Celular');
      if (f.includes('agencia')) lineas.push(`📍 La agencia ${courier === 'olva' ? 'Olva' : 'Shalom'} donde lo recoges (ciudad y dirección)`);
      return `Para registrar tu envío me faltan estos datos 😊\n${lineas.join('\n')}`;
    };
    const pintar = (msg = '') => {
      const f = falta();
      const d = r.datos || {};
      const sug = r.sugerencias || {};
      const chips = (arr, campo) => (arr?.length ? `<div class="cpchips">${arr.map((x) => `<button class="chip" data-put="${campo}" data-v="${e(x)}">${e(x)}</button>`).join('')}<small class="muted">← lo escribió en el chat</small></div>` : '');
      const mal = (k) => (f.includes(k) ? ' cpmal' : '');
      ov.innerHTML = `<div class="cpbox">
        <div class="cphead"><b>📦 Faltan datos para agendar en provincia</b><button class="iconbtn sm" data-cx>Cerrar</button></div>
        <p class="cpnote">Sin esto no se puede crear la guía. Falta: <b>${f.map((k) => NOM[k]).join(', ')}</b>. Pídeselo a la clienta por el chat y complétalo aquí.</p>
        ${msg ? `<div class="cperr">${e(msg)}</div>` : ''}
        <label class="cpf${mal('nombre')}${mal('apellidos')}"><span>Nombre y apellidos <small>(los dos apellidos)</small></span>
          <input data-f="nombre" value="${e(d.nombre)}" placeholder="Ej. María Luz Monroy Fernández"></label>
        <label class="cpun"><input type="checkbox" data-f="un" ${d.un ? 'checked' : ''}> Tiene un solo apellido (extranjera, por ejemplo)</label>
        <label class="cpf${mal('dni')}"><span>DNI <small>(8 números; carnet 9 a 12)</small></span>
          <span class="cprow"><input data-f="dni" inputmode="numeric" value="${e(d.dni)}"><button class="iconbtn sm" data-dni>🔎 ¿De quién es?</button></span></label>
        ${chips(sug.dni, 'dni')}
        <div class="cpdni"></div>
        <label class="cpf${mal('celular')}"><span>Celular <small>(9 números, empieza con 9)</small></span>
          <input data-f="celular" inputmode="numeric" value="${e(d.celular)}"></label>
        ${chips(sug.celular, 'celular')}
        <div class="cpf${mal('agencia')}"><span>Agencia</span>
          <div class="seg cpseg"><button data-cour="shalom" aria-pressed="${courier === 'shalom'}">Shalom</button><button data-cour="olva" aria-pressed="${courier === 'olva'}">Olva</button></div>
          ${d.sede || d.ciudad ? `<small class="muted">Escribió: ${e([d.sede, d.ciudad].filter(Boolean).join(' · '))}</small>` : ''}
          ${elegida ? `<div class="cpok">📍 ${e(elegida.sede)}</div>` : f.includes('agencia') ? '' : `<div class="cpok">✅ ${e(d.sede)}</div>`}
          <span class="cprow"><input data-q placeholder="Busca por ciudad, distrito o dirección" value="${e(q0 ?? (d.ciudad || d.sede || ''))}"><button class="iconbtn sm" data-buscar>🔎 Buscar</button></span>
          ${agencias.length && !elegida ? '<small class="cpnote">👇 Toca la agencia correcta</small>' : ''}
          <div class="cpags">${agencias.map((a) => `<button class="cpag ${elegida?.id === a.id ? 'on' : ''}" data-ag="${a.id}"><b>${e(a.sede)}</b><small>${e([a.address, a.lugar].filter(Boolean).join(' · '))}</small></button>`).join('')}</div>
        </div>
        <div class="cpbtns">
          <button class="iconbtn btn-solid" data-guardar>✅ Guardar y agendar</button>
          ${opts.ponerTexto ? '<button class="iconbtn" data-pedir>✉️ Pedírselo por el chat</button>' : ''}
          ${r.shopify ? '<button class="linkbtn" data-bot>Que el sistema se lo pida (Shopify)</button>' : ''}
        </div>
      </div>`;
    };
    const val = (k) => ov.querySelector(`[data-f="${k}"]`)?.value?.trim() || '';
    const buscar = async () => {
      const q = ov.querySelector('[data-q]')?.value.trim();
      if (!q) return;
      q0 = q;
      const cq = courier;
      const box = ov.querySelector('.cpags');
      box.innerHTML = '<span class="spin"></span>';
      try {
        const res = (await H.api('GET', `/agencias-buscar?courier=${cq}&q=${encodeURIComponent(q)}`)).agencias;
        if (cq !== courier) return; // cambió de courier mientras buscaba
        agencias = res;
        if (!agencias.length) box.innerHTML = '<small class="muted">No encontré agencias con eso. Prueba solo con la ciudad o el distrito.</small>';
        else {
          const keep = { nombre: val('nombre'), dni: val('dni'), celular: val('celular') };
          r.datos = { ...r.datos, ...keep };
          pintar();
        }
      } catch (er) {
        box.innerHTML = `<small class="muted">${e(er.message)}</small>`;
      }
    };
    ov.onclick = async (ev) => {
      const t = ev.target.closest('button');
      if (!t) return;
      ev.preventDefault();
      if (t.hasAttribute('data-cx')) return cerrar(null);
      if (t.dataset.put) {
        ov.querySelector(`[data-f="${t.dataset.put}"]`).value = t.dataset.v;
        return;
      }
      if (t.dataset.cour) {
        courier = t.dataset.cour;
        agencias = [];
        elegida = null;
        r.datos = { ...r.datos, nombre: val('nombre'), dni: val('dni'), celular: val('celular') };
        q0 = ov.querySelector('[data-q]')?.value ?? q0;
        pintar();
        return buscar(); // las agencias de ese courier salen solas
      }
      if (t.hasAttribute('data-buscar')) return buscar();
      if (t.dataset.ag) {
        const a = agencias.find((x) => String(x.id) === t.dataset.ag);
        elegida = a ? { id: a.id, sede: a.sede, courier } : null;
        const q = ov.querySelector('[data-q]')?.value || '';
        r.datos = { ...r.datos, nombre: val('nombre'), dni: val('dni'), celular: val('celular') };
        pintar();
        ov.querySelector('[data-q]').value = q;
        return;
      }
      if (t.hasAttribute('data-dni')) {
        const box = ov.querySelector('.cpdni');
        box.innerHTML = '<span class="spin"></span>';
        try {
          const { nombre } = await H.api('GET', `/chats/${chatId}/dni/${encodeURIComponent(val('dni'))}`);
          box.innerHTML = `🪪 Ese DNI es de <b>${e(nombre)}</b> <button class="linkbtn" data-usar="${e(nombre)}">Usar este nombre</button>`;
        } catch (er) {
          box.innerHTML = `<small class="muted">${e(er.message)}</small>`;
        }
        return;
      }
      if (t.dataset.usar) {
        ov.querySelector('[data-f="nombre"]').value = t.dataset.usar;
        return;
      }
      if (t.hasAttribute('data-pedir')) {
        opts.ponerTexto(pedirTexto());
        return cerrar(null);
      }
      if (t.hasAttribute('data-bot')) return cerrar('pedir');
      if (t.hasAttribute('data-guardar')) {
        const b = { nombre: val('nombre'), dni: val('dni'), celular: val('celular'), un_apellido: ov.querySelector('[data-f="un"]')?.checked || false, courier };
        if (elegida) b[elegida.courier === 'olva' ? 'olva' : 'agencia'] = elegida.id;
        q0 = ov.querySelector('[data-q]')?.value ?? q0;
        // Cambió de courier pero no tocó ninguna agencia: no se agenda con la del otro courier
        if (!elegida && courier !== (r.datos?.courier === 'olva' ? 'olva' : 'shalom')) {
          r.datos = { ...r.datos, nombre: b.nombre, dni: b.dni, celular: b.celular };
          pintar(`Toca la agencia ${courier === 'olva' ? 'Olva' : 'Shalom'} en la lista de abajo y vuelve a guardar.`);
          return agencias.length ? null : buscar();
        }
        t.disabled = true;
        t.textContent = '⏳ Guardando…';
        try {
          r = await H.api('POST', `/chats/${chatId}/datos-provincia`, b);
          if (r.ok) return cerrar('ok');
          elegida = null;
          if (r.ag_sug?.length && r.ag_courier === courier) agencias = r.ag_sug;
          pintar(`Todavía falta: ${(r.falta || []).map((k) => NOM[k]).join(', ')}.${falta().includes('agencia') ? (agencias.length ? ' Toca la correcta en la lista de abajo.' : ' Búscala por ciudad o distrito y tócala.') : ''}`);
        } catch (er) {
          r.datos = { ...r.datos, nombre: b.nombre, dni: b.dni, celular: b.celular };
          pintar(er.message);
        }
      }
    };
    ov.onchange = (ev) => {
      if (ev.target.matches('[data-f="un"]')) r.datos = { ...r.datos, un: ev.target.checked };
    };
    ov.onkeydown = (ev) => {
      if (ev.key === 'Enter' && ev.target.matches('[data-q]')) {
        ev.preventDefault();
        buscar();
      }
    };
    pintar();
  });
}

// ✅ LIMA / ✅ PROVINCIA (15 dic 2026): la etiqueta tiene que ser la del formulario y cada prenda con su talla y color.
// Devuelve 'ok' (volver a agendar), 'lima' / 'provincia' (poner la otra etiqueta), 'es-lima' (agendar en Lima igual), 'datos-prov' (es de provincia: completar
// agencia y DNI) o null (cerró).
const TALLAS_OPC = ['XS', 'S', 'M', 'L', 'XL', 'XXL', 'Única'];
export function completarAgendar(H, chatId, ra, opts = {}) {
  const e = (s) => H.esc(s ?? '');
  return new Promise((resolve) => {
    let r = ra;
    let rows = (r.items || []).map((x) => ({ ...x }));
    const ov = document.createElement('div');
    ov.className = 'cpov';
    document.body.appendChild(ov);
    const cerrar = (v) => {
      ov.remove();
      resolve(v);
    };
    const formBox = () => (r.form ? `<details class="cpform" ${r.tipo === 'zona' ? 'open' : ''}><summary>📋 Formulario que se le mandó</summary><pre>${e(r.form)}</pre></details>` : '');
    const leer = () => {
      ov.querySelectorAll('[data-row]').forEach((tr) => {
        const i = Number(tr.dataset.row);
        if (!rows[i]) return;
        rows[i].talla = tr.querySelector('[data-k="talla"]')?.value || '';
        rows[i].color = tr.querySelector('[data-k="color"]')?.value.trim() || '';
        rows[i].cantidad = Number(tr.querySelector('[data-k="cantidad"]')?.value) || 1;
      });
    };
    const pintar = (msg = '') => {
      if (r.tipo === 'zona') {
        const prov = r.es === 'provincia';
        ov.innerHTML = `<div class="cpbox">
          <div class="cphead"><b>${prov ? '🚚 Este pedido es de PROVINCIA' : '🛵 Este pedido es de LIMA'}</b><button class="iconbtn sm" data-cx>Cerrar</button></div>
          <div class="cperr">${e(r.motivo)}</div>
          <p class="cpnote">${prov
            ? 'Si le pones ✅ LIMA, en Despacho saldría una etiqueta de Lima con agencia Shalom. Si en verdad es de Lima (va con motorizado), toca «Es de Lima» y el pedido pasa a Lima.'
            : 'No tiene agencia ni DNI: así no se puede crear su guía. Si en verdad es de provincia, completa su agencia y su DNI.'}</p>
          ${formBox()}
          <div class="cpbtns">
            <button class="iconbtn btn-solid" data-otra="${prov ? 'provincia' : 'lima'}">Ponerle ✅ ${prov ? 'PROVINCIA' : 'LIMA'}</button>
            ${prov && r.puede_lima ? '<button class="iconbtn" data-eslima>🛵 Es de Lima: agendar en Lima</button>' : ''}
            ${prov ? '' : '<button class="iconbtn" data-dprov>Es de provincia: completar agencia y DNI</button>'}
          </div>
        </div>`;
        return;
      }
      const tallas = (t) => [...new Set([...(r.ropa ? TALLAS_OPC : []), t].filter(Boolean))];
      const total = rows.reduce((a, x) => a + (Number(x.cantidad) || 0), 0);
      ov.innerHTML = `<div class="cpbox">
        <div class="cphead"><b>👗 Falta confirmar tallas o colores</b><button class="iconbtn sm" data-cx>Cerrar</button></div>
        <p class="cpnote">No se puede agendar sin la talla y el color de cada prenda (así sale bien en el QR de Despacho). Revisa el chat y complétalo aquí, o pídeselo a la clienta.</p>
        <div class="cperr">${(r.falta || []).map(e).join('<br>')}</div>
        ${msg ? `<div class="cperr">${e(msg)}</div>` : ''}
        ${formBox()}
        <datalist id="cpcolores">${(r.colores || []).map((c) => `<option value="${e(c)}">`).join('')}</datalist>
        <div class="cprendas">
          ${rows.map((x, i) => `<div class="cprenda" data-row="${i}">
            <input data-k="cantidad" type="number" min="1" max="50" value="${e(x.cantidad)}" title="Cantidad">
            ${r.ropa ? `<select data-k="talla" class="${x.talla ? '' : 'cpmalin'}"><option value="">Talla</option>${tallas(x.talla).map((t) => `<option ${t === x.talla ? 'selected' : ''}>${e(t)}</option>`).join('')}</select>` : ''}
            <input data-k="color" list="cpcolores" placeholder="Color" value="${e(x.color)}" class="${x.color ? '' : 'cpmalin'}">
            <button class="iconbtn sm" data-del="${i}" title="Quitar">✕</button>
          </div>`).join('')}
        </div>
        <div class="cprow"><button class="iconbtn sm" data-add>+ Agregar prenda</button><small class="muted">Total: <b>${total}</b> prenda${total === 1 ? '' : 's'}${rows[0]?.producto ? ` · ${e(rows[0].producto)}` : ''}</small></div>
        <div class="cpbtns">
          <button class="iconbtn btn-solid" data-guardar>✅ Guardar y agendar</button>
          ${opts.ponerTexto ? '<button class="iconbtn" data-pedir>✉️ Pedírselo por el chat</button>' : ''}
        </div>
      </div>`;
    };
    ov.onclick = async (ev) => {
      const t = ev.target.closest('button');
      if (!t) return;
      ev.preventDefault();
      if (t.hasAttribute('data-cx')) return cerrar(null);
      if (t.dataset.otra) return cerrar(t.dataset.otra);
      if (t.hasAttribute('data-eslima')) return cerrar('es-lima');
      if (t.hasAttribute('data-dprov')) return cerrar('datos-prov');
      if (t.hasAttribute('data-add')) {
        leer();
        rows.push({ producto: rows[0]?.producto || r.producto || '', talla: '', color: '', cantidad: 1 });
        return pintar();
      }
      if (t.dataset.del != null) {
        leer();
        rows.splice(Number(t.dataset.del), 1);
        return pintar();
      }
      if (t.hasAttribute('data-pedir')) {
        opts.ponerTexto('Para dejar listo tu pedido, ¿me confirmas la talla y el color de cada prenda? 😊');
        return cerrar(null);
      }
      if (t.hasAttribute('data-guardar')) {
        leer();
        t.disabled = true;
        t.textContent = '⏳ Guardando…';
        try {
          const res = await H.api('POST', `/chats/${chatId}/prendas`, { items: rows });
          if (res.ok) return cerrar('ok');
          r = res;
          if (res.tipo === 'prendas') rows = (res.items || rows).map((x) => ({ ...x }));
          pintar();
        } catch (er) {
          pintar(er.message);
        }
      }
    };
    ov.oninput = (ev) => {
      if (ev.target.matches('[data-k]')) ev.target.classList.toggle('cpmalin', !ev.target.value.trim());
    };
    pintar();
  });
}
