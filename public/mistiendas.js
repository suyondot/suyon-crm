// «Mis tiendas» (9 dic 2026, pedido de Jordan): cuáles cuentan como suyas en «Todas mis tiendas» (Reportes,
// Publicidad y ganancia) y en el Control de guías. Se eligen a mano; si no eligió, la regla de siempre
// (las de su empresa menos las que maneja otra persona).
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export const candidatas = (me) => (me?.stores || []).filter((s) => !s.company_blocked && (s.role === 'tienda' || s.role === 'dueno'));
export function misTiendasDe(me) {
  const base = candidatas(me);
  const el = me?.user?.mis_tiendas;
  if (Array.isArray(el) && el.length) return base.filter((s) => el.includes(s.id));
  return base.filter((s) => s.role === 'tienda' || !s.ia_ajena);
}

// Panel con casillas (se abre con «✏️ Elegir mis tiendas»)
export function elegirHtml(me) {
  const sel = new Set(misTiendasDe(me).map((s) => s.id));
  return `<div class="cobup mtpick"><div class="cobuph"><b>✏️ ¿Cuáles tiendas son tuyas?</b><button class="iconbtn sm" data-mtx>Cerrar</button></div>
    <p class="note" style="margin:0 0 8px">Solo estas se suman en «Todas mis tiendas» (Reportes, Publicidad y ganancia) y salen en el Control de guías.</p>
    <div class="mtlist">${candidatas(me).map((s) => `<label class="cgrow"><input type="checkbox" data-mtid="${s.id}" ${sel.has(s.id) ? 'checked' : ''}><span><b>${esc(s.name)}</b>${s.phone_display ? ` <small class="note">${esc(s.phone_display)}</small>` : ''}</span></label>`).join('')}</div>
    <div style="display:flex;gap:8px;margin-top:8px"><button class="iconbtn btn-solid" data-mtsave>Guardar</button></div></div>`;
}

export async function guardarElegidas(root, H) {
  const ids = [...root.querySelectorAll('[data-mtid]')].filter((x) => x.checked).map((x) => Number(x.dataset.mtid));
  if (!ids.length) return H.toast('Elige al menos una tienda');
  const me = await H.api('PUT', '/me/mis-tiendas', { ids });
  H.S.me.user = me.user;
  H.toast(`Listo: ${ids.length} tienda${ids.length === 1 ? '' : 's'} tuya${ids.length === 1 ? '' : 's'}`);
}
