// Provincia (antes «Cobranzas», 7 dic 2026, pedido de Jordan): TODOS los WhatsApp juntos en un solo lugar, como una
// bandeja: las clientas de provincia agendadas (por enviar guía), con guía en camino, en agencia, que falta abonar y
// las que recogieron hace poco. Arriba las que mandaron su captura o piden la clave (🔑). Tocar una abre su chat.
let H;
export function initCobranzas(ctx) {
  H = ctx;
}
const CB = { data: null, f: 'todo', tienda: 0, q: '' };
export function resetCobranzas() {}
const e = (s) => H.esc(s ?? '');
const DAY = 864e5;
// Estado de cada clienta (mismo nombre que en el filtro 🟢 Provincia de Chats)
const ST = {
  clave: ['🔑 Pide su clave', '#b07d00'],
  guia: ['📝 Por enviar guía', '#7a6a58'],
  camino: ['🚚 En camino', '#2f6fd0'],
  agencia: ['📦 En agencia', '#c78a0a'],
  abonar: ['💰 Recogió · falta abonar', '#7b4fc9'],
  recogido: ['✅ Recogió', '#2E9E5E'],
  no_recogido: ['↩️ No recogió', '#c0392b'],
};
const MAP = { validado: 'guia', enviado: 'camino', en_camino: 'camino', en_agencia: 'agencia', falta_abonar: 'abonar', recogido: 'recogido', no_recogido: 'no_recogido' };
const estado = (x) => (x.pide_clave ? 'clave' : MAP[x.status] || 'guia');
const cerrado = (x) => ['recogido', 'no_recogido'].includes(x.status);
const soles = (n) => `S/${Number(n || 0).toLocaleString('es-PE', { maximumFractionDigits: 2 })}`;
const dias = (t) => (t ? Math.max(0, Math.floor((Date.now() - t) / DAY)) : null);
const hace = (t) => {
  const m = Math.max(0, Math.round((Date.now() - t) / 60000));
  return m < 60 ? `${m} min` : m < 1440 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} d`;
};
const hora = (t) => {
  if (!t) return '';
  const d = new Date(t);
  const hoy = new Date();
  if (d.toDateString() === hoy.toDateString()) return d.toLocaleTimeString('es-PE', { hour: 'numeric', minute: '2-digit' });
  if (Date.now() - t < 6 * DAY) return d.toLocaleDateString('es-PE', { weekday: 'short' });
  return d.toLocaleDateString('es-PE', { day: 'numeric', month: 'short' });
};
const AV = ['#7b1f3a', '#2f6fd0', '#2E9E5E', '#c78a0a', '#7b4fc9', '#c0392b', '#0f8a8a'];
const iniciales = (n) => String(n || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';

export async function cobranzasCount() {
  try {
    const r = await H.api('GET', '/cobranzas');
    CB.data = r;
    return r.lista.filter((x) => x.pide_clave).length;
  } catch {
    return 0;
  }
}

export async function renderCobranzas(content) {
  if (!CB.data) content.innerHTML = '<div class="empty"><span class="spin"></span></div>';
  else draw(content);
  try {
    CB.data = await H.api('GET', '/cobranzas');
    H.setCount(CB.data.lista.filter((x) => x.pide_clave).length);
  } catch (er) {
    if (!CB.data) content.innerHTML = `<div class="empty"><b>No se pudo cargar</b><span>${e(er.message)}</span></div>`;
    return;
  }
  if (H.S.view === 'cobranzas') draw(content);
}

// Una fila por clienta (si tiene dos pedidos, el más reciente)
function porClienta(l) {
  const seen = new Map();
  for (const x of l) {
    const k = x.chat_id ? `c${x.chat_id}` : `o${x.id}`;
    if (!seen.has(k)) seen.set(k, x);
  }
  return [...seen.values()];
}

function filtrar(l, f = CB.f) {
  const q = H.sinTildes(CB.q);
  return l.filter((x) => {
    if (CB.tienda && x.store_id !== CB.tienda) return false;
    const s = estado(x);
    if (f === 'todo' && cerrado(x)) return false;
    if (f === 'siete' && !(x.status === 'en_agencia' && dias(x.status_at) >= 7)) return false;
    if (!['todo', 'siete'].includes(f) && s !== f) return false;
    if (q && !H.sinTildes(`${x.nombre} ${x.chat_name} ${x.celular} ${x.dni} ${x.sede} ${x.guia_codigo} ${x.guia}`).includes(q)) return false;
    return true;
  });
}

function draw(content) {
  const d = CB.data;
  const tname = Object.fromEntries(d.tiendas.map((t) => [t.id, t]));
  const L = porClienta(d.lista);
  const cnt = (f) => filtrar(L, f).length;
  const lista = filtrar(L).sort((a, b) => (b.pide_clave - a.pide_clave) || ((b.unread > 0) - (a.unread > 0)) || ((b.last_msg_at || 0) - (a.last_msg_at || 0)));
  const porCobrar = filtrar(L, 'todo').reduce((s, x) => s + (['en_agencia', 'falta_abonar'].includes(x.status) ? x.saldo : 0), 0);
  const chips = [['todo', 'En proceso'], ['clave', '🔑 Piden su clave'], ['guia', '📝 Por enviar guía'], ['camino', '🚚 En camino'], ['agencia', '📦 En agencia'], ['abonar', '💰 Falta abonar'], ['siete', '📞 7+ días en agencia'], ['recogido', '✅ Recogieron'], ['no_recogido', '↩️ No recogieron']];
  content.innerHTML = `<div class="cobwrap">
    <p class="rsub" style="margin:0 0 10px">Todas tus tiendas juntas, como una bandeja: las clientas de provincia desde que las agendas hasta que recogen. Toca una para abrir su chat y pasarle la clave.</p>
    <div class="cobtiles">
      <button class="cobtile key" data-cobf="clave"><b>${cnt('clave')}</b><span>🔑 Piden su clave</span></button>
      <button class="cobtile" data-cobf="guia"><b>${cnt('guia')}</b><span>📝 Por enviar guía</span></button>
      <button class="cobtile" data-cobf="agencia"><b>${cnt('agencia')}</b><span>📦 En agencia</span></button>
      <div class="cobtile"><b>${soles(porCobrar)}</b><span>Por cobrar en agencia</span></div>
    </div>
    <div class="cobbar">
      <div class="search"><span aria-hidden="true">⌕</span><input id="cobq" type="search" placeholder="Buscar nombre, celular, DNI, código" value="${e(CB.q)}" autocomplete="off"></div>
      ${d.tiendas.length > 1 ? `<select id="cobt" aria-label="Tienda"><option value="0">Todas las tiendas</option>${d.tiendas.map((t) => `<option value="${t.id}" ${CB.tienda === t.id ? 'selected' : ''}>${e(t.name)}</option>`).join('')}</select>` : ''}
    </div>
    <div class="chips" style="margin:8px 0 10px">${chips.map(([k, l]) => `<button class="chip${k === 'clave' ? ' keychip' : ''}" data-cobf="${k}" aria-pressed="${CB.f === k}">${l} <span class="n">${cnt(k) || ''}</span></button>`).join('')}</div>
    <div class="cobinbox">${lista.length ? lista.slice(0, 500).map((x) => {
      const t = tname[x.store_id];
      const s = estado(x);
      const [stx, col] = ST[s];
      const dd = x.status === 'en_agencia' ? dias(x.status_at) : null;
      const nombre = x.nombre || x.chat_name || x.celular || 'Sin nombre';
      return `<button class="cobitem${x.pide_clave ? ' key' : ''}" ${x.chat_id ? `data-cobchat="${x.chat_id}" data-cobstore="${x.store_id}" data-cobst="${s}"` : 'disabled'}>
        <span class="av" style="background:${AV[(x.chat_id || x.id) % AV.length]}">${e(iniciales(nombre))}</span>
        <span class="cobmid">
          <span class="cobtop"><b>${e(nombre)}</b>${d.tiendas.length > 1 ? `<span class="cobst" style="--c:${e(t?.color || '#888')}">${e(t?.name || '')}</span>` : ''}</span>
          <span class="coblm">${x.last_preview ? `${x.last_dir === 'out' ? 'Tú: ' : ''}${e(String(x.last_preview).slice(0, 90))}` : `${e(x.sede || x.ciudad || '')}`}</span>
          <span class="cobinfo"><span class="cobpill" style="--c:${col}">${stx}${x.pide_clave ? ` · ${hace(x.clave_at)}` : dd != null ? ` · ${dd === 0 ? 'hoy' : `${dd} día${dd === 1 ? '' : 's'}`}` : ''}</span>${x.recoge_at ? `<span class="shb">📅 Recoge ${new Date(x.recoge_at).toLocaleDateString('es-PE', { weekday: 'short', day: 'numeric' })}</span>` : ''}${dd >= 7 && !x.recoge_at ? '<span class="needb">📞 Llamar</span>' : ''}${x.guia_codigo ? `<span class="cobcode">${e(x.guia_codigo)}</span>` : ''}</span>
        </span>
        <span class="cobend"><small>${hora(x.last_msg_at)}</small>${x.unread ? `<span class="unread">${x.unread}</span>` : ''}<b class="${x.saldo ? '' : 'gpos'}">${x.saldo ? soles(x.saldo) : 'Pagado'}</b></span>
      </button>`;
    }).join('') : '<div class="empty"><b>Nada aquí</b><span>Cuando agendes con ✅ PROVINCIA o registres guías en Envíos, las clientas aparecen aquí solas.</span></div>'}</div></div>`;
  const q = content.querySelector('#cobq');
  let deb;
  q.oninput = () => {
    CB.q = q.value.trim();
    clearTimeout(deb);
    deb = setTimeout(() => {
      draw(content);
      const n = content.querySelector('#cobq');
      n.focus();
      n.setSelectionRange(n.value.length, n.value.length);
    }, 250);
  };
  const ts = content.querySelector('#cobt');
  if (ts) ts.onchange = () => ((CB.tienda = Number(ts.value)), draw(content));
  content.onclick = (ev) => {
    const f = ev.target.closest('[data-cobf]');
    if (f) {
      CB.f = f.dataset.cobf;
      return draw(content);
    }
    const b = ev.target.closest('[data-cobchat]');
    if (b) {
      const it = L.find((x) => x.chat_id === Number(b.dataset.cobchat));
      if (it) it.unread = 0;
      H.openIn(Number(b.dataset.cobstore), Number(b.dataset.cobchat), b.dataset.cobst);
    }
  };
}
