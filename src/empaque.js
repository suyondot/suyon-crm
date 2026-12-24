// Código de empaque (pedido de Jordan, 12 dic 2026): una línea corta al final del formulario para pegar en la etiqueta
// y que las empaquetadoras sepan qué armar. Tres primeras letras de cada palabra:
//   Vestido Cuello Mao · talla L · Negro y Vino  →  Ves Mao L Neg/Vin
//   2 Polo Cuello Mao M Lila + 1 M Amarillo     →  Pol Mao M 2Lil/Ama
//   Pantalón formal M Azul noche y Perla         →  For M Azu/Per
// Varias tallas: «Ves Mao L Neg | M Vin». Varios productos: «… + For M Per».

import { tallaTxt } from './cintura.js';

const sinTilde = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '');

// Palabras que no aportan al código del producto
const SOBRA = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'con', 'y', 'para', 'en', 'cuello', 'corte', 'tipo', 'modelo', 'stretch', 'oficial', 'nuevo', 'nueva']);
// «Pantalón formal» → FOR (el pantalón se sobreentiende); solo si queda otra palabra
const GENERICO = new Set(['pantalon', 'pantalones']);

const palabras = (s) => sinTilde(s).toLowerCase().replace(/[^a-z0-9ñ ]+/g, ' ').split(/\s+/).filter(Boolean);
// «Ves Mao L Neg/Vin» (pedido de Jordan, 12 dic): primera letra en mayúscula, la talla tal cual
const tres = (w) => { const s = w.slice(0, 3); return s.charAt(0).toUpperCase() + s.slice(1); };

export function codigoProducto(nombre, cfg = {}) {
  const fijo = cfg.codigos && cfg.codigos[sinTilde(nombre).toLowerCase().trim()];
  if (fijo) return String(fijo).trim();
  let ws = palabras(nombre).filter((w) => !SOBRA.has(w) && !/^\d+$/.test(w));
  if (ws.length > 1) ws = ws.filter((w) => !GENERICO.has(w));
  if (!ws.length) ws = palabras(nombre).slice(0, 1);
  return ws.slice(0, 2).map(tres).join(' ');
}

// Color: 3 letras de la primera palabra («Azul noche» → AZU, «Celeste bebé» → CEL); si la tienda tiene otro color
// que empieza igual («Azul acero» y «Azul eléctrico», «Gris claro» y «Gris oscuro») se agrega la segunda (AZU ACE)
const palColor = (c) => palabras(c).filter((w) => !['de', 'y', 'color'].includes(w));
export function codigoColor(c, todos = []) {
  const ws = palColor(c);
  if (!ws.length) return '';
  const k = ws.join(' ');
  const choca = todos.some((o) => { const ow = palColor(o); return ow.length && ow[0] === ws[0] && ow.join(' ') !== k; });
  return (choca ? ws.slice(0, 2) : ws.slice(0, 1)).map(tres).join(' ');
}

export function codigoEmpaque(items, cfg = {}) {
  const todos = [...(Array.isArray(cfg.colores) ? cfg.colores : []), ...(items || []).map((it) => it.color)].filter(Boolean);
  const prods = new Map();
  for (const it of items || []) {
    const p = String(it.producto || cfg.producto || '').trim();
    if (!p) continue;
    const k = sinTilde(p).toLowerCase();
    if (!prods.has(k)) prods.set(k, { p, tallas: new Map() });
    const t = tallaTxt(it).toUpperCase(); // «S (28)»
    const g = prods.get(k);
    if (!g.tallas.has(t)) g.tallas.set(t, []);
    g.tallas.get(t).push(it);
  }
  const partes = [];
  for (const { p, tallas } of prods.values()) {
    const grupos = [];
    for (const [t, its] of tallas) {
      const cols = new Map();
      for (const it of its) {
        const c = codigoColor(it.color, todos);
        if (!c) continue;
        cols.set(c, (cols.get(c) || 0) + (Number(it.cantidad) || 1));
      }
      const cs = [...cols].map(([c, n]) => (n > 1 ? `${n}${c}` : c)).join('/');
      grupos.push([t, cs].filter(Boolean).join(' '));
    }
    const g = grupos.filter(Boolean).join(' | ');
    partes.push([codigoProducto(p, cfg), g].filter(Boolean).join(' '));
  }
  return partes.join(' + ');
}

export const lineaEmpaque = (codigo) => (codigo ? `📦 Código de empaque: ${codigo}` : '');

// Formulario que escribió la IA → mismo formulario + la línea del código al final
// itemsDe(texto) arma las prendas del formulario (lo pasa quien llama, para no cruzar módulos)
export function conCodigoEmpaque(texto, itemsDe, cfg = {}) {
  const t = String(texto || '');
  if (!/pedido\s*:/i.test(t) || !/monto total\s*:/i.test(t) || /c[oó]digo de empaque/i.test(t)) return t;
  const items = itemsDe(t) || [];
  if (!items.some((it) => it.color || it.talla)) return t;
  const cod = codigoEmpaque(items, cfg);
  return cod ? `${t.replace(/\s+$/, '')}\n\n${lineaEmpaque(cod)}` : t;
}
