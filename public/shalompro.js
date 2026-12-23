// Configuración → Shalom Pro: clave de Shalom API (sk_…) y cuenta de Shalom Pro de la empresa.
// La contraseña de Shalom Pro va directo a Shalom API (ellos la guardan para reconectar); Control Total no la guarda.
let H;
let AJ = null;
export function initShalomPro(ctx) {
  H = ctx;
}
const e = (s) => H.esc(s);
const EST = {
  activa: ['Conectada', 't-ok'],
  clave_mala: ['Shalom Pro rechazó la contraseña', 't-bad'],
  desconectada: ['Desconectada', 't-bad'],
  bloqueada: ['Shalom bloqueó la entrada por un momento', 't-warn'],
  error: ['Con error', 't-bad'],
};

export async function renderShalomPro(body, companyId) {
  body.innerHTML = '<div class="empty" style="padding:40px"><span class="spin"></span></div>';
  let d;
  try {
    const [a, b] = await Promise.all([H.api('GET', `/companies/${companyId}/shalom-pro`), H.api('GET', `/companies/${companyId}/shalom-pro/ajustes`)]);
    d = a.shalom;
    AJ = b;
  } catch (er) {
    body.innerHTML = `<div class="err">${e(er.message)}</div>`;
    return;
  }
  draw(body, companyId, d);
}

