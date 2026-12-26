// 📋 Planilla de Lima en Google Sheets (17 dic 2026, pedido de Jordan): su hermano armaba a mano en un Google Sheet
// la lista de cada motorizado (Víctor, Smith…) con Distrito, Cliente, Pedido, Precio, Tarifa y Nota. Ahora un
// Apps Script dentro de SU hoja pide cada 5 minutos estos datos a Control Total con un enlace secreto de la empresa y
// arma la pestaña del día solo. Control Total no guarda ninguna clave de Google: la hoja es la que pregunta.
import { now, localDay } from './util.js';
import { grupoDe } from './shalompro.js';
import { loteLima, impresasLima, listaMotos, ajustes } from './motorizados.js';
import { codigoEmpaque } from './empaque.js';
import { cfgOf, addEvent } from './orders.js';

const DIAS = ['DOMINGO', 'LUNES', 'MARTES', 'MIÉRCOLES', 'JUEVES', 'VIERNES', 'SÁBADO'];
const MESES = ['ENE', 'FEB', 'MAR', 'ABR', 'MAY', 'JUN', 'JUL', 'AGO', 'SET', 'OCT', 'NOV', 'DIC'];
export function tituloDia(dia) {
  const d = new Date(`${dia}T12:00:00-05:00`);
  return `${DIAS[d.getUTCDay()]} ${d.getUTCDate()} DE ${MESES[d.getUTCMonth()]}`;
}
const okDia = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
const ph = (xs) => xs.map(() => '?').join(',');

function claveNueva() {
  const a = new Uint8Array(18);
  crypto.getRandomValues(a);
  return [...a].map((b) => 'abcdefghijkmnpqrstuvwxyz23456789'[b % 32]).join('');
}
export async function planillaKey(env, companyId, renovar = false) {
  const row = await env.DB.prepare('SELECT planilla_key FROM companies WHERE id = ?').bind(companyId).first();
  if (row?.planilla_key && !renovar) return row.planilla_key;
  const k = claveNueva();
  await env.DB.prepare('UPDATE companies SET planilla_key = ? WHERE id = ?').bind(k, companyId).run();
  return k;
}

// Tiendas de la empresa y de su grupo de guías (Jordan y Angelo reparten juntos), sin las de alumnos
async function tiendasDe(env, companyId) {
  const cos = [...new Set([Number(companyId), ...(await grupoDe(env, companyId))])];
  const { results } = await env.DB.prepare(`SELECT * FROM stores WHERE company_id IN (${ph(cos)}) AND COALESCE(ia_ajena, 0) = 0`).bind(...cos).all();
  return results;
}

const diaCorto = (dia) => new Date(`${dia}T12:00:00-05:00`).toLocaleDateString('es-PE', { timeZone: 'America/Lima', weekday: 'short', day: 'numeric' });
const fila = (x) => ({
  id: x.order_id, n: x.number, tienda: x.tienda, distrito: x.distrito || '', cliente: x.nombre || '', apellido: x.apellido || '',
  pedido: x.empaque || x.pedido || '', detalle: x.pedido || '', precio: x.cobrar, resultado: x.resultado || null, nota: x.res_nota || '',
  // 📅 se agendó días antes y se pasó a este día · 🚫 le quitaron el ✅ LIMA
  ojo: x.reprog ? `📅 Reprogramado · se agendó el ${diaCorto(x.reprog)}` : '',
  quitado: x.quitado || '',
});
const porDistrito = (a, b) => (a.distrito || '').localeCompare(b.distrito || '', 'es') || (a.cliente || '').localeCompare(b.cliente || '', 'es');

