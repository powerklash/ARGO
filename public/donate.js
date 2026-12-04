// Pulsante di donazione nella barra in alto (solo amministratore). Un'installazione locale non può verificare un
// pagamento: dopo aver donato si preme "Ho donato" e il pulsante sparisce per tutti, su ogni dispositivo.
import { t, applyI18n } from './i18n.js';
import { state, api, el, $ } from './state.js';

const LINKS = [['GitHub Sponsors', 'https://github.com/sponsors/powerklash'], ['Ko-fi','https://ko-fi.com/powerklash'], ['Buy Me a Coffee', 'https://buymeacoffee.com/powerklash']];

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
    ...LINKS.map(([name, url]) => el('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, `☕ ${name}`)), done);
  const btn = el('button', { type: 'button', class: 'donate-btn', onclick: (e) => { e.stopPropagation(); pop.hidden = !pop.hidden; } });
  btn.setAttribute('data-i18n', 'donate.button');
  btn.setAttribute('data-i18n-title', 'donate.title');
  done.setAttribute('data-i18n', 'donate.done');
  spot.replaceChildren(btn, pop);
  applyI18n(spot);  document.addEventListener('click', (e) => { if (!spot.contains(e.target)) pop.hidden = true; });
}
