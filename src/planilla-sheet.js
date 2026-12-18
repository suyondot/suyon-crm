// 📋 Planilla de Lima en Google Sheets (17 dic 2026, pedido de Jordan): su hermano armaba a mano en un Google Sheet
// la lista de cada motorizado (Víctor, Smith…) con Distrito, Cliente, Pedido, Precio, Tarifa y Nota. Ahora un
// Apps Script dentro de SU hoja pide cada 5 minutos estos datos a Control Total con un enlace secreto de la empresa y
// arma la pestaña del día solo. Control Total no guarda ninguna clave de Google: la hoja es la que pregunta.
import { now, localDay } from './util.js';
import { grupoDe } from './shalompro.js';
import { loteLima, impresasLima, listaMotos } from './motorizados.js';
import { codigoEmpaque } from './empaque.js';
import { cfgOf } from './orders.js';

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

const fila = (x) => ({ id: x.order_id, n: x.number, tienda: x.tienda, distrito: x.distrito || '', cliente: x.nombre || '', apellido: x.apellido || '', pedido: x.empaque || x.pedido || '', detalle: x.pedido || '', precio: x.cobrar, resultado: x.resultado || null, nota: x.res_nota || '' });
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
  };
}

// Código del Apps Script que se pega en la hoja (Extensiones → Apps Script)
export function scriptSheet(url) {
  return `// Control Total → esta hoja. Arma una pestaña por día con la lista de cada motorizado.
// Se actualiza sola cada 5 minutos. Las columnas Tarifa y Nota que escribas a mano se conservan.
const URL_CT = '${url}';
const COLORES = ['#1f4e9c', '#1f6b3a', '#8a3b12', '#6b2c7a', '#0f6e6e', '#7a5a12'];

function instalar() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('actualizar').timeBased().everyMinutes(5).create();
  actualizar();
}

function actualizar() {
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
  const tieneAlgo = d.motos.some(function (g) { return g.filas.length; }) || d.sin_moto.length || d.impresos;
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(d.titulo);
  if (!sh && !tieneAlgo) return;
  // Lo escrito a mano en Tarifa y Nota (por número interno del pedido, columna escondida «id»)
  const manual = {};
  if (sh) {
    const v = sh.getDataRange().getValues();
    for (let i = 0; i < v.length; i++) for (let j = 0; j + 6 < v[i].length; j++) {
      if (v[i][j + 6] && /^id/.test(String((v[3] || [])[j + 6] || ''))) manual[v[i][j + 6]] = [v[i][j + 4], v[i][j + 5]];
    }
    sh.clear();
    sh.getRange(1, 1, sh.getMaxRows(), sh.getMaxColumns()).breakApart();
  } else {
    sh = ss.insertSheet(d.titulo, 0);
  }
  sh.getRange(2, 2).setValue(d.titulo).setFontWeight('bold').setFontSize(13);
  sh.getRange(2, 5).setValue('Actualizado: ' + Utilities.formatDate(new Date(d.hecho), 'America/Lima', 'h:mm a')).setFontColor('#888888');
  let col = 2;
  const bloque = function (titulo, color, filas, conTarifa) {
    const cab = ['Distrito', 'Cliente', 'Pedido', 'Precio', 'Tarifa', 'Nota', 'id'];
    sh.getRange(3, col, 1, 6).merge().setValue(titulo).setBackground(color).setFontColor('#ffffff').setFontWeight('bold').setHorizontalAlignment('center');
    sh.getRange(4, col, 1, 7).setValues([cab]).setBackground(color).setFontColor('#ffffff').setFontWeight('bold').setHorizontalAlignment('center');
    const rows = filas.map(function (x) {
      const m = manual[x.id] || [];
      const nota = m[1] || (x.resultado === 'entregado' ? 'Entregado' : x.resultado === 'no_entregado' ? 'No entregado' + (x.nota ? ': ' + x.nota : '') : x.resultado === 'reprogramado' ? 'Reprogramado' : x.nota || '');
      return [x.distrito, x.cliente, x.pedido, x.precio, conTarifa ? (m[0] || '') : '', nota, x.id];
    });
    if (rows.length) {
      const rg = sh.getRange(5, col, rows.length, 7);
      rg.setValues(rows).setHorizontalAlignment('center').setFontSize(10);
      filas.forEach(function (x, i) {
        const c = x.resultado === 'entregado' ? '#d9f2e1' : x.resultado === 'no_entregado' ? '#fbdcdc' : x.resultado === 'reprogramado' ? '#fff1cc' : null;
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
  d.motos.forEach(function (g, i) {
    bloque(g.nombre.toUpperCase() + ' · ' + g.filas.length, COLORES[i % COLORES.length], g.filas, true);
  });
  if (d.sin_moto.length) bloque('LISTOS SIN MOTORIZADO · ' + d.sin_moto.length, '#b26a00', d.sin_moto, false);
  if (d.por_despachar.length) bloque('IMPRESOS SIN DESPACHAR · ' + d.por_despachar.length, '#777777', d.por_despachar, false);
  if (d.no_salen.length) bloque('NO SALEN · ' + d.no_salen.length, '#a52a2a', d.no_salen, false);
  d.otro_dia.forEach(function (g) { bloque('PARA EL ' + g.titulo + ' · ' + g.filas.length, '#5b2333', g.filas, false); });
  sh.setFrozenRows(4);
}
`;
}
