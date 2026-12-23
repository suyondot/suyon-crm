// 🛠️ Gestionar la guía en Shalom (17 dic 2026, pedido de Jordan): desde el chat, sin entrar a Shalom Pro.
//  · 🔑 Cambiar la clave de recojo (en Shalom, un solo paso)
//  · 👥 Que recoja otra persona (Shalom manda un código por SMS o correo; dura 10 minutos)
//  · 📍 Cambiar la agencia de destino (también con código)
//  · ✎ Solo anotar en Control Total la clave que se usó (como antes, no toca Shalom)
// Devuelve la clave nueva si cambió (para la pastilla 🔒) o null.
export function gestionarGuia(H, chatId) {
  const e = (s) => H.esc(s ?? '');
  return new Promise(async (resolve) => {
    const ov = document.createElement('div');
    ov.className = 'cpov';
    ov.innerHTML = '<div class="cpbox"><span class="spin"></span></div>';
    document.body.appendChild(ov);
    let claveNueva = null;
    const cerrar = () => {
      ov.remove();
      resolve(claveNueva);
    };
    let info;
    try {
      info = await H.api('GET', `/chats/${chatId}/guia-gestion`);
    } catch (er) {
      H.toast(er.message);
      return cerrar();
    }
    if (!info.guia) {
      H.toast('Esta clienta no tiene una guía de Shalom en camino.');
      return cerrar();
    }
    const g = info.guia;
    let modo = info.pendiente ? 'codigo' : 'menu'; // menu · clave · persona · agencia · codigo · anotar
    let pend = info.pendiente;
    let agencias = [];
    let elegida = null;
    let msg = '';
    let ok = '';
    const telGuardado = () => {
      try {
        return localStorage.getItem('scrm:shp-tel') || '';
      } catch {
        return '';
      }
    };
    const camposCodigo = () => `
      <label class="cpf"><span>📱 Celular donde Shalom te manda el código <small>(9 números)</small></span><input data-f="tel" inputmode="numeric" maxlength="11" value="${e(telGuardado())}" placeholder="9XXXXXXXX"></label>
      <label class="cpf"><span><input type="checkbox" data-f="mail"> Mejor que el código llegue a un correo</span><input data-f="email" type="email" placeholder="correo@…" style="display:none"></label>`;
    const pintar = () => {
      const cab = `<div class="cphead"><b>🛠️ Guía ${e(g.guia)}${g.codigo ? ` · ${e(g.codigo)}` : ''}</b><button class="iconbtn sm" data-cx>Cerrar</button></div>
        <p class="cpnote">Pedido #${e(g.number)} · ${e(g.nombre || '')}${g.sede ? ` · 📍 ${e(g.sede)}` : ''}${g.clave ? ` · 🔒 ${e(g.clave)}` : ''}</p>
        ${!info.shalom_pro ? '<div class="cperr">Falta conectar tu cuenta de Shalom Pro (Configuración → Shalom Pro) para cambiar cosas en Shalom. Mientras tanto solo puedes anotar la clave aquí.</div>' : ''}
        ${msg ? `<div class="cperr">${e(msg)}</div>` : ''}
        ${ok ? `<div class="cpok">${e(ok)}</div>` : ''}`;
      let cuerpo = '';
      if (modo === 'menu') {
        cuerpo = `<div class="cpbtns" style="flex-direction:column;align-items:stretch">
          <button class="btn" data-m="clave" ${info.shalom_pro ? '' : 'disabled'}>🔑 Cambiar la clave de recojo en Shalom</button>
          <button class="btn" data-m="persona" ${info.shalom_pro ? '' : 'disabled'}>👥 Que recoja otra persona</button>
          <button class="btn" data-m="agencia" ${info.shalom_pro ? '' : 'disabled'}>📍 Cambiar la agencia de destino</button>
          <button class="linkbtn" data-m="anotar">✎ Solo anotar la clave que se usó (no cambia nada en Shalom)</button>
        </div>
        <p class="cpnote">Solo funciona con guías que salieron de tu cuenta de Shalom Pro. La clave cambia al toque; para otra persona o agencia Shalom te manda un código.</p>`;
      } else if (modo === 'clave') {
        cuerpo = `<label class="cpf"><span>Clave nueva <small>(4 números)</small></span><input data-f="clave" inputmode="numeric" maxlength="4" placeholder="Ej. 2525"></label>
          <p class="cpnote">Se cambia en Shalom en ese momento. Después mándale la clave nueva a la clienta con «📤 Enviar clave».</p>
          <div class="cpbtns"><button class="btn primary" data-go="clave">🔑 Cambiar en Shalom</button><button class="linkbtn" data-m="menu">← Volver</button></div>`;
      } else if (modo === 'anotar') {
        cuerpo = `<label class="cpf"><span>Clave que tiene esta guía <small>(vacío = la del día)</small></span><input data-f="anota" inputmode="numeric" maxlength="4" value="${e(g.clave || '')}"></label>
          <div class="cpbtns"><button class="btn primary" data-go="anotar">Guardar</button><button class="linkbtn" data-m="menu">← Volver</button></div>`;
      } else if (modo === 'persona') {
        cuerpo = `<label class="cpf"><span>🪪 DNI (o carnet) de quien va a recoger</span><div style="display:flex;gap:6px"><input data-f="dni" inputmode="numeric" maxlength="12"><button class="btn sm" data-dni>¿De quién es?</button></div></label>
          <div class="cpdni"></div>
          <label class="cpf"><span>👤 Nombre <small>(opcional, sale solo con el DNI)</small></span><input data-f="nombre"></label>
          ${camposCodigo()}
          <div class="cpbtns"><button class="btn primary" data-go="pedir">📩 Pedir el código a Shalom</button><button class="linkbtn" data-m="menu">← Volver</button></div>`;
      } else if (modo === 'agencia') {
        cuerpo = `<label class="cpf"><span>📍 Agencia nueva</span><div style="display:flex;gap:6px"><input data-q placeholder="Ciudad o distrito"><button class="btn sm" data-buscar>🔎 Buscar</button></div></label>
          <div class="cpags">${agencias.map((a) => `<button class="chip${elegida?.id === a.id ? ' on' : ''}" data-ag="${a.id}" title="${e(a.address)}">${e(a.sede)}<small class="muted"> · ${e(a.lugar)}</small></button>`).join(' ')}</div>
          ${elegida ? `<p class="cpok">Elegiste: ${e(elegida.sede)}</p>` : ''}
          ${camposCodigo()}
          <div class="cpbtns"><button class="btn primary" data-go="pedir">📩 Pedir el código a Shalom</button><button class="linkbtn" data-m="menu">← Volver</button></div>`;
      } else if (modo === 'codigo') {
        const que = pend.tipo === 'cambio_destino' ? `cambiar la agencia a <b>${e(pend.sede)}</b>` : `que recoja <b>${e(pend.nombre || 'otra persona')}</b> (DNI ${e(pend.dni)})`;
        cuerpo = `<p class="cpnote">Shalom mandó un código ${pend.canal === 'email' ? 'al correo' : 'por SMS al'} <b>${e(pend.a)}</b> para ${que}. Dura 10 minutos.</p>
          <label class="cpf"><span>Código que llegó</span><input data-f="cod" maxlength="10" autocomplete="one-time-code" inputmode="text"></label>
          <div class="cpbtns"><button class="btn primary" data-go="confirmar">✅ Confirmar</button><button class="linkbtn" data-m="menu">Pedir otro / cancelar</button></div>`;
      }
      ov.innerHTML = `<div class="cpbox">${cab}${cuerpo}</div>`;
      const mail = ov.querySelector('[data-f="mail"]');
      if (mail) mail.onchange = () => (ov.querySelector('[data-f="email"]').style.display = mail.checked ? '' : 'none');
      ov.querySelector('input:not([type=checkbox])')?.focus();
    };
    const val = (k) => ov.querySelector(`[data-f="${k}"]`)?.value?.trim() || '';
    const ocupado = (t, on) => {
      t.disabled = on;
      if (on) t.dataset.txt = t.textContent, (t.textContent = '⏳ Un momento…');
      else if (t.dataset.txt) t.textContent = t.dataset.txt;
    };
    ov.onclick = async (ev) => {
      if (ev.target === ov) return cerrar();
      const t = ev.target.closest('button');
      if (!t) return;
      ev.preventDefault();
      if (t.hasAttribute('data-cx')) return cerrar();
      if (t.dataset.m) {
        modo = t.dataset.m;
        msg = '';
        ok = '';
        return pintar();
      }
      if (t.hasAttribute('data-buscar')) {
        const q = ov.querySelector('[data-q]').value.trim();
        if (!q) return;
        try {
          agencias = (await H.api('GET', `/agencias-buscar?courier=shalom&q=${encodeURIComponent(q)}`)).agencias;
          msg = agencias.length ? '' : 'No encontré agencias con eso. Prueba solo con la ciudad o el distrito.';
        } catch (er) {
          msg = er.message;
        }
        const tel = val('tel');
        pintar();
        ov.querySelector('[data-q]').value = q;
        if (tel) ov.querySelector('[data-f="tel"]').value = tel;
        return;
      }
      if (t.dataset.ag) {
        const q = ov.querySelector('[data-q]')?.value || '';
        const tel = val('tel');
        elegida = agencias.find((a) => String(a.id) === t.dataset.ag) || null;
        pintar();
        ov.querySelector('[data-q]').value = q;
        if (tel) ov.querySelector('[data-f="tel"]').value = tel;
        return;
      }
      if (t.hasAttribute('data-dni')) {
        const dni = val('dni').replace(/\D/g, '');
        const box = ov.querySelector('.cpdni');
        if (!dni) return;
        box.innerHTML = '<span class="spin"></span>';
        try {
          const r = await H.api('GET', `/chats/${chatId}/dni/${dni}`);
          if (r.nombre) {
            box.innerHTML = `<small>🪪 ${e(r.nombre)}</small>`;
            if (!val('nombre')) ov.querySelector('[data-f="nombre"]').value = r.nombre;
          } else box.innerHTML = `<small class="muted">${e(r.error || 'No encontré ese DNI.')}</small>`;
        } catch (er) {
          box.innerHTML = `<small class="muted">${e(er.message)}</small>`;
        }
        return;
      }
      const go = t.dataset.go;
      if (!go) return;
      msg = '';
      ocupado(t, true);
      try {
        if (go === 'clave') {
          const r = await H.api('POST', `/chats/${chatId}/guia-clave`, { clave: val('clave') });
          claveNueva = r.clave;
          g.clave = r.clave;
          ok = `✅ Listo: la clave de recojo en Shalom ahora es ${r.clave}. Mándasela a la clienta con «📤 Enviar clave».`;
          modo = 'menu';
        } else if (go === 'anotar') {
          const v = val('anota');
          await H.api('POST', `/chats/${chatId}/clave`, { clave: v });
          claveNueva = v || '';
          g.clave = v || null;
          ok = v ? `✎ Anotada la clave ${v} (en Shalom no cambió nada).` : 'Vuelve a la clave del día.';
          modo = 'menu';
        } else if (go === 'pedir') {
          const b = { tipo: modo === 'agencia' ? 'cambio_destino' : 'cambiar_contacto', telefono: val('tel') };
          if (ov.querySelector('[data-f="mail"]')?.checked) Object.assign(b, { canal: 'email', email: val('email') });
          if (modo === 'persona') Object.assign(b, { dni: val('dni'), nombre: val('nombre') });
          else if (!elegida) throw new Error('Elige la agencia nueva de la lista.');
          else b.agencia_id = elegida.id;
          try {
            if (b.telefono) localStorage.setItem('scrm:shp-tel', b.telefono);
          } catch {}
          const r = await H.api('POST', `/chats/${chatId}/guia-gestion`, b);
          pend = { tipo: r.tipo, a: r.a, canal: r.canal, nombre: r.nombre, dni: b.dni, sede: r.sede };
          modo = 'codigo';
        } else if (go === 'confirmar') {
          const r = await H.api('POST', `/chats/${chatId}/guia-gestion/confirmar`, { codigo: val('cod') });
          if (r.tipo === 'cambio_destino') {
            g.sede = r.sede;
            ok = `✅ Listo: la guía ahora va a ${r.sede}. ${r.aviso_clienta ? 'El bot ya le avisó a la clienta.' : 'Avísale a la clienta.'}`;
          } else ok = `✅ Listo: ${r.nombre || 'la otra persona'} (DNI ${r.dni}) ya puede recoger. Quedó anotado en el pedido.${r.aviso_clienta ? ' El bot ya le avisó a la clienta.' : ''}`;
          pend = null;
          modo = 'menu';
        }
      } catch (er) {
        msg = er.message;
        ocupado(t, false);
        const keep = [...ov.querySelectorAll('[data-f]')].map((x) => [x.dataset.f, x.type === 'checkbox' ? x.checked : x.value]);
        pintar();
        for (const [k, v] of keep) {
          const x = ov.querySelector(`[data-f="${k}"]`);
          if (!x) continue;
          if (x.type === 'checkbox') x.checked = v, x.onchange?.();
          else x.value = v;
        }
        return;
      }
      pintar();
    };
    pintar();
  });
}
