// Pulsante di donazione nella barra in alto (solo amministratore). Un'installazione locale non può verificare un
// pagamento: dopo aver donato si preme "Ho donato" e il pulsante sparisce per tutti, su ogni dispositivo.
import { t, applyI18n } from './i18n.js';
import { state, api, el, $ } from './state.js';

// Per ogni sito: il QR (SVG statico in public/qr/, funziona anche offline) da inquadrare con il telefono e il
// collegamento. Sullo schermo dell'host (kiosk) il collegamento non è cliccabile: non c'è modo di tornare indietro.
const LINKS = [['GitHub Sponsors', 'github.com/sponsors/powerklash', 'qr/github.svg'], ['Ko-fi', 'ko-fi.com/powerklash', 'qr/kofi.svg'], ['Buy Me a Coffee', 'buymeacoffee.com/powerklash', 'qr/bmc.svg']];

export function initDonate() {
  const spot = $('#donate-spot');
  if (!spot) return;
  if (state.settings?.donated !== false) return; // già donato, oppure utente non amministratore (non riceve il campo)

  const done = el('button', {
    type: 'button', class: 'done',
    onclick: async () => {
      if (!confirm(t('donate.confirm'))) return;
      state.settings = await api('PUT', '/api/settings', { donated: true });
      spot.replaceChildren();
    },
  });
  const pop = el('div', { class: 'donate-pop', hidden: true },
    el('div', { class: 'donate-qrs' },
      ...LINKS.map(([name, url, img]) => el('figure', { class: 'donate-qr' },
        el('img', { src: img, alt: `QR ${name}`, width: 148, height: 148 }),
        el('figcaption', {}, el('b', {}, name),
          el('a', { href: `https://${url}`, target: '_blank', rel: 'noopener noreferrer' }, url))))),
    done);
  const btn = el('button', { type: 'button', class: 'donate-btn', onclick: (e) => { e.stopPropagation(); pop.hidden = !pop.hidden; } });
  btn.setAttribute('data-i18n', 'donate.button');
  btn.setAttribute('data-i18n-title', 'donate.title');
  done.setAttribute('data-i18n', 'donate.done');
  spot.replaceChildren(btn, pop);
  applyI18n(spot);
  // Sullo schermo del server (localhost) i collegamenti diventano testo semplice: si inquadra solo il QR.
  api('GET', '/api/host-info').then((h) => {
    if (!h?.host) return;
    for (const a of pop.querySelectorAll('figcaption a')) a.replaceWith(el('span', {}, a.textContent));
  }).catch(() => {});
  document.addEventListener('click', (e) => { if (!spot.contains(e.target)) pop.hidden = true; });
}