function draw(body, companyId, d) {
  const k = d.clave;
  const c = d.cuenta;
  const [et, ec] = EST[c?.estado] || ['Sin revisar', 't-mute'];
  body.innerHTML = `
  <div class="ph"><div><h2>Shalom Pro</h2><p>Para crear tus guías de Shalom desde Control Total, sin entrar a pro.shalom.pe. Se conecta por <b>Shalom API</b> (shalom-api.lat), un servicio de otra empresa (no es Shalom).</p></div></div>
  <div class="grid" style="gap:14px">
    <div class="card"><h3>1. Tu clave de Shalom API</h3>
      ${k ? `<p>${k.propia ? '✅ Conectada' : `✅ Usas la de <b>${e(k.empresa)}</b>`} · <span class="mono">${e(k.hint || '')}</span></p>` : '<p class="sub">Entra a tu panel de shalom-api.lat → <b>API Key</b>, copia la clave (empieza con <span class="mono">sk_</span>) y pégala aquí.</p>'}
      <form id="spk" style="display:flex;gap:8px;flex-wrap:wrap">
        <input name="key" type="password" autocomplete="off" placeholder="sk_…" style="flex:1;min-width:220px" aria-label="Clave de Shalom API">
        <button class="send" type="submit">${k?.propia ? 'Cambiar clave' : 'Guardar clave'}</button>
        ${k?.propia ? '<button class="ghost" type="button" id="spk-del">Quitar</button>' : ''}
      </form>
      <p class="note">Se guarda cifrada. Solo la ve el sistema para crear tus guías.</p>
    </div>
    <div class="card"><h3>2. Tu cuenta de Shalom Pro</h3>
      ${c ? `<p>${c.propia ? '' : `Usas la cuenta de <b>${e(c.empresa)}</b> · `}<b>${e(c.usuario || '')}</b> <span class="opill ${ec}">${et}</span>${c.at ? ` <span class="note">revisada ${new Date(c.at).toLocaleString('es-PE', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</span>` : ''}</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px"><button class="ghost" id="sp-rev">Revisar conexión</button>${c.propia ? '<button class="ghost" id="sp-off">Desconectar</button>' : ''}</div>` : '<p class="sub">Escribe el usuario (o correo) y la contraseña con que entras a <b>pro.shalom.pe</b>.</p>'}
      ${!k ? '<p class="note">Primero guarda tu clave de Shalom API (paso 1).</p>' : `
      <form id="spc" class="grid" style="gap:8px;max-width:420px">
        <div class="field"><label for="sp-u">Usuario o correo de Shalom Pro</label><input id="sp-u" name="usuario" autocomplete="off" value="${e(c?.propia ? c.usuario || '' : '')}"></div>
        <div class="field"><label for="sp-p">Contraseña de Shalom Pro</label><input id="sp-p" name="clave" type="password" autocomplete="new-password"></div>
        <div class="err" hidden></div>
        <div><button class="send" type="submit">${c?.propia ? 'Volver a conectar' : 'Conectar Shalom Pro'}</button></div>
      </form>
      <p class="note">⚠️ La contraseña va directo a Shalom API: ellos la guardan para volver a entrar solos cuando la sesión vence. Control Total no la guarda. Si algún día dejas de usar Shalom API, cambia tu contraseña de Shalom Pro.</p>`}
    </div>
    ${ajustesCard()}
    ${d.grupo?.length ? `<div class="card"><h3>Comparten la conexión</h3><p class="sub">Si <b>${d.grupo.map(e).join(', ')}</b> no conecta lo suyo, usa la clave y la cuenta de Shalom Pro de esta empresa para sus guías.</p></div>` : ''}
  </div>`;
  bindAjustes(body, companyId);
  const busy = async (btn, fn) => {
    btn.disabled = true;
    try {
      const r = await fn();
      draw(body, companyId, r.shalom);
      return r;
    } catch (er) {
      H.toast(er.message, 6000);
    } finally {
      btn.disabled = false;
    }
  };
  body.querySelector('#spk').onsubmit = (ev) => {
    ev.preventDefault();
    const key = ev.target.key.value.trim();
    if (!key) return H.toast('Pega tu clave de Shalom API');
    busy(ev.submitter || ev.target.querySelector('button'), () => H.api('PUT', `/companies/${companyId}/shalom-pro/clave`, { key })).then((r) => r && H.toast('Clave guardada ✅'));
  };
  const del = body.querySelector('#spk-del');
  if (del) del.onclick = () => confirm('¿Quitar la clave de Shalom API? También se desconecta tu cuenta de Shalom Pro.') && busy(del, () => H.api('DELETE', `/companies/${companyId}/shalom-pro/clave`));
  const f = body.querySelector('#spc');
  if (f)
    f.onsubmit = (ev) => {
      ev.preventDefault();
      const usuario = f.usuario.value.trim();
      const clave = f.clave.value;
      f.clave.value = '';
      busy(f.querySelector('button[type=submit]'), () => H.api('POST', `/companies/${companyId}/shalom-pro/conectar`, { usuario, clave })).then((r) => r && H.toast('Shalom Pro conectado ✅'));
    };
  const rev = body.querySelector('#sp-rev');
  if (rev) rev.onclick = () => busy(rev, () => H.api('POST', `/companies/${companyId}/shalom-pro/revisar`)).then((r) => r?.shalom?.detalle && H.toast(r.shalom.detalle, 6000));
  const off = body.querySelector('#sp-off');
  if (off) off.onclick = () => confirm('¿Desconectar tu cuenta de Shalom Pro? Shalom API borra la contraseña que guardó.') && busy(off, () => H.api('POST', `/companies/${companyId}/shalom-pro/desconectar`));
}

function ajustesCard() {
  if (!AJ) return '';
  const a = AJ.ajustes;
  const c = a.claves || {};
  return `<div class="card"><h3>3. Para crear tus guías</h3>
    <p class="sub">Se usan al tocar <b>Provincia → 🚚 Crear guías en Shalom</b>.</p>
    <form id="spa" class="grid" style="gap:10px;max-width:560px">
      <div class="field"><label for="sp-oq">Agencia de origen (donde entregas los paquetes)</label>
        <div style="display:flex;gap:6px"><input id="sp-oq" placeholder="Busca: Comas, Retablo…" autocomplete="off" style="flex:1"><button class="ghost" type="button" id="sp-ob">Buscar</button></div>
        <div id="sp-or" class="note" style="margin-top:4px">${a.origen ? `Elegida: <b>${e(a.origen.name)}</b>` : 'Todavía no eliges tu agencia de origen.'}</div>
        <div id="sp-ol" style="display:grid;gap:4px;margin-top:4px"></div></div>
      <div class="field"><label for="sp-ct">Tamaño de paquete</label><select id="sp-ct" name="contenido">${AJ.contenidos.map((x) => `<option ${x === a.contenido ? 'selected' : ''}>${e(x)}</option>`).join('')}</select></div>
      <div class="field"><label for="sp-dj">Qué contiene (declaración jurada)</label><select id="sp-dj" name="declaracion">${AJ.declaraciones.map((x) => `<option ${x === a.declaracion ? 'selected' : ''}>${e(x)}</option>`).join('')}</select></div>
      <div class="field"><label style="display:flex;align-items:center;gap:8px;cursor:pointer"><input type="checkbox" id="sp-cd" ${a.claves ? 'checked' : ''} style="width:auto;margin:0"> Usar una clave de recojo por día</label>
        <div id="sp-cl" style="display:${a.claves ? 'grid' : 'none'};grid-template-columns:repeat(2,1fr);gap:8px;margin-top:6px">
          <div><small>Lun · Mié · Vie</small><input name="lmv" inputmode="numeric" maxlength="4" value="${e(c.lmv || '')}"></div>
          <div><small>Mar · Jue · Sáb (y domingo)</small><input name="mjs" inputmode="numeric" maxlength="4" value="${e(c.mjs || '')}"></div>
        </div>
        <p class="note" style="margin:4px 0 0">Con clave por día, las guías del día se crean juntas (1 operación de tu plan por cada 10 guías). Sin ella, cada guía lleva su propia clave al azar (1 operación por guía). La clave sale arriba del chat de cada clienta con un 🔒. Si un día se usó otra clave (por ejemplo 2525 porque no se pudo registrar), cámbiala en ese chat con el lápiz ✎ junto al 🔒.</p></div>
      <div class="field"><label for="sp-tc">📲 Celular del equipo para los códigos de Shalom</label>
        <input id="sp-tc" name="tel_codigo" inputmode="numeric" maxlength="11" placeholder="9XXXXXXXX" value="${e(a.tel_codigo || '')}">
        <p class="note" style="margin:4px 0 0">Cuando una clienta pide que recoja otra persona o cambiar su agencia, el bot le pide los datos y pide el cambio a Shalom. Shalom manda un código a este celular: lo escribes en el chat con 🛠️ y listo.</p></div>
      <div><button class="send" type="submit">Guardar</button></div>
    </form></div>`;
}

function bindAjustes(body, companyId) {
  const f = body.querySelector('#spa');
  if (!f) return;
  const cd = f.querySelector('#sp-cd');
  cd.onchange = () => (f.querySelector('#sp-cl').style.display = cd.checked ? 'grid' : 'none');
  const buscar = async () => {
    const q = f.querySelector('#sp-oq').value.trim();
    if (q.length < 3) return H.toast('Escribe al menos 3 letras');
    const r = await H.api('GET', `/shalom/agencias?q=${encodeURIComponent(q)}`).catch((er) => (H.toast(er.message), null));
    const l = f.querySelector('#sp-ol');
    l.innerHTML = (r?.agencias || []).slice(0, 8).map((a) => `<button type="button" class="ghost" style="text-align:left" data-org="${e(a.ext_id)}">📍 <b>${e(a.name)}</b> · ${e(a.dist || '')}, ${e(a.dep || '')}<br><small>${e(a.address || '')}</small></button>`).join('') || '<span class="note">No encontré agencias con eso.</span>';
  };
  f.querySelector('#sp-ob').onclick = buscar;
  f.querySelector('#sp-oq').onkeydown = (ev) => ev.key === 'Enter' && (ev.preventDefault(), buscar());
  f.querySelector('#sp-ol').onclick = async (ev) => {
    const b = ev.target.closest('[data-org]');
    if (!b) return;
    try {
      AJ.ajustes = (await H.api('PUT', `/companies/${companyId}/shalom-pro/ajustes`, { origen: b.dataset.org })).ajustes;
      f.querySelector('#sp-or').innerHTML = `Elegida: <b>${e(AJ.ajustes.origen.name)}</b>`;
      f.querySelector('#sp-ol').innerHTML = '';
      H.toast('Agencia de origen guardada ✅');
    } catch (er) {
      H.toast(er.message);
    }
  };
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const b = { contenido: f.contenido.value, declaracion: f.declaracion.value, claves: cd.checked ? { lmv: f.lmv.value.trim(), mjs: f.mjs.value.trim() } : null, tel_codigo: f.tel_codigo.value.trim() };
    try {
      AJ.ajustes = (await H.api('PUT', `/companies/${companyId}/shalom-pro/ajustes`, b)).ajustes;
      H.toast('Guardado ✅');
    } catch (er) {
      H.toast(er.message, 6000);
    }
  };
}
