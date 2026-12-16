// 😊 Emojis en el cuadro de escribir (16 dic 2026, pedido de Jordan: que los mensajes del equipo no salgan secos).
// Botón 😊 junto al ⚡: panel con pestañas (Recientes, Para vender, Caras, Corazones, Manos, Ropa y envíos,
// Fiestas, Naturaleza, Símbolos). Tocar un emoji lo pone donde está el cursor y el panel sigue abierto.
// «✨ Ponerle emojis a mi mensaje» = la IA le agrega emojis y calidez sin cambiar ningún dato (POST /chats/:id/calido).
let H;
export function initEmojis(ctx) {
  H = ctx;
}
const G = {
  ventas: '😍 🥰 💕 ✨ 🙌 🔥 😊 🤗 💖 🛍️ 👗 👖 📦 🚚 🛵 👇 ✅ 💯 🎁 😉 😘 🤩 👌 👍 🙏 💗 🌸 💐 ⭐ 🌟 💰 📲 📸 🎉 ❤️ 💞 🫶 🤭 😌 ⏰ 📅 💳 🏷️ 🧾',
  caras: '😀 😃 😄 😁 😆 😅 🤣 😂 🙂 🙃 😉 😊 😇 🥰 😍 🤩 😘 😗 ☺️ 😚 😙 🥲 😋 😛 😜 🤪 😝 🤑 🤗 🤭 🫢 🫣 🤫 🤔 🫡 🤐 🤨 😐 😑 😶 😏 😒 🙄 😬 😮‍💨 🤥 😌 😔 😪 🤤 😴 😷 🤒 🤕 🥴 😵 🤯 🤠 🥳 🥸 😎 🤓 🧐 😕 🫤 😟 🙁 ☹️ 😮 😯 😲 😳 🥺 🥹 😦 😧 😨 😰 😥 😢 😭 😱 😖 😣 😞 😓 😩 😫 🥱 😤 😡 😠 🤬 😈 👿 💀 🤡 👻 👽 🤖 😺 😸 😻 😽',
  corazones: '❤️ 🧡 💛 💚 💙 🩵 💜 🤎 🖤 🩶 🤍 🩷 💖 💗 💓 💞 💕 💘 💝 💟 ❣️ 💔 ❤️‍🔥 ❤️‍🩹 💋 🫶 😍 🥰 😘 💌',
  manos: '👋 🤚 🖐️ ✋ 🖖 👌 🤌 🤏 ✌️ 🤞 🫰 🤟 🤘 🤙 👈 👉 👆 👇 ☝️ 👍 👎 ✊ 👊 🤛 🤜 👏 🙌 🫶 👐 🤲 🤝 🙏 💪 💅 🤳 💁‍♀️ 🙋‍♀️ 🙆‍♀️ 🙅‍♀️ 🤷‍♀️ 🤦‍♀️ 💃 👯‍♀️ 🧍‍♀️ 👩 👧 👵 👩‍💼',
  ropa: '👗 👖 👕 👚 🩳 👙 🩱 🧥 🥻 👘 🧣 🧤 🧦 👠 👡 👢 👟 🥿 👜 👛 🎒 👒 🧢 💍 💄 🕶️ 🛍️ 🏷️ 📦 🚚 🛵 🏍️ 🚛 ✈️ 🏪 🏠 📍 🗺️ 📲 📱 💳 💵 💰 🧾 📸 📷 🎥 📏 ✂️ 🧵 🪡 🎁 🎀',
  fiestas: '🎄 🎅 🤶 ⛄ ❄️ ☃️ 🎁 🎀 🔔 🕯️ ⭐ 🌟 ✨ 🎉 🎊 🥳 🍾 🥂 🎆 🎇 🧨 🎈 🎂 🍰 💝 🌹 🎃 👑 🏆 🥇',
  naturaleza: '🌸 🌺 🌷 🌹 🌻 🌼 💐 🌿 🍀 🌱 🌴 🌵 🍃 🍂 🍁 🌈 ☀️ 🌤️ ⛅ 🌧️ ⛈️ 🌙 ⭐ 🌊 🔥 💧 🦋 🐝 🐞 🐶 🐱 🐰 🦄 🍓 🍒 🍑 🍉 🍋 🥑 ☕ 🧋 🍫 🍦 🍩 🍕',
  simbolos: '✅ ☑️ ✔️ ❌ ❎ ⚠️ ❗ ❕ ❓ ❔ ‼️ ⁉️ 💯 🔥 ✨ ⭐ 🌟 💥 💫 💢 💤 🆕 🆗 🆓 🔝 🔜 ⏰ ⏳ ⌛ 📅 📆 🕐 🔒 🔑 🗝️ 📌 📍 📎 🔗 ➡️ ⬅️ ⬆️ ⬇️ ↪️ 🔄 🔴 🟠 🟡 🟢 🔵 🟣 ⚫ ⚪ 🟤 ▶️ 1️⃣ 2️⃣ 3️⃣ 4️⃣ 5️⃣',
};
const TABS = [
  ['recientes', '🕘', 'Recientes'],
  ['ventas', '💕', 'Para vender'],
  ['caras', '😀', 'Caras'],
  ['corazones', '❤️', 'Corazones'],
  ['manos', '👋', 'Manos y personas'],
  ['ropa', '👗', 'Ropa y envíos'],
  ['fiestas', '🎄', 'Fiestas'],
  ['naturaleza', '🌸', 'Naturaleza y comida'],
  ['simbolos', '✅', 'Símbolos'],
];
const lista = (k) => G[k].split(' ').filter(Boolean);
const RK = 'scrm:emojis';
const recientes = () => {
  try {
    return JSON.parse(localStorage.getItem(RK) || '[]');
  } catch {
    return [];
  }
};
function usar(e) {
  try {
    localStorage.setItem(RK, JSON.stringify([e, ...recientes().filter((x) => x !== e)].slice(0, 32)));
  } catch {}
}
let tab = null;
let deshacer = null;

