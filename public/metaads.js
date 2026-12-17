// 📣 Gasto de Meta Ads automático (Reportes → Publicidad y ganancia, solo el dueño de la empresa)
let H;
const e = (s) => H.esc(s);
const soles = (n) => `S/${Number(n || 0).toLocaleString('es-PE', { maximumFractionDigits: 2 })}`;
const hora = (t) => (t ? new Date(t).toLocaleString('es-PE', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '');
let abierto = false;

export async function metaAdsCard(ctx, el, onCambio) {
  H = ctx;
  const co = H.store()?.company_id;
  if (!el || !co) return;
  let d;
  try { d = await H.api('GET', `/companies/${co}/meta-ads`); } catch { el.innerHTML = ''; return; }
  draw(el, co, d, onCambio);
}

function pasosHtml() {
  return `<ol class="mapasos">
    <li>Abre <a href="https://business.facebook.com/latest/settings/system_users" target="_blank" rel="noopener"><b>Configuración del negocio → Usuarios del sistema</b></a> del portafolio donde están tus cuentas publicitarias.</li>
    <li>Toca tu usuario del sistema (o crea uno con «Agregar»). En <b>Asignar activos → Cuentas publicitarias</b> marca todas tus cuentas con permiso <b>Ver rendimiento</b>.</li>
    <li>Toca <b>Generar token</b>, elige la app <b>Control Total</b>, marca el permiso <b>ads_read</b> y en vencimiento elige <b>Nunca</b>.</li>
    <li>Copia el token y pégalo aquí abajo. Si tienes otro portafolio, repite con ese y pégalo también.</li>
  </ol>
  <p class="note">Solo lectura: con este permiso el sistema ve cuánto gastaste, pero no puede crear, cambiar ni pagar anuncios.</p>`;
}

function draw(el, co, d, onCambio) {
  const sin = d.sin_tienda || [];
  el.innerHTML = `
  <section class="rcard rwide" id="ma-card">
    <div class="rch"><h3>📣 Gasto de Meta automático</h3>
      ${d.conectado ? `<span class="chip ok">Conectado · ${d.cuentas.filter((a) => !a.off).length} cuentas</span>` : '<span class="chip">Sin conectar</span>'}</div>
    ${d.conectado ? `
      <p class="rsub">Cada noche a las <b>7:40 p. m.</b> (y otra vez pasada la medianoche para cerrar el día) leo el gasto de tus campañas y lo pongo en la tienda cuyo producto va en el nombre de la campaña.
      ${d.last ? `Última lectura: <b>${hora(d.last)}</b> · ${d.campanas} campañas con gasto.` : ''}</p>
      ${d.error ? `<div class="infobox warn">⚠️ ${e(d.error)}</div>` : ''}
      ${sin.length ? `<div class="infobox warn"><b>${sin.length} campañas no coinciden con ninguna tienda</b> (su gasto no se cuenta):<ul class="masin">${sin.slice(0, 12).map((x) => `<li>${e(x.campana)} · ${e(x.cuenta)} · ${x.moneda === 'USD' ? 'US$' : 'S/'}${x.gasto} · ${e(x.day)}</li>`).join('')}</ul>Pon en su nombre la palabra del producto o agrega la palabra a la tienda abajo.</div>` : ''}
      <div class="row" style="gap:8px;flex-wrap:wrap;margin:6px 0">
        <button class="send" id="ma-sync">Leer ahora (ayer y hoy)</button>
        <button class="ghost" id="ma-sync7">Leer los últimos 7 días</button>
        <button class="ghost" id="ma-more">${abierto ? 'Ocultar ajustes' : 'Ajustes: tiendas, cuentas y tokens'}</button>
      </div>
      <div id="ma-adj" ${abierto ? '' : 'hidden'}>
        <h4 style="margin:12px 0 4px">Palabra de cada tienda</h4>
        <p class="note">Una campaña va a la tienda cuya palabra esté en su nombre («TESTEO SHORT 16 dic» → la tienda con «short»). Puedes poner varias separadas por coma. Vacío = esa tienda no recibe gasto automático.</p>
        <table class="matab"><tbody>${d.tiendas.map((t) => `<tr><td><b>${e(t.name)}</b><br><span class="note">${e(t.producto || 'sin producto')}</span></td>
          <td><input data-pal="${t.id}" value="${e(t.palabras)}" placeholder="ej. sirena"></td></tr>`).join('')}</tbody></table>
        <h4 style="margin:12px 0 4px">Cuentas publicitarias</h4>
        ${d.cuentas.map((a) => `<label class="macta"><input type="checkbox" data-cta="${e(a.id)}" ${a.off ? '' : 'checked'}> ${e(a.name)} <span class="note">· ${e(a.portafolio || '')} · ${e(a.currency)}${a.activa ? '' : ' · desactivada'}</span></label>`).join('')}
        <div><button class="send" id="ma-save" style="margin-top:8px">Guardar ajustes</button></div>
        <h4 style="margin:14px 0 4px">Portafolios conectados</h4>
        ${d.tokens.map((t) => `<div class="macta">🔑 ${e(t.nombre)} <span class="note">· token ${e(t.hint)}</span> <button class="ghost" data-quitar="${e(t.id)}">Quitar</button></div>`).join('')}
        <details style="margin-top:8px"><summary>Agregar otro portafolio</summary>${pasosHtml()}
          <div class="row" style="gap:8px"><input id="ma-token" type="password" placeholder="Pega aquí el token" autocomplete="off" style="flex:1"><button class="send" id="ma-add">Conectar</button></div></details>
      </div>` : `
      <p class="rsub">Deja de anotar el gasto a mano: conecta tus cuentas publicitarias una sola vez y cada noche a las 7:40 p. m. leo el gasto de cada campaña y lo pongo en su tienda según el producto que va en el nombre de la campaña.</p>
      ${pasosHtml()}
      <div class="row" style="gap:8px"><input id="ma-token" type="password" placeholder="Pega aquí el token" autocomplete="off" style="flex:1"><button class="send" id="ma-add">Conectar</button></div>`}
    <div class="err" id="ma-err" hidden></div>
  </section>`;
  const err = (m) => { const x = el.querySelector('#ma-err'); x.textContent = m; x.hidden = !m; };
  const redraw = (info) => draw(el, co, info, onCambio);
  el.querySelector('#ma-add')?.addEventListener('click', async (ev) => {
    const tk = el.querySelector('#ma-token').value.trim();
    if (!tk) return err('Pega primero el token.');
    ev.target.disabled = true;
    ev.target.textContent = 'Conectando…';
    try {
      const r = await H.api('POST', `/companies/${co}/meta-ads/token`, { token: tk });
      H.toast(`✅ Conectado: ${r.nombre} · ${r.cuentas} cuentas`);
      redraw(r.info);
      onCambio?.();
    } catch (x) {
      err(x.message);
      ev.target.disabled = false;
      ev.target.textContent = 'Conectar';
    }
  });
  const sync = async (btn, dias) => {
    btn.disabled = true;
    btn.textContent = 'Leyendo…';
    try {
      const r = await H.api('POST', `/companies/${co}/meta-ads/sync`, { dias });
      H.toast(r.error ? `⚠️ ${r.error}` : `Listo: ${r.campanas} campañas leídas`);
      redraw(r.info);
      onCambio?.();
    } catch (x) { err(x.message); btn.disabled = false; }
  };
  el.querySelector('#ma-sync')?.addEventListener('click', (ev) => sync(ev.target, 2));
  el.querySelector('#ma-sync7')?.addEventListener('click', (ev) => sync(ev.target, 7));
  el.querySelector('#ma-more')?.addEventListener('click', () => { abierto = !abierto; redraw(d); });
  el.querySelector('#ma-save')?.addEventListener('click', async () => {
    const palabras = {}, cuentas = {};
    el.querySelectorAll('[data-pal]').forEach((i) => { palabras[i.dataset.pal] = i.value; });
    el.querySelectorAll('[data-cta]').forEach((i) => { cuentas[i.dataset.cta] = i.checked; });
    try {
      const r = await H.api('PATCH', `/companies/${co}/meta-ads`, { palabras, cuentas });
      H.toast('Guardado. Toca «Leer ahora» para aplicarlo.');
      redraw(r.info);
    } catch (x) { err(x.message); }
  });
  el.querySelectorAll('[data-quitar]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('¿Quitar este portafolio? Su gasto ya anotado se queda.')) return;
    const r = await H.api('DELETE', `/companies/${co}/meta-ads/token/${encodeURIComponent(b.dataset.quitar)}`);
    redraw(r.info);
  }));
}
