// Impostazioni → Dischi USB (solo amministratore): chiavette e dischi esterni collegati al computer su cui gira Argo.
// L'app non monta nulla da sola: l'amministratore preme "Monta" (o "Smonta" prima di scollegare) e l'app lascia una richiesta
// che un servizio di sistema (root, deploy/argo-usb) riconvalida contro i dischi che il sistema vede in quel momento (vedi server.js).
// Quando un disco cambia stato si avvisano le sezioni Archivio e Copia di sicurezza (evento "argo:usb"), che aggiornano i loro elenchi.
import { t } from './i18n.js';
import { api, el, errorText } from './state.js';

const fmtBytes = (b) => (b >= 1e12 ? `${(b / 1e12).toFixed(2)} TB` : b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(0, Math.round(b / 1e6))} MB`);
const FS_NAMES = { ext2: 'ext2', ext3: 'ext3', ext4: 'ext4', xfs: 'XFS', btrfs: 'Btrfs', exfat: 'exFAT', ntfs: 'NTFS', ntfs3: 'NTFS', vfat: 'FAT' };

export function usbSection() {
  const info = el('p', { class: 'note' });
  const list = el('div', {});
  const out = el('p', { class: 'note' });
  const refreshBtn = el('button', { type: 'button' }, t('usb.refresh'));
  const box = el('fieldset', { dataset: { usb: '1' } }, el('legend', {}, t('usb.title')), el('p', { class: 'note' }, t('usb.hint')), info, list, el('div', { class: 'srow-inline' }, refreshBtn), out);

  let st = null;
  let busy = false;
  let poll = null;
  let auto = null;
  const say = (msg, cls = 'note') => { out.className = cls; out.textContent = msg; };

  const item = (d) => {
    const title = [d.label, d.model].filter(Boolean).join(' · ') || d.name;
    let btn = null;
    if (!d.mountpoint) btn = el('button', { type: 'button', class: 'primary', disabled: busy, onclick: () => act('mount', d) }, t('usb.mount'));
    else if (d.ours) btn = el('button', { type: 'button', disabled: busy, onclick: () => act('umount', d) }, t('usb.umount'));
    const state = !d.mountpoint ? t('usb.notMounted') : t(d.ours ? 'usb.mountedAt' : 'usb.mountedElsewhere', { path: d.mountpoint });
    return el('div', {},
      el('div', { class: 'srow-inline' }, el('span', {}, `${title} — ${fmtBytes(d.size)} · ${FS_NAMES[d.fstype] || d.fstype} (${d.name})`), btn),
      el('p', { class: 'note' }, state));
  };

  const render = (d) => {
    st = d;
    info.textContent = !d.available ? t('usb.unavailable') : d.disks.length ? '' : t('usb.empty');
    list.hidden = !d.available;
    refreshBtn.hidden = !d.available;
    list.replaceChildren(...(d.available ? d.disks.map(item) : []));
  };
  const load = async () => { const d = await api('GET', '/api/admin/usb'); render(d); return d; };

  const finish = (last) => {
    busy = false;
    if (last.ok) {
      say(last.action === 'mount' ? t('usb.mountedOk', { path: last.mountpoint || '' }) : t('usb.umountedOk'), 'note ok');
      document.dispatchEvent(new CustomEvent('argo:usb')); // archivio e copia di sicurezza rileggono i dischi
    } else {
      say(t('usb.failed', { err: last.error || t('usb.unknownErr') }), 'note err');
    }
    if (st) render(st);
  };
  // Dopo "Monta"/"Smonta" si chiede lo stato finché la richiesta non è stata eseguita (qualche secondo).
  const watch = (before) => {
    clearInterval(poll);
    let tries = 0;
    poll = setInterval(async () => {
      if (!box.isConnected) { clearInterval(poll); busy = false; return; }
      tries += 1;
      try {
        const d = await load();
        if (!d.requestPending && d.last && d.last.at !== before) { clearInterval(poll); finish(d.last); return; }
      } catch { /* si riprova */ }
      if (tries > 60) { clearInterval(poll); busy = false; say(t('usb.noAnswer'), 'note err'); if (st) render(st); }
    }, 1000);
  };
  async function act(action, d) {
    const before = st?.last?.at || null;
    busy = true;
    if (st) render(st);
    say(t(action === 'mount' ? 'usb.mounting' : 'usb.unmounting'));
    try {
      render(await api('POST', `/api/admin/usb/${action}`, { device: d.name }));
      watch(before);
    } catch (err) {
      busy = false;
      say(errorText(err), 'note err');
      if (st) render(st);
    }
  }

  refreshBtn.onclick = () => { load().catch((err) => say(errorText(err), 'note err')); };
  // Un disco appena collegato compare da solo (si guarda ogni pochi secondi finché la sezione è aperta).
  auto = setInterval(() => {
    if (!box.isConnected) { clearInterval(auto); clearInterval(poll); return; }
    if (!busy && !document.hidden && box.getClientRects().length) load().catch(() => {}); // solo se la sezione si vede
  }, 5000);
  load().catch(() => { info.textContent = t('usb.unavailable'); list.hidden = true; refreshBtn.hidden = true; });
  return box;
}
