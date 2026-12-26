// 📦 Empaque de provincia (15 dic 2026, pedido de Jordan): se imprimen las etiquetas, cada paquete que se empaca se
// escanea (✅ empacado) y se arma solo el tablero del día: impresas, empacadas, las que no se empacaron (con su motivo),
// las registradas en Shalom y las que no se pudieron registrar (con su motivo y el chat a un clic).
// Así a Shalom solo se registran las guías de lo que SÍ se empacó (lo que no tiene stock no se registra).
import { now, sedeCorta, titulo } from './util.js';
import { addEvent } from './orders.js';
import { limpiarQR } from './despacho.js';
import { ojoPedido } from './motorizados.js';

const DAY = 864e5;
const dig = (s) => String(s || '').replace(/\D/g, '');
const DESP_TXT = { stock: '❌ Falta stock', cancelo: '🚫 Canceló', reprog: '📅 Reprogramado' };
const diaIni = (dia) => Date.parse(`${dia}T00:00:00-05:00`);
const fecha = (t) => (t ? new Date(t).toLocaleDateString('es-PE', { timeZone: 'America/Lima', weekday: 'short', day: 'numeric', month: 'short' }) : '');
// ¿El paquete ya salió de verdad? (Shalom/Olva ya lo movió o la clienta ya lo recogió). Una guía creada por Control Total
// que sigue «En agencia de origen» NO salió: es una guía lista esperando que se deje el paquete.
const SALIDOS = ['en_camino', 'en_agencia', 'falta_abonar', 'recogido', 'no_recogido', 'entregado'];
export function yaSalio(o, ini = 0) {
  if (!o.guia) return false;
  if ((o.enviado_at || o.created_at || 0) >= ini) return false; // guía de hoy: sale hoy, es lo normal
  if (SALIDOS.includes(o.status)) return true;
  return /tr[aá]nsito|destino|reparto|entregad|recogi|devuelt/i.test(o.guia_estado || '');
}

// Pedidos del día: impresos hoy, empacados hoy o impresos ayer que siguen en el almacén
async function pedidosDelDia(env, stores, dia) {
  const ids = stores.map((s) => s.id);
  if (!ids.length) return [];
  const ini = diaIni(dia);
  const fin = ini + DAY;
  const ph = ids.map(() => '?').join(',');
  const { results } = await env.DB.prepare(
    `SELECT * FROM orders WHERE store_id IN (${ph}) AND modo = 'agencia' AND (
       (etiqueta_at >= ? AND etiqueta_at < ?) OR (desp_at >= ? AND desp_at < ?)
       OR (etiqueta_at >= ? AND etiqueta_at < ? AND desp IS NULL AND guia IS NULL AND status = 'validado'))
     ORDER BY COALESCE(desp_at, etiqueta_at) DESC LIMIT 800`
  ).bind(...ids, ini, fin, ini, fin, ini - DAY, ini).all();
  return results;
}

