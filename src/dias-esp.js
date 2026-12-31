// (23 dic 2026, pedido de Jordan) Días especiales por tienda (bot_settings.dias_esp, JSON):
// [{ dia: 'AAAA-MM-DD', cerrado: 1 }]  → ese día no hay entregas en Lima ni envíos a provincia
// [{ dia, horario: 'de 11 a. m. a 6 p. m.', corte_h: 13, prov_corte_h: 12, nota }] → horario de entrega en Lima
// y horas de corte propias de ese día. Lo usan el bot, el mensaje al agendar, Despacho y Motorizados.
import { localDay, localParts } from './util.js';

const DAY = 864e5;
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

export function diasEsp(s) {
  try {
    const a = typeof s?.dias_esp === 'string' ? JSON.parse(s.dias_esp) : s?.dias_esp;
    return Array.isArray(a) ? a.filter((x) => x && /^\d{4}-\d{2}-\d{2}$/.test(x.dia || '')) : [];
  } catch {
    return [];
  }
}
export const espDe = (s, dia) => diasEsp(s).find((x) => x.dia === dia) || null;
export const cerrado = (s, dia) => !!espDe(s, dia)?.cerrado;

// Cuántos días faltan para la entrega en Lima si se confirma en «t»
export function entregaAdd(t, tz, s = {}) {
  const p = localParts(t, tz);
  const ok = (add) => {
    if (cerrado(s, localDay(t + add * DAY, tz))) return false;
    const dow = (p.dow + add) % 7;
    return dow === 6 ? s.entrega_sab !== 0 && s.entrega_sab !== false : dow === 0 ? !!s.entrega_dom : true;
  };
  const e0 = espDe(s, localDay(t, tz));
  const corte = Number(e0?.corte_h ?? s.corte_h ?? 13);
  let add = ok(0) && p.h + p.m / 60 < corte ? 0 : 1;
  while (add < 10 && !ok(add)) add++;
  return add;
}

// Provincia: cuántos días faltan para el envío por agencia si se agenda en «t» (domingos no; días cerrados no)
export function provinciaAdd(t, tz, s = {}, corteBase = 14) {
  const p = localParts(t, tz);
  const ok = (add) => (p.dow + add) % 7 !== 0 && !cerrado(s, localDay(t + add * DAY, tz));
  const e0 = espDe(s, localDay(t, tz));
  const corte = Number(e0?.prov_corte_h ?? corteBase ?? 14);
  let add = ok(0) && p.h + p.m / 60 < corte ? 0 : 1;
  while (add < 10 && !ok(add)) add++;
  return add;
}

export function textoDia(add, t, tz) {
  const dow = (localParts(t, tz).dow + add) % 7;
  if (add === 0) return 'HOY';
  if (add === 1) return dow === 1 ? 'MAÑANA lunes' : 'MAÑANA';
  return `el ${DIAS[dow].toUpperCase()}`;
}

// Horario de entrega en Lima del día que toca (el especial si ese día tiene uno)
export function horarioDia(s, t, tz) {
  const dia = localDay(t + entregaAdd(t, tz, s) * DAY, tz);
  return espDe(s, dia)?.horario || s.entrega_horario || 'entre 2 y 8 p.m.';
}

const fechaLarga = (dia) => {
  const d = new Date(`${dia}T12:00:00-05:00`);
  return `${DIAS[d.getUTCDay()]} ${Number(dia.slice(8))} de ${MESES[Number(dia.slice(5, 7)) - 1]}`;
};

