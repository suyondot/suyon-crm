// Cobranzas (pedido de Jordan, 7 dic 2026): TODOS los WhatsApp juntos en un solo lugar. Las clientas con guía
// en camino, en agencia o que falta abonar. Arriba las que mandaron su captura o piden la clave (🔑).
let H;
export function initCobranzas(ctx) {
  H = ctx;
}
const CB = { data: null, f: 'todo', tienda: 0, q: '', busy: false };
export function resetCobranzas() {}
const e = (s) => H.esc(s ?? '');
const DAY = 864e5;
const ST = { enviado: ['🚚 Guía enviada', '#8a8a85'], en_camino: ['🚚 En camino', '#2f6fd0'], en_agencia: ['📦 En agencia', '#c78a0a'], falta_abonar: ['💰 Recogió · falta abonar', '#7b4fc9'] };
const soles = (n) => `S/${Number(n || 0).toLocaleString('es-PE', { maximumFractionDigits: 2 })}`;
const dias = (t) => (t ? Math.max(0, Math.floor((Date.now() - t) / DAY)) : null);
const hace = (t) => {
  const m = Math.max(0, Math.round((Date.now() - t) / 60000));
  return m < 60 ? `${m} min` : m < 1440 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} d`;
};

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
    content.innerHTML = `<div class="empty"><b>No se pudo cargar</b><span>${e(er.message)}</span></div>`;
    return;
  }
  if (H.S.view === 'cobranzas') draw(content);
}

function filtrar(l) {
  const q = H.sinTildes(CB.q);
  return l.filter((x) => {
    if (CB.tienda && x.store_id !== CB.tienda) return false;
    if (CB.f === 'clave' && !x.pide_clave) return false;
    if (['en_agencia', 'en_camino', 'falta_abonar'].includes(CB.f) && x.status !== CB.f && !(CB.f === 'en_camino' && x.status === 'enviado')) return false;
    if (CB.f === 'siete' && !(x.status === 'en_agencia' && dias(x.status_at) >= 7)) return false;
    if (q && !H.sinTildes(`${x.nombre} ${x.chat_name} ${x.celular} ${x.dni} ${x.sede} ${x.guia_codigo} ${x.guia}`).includes(q)) return false;
    return true;
  });
}

function draw(content) {
  const d = CB.data;
  const tname = Object.fromEntries(d.tiendas.map((t) => [t.id, t]));
  const L = d.lista;
  const cnt = (f) => L.filter((x) => (f === 'clave' ? x.pide_clave : f === 'siete' ? x.status === 'en_agencia' && dias(x.status_at) >= 7 : f === 'en_camino' ? ['enviado', 'en_camino'].includes(x.status) : f === 'todo' ? true : x.status === f) && (!CB.tienda || x.store_id === CB.tienda)).length;
  const lista = filtrar(L).sort((a, b) => (b.pide_clave - a.pide_clave) || (b.pide_clave ? b.clave_at - a.clave_at : 0) || ((b.status === 'en_agencia') - (a.status === 'en_agencia')) || ((a.status_at || 0) - (b.status_at || 0)));
  const porCobrar = filtrar(L).reduce((s, x) => s + (x.status === 'en_agencia' || x.status === 'falta_abonar' ? x.saldo : 0), 0);
  const chips = [['todo', 'Todas'], ['clave', '🔑 Piden su clave'], ['en_agencia', '📦 En agencia'], ['en_camino', '🚚 En camino'], ['falta_abonar', '💰 Falta abonar'], ['siete', '📞 7+ días en agencia']];
  content.innerHTML = `<div class="cobwrap">
    <p class="rsub" style="margin:0 0 10px">Todas tus tiendas juntas: las clientas con guía en camino o esperando en la agencia. Arriba van las que mandaron su captura o piden su clave 🔑 (la clave la pasas tú).</p>
    <div class="cobtiles">
      <div class="cobtile key"><b>${cnt('clave')}</b><span>🔑 Piden su clave</span></div>
      <div class="cobtile"><b>${cnt('en_agencia')}</b><span>📦 En agencia</span></div>
      <div class="cobtile"><b>${cnt('en_camino')}</b><span>🚚 En camino</span></div>
      <div class="cobtile"><b>${soles(porCobrar)}</b><span>Por cobrar en agencia</span></div>
    </div>
    <div class="cobbar">
      <div class="search"><span aria-hidden="true">⌕</span><input id="cobq" type="search" placeholder="Buscar nombre, celular, DNI, código" value="${e(CB.q)}" autocomplete="off"></div>
      ${d.tiendas.length > 1 ? `<select id="cobt"><option value="0">Todas las tiendas</option>${d.tiendas.map((t) => `<option value="${t.id}" ${CB.tienda === t.id ? 'selected' : ''}>${e(t.name)}</option>`).join('')}</select>` : ''}
    </div>
    <div class="chips" style="margin:8px 0 10px">${chips.map(([k, l]) => `<button class="chip" data-cobf="${k}" aria-pressed="${CB.f === k}">${l} <span class="n">${cnt(k) || ''}</span></button>`).join('')}</div>
    <div class="coblist">${lista.length ? lista.slice(0, 400).map((x) => {
      const t = tname[x.store_id];
      const [stx, col] = ST[x.status] || [x.status, '#888'];
      const dd = x.status === 'en_agencia' ? dias(x.status_at) : null;
      return `<div class="cobrow${x.pide_clave ? ' key' : ''}">
        <div class="cobmain">
          <div class="cobtop"><b>${e(x.nombre || x.chat_name || x.celular || 'Sin nombre')}</b>${d.tiendas.length > 1 ? `<span class="cobst" style="--c:${e(t?.color || '#888')}">${e(t?.name || '')}</span>` : ''}</div>
          <div class="cobinfo"><span class="cobpill" style="--c:${col}">${stx}${dd != null ? ` · ${dd === 0 ? 'hoy' : `${dd} día${dd === 1 ? '' : 's'}`}` : ''}</span>${x.pide_clave ? `<span class="keyb">🔑 ${x.last_dir === 'in' ? 'Pide su clave' : 'Captura'} · ${hace(x.clave_at)}</span>` : ''}${x.recoge_at ? `<span class="shb">📅 Recoge ${new Date(x.recoge_at).toLocaleDateString('es-PE', { weekday: 'short', day: 'numeric' })}</span>` : ''}${dd >= 7 && !x.recoge_at ? '<span class="needb">📞 Llamar</span>' : ''}</div>
          <div class="cobsub">${e(x.sede || x.ciudad || '')}${x.guia_codigo ? ` · código <b>${e(x.guia_codigo)}</b>` : ''}${x.guia ? ` · orden ${e(x.guia)}` : ''} · pedido #${x.number}</div>
          ${x.last_preview ? `<div class="cobsub muted">${x.last_dir === 'out' ? 'Tú: ' : ''}${e(String(x.last_preview).slice(0, 90))}</div>` : ''}
        </div>
        <div class="cobside"><b class="${x.saldo ? '' : 'gpos'}">${x.saldo ? soles(x.saldo) : 'Pagado'}</b><small>${x.saldo ? 'saldo' : ''}</small>
          ${x.chat_id ? `<button class="send" data-cobchat="${x.chat_id}" data-cobstore="${x.store_id}">Abrir chat</button>` : x.celular ? `<a class="iconbtn" href="https://wa.me/51${String(x.celular).replace(/\D/g, '').slice(-9)}" target="_blank" rel="noopener">WhatsApp</a>` : ''}
        </div></div>`;
    }).join('') : '<div class="empty"><b>Nada aquí</b><span>Cuando registres guías en Envíos, las clientas aparecen aquí solas.</span></div>'}</div></div>`;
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
    if (b) H.openIn(Number(b.dataset.cobstore), Number(b.dataset.cobchat));
  };
}
