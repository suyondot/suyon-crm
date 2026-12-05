// Planes de alumnos: «Mi plan» (dueño), pantalla de plan vencido y Panel Suyon (administrador)
let H;
export function initPanel(ctx) {
  H = ctx;
}
const e = (s) => H.esc(s);
const money = (n) => `S/${(Math.round((Number(n) || 0) * 100) / 100).toLocaleString('es-PE')}`;
const day = (t) => (t ? new Date(t).toLocaleDateString('es-PE', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const STATE = {
  free: ['Sin cobro', 't-mute'],
  trial: ['Prueba gratis', 't-info'],
  active: ['Pagado', 't-ok'],
  grace: ['Venció, en gracia', 't-warn'],
  trial_over: ['Prueba terminada', 't-bad'],
  expired: ['Vencido', 't-bad'],
  blocked: ['Bloqueado', 't-bad'],
};
const pill = (st) => `<span class="opill ${(STATE[st] || STATE.free)[1]}">${(STATE[st] || STATE.free)[0]}</span>`;

const per = (m) => (m === 1 ? '1 mes' : `${m} meses`);
function priceBox(p) {
  const opts = p.options || [];
  return `<table class="ptable plprice"><tbody>${p.price.lines.map((l) => `<tr><td>${e(l.label)}</td><td class="r mono">${money(l.amount)}</td></tr>`).join('')}
    <tr class="pltot"><td><b>Total al mes</b> (pagando mes a mes)</td><td class="r mono"><b>${money(p.price.monthly)}</b></td></tr></tbody></table>
    ${opts.length > 1 ? `<h4 style="margin:14px 0 6px">Paga varios meses y ahorra</h4><table class="ptable plprice"><thead><tr><th>Pagas</th><th class="r">Al mes</th><th class="r">Total</th><th class="r">Ahorras</th></tr></thead><tbody>
      ${opts.map((o) => `<tr><td>${per(o.months)}</td><td class="r mono">${money(o.monthly)}</td><td class="r mono"><b>${money(o.total)}</b></td><td class="r mono">${o.saving > 0 ? money(o.saving) : '—'}</td></tr>`).join('')}</tbody></table>` : ''}`;
}

function payBox(p) {
  const wa = p.contact ? `https://wa.me/${String(p.contact).replace(/\D/g, '')}?text=${encodeURIComponent('Hola, ya pagué mi plan de Control Total')}` : null;
  return `<div class="plpay"><h4>Cómo pagar</h4>
    ${p.pay_info ? `<p style="white-space:pre-line;margin:0">${e(p.pay_info)}</p>` : '<p class="note" style="margin:0">El administrador todavía no puso los datos de pago. Escríbele para renovar.</p>'}
    ${wa ? `<a class="send" href="${e(wa)}" target="_blank" rel="noopener" style="margin-top:10px;display:inline-flex">Ya pagué, avisar por WhatsApp</a>` : ''}
    <p class="note" style="margin:8px 0 0">Pronto: pagar con tarjeta aquí mismo y que se renueve solo cada mes.</p></div>`;
}

function stateText(p) {
  if (p.state === 'free') return 'Tu empresa no tiene cobro.';
  if (p.state === 'trial') return `Estás en la prueba gratis: te quedan <b>${p.days_left} ${p.days_left === 1 ? 'día' : 'días'}</b> (hasta el ${day(p.until)}).`;
  if (p.state === 'active') return `Plan pagado hasta el <b>${day(p.until)}</b> (${p.days_left} ${p.days_left === 1 ? 'día' : 'días'}).`;
  if (p.state === 'grace') return `Tu plan venció el ${day(p.until)}. Todavía puedes entrar unos días: renueva para no perder el acceso.`;
  if (p.state === 'trial_over') return 'Tu prueba gratis terminó. Tus chats y pedidos siguen guardados: renueva para seguir usando Control Total.';
  if (p.state === 'blocked') return 'El acceso de tu empresa está pausado. Escribe al administrador.';
  return `Tu plan venció el ${day(p.until)}. Tus chats y pedidos siguen guardados: renueva para seguir.`;
}

// IA del alumno: conecta su propia cuenta de Anthropic (paga su IA allá; nunca usa el saldo de Jordan).
// La misma tarjeta sale en el asistente de inicio, en Bot Suyon AI → IA Suyon y en Mi plan.
// Una clave para todas las tiendas de la empresa, pero el gasto se ve tienda por tienda
function porTienda(list, usd) {
  if (!list || !list.length) return '';
  return `<div class="iatiendas"><span class="note">Gasto por tienda (30 días) · todas usan esta misma clave</span>
    ${list.map((t) => `<div class="iatrow"><span>${e(t.name)}</span><b>${usd(t.usd_30)}</b><small class="note">${t.respuestas_30} resp.</small></div>`).join('')}</div>`;
}

export function iaConnectCard(ia, { titulo = '🔌 Conecta tu IA' } = {}) {
  if (!ia) return '';
  const usd = (n) => `US$${Number(n || 0).toFixed(2)}`;
  if (ia.conectada) {
    return `<div class="card iacard" data-ia-card><h3>🤖 Tu IA está conectada ✅</h3>
      <p class="sub" style="margin:0 0 8px">Tu bot responde con Claude, de Anthropic, usando tu propia cuenta. Lo que gasta se descuenta de tu saldo en Anthropic, no de Control Total.</p>
      <div class="iarow"><div><span class="note">Clave</span><b class="mono" style="font-size:14px">${e(ia.hint || '')}</b></div>
        <div><span class="note">Gastado en 30 días (aprox.)</span><b>${usd(ia.usd_30)}</b><small class="note">${ia.respuestas_30} respuestas de la IA</small></div></div>
      ${porTienda(ia.tiendas, usd)}
      <p class="note" style="margin:10px 0 6px">Tu saldo real lo ves en <a href="https://console.anthropic.com/settings/billing" target="_blank" rel="noopener">console.anthropic.com → Billing</a>. Si se acaba, tu bot pasa los chats a tu asesora y te avisamos en Avisos.</p>
      <details><summary class="note" style="cursor:pointer">Cambiar o quitar la clave</summary>
        <form data-ia-form class="iaform" style="margin-top:8px"><input name="key" type="password" autocomplete="off" spellcheck="false" placeholder="Pega tu clave nueva (sk-ant-…)" class="mono"><button class="send" type="submit">Cambiar clave</button></form>
        <button type="button" class="link" data-ia-off style="color:var(--bad);margin-top:6px">Desconectar mi IA</button>
      </details>
      <div class="err" data-ia-err hidden></div></div>`;
  }
  return `<div class="card iacard low" data-ia-card><h3>${e(titulo)}</h3>
    <p class="sub" style="margin:0 0 10px">Para que tu bot responda solo y cierre ventas necesita la IA <b>Claude</b>, de <b>Anthropic</b>. La pagas con tu propia cuenta: tú recargas tu saldo allá y <b>solo se gasta cuando tu bot responde</b> a tus clientas. Control Total no te cobra nada por la IA.</p>
    <ol class="iasteps">
      <li><b>Crea tu cuenta</b> en <a href="https://console.anthropic.com" target="_blank" rel="noopener">console.anthropic.com</a> (con tu correo; es gratis).</li>
      <li><b>Recarga tu saldo:</b> entra a <a href="https://console.anthropic.com/settings/billing" target="_blank" rel="noopener">Settings → Billing</a>, agrega tu tarjeta y compra <b>US$5</b> de crédito para empezar (Anthropic suma el 18 % de IGV: pagas US$5.90). Te recomendamos dejar apagada la recarga automática.</li>
      <li><b>Crea tu clave:</b> entra a <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noopener">Settings → API Keys</a>, toca <b>«Create Key»</b>, ponle de nombre «Control Total» y copia la clave (empieza con <span class="mono">sk-ant-</span>). Solo se ve una vez.</li>
      <li><b>Pégala aquí</b> y toca «Conectar». Probamos que funcione y la guardamos cifrada: nadie más la ve.</li>
    </ol>
    <form data-ia-form class="iaform"><input name="key" type="password" autocomplete="off" spellcheck="false" placeholder="sk-ant-api03-…" class="mono"><button class="send" type="submit">Conectar</button></form>
    <div class="err" data-ia-err hidden></div>
    <p class="note" style="margin:10px 0 0">💡 ¿Cuánto gasta? Cada respuesta de tu bot cuesta más o menos medio centavo de dólar: con US$5 tu bot responde unas 1,000 veces o más (depende de lo largo que sea tu prompt). Sin IA conectada, tu bot igual manda tus mensajes fijos (precios, fotos, seguimientos), pero cuando la clienta pregunta algo el chat pasa a tu asesora.</p>
  </div>`;
}

// Activa los botones de la tarjeta. onChange(ia) se llama cuando se conecta o desconecta.
export function bindIaConnect(root, companyId, onChange) {
  const card = root.querySelector('[data-ia-card]');
  if (!card) return;
  const err = card.querySelector('[data-ia-err]');
  const show = (m) => {
    err.textContent = m || '';
    err.hidden = !m;
  };
  const f = card.querySelector('[data-ia-form]');
  if (f) {
    f.onsubmit = async (ev) => {
      ev.preventDefault();
      show('');
      const key = f.key.value.trim();
      if (!key) return show('Pega tu clave de Anthropic.');
      const btn = f.querySelector('button');
      btn.disabled = true;
      btn.textContent = 'Probando…';
      try {
        const r = await H.api('PUT', `/companies/${companyId}/ia`, { key });
        f.key.value = '';
        H.toast('✅ Tu IA quedó conectada');
        H.onIa?.(companyId, r.ia);
        onChange?.(r.ia);
      } catch (er) {
        show(er.message);
        btn.disabled = false;
        btn.textContent = 'Conectar';
      }
    };
  }
  const off = card.querySelector('[data-ia-off]');
  if (off) {
    off.onclick = async () => {
      if (!confirm('¿Desconectar tu IA? Tu bot dejará de responder preguntas y los chats pasarán a tu asesora.')) return;
      try {
        const r = await H.api('DELETE', `/companies/${companyId}/ia`);
        H.onIa?.(companyId, r.ia);
        onChange?.(r.ia);
      } catch (er) {
        show(er.message);
      }
    };
  }
}

// Configuración → Mi plan (dueño)
export async function renderMiPlan(body, companyId) {
  body.innerHTML = '<div class="empty" style="padding:40px"><span class="spin"></span></div>';
  let r;
  try {
    r = await H.api('GET', `/companies/${companyId}/plan`);
  } catch (er) {
    body.innerHTML = `<div class="err">${e(er.message)}</div>`;
    return;
  }
  const p = r.plan;
  body.innerHTML = `<div class="ph"><div><h2>Mi plan</h2><p>${stateText(p)}</p></div><span class="grow"></span>${pill(p.state)}</div>
    <div class="grid" style="gap:14px">
      <div class="card"><h3>Lo que pagas al mes</h3><p class="sub">Tienes ${p.usage.numbers} ${p.usage.numbers === 1 ? 'número' : 'números'} de WhatsApp y ${p.usage.users} ${p.usage.users === 1 ? 'trabajadora' : 'trabajadoras'} (sin contar al dueño).</p>${priceBox(p)}
        <p class="note" style="margin:8px 0 0">Los mensajes que cobra Meta se pagan aparte, con tu tarjeta en tu cuenta de Meta.${r.ia ? ' La IA se paga aparte en tu cuenta de Anthropic.' : ''}</p></div>
      <div id="mp-ia">${iaConnectCard(r.ia)}</div>
      ${p.state !== 'free' ? `<div class="card">${payBox(p)}</div>` : ''}
      ${r.pagos.length ? `<div class="card"><h3>Pagos</h3><table class="ptable"><thead><tr><th>Fecha</th><th>Meses</th><th>Medio</th><th class="r">Monto</th><th>Cubre hasta</th></tr></thead><tbody>${r.pagos.map((x) => `<tr><td>${day(x.created_at)}</td><td>${x.months}</td><td>${e(x.method || '')}</td><td class="r mono">${money(x.amount, x.currency)}</td><td>${day(x.paid_to)}</td></tr>`).join('')}</tbody></table></div>` : ''}
    </div>`;  const iaBox = body.querySelector('#mp-ia');
  const redraw = (ia) => {
    iaBox.innerHTML = iaConnectCard(ia);
    bindIaConnect(iaBox, companyId, redraw);
  };
  bindIaConnect(iaBox, companyId, redraw);
}

// Pantalla cuando la prueba o el plan terminó
export async function renderPaywall(content, company) {
  content.innerHTML = `<div class="page"><div class="paywall card"><span class="spin"></span></div></div>`;
  const box = content.querySelector('.paywall');
  if (company.role !== 'dueno') {
    box.innerHTML = `<h2>El plan de ${e(company.name)} terminó</h2><p>${stateText(company.plan)}</p><p class="note">Avísale al dueño de la tienda para que lo renueve. Tus chats siguen guardados.</p>`;
    return;
  }
  try {
    const r = await H.api('GET', `/companies/${company.id}/plan`);
    const p = r.plan;
    box.innerHTML = `<h2>${p.state === 'trial_over' ? 'Tu prueba gratis terminó' : 'Tu plan venció'}</h2><p>${stateText(p)}</p>${priceBox(p)}${payBox(p)}`;
  } catch (er) {
    box.innerHTML = `<div class="err">${e(er.message)}</div>`;
  }
}

/* =================== Panel Suyon (solo administrador) =================== */
const PN = { data: null, q: '', f: '', tab: 'empresas', demos: null, df: 'proximas' };

export async function renderPanel(content) {
  content.innerHTML = '<div class="page pnl"><div class="empty" style="padding:40px"><span class="spin"></span></div></div>';
  try {
    [PN.data, PN.demos] = await Promise.all([H.api('GET', '/admin/empresas'), H.api('GET', '/admin/demos')]);
  } catch (er) {
    content.innerHTML = `<div class="page"><div class="err">${e(er.message)}</div></div>`;
    return;
  }
  draw(content);
}

const tabs = () => `<div class="seg pntabs" role="tablist">${[['empresas', 'Empresas'], ['demos', `Demos${PN.demos?.nuevas ? ` <span class="pnbadge">${PN.demos.nuevas}</span>` : ''}`], ['horarios', 'Horarios de demo'], ['billetera', 'Billetera IA'], ['pagina', 'Página pública'], ['refs', 'Referencias'], ['shalom', 'Shalom']].map(([k, l]) => `<button data-ptab="${k}" aria-pressed="${PN.tab === k}">${l}</button>`).join('')}</div>`;

function draw(content) {
  if (PN.tab === 'demos') return drawDemos(content);
  if (PN.tab === 'horarios') return drawHorarios(content);
  if (PN.tab === 'pagina') return drawPagina(content);
  if (PN.tab === 'shalom') return drawShalom(content);
  if (PN.tab === 'refs') return drawRefs(content);
  if (PN.tab === 'billetera') return drawBilletera(content);
  const d = PN.data;
  const p = d.plan;
  const rs = d.resumen;
  const q = PN.q.toLowerCase();
  const list = d.empresas.filter((x) => (!PN.f || (PN.f === 'vencidas' ? x.blocked : PN.f === 'pagando' ? ['active', 'grace'].includes(x.state) : x.state === PN.f)) && (!q || `${x.name} ${x.owner_email || ''} ${x.owner_name || ''}`.toLowerCase().includes(q)));
  const regUrl = `${location.origin}/registro`;
  content.innerHTML = `<div class="page pnl">
    <div class="ph"><div><h2>Panel Suyon</h2><p>Tus alumnos: quién está en prueba, quién pagó y cuánto entra al mes. Solo tú lo ves.</p></div></div>
    ${tabs()}
    <div class="clikpis">
      <div class="clikpi"><span>Ingreso mensual</span><b>${money(rs.mensual, p.currency)}</b><small>${rs.pagando} pagando</small></div>
      <div class="clikpi"><span>En prueba</span><b>${rs.prueba}</b><small>${p.trial_days} días gratis</small></div>
      <div class="clikpi"><span>Vencidas</span><b>${rs.vencidas}</b><small>para cobrar</small></div>
      <div class="clikpi"><span>Empresas</span><b>${rs.total}</b><small>${rs.gratis} sin cobro</small></div>
    </div>
    <div class="pedhead">
      <div class="seg" role="tablist">${[['', 'Todas'], ['trial', 'En prueba'], ['pagando', 'Pagando'], ['vencidas', 'Vencidas'], ['free', 'Sin cobro']].map(([k, l]) => `<button data-pf="${k}" aria-pressed="${PN.f === k}">${l}</button>`).join('')}</div>
      <div class="search pedq"><input id="pnq" type="search" placeholder="Buscar marca o correo…" value="${e(PN.q)}" aria-label="Buscar"></div>
    </div>
    <div class="plist"><table class="ptable"><thead><tr><th>Empresa</th><th>Estado</th><th>Hasta</th><th>Uso</th><th class="r">Al mes</th><th></th></tr></thead><tbody>
      ${list.map((x) => `<tr data-pe="${x.id}">
        <td><b>${e(x.name)}</b><small>${e(x.owner_name || '')} · ${e(x.owner_email || '')}${x.contact_phone ? ` · ${e(x.contact_phone)}` : ''}</small></td>
        <td>${pill(x.state)}</td>
        <td>${x.until ? `${day(x.until)}${x.days_left ? `<small>${x.days_left} días</small>` : ''}` : '—'}</td>
        <td>${x.numbers} ${x.numbers === 1 ? 'número' : 'números'} (${x.conectados} conectados)<small>${x.users} ${x.users === 1 ? 'trabajadora' : 'trabajadoras'}</small></td>
        <td class="r mono">${money(x.monthly)}${x.cobrado ? `<small>cobrado ${money(x.cobrado)}</small>` : ''}</td>
        <td class="r"><div class="pnacts">
          <button class="iconbtn sm" data-pa="pagado">Registrar pago</button>
          <details class="pnmore"><summary class="iconbtn sm">Más</summary><div class="pnmenu">
            <button data-pa="clave">Olvidó su contraseña</button>
            <button data-pa="dias">Dar días extra</button>
            <button data-pa="prueba">Reiniciar prueba</button>
            <button data-pa="gratis">Sin cobro</button>
            <button data-pa="bloquear">Pausar acceso</button>
          </div></details></div></td></tr>`).join('') || '<tr><td colspan="6" class="note" style="padding:30px;text-align:center">Nadie con ese filtro.</td></tr>'}
    </tbody></table></div>
    <form class="card" id="pnplan"><h3>Precios y registro</h3>
      <p class="sub">Enlace para que tus alumnos se registren solos: <span class="mono">${e(regUrl)}</span> <button type="button" class="iconbtn sm" data-copy="${e(regUrl)}">Copiar</button></p>
      <div class="fields3">
        <div class="field"><label>Plan base al mes (S/)</label><input name="base" type="number" step="0.5" min="0" value="${p.base}"></div>
        <div class="field"><label>Cada número extra al mes (S/)</label><input name="per_number" type="number" step="0.5" min="0" value="${p.per_number}"></div>
        <div class="field"><label>Cada trabajadora extra al mes (S/)</label><input name="per_user" type="number" step="0.5" min="0" value="${p.per_user}"></div>
        <div class="field"><label>Pack desde cuántos extras</label><input name="pack_min" type="number" min="2" max="50" value="${p.pack_min || 2}"></div>
        <div class="field"><label>Días de prueba gratis</label><input name="trial_days" type="number" min="0" max="90" value="${p.trial_days}"></div>
        <div class="field"><label>Días de gracia al vencer</label><input name="grace_days" type="number" min="0" max="30" value="${p.grace_days}"></div>
        <div class="field"><label>Tu WhatsApp para avisar el pago</label><input name="contact" value="${e(p.contact || '')}" placeholder="51999888777" inputmode="tel"></div>
        <div class="field"><label>Titular (sale en la página de planes)</label><input name="legal_name" value="${e(p.legal_name || '')}" placeholder="Tu nombre o razón social"></div>
        <div class="field"><label>RUC</label><input name="ruc" value="${e(p.ruc || '')}" inputmode="numeric" maxlength="11"></div>
      </div>
      <div class="field"><label>Rebajas por pagar varios meses (soles menos, por mes)</label>
        <table class="ptable pnper"><thead><tr><th>Paga</th><th>Al plan base</th><th>A cada número extra suelto</th><th>A cada número extra en pack</th><th>A cada trabajadora extra</th><th class="r">Ejemplo: base + 1 número + 1 trabajadora</th></tr></thead><tbody>
        ${p.periods.map((x) => `<tr data-per="${x.months}"><td><b>${per(x.months)}</b></td>
          <td><input type="number" step="0.5" min="0" data-k="base_off" value="${x.base_off}" aria-label="Rebaja al plan base, ${per(x.months)}"></td>
          <td><input type="number" step="0.5" min="0" data-k="extra_off" value="${x.extra_off}" aria-label="Rebaja a cada extra suelto, ${per(x.months)}"></td>
          <td><input type="number" step="0.5" min="0" data-k="pack_off" value="${x.pack_off}" aria-label="Rebaja a cada número extra en pack, ${per(x.months)}"></td>
          <td><input type="number" step="0.5" min="0" data-k="user_off" value="${x.user_off || 0}" aria-label="Rebaja a cada trabajadora extra, ${per(x.months)}"></td>
          <td class="r mono">${money(p.base - x.base_off + (p.per_number - x.pack_off) + (p.per_user - (x.user_off || 0)))}/mes</td></tr>`).join('')}
        </tbody></table>
        <p class="note" style="margin:4px 0 0">Ejemplo: en «12 meses», plan base ${money(p.base)} − ${money(p.periods[3]?.base_off || 0)} = ${money(p.base - (p.periods[3]?.base_off || 0))} al mes. Pack = cuando lleva ${p.pack_min || 2} o más extras (números + trabajadoras).</p></div>
      <p class="note" style="margin:0">Página pública de precios y condiciones (la que revisa Culqi): <a href="/planes" target="_blank" rel="noopener">${e(location.origin)}/planes</a></p>
      <div class="field"><label>Cómo te pagan (lo ven tus alumnos al renovar)</label><textarea name="pay_info" rows="3" class="notesbox" placeholder="Ej: Yape al 9xx xxx xxx a nombre de … y manda la captura por WhatsApp">${e(p.pay_info || '')}</textarea></div>
      <label class="check"><input type="checkbox" name="signup_open" ${p.signup_open ? 'checked' : ''}> Registro abierto (cualquiera puede crear su cuenta con prueba gratis)</label>
      <div class="err" hidden></div><div><button class="send" type="submit">Guardar</button></div></form>
  </div>`;
  const root = content.querySelector('.pnl');
  root.querySelector('#pnq').oninput = (ev) => {
    PN.q = ev.target.value;
    clearTimeout(PN.t);
    PN.t = setTimeout(() => {
      draw(content);
      const i = content.querySelector('#pnq');
      i.focus();
      i.setSelectionRange(i.value.length, i.value.length);
    }, 250);
  };
  root.onclick = async (ev) => {
    if (tabClick(ev, content)) return;
    const f = ev.target.closest('[data-pf]');
    if (f) {
      PN.f = f.dataset.pf;
      return draw(content);
    }
    const a = ev.target.closest('[data-pa]');
    if (!a) return;
    const id = Number(a.closest('[data-pe]').dataset.pe);
    const co = PN.data.empresas.find((x) => x.id === id);
    const act = a.dataset.pa;
    const payload = { action: act };
    if (act === 'pagado') {
      const opts = co.options || [{ months: 1, total: co.monthly }];
      const m = prompt(`¿Cuántos meses pagó ${co.name}? Escribe 1, 3, 6 o 12.\n\n${opts.map((o) => `${per(o.months)}: ${money(o.total)}`).join('\n')}`, '1');
      if (m === null) return;
      const o = opts.find((x) => x.months === Number(m));
      if (!o) return H.toast('Escribe 1, 3, 6 o 12.', 4000);
      const amt = prompt(`¿Cuánto pagó ${co.name} por ${per(o.months)}? (precio: ${money(o.total)})`, String(o.total));
      if (amt === null) return;
      Object.assign(payload, { months: o.months, amount: Number(amt) || 0, method: 'yape' });
    } else if (act === 'dias') {
      const d = prompt(`¿Cuántos días extra le das a ${co.name}?`, '7');
      if (!d) return;
      payload.days = Number(d);
    } else if (act === 'bloquear' && !confirm(`¿Pausar el acceso de ${co.name}? Sus datos no se borran.`)) return;
    if (act === 'clave') {
      try {
        const r = await H.api('POST', `/admin/empresas/${id}`, payload);
        const msg = `Hola ${r.name || ''}, este es tu enlace para poner una contraseña nueva en Control Total (vale 2 días, úsalo una sola vez): ${r.link}`;
        try { await navigator.clipboard.writeText(msg); } catch {}
        const ph = String(r.phone || '').replace(/\D/g, '');
        if (ph && confirm(`Enlace listo para ${r.email} (ya está copiado).\n\n¿Abrir WhatsApp para mandárselo a +${ph}?`)) window.open(`https://wa.me/${ph}?text=${encodeURIComponent(msg)}`, '_blank', 'noopener');
        else if (!ph) prompt(`Enlace para ${r.email}. Cópialo y mándaselo por WhatsApp:`, r.link);
      } catch (er) {
        H.toast(er.message, 5000);
      }
      return;
    }
    try {
      await H.api('POST', `/admin/empresas/${id}`, payload);
      H.toast('Listo');
      PN.data = await H.api('GET', '/admin/empresas');
      draw(content);
    } catch (er) {
      H.toast(er.message, 5000);
    }
  };
  const form = root.querySelector('#pnplan');
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const d = Object.fromEntries(new FormData(form));
    d.signup_open = !!d.signup_open;
    d.periods = [...form.querySelectorAll('[data-per]')].map((tr) => ({ months: Number(tr.dataset.per), ...Object.fromEntries([...tr.querySelectorAll('input')].map((i) => [i.dataset.k, Number(i.value) || 0])) }));
    try {
      PN.data.plan = (await H.api('PATCH', '/admin/plan', d)).plan;
      PN.data = await H.api('GET', '/admin/empresas');
      H.toast('Guardado');
      draw(content);
    } catch (er) {
      const x = form.querySelector('.err');
      x.textContent = er.message;
      x.hidden = false;
    }
  };
}

function tabClick(ev, content) {
  const t = ev.target.closest('[data-ptab]');
  if (!t) return false;
  PN.tab = t.dataset.ptab;
  draw(content);
  return true;
}

/* ---------- Demos agendadas ---------- */
const DST = {
  nueva: ['Nueva', 't-info'],
  confirmada: ['Confirmada', 't-ok'],
  hecha: ['Hecha', 't-mute'],
  no_vino: ['No vino', 't-warn'],
  cancelada: ['Cancelada', 't-bad'],
};
const dpill = (st) => `<span class="opill ${(DST[st] || DST.nueva)[1]}">${(DST[st] || DST.nueva)[0]}</span>`;

function waConfirm(d) {
  const msg = `Hola ${d.name.split(' ')[0]} 👋 Soy Jordan de Control Total. Te confirmo tu demo el ${d.dia} a las ${d.hora}. ${PN.demos.agenda.where || ''} ¿Te queda bien?`;
  return `https://wa.me/${d.phone}?text=${encodeURIComponent(msg)}`;
}

function drawDemos(content) {
  const t = Date.now();
  const all = PN.demos.demos;
  const list = PN.df === 'proximas' ? all.filter((d) => d.starts_at + d.dur_min * 6e4 > t && d.status !== 'cancelada') : all.filter((d) => !(d.starts_at + d.dur_min * 6e4 > t && d.status !== 'cancelada')).reverse();
  const pub = `${location.origin}/inicio#demo`;
  let lastDay = '';
  content.innerHTML = `<div class="page pnl">
    <div class="ph"><div><h2>Panel Suyon</h2><p>Demos que la gente agenda desde tu página. Confírmalas por WhatsApp y pásalas a tu Google Calendar.</p></div></div>
    ${tabs()}
    <div class="pedhead">
      <div class="seg">${[['proximas', 'Próximas'], ['pasadas', 'Pasadas y canceladas']].map(([k, l]) => `<button data-df="${k}" aria-pressed="${PN.df === k}">${l}</button>`).join('')}</div>
      <span class="note">Enlace para agendar: <span class="mono">${e(pub)}</span> <button type="button" class="iconbtn sm" data-copy="${e(pub)}">Copiar</button></span>
    </div>
    <div class="demolist">${list.map((d) => {
      const head = d.dia !== lastDay ? `<h4 class="demoday">${e(d.dia)}</h4>` : '';
      lastDay = d.dia;
      return `${head}<div class="card demo" data-dm="${d.id}">
        <div class="demotime"><b>${e(d.hora)}</b><small>${d.dur_min} min</small></div>
        <div class="demoinfo"><b>${e(d.name)}</b>${d.brand ? ` · ${e(d.brand)}` : ''} ${dpill(d.status)}
          <small><a href="https://wa.me/${e(d.phone)}" target="_blank" rel="noopener">+${e(d.phone)}</a>${d.sells ? ` · Vende: ${e(d.sells)}` : ''}${d.volume ? ` · ${e(d.volume)} chats al día` : ''}</small>
          ${d.note ? `<small>«${e(d.note)}»</small>` : ''}</div>
        <div class="demoacts">
          <a class="iconbtn sm" href="${e(waConfirm(d))}" target="_blank" rel="noopener">Confirmar por WhatsApp</a>
          <a class="iconbtn sm" href="${e(d.gcal)}" target="_blank" rel="noopener">A mi Google Calendar</a>
          <details class="pnmore"><summary class="iconbtn sm">Estado</summary><div class="pnmenu">
            ${Object.entries(DST).map(([k, [l]]) => `<button data-ds="${k}">${l}</button>`).join('')}
          </div></details>
        </div></div>`;
    }).join('') || `<div class="card empty" style="padding:30px;text-align:center"><p class="note" style="margin:0">${PN.df === 'proximas' ? 'Todavía no hay demos agendadas. Comparte tu enlace para agendar.' : 'Nada por aquí.'}</p></div>`}</div>
  </div>`;
  const root = content.querySelector('.pnl');
  root.onclick = async (ev) => {
    if (tabClick(ev, content)) return;
    const f = ev.target.closest('[data-df]');
    if (f) {
      PN.df = f.dataset.df;
      return draw(content);
    }
    const s = ev.target.closest('[data-ds]');
    if (!s) return;
    const id = Number(s.closest('[data-dm]').dataset.dm);
    if (s.dataset.ds === 'cancelada' && !confirm('¿Cancelar esta demo? El horario vuelve a quedar libre.')) return;
    try {
      await H.api('PATCH', `/admin/demos/${id}`, { status: s.dataset.ds });
      PN.demos = await H.api('GET', '/admin/demos');
      H.toast('Listo');
      draw(content);
    } catch (er) {
      H.toast(er.message, 5000);
    }
  };
}

/* ---------- Horarios en que das demos ---------- */
const DIAS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
function drawHorarios(content) {
  const a = PN.demos.agenda;
  content.innerHTML = `<div class="page pnl">
    <div class="ph"><div><h2>Panel Suyon</h2><p>Elige los días y horas en que puedes dar demos. La página solo muestra esos horarios y nunca dos demos a la vez.</p></div></div>
    ${tabs()}
    <form class="card" id="pnag"><h3>Horarios de demo</h3>
      <label class="check"><input type="checkbox" name="on" ${a.on ? 'checked' : ''}> Recibir demos desde la página</label>
      <div class="field"><label>Días</label><div class="pndays">${DIAS.map((l, i) => `<label class="pnday"><input type="checkbox" name="d${i}" ${a.days.includes(i) ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div></div>
      <div class="fields3">
        <div class="field"><label>Desde</label><input name="from" type="time" value="${e(a.from)}" step="900"></div>
        <div class="field"><label>Hasta</label><input name="to" type="time" value="${e(a.to)}" step="900"></div>
        <div class="field"><label>Duración de cada demo (min)</label><input name="dur_min" type="number" min="15" max="120" step="5" value="${a.dur_min}"></div>
        <div class="field"><label>Pausa desde (vacío = sin pausa)</label><input name="pausa_from" type="time" value="${e(a.pausa_from || '')}" step="900"></div>
        <div class="field"><label>Pausa hasta</label><input name="pausa_to" type="time" value="${e(a.pausa_to || '')}" step="900"></div>
        <div class="field"><label>Cada cuánto empieza una (min)</label><input name="slot_min" type="number" min="15" max="120" step="5" value="${a.slot_min}"></div>
        <div class="field"><label>Anticipación mínima (horas)</label><input name="min_hours" type="number" min="0" max="72" value="${a.min_hours}"></div>
        <div class="field"><label>Hasta cuántos días adelante</label><input name="max_days" type="number" min="1" max="60" value="${a.max_days}"></div>
      </div>
      <div class="field"><label>Días sin demos (feriados, viajes)</label><input name="off_dates" value="${e(a.off_dates || '')}" placeholder="2026-12-25, 2026-12-31"></div>
      <div class="field"><label>Dónde es la demo (lo ve la persona al agendar)</label><input name="where" value="${e(a.where || '')}" maxlength="300"></div>
      <p class="note" style="margin:0">Hora de Lima. Las demos nuevas salen en la pestaña Demos y con un número en «Panel Suyon».</p>
      <div class="err" hidden></div><div><button class="send" type="submit">Guardar</button></div></form>
  </div>`;
  const root = content.querySelector('.pnl');
  root.onclick = (ev) => tabClick(ev, content);
  const form = root.querySelector('#pnag');
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const d = Object.fromEntries(new FormData(form));
    const out = { on: !!d.on, days: DIAS.map((_, i) => (d[`d${i}`] ? i : -1)).filter((i) => i >= 0) };
    for (const k of ['from', 'to', 'pausa_from', 'pausa_to', 'dur_min', 'slot_min', 'min_hours', 'max_days', 'off_dates', 'where']) out[k] = d[k];
    try {
      PN.demos.agenda = (await H.api('PATCH', '/admin/agenda', out)).agenda;
      H.toast('Guardado');
      draw(content);
    } catch (er) {
      const x = form.querySelector('.err');
      x.textContent = er.message;
      x.hidden = false;
    }
  };
}

/* ---------- Página pública: video y testimonios ---------- */
async function drawPagina(content) {
  if (!PN.landing) {
    try {
      PN.landing = (await H.api('GET', '/admin/landing')).landing;
    } catch (er) {
      H.toast(er.message, 5000);
      return;
    }
  }
  const L = PN.landing;
  const mb = (n) => `${(n / 1048576).toFixed(1)} MB`;
  content.innerHTML = `<div class="page pnl">
    <div class="ph"><div><h2>Panel Suyon</h2><p>Lo que se ve en tu página pública. <a href="/inicio" target="_blank" rel="noopener">Abrir la página</a></p></div></div>
    ${tabs()}
    <div class="grid" style="gap:14px">
      <div class="card"><h3>Video de 1 minuto</h3>
        <p class="sub">Sale debajo de la portada con el título «Míralo en 1 minuto». Graba la pantalla mostrando un chat, el bot, un pedido y un reporte. MP4, hasta 50 MB (1 minuto en 720p pesa unos 15 MB).</p>
        ${L.video ? `<video controls preload="metadata" src="/inicio/media/${e(L.video.name)}" style="width:100%;max-width:560px;border-radius:12px;background:#000"></video>
          <p class="note" style="margin:6px 0 0">${mb(L.video.size)} · subido el ${day(L.video.at)}</p>` : '<p class="note" style="margin:0">Todavía no hay video. Mientras no subas uno, esa sección no sale.</p>'}
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
          <label class="send" style="cursor:pointer">${L.video ? 'Cambiar video' : 'Subir video'}<input type="file" accept="video/mp4,video/webm,video/quicktime" id="pnvid" hidden></label>
          ${L.video ? '<button class="iconbtn" data-pl="delvid">Quitar video</button>' : ''}
        </div><p class="note" id="pnvidst" hidden style="margin:8px 0 0"></p></div>
      <div class="card"><h3>Testimonios</h3>
        <p class="sub">Solo de personas reales que usan Control Total y te dieron permiso. La sección sale cuando hay al menos uno.</p>
        ${L.testimonios.length ? `<div class="demolist" style="margin-bottom:14px">${L.testimonios.map((t) => `<div class="card demo" style="grid-template-columns:56px 1fr auto" data-tid="${e(t.id)}">
          ${t.photo ? `<img src="/inicio/media/${e(t.photo)}" alt="" style="width:48px;height:48px;border-radius:50%;object-fit:cover">` : `<span class="av" style="width:48px;height:48px;background:var(--accent)">${e(t.name.charAt(0))}</span>`}
          <div class="demoinfo"><b>${e(t.name)}</b>${t.brand ? ` · ${e(t.brand)}` : ''}<small>«${e(t.text)}»</small></div>
          <button class="iconbtn sm" data-pl="deltes">Borrar</button></div>`).join('')}</div>` : ''}
        <form id="pntes" class="fields3" style="align-items:end">
          <div class="field"><label>Nombre</label><input name="name" maxlength="60" required placeholder="Ej. Carla Ramos"></div>
          <div class="field"><label>Marca o tienda</label><input name="brand" maxlength="60" placeholder="Ej. Carla Store"></div>
          <div class="field"><label>Foto (opcional)</label><input name="photo" type="file" accept="image/jpeg,image/png,image/webp"></div>
          <div class="field" style="grid-column:1/-1"><label>Lo que dijo (con sus palabras)</label><textarea name="text" rows="3" maxlength="500" class="notesbox" required></textarea></div>
          <label class="check" style="grid-column:1/-1"><input type="checkbox" name="permiso" value="1"> Esta persona usa Control Total y me dio permiso para publicar su nombre, su foto y lo que dijo.</label>
          <div style="grid-column:1/-1"><div class="err" hidden></div><button class="send" type="submit">Agregar testimonio</button></div>
        </form></div>
    </div></div>`;
  const root = content.querySelector('.pnl');
  const reload = (landing) => {
    PN.landing = landing;
    drawPagina(content);
  };
  root.onclick = async (ev) => {
    if (tabClick(ev, content)) return;
    const b = ev.target.closest('[data-pl]');
    if (!b) return;
    try {
      if (b.dataset.pl === 'delvid' && confirm('¿Quitar el video de la página?')) reload((await H.api('DELETE', '/admin/landing/video')).landing);
      if (b.dataset.pl === 'deltes' && confirm('¿Borrar este testimonio?')) reload((await H.api('DELETE', `/admin/landing/testimonios/${b.closest('[data-tid]').dataset.tid}`)).landing);
    } catch (er) {
      H.toast(er.message, 5000);
    }
  };
  root.querySelector('#pnvid').onchange = async (ev) => {
    const f = ev.target.files[0];
    if (!f) return;
    const st = root.querySelector('#pnvidst');
    st.hidden = false;
    st.textContent = `Subiendo ${mb(f.size)}… no cierres esta pantalla.`;
    const fd = new FormData();
    fd.append('file', f);
    try {
      reload((await H.api('POST', '/admin/landing/video', fd)).landing);
      H.toast('Video subido');
    } catch (er) {
      st.textContent = er.message;
    }
  };
  const form = root.querySelector('#pntes');
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      reload((await H.api('POST', '/admin/landing/testimonios', new FormData(form))).landing);
      H.toast('Testimonio agregado');
    } catch (er) {
      const x = form.querySelector('.err');
      x.textContent = er.message;
      x.hidden = false;
      btn.disabled = false;
    }
  };
}

/* ---------- Shalom: probar el servicio externo, guardar agencias y rastrear ---------- */
async function drawShalom(content) {
  let S0;
  try {
    S0 = await H.api('GET', '/admin/shalom');
  } catch (er) {
    H.toast(er.message, 5000);
    return;
  }
  const at = S0.stats.at ? new Date(S0.stats.at).toLocaleString('es-PE', { dateStyle: 'short', timeStyle: 'short' }) : null;
  content.innerHTML = `<div class="page pnl">
    <div class="ph"><div><h2>Panel Suyon</h2><p>Conexión con «Shalom API Peru» (un servicio externo, no es de Shalom). Agencias y rastreo de guías.</p></div></div>
    ${tabs()}
    <div class="grid" style="gap:14px">
      <div class="card"><h3>1 · Conexión</h3>
        <div class="${S0.key ? 'okbox' : 'warnbox'}">${S0.key ? `✓ Clave lista (secreto «SHALOM_API_KEY»). Servicio: <span class="mono">${e(S0.base)}</span>` : '<b>Falta la clave.</b> En Cloudflare: suyon-crm → Settings → Variables and Secrets → Add → Secret → nombre <b class="mono">SHALOM_API_KEY</b> → pega la clave → Deploy. No la pegues aquí.'}</div>
        <p class="sub" style="margin:10px 0 6px">Probar una ruta del servicio (solo lectura). Sirve para ver qué responde.</p>
        <form id="shp" style="display:flex;gap:8px;flex-wrap:wrap"><input name="path" class="mono" value="${e(S0.cfg.agencies_path)}" style="flex:1 1 260px"><button class="send" ${S0.key ? '' : 'disabled'}>Probar</button></form>
        <pre class="shout" id="shpo" hidden></pre></div>
      <div class="card"><h3>2 · Agencias</h3>
        <p class="sub">${S0.stats.total ? `<b>${S0.stats.total}</b> agencias guardadas en ${S0.stats.departamentos} departamentos · actualizado ${e(at)}` : 'Todavía no hay agencias guardadas.'} Se guardan en tu sistema: si el servicio se cae, siguen aquí.</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="send" data-sh="sync" ${S0.key ? '' : 'disabled'}>${S0.stats.total ? 'Actualizar agencias' : 'Traer agencias'}</button></div>
        <p class="note" id="shsync" hidden></p>
        <div class="field" style="margin-top:12px"><label for="shq">Buscar (departamento, provincia, distrito o nombre)</label><input id="shq" placeholder="Ej. Puno, Juliaca, Arequipa Cayma" ${S0.stats.total ? '' : 'disabled'}></div>
        <div id="shres" class="shres"></div></div>
      <div class="card"><h3>Agencias de Olva</h3>
        <p class="sub">${S0.olva?.total ? `<b>${S0.olva.total}</b> tiendas y agentes de Olva en ${S0.olva.departamentos} departamentos · actualizado ${e(new Date(S0.olva.at).toLocaleString('es-PE', { dateStyle: 'short', timeStyle: 'short' }))}` : 'Todavía no hay agencias de Olva.'} Salen de la página pública de Olva (olvacourier.com/ubicanos). El bot ofrece Shalom primero; Olva solo si la clienta la pide o si en su zona no hay Shalom.</p>
        <button class="send" data-sh="olva">${S0.olva?.total ? 'Actualizar agencias de Olva' : 'Traer agencias de Olva'}</button>
        <p class="note" id="olsync" hidden></p></div>
      <div class="card"><h3>3 · Rastrear una guía</h3>
        <form id="sht" class="fields3" style="align-items:end">
          <div class="field"><label>Nro. de orden (ticket)</label><input name="guia" class="mono" required placeholder="Ej. 10183909"></div>
          <div class="field"><label>Código del ticket</label><input name="codigo" class="mono" required placeholder="Ej. NPJK"></div>
          <div><button class="send" ${S0.key ? '' : 'disabled'}>Rastrear</button></div></form>
        <details style="margin-top:8px"><summary class="note">Ruta que se usa para rastrear</summary>
          <form id="shcfg" style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px"><input name="track_path" class="mono" value="${e(S0.cfg.track_path)}" style="flex:1 1 260px"><input name="agencies_path" class="mono" value="${e(S0.cfg.agencies_path)}" style="flex:1 1 200px"><button class="iconbtn">Guardar rutas</button></form>
          <p class="note" style="margin:4px 0 0">{guia} y {codigo} se reemplazan por lo que escribas.</p></details>
        <div id="shto"></div></div>
    </div></div>`;
  const root = content.querySelector('.pnl');
  const show = (el, r) => {
    el.hidden = false;
    el.textContent = `${r.ok ? '✓' : '✗'} ${r.status || 'sin conexión'} · ${r.ms} ms${r.shape ? `\nResumen: ${JSON.stringify(r.shape)}` : ''}\n\n${r.body || ''}`;
  };
  root.onclick = async (ev) => {
    if (tabClick(ev, content)) return;
    const bo = ev.target.closest('[data-sh="olva"]');
    if (bo) {
      const st = root.querySelector('#olsync');
      st.hidden = false;
      st.textContent = 'Trayendo agencias de Olva…';
      bo.disabled = true;
      try {
        const r = await H.api('POST', '/admin/olva/agencias');
        H.toast(`${r.total} agencias de Olva guardadas`);
        drawShalom(content);
      } catch (er) {
        st.textContent = er.message;
        bo.disabled = false;
      }
      return;
    }
    const b = ev.target.closest('[data-sh="sync"]');
    if (!b) return;
    const st = root.querySelector('#shsync');
    st.hidden = false;
    st.textContent = 'Trayendo agencias…';
    b.disabled = true;
    try {
      const r = await H.api('POST', '/admin/shalom/agencias');
      H.toast(`${r.total} agencias guardadas`);
      drawShalom(content);
    } catch (er) {
      st.textContent = er.message;
      b.disabled = false;
    }
  };
  root.querySelector('#shp').onsubmit = async (ev) => {
    ev.preventDefault();
    const o = root.querySelector('#shpo');
    o.hidden = false;
    o.textContent = 'Consultando…';
    try {
      show(o, await H.api('POST', '/admin/shalom/probar', { path: ev.target.path.value }));
    } catch (er) {
      o.textContent = er.message;
    }
  };
  root.querySelector('#shcfg').onsubmit = async (ev) => {
    ev.preventDefault();
    try {
      await H.api('PATCH', '/admin/shalom', Object.fromEntries(new FormData(ev.target)));
      H.toast('Rutas guardadas');
    } catch (er) {
      H.toast(er.message, 5000);
    }
  };
  root.querySelector('#sht').onsubmit = async (ev) => {
    ev.preventDefault();
    const o = root.querySelector('#shto');
    o.innerHTML = '<p class="note">Rastreando…</p>';
    try {
      const r = await H.api('POST', '/admin/shalom/rastrear', Object.fromEntries(new FormData(ev.target)));
      o.innerHTML = `${r.estado ? `<div class="okbox" style="margin-top:10px">Estado: <b>${e(r.estado)}</b></div>` : ''}${r.summary ? `<ol class="shsteps">${r.summary.pasos.map((p) => `<li class="${p.ok ? 'ok' : ''}"><b>${e(p.label)}</b>${p.fecha ? ` <span class="note mono">${e(p.fecha)}</span>` : ''}</li>`).join('')}</ol>` : ''}<details><summary class="note">Respuesta completa</summary><pre class="shout"></pre></details>`;
      show(o.querySelector('pre'), r);
    } catch (er) {
      o.innerHTML = `<div class="err">${e(er.message)}</div>`;
    }
  };
  let tmr;
  const q = root.querySelector('#shq');
  q.oninput = () => {
    clearTimeout(tmr);
    tmr = setTimeout(async () => {
      const box = root.querySelector('#shres');
      if (q.value.trim().length < 2) return (box.innerHTML = '');
      try {
        const { agencias } = await H.api('GET', `/shalom/agencias?q=${encodeURIComponent(q.value)}`);
        box.innerHTML = agencias.length ? agencias.map((a) => `<div class="shag"><b>${e(a.name)}</b><small>${e([a.dist, a.prov, a.dep].filter(Boolean).join(' · '))}${a.address ? ` — ${e(a.address)}` : ''}</small>${a.horario ? `<small>🕘 ${e(a.horario)}</small>` : ''}${a.habilitado ? '' : '<small style="color:var(--bad)">No habilitada</small>'}</div>`).join('') : '<p class="note">No hay agencias con esas palabras.</p>';
      } catch (er) {
        box.innerHTML = `<div class="err">${e(er.message)}</div>`;
      }
    }, 250);
  };
}

/* ---------- Referencias: ejemplos que ven los alumnos en el asistente («Necesito estas fotos y videos») ---------- */
async function drawRefs(content) {
  let R0;
  try {
    R0 = await H.api('GET', '/admin/referencias');
  } catch (er) {
    H.toast(er.message, 5000);
    return;
  }
  const prev = (k) => {
    if (!k.mime) return '<span class="asis-ref none">Sin ejemplo</span>';
    const src = `/api/referencias/${encodeURIComponent(k.key)}?v=${k.at || 0}`;
    if (k.mime.startsWith('image/')) return `<img class="asis-ref" src="${src}" alt="" loading="lazy">`;
    if (k.mime.startsWith('video/')) return `<video class="asis-ref" src="${src}" controls preload="metadata"></video>`;
    return `<div class="asis-ref aud"><span>🎤</span><audio src="${src}" controls preload="none"></audio></div>`;
  };
  content.innerHTML = `<div class="page pnl">
    <div class="ph"><div><h2>Panel Suyon</h2><p>Ejemplos que ven tus alumnos al final del asistente, al lado de cada foto o video que les pedimos.</p></div></div>
    ${tabs()}
    <div class="card"><h3>Tomar de una tienda</h3>
      <p class="sub">Copia como ejemplo los archivos del bot de una tienda tuya (abordaje, tabla de tallas, colores, audio, video, pedidos, confianza Lima y provincia, despacho). Solo llena los que están vacíos.</p>
      <div class="row" style="gap:8px;flex-wrap:wrap"><select id="rf-st">${R0.stores.map((x) => `<option value="${x.id}">${e(x.company)} · ${e(x.name)}</option>`).join('')}</select>
        <button class="send" data-rf="copy" ${R0.stores.length ? '' : 'disabled'}>Tomar sus archivos</button>
        <label class="note" style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="rf-rep"> Reemplazar también los que ya tienen ejemplo</label></div></div>
    <div class="asis-files" style="margin-top:14px">${R0.keys.map((k) => `<div class="asis-file ${k.mime ? 'ok' : ''}"><figure>${prev(k)}</figure>
      <div class="asis-fi"><b>${e(k.desc)}</b><span class="note mono">${e(k.key)}</span>
        <input type="file" id="rf-${e(k.key.replace(':', '-'))}" accept="image/*,video/*,audio/*" hidden>
        <div class="row" style="gap:6px"><button class="${k.mime ? 'iconbtn' : 'send'}" data-rf="up" data-key="${e(k.key)}">${k.mime ? 'Cambiar' : 'Subir ejemplo'}</button>${k.mime ? `<button class="iconbtn" data-rf="del" data-key="${e(k.key)}">Quitar</button>` : ''}</div></div></div>`).join('')}</div>
  </div>`;
  const root = content.querySelector('.pnl');
  root.onclick = async (ev) => {
    if (tabClick(ev, content)) return;
    const b = ev.target.closest('[data-rf]');
    if (!b) return;
    try {
      if (b.dataset.rf === 'copy') {
        const r = await H.api('POST', '/admin/referencias/copiar', { store_id: Number(content.querySelector('#rf-st').value), reemplazar: content.querySelector('#rf-rep').checked });
        H.toast(r.copiadas ? `Listo: ${r.copiadas} ejemplo(s) tomados` : 'No había nada nuevo que tomar');
        return drawRefs(content);
      }
      if (b.dataset.rf === 'del') {
        await H.api('DELETE', `/admin/referencias/${encodeURIComponent(b.dataset.key)}`);
        return drawRefs(content);
      }
      if (b.dataset.rf === 'up') {
        const inp = content.querySelector(`#rf-${b.dataset.key.replace(':', '-')}`);
        inp.onchange = async () => {
          const fd = new FormData();
          fd.append('key', b.dataset.key);
          fd.append('file', inp.files[0]);
          H.toast('Subiendo…');
          try {
            await H.api('POST', '/admin/referencias', fd);
            H.toast('Ejemplo guardado ✅');
          } catch (er) {
            H.toast(er.message, 5000);
          }
          drawRefs(content);
        };
        inp.click();
      }
    } catch (er) {
      H.toast(er.message, 5000);
    }
  };
}