// Sección para la IA cuando hay un día especial en los próximos 3 días
export function seccionDiasEsp(s, t, tz, provCorte = 14) {
  const hoy = localDay(t, tz);
  const lim = localDay(t + 3 * DAY, tz);
  const prox = diasEsp(s).filter((x) => x.dia >= hoy && x.dia <= lim).sort((a, b) => (a.dia < b.dia ? -1 : 1));
  if (!prox.length) return '';
  const lineas = prox.map((x) => {
    if (x.cerrado) return `- ${fechaLarga(x.dia)}${x.nota ? ` (${x.nota})` : ''}: NO trabajamos. No hay entregas en Lima ni envíos a provincia${x.agencia_cerrada ? ', y las agencias Shalom están CERRADAS (no se puede recoger)' : ''}. Nunca ofrezcas ese día.`;
    const partes = [];
    if (x.horario) partes.push(`entregas en Lima ${x.horario} (no el horario de siempre)`);
    if (x.corte_h != null) partes.push(`los pedidos de Lima se agendan para ese día hasta ${hora(x.corte_h)}`);
    if (x.prov_corte_h != null) partes.push(`provincia sale ese día si se agenda antes de ${hora(x.prov_corte_h)}`);
    if (x.agencia_cerrada) partes.push('las agencias Shalom están CERRADAS (no se puede recoger)');
    else if (x.agencia_hasta != null) partes.push(`las agencias Shalom atienden para recoger solo hasta ${hora(x.agencia_hasta)}`);
    return `- ${fechaLarga(x.dia)}${x.nota ? ` (${x.nota})` : ''}: ${partes.join('; ').replace(/\.$/, '')}.`;
  });
  const lima = textoDia(entregaAdd(t, tz, s), t, tz);
  const prov = textoDia(provinciaAdd(t, tz, s, provCorte), t, tz);
  return `\n\n## DÍAS ESPECIALES (fiestas; esto manda sobre tu guía)\n${lineas.join('\n')}\nSi una clienta de Lima confirma AHORA, su pedido llega ${lima}, ${String(horarioDia(s, t, tz)).replace(/\.+$/, '')}. Si una clienta de provincia confirma AHORA (con su adelanto), su pedido sale por la agencia ${prov}. Si te pregunta por qué, dile con cariño que son las fiestas 🎄.`;
}
// 30 dic: acepta medias horas (10.5 = «las 10:30 a. m.»)
const hora = (h) => {
  const v = Number(h);
  const n = Math.floor(v);
  const mm = Math.round((v - n) * 60);
  const hh = n === 12 || n === 0 ? 12 : n % 12;
  const x = n === 12 && !mm ? '12 del mediodía' : `${hh}${mm ? `:${String(mm).padStart(2, '0')}` : ''} ${n < 12 ? 'a. m.' : 'p. m.'}`;
  return (hh === 1 ? 'la ' : 'las ') + x;
};

// ¿Se puede recoger en la agencia a esta hora? (día con agencias cerradas o pasada su hora de atención → no)
export function agenciaAbierta(s, t, tz) {
  const e = espDe(s, localDay(t, tz));
  if (!e) return true;
  if (e.agencia_cerrada) return false;
  const lp = localParts(t, tz);
  if (e.agencia_hasta != null && lp.h + lp.m / 60 >= Number(e.agencia_hasta)) return false;
  return true;
}
// Texto para el aviso de recojo en fiestas: «Hoy jueves 24 la agencia atiende solo hasta las 4 p. m. y mañana está cerrada (abre el sábado 26).»
export function avisoAgencia(s, t, tz) {
  const hoy = espDe(s, localDay(t, tz));
  const partes = [];
  if (hoy?.agencia_cerrada) partes.push('Hoy la agencia está cerrada');
  else if (hoy?.agencia_hasta != null) partes.push(`Hoy ${fechaLarga(localDay(t, tz)).replace(/ de \S+$/, '')} la agencia atiende *solo hasta ${hora(hoy.agencia_hasta)}*`);
  let add = 1;
  const cerr = [];
  while (add < 6) {
    const d = localDay(t + add * DAY, tz);
    if (!espDe(s, d)?.agencia_cerrada) break;
    cerr.push(d);
    add++;
  }
  if (cerr.length) {
    const abre = localDay(t + add * DAY, tz);
    partes.push(`${add === 2 ? 'mañana' : 'los próximos días'} está cerrada (abre el ${fechaLarga(abre).replace(/ de \S+$/, '')})`);
  }
  // 30 dic: frase propia del día (Año Nuevo: «luce tus prendas…»)
  return partes.length ? partes.join(' y ') + ` ${hoy?.emoji || '🎄'}` + (hoy?.aviso ? ` ${hoy.aviso}` : '') : '';
}
