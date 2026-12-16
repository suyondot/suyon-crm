// Corrige mayúsculas, tildes y puntuación de lo que escribe el equipo antes de mandarlo a la clienta.
// Regla de oro: solo se aceptan cambios que NO cambian las palabras (mismo texto sin tildes, sin mayúsculas y sin signos).
// Si la IA tarda, falla o cambia alguna palabra, se manda tal cual lo escribió la asesora.
import { now, localDay } from './util.js';
import { addSpend } from './saldo.js';
import { iaAllowed, anthropicKeyFor } from './billetera.js';

const MODEL = 'claude-haiku-5-5';
const PROMPT = `Corrige la ortografía de este mensaje de WhatsApp en español peruano que una vendedora le escribe a una clienta.
Solo puedes: poner mayúsculas donde van, poner tildes que faltan (qué/que, está/esta, sí/si, más/mas, tú/tu según el sentido), agregar o quitar comas y puntos, y agregar ¿ ¡ al inicio de preguntas y exclamaciones.
NO cambies, agregues, quites ni reordenes palabras. NO cambies emojis, números, montos, nombres de colores, tallas ni saltos de línea. No pongas punto final si el mensaje termina en emoji o en pregunta.
Responde SOLO con el mensaje corregido, sin comillas ni explicaciones.`;

// Lo que debe quedar igual: letras y números, sin tildes ni mayúsculas
export const skeleton = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9\p{Extended_Pictographic}]+/gu, ' ').trim();

export async function fixSpelling(env, store, text) {
  if (!text || text.length < 3 || text.length > 1500) return text;
  const key = await anthropicKeyFor(env, store.id).catch(() => null); // alumnos: su propia clave
  if (!key) return text;
  if (/https?:\/\/|www\.|@\w|\{|\}/i.test(text)) return text; // enlaces, correos o variables: no se tocan
  if (!/[a-záéíóúñ]{2}/i.test(text)) return text; // solo emojis o números
  if (!(await iaAllowed(env, store.id)).ok) return text; // sin saldo de IA: va tal cual
  let out = '';
  try {
    const ctl = new AbortController();
    const tm = setTimeout(() => ctl.abort(), 3500);
    const res = await fetch((env.ANTHROPIC_API || 'https://api.anthropic.com') + '/v1/messages', {
      method: 'POST',
      signal: ctl.signal,
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: MODEL, max_tokens: Math.min(1200, 60 + text.length), system: PROMPT, messages: [{ role: 'user', content: `<mensaje>\n${text}\n</mensaje>` }] }),
    });
    clearTimeout(tm);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return text;
    out = (data.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('').replace(/^\s*<mensaje>\s*|\s*<\/mensaje>\s*$/g, '').trim();
    const inTok = data.usage?.input_tokens || 0;
    const outTok = data.usage?.output_tokens || 0;
    await env.DB.prepare(
      `INSERT INTO ia_usage (store_id, day, calls, in_tokens, out_tokens, cost) VALUES (?, ?, 1, ?, ?, ?)
       ON CONFLICT (store_id, day) DO UPDATE SET calls = calls + 1, in_tokens = in_tokens + excluded.in_tokens, out_tokens = out_tokens + excluded.out_tokens, cost = cost + excluded.cost`
    ).bind(store.id, localDay(now(), store.timezone || 'America/Lima'), inTok, outTok, (inTok * 0.1 + outTok * 0.5) / 1e6).run().catch(() => {});
    await addSpend(env, 'anthropic', (inTok * 0.1 + outTok * 0.5) / 1e6, store.timezone, store.id);
  } catch {
    return text;
  }
  if (!out || out.length > text.length * 1.3 + 10) return text;
  if (skeleton(out) !== skeleton(text)) return text; // cambió alguna palabra: se manda lo original
  // Saltos de línea: deben ser los mismos
  if ((out.match(/\n/g) || []).length !== (text.match(/\n/g) || []).length) return text;
  return out;
}

