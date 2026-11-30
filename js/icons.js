/**
 * icons.js — Iconos SVG de trazo único (ink / currentColor).
 * Sin emoji. ViewBox 24, stroke 1.8, caps/joins redondos.
 */

function svg(paths, { size = 22, label = '', strokeWidth = 1.8 } = {}) {
  const aria = label ? ` role="img" aria-label="${label}"` : ' aria-hidden="true"';
  return `<svg class="icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round"${aria}>${paths}</svg>`;
}

export const icon = {
  mic: (o) =>
    svg(
      '<path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM6 11a6 6 0 0 0 12 0M12 17v4"/>',
      o
    ),
  stop: (o) => svg('<rect x="6" y="6" width="12" height="12" rx="2.5"/>', o),
  keyboard: (o) =>
    svg(
      '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M7 10h.01M11 10h.01M15 10h.01M8 14h8"/>',
      o
    ),
  pin: (o) =>
    svg(
      '<path d="M12 21s7-6 7-11a7 7 0 0 0-14 0c0 5 7 11 7 11z"/><circle cx="12" cy="10" r="2"/>',
      o
    ),
  plus: (o) => svg('<path d="M12 5v14M5 12h14"/>', o),
  help: (o) =>
    svg(
      '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 .9-1 1.7M12 17h.01"/>',
      o
    ),
  close: (o) => svg('<path d="M18 6 6 18M6 6l12 12"/>', o),
  book: (o) =>
    svg(
      '<path d="M6 4h12v16H6zM6 17h12"/>',
      o
    ),
  grid: (o) =>
    svg(
      '<rect x="4" y="4" width="7" height="7" rx="1"/><rect x="13" y="4" width="7" height="7" rx="1"/><rect x="4" y="13" width="7" height="7" rx="1"/><rect x="13" y="13" width="7" height="7" rx="1"/>',
      o
    ),
  settings: (o) =>
    svg(
      '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
      o
    ),
  cup: (o) =>
    svg(
      '<path d="M5 9h11v5a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4zM16 11h2a2 2 0 0 1 0 4h-2"/>',
      o
    ),
  sun: (o) =>
    svg(
      '<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2"/>',
      o
    ),
  bag: (o) =>
    svg(
      '<path d="M6 8h12l-1 12H7zM9 8a3 3 0 0 1 6 0"/>',
      o
    ),
  train: (o) =>
    svg(
      '<rect x="6" y="4" width="12" height="13" rx="3"/><path d="M8 20l2-3M16 20l-2-3"/>',
      o
    ),
  news: (o) =>
    svg(
      '<path d="M5 5h11v14H7a2 2 0 0 1-2-2zM16 9h3v8a2 2 0 0 1-3 2"/>',
      o
    ),
  brain: (o) =>
    svg(
      '<path d="M12 5v14M8 7a3 3 0 0 0-3 4 3 3 0 0 0 1 5 3 3 0 0 0 6 2M16 7a3 3 0 0 1 3 4 3 3 0 0 1-1 5 3 3 0 0 1-6 2"/>',
      o
    ),
  chat: (o) =>
    svg(
      '<path d="M5 6h14v9H10l-4 3v-3H5z"/>',
      o
    ),
  speaker: (o) =>
    svg(
      '<path d="M4 9v6h4l5 4V5L8 9zM16 9a4 4 0 0 1 0 6"/>',
      o
    ),
  clock: (o) =>
    svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>', o),
};

/** Botón con icono + etiqueta (actualizable). */
export function btnWithIcon(iconHtml, label) {
  return `<span class="btn__icon" aria-hidden="true">${iconHtml}</span><span class="btn__label">${label}</span>`;
}

export function setBtnIconLabel(btn, iconHtml, label) {
  if (!btn) return;
  btn.innerHTML = btnWithIcon(iconHtml, label);
}