export async function tableroProv(env, stores, dia) {
  const { agenciaDe, resolverAgencia, partirNombre, numerosDelChat, vaAereo, SIN_AEREO, puedePasarAereo } = await import('./crearguias.js');
  const byId = Object.fromEntries(stores.map((s) => [s.id, s]));
  const os = await pedidosDelDia(env, stores, dia);
  const t = now();
  const ini = diaIni(dia);
  const filas = [];
  for (const o of os) {
    const st = byId[o.store_id];
    const r = {
      order_id: o.id, store_id: o.store_id, tienda: st?.name || '', company_id: st?.company_id || null, number: o.number, chat_id: o.chat_id,
      nombre: titulo(o.nombre || ''), dni: o.dni || '', celular: dig(o.celular).slice(-9), sede: sedeCorta(o.sede || '') || titulo(o.ciudad || ''),
      courier: o.courier || 'shalom', status: o.status, etiqueta_at: o.etiqueta_at || null, desp: o.desp || null, desp_at: o.desp_at || null,
      desp_nota: o.desp_nota || '', guia: o.guia_codigo || o.guia || '', motivo: '', falta: [],
    };
    if (o.guia && yaSalio(o, ini)) {
      r.estado = 'ya_salio';
      r.motivo = `Ya salió el ${fecha(o.enviado_at || o.guia_at)}${o.guia_estado ? ` · ${o.guia_estado}` : ''}. Este paquete NO debe enviarse otra vez.`;
    } else if (o.guia) {
      r.estado = 'registrada';
      r.aereo = !!o.guia_aerea;
      if (o.guia_ose && o.aviso_espera && !o.guia_aerea) r.pasar_aereo = puedePasarAereo(o, await agenciaDe(env, o).catch(() => null));
      if (o.guia_ose && (o.enviado_at || 0) < ini) r.motivo = `Guía creada el ${fecha(o.enviado_at)}: Shalom todavía no recibe el paquete. Va hoy con ESA guía (no crees otra).`;
    }
    else if (o.desp === 'salio') {
      if (r.courier === 'olva') {
        r.estado = 'olva';
        r.motivo = 'Va por Olva: la guía se hace en Olva y se sube su boleta.';
      } else if (o.guia_creando && o.guia_creando > t - 3 * 60e3) {
        r.estado = 'fila';
        r.motivo = o.guia_creando > t ? 'Shalom pidió esperar: el sistema la crea solo en unos minutos.' : 'Se está creando…';
      } else {
        const ag = (await agenciaDe(env, o).catch(() => null)) || (await resolverAgencia(env, o).catch(() => null));
        if (ag) r.sede = sedeCorta(o.sede || '');
        r.aereo = vaAereo(o, ag);
        r.sin_aereo = r.aereo && o.guia_error === SIN_AEREO;
        if (!/^(\d{8}|\d{9,12})$/.test(dig(o.dni))) r.falta.push('DNI');
        if (!/^9\d{8}$/.test(dig(o.celular).slice(-9))) r.falta.push('celular');
        if (!partirNombre(o.nombre)) r.falta.push('nombre');
        if (!ag) r.falta.push('agencia');
        if (o.status !== 'validado') {
          r.estado = 'problema';
          r.motivo = o.status === 'por_pagar' ? 'Su pago todavía no está validado (Yape por validar).' : `El pedido está en «${o.status}», no en Validado.`;
        } else if (r.falta.length) {
          r.estado = 'problema';
          r.motivo = `Falta ${r.falta.join(', ')}${r.falta.includes('agencia') && o.sede ? ` (escribió «${o.sede}»)` : ''}.`;
        } else if (o.guia_error) {
          r.estado = 'problema';
          r.motivo = o.guia_error;
        } else r.estado = 'por_registrar';
      }
      if (r.estado === 'problema' && o.chat_id && (r.falta.includes('DNI') || r.falta.includes('celular') || /dni|document|reniec|destinatario|persona|nombre/i.test(r.motivo))) {
        r.sugerencias = await numerosDelChat(env, o.chat_id, o).catch(() => null);
      }
    } else if (o.desp) {
      r.estado = 'no_sale';
      r.motivo = `${DESP_TXT[o.desp] || o.desp}${o.desp_nota ? ` · ${o.desp_nota}` : ''}`;
    } else r.estado = 'no_empacada';
    filas.push(r);
  }
  const n = (e) => filas.filter((x) => x.estado === e).length;
  return {
    dia,
    filas,
    cuenta: {
      impresas: filas.filter((x) => x.etiqueta_at).length,
      empacadas: filas.filter((x) => x.desp === 'salio').length,
      ya_salio: n('ya_salio'),
      no_empacadas: n('no_empacada'),
      no_sale: n('no_sale'),
      por_registrar: n('por_registrar'),
      registradas: n('registrada'),
      problema: n('problema'),
      fila: n('fila'),
      olva: n('olva'),
    },
  };
}