// Lo mismo que Motorizados → 📋 Planilla del día, en forma de tablas para la hoja
export async function datosSheet(env, companyId, dia) {
  const stores = await tiendasDe(env, companyId);
  const [lote, imp, motos] = await Promise.all([loteLima(env, stores, dia), impresasLima(env, stores, dia), listaMotos(env, stores, true)]);
  const filas = lote.filas.filter((x) => x.status !== 'cancelado');
  const conMoto = new Set(filas.filter((x) => x.moto_id).map((x) => x.order_id));
  const grupos = motos
    .map((m) => ({ nombre: m.nombre, activo: !!m.activo, filas: filas.filter((x) => x.moto_id === m.id).map(fila).sort(porDistrito) }))
    .filter((g) => g.activo || g.filas.length);
  const despachados = imp.filter((x) => x.desp === 'salio' && x.status !== 'cancelado');
  const sinMoto = despachados.filter((x) => !conMoto.has(x.order_id)).map(fila).sort(porDistrito);
  const noSalen = imp.filter((x) => (x.desp && x.desp !== 'salio') || x.status === 'cancelado').map((x) => ({ ...fila(x), nota: x.status === 'cancelado' ? 'Canceló' : { stock: 'Falta stock', cancelo: 'Canceló', reprog: 'Reprogramado' }[x.desp] || x.desp }));
  const porDespachar = imp.filter((x) => !x.desp && x.status !== 'cancelado').map(fila).sort(porDistrito);
  // (21 dic, pedido de Jordan) Todo lo agendado para ese día que todavía no tiene motorizado, con su estado de empaque:
  // en la hoja se elige Smith o Víctor en la columna «Motorizado» y vuelve a Control Total
  // Solo los que tocan ESE día: los de días anteriores que salieron sin marcar la entrega no se repiten
  const agendados = filas.filter((x) => x.tipo === 'hoy' && !x.moto_id && !(x.desp && x.desp !== 'salio')).map((x) => ({ ...fila(x), despacho: estadoDesp(x) })).sort(porDistrito);
  // Para otro día: pedidos de Lima que la clienta pidió (o se reprogramaron) para un día después de este
  const ids = stores.map((s) => s.id);
  const byId = Object.fromEntries(stores.map((s) => [s.id, s]));
  const hasta = localDay(Date.parse(`${dia}T12:00:00-05:00`) + 21 * 864e5, 'America/Lima');
  const { results: fut } = ids.length
    ? await env.DB.prepare(
        `SELECT id, store_id, number, nombre, distrito, items, total, adelanto, entrega FROM orders WHERE store_id IN (${ph(ids)}) AND modo = 'lima'
           AND status IN ('confirmado', 'reprogramado') AND entrega > ? AND entrega <= ? ORDER BY entrega, distrito LIMIT 300`
      ).bind(...ids, dia, hasta).all()
    : { results: [] };
  const otroDia = {};
  for (const o of fut) {
    if (!okDia(o.entrega)) continue;
    const t = tituloDia(o.entrega);
    let items = [];
    try {
      items = JSON.parse(o.items || '[]') || [];
    } catch {}
    const st = byId[o.store_id];
    (otroDia[t] = otroDia[t] || []).push({ id: o.id, n: o.number, tienda: st?.name || '', distrito: o.distrito || '', cliente: String(o.nombre || '').trim().split(/\s+/)[0] || '', pedido: codigoEmpaque(items, st ? cfgOf(st) : {}), precio: Math.max(0, (Number(o.total) || 0) - (Number(o.adelanto) || 0)) });
  }
  return {
    dia,
    titulo: tituloDia(dia),
    hecho: now(),
    motos: grupos,
    sin_moto: sinMoto,
    por_despachar: porDespachar,
    no_salen: noSalen,
    otro_dia: Object.entries(otroDia).map(([titulo, filas]) => ({ titulo, filas })),
    impresos: imp.length,
    agendados,
    quitados: await quitadosDe(env, stores, dia, new Set(filas.map((x) => x.order_id))),
    motos_nombres: motos.filter((m) => m.activo).map((m) => m.nombre),
    // (25 dic, pedido de Jordan) Los domingos no hay envíos: el día va vacío y la hoja no crea su pestaña. Imprimir
    // etiquetas o quitar un ✅ LIMA en domingo la creaba. Lo agendado sale en la pestaña de su día de reparto.
    ...((await sinReparto(env, stores, dia)) ? { sin_reparto: true, motos: [], sin_moto: [], por_despachar: [], no_salen: [], impresos: 0, agendados: [], quitados: [] } : {}),
  };
}

