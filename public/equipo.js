// ⏱ Mi equipo (29 dic 2026, pedido de Jordan): solo el dueño. Cómo trabajó cada persona del equipo en el día, por sus
// ACCIONES dentro de Control Total: a qué hora empezó, primera respuesta, tramos con trabajo y tiempos sin acciones.
let H;
export function initEquipo(ctx) {
  H = ctx;
}
const e = (s) => H.esc(s ?? '');
const EQ = { dia: null, d: null, abierto: {} };
const hoyK = () => new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10);
const hm = (t) => (t ? new Date(t).toLocaleTimeString('es-PE', { timeZone: 'America/Lima', hour: 'numeric', minute: '2-digit' }) : '—');
const dur = (m) => (m == null ? '—' : m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min` : `${m} min`);
const QUE = {
  msg: '💬 Mensajes', abre: '👀 Chats abiertos', call: '📞 Llamadas marcadas', label: '🏷️ Etiquetas', pedido: '📦 Cambios en pedidos',
  empaca: '📷 QR pasados', imprime: '🖨️ Impresiones', desp: '✅ Marcas de despacho',
};
const DEF = {
  asesora: { entra: '07:00', sale: '15:00', descansos: [{ nombre: 'Desayuno', de: '09:00', a: '09:30' }] },
  almacen: { entra: '09:00', sale: '16:30', descansos: [{ nombre: 'Almuerzo', de: '12:30', a: '13:15' }] },
};

const CSS = `<style>
.eq{max-width:1100px;margin:0 auto;padding:14px}
.eq h2{margin:0 0 4px}.eq .sub{color:var(--muted);margin:0 0 12px;font-size:13px}
.eq-top{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:12px}
.eq-card{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:14px;margin-bottom:12px}
.eq-head{display:flex;gap:10px;align-items:baseline;flex-wrap:wrap}.eq-head b{font-size:17px}.eq-head .grow{flex:1}
.eq-kp{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:8px;margin:10px 0}
.eq-kp div{background:var(--surface-2);border-radius:8px;padding:8px}.eq-kp i{display:block;font-style:normal;font-size:11px;color:var(--muted)}
.eq-kp b{font-size:16px}.eq-kp .bad{color:var(--bad)}.eq-kp .ok{color:var(--ok)}
.eq-bar{position:relative;height:26px;border-radius:6px;background:var(--surface-2);overflow:hidden;margin:6px 0 2px}
.eq-bar span{position:absolute;top:0;bottom:0}.eq-bar .a{background:var(--ok)}.eq-bar .m{background:var(--bad)}.eq-bar .c{background:var(--info)}.eq-bar .d{background:repeating-linear-gradient(45deg,var(--line),var(--line) 4px,transparent 4px,transparent 8px)}
.eq-bar .tick{width:1px;background:var(--fg);opacity:.9}
.eq-hrs{display:flex;justify-content:space-between;font-size:10px;color:var(--muted)}
.eq-ley{display:flex;gap:12px;flex-wrap:wrap;font-size:12px;color:var(--muted);margin:6px 0}.eq-ley i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:4px;vertical-align:-1px}
.eq-gaps{margin:8px 0 0;padding:0;list-style:none}.eq-gaps li{padding:6px 8px;border-left:3px solid var(--bad);background:var(--bad-soft);border-radius:6px;margin-bottom:4px;font-size:13px}
.eq-gaps li.c{border-color:var(--info);background:var(--info-soft)}
.eq-cnt{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}.eq-cnt span{background:var(--surface-2);border-radius:20px;padding:3px 10px;font-size:12px}
.eq-note{font-size:12px;color:var(--muted);margin-top:8px}
.eq-hor label{display:block;margin:8px 0 2px;font-size:13px}.eq-hor input{width:110px}.eq-hor .row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
</style>`;

export async function renderEquipo(content) {
  if (!EQ.dia) EQ.dia = hoyK();
  content.innerHTML = `${CSS}<div class="eq" id="eqbox"><div class="cobup"><span class="spin"></span> Cargando tu equipo…</div></div>`;
  await cargar(content);
}

async function cargar(content) {
  const box = content.querySelector('#eqbox');
  try {
    EQ.d = await H.api('GET', `/equipo/productividad?dia=${EQ.dia}`);
  } catch (err) {
    box.innerHTML = `<div class="eq-card">${e(err.message)}</div>`;
    return;
  }
  pintar(content);
}

function bar(p, t0) {
  // Ventana del día: del horario (o primera acción) al final, mínimo de 6 a. m. a 6 p. m.
  const ini = Math.min(p.desde || t0 + 7 * 3600e3, p.primera || Infinity, p.presencia || Infinity);
  const fin = Math.max(p.hasta || t0 + 17 * 3600e3, p.ultima || 0);
  const a = Math.floor((ini - t0) / 3600e3) * 3600e3 + t0;
  const b = Math.ceil((fin - t0) / 3600e3) * 3600e3 + t0;
  const W = b - a || 1;
  const pc = (t) => `${(((t - a) / W) * 100).toFixed(2)}%`;
  const w = (x, y) => `${(((y - x) / W) * 100).toFixed(2)}%`;
  let h = '';
  if (p.desde && p.hasta && p.hasta > p.desde) h += `<span class="a" style="left:${pc(p.desde)};width:${w(p.desde, p.hasta)}"></span>`;
  for (const g of p.huecos) h += `<span class="${g.tipo === 'chat' ? 'c' : 'm'}" style="left:${pc(g.de)};width:${w(g.de, g.a)}" title="${hm(g.de)}–${hm(g.a)} · ${g.min} min"></span>`;
  for (const d of p.descansos || []) h += `<span class="d" style="left:${pc(d.de)};width:${w(d.de, d.a)}" title="${e(d.nombre)}"></span>`;
  for (const x of p.linea || []) h += `<span class="tick" style="left:${pc(x.t)}"></span>`;
  const hrs = [];
  for (let t = a; t <= b; t += 3600e3) hrs.push(`<span>${new Date(t).toLocaleTimeString('es-PE', { timeZone: 'America/Lima', hour: 'numeric' })}</span>`);
  return `<div class="eq-bar">${h}</div><div class="eq-hrs">${hrs.join('')}</div>`;
}

function persona(p, t0) {
  const hor = p.horario;
  const tarde = p.tarde;
  const kp = [];
  kp.push(`<div><i>Horario</i><b>${hor ? `${e(hor.entra)}–${e(hor.sale)}` : 'Sin horario'}</b></div>`);
  kp.push(`<div><i>Abrió la app</i><b>${hm(p.presencia)}</b></div>`);
  kp.push(`<div><i>Primera acción</i><b class="${tarde > 10 ? 'bad' : ''}">${hm(p.primera)}${tarde > 0 ? ` · ${tarde} min tarde` : ''}</b></div>`);
  if (p.primer_msg) kp.push(`<div><i>Primer mensaje</i><b>${hm(p.primer_msg)}</b></div>`);
  kp.push(`<div><i>Última acción</i><b class="${p.se_fue > 15 ? 'bad' : ''}">${hm(p.ultima)}${p.se_fue > 15 ? ` · ${dur(p.se_fue)} antes de salir` : ''}</b></div>`);
  kp.push(`<div><i>Con acciones</i><b class="ok">${dur(p.activo_min)}</b></div>`);
  kp.push(`<div><i>Sin acciones (5+ min)</i><b class="${p.muerto_min > 60 ? 'bad' : ''}">${dur(p.muerto_min)}</b></div>`);
  if (p.chat_min) kp.push(`<div><i>📞 Dentro de un chat</i><b>${dur(p.chat_min)}</b></div>`);
  if (p.qr_seg) kp.push(`<div><i>Ritmo de QR</i><b>1 cada ${p.qr_seg >= 60 ? `${Math.floor(p.qr_seg / 60)} min ${p.qr_seg % 60} s` : `${p.qr_seg} s`}</b></div>`);
  const gaps = p.huecos.filter((g) => g.min >= 10 || g.tipo === 'chat').sort((x, y) => x.de - y.de);
  const abierto = EQ.abierto[p.user_id];
  const lista = gaps.length
    ? `<ul class="eq-gaps">${(abierto ? gaps : gaps.slice(0, 6)).map((g) => `<li class="${g.tipo === 'chat' ? 'c' : ''}">
        <b>${hm(g.de)} – ${hm(g.a)}</b> · ${g.min} min ${g.tipo === 'chat' ? '📞 dentro de un chat (abrió el chat y luego hizo algo ahí: posible llamada)' : g.inicio ? 'sin acciones al empezar su turno' : g.final ? 'sin acciones hasta el final de su turno' : 'sin acciones'}
        ${g.tipo !== 'chat' && g.app ? `<span class="eq-note"> · tenía la app abierta y moviendo el mouse ${g.app} min</span>` : ''}
        ${!g.inicio && g.antes ? `<div class="eq-note">Antes: ${e(g.antes)} · Después: ${e(g.final ? '—' : g.despues)}</div>` : ''}</li>`).join('')}</ul>
       ${gaps.length > 6 ? `<button class="ghost" data-eqmas="${p.user_id}">${abierto ? 'Ver menos' : `Ver los ${gaps.length}`}</button>` : ''}`
    : '<div class="eq-note">Sin tiempos sin acciones de 10 min o más 👏</div>';
  const cnt = Object.entries(p.conteo).filter(([k]) => QUE[k]).map(([k, n]) => `<span>${QUE[k]}: <b>${n}</b></span>`).join('');
  return `<div class="eq-card">
    <div class="eq-head"><b>${e(p.nombre)}</b><span class="eq-note">${e(p.rol)}</span><span class="grow"></span>
      ${p.libre ? '<span class="eq-note">Hoy no le toca</span>' : ''}<button class="ghost" data-eqhor="${p.user_id}" data-co="${p.company_id}">✏️ Horario</button></div>
    <div class="eq-kp">${kp.join('')}</div>
    ${p.acciones ? bar(p, t0) : '<div class="eq-note">Hoy no hizo ninguna acción en Control Total.</div>'}
    ${lista}
    <div class="eq-cnt">${cnt}</div>
  </div>`;
}

function pintar(content) {
  const d = EQ.d;
  const box = content.querySelector('#eqbox');
  const dias = [];
  for (let i = 0; i < 7; i++) {
    const k = new Date(Date.now() - 5 * 3600e3 - i * 864e5).toISOString().slice(0, 10);
    const n = i === 0 ? 'Hoy' : i === 1 ? 'Ayer' : new Date(`${k}T12:00:00-05:00`).toLocaleDateString('es-PE', { weekday: 'short', day: 'numeric', timeZone: 'America/Lima' });
    dias.push(`<button class="chip ${k === EQ.dia ? 'on' : ''}" data-eqdia="${k}">${e(n)}</button>`);
  }
  const l = d.lima;
  const limaTxt = l && (l.empacados || l.motos)
    ? `<div class="eq-card"><b>🛵 Lima del día</b><div class="eq-kp">
        <div><i>Paquetes de Lima empacados</i><b>${l.empacados}</b></div>
        <div><i>Primer paquete</i><b>${hm(l.primero)}</b></div>
        <div><i>Último paquete</i><b class="${l.ultimo && new Date(l.ultimo).getUTCHours() - 5 >= 12 ? 'bad' : 'ok'}">${hm(l.ultimo)}</b></div>
        <div><i>Dados a motorizados</i><b>${l.motos}</b></div>
        <div><i>Último dado al motorizado</i><b>${hm(l.moto_ultimo)}</b></div></div>
        <div class="eq-note">Meta: que el último paquete de Lima esté empacado y dado al motorizado antes de las 11–12 del día.</div></div>`
    : '';
  box.innerHTML = `<h2>⏱ Mi equipo</h2>
    <p class="sub">Cómo trabajó cada persona, por lo que hizo dentro de Control Total. Solo lo ves tú.</p>
    <div class="eq-top">${dias.join('')}<button class="ghost" data-eqrec>↻ Actualizar</button></div>
    <div class="eq-ley"><span><i style="background:var(--ok)"></i>Turno con acciones</span><span><i style="background:var(--bad)"></i>5+ min sin acciones</span>
      <span><i style="background:var(--info)"></i>Dentro de un chat (posible llamada)</span><span><i style="background:var(--line)"></i>Descanso</span><span>| = una acción</span></div>
    ${limaTxt}
    ${d.personas.length ? d.personas.map((p) => persona(p, d.t0)).join('') : '<div class="eq-card">Nadie del equipo hizo acciones este día.</div>'}
    <div class="eq-note">Cuenta como acción: mandar un mensaje, abrir un chat, marcar el resultado de una llamada, poner una etiqueta, cambiar un pedido, pasar un QR, imprimir etiquetas. Llamar sin tocar «Cerró / Lo piensa / No contestó» no queda registrado. Lo que se manda desde el celular no dice quién fue.
    Abrir chats, pasar QR, imprimir y «app abierta» se cuentan desde el 29 dic.</div>`;
  box.onclick = async (ev) => {
    const t = ev.target.closest('button');
    if (!t) return;
    if (t.dataset.eqdia) {
      EQ.dia = t.dataset.eqdia;
      box.innerHTML = '<div class="cobup"><span class="spin"></span> Cargando…</div>';
      return cargar(content);
    }
    if (t.dataset.eqrec != null) return cargar(content);
    if (t.dataset.eqmas) {
      EQ.abierto[t.dataset.eqmas] = !EQ.abierto[t.dataset.eqmas];
      return pintar(content);
    }
    if (t.dataset.eqhor) return editarHorario(content, Number(t.dataset.eqhor), Number(t.dataset.co));
  };
}

function editarHorario(content, uid, co) {
  const p = EQ.d.personas.find((x) => x.user_id === uid);
  const base = p.horario || (/despacho/i.test(p.rol) ? DEF.almacen : DEF.asesora);
  const ds = [...(base.descansos || [])];
  while (ds.length < 2) ds.push({ nombre: ds.length ? 'Almuerzo' : 'Desayuno', de: '', a: '' });
  const dias = base.dias || [1, 2, 3, 4, 5, 6];
  const NOM = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
  H.modal(`<h3>Horario de ${e(p.nombre)}</h3><div class="eq-hor">
    <div class="row"><label>Entra <input type="time" id="hE" value="${e(base.entra)}"></label><label>Sale <input type="time" id="hS" value="${e(base.sale)}"></label></div>
    ${ds.map((d, i) => `<div class="row"><label>Descanso <input id="hN${i}" value="${e(d.nombre)}" style="width:120px"></label><label>de <input type="time" id="hD${i}" value="${e(d.de)}"></label><label>a <input type="time" id="hA${i}" value="${e(d.a)}"></label></div>`).join('')}
    <label>Días que trabaja</label><div class="row">${NOM.map((n, i) => `<label style="margin:0"><input type="checkbox" class="hDia" value="${i}" ${dias.includes(i) ? 'checked' : ''}> ${n}</label>`).join('')}</div>
    <div class="eq-note">Deja vacío un descanso que no tiene.</div>
    <div class="row" style="margin-top:12px"><button class="primary" id="hOk">Guardar</button>${p.horario ? '<button class="ghost" id="hDel">Quitar horario</button>' : ''}</div></div>`);
  const $ = (id) => document.getElementById(id);
  const guardar = async (borrar) => {
    try {
      await H.api('PUT', '/equipo/horarios', {
        company_id: co, user_id: uid, borrar, entra: $('hE').value, sale: $('hS').value,
        descansos: ds.map((_, i) => ({ nombre: $(`hN${i}`).value, de: $(`hD${i}`).value, a: $(`hA${i}`).value })).filter((d) => d.de && d.a),
        dias: [...document.querySelectorAll('.hDia:checked')].map((x) => Number(x.value)),
      });
      H.closeModal();
      H.toast('Horario guardado');
      cargar(content);
    } catch (err) {
      H.toast(err.message);
    }
  };
  $('hOk').onclick = () => guardar(false);
  if ($('hDel')) $('hDel').onclick = () => guardar(true);
}