// Escaneo rápido de empaque: el QR de la etiqueta = ✅ empacado (sin tocar botones). Devuelve cómo va el día.
export async function empacar(env, stores, code, userId, dia) {
  const qr = limpiarQR(code);
  if (qr.length < 4) return { error: 'Ese código no es de una etiqueta.' };
  const ids = stores.map((s) => s.id);
  const o = await env.DB.prepare(`SELECT * FROM orders WHERE qr = ? AND store_id IN (${ids.map(() => '?').join(',')})`).bind(qr, ...ids).first();
  if (!o) return { error: `El código ${qr} no es de un pedido de tus tiendas.` };
  const st = stores.find((s) => s.id === o.store_id);
  const base = { pedido: { order_id: o.id, store_id: o.store_id, number: o.number, nombre: titulo(o.nombre || ''), tienda: st?.name || '', sede: sedeCorta(o.sede || '') || titulo(o.ciudad || ''), lima: o.modo !== 'agencia' } };
  // Ya salió antes (en camino, en agencia o recogido): no se marca, se avisa para no mandarlo dos veces
  const ini0 = diaIni(dia);
  if (o.modo === 'agencia' && yaSalio(o, ini0)) {
    const c0 = await env.DB.prepare(`SELECT SUM(CASE WHEN desp = 'salio' AND desp_at >= ? AND desp_at < ? THEN 1 ELSE 0 END) AS empacadas, SUM(CASE WHEN etiqueta_at >= ? AND etiqueta_at < ? THEN 1 ELSE 0 END) AS impresas FROM orders WHERE store_id IN (${ids.map(() => '?').join(',')}) AND modo = 'agencia' AND (desp_at >= ? OR etiqueta_at >= ?)`)
      .bind(ini0, ini0 + DAY, ini0, ini0 + DAY, ...ids, ini0 - DAY, ini0 - DAY).first();
    await addEvent(env, o.id, 'edicion', `⚠️ Se escaneó su etiqueta para empacar, pero ya había salido el ${fecha(o.enviado_at || o.guia_at)}`, userId).catch(() => {});
    return { ok: true, ya_salio: `Ya salió el ${fecha(o.enviado_at || o.guia_at)}${o.guia_estado ? ` (${o.guia_estado})` : ''}. NO lo envíes otra vez.`, ...base, cuenta: { empacadas: c0?.empacadas || 0, impresas: c0?.impresas || 0 } };
  }
  // Lima (16 dic): un pedido entregado, cancelado o marcado «no sale» no se empaca otra vez
  if (o.modo !== 'agencia' && ['entregado', 'cancelado'].includes(o.status)) {
    return { ok: true, ya_salio: o.status === 'entregado' ? 'Este pedido YA FUE ENTREGADO. NO lo empaques otra vez.' : 'Este pedido está CANCELADO: no se empaca.', ...base, cuenta: await cuentaDia(env, ids, diaIni(dia), 'lima') };
  }
  // (19 dic) Marcado en Despacho como Canceló / Falta stock / Reprogramado: NO se empaca. Antes el escáner pisaba la
  // marca y el pedido repetido #543 de Jean Sirena terminó registrado en Shalom. Para mandarlo igual, primero se quita
  // la marca en Despacho.
  if (['cancelo', 'stock', 'reprog'].includes(o.desp)) {
    await addEvent(env, o.id, 'edicion', `⛔ Se escaneó para empacar, pero está marcado «${DESP_TXT[o.desp] || o.desp}»: no se empacó`, userId).catch(() => {});
    return { ok: true, ya_salio: `Está marcado «${DESP_TXT[o.desp] || o.desp}»${o.desp_nota ? `: ${o.desp_nota}` : ''}. NO lo empaques ni lo mandes.`, ...base, cuenta: await cuentaDia(env, ids, diaIni(dia), o.modo === 'agencia' ? 'agencia' : 'lima') };
  }
  // Lima (21 dic): le quitaron el ✅ LIMA → no va; reprogramado de días antes → aviso para confirmarle a la clienta
  const ojo = o.modo !== 'agencia' ? await ojoPedido(env, o, dia) : {};
  if (ojo.quitado) {
    await addEvent(env, o.id, 'edicion', '⛔ Se escaneó para empacar, pero le habían quitado el ✅ LIMA: no se empacó', userId).catch(() => {});
    return { ok: true, ya_salio: `${ojo.quitado}. NO lo empaques.`, ...base, cuenta: await cuentaDia(env, ids, diaIni(dia), 'lima') };
  }
  // (21 dic) Es para otro día (lo pidió la clienta o se reprogramó): hoy no se empaca, sale ese día
  if (ojo.futuro && o.desp !== 'salio') {
    await addEvent(env, o.id, 'edicion', `📅 Se escaneó para empacar, pero es para el ${o.entrega}: no se empacó`, userId).catch(() => {});
    return { ok: true, ya_salio: ojo.futuro, ...base, cuenta: await cuentaDia(env, ids, diaIni(dia), 'lima') };
  }
  let ya = o.desp === 'salio';
  const antes = ya ? { at: o.desp_at, por: o.desp_by ? (await env.DB.prepare('SELECT name FROM users WHERE id = ?').bind(o.desp_by).first())?.name || '' : '' } : null;
  if (!ya) {
    const t = now();
    const r = await env.DB.prepare("UPDATE orders SET desp = 'salio', desp_at = ?, desp_by = ?, desp_nota = NULL, updated_at = ? WHERE id = ? AND COALESCE(desp, '') != 'salio'").bind(t, userId, t, o.id).run();
    if (r.meta?.changes) await addEvent(env, o.id, 'edicion', `📦 Empacado (escaneado)${o.desp ? ` · antes: ${DESP_TXT[o.desp] || o.desp}` : ''}`, userId).catch(() => {});
    else ya = true;
  }
  // Ya estaba empacado: se dice cuándo y quién (si fue hoy, puede que hayan agarrado el mismo QR dos veces)
  const ya_txt = ya && antes?.at ? `Ya fue empacado el ${fechaHora(antes.at)}${antes.por ? ` por ${antes.por}` : ''}` : '';
  return { ok: true, ya, ya_txt, ojo: ojo.reprog || null, ...base, cuenta: await cuentaDia(env, ids, diaIni(dia), o.modo === 'agencia' ? 'agencia' : 'lima') };
}
const fechaHora = (t) => new Date(t).toLocaleString('es-PE', { timeZone: 'America/Lima', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
async function cuentaDia(env, ids, ini, modo) {
  const ph = ids.map(() => '?').join(',');
  const c = await env.DB.prepare(
    `SELECT SUM(CASE WHEN desp = 'salio' AND desp_at >= ? AND desp_at < ? THEN 1 ELSE 0 END) AS empacadas,
            SUM(CASE WHEN etiqueta_at >= ? AND etiqueta_at < ? THEN 1 ELSE 0 END) AS impresas
       FROM orders WHERE store_id IN (${ph}) AND modo = ? AND (desp_at >= ? OR etiqueta_at >= ?)`
  ).bind(ini, ini + DAY, ini, ini + DAY, ...ids, modo, ini - DAY, ini - DAY).first();
  return { empacadas: c?.empacadas || 0, impresas: c?.impresas || 0 };
}

// ↺ Borrar los empacados de un día para empezar de nuevo (15 dic, pedido de Jordan). Solo los que todavía no tienen
// guía: lo que ya se registró en Shalom no se toca (la guía sigue).
export async function quitarEmpacados(env, stores, dia, userId) {
  const ids = stores.map((s) => s.id);
  if (!ids.length) return { quitados: 0 };
  const ini = diaIni(dia);
  const { results } = await env.DB.prepare(
    `SELECT id FROM orders WHERE store_id IN (${ids.map(() => '?').join(',')}) AND modo = 'agencia' AND desp = 'salio'
       AND desp_at >= ? AND desp_at < ? AND guia IS NULL`
  ).bind(...ids, ini, ini + DAY).all();
  for (const o of results) {
    await env.DB.prepare('UPDATE orders SET desp = NULL, desp_at = NULL, desp_by = NULL, desp_nota = NULL, updated_at = ? WHERE id = ?').bind(now(), o.id).run();
    await addEvent(env, o.id, 'edicion', '📦 Se borró el empacado (para volver a escanear)', userId).catch(() => {});
  }
  return { quitados: results.length };
}

// 🚚 Escanear para registrar en Shalom: el QR del paquete → su pedido, listo para crear la guía (si no estaba empacado, queda empacado)
export async function paraRegistrar(env, stores, code) {
  const qr = limpiarQR(code);
  if (qr.length < 4) return { error: 'Ese código no es de una etiqueta.' };
  const ids = stores.map((s) => s.id);
  if (!ids.length) return { error: 'No tienes tiendas.' };
  const o = await env.DB.prepare(`SELECT * FROM orders WHERE qr = ? AND store_id IN (${ids.map(() => '?').join(',')})`).bind(qr, ...ids).first();
  if (!o) return { error: `El código ${qr} no es de un pedido de tus tiendas.` };
  const st = stores.find((s) => s.id === o.store_id);
  const pedido = { order_id: o.id, store_id: o.store_id, number: o.number, nombre: titulo(o.nombre || ''), tienda: st?.name || '', sede: sedeCorta(o.sede || '') || titulo(o.ciudad || '') };
  if (o.modo !== 'agencia') return { pedido, aviso: 'Es de LIMA: no se registra en Shalom.' };
  if (o.courier === 'olva') return { pedido, aviso: 'Es de OLVA: no se registra aquí (sube su boleta de Olva).' };
  if (o.guia && yaSalio(o, 0)) return { pedido, aviso: `⛔ Ya salió el ${fecha(o.enviado_at || o.guia_at)}. NO lo envíes otra vez.` };
  if (o.guia) return { pedido, ya: true, guia: o.guia_codigo || o.guia };
  if (o.desp && o.desp !== 'salio') return { pedido, aviso: `Está marcado «${DESP_TXT[o.desp] || o.desp}»: no sale.` };
  // Candado de Jordan: la Cámara 2 solo junta lo que ya pasó por la Cámara 1 (empacado)
  if (o.desp !== 'salio') return { pedido, aviso: 'Todavía NO está empacado: pásalo primero por la Cámara 1.' };
  return { pedido, listo: true };
}