// Domingo, si ninguna tienda del grupo entrega los domingos (bot_settings.entrega_dom)
async function sinReparto(env, stores, dia) {
  if (new Date(`${dia}T12:00:00-05:00`).getUTCDay() !== 0) return false;
  const aj = await ajustes(env, stores.map((s) => s.id));
  return !Object.values(aj).some((x) => x.entrega_dom);
}

// 🚫 Pedidos de Lima a los que la asesora les quitó el ✅ LIMA (de dos días antes hasta ese día): no van
async function quitadosDe(env, stores, dia, ya) {
  const ids = stores.map((s) => s.id);
  if (!ids.length) return [];
  const ini = Date.parse(`${dia}T00:00:00-05:00`);
  const byId = Object.fromEntries(stores.map((s) => [s.id, s]));
  const { results } = await env.DB.prepare(
    `SELECT * FROM orders WHERE store_id IN (${ph(ids)}) AND modo = 'lima' AND quitado_at >= ? AND quitado_at < ?
       AND status IN ('nuevo', 'por_pagar', 'cancelado') ORDER BY quitado_at DESC LIMIT 100`
  ).bind(...ids, ini - 2 * 864e5, ini + 864e5).all();
  return results.filter((o) => !ya.has(o.id)).map((o) => {
    let items = [];
    try {
      items = JSON.parse(o.items || '[]') || [];
    } catch {}
    const st = byId[o.store_id];
    const hora = new Date(o.quitado_at).toLocaleString('es-PE', { timeZone: 'America/Lima', weekday: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    return { id: o.id, n: o.number, tienda: st?.name || '', distrito: o.distrito || '', cliente: String(o.nombre || '').trim().split(/\s+/)[0] || '', pedido: codigoEmpaque(items, st ? cfgOf(st) : {}),
      precio: Math.max(0, (Number(o.total) || 0) - (Number(o.adelanto) || 0)), nota: `🚫 ${o.quitado_por || 'La asesora'} quitó el ✅ LIMA (${hora}): no va` };
  });
}

function estadoDesp(x) {
  if (x.status === 'cancelado') return 'Canceló';
  if (x.desp === 'salio') return 'EMPACADO';
  if (x.desp) return { stock: 'Falta stock', cancelo: 'Canceló', reprog: 'Reprogramado' }[x.desp] || x.desp;
  return x.etiqueta_at ? 'FALTA EMPACAR' : 'FALTA IMPRIMIR';
}

const sinTilde = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

// La hoja eligió (o quitó) el motorizado de un pedido de Lima
export async function asignarDesdeHoja(env, companyId, b) {
  const stores = await tiendasDe(env, companyId);
  return asignarPedido(env, stores, b, null, ' · desde la hoja de Google');
}

// (21 dic) Elegir el motorizado de un pedido por su id (desde la hoja o desde «📋 Agendados» de Control Total),
// sin pasar el QR. b = {id, moto (nombre) | moto_id, dia}; sin motorizado = se quita.
export async function asignarPedido(env, stores, b, userId = null, origen = '') {
  const ids = stores.map((s) => s.id);
  const id = Number(b.id || b.order_id) || 0;
  if (!id || !ids.length) return { error: 'Pedido no válido.' };
  const o = await env.DB.prepare(`SELECT * FROM orders WHERE id = ? AND store_id IN (${ph(ids)})`).bind(id, ...ids).first();
  if (!o) return { error: 'Ese pedido no es de tus tiendas.' };
  if (o.modo !== 'lima') return { error: 'Es de provincia: no va con motorizado.' };
  if (['cancelado', 'entregado'].includes(o.status)) return { error: o.status === 'cancelado' ? 'Está cancelado.' : 'Ya fue entregado.' };
  const dia = okDia(b.dia) ? b.dia : localDay(now(), 'America/Lima');
  const v = await env.DB.prepare('SELECT v.*, m.nombre AS moto FROM moto_viajes v LEFT JOIN motorizados m ON m.id = v.moto_id WHERE v.order_id = ? AND v.dia = ?').bind(o.id, dia).first();
  const t = now();
  const motos = await listaMotos(env, stores);
  const moto = Number(b.moto_id) ? motos.find((m) => m.id === Number(b.moto_id)) : sinTilde(b.moto) ? motos.find((m) => sinTilde(m.nombre) === sinTilde(b.moto)) : null;
  if (!moto) {
    if (Number(b.moto_id) || sinTilde(b.moto)) return { error: `No hay un motorizado llamado ${b.moto || b.moto_id}.` };
    if (!v) return { ok: true };
    await env.DB.prepare('DELETE FROM moto_viajes WHERE id = ?').bind(v.id).run();
    await env.DB.prepare('UPDATE orders SET moto_id = NULL, updated_at = ? WHERE id = ? AND moto_id = ?').bind(t, o.id, v.moto_id).run();
    await addEvent(env, o.id, 'edicion', `🛵 Se quitó el motorizado${origen}`, userId).catch(() => {});
    return { ok: true };
  }
  if (v?.moto_id === moto.id) return { ok: true, ya: true, moto: moto.nombre };
  if (v) await env.DB.prepare('UPDATE moto_viajes SET moto_id = ?, created_at = ?, created_by = ? WHERE id = ?').bind(moto.id, t, userId, v.id).run();
  else await env.DB.prepare('INSERT INTO moto_viajes (order_id, store_id, moto_id, dia, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?)').bind(o.id, o.store_id, moto.id, dia, t, userId).run();
  await env.DB.prepare('UPDATE orders SET moto_id = ?, updated_at = ? WHERE id = ?').bind(moto.id, t, o.id).run();
  await addEvent(env, o.id, 'edicion', `🛵 Va con ${moto.nombre}${v ? ` (antes ${v.moto || 'otro'})` : ''}${origen}`, userId).catch(() => {});
  return { ok: true, moto: moto.nombre, antes: v?.moto || null, aviso: o.desp === 'salio' ? null : 'Todavía no está empacado' };
}

// Código del Apps Script que se pega en la hoja (Extensiones → Apps Script)
export function scriptSheet(url) {
  return `// Control Total → esta hoja. Arma una pestaña por día: los AGENDADOS (con su estado de empaque) y la lista de
// cada motorizado. Se actualiza sola cada 5 minutos. En «Motorizado» se elige Smith, Víctor… y la fila pasa a su
// tabla (y a Control Total). Las columnas Tarifa y Nota que escribas a mano se conservan.
const URL_CT = '${url}';
const COLORES = ['#1f4e9c', '#1f6b3a', '#8a3b12', '#6b2c7a', '#0f6e6e', '#7a5a12'];

function instalar() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('actualizar').timeBased().everyMinutes(5).create();
  ScriptApp.newTrigger('alEditar').forSpreadsheet(SpreadsheetApp.getActive()).onEdit().create();
  actualizar();
}

// Al elegir Smith, Víctor… en la columna «Motorizado» se lo dice a Control Total y la fila pasa a su tabla
function alEditar(e) {
  if (!e || !e.range || e.range.getNumRows() !== 1 || e.range.getNumColumns() !== 1) return;
  const sh = e.range.getSheet();
  const fila = e.range.getRow();
  const col = e.range.getColumn();
  if (fila < 5 || String(sh.getRange(4, col).getValue()) !== 'Motorizado') return;
  const cab = sh.getRange(4, col, 1, 4).getValues()[0];
  const k = cab.indexOf('id');
  if (k < 0) return;
  const id = sh.getRange(fila, col + k).getValue();
  const dia = String(sh.getRange(1, 1).getValue() || '');
  if (!id || !/^\d{4}-\d{2}-\d{2}$/.test(dia)) return;
  const r = UrlFetchApp.fetch(URL_CT + '/asignar', { method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    payload: JSON.stringify({ id: id, moto: e.value || '', dia: dia }) });
  let j = {};
  try { j = JSON.parse(r.getContentText()); } catch (er) {}
  if (j.error) { e.range.setNote('⚠️ ' + j.error); return; }
  const lock = LockService.getScriptLock();
  if (lock.tryLock(20000)) { try { dia_(dia); } finally { lock.releaseLock(); } }
}

function actualizar() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return;
  try { actualizar_(); } finally { lock.releaseLock(); }
}

function actualizar_() {
  const ayer = Utilities.formatDate(new Date(Date.now() - 864e5), 'America/Lima', 'yyyy-MM-dd');
  const hoy = Utilities.formatDate(new Date(), 'America/Lima', 'yyyy-MM-dd');
  const hora = Number(Utilities.formatDate(new Date(), 'America/Lima', 'H'));
  if (hora < 12) dia_(ayer); // en la mañana todavía se marcan las entregas de ayer
  dia_(hoy);
}

function dia_(dia) {
  const r = UrlFetchApp.fetch(URL_CT + '?dia=' + dia, { muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) throw new Error('Control Total respondió ' + r.getResponseCode() + ': ' + r.getContentText().slice(0, 200));
  const d = JSON.parse(r.getContentText());
  const tieneAlgo = d.motos.some(function (g) { return g.filas.length; }) || d.sin_moto.length || d.impresos || (d.agendados || []).length || (d.quitados || []).length;
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(d.titulo);
  if (!sh && !tieneAlgo) return;
  // Lo escrito a mano en Tarifa y Nota (por número interno del pedido, columna escondida «id»)
  const manual = {};
  if (sh) {
    const v = sh.getDataRange().getValues();
    for (let i = 0; i < v.length; i++) for (let j = 0; j + 6 < v[i].length; j++) {
      if (v[i][j + 6] && /^id/.test(String((v[3] || [])[j + 6] || '')) && String((v[3] || [])[j + 4]) === 'Tarifa') manual[v[i][j + 6]] = [v[i][j + 4], v[i][j + 5]];
    }
    sh.clear();
    sh.getRange(1, 1, sh.getMaxRows(), sh.getMaxColumns()).breakApart().clearDataValidations().clearNote();
    sh.showColumns(1, sh.getMaxColumns());
  } else {
    sh = ss.insertSheet(d.titulo, 0);
  }
  sh.getRange(1, 1).setValue(d.dia).setFontColor('#ffffff');
  sh.getRange(2, 2).setValue(d.titulo).setFontWeight('bold').setFontSize(13);
  sh.getRange(2, 5).setValue('Actualizado: ' + Utilities.formatDate(new Date(d.hecho), 'America/Lima', 'h:mm a')).setFontColor('#888888');
  let col = 2;
  // La hoja nueva trae 26 columnas: se agregan las que falten para las tablas lado a lado
  const asegurar = function (nFilas) {
    if (sh.getMaxColumns() < col + 9) sh.insertColumnsAfter(sh.getMaxColumns(), col + 9 - sh.getMaxColumns());
    if (sh.getMaxRows() < nFilas + 8) sh.insertRowsAfter(sh.getMaxRows(), nFilas + 8 - sh.getMaxRows());
  };
  const bloque = function (titulo, color, filas, conTarifa) {
    asegurar(filas.length);
    const cab = ['Distrito', 'Cliente', 'Pedido', 'Precio', 'Tarifa', 'Nota', 'id'];
    sh.getRange(3, col, 1, 6).merge().setValue(titulo).setBackground(color).setFontColor('#ffffff').setFontWeight('bold').setHorizontalAlignment('center');
    sh.getRange(4, col, 1, 7).setValues([cab]).setBackground(color).setFontColor('#ffffff').setFontWeight('bold').setHorizontalAlignment('center');
    const rows = filas.map(function (x) {
      const m = manual[x.id] || [];
      const nota = x.quitado || m[1] || (x.resultado === 'entregado' ? 'Entregado' : x.resultado === 'no_entregado' ? 'No entregado' + (x.nota ? ': ' + x.nota : '') : x.resultado === 'reprogramado' ? 'Reprogramado' : x.nota || x.ojo || '');
      return [x.distrito, x.cliente, x.pedido, x.precio, conTarifa ? (m[0] || '') : '', nota, x.id];
    });
    if (rows.length) {
      const rg = sh.getRange(5, col, rows.length, 7);
      rg.setValues(rows).setHorizontalAlignment('center').setFontSize(10);
      filas.forEach(function (x, i) {
        const c = x.quitado ? '#f4b6b6' : x.resultado === 'entregado' ? '#d9f2e1' : x.resultado === 'no_entregado' ? '#fbdcdc' : x.resultado === 'reprogramado' ? '#fff1cc' : x.ojo ? '#ece0fb' : null;
        if (c) sh.getRange(5 + i, col, 1, 6).setBackground(c);
      });
      const tot = filas.reduce(function (s, x) { return s + (Number(x.precio) || 0); }, 0);
      sh.getRange(5 + rows.length, col + 2, 1, 2).setValues([['TOTAL', tot]]).setFontWeight('bold').setHorizontalAlignment('center');
    }
    sh.getRange(4, col, Math.max(1, rows.length + 1), 6).setBorder(true, true, true, true, true, true, '#999999', SpreadsheetApp.BorderStyle.SOLID);
    sh.hideColumns(col + 6);
    sh.setColumnWidth(col, 120); sh.setColumnWidth(col + 1, 95); sh.setColumnWidth(col + 2, 170); sh.setColumnWidth(col + 3, 55); sh.setColumnWidth(col + 4, 55); sh.setColumnWidth(col + 5, 110);
    col += 8;
  };
  const ag = d.agendados || [];
  if (ag.length) {
    asegurar(ag.length);
    const color = '#b26a00';
    sh.getRange(3, col, 1, 7).merge().setValue('AGENDADOS · ' + ag.length + ' · elige el motorizado ▼').setBackground(color).setFontColor('#ffffff').setFontWeight('bold').setHorizontalAlignment('center');
    sh.getRange(4, col, 1, 8).setValues([['Distrito', 'Cliente', 'Pedido', 'Precio', 'Despacho', 'Motorizado', 'Ojo', 'id']]).setBackground(color).setFontColor('#ffffff').setFontWeight('bold').setHorizontalAlignment('center');
    sh.getRange(5, col, ag.length, 8).setValues(ag.map(function (x) { return [x.distrito, x.cliente, x.pedido, x.precio, x.despacho, '', x.ojo || '', x.id]; })).setHorizontalAlignment('center').setFontSize(10);
    ag.forEach(function (x, i) {
      if (x.ojo) sh.getRange(5 + i, col, 1, 7).setBackground('#ece0fb');
      sh.getRange(5 + i, col + 4).setBackground(x.despacho === 'EMPACADO' ? '#d9f2e1' : /^FALTA/.test(x.despacho) ? '#fff1cc' : '#fbdcdc');
    });
    if ((d.motos_nombres || []).length) {
      const regla = SpreadsheetApp.newDataValidation().requireValueInList(d.motos_nombres, true).setAllowInvalid(false).build();
      sh.getRange(5, col + 5, ag.length, 1).setDataValidation(regla).setBackground('#fffbe6');
    }
    sh.getRange(4, col, ag.length + 1, 7).setBorder(true, true, true, true, true, true, '#999999', SpreadsheetApp.BorderStyle.SOLID);
    sh.hideColumns(col + 7);
    sh.setColumnWidth(col, 120); sh.setColumnWidth(col + 1, 95); sh.setColumnWidth(col + 2, 170); sh.setColumnWidth(col + 3, 55); sh.setColumnWidth(col + 4, 110); sh.setColumnWidth(col + 5, 110); sh.setColumnWidth(col + 6, 230);
    col += 9;
  }
  d.motos.forEach(function (g, i) {
    bloque(g.nombre.toUpperCase() + ' · ' + g.filas.length, COLORES[i % COLORES.length], g.filas, true);
  });
  if ((d.quitados || []).length) bloque('NO VAN · LE QUITARON EL ✅ LIMA · ' + d.quitados.length, '#c62828', d.quitados.map(function (x) { return Object.assign({}, x, { quitado: x.nota }); }), false);
  if (d.no_salen.length) bloque('NO SALEN · ' + d.no_salen.length, '#a52a2a', d.no_salen, false);
  d.otro_dia.forEach(function (g) { bloque('PARA EL ' + g.titulo + ' · ' + g.filas.length, '#5b2333', g.filas, false); });
  sh.setFrozenRows(4);
}
`;
}
