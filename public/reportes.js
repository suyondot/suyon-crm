// Reportes: números rápidos de la tienda con gráficos simples
import { misTiendasDe, candidatas, elegirHtml, guardarElegidas } from './mistiendas.js';
import { metaAdsCard } from './metaads.js';
let H;
export function initReportes(ctx) {
  H = ctx;
}
const e = (s) => H.esc(s);
const R = { gscope: 'tienda', range: 'hoy', desde: null, hasta: null, data: null, metric: 'ventas', wmetric: 'pedidos', storeId: null, canal: null, loading: false, view: 'resumen', ad: '', zona: '', open: null };
const web = () => H.store()?.canal === 'shopify';
const money = (n) => `S/${Number(n || 0).toLocaleString('es-PE', { maximumFractionDigits: 2 })}`;
const fmt = (n) => Number(n || 0).toLocaleString('es-PE');
const pct = (x) => (x == null ? '—' : `${(x * 100).toFixed(x > 0 && x < 0.1 ? 1 : 0)} %`);

function localDay(offsetDays = 0, tz) {
  const d = new Date(Date.now() + offsetDays * 864e5);
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

function rangeDates() {
  const tz = H.store()?.timezone || 'America/Lima';
  if (R.range === 'hoy') return [localDay(0, tz), localDay(0, tz)];
  if (R.range === 'ayer') return [localDay(-1, tz), localDay(-1, tz)];
  if (R.range === '7') return [localDay(-6, tz), localDay(0, tz)];
  if (R.range === '30') return [localDay(-29, tz), localDay(0, tz)];
  return [R.desde, R.hasta];
}

export function resetReportes() {
  R.storeId = null;
  R.data = null;
}

// Mis tiendas: las que son de esta persona (el dueño no suma las tiendas de otras personas)
const misTiendas = () => misTiendasDe(H.S.me);
const todas = () => R.gscope === 'todas' && misTiendas().length > 1;
// Vistas: Resumen · Embudo (solo mensajes) · Dinero (solo quien maneja la tienda)
const views = () => todas()
  ? [['resumen', 'Resumen'], ...(misTiendas().some((s) => s.canal !== 'shopify') ? [['embudo', 'Embudo']] : []), ['dinero', '💰 Dinero'], ['ganancia', '📣 Publicidad y ganancia']]
  : [['resumen', 'Resumen'], ...(web() ? [] : [['embudo', 'Embudo']]), ...(H.owner?.() ? [['dinero', '💰 Dinero'], ['ganancia', '📣 Publicidad y ganancia']] : [])];

export async function renderReportes(content) {
  if (!views().some(([k]) => k === R.view)) R.view = 'resumen';
  if (R.storeId !== H.S.storeId || R.canal !== web()) {
    R.storeId = H.S.storeId;
    R.canal = web();
    R.data = null;
  }
  const [d0, d1] = rangeDates();
  if (!R.desde) [R.desde, R.hasta] = [d0, d1];
  content.innerHTML = `<div class="rep">
    ${gscopeBar()}
    <div class="rephead">
      ${views().length > 1 ? `<div class="seg" role="tablist" aria-label="Vista">${views().map(([k, l]) => `<button data-rv="${k}" aria-pressed="${R.view === k}">${l}</button>`).join('')}</div>` : ''}
      <div class="seg" role="tablist" aria-label="Periodo">${[['hoy', 'Hoy'], ['ayer', 'Ayer'], ['7', '7 días'], ['30', '30 días'], ['rango', 'Elegir fechas']].map(([k, l]) => `<button data-rr="${k}" aria-pressed="${R.range === k}">${l}</button>`).join('')}</div>
      <div class="repdates" ${R.range === 'rango' ? '' : 'hidden'}><input type="date" id="rd0" value="${e(R.desde)}" aria-label="Desde"><span>a</span><input type="date" id="rd1" value="${e(R.hasta)}" aria-label="Hasta"></div>
      <span class="grow"></span><span class="note" id="repwhen"></span>
    </div>
    <div id="repbody"><div class="empty" style="padding:60px"><span class="spin"></span></div></div>
  </div>`;
  const mtp = content.querySelector('[data-mtpick]');
  if (mtp) mtp.onclick = () => ((R.pick = !R.pick), renderReportes(content));
  const mtx = content.querySelector('[data-mtx]');
  if (mtx) mtx.onclick = () => ((R.pick = false), renderReportes(content));
  const mts = content.querySelector('[data-mtsave]');
  if (mts) mts.onclick = async () => {
    try {
      await guardarElegidas(content, H);
      R.pick = false;
      R.data = null;
      renderReportes(content);
    } catch (er) {
      H.toast(er.message);
    }
  };
  content.querySelectorAll('[data-gscope]').forEach((b) => (b.onclick = () => {
    if (R.gscope === b.dataset.gscope) return;
    R.gscope = b.dataset.gscope;
    R.data = null;
    renderReportes(content);
  }));
  content.querySelector('.rephead').onclick = (ev) => {
    const v = ev.target.closest('[data-rv]');
    if (v) {
      R.view = v.dataset.rv;
      R.data = null;
      return renderReportes(content);
    }
    const b = ev.target.closest('[data-rr]');
    if (!b) return;
    R.range = b.dataset.rr;
    if (R.range !== 'rango') [R.desde, R.hasta] = rangeDates();
    renderReportes(content);
  };
  for (const id of ['rd0', 'rd1']) H.$('#' + id).onchange = () => {
    R.desde = H.$('#rd0').value;
    R.hasta = H.$('#rd1').value;
    if (R.desde && R.hasta) load();
  };
  if (R.data) draw();
  await load();
}

async function load() {
  const [desde, hasta] = R.range === 'rango' ? [R.desde, R.hasta] : rangeDates();
  R.loading = true;
  try {
    const emb = !web() && R.view === 'embudo';
    const din = R.view === 'dinero';
    const gan = R.view === 'ganancia';
    const extra = emb ? `&ad=${encodeURIComponent(R.ad)}&zona=${R.zona}` : '';
    const all = todas();
    R.data = all
      ? await H.api('GET', gan ? `/ganancia-total?desde=${desde}&hasta=${hasta}` : `/reportes-total?tipo=${R.view}&desde=${desde}&hasta=${hasta}`)
      : await H.api('GET', `/stores/${H.S.storeId}/${gan ? 'ganancia' : din ? 'dinero' : web() ? 'reporte-web' : emb ? 'embudo' : 'reporte'}?desde=${desde}&hasta=${hasta}${extra}`);
    R.data._web = !all && web();
    R.data._embudo = R.view === 'embudo' && (all || !web());
    R.data._dinero = din;
    R.data._ganancia = gan;
    R.data._todas = all;
  } catch (er) {
    const b = H.$('#repbody');
    if (b) b.innerHTML = `<div class="err">${e(er.message)}</div>`;
    R.loading = false;
    return;
  }
  R.loading = false;
  draw();
}

function tile(label, value, sub, cls = '') {
  return `<div class="rtile ${cls}"><span class="rtl">${e(label)}</span><b class="rtv">${value}</b>${sub ? `<span class="rts">${sub}</span>` : ''}</div>`;
}

// Barras horizontales: un solo color, valor al final de cada barra
function hbars(list, { unit = '', empty = 'Todavía no hay datos', max } = {}) {
  if (!list.length) return `<p class="note rempty">${e(empty)}</p>`;
  const m = max || Math.max(...list.map((x) => x.value), 1);
  const total = list.reduce((a, x) => a + x.value, 0);
  return `<ul class="hbars">${list.map((x) => {
    const w = Math.max(2, (x.value / m) * 100);
    const share = total ? Math.round((x.value / total) * 100) : 0;
    return `<li title="${e(x.name)}: ${fmt(x.value)}${unit} (${share} %)"><span class="hbn">${e(x.name)}</span><span class="hbt"><i class="${x.name === 'Sin dato' ? 'mute' : ''}" style="width:${w}%"></i></span><span class="hbv">${fmt(x.value)}<small>${share} %</small></span></li>`;
  }).join('')}</ul>`;
}

// Columnas por hora o por día, con tooltip al pasar el mouse
function vbars(series, metric) {
  const vals = series.map((s) => s[metric] || 0);
  const m = Math.max(...vals, 1);
  const names = { ventas: 'ventas', chats: 'conversaciones', mensajes: 'mensajes' };
  const step = series.length > 16 ? Math.ceil(series.length / 10) : series.length > 12 ? 2 : 1;
  const ticks = [m, Math.round(m / 2)].filter((v, i, a) => v > 0 && a.indexOf(v) === i);
  return `<div class="vchart" role="img" aria-label="${e(names[metric])} por ${series.length === 24 ? 'hora' : 'día'}">
    <div class="vgrid">${ticks.map((t) => `<span style="bottom:${(t / m) * 100}%"><em>${fmt(t)}</em></span>`).join('')}</div>
    <div class="vcols">${series.map((s, i) => `<div class="vcol" tabindex="0" data-tip="${e(s.label)} · ${fmt(s[metric])} ${names[metric]}"><i style="height:${s[metric] ? Math.max(2, (s[metric] / m) * 100) : 0}%"></i><span>${i % step === 0 ? e(s.label) : ''}</span></div>`).join('')}</div>
    <div class="vtip" hidden></div></div>`;
}

function draw() {
  const box = H.$('#repbody');
  const d = R.data;
  if (!box || !d) return;
  if (d._ganancia) return drawGanancia(box, d);
  if (d._todas && d._dinero) return drawDineroTodas(box, d);
  if (d._todas && d._embudo) return drawEmbudoTodas(box, d);
  if (d._todas) return drawResumenTodas(box, d);
  if (d._dinero) return drawDinero(box, d);
  if (d._web) return drawWeb(box, d);
  if (d._embudo) return drawEmbudo(box, d);
  const t = d.totales;
  const when = H.$('#repwhen');
  if (when) when.textContent = d.desde === d.hasta ? new Date(d.desde + 'T12:00').toLocaleDateString('es-PE', { weekday: 'long', day: 'numeric', month: 'long' }) : `${d.desde.slice(8)}/${d.desde.slice(5, 7)} al ${d.hasta.slice(8)}/${d.hasta.slice(5, 7)}`;
  const lp = t.lima + t.provincia;
  const metricNames = [['ventas', 'Ventas'], ['chats', 'Conversaciones'], ['mensajes', 'Mensajes']];
  box.innerHTML = `
    <div class="rtiles">
      ${tile('Mensajes recibidos', fmt(t.mensajes), 'de tus clientas')}
      ${tile('Conversaciones nuevas', fmt(t.chats), `${fmt(t.chats_anuncio)} por anuncio`)}
      ${tile(d.fuente === 'pedidos' ? 'Pedidos' : 'Ventas cerradas', fmt(t.ventas), d.fuente === 'pedidos' ? `${fmt(t.unidades)} pantalones · S/${fmt(t.monto)}` : `${fmt(t.unidades)} pantalones`, 'hi')}
      ${tile('Tasa de cierre', pct(t.tasa), 'ventas ÷ conversaciones nuevas')}
      ${tile('Lima', fmt(t.lima), lp ? `${Math.round((t.lima / lp) * 100)} % de las ventas` : '—')}
      ${tile('Provincia', fmt(t.provincia), lp ? `${Math.round((t.provincia / lp) * 100)} % de las ventas` : '—')}
      ${d.fuente === 'pedidos' ? tile('Entregados', fmt(t.entregados), t.ventas ? `${Math.round((t.entregados / t.ventas) * 100)} % de los pedidos` : '—') + tile('Rechazados o no recogidos', fmt(t.perdidos), t.ventas ? `${Math.round((t.perdidos / t.ventas) * 100)} % de los pedidos` : '—') : ''}
    </div>
    <section class="rcard rwide"><div class="rch"><h3>${d.oneDay ? 'Por hora' : 'Por día'}</h3>
      <div class="seg sm" role="tablist">${metricNames.map(([k, l]) => `<button data-rm="${k}" aria-pressed="${R.metric === k}">${l}</button>`).join('')}</div></div>
      ${vbars(d.series, R.metric)}</section>
    <div class="rgrid">
      <section class="rcard only-ropa"><h3>Tallas más vendidas</h3><p class="rsub">Pantalones por talla</p>${hbars(d.tallas, { unit: ' pantalones' })}</section>
      <section class="rcard only-ropa"><h3>Colores más vendidos</h3><p class="rsub">Pantalones por color</p>${hbars(d.colores, { unit: ' pantalones' })}</section>
      <section class="rcard"><h3>Promociones</h3><p class="rsub">${H.store?.()?.rubro === 'simple' ? 'Cuántas unidades llevó cada clienta' : 'Cuántos pantalones llevó cada clienta'}</p>${hbars(d.promos, { unit: ' ventas' })}</section>
      <section class="rcard"><h3>Distritos y ciudades</h3><p class="rsub">Dónde se vendió más</p>${hbars(d.lugares, { unit: ' ventas' })}</section>
    </div>
    <section class="rcard rwide"><h3>Anuncios</h3><p class="rsub">Qué anuncio trajo conversaciones, cuántas ventas se confirmaron y cuántas se entregaron</p>
      ${d.anuncios.length ? `<div class="rtable"><table><thead><tr><th>Anuncio</th><th class="r">Conversaciones</th><th class="r">Ventas confirmadas</th>${d.fuente === 'pedidos' ? '<th class="r">Entregadas</th><th class="r">Monto</th>' : ''}<th>Tasa de cierre</th></tr></thead><tbody>
        ${d.anuncios.map((a) => `<tr><td><b>${e(a.name)}</b>${a.id ? `<small class="mono">ID ${e(a.id)}</small>` : ''}</td><td class="r mono">${fmt(a.chats)}</td><td class="r mono"><b>${fmt(a.ventas)}</b></td>${d.fuente === 'pedidos' ? `<td class="r mono">${fmt(a.entregadas)}</td><td class="r mono">S/${fmt(Math.round(a.monto))}</td>` : ''}
          <td><span class="rrate"><i style="width:${a.tasa == null ? 0 : Math.min(100, a.tasa * 100)}%"></i></span><span class="mono">${pct(a.tasa)}</span></td></tr>`).join('')}</tbody></table></div>` : '<p class="note rempty">Todavía no hay conversaciones en este periodo.</p>'}
    </section>
    <section class="rcard rwide"><h3>Llamadas</h3><div class="rtiles sm">
      ${tile('Cerró', fmt(d.llamadas.cerro), '')}${tile('Lo piensa', fmt(d.llamadas.lo_piensa), '')}${tile('No contestó', fmt(d.llamadas.no_contesto), '')}</div></section>
    <p class="note rnote">${d.fuente === 'pedidos'
      ? 'Ventas = pedidos creados en este periodo (sin contar los cancelados), de la IA, de Shopify o hechos a mano. Talla, colores y cantidad salen de los productos de cada pedido.'
      : `Ventas = chats que recibieron la etiqueta COMPRÓ, ✅ LIMA o ✅ PROVINCIA en este periodo. Talla, colores, cantidad y distrito salen de los datos que guardó el bot (los puedes corregir en Clientes). Apenas crees tu primer pedido, los reportes salen de Pedidos.${t.sin_destino ? ` ${fmt(t.sin_destino)} venta(s) sin saber si es Lima o provincia.` : ''}`}</p>`;
  box.querySelector('.rch .seg').onclick = (ev) => {
    const b = ev.target.closest('[data-rm]');
    if (!b) return;
    R.metric = b.dataset.rm;
    draw();
  };
  chartTips(box);
}

function chartTips(box) {
  const chart = box.querySelector('.vchart');
  if (!chart) return;
  const tip = chart.querySelector('.vtip');
  const show = (col) => {
    if (!col) return (tip.hidden = true);
    tip.textContent = col.dataset.tip;
    tip.hidden = false;
    const cr = chart.getBoundingClientRect();
    const r = col.getBoundingClientRect();
    tip.style.left = Math.min(Math.max(r.left - cr.left + r.width / 2, 60), cr.width - 60) + 'px';
  };
  chart.addEventListener('mouseover', (ev) => show(ev.target.closest('.vcol')));
  chart.addEventListener('focusin', (ev) => show(ev.target.closest('.vcol')));
  chart.addEventListener('mouseleave', () => show(null));
}

// Tiendas que venden por Shopify: pedidos de la web, confirmados por WhatsApp y carritos abandonados
function drawWeb(box, d) {
  const t = d.totales;
  const k = d.carritos;
  const when = H.$('#repwhen');
  if (when) when.textContent = d.desde === d.hasta ? new Date(d.desde + 'T12:00').toLocaleDateString('es-PE', { weekday: 'long', day: 'numeric', month: 'long' }) : `${d.desde.slice(8)}/${d.desde.slice(5, 7)} al ${d.hasta.slice(8)}/${d.hasta.slice(5, 7)}`;
  const lp = t.lima + t.provincia;
  const names = [['pedidos', 'Pedidos'], ['confirmados', 'Confirmados'], ['carritos', 'Carritos abandonados']];
  const series = d.series.map((x) => ({ ...x }));
  box.innerHTML = `
    <div class="rtiles">
      ${tile('Pedidos recibidos', fmt(t.pedidos), `${fmt(t.web)} de la web${t.manual ? ` · ${fmt(t.manual)} a mano` : ''}`, 'hi')}
      ${tile('Confirmados', fmt(t.confirmados), `${pct(t.tasa_confirma)} de los pedidos`)}
      ${tile('Por confirmar', fmt(t.por_confirmar), 'esperan respuesta de la clienta')}
      ${tile('Cancelados', fmt(t.cancelados), t.pedidos ? `${Math.round((t.cancelados / t.pedidos) * 100)} % de los pedidos` : '—')}
      ${tile('Vendido', money(t.monto), t.ticket ? `ticket promedio ${money(t.ticket)}` : '—')}
      ${tile('Entregados', fmt(t.entregados), t.confirmados ? `${pct(t.tasa_entrega)} de los confirmados${t.perdidos ? ` · ${fmt(t.perdidos)} rechazados` : ''}` : '—')}
      ${tile('Carritos abandonados', fmt(k.abandonados), k.abandonados ? `${money(k.monto_perdido)} sin recuperar` : 'nadie dejó su compra a medias')}
      ${tile('Carritos recuperados', fmt(k.recuperados), k.abandonados ? `${pct(k.tasa)} · ${money(k.monto_recuperado)}` : '—')}
      ${tile('Lima', fmt(t.lima), lp ? `${Math.round((t.lima / lp) * 100)} % de los pedidos` : '—')}
      ${tile('Provincia', fmt(t.provincia), lp ? `${Math.round((t.provincia / lp) * 100)} % de los pedidos` : '—')}
    </div>
    <section class="rcard rwide"><div class="rch"><h3>${d.oneDay ? 'Por hora' : 'Por día'}</h3>
      <div class="seg sm" role="tablist">${names.map(([key, l]) => `<button data-rw="${key}" aria-pressed="${R.wmetric === key}">${l}</button>`).join('')}</div></div>
      ${vbarsWeb(series, R.wmetric, Object.fromEntries(names))}</section>
    <div class="rgrid">
      <section class="rcard"><h3>Productos más vendidos</h3><p class="rsub">Unidades en pedidos no cancelados</p>${hbars(d.productos, { unit: ' unidades' })}</section>
      <section class="rcard"><h3>Promociones</h3><p class="rsub">Cuántas unidades llevó cada clienta</p>${hbars(d.promos, { unit: ' pedidos' })}</section>
      <section class="rcard only-ropa"><h3>Tallas</h3><p class="rsub">Unidades por talla</p>${hbars(d.tallas, { unit: ' unidades' })}</section>
      <section class="rcard only-ropa"><h3>Colores</h3><p class="rsub">Unidades por color</p>${hbars(d.colores, { unit: ' unidades' })}</section>
      <section class="rcard"><h3>Distritos y ciudades</h3><p class="rsub">A dónde se envió más</p>${hbars(d.lugares, { unit: ' pedidos' })}</section>
      <section class="rcard"><h3>Carritos abandonados</h3><p class="rsub">Qué pasó con cada uno</p>${hbars([
        { name: 'Volvieron y compraron', value: k.recuperados },
        { name: 'Se les avisó, no compraron', value: Math.max(0, k.avisados - k.recuperados_aviso) },
        { name: 'Sin aviso todavía', value: Math.max(0, k.abandonados - k.avisados - (k.recuperados - k.recuperados_aviso)) },
      ].filter((x) => x.value), { unit: ' carritos', empty: 'No hubo carritos abandonados' })}</section>
      <section class="rcard"><h3>Avisos por WhatsApp</h3><p class="rsub">Mensajes automáticos que salieron</p>${hbars(d.avisos, { unit: ' mensajes', empty: 'No salió ningún aviso (enciéndelos en Configuración → Shopify)' })}</section>
    </div>
    <p class="note rnote">Pedidos = los que entraron en este periodo (de tu web o hechos a mano). Confirmados = los que pasaron de «Nuevo» (la clienta tocó «Sí, confirmo» o tu asesora lo confirmó). Carrito recuperado = la clienta dejó su compra a medias y después compró.</p>`;
  box.querySelector('.rch .seg').onclick = (ev) => {
    const b = ev.target.closest('[data-rw]');
    if (!b) return;
    R.wmetric = b.dataset.rw;
    draw();
  };
  chartTips(box);
}

function vbarsWeb(series, metric, names) {
  const vals = series.map((s) => s[metric] || 0);
  const m = Math.max(...vals, 1);
  const step = series.length > 16 ? Math.ceil(series.length / 10) : series.length > 12 ? 2 : 1;
  const ticks = [m, Math.round(m / 2)].filter((v, i, a) => v > 0 && a.indexOf(v) === i);
  const name = names[metric].toLowerCase();
  return `<div class="vchart" role="img" aria-label="${e(name)} por ${series.length === 24 ? 'hora' : 'día'}">
    <div class="vgrid">${ticks.map((t) => `<span style="bottom:${(t / m) * 100}%"><em>${fmt(t)}</em></span>`).join('')}</div>
    <div class="vcols">${series.map((s, i) => `<div class="vcol" tabindex="0" data-tip="${e(s.label)} · ${fmt(s[metric])} ${e(name)}"><i style="height:${s[metric] ? Math.max(2, (s[metric] / m) * 100) : 0}%"></i><span>${i % step === 0 ? e(s.label) : ''}</span></div>`).join('')}</div>
    <div class="vtip" hidden></div></div>`;
}

/* ---------------- Embudo: hasta qué paso llega cada conversación ---------------- */
const ago = (t) => {
  if (!t) return '';
  const m = Math.round((Date.now() - t) / 60000);
  return m < 60 ? `hace ${m} min` : m < 1440 ? `hace ${Math.round(m / 60)} h` : `hace ${Math.round(m / 1440)} d`;
};

function drawEmbudo(box, d) {
  const when = H.$('#repwhen');
  if (when) when.textContent = d.desde === d.hasta ? new Date(d.desde + 'T12:00').toLocaleDateString('es-PE', { weekday: 'long', day: 'numeric', month: 'long' }) : `${d.desde.slice(8)}/${d.desde.slice(5, 7)} al ${d.hasta.slice(8)}/${d.hasta.slice(5, 7)}`;
  const top = d.etapas[0]?.n || 0;
  const zonas = [['', 'Todas'], ['lima', 'Lima'], ['provincia', 'Provincia']];
  box.innerHTML = `
    <div class="embf">
      <label class="embsel"><span>Anuncio</span><select id="embad">
        <option value="">Todos</option><option value="con" ${R.ad === 'con' ? 'selected' : ''}>Solo los que vinieron por anuncio</option><option value="sin" ${R.ad === 'sin' ? 'selected' : ''}>Sin anuncio</option>
        ${d.anuncios.map((a) => `<option value="${e(a.id)}" ${R.ad === a.id ? 'selected' : ''}>${e(a.name)} (${fmt(a.n)})</option>`).join('')}
      </select></label>
      <div class="seg sm" role="tablist" aria-label="Destino">${zonas.map(([k, l]) => `<button data-ez="${k}" aria-pressed="${R.zona === k}">${l}</button>`).join('')}</div>
    </div>
    ${!top ? '<p class="note rempty">Todavía no hay conversaciones nuevas en este periodo.</p>' : `
    ${d.peor ? `<div class="embtip">💡 Donde más se quedan: <b>${e(d.peor.label)}</b> → ${fmt(d.peor.quedaron)} no llegaron a «${e(d.peor.sig)}». Revisa el texto de ese paso.</div>` : ''}
    <section class="rcard rwide"><h3>Embudo</h3><p class="rsub">${fmt(top)} conversaciones nuevas. Toca un paso para ver los chats que se quedaron ahí.</p>
      <ol class="emb">${d.etapas.map((x, j) => `
        <li class="${R.open === x.key ? 'open' : ''}">
          <button class="embrow" data-eo="${x.key}" ${x.quedaron ? '' : 'disabled'} aria-expanded="${R.open === x.key}">
            <span class="embn">${j + 1}. ${e(x.label)}</span>
            <span class="embbar"><i style="width:${top ? Math.max(1.5, (x.n / top) * 100) : 0}%"></i></span>
            <span class="embv"><b>${fmt(x.n)}</b><small>${pct(x.del_total)}</small></span>
            <span class="embq">${x.quedaron ? `se quedaron <b>${fmt(x.quedaron)}</b>${x.de_arriba != null ? '' : ''}` : ''}</span>
          </button>
          ${R.open === x.key ? `<div class="embchats">${x.chats.length ? x.chats.map((c) => `<button class="embchat" data-ec="${c.id}"><b>${e(c.nombre || '+' + c.wa)}</b>${c.pausa ? ' <span class="bpz">⏸️ En pausa</span>' : ''}<span>${e(String(c.ultimo).slice(0, 90))}</span><small>${ago(c.at)}</small></button>`).join('') : '<p class="note">Sin chats.</p>'}${x.quedaron > x.chats.length ? `<p class="note">Se muestran los ${x.chats.length} más recientes.</p>` : ''}</div>` : ''}
        </li>`).join('')}</ol>
    </section>`}
    <section class="rcard rwide"><h3>Seguimientos</h3><p class="rsub">A cuántas se les mandó cada seguimiento y cuántas respondieron después (revivieron)</p>
      ${d.seguimientos.length ? `<div class="rtable"><table><thead><tr><th>Seguimiento</th><th>Qué manda</th><th class="r">Enviados</th><th class="r">Revivieron</th><th>Tasa</th></tr></thead><tbody>
        ${d.seguimientos.map((x) => `<tr><td><b>${e(x.seq)}</b><small>Paso ${e(x.paso)} · ${e(x.cuando)}</small></td><td>${e(x.que)}</td><td class="r mono">${fmt(x.enviados)}${x.fallidos ? `<small class="err-t">${fmt(x.fallidos)} fallaron</small>` : ''}</td><td class="r mono"><b>${fmt(x.revivieron)}</b></td>
          <td><span class="rrate"><i style="width:${x.tasa == null ? 0 : Math.min(100, x.tasa * 100)}%"></i></span><span class="mono">${pct(x.tasa)}</span></td></tr>`).join('')}</tbody></table></div>` : '<p class="note rempty">No se mandaron seguimientos en este periodo.</p>'}
    </section>
    <p class="note rnote">Cuenta las conversaciones que empezaron en el periodo y el paso más alto al que llegó cada una, según lo que guardó el bot (talla, colores, distrito, datos), el formulario que recibió y sus pedidos. «Revivieron» = respondieron después de ese seguimiento.</p>`;
  box.querySelector('#embad').onchange = (ev) => {
    R.ad = ev.target.value;
    R.open = null;
    load();
  };
  box.onclick = (ev) => {
    const z = ev.target.closest('[data-ez]');
    if (z) {
      R.zona = z.dataset.ez;
      R.open = null;
      return load();
    }
    const o = ev.target.closest('[data-eo]');
    if (o) {
      R.open = R.open === o.dataset.eo ? null : o.dataset.eo;
      return draw();
    }
    const c = ev.target.closest('[data-ec]');
    if (c && H.goChat) H.goChat(Number(c.dataset.ec));
  };
}

/* ---------------- Dinero: cuánto entró, ticket medio, promociones, adelantos y proyección ---------------- */
function drawDinero(box, d) {
  const t = d.totales;
  const p = d.proyeccion;
  const when = H.$('#repwhen');
  if (when) when.textContent = d.desde === d.hasta ? new Date(d.desde + 'T12:00').toLocaleDateString('es-PE', { weekday: 'long', day: 'numeric', month: 'long' }) : `${d.desde.slice(8)}/${d.desde.slice(5, 7)} al ${d.hasta.slice(8)}/${d.hasta.slice(5, 7)}`;
  const top = d.top_promo;
  const lp = t.lima.n + t.provincia.n;
  const flecha = (x) => (x == null ? '' : `<b class="${x >= 0 ? 'up' : 'down'}">${x >= 0 ? '▲' : '▼'} ${Math.abs(Math.round(x * 100))} %</b>`);
  const mx = Math.max(...d.semanas.map((s) => s.monto), 1);
  const metric = R.dmetric || 'monto';
  const series = d.series.map((s) => ({ ...s, monto: Math.round(s.monto) }));
  box.innerHTML = `
    <div class="rtiles">
      ${tile('Vendido (bruto)', money(t.bruto), `${fmt(t.ventas)} ${t.ventas === 1 ? 'venta agendada' : 'ventas agendadas'} · ${fmt(t.unidades)} prendas`, 'hi')}
      ${tile('Ticket medio', money(t.ticket), t.ventas ? `${t.prendas.toFixed(1)} prendas por pedido` : '—')}
      ${tile('Promo más vendida', top ? e(top.name) : '—', top ? `${fmt(top.n)} pedidos · ${pct(top.share)}` : 'todavía no hay ventas')}
      ${tile('Adelantos', money(t.adelantos.monto), `${fmt(t.adelantos.n)} ${t.adelantos.n === 1 ? 'adelanto' : 'adelantos'} cobrados`)}
      ${tile('Ya cobrado', money(t.cobrado), `entregados/recogidos (${fmt(t.entregados.n)}) + adelantos`)}
      ${tile('Por cobrar', money(t.por_cobrar), 'lo que falta que pague al recibir o recoger')}
      ${tile('Lima', money(t.lima.monto), lp ? `${fmt(t.lima.n)} ventas · ${Math.round((t.lima.n / lp) * 100)} %` : '—')}
      ${tile('Provincia', money(t.provincia.monto), lp ? `${fmt(t.provincia.n)} ventas · ${Math.round((t.provincia.n / lp) * 100)} %` : '—')}
      ${tile('Se cayeron', money(t.cayeron.monto), t.cayeron.n ? `${fmt(t.cayeron.n)} rechazados o no recogidos` : 'ninguno')}
      ${tile('Sin agendar', money(t.sin_agendar.monto), t.sin_agendar.n ? `${fmt(t.sin_agendar.n)} pedidos esperan ✅ o el adelanto` : 'ninguno')}
    </div>
    <section class="rcard rwide"><div class="rch"><h3>${d.oneDay ? 'Por hora' : 'Por día'}</h3>
      <div class="seg sm" role="tablist">${[['monto', 'Soles'], ['ventas', 'Ventas']].map(([k, l]) => `<button data-rd="${k}" aria-pressed="${metric === k}">${l}</button>`).join('')}</div></div>
      ${vbarsWeb(series, metric, { monto: 'Soles', ventas: 'Ventas' })}</section>
    <div class="rgrid">
      <section class="rcard"><h3>Promociones</h3><p class="rsub">Qué promo compran más y cuánta plata deja cada una</p>
        ${d.promos.length ? `<div class="rtable"><table><thead><tr><th>Promo</th><th class="r">Pedidos</th><th class="r">%</th><th class="r">Soles</th><th class="r">Ticket</th></tr></thead><tbody>
          ${d.promos.map((x) => `<tr${top && x.qty === top.qty ? ' class="best"' : ''}><td>${e(x.name)}</td><td class="r mono">${fmt(x.n)}</td><td class="r mono">${pct(x.share)}</td><td class="r mono">${money(x.monto)}</td><td class="r mono">${money(x.n ? x.monto / x.n : 0)}</td></tr>`).join('')}
        </tbody></table></div>` : '<p class="note rempty">Todavía no hay ventas agendadas en este periodo.</p>'}</section>
      <section class="rcard"><h3>Productos</h3><p class="rsub">Soles por producto</p>${hbars(d.productos.map((x) => ({ name: x.name, value: Math.round(x.monto) })), { unit: ' soles', empty: 'Todavía no hay ventas' })}</section>
    </div>
    <section class="rcard rwide"><h3>Cómo vas por semana</h3><p class="rsub">Vendido (bruto) de lunes a domingo, últimas 8 semanas</p>
      <div class="wkbars">${d.semanas.map((s) => `<div class="wk${s.actual ? ' now' : ''}" title="Semana del ${e(s.label)}: ${money(s.monto)} · ${fmt(s.ventas)} ventas"><span class="wkv">${s.monto ? money(Math.round(s.monto)) : ''}</span><i style="height:${s.monto ? Math.max(3, (s.monto / mx) * 100) : 0}%"></i><span class="wkl">${s.actual ? 'Esta' : e(s.label)}</span></div>`).join('')}</div>
      <p class="note" style="margin:10px 0 0">Esta semana llevas <b>${money(p.semana_actual)}</b> en ${p.semana_dias} ${p.semana_dias === 1 ? 'día' : 'días'}. A este ritmo cerrarías en <b>~${money(Math.round(p.semana_ritmo))}</b> (la semana pasada: ${money(p.semana_anterior)}).</p></section>
    <section class="rcard rwide"><h3>Proyección de la próxima semana</h3>
      <p class="rsub">Últimos 7 días: <b>${money(p.ultimos7)}</b> (${money(Math.round(p.promedio_dia))} al día, ticket ${money(p.ticket7)}) ${flecha(p.cambio)} vs los 7 días anteriores</p>
      <div class="rtiles">
        ${tile('Si sigues igual', `~${money(Math.round(p.proxima))}`, 'misma pauta, mismo cierre', 'hi')}
        ${tile('Si duplicas la pauta', `~${money(Math.round(p.x2))}`, 'el doble de clientas')}
        ${tile('Si triplicas la pauta', `~${money(Math.round(p.x3))}`, 'el triple de clientas')}
      </div>
      <p class="note" style="margin:8px 0 0">Es una cuenta simple: supone que con más pauta llegan más clientas y cierran igual que hoy. Al escalar, el costo por venta suele subir y la tasa de cierre bajar, así que tómalo como el máximo posible, no como promesa.</p></section>
    <p class="note rnote">Vendido (bruto) = el total completo de cada pedido agendado (✅ LIMA, ✅ PROVINCIA o pago validado), aunque solo haya pagado el adelanto. Ya cobrado = pedidos entregados o recogidos + los adelantos de los que todavía no llegan. Se cuentan los pedidos creados en el periodo.</p>`;
  const sg = box.querySelector('[data-rd]')?.parentElement;
  if (sg) sg.onclick = (ev) => {
    const b = ev.target.closest('[data-rd]');
    if (!b) return;
    R.dmetric = b.dataset.rd;
    drawDinero(box, d);
  };
  chartTips(box);
}

/* ---------------- Publicidad y ganancia: gasto de Meta/TikTok por día, CPA real y ganancia estimada ---------------- */
const soles = (n) => (n == null ? '—' : `S/${Number(n).toLocaleString('es-PE', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`);
const signo = (n) => `<b class="${n >= 0 ? 'gpos' : 'gneg'}">${n < 0 ? '−' : ''}${soles(Math.abs(n))}</b>`;
const ddmm = (d) => `${d.slice(8)}/${d.slice(5, 7)}`;

// Esta tienda / Todas mis tiendas (solo si maneja más de una)
// Esta tienda / Todas mis tiendas: arriba de todos los reportes (solo si maneja más de una tienda suya)
function gscopeBar() {
  const mias = misTiendas();
  const puede = candidatas(H.S.me).length > 1;
  if (mias.length < 2 && !puede) return '';
  return `<div class="gscope" role="tablist">${mias.length > 1 ? [['tienda', `Esta tienda · ${e(H.store()?.name || '')}`], ['todas', `Todas mis tiendas (${mias.length})`]].map(([k, l]) => `<button class="chip" data-gscope="${k}" aria-pressed="${(k === 'todas') === todas()}">${l}</button>`).join('') : ''}${puede ? '<button class="chip" data-mtpick>✏️ Elegir mis tiendas</button>' : ''}</div>${R.pick ? elegirHtml(H.S.me) : ''}`;
}
function bindGscope() {}

function drawGananciaTotal(box, d) {
  const t = d.totales;
  const when = H.$('#repwhen');
  if (when) when.textContent = d.desde === d.hasta ? new Date(d.desde + 'T12:00').toLocaleDateString('es-PE', { weekday: 'long', day: 'numeric', month: 'long' }) : `${ddmm(d.desde)} al ${ddmm(d.hasta)}`;
  const faltan = d.tiendas.filter((x) => x.pedir_costo);
  const filas = d.dias.slice().reverse();
  box.innerHTML = `
    <p class="rsub" style="margin:0 0 10px">Todas tus tiendas sumadas. Cada una se calcula con sus propios costos, precios y tasa de entrega. El gasto de publicidad se anota dentro de cada tienda (en «Esta tienda»).</p>
    ${faltan.length ? `<div class="warnbox" style="margin:0 0 12px">Falta el costo de la prenda en: <b>${faltan.map((x) => e(x.name)).join(', ')}</b>. Entra a cada una en «Esta tienda» y te lo pregunta; mientras tanto su ganancia sale sin el costo.</div>` : ''}
    ${!d.hay_gasto ? '<div class="infobox" style="margin:0 0 12px">Todavía no anotas gasto en publicidad para estas fechas en ninguna tienda.</div>' : ''}
    <div class="rtiles">
      ${tile('Gasto en publicidad', soles(t.gasto), `Meta ${soles(t.meta)} · TikTok ${soles(t.tiktok)}`, 'hi')}
      ${tile('Leads', fmt(t.leads), t.cpa_lead != null ? `${soles(t.cpa_lead)} por lead` : '—')}
      ${tile('Agendados (✅)', fmt(t.agendados), t.cpa_agendado != null ? `CPA agendado: <b>${soles(t.cpa_agendado)}</b>` : 'CPA agendado: —', 'hi')}
      ${tile('Entregados / recogidos', fmt(t.entregados), `CPA entregado: <b>${soles(t.cpa_entregado)}</b>`)}
      ${tile('Vendido (agendados)', soles(t.ventas), t.roas != null ? `ROAS ${t.roas.toFixed(2)}` : '—')}
      ${tile('Ganancia estimada', signo(t.ganancia_est), `con ${fmt(t.pendientes)} por entregar`, 'hi')}
      ${tile('Ganancia ya segura', signo(t.ganancia_real), 'solo entregados, menos todo el gasto')}
      ${tile('Tasa de cierre', t.cierre != null ? pct(t.cierre) : '—', 'agendados ÷ leads')}
    </div>
    <section class="rcard rwide"><h3>Por tienda</h3>
      <div class="rtable"><table><thead><tr><th>Tienda</th><th class="r">Gasto</th><th class="r">Leads</th><th class="r">Agend.</th><th class="r">CPA agend.</th><th class="r">Entreg.</th><th class="r">Vendido</th><th class="r">ROAS</th><th class="r">Ganancia est.</th></tr></thead><tbody>
      ${d.tiendas.map((x) => `<tr><td><i class="sdot" style="background:${e(x.color || '#888')}"></i> ${e(x.name)}${x.pedir_costo ? ' <small class="gneg">falta costo</small>' : ''}</td><td class="r mono">${x.gasto ? soles(x.gasto) : '—'}</td><td class="r mono">${fmt(x.leads)}</td><td class="r mono">${fmt(x.agendados)}</td><td class="r mono">${soles(x.cpa_agendado)}</td><td class="r mono">${fmt(x.entregados)}${x.pendientes ? `<small>${x.pendientes} en camino</small>` : ''}</td><td class="r mono">${soles(x.ventas)}</td><td class="r mono">${x.roas != null ? x.roas.toFixed(2) : '—'}</td><td class="r mono">${x.gasto || x.agendados ? signo(x.ganancia_est) : '—'}</td></tr>`).join('')}
      </tbody></table></div></section>
    <section class="rcard rwide"><h3>Día por día (todas juntas)</h3>
      <div class="rtable"><table><thead><tr><th>Día</th><th class="r">Gasto</th><th class="r">Leads</th><th class="r">Agend.</th><th class="r">CPA agend.</th><th class="r">Entreg.</th><th class="r">Vendido</th><th class="r">Ganancia est.</th></tr></thead><tbody>
      ${filas.map((x) => `<tr><td>${e(ddmm(x.day))}</td><td class="r mono">${x.gasto ? soles(x.gasto) : '—'}</td><td class="r mono">${fmt(x.leads)}</td><td class="r mono">${fmt(x.agendados)}</td><td class="r mono">${soles(x.cpa_agendado)}</td><td class="r mono">${fmt(x.entregados)}</td><td class="r mono">${soles(x.ventas)}</td><td class="r mono">${x.gasto || x.agendados ? signo(x.ganancia_est) : '—'}</td></tr>`).join('')}
      </tbody></table></div></section>`;
  bindGscope(box);
}

function drawGanancia(box, d) {
  if (d._todas) return drawGananciaTotal(box, d);
  const t = d.totales;
  const co = d.costos;
  const when = H.$('#repwhen');
  if (when) when.textContent = d.desde === d.hasta ? new Date(d.desde + 'T12:00').toLocaleDateString('es-PE', { weekday: 'long', day: 'numeric', month: 'long' }) : `${ddmm(d.desde)} al ${ddmm(d.hasta)}`;
  const tz = H.store()?.timezone || 'America/Lima';
  const prod = d.producto || 'tu producto';

  // Antes de empezar: una sola pregunta por tienda (y otra vez si la tienda cambió de producto)
  if (d.pedir_costo) {
    box.innerHTML = `
      <form class="rcard rwide gask" id="g-ask">
        <h3>${d.pedir_costo === 'cambio' ? `Esta tienda ahora vende ${e(prod)}` : 'Antes de empezar, una pregunta'}</h3>
        <p class="rsub">${d.pedir_costo === 'cambio' ? `Antes el costo era de ${e(co.costo_de)}. ` : ''}Para sacarte la ganancia de <b>${e(d.tienda || 'esta tienda')}</b> necesito saber:</p>
        <label class="gq">¿Cuánto te cuesta cada ${e(prod)}?<div class="gmoney"><span>S/</span><input name="costo" inputmode="decimal" placeholder="Ej. 25.50" autofocus></div></label>
        <p class="note" style="margin:8px 0">Lo que pagas por cada prenda (a tu proveedor o lo que te cuesta hacerla). El empaque (${soles(co.packaging)}) y el envío (Lima ${soles(co.envio_lima)}, provincia ${soles(co.envio_prov)}) ya están puestos; los cambias después si quieres.</p>
        <div class="err" hidden></div><div><button class="send" type="submit">Guardar y ver mi reporte</button></div>
      </form>`;
    bindGscope(box);
    H.$('#g-ask').onsubmit = async (ev) => {
      ev.preventDefault();
      const v = ev.target.costo.value.trim().replace(',', '.');
      const er = ev.target.querySelector('.err');
      er.hidden = true;
      if (v === '' || !Number.isFinite(Number(v))) {
        er.textContent = 'Escribe el costo con números, por ejemplo 25.50';
        er.hidden = false;
        return;
      }
      try {
        await H.api('PATCH', `/stores/${H.S.storeId}/costos`, { costo: v });
        H.toast('Listo, costo guardado');
        await load();
      } catch (x) {
        er.textContent = x.message;
        er.hidden = false;
      }
    };
    return;
  }

  if (!R.gday || R.gday < d.desde || R.gday > d.hasta) R.gday = d.hasta > localDay(0, tz) ? localDay(0, tz) : d.hasta;
  const pctTasa = (x) => `${Math.round(x.v * 100)} %${x.real ? '' : ' (supuesto)'}`;
  const filas = d.dias.slice().reverse();
  box.innerHTML = `
    ${H.jefe?.() ? '<div id="g-metaads"></div>' : ''}
    <section class="rcard rwide gform"><div class="rch"><h3>Anotar gasto en publicidad · ${e(d.tienda || '')}</h3></div>
      <p class="rsub">Copia lo que gastaste ese día en el Administrador de anuncios de Meta y en TikTok Ads para esta tienda. Si cambias un monto, se reemplaza.</p>
      <div class="gfields">
        <label>Día<input type="date" id="g-day" value="${e(R.gday)}" max="${e(localDay(0, tz))}"></label>
        <label>Meta<div class="gmoney"><select id="g-mm"><option value="PEN">S/</option><option value="USD">US$</option></select><input id="g-meta" inputmode="decimal" placeholder="0.00"></div></label>
        <label>TikTok<div class="gmoney"><select id="g-tm"><option value="PEN">S/</option><option value="USD">US$</option></select><input id="g-tiktok" inputmode="decimal" placeholder="0.00"></div></label>
        <button class="send" id="g-save">Guardar gasto</button>
      </div>
      <p class="note" id="g-msg" style="margin:6px 0 0">Los montos en dólares se pasan a soles con ${soles(co.tc)} por dólar.</p></section>
    ${!d.hay_gasto ? '<div class="infobox" style="margin:0 0 12px">Todavía no anotas gasto en publicidad para estas fechas. Anótalo arriba y aquí salen el CPA y la ganancia.</div>' : ''}
    <div class="rtiles">
      ${tile('Gasto en publicidad', soles(t.gasto), `Meta ${soles(t.meta)} · TikTok ${soles(t.tiktok)}`, 'hi')}
      ${tile(web() ? 'Leads (pedidos web)' : 'Leads (chats nuevos)', fmt(t.leads), t.cpa_lead != null ? `${soles(t.cpa_lead)} por lead` : '—')}
      ${tile('Agendados (✅)', fmt(t.agendados), t.cpa_agendado != null ? `CPA agendado: <b>${soles(t.cpa_agendado)}</b>` : 'CPA agendado: —', 'hi')}
      ${tile('Entregados / recogidos', fmt(t.entregados), `CPA entregado: <b>${soles(t.cpa_entregado)}</b>${t.cpa_entregado_est != null && t.pendientes ? ` · estimado ${soles(t.cpa_entregado_est)}` : ''}`)}
      ${tile('Vendido (agendados)', soles(t.ventas), t.roas != null ? `ROAS ${t.roas.toFixed(2)} (vendes ${soles(t.roas)} por cada S/1)` : '—')}
      ${tile('Ganancia estimada', signo(t.ganancia_est), `con ${fmt(t.pendientes)} por entregar al ${pctTasa(d.tasa.lima)} Lima · ${pctTasa(d.tasa.prov)} provincia`, 'hi')}
      ${tile('Ganancia ya segura', signo(t.ganancia_real), `solo entregados${t.caidos ? ` · ${fmt(t.caidos)} se cayeron` : ''}, menos todo el gasto`)}
      ${tile('Tasa de cierre', t.cierre != null ? pct(t.cierre) : '—', 'agendados ÷ leads')}
    </div>
    <section class="rcard rwide"><h3>Día por día</h3><p class="rsub">Toca un día para corregir su gasto</p>
      <div class="rtable"><table><thead><tr><th>Día</th><th class="r">Meta</th><th class="r">TikTok</th><th class="r">Leads</th><th class="r">Agend.</th><th class="r">CPA agend.</th><th class="r">Entreg.</th><th class="r">CPA entreg.</th><th class="r">Vendido</th><th class="r">Ganancia est.</th></tr></thead><tbody>
      ${filas.map((x) => `<tr class="gday${x.day === R.gday ? ' best' : ''}" data-gd="${x.day}" tabindex="0"><td>${e(ddmm(x.day))}</td><td class="r mono">${x.meta ? soles(x.meta) : '—'}</td><td class="r mono">${x.tiktok ? soles(x.tiktok) : '—'}</td><td class="r mono">${fmt(x.leads)}</td><td class="r mono">${fmt(x.agendados)}</td><td class="r mono">${soles(x.cpa_agendado)}</td><td class="r mono">${fmt(x.entregados)}${x.pendientes ? `<small>${x.pendientes} en camino</small>` : ''}</td><td class="r mono">${soles(x.cpa_entregado)}</td><td class="r mono">${soles(x.ventas)}</td><td class="r mono">${x.gasto || x.agendados ? signo(x.ganancia_est) : '—'}</td></tr>`).join('')}
      </tbody></table></div></section>
    <form class="rcard rwide" id="g-costos"><h3>Tus costos</h3><p class="rsub">Con esto se calcula la ganancia de esta tienda.</p>
      <div class="gcost">
        <label>Costo de cada ${e(prod)}<div class="gmoney"><span>S/</span><input name="costo" inputmode="decimal" value="${co.costo ?? ''}" placeholder="0.00"></div></label>
      </div>
      <details class="gmore"><summary>Envío, empaque y otros</summary>
      <div class="gcost">
        <label>Empaque por pedido<div class="gmoney"><span>S/</span><input name="packaging" inputmode="decimal" value="${co.packaging}"></div></label>
        <label>Envío Lima (motorizado)<div class="gmoney"><span>S/</span><input name="envio_lima" inputmode="decimal" value="${co.envio_lima}"></div></label>
        <label>Envío provincia (Shalom)<div class="gmoney"><span>S/</span><input name="envio_prov" inputmode="decimal" value="${co.envio_prov}"></div></label>
        <label>Dólar a soles<div class="gmoney"><span>S/</span><input name="tc" inputmode="decimal" value="${co.tc}"></div></label>
        <label>Entrega Lima si no hay datos<div class="gmoney"><input name="tasa_lima" inputmode="decimal" value="${Math.round(co.tasa_lima * 100)}"><span>%</span></div></label>
        <label>Recojo provincia si no hay datos<div class="gmoney"><input name="tasa_prov" inputmode="decimal" value="${Math.round(co.tasa_prov * 100)}"><span>%</span></div></label>
      </div>
      <p class="note" style="margin:8px 0">Tu tasa real (últimos 60 días): Lima ${d.tasa.lima.real ? `<b>${Math.round(d.tasa.lima.v * 100)} %</b> de ${fmt(d.tasa.lima.n)} pedidos` : 'todavía pocos pedidos terminados'} · Provincia ${d.tasa.prov.real ? `<b>${Math.round(d.tasa.prov.v * 100)} %</b> de ${fmt(d.tasa.prov.n)} pedidos` : 'todavía pocos pedidos terminados'}. Con 10 o más pedidos terminados se usa la real.</p>
      </details>
      <div class="err" hidden></div><div><button class="send" type="submit">Guardar costos</button></div></form>
    <p class="note rnote">Cómo se calcula: <b>CPA agendado</b> = gasto ÷ pedidos agendados (✅). <b>CPA entregado</b> = gasto ÷ pedidos ya entregados o recogidos (sube mientras los demás siguen en camino; el «estimado» usa tu tasa de entrega). <b>Ganancia de un pedido entregado</b> = total − costo de las prendas − empaque − envío. Si se cae (rechazado o no recogido), la prenda vuelve pero pierdes el envío y el empaque. Los que siguen en camino se cuentan con tu tasa de entrega. A todo se le resta el gasto en publicidad del día. Se cuentan los pedidos creados en cada día.</p>`;

  const fill = () => {
    const day = H.$('#g-day').value;
    H.$('#g-meta').value = '';
    H.$('#g-tiktok').value = '';
    H.api('GET', `/stores/${H.S.storeId}/gasto-ads?desde=${day}&hasta=${day}`).then((r) => {
      // Si quedó gasto viejo anotado por producto, se suma al de la tienda
      const sum = { meta: null, tiktok: null };
      for (const g of r.gastos) {
        const k = g.platform === 'meta' ? 'meta' : 'tiktok';
        if (sum[k] == null) {
          sum[k] = { v: Number(g.original ?? g.amount), m: g.moneda };
        } else {
          sum[k] = { v: (sum[k].m === 'PEN' ? sum[k].v : sum[k].v * co.tc) + Number(g.amount), m: 'PEN' };
        }
      }
      for (const k of ['meta', 'tiktok']) {
        if (!sum[k]) continue;
        H.$('#g-' + k).value = Math.round(sum[k].v * 100) / 100;
        H.$(k === 'meta' ? '#g-mm' : '#g-tm').value = sum[k].m;
      }
    }).catch(() => {});
  };
  if (H.jefe?.()) metaAdsCard(H, box.querySelector('#g-metaads'), () => load());
  bindGscope(box);
  fill();
  H.$('#g-day').onchange = () => { R.gday = H.$('#g-day').value; fill(); };
  H.$('#g-save').onclick = async () => {
    const btn = H.$('#g-save');
    const day = H.$('#g-day').value;
    if (!day) return H.toast('Elige el día');
    btn.disabled = true;
    try {
      await H.api('PUT', `/stores/${H.S.storeId}/gasto-ads`, { day, filas: [
        { platform: 'meta', moneda: H.$('#g-mm').value, monto: H.$('#g-meta').value.trim() },
        { platform: 'tiktok', moneda: H.$('#g-tm').value, monto: H.$('#g-tiktok').value.trim() },
      ] });
      R.gday = day;
      H.toast('Gasto guardado');
      await load();
    } catch (er) {
      H.toast(er.message, 5000);
    } finally {
      btn.disabled = false;
    }
  };
  box.querySelector('tbody')?.addEventListener('click', (ev) => {
    const tr = ev.target.closest('[data-gd]');
    if (!tr) return;
    R.gday = tr.dataset.gd;
    H.$('#g-day').value = R.gday;
    fill();
    H.$('.gform').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  H.$('#g-costos').onsubmit = async (ev) => {
    ev.preventDefault();
    const f = ev.target;
    const b = { costo: f.costo.value.trim().replace(',', '.') };
    for (const k of ['packaging', 'envio_lima', 'envio_prov', 'tc', 'tasa_lima', 'tasa_prov']) b[k] = f[k].value.trim().replace(',', '.');
    const er = f.querySelector('.err');
    er.hidden = true;
    if (b.costo === '') {
      er.textContent = `Escribe cuánto te cuesta cada ${prod}.`;
      er.hidden = false;
      return;
    }
    try {
      await H.api('PATCH', `/stores/${H.S.storeId}/costos`, b);
      H.toast('Costos guardados');
      await load();
    } catch (x) {
      er.textContent = x.message;
      er.hidden = false;
    }
  };
}


/* ---------------- Todas mis tiendas juntas (7 dic): Resumen, Dinero y Embudo sumados ---------------- */
const cuando = (d) => {
  const when = H.$('#repwhen');
  if (when) when.textContent = d.desde === d.hasta ? new Date(d.desde + 'T12:00').toLocaleDateString('es-PE', { weekday: 'long', day: 'numeric', month: 'long' }) : `${d.desde.slice(8)}/${d.desde.slice(5, 7)} al ${d.hasta.slice(8)}/${d.hasta.slice(5, 7)}`;
};
const tnom = (x) => `<b><i class="tdot" style="background:${e(x.color || '#888')}"></i>${e(x.name)}</b>`;
const fallo = (rows) => (rows.some((x) => x.error) ? `<p class="note">No se pudo leer: ${rows.filter((x) => x.error).map((x) => e(x.name)).join(', ')}.</p>` : '');

function drawResumenTodas(box, d) {
  cuando(d);
  const t = d.totales;
  const lp = t.lima + t.provincia;
  const metric = R.tmetric || 'ventas';
  box.innerHTML = `
    <p class="rsub" style="margin:0 0 10px">Tus ${fmt(d.total_tiendas)} tiendas sumadas. En las que venden por mensajes, «leads» = conversaciones nuevas; en las de Shopify, pedidos que entraron de la web.</p>
    <div class="rtiles">
      ${tile('Leads', fmt(t.leads), 'conversaciones nuevas + pedidos web')}
      ${tile('Ventas', fmt(t.ventas), `S/${fmt(Math.round(t.monto))}`, 'hi')}
      ${tile('Tasa de cierre', pct(t.tasa), 'ventas ÷ leads')}
      ${tile('Lima', fmt(t.lima), lp ? `${Math.round((t.lima / lp) * 100)} % de las ventas` : '—')}
      ${tile('Provincia', fmt(t.provincia), lp ? `${Math.round((t.provincia / lp) * 100)} % de las ventas` : '—')}
      ${tile('Entregados o recogidos', fmt(t.entregados), '')}
      ${tile('Mensajes recibidos', fmt(t.mensajes), 'de tus clientas')}
    </div>
    <section class="rcard rwide"><h3>Por tienda</h3><p class="rsub">Cuál vende más y cuál cierra mejor</p>
      <div class="rtable"><table><thead><tr><th>Tienda</th><th class="r">Leads</th><th class="r">Ventas</th><th class="r">Monto</th><th>Tasa de cierre</th><th class="r">Lima</th><th class="r">Provincia</th><th class="r">Entregados</th></tr></thead><tbody>
      ${d.tiendas.filter((x) => !x.error).map((x) => `<tr><td>${tnom(x)}${x.canal === 'shopify' ? '<small>Shopify</small>' : ''}</td><td class="r mono">${fmt(x.leads)}</td><td class="r mono"><b>${fmt(x.ventas)}</b></td><td class="r mono">S/${fmt(Math.round(x.monto))}</td>
        <td><span class="rrate"><i style="width:${x.tasa == null ? 0 : Math.min(100, x.tasa * 100)}%"></i></span><span class="mono">${pct(x.tasa)}</span></td><td class="r mono">${fmt(x.lima)}</td><td class="r mono">${fmt(x.provincia)}</td><td class="r mono">${fmt(x.entregados)}</td></tr>`).join('')}
      </tbody></table></div>${fallo(d.tiendas)}</section>
    <section class="rcard rwide"><div class="rch"><h3>${d.oneDay ? 'Por hora' : 'Por día'}</h3>
      <div class="seg sm" role="tablist">${[['ventas', 'Ventas'], ['leads', 'Leads'], ['mensajes', 'Mensajes']].map(([k, l]) => `<button data-rt="${k}" aria-pressed="${metric === k}">${l}</button>`).join('')}</div></div>
      ${vbarsWeb(d.series, metric, { ventas: 'Ventas', leads: 'Leads', mensajes: 'Mensajes' })}</section>
    <section class="rcard rwide"><h3>Distritos y ciudades</h3><p class="rsub">Dónde se vendió más, todas tus tiendas juntas</p>${hbars(d.lugares, { unit: ' ventas' })}</section>
    <p class="note rnote">Cada tienda se cuenta igual que en «Esta tienda». Las tiendas de otras personas no se suman aquí: cada dueño ve las suyas.</p>`;
  const sg = box.querySelector('[data-rt]')?.parentElement;
  if (sg) sg.onclick = (ev) => {
    const b = ev.target.closest('[data-rt]');
    if (!b) return;
    R.tmetric = b.dataset.rt;
    drawResumenTodas(box, d);
  };
  chartTips(box);
}

function drawDineroTodas(box, d) {
  drawDinero(box, d);
  box.insertAdjacentHTML('afterbegin', `<p class="rsub" style="margin:0 0 10px">Tus ${fmt(d.total_tiendas)} tiendas sumadas: cada una con sus propios pedidos y precios.</p>`);
  const first = box.querySelector('.rtiles');
  first?.insertAdjacentHTML('afterend', `<section class="rcard rwide"><h3>Por tienda</h3><p class="rsub">Cuánto vendió cada una</p>
    <div class="rtable"><table><thead><tr><th>Tienda</th><th class="r">Ventas</th><th class="r">Vendido</th><th class="r">Ticket</th><th class="r">Ya cobrado</th><th class="r">Por cobrar</th><th class="r">Se cayeron</th><th>Promo top</th></tr></thead><tbody>
    ${d.tiendas.filter((x) => !x.error).map((x) => `<tr><td>${tnom(x)}</td><td class="r mono">${fmt(x.ventas)}</td><td class="r mono"><b>${money(x.bruto)}</b></td><td class="r mono">${money(x.ticket)}</td><td class="r mono">${money(x.cobrado)}</td><td class="r mono">${money(x.por_cobrar)}</td><td class="r mono">${fmt(x.cayeron)}</td><td>${e(x.top || '—')}</td></tr>`).join('')}
    </tbody></table></div>${fallo(d.tiendas)}</section>`);
}

function drawEmbudoTodas(box, d) {
  cuando(d);
  const top = d.total;
  box.innerHTML = `
    <p class="rsub" style="margin:0 0 10px">Tus tiendas que venden por mensajes, sumadas${d.sin_shopify ? ` (las de Shopify no tienen embudo de conversación)` : ''}. Para ver los chats que se quedaron en cada paso, entra a «Esta tienda».</p>
    ${!top ? '<p class="note rempty">Todavía no hay conversaciones nuevas en este periodo.</p>' : `
    <section class="rcard rwide"><h3>Embudo</h3><p class="rsub">${fmt(top)} conversaciones nuevas</p>
      <ol class="emb">${d.etapas.map((x, j) => `<li><div class="embrow">
        <span class="embn">${j + 1}. ${e(x.label)}</span>
        <span class="embbar"><i style="width:${top ? Math.max(1.5, (x.n / top) * 100) : 0}%"></i></span>
        <span class="embv"><b>${fmt(x.n)}</b><small>${pct(x.del_total)}</small></span>
        <span class="embq">${x.quedaron ? `se quedaron <b>${fmt(x.quedaron)}</b>` : ''}</span></div></li>`).join('')}</ol></section>`}
    <section class="rcard rwide"><h3>Por tienda</h3><p class="rsub">Dónde se quedan más en cada una</p>
      <div class="rtable"><table><thead><tr><th>Tienda</th><th class="r">Llegaron</th><th class="r">Respondieron</th><th class="r">Dieron datos</th><th class="r">Pedido</th><th>Cierre</th><th>Donde más se quedan</th></tr></thead><tbody>
      ${d.tiendas.filter((x) => !x.error).map((x) => `<tr><td>${tnom(x)}</td><td class="r mono">${fmt(x.llegaron)}</td><td class="r mono">${fmt(x.respondieron)}</td><td class="r mono">${fmt(x.datos)}</td><td class="r mono"><b>${fmt(x.venta)}</b></td><td class="mono">${pct(x.llegaron ? x.venta / x.llegaron : null)}</td><td>${e(x.peor || '—')}</td></tr>`).join('')}
      </tbody></table></div>${fallo(d.tiendas)}</section>`;
}
