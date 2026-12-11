// Rastreo de guías Olva (10 dic 2026). Olva no tiene API pública: su página de rastreo
// (tracking.olvacourier.com/?q=AA-NNNNNNNN) trae el estado escrito dentro de la página como
// «var OlvaTracking = {...}». Se lee esa página igual que la abre cualquier clienta, una guía a la vez y sin apuro.
import { PASOS } from './shalom.js';

export const OLVA_TRACK = 'https://tracking.olvacourier.com/';

// La guía física dice «42614211-24» (número - año); la página de Olva pide «24-42614211».
export function olvaNro(guia, t) {
  const s = String(guia || '').replace(/\s+/g, '');
  let m = s.match(/^(\d{2})-(\d{5,12})$/);
  if (m) return `${m[1]}-${m[2]}`;
  m = s.match(/(\d{5,12})-(\d{2})(?!\d)/);
  if (m) return `${m[2]}-${m[1]}`;
  const d = s.replace(/\D/g, '');
  if (/^\d{5,12}$/.test(d)) return `${String(new Date((t || Date.now()) - 5 * 3600e3).getUTCFullYear()).slice(2)}-${d}`;
  return null;
}

// Estado de Olva → paso de nuestro rastreo (registrado, origen, transito, destino, entregado)
function pasoDe(code, name) {
  const c = String(code || '').toUpperCase();
  const n = String(name || '').toLowerCase();
  if (/ENTREGADO/.test(c) || /entregad|recogi/.test(n)) return 'entregado';
  if (/AGENCIA|RECOJO|DISPONIBLE|DESTINO/.test(c) || /agencia|recoger|recojo|disponible|destino/.test(n)) return 'destino';
  if (/REGISTRADO/.test(c)) return 'registrado';
  if (/ALMACEN|RECIBIDO|ADMITIDO/.test(c)) return 'origen';
  if (/RUTA|TRANSITO|REPARTO|DESPACH|PROCESO/.test(c)) return 'transito';
  return null;
}

export function leerOlva(html) {
  const m = String(html || '').match(/var OlvaTracking = (\{[\s\S]*?\});\s*\n/);
  if (!m) return { ok: false, error: 'La página de Olva cambió: no encontré el estado.' };
  let o;
  try {
    o = JSON.parse(m[1]);
  } catch {
    return { ok: false, error: 'La página de Olva cambió: no pude leer el estado.' };
  }
  const td = o.trackingData;
  const cur = td?.currentStatus;
  if (!cur) return { ok: false, error: o.errorMsg || 'Olva no encuentra esa guía (revisa el número y el año).' };
  const key = pasoDe(cur.code, cur.name);
  const devuelto = /DEVUEL|RETORN/i.test(`${cur.code} ${cur.name}`);
  const fecha = cur.date ? new Date(cur.date).toLocaleString('es-PE', { timeZone: 'America/Lima' }) : null;
  const orden = PASOS.map((p) => p[0]);
  const pasos = PASOS.map(([k, label]) => ({ k, label, fecha: null, ok: key ? orden.indexOf(k) <= orden.indexOf(key) && k !== 'reparto' : false }));
  return { ok: true, summary: { key: devuelto ? null : key, estado: devuelto ? 'Devuelto' : `Olva: ${cur.name}`, fecha, demora: null, pasos, numero: td.tracking?.number || null } };
}

export async function trackOlva(env, guia, t) {
  const q = olvaNro(guia, t);
  if (!q) return { ok: false, error: 'El número de la guía Olva debe ser como 42614211-26 (número y año).' };
  let r;
  try {
    r = await fetch(`${env.OLVA_TRACK_URL || OLVA_TRACK}?q=${encodeURIComponent(q)}`, { headers: { accept: 'text/html', 'user-agent': 'Mozilla/5.0 (ControlTotal)' } });
  } catch (e) {
    return { ok: false, error: `La página de Olva no responde (${String(e.message || e).slice(0, 80)})` };
  }
  if (!r.ok) return { ok: false, error: `La página de Olva respondió ${r.status}` };
  return leerOlva(await r.text());
}
