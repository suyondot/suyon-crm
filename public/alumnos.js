// Configuración → Alumnos (solo administrador): ver las tiendas de cada alumno por su correo,
// botarlo / volver a dejarlo entrar, descartarlo / recuperarlo y pasar tiendas entre empresas.
let H;
const A = { data: null, q: '', ver: 'activos' };
export function initAlumnos(ctx) {
  H = ctx;
}
const e = (s) => H.esc(s);
const fecha = (t) => (t ? new Date(t).toLocaleDateString('es-PE', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const hace = (t) => {
  if (!t) return 'nunca';
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 60) return `hace ${Math.max(m, 1)} min`;
  const h = Math.round(m / 60);
  if (h < 48) return `hace ${h} h`;
  return `hace ${Math.round(h / 24)} días`;
};
const ESTADO = {
  free: ['Sin cobro', 't-mute'],
  trial: ['Prueba gratis', 't-info'],
  active: ['Pagado', 't-ok'],
  grace: ['Venció, en gracia', 't-warn'],
  trial_over: ['Prueba terminada', 't-bad'],
  expired: ['Vencido', 't-bad'],
  blocked: ['Bloqueado', 't-bad'],
};
const ROL = { dueno: 'Dueño', tienda: 'Dueño de tienda', asesora: 'Asesora', despacho: 'Despacho', despacho_prov: 'Despacho provincia' };

export async function renderAlumnos(body) {
  body.innerHTML = '<div class="empty" style="padding:40px"><span class="spin"></span></div>';
  try {
    A.data = await H.api('GET', '/admin/alumnos');
  } catch (er) {
    body.innerHTML = `<div class="err">${e(er.message)}</div>`;
    return;
  }
  draw(body);
}

function lista() {
  const q = H.norm ? H.norm(A.q) : A.q.toLowerCase();
  return A.data.alumnos.filter((a) => {
    if (A.ver === 'activos' && (a.descartada || a.botado)) return false;
    if (A.ver === 'botados' && !(a.botado && !a.descartada)) return false;
    if (A.ver === 'descartados' && !a.descartada) return false;
    if (!q) return true;
    const txt = [a.name, a.owner_email, a.owner_name, a.phone, ...a.tiendas.map((t) => `${t.name} ${t.phone || ''}`), ...a.equipo.map((m) => m.email)].join(' ');
    return (H.norm ? H.norm(txt) : txt.toLowerCase()).includes(q);
  });
}

function tiendaRow(t, mover = true) {
  const st = t.status === 'activo' ? '<span class="opill t-ok">Conectado</span>' : '<span class="opill t-mute">Sin conectar</span>';
  return `<div class="alt-row"><div><b>${e(t.name)}</b> ${t.phone ? `<span class="mono">${e(t.phone)}</span>` : ''} ${st}
      <div class="note">${t.canal === 'shopify' ? 'Shopify' : 'Mensajes'} · ${t.rubro === 'simple' ? 'sin variantes' : 'ropa'} · ${t.chats_7d} chats nuevos en 7 días · último mensaje ${hace(t.last)}</div></div>
    ${mover ? `<button class="ghost" data-almv="${t.id}">Pasar a otra empresa</button>` : ''}</div>`;
}

function card(a) {
  const [txt, cls] = ESTADO[a.state] || ESTADO.free;
  const btns = a.descartada
    ? `<button class="send" data-alact="recuperar" data-co="${a.id}">↩ Recuperar</button>`
    : `${a.botado ? `<button class="send" data-alact="readmitir" data-co="${a.id}">✅ Volver a dejar entrar</button>` : `<button class="btn-danger" data-alact="botar" data-co="${a.id}">🚫 Botar</button>`}
       <button class="ghost" data-alact="descartar" data-co="${a.id}">🗂 Descartar</button>`;
  return `<div class="card alcard${a.descartada ? ' aldesc' : ''}">
    <div class="alhead"><div><h3 style="margin:0">${e(a.owner_email || 'sin correo')}</h3>
      <div class="note">${e(a.name)}${a.owner_name ? ` · ${e(a.owner_name)}` : ''}${a.phone ? ` · ${e(a.phone)}` : ''} · desde ${fecha(a.created_at)}</div></div>
      <div class="alpills"><span class="opill ${cls}">${txt}${a.days_left && !a.blocked ? ` · ${a.days_left} días` : ''}</span>${a.descartada ? '<span class="opill t-mute">Descartado</span>' : ''}<span class="opill ${a.ia ? 't-ok' : 't-warn'}">${a.ia ? 'IA conectada' : 'Sin IA'}</span></div></div>
    <div class="altiendas">${a.tiendas.length ? a.tiendas.map((t) => tiendaRow(t)).join('') : '<p class="note">Todavía no creó tiendas.</p>'}</div>
    ${a.equipo.length ? `<p class="note" style="margin:6px 0 0">Equipo: ${a.equipo.map((m) => `${e(m.email)} (${ROL[m.role] || m.role})`).join(' · ')}</p>` : ''}
    ${a.note ? `<p class="note">📝 ${e(a.note)}</p>` : ''}
    <div class="regrow" style="margin-top:10px">${btns}</div></div>`;
}

function draw(body) {
  const d = A.data;
  const n = (f) => d.alumnos.filter(f).length;
  const items = lista();
  body.innerHTML = `
  <div class="ph"><div><h2>Alumnos</h2><p>Las tiendas de cada alumno, por su correo. <b>Botar</b> = ya no puede entrar y su bot deja de responder (sus datos se quedan). <b>Descartar</b> = lo mismo y además sale de esta lista. Las dos cosas se pueden deshacer.</p></div></div>
  <div class="regrow" style="margin-bottom:12px;flex-wrap:wrap;gap:8px">
    <input type="search" id="alq" placeholder="Buscar por correo, nombre, tienda o número" value="${e(A.q)}" style="flex:1;min-width:220px">
    <div class="seg" role="tablist">${[['activos', `Activos (${n((a) => !a.descartada && !a.botado)})`], ['botados', `Botados (${n((a) => a.botado && !a.descartada)})`], ['descartados', `Descartados (${n((a) => a.descartada)})`], ['todos', `Todos (${d.alumnos.length})`]]
      .map(([k, l]) => `<button data-alver="${k}" aria-pressed="${A.ver === k}">${l}</button>`).join('')}</div>
  </div>
  <div class="grid" style="gap:12px">${items.length ? items.map(card).join('') : '<div class="empty"><b>No hay alumnos aquí</b></div>'}</div>
  <div class="card" style="margin-top:18px"><h3>Pasar una de tus tiendas a un alumno</h3>
    <p class="sub">Se mueve con todo: número de WhatsApp, chats, pedidos, bot y archivos. Tú dejas de verla en tu cuenta; la ves aquí, en la empresa del alumno.</p>
    <div class="altiendas">${d.mis_tiendas.map((t) => tiendaRow(t)).join('') || '<p class="note">No tienes tiendas.</p>'}</div></div>`;
  const q = body.querySelector('#alq');
  q.oninput = () => {
    A.q = q.value;
    const pos = q.selectionStart;
    draw(body);
    const nq = body.querySelector('#alq');
    nq.focus();
    nq.setSelectionRange(pos, pos);
  };
  body.querySelectorAll('[data-alver]').forEach((b) => (b.onclick = () => ((A.ver = b.dataset.alver), draw(body))));
  body.querySelectorAll('[data-alact]').forEach((b) => (b.onclick = () => accion(body, b.dataset.alact, Number(b.dataset.co))));
  body.querySelectorAll('[data-almv]').forEach((b) => (b.onclick = () => mover(body, Number(b.dataset.almv))));
}

const TEXTO = {
  botar: (a) => `¿Botar a ${a.owner_email}? No podrá entrar a Control Total y su bot dejará de responder. Sus chats y tiendas se quedan guardados.`,
  descartar: (a) => `¿Descartar a ${a.owner_email}? Queda botado y sale de la lista de activos (lo encuentras en «Descartados»).`,
  readmitir: (a) => `¿Volver a dejar entrar a ${a.owner_email}? Vuelve al plan que tenía antes.`,
  recuperar: (a) => `¿Recuperar a ${a.owner_email}? Vuelve a la lista y al plan que tenía antes.`,
};
const HECHO = { botar: 'Botado 🚫', descartar: 'Descartado 🗂', readmitir: 'Ya puede entrar de nuevo ✅', recuperar: 'Recuperado ↩' };

async function accion(body, act, coId) {
  const a = A.data.alumnos.find((x) => x.id === coId);
  if (!a || !confirm(TEXTO[act](a))) return;
  try {
    await H.api('POST', `/admin/empresas/${coId}`, { action: act });
    H.toast(HECHO[act]);
    await renderAlumnos(body);
  } catch (er) {
    H.toast(er.message, 5000);
  }
}

async function mover(body, storeId) {
  const d = A.data;
  const t = [...d.mis_tiendas, ...d.alumnos.flatMap((a) => a.tiendas.map((x) => ({ ...x, company_id: a.id })))].find((x) => x.id === storeId);
  const actual = d.mis_tiendas.some((x) => x.id === storeId) ? null : d.alumnos.find((a) => a.tiendas.some((x) => x.id === storeId))?.id;
  const opciones = d.empresas.filter((x) => x.id !== actual && !(actual == null && x.mia));
  const wrap = document.createElement('div');
  wrap.className = 'pmodal';
  wrap.innerHTML = `<div class="pmbox" role="dialog" aria-modal="true" aria-label="Pasar tienda"><header class="pmh"><div><h2>Pasar «${e(t?.name || '')}»</h2><span class="note">Se mueve con su número, chats, pedidos, bot y archivos.</span></div><button class="iconbtn" data-mx aria-label="Cerrar">✕</button></header>
    <div class="pmbody"><div class="field"><label for="almvto">¿A qué empresa?</label><select id="almvto"><option value="">Elige…</option>${opciones.map((x) => `<option value="${x.id}">${e(x.email || 'sin correo')} · ${e(x.name)}${x.mia ? ' (tuya)' : ''}</option>`).join('')}</select></div>
      <div id="almvinfo" class="note"></div>
      <div class="regrow"><button class="send" data-mok disabled>Pasar tienda</button></div></div></div>`;
  document.body.appendChild(wrap);
  const close = () => wrap.remove();
  wrap.addEventListener('mousedown', (ev) => ev.target === wrap && close());
  wrap.querySelector('[data-mx]').onclick = close;
  const sel = wrap.querySelector('#almvto');
  const ok = wrap.querySelector('[data-mok]');
  sel.onchange = async () => {
    ok.disabled = true;
    wrap.querySelector('#almvinfo').textContent = '';
    if (!sel.value) return;
    try {
      const r = await H.api('POST', `/admin/tiendas/${storeId}/mover`, { company_id: Number(sel.value) });
      wrap.querySelector('#almvinfo').innerHTML = `De <b>${e(r.de?.name || '')}</b> a <b>${e(r.a.name)}</b> (${e(r.a.email || 'sin correo')}).${r.pierden_acceso.length ? `<br>Dejan de verla: ${r.pierden_acceso.map(e).join(', ')}.` : ''}`;
      ok.disabled = false;
    } catch (er) {
      wrap.querySelector('#almvinfo').textContent = er.message;
    }
  };
  ok.onclick = async () => {
    ok.disabled = true;
    try {
      const r = await H.api('POST', `/admin/tiendas/${storeId}/mover`, { company_id: Number(sel.value), run: true });
      close();
      H.toast(`«${r.tienda.name}» ahora es de ${r.a.email || r.a.name} ✅`, 5000);
      if (r.de && A.data.mis_tiendas.some((x) => x.id === storeId)) await H.reloadMe();
      await renderAlumnos(body);
    } catch (er) {
      ok.disabled = false;
      H.toast(er.message, 5000);
    }
  };
}
