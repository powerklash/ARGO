// Timeline → "Estrai video 24 ore" (solo amministratore): prepara un solo MP4 con tutti i filmati del giorno scelto, uno dopo
// l'altro. Il video è temporaneo: resta scaricabile per 24 ore o finché non se ne chiede un altro (vedi lib/day-export.js).
import { t, fmtDate } from './i18n.js';
import { api, el, errorText } from './state.js';

const fmtBytes = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(0, Math.round(b / 1e6))} MB`);

/** `getDay()` dà il giorno scelto come "AAAA-MM-GG", `getCam()` la telecamera scelta ('' = tutte). */
export function dayExportBar({ getDay, getCam }) {
  const startBtn = el('button', { type: 'button', title: t('dx.hint') }, t('dx.start'));
  const cancelBtn = el('button', { type: 'button', hidden: true }, t('imp.cancel'));
  const prog = el('progress', { max: 1, value: 0, hidden: true });
  const out = el('span', { class: 'note' });
  const link = el('a', { href: '/api/admin/day-export/download', class: 'primary', hidden: true, download: '' }, t('dx.download'));
  const box = el('div', { class: 'tl-bar tl-export' }, startBtn, cancelBtn, prog, link, out);
  let poll = null;
  const say = (msg, cls = 'note') => { out.className = cls; out.textContent = msg; };
  const render = (s) => {
    const running = s.state === 'running';
    prog.hidden = !running;
    prog.max = Math.max(1, s.total);
    prog.value = s.done;
    cancelBtn.hidden = !running;
    startBtn.disabled = running;
    link.hidden = s.state !== 'done' || !s.available;
    if (running) say(t('dx.running', { done: s.done, total: s.total }));
    else if (s.state === 'done' && s.available) say(t('dx.done', { n: s.total - s.skipped, skipped: s.skipped, size: fmtBytes(s.bytes), until: fmtDate(s.expiresAt, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) }), 'note ok');
    else if (s.state === 'cancelled') say(t('imp.cancelled'));
    else if (s.state === 'error') say(t(s.error === 'none' ? 'dx.none' : s.error === 'space' ? 'dx.noSpace' : 'dx.failed'), 'note err');
    else say('');
  };
  const watch = () => {
    clearInterval(poll);
    poll = setInterval(async () => {
      if (!box.isConnected) { clearInterval(poll); return; }
      try { const s = await api('GET', '/api/admin/day-export/status'); render(s); if (s.state !== 'running') clearInterval(poll); } catch { /* si riprova */ }
    }, 2000);
  };
  startBtn.onclick = async () => {
    const [y, m, d] = getDay().split('-').map(Number);
    if (!y) return;
    const from = new Date(y, m - 1, d).getTime(); // mezzanotte nel fuso di chi guarda
    const to = new Date(y, m - 1, d + 1).getTime();
    startBtn.disabled = true;
    try { render(await api('POST', '/api/admin/day-export/start', { from, to, camId: getCam() || undefined })); watch(); } catch (err) { startBtn.disabled = false; say(errorText(err), 'note err'); }
  };
  cancelBtn.onclick = async () => { try { render(await api('POST', '/api/admin/day-export/cancel')); } catch (err) { say(errorText(err), 'note err'); } };
  api('GET', '/api/admin/day-export/status').then((s) => { if (s.state !== 'idle') { render(s); if (s.state === 'running') watch(); } }).catch(() => {});
  box.refresh = () => { startBtn.textContent = `${t('dx.start')} (${getDay()})`; }; // shows which day will be extracted
  box.refresh();
  box.stop = () => clearInterval(poll);
  return box;
}
