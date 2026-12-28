// 📷 Cámara de QR, una sola para todas las pantallas (etiquetas, empaque, registrar en Shalom, Lima y motorizados).
// Tocar la imagen = recuadro de enfoque ahí mismo:
// - Android (Chrome): la cámara enfoca en ese punto y luego vuelve al enfoque automático.
// - iPhone: Safari no deja que una página mueva el enfoque → al tocar se acerca ×2 unos segundos.
// - En todos: el lector busca el QR primero en lo que se tocó.
const JSQR = 'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js';
const TOQUE_MS = 5000;

function cargarLector() {
  if (window.jsQR) return Promise.resolve();
  return new Promise((ok) => {
    const s = document.createElement('script');
    s.src = JSQR;
    s.onload = ok;
    s.onerror = ok;
    document.head.appendChild(s);
  });
}

// Lo que se pone donde va la cámara
export const CAMARA_HTML = `<div class="qrcam"><video playsinline muted></video><i class="qrguia"></i><i class="qrfoco"></i><small>Toca el QR para enfocar</small></div>`;

// Punto tocado → posición (0 a 1) dentro de la imagen real; el video se ve recortado (object-fit: cover)
export function puntoEnVideo(x, y, w, h, vw, vh) {
  if (!w || !h || !vw || !vh) return { x: 0.5, y: 0.5 };
  const k = Math.max(w / vw, h / vh);
  const c = (n) => Math.min(1, Math.max(0, n));
  return { x: c((x + (vw * k - w) / 2) / (vw * k)), y: c((y + (vh * k - h) / 2) / (vh * k)) };
}

// Cuadro de la imagen alrededor de un punto, sin salirse
export function cuadroEn(p, vw, vh, parte) {
  const lado = Math.round(Math.min(vw, vh) * parte);
  const lim = (n, max) => Math.round(Math.min(max - lado, Math.max(0, n - lado / 2)));
  return { x: lim(p.x * vw, vw), y: lim(p.y * vh, vh), lado };
}

// Abre la cámara de atrás en el <video> y la deja lista para tocar. Falla si no hay permiso.
export async function abrirVideoQR(video) {
  // Sin pedir tamaño, muchos celulares dan una imagen chica (640×480) y el QR cuesta más de leer
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } },
    audio: false,
  });
  const parar = () => stream.getTracks().forEach((t) => t.stop());
  try {
    video.srcObject = stream;
    await video.play();
  } catch (er) {
    parar();
    throw er;
  }
  const track = stream.getVideoTracks()[0];
  let caps = {};
  try {
    caps = track.getCapabilities?.() || {};
  } catch {}
  const modos = caps.focusMode || [];
  const poner = (c) => track.applyConstraints({ advanced: [c] }).then(() => true, () => false);
  if (modos.includes('continuous')) poner({ focusMode: 'continuous' });
  const enfoca = modos.includes('single-shot');
  const acerca = !enfoca && caps.zoom?.max >= 1.5;
  const cam = { stream, punto: null, hasta: 0 };

  const caja = video.closest('.qrcam');
  let turno = 0;
  const tocar = async (ev) => {
    const r = video.getBoundingClientRect();
    const px = ev.clientX - r.left;
    const py = ev.clientY - r.top;
    const p = puntoEnVideo(px, py, r.width, r.height, video.videoWidth, video.videoHeight);
    const mio = ++turno;
    cam.punto = p;
    cam.hasta = Date.now() + TOQUE_MS;
    const foco = caja.querySelector('.qrfoco');
    foco.style.left = `${px}px`;
    foco.style.top = `${py}px`;
    foco.classList.remove('on');
    void foco.offsetWidth; // vuelve a empezar la animación
    foco.classList.add('on');
    if (enfoca) {
      const ahi = navigator.mediaDevices.getSupportedConstraints?.().pointsOfInterest
        && (await poner({ pointsOfInterest: [p], focusMode: 'single-shot' }));
      if (!ahi) await poner({ focusMode: 'single-shot' });
    } else if (acerca) {
      await poner({ zoom: Math.min(2, caps.zoom.max) });
      cam.punto = { x: 0.5 + (p.x - 0.5) * 2, y: 0.5 + (p.y - 0.5) * 2 };
      cam.punto = { x: Math.min(1, Math.max(0, cam.punto.x)), y: Math.min(1, Math.max(0, cam.punto.y)) };
    }
    setTimeout(() => {
      if (mio !== turno || track.readyState !== 'live') return; // tocó otra vez o ya cerró
      cam.punto = null;
      if (enfoca && modos.includes('continuous')) poner({ focusMode: 'continuous' });
      else if (acerca) poner({ zoom: Math.max(1, caps.zoom.min || 1) });
    }, TOQUE_MS);
  };
  if (caja) {
    caja.onclick = tocar;
    if (!enfoca) caja.querySelector('small').textContent = acerca ? 'Toca el QR para acercarlo' : 'Toca el QR para leerlo ahí';
  }
  return cam;
}

// Devuelve una función que mira la imagen de ese momento y da el código ('' si no hay)
export async function lectorQR() {
  let det = null;
  if ('BarcodeDetector' in window) {
    try {
      det = new window.BarcodeDetector({ formats: ['qr_code'] });
    } catch {}
  }
  if (!det) await cargarLector();
  const cv = document.createElement('canvas');
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  let fallas = 0;
  let vuelta = 0;
  const recorte = (video, q) => {
    const s = Math.min(720, q.lado);
    cv.width = cv.height = s;
    ctx.drawImage(video, q.x, q.y, q.lado, q.lado, 0, 0, s, s);
  };
  const entera = (video, vw, vh) => {
    const k = Math.min(1, 960 / Math.max(vw, vh));
    cv.width = Math.round(vw * k);
    cv.height = Math.round(vh * k);
    ctx.drawImage(video, 0, 0, cv.width, cv.height);
  };
  return async (video, cam) => {
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    if (video.readyState < 2 || !vw) return '';
    const p = cam?.punto && cam.hasta > Date.now() ? cam.punto : null;
    if (det) {
      try {
        if (p) {
          recorte(video, cuadroEn(p, vw, vh, 0.5));
          const c = (await det.detect(cv))[0]?.rawValue;
          if (c) return c;
        }
        const c = (await det.detect(video))[0]?.rawValue || '';
        fallas = 0;
        return c;
      } catch {
        // Celulares que dicen tener lector propio pero no les funciona: se usa el otro
        if (++fallas >= 3) {
          det = null;
          await cargarLector();
        }
        return '';
      }
    }
    if (!window.jsQR) return '';
    // Una vuelta el centro (o lo que tocó), otra la imagen entera
    if (vuelta++ % 2 === 0) recorte(video, cuadroEn(p || { x: 0.5, y: 0.5 }, vw, vh, p ? 0.5 : 0.65));
    else entera(video, vw, vh);
    return window.jsQR(ctx.getImageData(0, 0, cv.width, cv.height).data, cv.width, cv.height, { inversionAttempts: 'dontInvert' })?.data || '';
  };
}