// ✨ «Ponerle emojis» (16 dic 2026, pedido de Jordan: que los mensajes del equipo no salgan secos).
// La IA agrega emojis y un tono cálido SIN cambiar ningún dato: todos los números del mensaje deben seguir iguales.
const PROMPT_CALIDO = `Eres la asesora de ventas de una tienda de ropa en Perú que escribe por WhatsApp a sus clientas.
Te paso un mensaje que escribió una vendedora. Devuélvelo más cálido y cercano, con emojis que encajen (entre 2 y 6, al final de frases o junto a lo que nombran: 😍💕✨🙌🛍️📦🚚😊🤗🔥👇).
Reglas:
- Mantén el mismo sentido, el mismo orden y la misma información. Puedes agregar palabras cortas y cariñosas (ej. «preciosa», «con mucho gusto», «¡claro que sí!») y mejorar la puntuación.
- NO cambies ni inventes números, precios, montos, fechas, horas, tallas, colores, direcciones, nombres, códigos, claves ni enlaces.
- No lo alargues demasiado: como máximo un 50 % más largo. Respeta los saltos de línea.
- Español peruano natural, sin «c/u», sin exagerar.
Responde SOLO con el mensaje final, sin comillas ni explicaciones.`;

const numeros = (s) => (String(s || '').match(/\d+(?:[.,]\d+)?/g) || []).map((x) => x.replace(',', '.')).sort();

export async function ponerEmojis(env, store, text) {
  text = String(text || '').trim();
  if (!text) return { error: 'Escribe primero tu mensaje.' };
  if (text.length > 1500) return { error: 'El mensaje es muy largo para ponerle emojis.' };
  const key = await anthropicKeyFor(env, store.id).catch(() => null);
  if (!key) return { error: 'Esta tienda no tiene IA conectada.' };
  if (!(await iaAllowed(env, store.id)).ok) return { error: 'La IA de esta tienda no tiene saldo ahora.' };
  let out = '';
  try {
    const ctl = new AbortController();
    const tm = setTimeout(() => ctl.abort(), 9000);
    const res = await fetch((env.ANTHROPIC_API || 'https://api.anthropic.com') + '/v1/messages', {
      method: 'POST',
      signal: ctl.signal,
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: MODEL, max_tokens: Math.min(1500, 200 + text.length * 2), system: PROMPT_CALIDO, messages: [{ role: 'user', content: `<mensaje>\n${text}\n</mensaje>` }] }),
    });
    clearTimeout(tm);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { error: 'La IA no respondió. Prueba otra vez.' };
    out = (data.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('').replace(/^\s*<mensaje>\s*|\s*<\/mensaje>\s*$/g, '').replace(/^["«]|["»]$/g, '').trim();
    const inTok = data.usage?.input_tokens || 0;
    const outTok = data.usage?.output_tokens || 0;
    await env.DB.prepare(
      `INSERT INTO ia_usage (store_id, day, calls, in_tokens, out_tokens, cost) VALUES (?, ?, 1, ?, ?, ?)
       ON CONFLICT (store_id, day) DO UPDATE SET calls = calls + 1, in_tokens = in_tokens + excluded.in_tokens, out_tokens = out_tokens + excluded.out_tokens, cost = cost + excluded.cost`
    ).bind(store.id, localDay(now(), store.timezone || 'America/Lima'), inTok, outTok, (inTok * 0.1 + outTok * 0.5) / 1e6).run().catch(() => {});
    await addSpend(env, 'anthropic', (inTok * 0.1 + outTok * 0.5) / 1e6, store.timezone, store.id);
  } catch {
    return { error: 'La IA tardó mucho. Prueba otra vez.' };
  }
  if (!out || out.length > text.length * 2 + 80) return { error: 'No salió bien. Prueba otra vez o pon los emojis a mano.' };
  // Ningún número puede cambiar (precios, fechas, DNI, celulares, claves…)
  if (numeros(out).join('|') !== numeros(text).join('|')) return { error: 'La IA cambió un número, así que no lo usé. Pon los emojis a mano.' };
  return { text: out };
}