export function cerrarEmojis() {
  document.querySelector('.emojipanel')?.remove();
  document.removeEventListener('pointerdown', fuera, true);
}
function fuera(ev) {
  if (ev.target.closest('.emojipanel') || ev.target.closest('[data-act="emojis"]')) return;
  cerrarEmojis();
}

// Pone el texto donde está el cursor del cuadro (o al final)
function insertar(ta, txt) {
  const a = ta.selectionStart ?? ta.value.length;
  const b = ta.selectionEnd ?? ta.value.length;
  ta.value = ta.value.slice(0, a) + txt + ta.value.slice(b);
  const p = a + txt.length;
  ta.setSelectionRange(p, p);
  ta.dispatchEvent(new Event('input', { bubbles: true }));
}

export function abrirEmojis(chatId) {
  if (document.querySelector('.emojipanel')) return cerrarEmojis();
  const comp = document.querySelector('#composer .composer');
  const ta = document.querySelector('#draft');
  if (!comp || !ta) return;
  if (!tab) tab = recientes().length ? 'recientes' : 'ventas';
  const p = document.createElement('div');
  p.className = 'emojipanel';
  const pintar = () => {
    const xs = tab === 'recientes' ? recientes() : lista(tab);
    p.innerHTML = `<div class="emotabs">${TABS.map(([k, ic, t]) => `<button type="button" class="${k === tab ? 'on' : ''}" data-et="${k}" title="${t}" aria-label="${t}">${ic}</button>`).join('')}</div>
      <div class="emotit">${TABS.find((x) => x[0] === tab)[2]}</div>
      <div class="emogrid">${xs.length ? xs.map((e) => `<button type="button" data-e="${e}">${e}</button>`).join('') : '<p class="muted" style="grid-column:1/-1;font-size:12.5px;padding:6px">Aquí saldrán los que más uses.</p>'}</div>
      <div class="emofoot"><button type="button" class="iconbtn sm btn-solid" data-calido>✨ Ponerle emojis a mi mensaje</button>${deshacer != null ? '<button type="button" class="iconbtn sm" data-desh>↺ Como lo escribí</button>' : ''}</div>`;
  };
  pintar();
  comp.appendChild(p);
  setTimeout(() => document.addEventListener('pointerdown', fuera, true), 0);
  p.addEventListener('pointerdown', (ev) => {
    if (ev.target.closest('button')) ev.preventDefault(); // que el cuadro no pierda el cursor
  });
  p.onclick = async (ev) => {
    const t = ev.target.closest('button');
    if (!t) return;
    if (t.dataset.et) {
      tab = t.dataset.et;
      return pintar();
    }
    if (t.dataset.e) {
      insertar(ta, t.dataset.e);
      usar(t.dataset.e);
      return;
    }
    if (t.hasAttribute('data-desh')) {
      ta.value = deshacer;
      deshacer = null;
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      return pintar();
    }
    if (t.hasAttribute('data-calido')) {
      const txt = ta.value.trim();
      if (!txt) return H.toast('Escribe primero tu mensaje y luego toca ✨');
      t.disabled = true;
      t.textContent = '✨ Poniendo emojis…';
      try {
        const r = await H.api('POST', `/chats/${chatId}/calido`, { text: txt });
        if (document.querySelector('#draft') !== ta) return;
        deshacer = ta.value;
        ta.value = r.text;
        ta.dispatchEvent(new Event('input', { bubbles: true }));
        ta.focus();
        H.toast('✨ Listo. Revísalo y toca Enviar');
      } catch (er) {
        H.toast(er.message);
      }
      pintar();
    }
  };
}
// Al enviar o cambiar de chat ya no se puede «deshacer»
export function olvidarDeshacer() {
  deshacer = null;
}