/* ---------- Billetera IA: saldo de IA de cada alumno, recargas y margen ---------- */
async function drawBilletera(content) {
  let B;
  try {
    B = await H.api('GET', '/admin/billetera');
  } catch (er) {
    H.toast(er.message, 5000);
    return;
  }
  const w = B.wallet;
  const sol = (n) => `S/ ${Number(n || 0).toFixed(2)}`;
  content.innerHTML = `<div class="page pnl">
    <div class="ph"><div><h2>Panel Suyon</h2><p>La IA de tus alumnos usa tu cuenta de Claude/OpenAI. Cada alumno te recarga saldo y el sistema le descuenta lo que gasta, con tu margen.</p></div></div>
    ${tabs()}
    <div class="pnstats">
      <div class="card"><span class="note">Recargado por alumnos</span><b>${sol(B.resumen.recargado)}</b></div>
      <div class="card"><span class="note">Gastado por alumnos</span><b>${sol(B.resumen.gastado)}</b></div>
      <div class="card"><span class="note">Tu ganancia (margen)</span><b>${sol(B.resumen.ganancia)}</b></div>
    </div>
    <form class="card" id="bwf"><h3>Cómo se cobra</h3>
      <p class="sub">Costo de cada respuesta = precio del proveedor en US$ + 18 % de impuesto × tipo de cambio × (1 + tu margen). Ejemplo hoy: una respuesta típica de Claude Haiku cuesta ~US$0.001 → al alumno le cobras ~${sol(0.001 * 1.18 * w.tc * (1 + w.margen / 100))}.</p>
      <div class="fields3">
        <div class="field"><label>Tu margen (%)</label><input name="margen" type="number" min="0" max="500" value="${w.margen}"></div>
        <div class="field"><label>Tipo de cambio (S/ por US$)</label><input name="tc" type="number" step="0.01" min="1" value="${w.tc}"></div>
        <div class="field"><label>Saldo de regalo al registrarse (S/)</label><input name="regalo" type="number" step="0.5" min="0" value="${w.regalo}"></div>
        <div class="field"><label>Avisar cuando queden (S/)</label><input name="aviso" type="number" step="0.5" min="0" value="${w.aviso}"></div>
        <div class="field"><label>Recarga mínima (S/)</label><input name="minimo" type="number" step="1" min="1" value="${w.minimo}"></div>
      </div>
      <div class="err" hidden></div><div><button class="send" type="submit">Guardar</button></div></form>
    <div class="card"><h3>Saldo de cada alumno</h3>
      ${B.empresas.length ? `<table class="ptable"><thead><tr><th>Empresa</th><th class="r">Saldo</th><th class="r">Gastado</th><th class="r">Recargado</th><th></th></tr></thead><tbody>
        ${B.empresas.map((x) => `<tr data-bw="${x.id}"><td><b>${e(x.name)}</b>${x.contact_phone ? `<small class="mono">${e(x.contact_phone)}</small>` : ''}</td>
          <td class="r mono" style="${x.ia_saldo <= w.aviso ? 'color:var(--bad);font-weight:700' : ''}">${sol(x.ia_saldo)}</td><td class="r mono">${sol(x.ia_gastado)}</td><td class="r mono">${sol(x.recargado)}</td>
          <td class="r"><button class="iconbtn sm" data-bwr>Registrar recarga</button></td></tr>`).join('')}</tbody></table>` : '<p class="note">Todavía no hay alumnos.</p>'}
      <p class="note" style="margin:8px 0 0">Cuando un alumno te yapea, toca «Registrar recarga» y pon el monto: el saldo sube al instante. Pronto: recarga con tarjeta aquí mismo.</p></div>
  </div>`;
  const root = content.querySelector('.pnl');
  root.onclick = async (ev) => {
    if (tabClick(ev, content)) return;
    const b = ev.target.closest('[data-bwr]');
    if (!b) return;
    const id = Number(b.closest('[data-bw]').dataset.bw);
    const co = B.empresas.find((x) => x.id === id);
    const amt = prompt(`¿Cuánto recargó ${co.name}? (S/)`, String(w.minimo));
    if (!amt) return;
    try {
      await H.api('POST', `/admin/empresas/${id}`, { action: 'recarga', amount: Number(String(amt).replace(',', '.')), method: 'yape' });
      H.toast('Recarga registrada');
      drawBilletera(content);
    } catch (er) {
      H.toast(er.message, 5000);
    }
  };
  const f = root.querySelector('#bwf');
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    try {
      await H.api('PATCH', '/admin/billetera', Object.fromEntries(new FormData(f)));
      H.toast('Guardado');
      drawBilletera(content);
    } catch (er) {
      const x = f.querySelector('.err');
      x.textContent = er.message;
      x.hidden = false;
    }
  };
}
