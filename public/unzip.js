// Fotos de guías dentro de una carpeta comprimida (.zip), como la que baja WhatsApp Web en la Mac (11 dic 2026).
// Se abre en el navegador, sin librerías: lee el índice del .zip y saca cada foto (guardada tal cual o comprimida).
const FOTO = /\.(jpe?g|png|webp)$/i;
const TIPO = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
export const esZip = (f) => /\.zip$/i.test(f.name || '') || /zip/.test(f.type || '');

async function inflar(bytes) {
  const s = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}

// Devuelve las fotos del .zip como archivos (ignora carpetas, __MACOSX y archivos ocultos)
export async function fotosDelZip(file) {
  const buf = new Uint8Array(await file.arrayBuffer());
  const dv = new DataView(buf.buffer);
  let fin = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      fin = i;
      break;
    }
  }
  if (fin < 0) throw new Error(`«${file.name}» no es un .zip válido`);
  const total = dv.getUint16(fin + 10, true);
  let p = dv.getUint32(fin + 16, true);
  const dec = new TextDecoder();
  const out = [];
  for (let n = 0; n < total && dv.getUint32(p, true) === 0x02014b50; n++) {
    const metodo = dv.getUint16(p + 10, true);
    const tam = dv.getUint32(p + 20, true);
    const lnom = dv.getUint16(p + 28, true);
    const lext = dv.getUint16(p + 30, true);
    const lcom = dv.getUint16(p + 32, true);
    const loc = dv.getUint32(p + 42, true);
    const nombre = dec.decode(buf.subarray(p + 46, p + 46 + lnom));
    p += 46 + lnom + lext + lcom;
    const base = nombre.split('/').pop();
    if (!base || base.startsWith('.') || /(^|\/)__MACOSX\//.test(nombre) || !FOTO.test(base)) continue;
    const ini = loc + 30 + dv.getUint16(loc + 26, true) + dv.getUint16(loc + 28, true);
    const crudo = buf.subarray(ini, ini + tam);
    let datos;
    if (metodo === 0) datos = crudo;
    else if (metodo === 8) datos = await inflar(crudo);
    else continue;
    const ext = base.split('.').pop().toLowerCase();
    out.push(new File([datos], base, { type: TIPO[ext] || 'image/jpeg' }));
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, 'es', { numeric: true }));
}

// Mezcla de fotos sueltas y .zip → solo fotos. Avisa si un .zip no se pudo abrir.
export async function expandirFotos(files, avisar = () => {}) {
  const out = [];
  for (const f of files) {
    if (esZip(f)) {
      try {
        const fs = await fotosDelZip(f);
        if (!fs.length) avisar(`«${f.name}» no tiene fotos adentro`);
        out.push(...fs);
      } catch (er) {
        avisar(typeof DecompressionStream === 'undefined' ? 'Tu navegador no puede abrir .zip: actualízalo o sube las fotos sueltas' : er.message);
      }
    } else if (/^image\//.test(f.type) || FOTO.test(f.name || '')) out.push(f);
  }
  return out;
}
