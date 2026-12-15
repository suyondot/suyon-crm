// 🪪 Factiliza (15 dic 2026): DNI o carnet de extranjería → nombre completo (datos de RENIEC / Migraciones).
// Servicio de un tercero (no oficial). Plan de Jordan: 15,000 consultas al mes. Cada documento se consulta UNA sola vez
// y se guarda (tabla dni_cache): así no se gasta dos veces en la misma clienta. El token va como secreto FACTILIZA_TOKEN.
const base = (env) => String(env.FACTILIZA_BASE || 'https://api.factiliza.com/v1').replace(/\/+$/, '');
const dig = (s) => String(s || '').replace(/\D/g, '');
const DIA = 864e5;

export const factilizaOn = (env) => !!env.FACTILIZA_TOKEN;

// Devuelve { nombre, nombres, paterno, materno } · { error, noExiste } · null (sin token)
export async function reniec(env, doc) {
  if (!factilizaOn(env)) return null;
  let d = dig(doc);
  if (d.length >= 9 && d.length <= 12 && d.length !== 9) d = d.replace(/^0+/, '').padStart(9, '0');
  const tipo = d.length === 8 ? 'dni' : d.length >= 9 && d.length <= 12 ? 'cee' : null;
  if (!tipo) return { error: 'El DNI tiene 8 números (el carnet de extranjería 9).' };
  const c = await env.DB.prepare('SELECT * FROM dni_cache WHERE doc = ?').bind(d).first().catch(() => null);
  if (c && (c.nombre || c.at > Date.now() - 7 * DIA)) return c.nombre ? { nombre: c.nombres ? [c.nombres, c.paterno, c.materno].filter(Boolean).join(' ') : c.nombre, nombres: c.nombres, paterno: c.paterno, materno: c.materno, cache: true } : { error: 'RENIEC no encontró ese documento.', noExiste: true };
  let r;
  try {
    r = await fetch(`${base(env)}/${tipo}/info/${d}`, { headers: { Authorization: `Bearer ${env.FACTILIZA_TOKEN}`, Accept: 'application/json' } });
  } catch {
    return { error: 'No se pudo consultar RENIEC ahora (sin conexión con Factiliza).' };
  }
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 || r.status === 403) return { error: 'El token de Factiliza no funciona (revisa FACTILIZA_TOKEN o tu plan).' };
  if (r.status === 429 || /limite|límite|consultas/i.test(j?.message || '') && !r.ok) return { error: 'Se acabaron las consultas del plan de Factiliza este mes.' };
  const x = j?.data || {};
  const nombres = String(x.nombres || '').trim();
  const paterno = String(x.apellido_paterno || '').trim();
  const materno = String(x.apellido_materno || '').trim();
  // Siempre «nombres + apellido paterno + materno» (Factiliza da nombre_completo con los apellidos primero)
  const nombre = (nombres ? [nombres, paterno, materno].filter(Boolean).join(' ') : String(x.nombre_completo || '').replace(/,/g, ' ')).replace(/\s+/g, ' ').trim();
  const t = Date.now();
  if (!r.ok || !nombre) {
    if (r.status === 404 || j?.success === false) {
      await env.DB.prepare('INSERT INTO dni_cache (doc, nombre, at) VALUES (?, NULL, ?) ON CONFLICT(doc) DO UPDATE SET nombre = NULL, at = excluded.at').bind(d, t).run().catch(() => {});
      return { error: 'RENIEC no encontró ese documento.', noExiste: true };
    }
    return { error: `Factiliza respondió ${r.status}. Vuelve a intentar en un rato.` };
  }
  await env.DB.prepare('INSERT INTO dni_cache (doc, nombre, nombres, paterno, materno, at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(doc) DO UPDATE SET nombre = excluded.nombre, nombres = excluded.nombres, paterno = excluded.paterno, materno = excluded.materno, at = excluded.at')
    .bind(d, nombre, nombres, paterno, materno, t).run().catch(() => {});
  return { nombre, nombres, paterno, materno };
}
