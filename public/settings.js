// Finestra delle impostazioni: lingua, audio (microfono e altoparlante), allarmi, eventi/database,
// rilevamento delle Eufy in rete e riconoscimento.
import { clientReport } from './client-log.js';
import { t, LANGS, getLang, setLang } from './i18n.js';
import { state, $, api, el, toast, pref, errorText, isAdmin } from './state.js';
import { networkSection, networkPending } from './network.js';
import { usbSection } from './usb.js';
import { updateSection } from './update.js';
import { importSection, dayExportSection } from './import.js';
import { pushSection } from './push.js';
import { applySearch } from './settings-search.js';

const FLASH_KINDS = ['person', 'vehicle', 'pet', 'face', 'package', 'motion'];
let app = null;
const TR_LANGS = [['auto', ''], ['it', 'Italiano'], ['en', 'English'], ['fr', 'Français'], ['de', 'Deutsch'], ['es', 'Español'], ['pt', 'Português'], ['nl', 'Nederlands']];

const row = (labelText, input) => el('label', { class: 'srow' }, el('span', {}, labelText), input);
const check = (labelText, checked) => {
  const input = el('input', { type: 'checkbox', checked });
  return { input, node: el('label', { class: 'check' }, input, el('span', {}, labelText)) };
};
const number = (value, min, max) => el('input', { type: 'number', min, max, value });
const section = (title, ...nodes) => el('fieldset', {}, el('legend', {}, title), ...nodes);

// ---------- audio ----------
async function deviceOptions(kind) {
  const list = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === kind);
  return list.map((d, i) => ({ id: d.deviceId, label: d.label || `${kind === 'audioinput' ? '🎤' : '🔈'} ${i + 1}` }));
}

function deviceSelect(options, current) {
  const sel = el('select');
  sel.add(new Option(t('set.defaultDevice'), ''));
  for (const o of options) sel.add(new Option(o.label, o.id));
  sel.value = options.some((o) => o.id === current) ? current : '';
  return sel;
}

async function audioSection() {
  const box = el('div');
  const build = async () => {
    box.replaceChildren();
    let mics = [];
    let speakers = [];
    try {
      mics = await deviceOptions('audioinput');
      speakers = await deviceOptions('audiooutput');
    } catch { /* senza permessi l'elenco resta vuoto */ }
    const mic = deviceSelect(mics, pref.get('mic'));
    mic.addEventListener('change', () => pref.set('mic', mic.value));
    box.append(row(t('set.mic'), mic));
    if ('setSinkId' in HTMLMediaElement.prototype) {
      const spk = deviceSelect(speakers, pref.get('speaker'));
      spk.addEventListener('change', () => {
        pref.set('speaker', spk.value);
        for (const v of document.querySelectorAll('video')) if (spk.value) v.setSinkId?.(spk.value).catch(() => {});
      });
      box.append(row(t('set.speaker'), spk));
    } else {
      box.append(el('p', { class: 'note' }, t('set.speakerUnsupported')));
    }
    // Senza il permesso del microfono il browser non mostra i nomi dei dispositivi.
    if (!mics.some((m) => !/^🎤 \d+$/.test(m.label))) {
      box.append(el('button', {
        type: 'button',
        onclick: async () => {
          try {
            (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach((x) => x.stop());
          } catch { /* rifiutato dall'utente */ }
          build();
        },
      }, t('set.allowAudio')));
    }
  };
  await build();
  return section(t('set.audio'), box);
}

// ---------- Eufy ----------
const EUFY_ERRORS = ['login_failed', 'network', 'credentials'];
const eufyErrorText = (code) => (code === 'unavailable' ? t('set.eufyUnavailable') : EUFY_ERRORS.includes(code) ? t('set.eufyErr.' + code) : t('set.eufyErr'));
const guessCountry = () => {
  const region = (navigator.languages || [navigator.language]).map((l) => /-([A-Za-z]{2})$/.exec(l || '')?.[1]).find(Boolean);
  return (region || { it: 'IT', fr: 'FR', de: 'DE', es: 'ES', en: 'GB' }[getLang()] || 'IT').toUpperCase();
};

/** Collegamento dell'account Eufy (cloud): serve per aggiungere le telecamere e per svegliare quelle a batteria. */
function eufyAccountBox(onChange) {
  const box = el('div', { class: 'eufy-account' });
  let last = {}; // paese ed email dell'ultimo tentativo (per non riscriverli dopo un errore)
  const render = async () => {
    let st;
    try { st = await api('GET', '/api/eufy/cloud'); } catch (err) { box.replaceChildren(el('p', { class: 'note err' }, errorText(err))); return; }
    const connected = st.data && (st.session || Object.values(st.stations).some((s) => s.keyMinutesLeft > 0));
    const mins = Math.max(0, ...Object.values(st.stations).map((s) => s.keyMinutesLeft));
    const info = !st.available
      ? el('p', { class: 'note err' }, t('set.eufyUnavailable'))
      : connected
        ? el('p', { class: 'note ok' }, st.session
          ? t('set.eufyOn', { date: st.tokenExpires ? new Date(st.tokenExpires).toLocaleDateString(getLang()) : '—' })
          : t('set.eufyOnKey', { min: mins }))
        : el('p', { class: 'note' }, t('set.eufyOff'));
    box.replaceChildren(info);
    if (!st.available) return;
    const show = el('button', { type: 'button', class: connected ? '' : 'primary', onclick: () => form() }, connected ? t('set.eufyReconnect') : t('set.eufyConnect'));
    const actions = el('div', { class: 'srow-inline' }, show);
    if (st.data) {
      actions.append(el('button', {
        type: 'button',
        class: 'danger',
        onclick: async () => {
          if (!confirm(t('set.eufyDisconnectAsk'))) return;
          try { await api('DELETE', '/api/eufy/cloud'); } catch (err) { toast(errorText(err), { kind: 'err' }); }
          render();
          onChange();
        },
      }, t('set.eufyDisconnect')));
    }
    box.append(actions);
  };

  // Passi dell'accesso: credenziali -> (captcha | codice) -> fine. Le credenziali non si conservano nella pagina.
  function form(errorCode) {
    const country = el('input', { maxlength: 2, value: last.country || guessCountry(), autocomplete: 'off', style: 'text-transform:uppercase' });
    const email = el('input', { type: 'email', value: last.email || '', autocomplete: 'off', autocapitalize: 'none', spellcheck: false });
    const password = el('input', { type: 'password', autocomplete: 'new-password' });
    const keep = check(t('set.eufyKeep'), true);
    const msg = el('p', { class: errorCode ? 'note err' : 'note' }, errorCode ? eufyErrorText(errorCode) : t('set.eufyPrivacy'));
    const go = el('button', { type: 'submit', class: 'primary' }, t('set.eufyConnect'));
    const cancel = el('button', { type: 'button', onclick: () => { api('POST', '/api/eufy/login', { action: 'cancel' }).catch(() => {}); render(); } }, t('btn.cancel'));
    const f = el('form', { class: 'eufy-form', autocomplete: 'off' },
      row(t('set.eufyCountry'), country), row(t('set.eufyEmail'), email), row(t('set.eufyPassword'), password), keep.node, msg,
      el('div', { class: 'srow-inline' }, go, cancel));
    box.replaceChildren(f);

    const busy = (on) => { for (const x of f.querySelectorAll('input, button[type=submit]')) x.disabled = on; if (on) msg.textContent = t('set.eufyBusy'); };
    const handle = (r) => {
      busy(false);
      if (r.status === 'done') {
        toast(t('set.eufyDone', { n: r.stations.length }));
        render();
        onChange();
      } else if (r.status === 'captcha' || r.status === 'verify') {
        const code = el('input', { autocomplete: 'off', autocapitalize: 'none', spellcheck: false, maxlength: 16 });
        const send = el('button', { type: 'submit', class: 'primary' }, t('set.eufySend'));
        const step = el('form', { class: 'eufy-form' },
          el('p', { class: 'note' }, r.status === 'captcha' ? t('set.eufyCaptcha') : t('set.eufyVerify')),
          r.status === 'captcha' ? el('img', { class: 'eufy-captcha', src: r.image, alt: '' }) : null,
          code, el('div', { class: 'srow-inline' }, send, cancel));
        step.addEventListener('submit', async (e) => {
          e.preventDefault();
          send.disabled = true;
          try { handle(await api('POST', '/api/eufy/login', { action: r.status, code: code.value })); } catch (err) { fail(err); }
        });
        box.replaceChildren(step);
        code.focus();
      } else if (f.isConnected) {
        msg.className = 'note err';
        msg.textContent = eufyErrorText(r.code);
      } else {
        form(r.code); // l'errore è arrivato dopo captcha/codice: si torna al modulo con il messaggio
      }
    };
    const fail = (err) => { busy(false); msg.className = 'note err'; msg.textContent = errorText(err); };
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      last = { country: country.value, email: email.value }; // la password non si conserva mai
      busy(true);
      try {
        handle(await api('POST', '/api/eufy/login', { action: 'login', country: country.value, email: email.value, password: password.value, keepSession: keep.input.checked }));
      } catch (err) { fail(err); }
    });
    email.focus();
  }
  render();
  return box;
}

function eufySection() {
  const list = el('div', { class: 'eufy-list' });
  const showList = async (scan) => {
    list.replaceChildren(el('p', { class: 'note' }, scan ? t('set.eufyScanning') : ''));
    try {
      const r = await api('GET', `/api/eufy/discover${scan ? '' : '?scan=0'}`);
      list.replaceChildren();
      if (!r.configured) list.append(el('p', { class: 'note err' }, t('set.eufyNotConfigured')));
      else if (r.devices.length) list.append(el('p', { class: 'note' }, t('set.eufyList')));
      for (const d of r.devices) {
        const info = d.camId
          ? el('span', { class: 'note' }, t('set.eufyAdded', { name: d.camName }))
          : el('button', {
            type: 'button',
            onclick: () => {
              $('#settings').close();
              app.openDialog(null, { brand: 'eufyp2p', name: d.name || d.serial.slice(0, 5), battery: /^T81/.test(d.serial), params: { serial: d.serial, host: d.ip || '' } });
            },
          }, t('set.eufyAdd'));
        list.append(el('div', { class: 'eufy-row' },
          el('span', {}, el('code', {}, d.serial), d.name ? el('span', { class: 'note' }, ` ${d.name}`) : null),
          el('span', { class: d.online ? 'ok' : 'note' }, scan ? (d.online ? `${d.ip} · ${t('set.eufyOnline')}` : t('set.eufyAsleep')) : ''),
          info));
      }
      if (r.unknown.length) list.append(el('p', { class: 'note' }, t('set.eufyUnknown', { ips: r.unknown.map((u) => u.ip).join(', ') })));
    } catch (err) {
      list.replaceChildren(el('p', { class: 'note err' }, errorText(err)));
    }
  };
  const btn = el('button', {
    type: 'button',
    onclick: async () => { btn.disabled = true; await showList(true); btn.disabled = false; },
  }, t('set.eufyScan'));
  showList(false);
  return section(t('set.eufy'), el('h4', { class: 'eufy-title' }, t('set.eufyAccount')), eufyAccountBox(() => showList(false)), btn, list);
}

// ---------- Home Assistant ----------
function haSection() {
  const url = el('input', { type: 'url', placeholder: 'http://192.168.1.10:8123', autocomplete: 'off', autocapitalize: 'none', spellcheck: false });
  const token = el('input', { type: 'password', autocomplete: 'off', placeholder: t('set.haTokenPh') });
  const out = el('p', { class: 'note' });
  const say = (text, bad = false) => { out.textContent = text; out.className = bad ? 'note err' : 'note ok'; };
  const load = async () => {
    try {
      const c = await api('GET', '/api/ha/config');
      url.value = c.url || '';
      token.placeholder = c.hasToken ? t('set.haTokenSaved') : t('set.haTokenPh');
      if (c.hasToken) say(c.ok ? t('set.haOk') : (c.error ? t('set.haFail', { msg: c.error }) : t('set.haWaiting')), !c.ok && !!c.error);
    } catch { /* non configurato */ }
  };
  const run = (fn) => async () => { try { await fn(); } catch (err) { say(errorText(err), true); } };
  const save = el('button', {
    type: 'button',
    onclick: run(async () => {
      await api('PUT', '/api/ha/config', { url: url.value, token: token.value });
      token.value = '';
      await load();
      const r = await api('POST', '/api/ha/test');
      say(t('set.haConnected', { name: r.name || 'Home Assistant', n: r.entities }));
    }),
  }, t('set.haSave'));
  const test = el('button', {
    type: 'button',
    onclick: run(async () => {
      const r = await api('POST', '/api/ha/test');
      say(t('set.haConnected', { name: r.name || 'Home Assistant', n: r.entities }));
    }),
  }, t('set.haTest'));
  const remove = el('button', {
    type: 'button',
    class: 'danger',
    onclick: run(async () => { await api('DELETE', '/api/ha/config'); url.value = ''; token.placeholder = t('set.haTokenPh'); say(t('set.haRemoved')); }),
  }, t('set.haRemove'));
  load();
  // Indirizzi di Home Assistant che possono mostrare Argo in un riquadro (frame-ancestors).
  const embed = el('textarea', { rows: 2, placeholder: 'homeassistant.local:8123', autocomplete: 'off', autocapitalize: 'none', spellcheck: false });
  embed.value = (state.settings?.embed?.origins || []).join('\n');
  const embedOut = el('p', { class: 'note' });
  const embedSave = el('button', {
    type: 'button',
    onclick: async () => {
      try {
        state.settings = await api('PUT', '/api/settings', { embed: { origins: embed.value.split(/[\n,]+/) } });
        embed.value = state.settings.embed.origins.join('\n');
        embedOut.textContent = state.settings.embed.origins.length ? t('set.embedSaved') : t('set.embedOff');
        embedOut.className = 'note ok';
      } catch (err) { embedOut.textContent = errorText(err); embedOut.className = 'note err'; }
    },
  }, t('set.embedSave'));
  return section(t('set.ha'), el('p', { class: 'note' }, t('set.haHint')), row(t('set.haUrl'), url), row(t('set.haToken'), token),
    el('div', { class: 'srow-inline' }, save, test, remove), out,
    el('h4', {}, t('set.embed')), el('p', { class: 'note' }, t('set.embedHint')), embed, el('div', { class: 'srow-inline' }, embedSave), embedOut);
}

// ---------- certificato per i telefoni ----------
function certSection() {
  const pw = el('input', { type: 'password', autocomplete: 'new-password', minLength: 8, placeholder: t('set.certPwPh') });
  const out = el('p', { class: 'note' });
  const link = `${location.origin}/cert.html`;
  const show = (set, tls) => {
    out.className = set && tls ? 'note ok' : 'note err';
    out.textContent = !tls ? t('set.certNoTls') : set ? t('set.certOn', { link }) : t('set.certOff');
  };
  const refresh = () => api('GET', '/api/admin/cert-password').then((r) => show(r.set, r.tls)).catch(() => {});
  const run = (fn) => async () => { try { await fn(); } catch (err) { out.className = 'note err'; out.textContent = errorText(err); } };
  const save = el('button', {
    type: 'button',
    onclick: run(async () => {
      const r = await api('PUT', '/api/admin/cert-password', { password: pw.value });
      pw.value = '';
      show(r.set, r.tls);
      toast(t('set.certSaved'));
    }),
  }, t('set.certSave'));
  const remove = el('button', {
    type: 'button',
    class: 'danger',
    onclick: run(async () => { const r = await api('DELETE', '/api/admin/cert-password'); show(r.set, r.tls); }),
  }, t('set.certRemove'));
  refresh();
  return section(t('set.cert'), el('p', { class: 'note' }, t('set.certHint')), row(t('set.certPw'), pw), el('div', { class: 'srow-inline' }, save, remove), out);
}

// ---------- archivio di rete degli eventi ----------
const fmtBytes = (b) => (b >= 1e12 ? `${(b / 1e12).toFixed(2)} TB` : b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(0, Math.round(b / 1e6))} MB`);

function archiveSection() {
  const info = el('div', { class: 'archive-info' });
  const out = el('p', { class: 'note' });
  const driver = el('select', {});
  for (const [v, k] of [['', 'arc.off'], ['smb', 'arc.smb'], ['webdav', 'arc.webdav'], ['folder', 'arc.folder']]) driver.add(new Option(t(k), v));
  const target = el('input', { type: 'text', autocomplete: 'off', autocapitalize: 'none', spellcheck: false });
  const dir = el('input', { type: 'text', autocomplete: 'off', value: 'cam-app' });
  const user = el('input', { type: 'text', autocomplete: 'off', autocapitalize: 'none' });
  const pass = el('input', { type: 'password', autocomplete: 'new-password' });
  const tls = check(t('arc.insecureTls'), false);
  const after = number(7, 1, 3650);
  const keep = number(0, 0, 36500);
  const enabled = check(t('arc.enabled'), false);
  const fields = el('div', {});
  const rows = {
    target: row(t('arc.target'), target), dir: row(t('arc.dir'), dir), user: row(t('arc.user'), user), pass: row(t('arc.pass'), pass), tls: tls.node,
  };
  const place = { smb: '\\\\nas\\condivisione', webdav: 'https://nas.local/webdav', folder: '/mnt/archivio' };
  // Dischi che il CT vede montati (per esempio uno collegato dal Proxmox): si sceglie da qui invece di scrivere il percorso.
  const OTHER = '__other';
  const detected = el('select', {});
  const detectedRow = row(t('arc.disks'), detected);
  let mounts = [];
  const fillMounts = () => {
    detected.textContent = '';
    for (const m of mounts) detected.add(new Option(t('arc.diskItem', { path: m.path, type: m.type, free: fmtBytes(m.free), total: fmtBytes(m.total) }), m.path));
    detected.add(new Option(t('arc.diskOther'), OTHER));
    detected.value = mounts.some((m) => m.path === target.value) ? target.value : OTHER;
  };
  detected.addEventListener('change', () => { if (detected.value !== OTHER) target.value = detected.value; });
  target.addEventListener('input', () => { detected.value = mounts.some((m) => m.path === target.value) ? target.value : OTHER; });
  const refreshFields = () => {
    const d = driver.value;
    target.placeholder = place[d] || '';
    fields.replaceChildren(...(d === 'folder' && mounts.length ? [detectedRow] : []), ...(d ? [rows.target, rows.dir, ...(d === 'folder' ? [] : [rows.user, rows.pass]), ...(d === 'webdav' ? [rows.tls] : [])] : []));
    if (d === 'folder' && !mounts.length) fields.append(el('p', { class: 'note' }, t('arc.noDisks')));
    if (d === 'folder') fields.append(el('p', { class: 'note' }, t('arc.folderHint')));
    if (d === 'smb') fields.append(el('p', { class: 'note' }, t('arc.smbHint')));
  };
  driver.addEventListener('change', refreshFields);

  const say = (text, bad = false) => { out.className = bad ? 'note err' : 'note ok'; out.textContent = text; };
  let timer = null;
  const bar = el('progress', { max: 1, value: 0 });
  const barLabel = el('span', { class: 'note' });
  const barBox = el('div', { class: 'arc-progress', hidden: true }, barLabel, bar);
  const showStatus = (d) => {
    const u = d.usage;
    const lines = [
      t('arc.usageEvents', { n: u.events, a: u.archived }),
      t('arc.usageSpace', { local: fmtBytes(u.localBytes), arch: fmtBytes(u.archivedBytes) }),
      u.perDay > 0 ? t('arc.usageGrowth', { perDay: fmtBytes(u.perDay), month: fmtBytes(u.perDay * 30) }) : t('arc.usageGrowthNone'),
      u.disk ? t('arc.usageDisk', { free: fmtBytes(u.disk.free), total: fmtBytes(u.disk.total), days: u.daysLeft ?? '—' }) : '',
    ];
    // Disco dell'archivio: spazio libero e totale (solo per una cartella: SMB e WebDAV non lo dicono).
    const a = u.archiveDisk;
    if (a?.missing) lines.push(t('arc.diskMissing', { path: a.path }));
    else if (a) {
      const v = { path: a.path, free: fmtBytes(a.free), total: fmtBytes(a.total), days: u.archiveDaysLeft };
      lines.push(u.archiveDaysLeft != null ? t('arc.diskSpace', v) : t('arc.diskSpaceNoRate', v));
    } else if (d.config.driver === 'smb' || d.config.driver === 'webdav') lines.push(t('arc.spaceUnknown'));
    info.replaceChildren(...lines.filter(Boolean).map((x) => el('div', {}, x)));
    if (a && !a.missing && !a.separate) info.append(el('div', { class: 'note err' }, t('arc.diskSame', { path: a.path })));
    const s = d.status;
    // Avanzamento dell'archiviazione (anche se l'ha avviata il timer): barra con filmati fatti / da fare.
    barBox.hidden = !s.running;
    if (s.running) {
      if (s.total > 0) { bar.max = s.total; bar.value = s.done; barLabel.textContent = t('arc.running', { done: s.done, total: s.total }); }
      else { bar.removeAttribute('value'); barLabel.textContent = t('arc.preparing'); }
      out.textContent = '';
      if (!timer) watch();
    } else if (s.last) {
      const l = s.last;
      say(t('arc.last', { moved: l.moved, size: fmtBytes(l.bytes), failed: l.failed }) + (l.error ? ` ${t('arc.lastError', { msg: l.error })}` : ''), !!l.error && !l.moved);
    }
    if (d.config.driver === 'smb' && !d.tools.smbclient) say(t('arc.noSmbclient'), true);
  };
  const apply = (d) => {
    const c = d.config;
    driver.value = c.driver || '';
    target.value = c.driver === 'smb' ? c.target.replaceAll('/', '\\') : c.target || '';
    dir.value = c.dir || 'cam-app';
    user.value = c.user || '';
    pass.value = '';
    pass.placeholder = c.hasPassword ? t('arc.passSaved') : '';
    tls.input.checked = !!c.insecureTls;
    after.value = c.afterDays;
    keep.value = c.keepDays;
    enabled.input.checked = !!c.enabled;
    mounts = d.mounts || [];
    fillMounts();
    refreshFields();
    showStatus(d);
  };
  const load = async () => { const d = await api('GET', '/api/admin/archive'); apply(d); return d; };
  const body = () => ({ driver: driver.value, target: target.value, dir: dir.value, user: user.value, password: pass.value, insecureTls: tls.input.checked, enabled: enabled.input.checked, afterDays: Number(after.value), keepDays: Number(keep.value) });
  const guard = (fn) => async () => { try { await fn(); } catch (err) { say(errorText(err), true); } };
  const save = el('button', { type: 'button', class: 'primary', onclick: guard(async () => { apply(await api('PUT', '/api/admin/archive', body())); toast(t('arc.saved')); }) }, t('arc.save'));
  const test = el('button', {
    type: 'button',
    onclick: guard(async () => {
      apply(await api('PUT', '/api/admin/archive', body()));
      say(t('arc.testing'));
      await api('POST', '/api/admin/archive/test');
      say(t('arc.testOk'));
    }),
  }, t('arc.test'));
  // Controlla lo stato ogni secondo finché l'archiviazione è in corso (la barra segue "fatti / da fare").
  function watch() {
    clearInterval(timer);
    timer = setInterval(async () => {
      if (!document.body.contains(info)) { clearInterval(timer); timer = null; return; }
      try {
        const d = await api('GET', '/api/admin/archive');
        if (!d.status.running) { clearInterval(timer); timer = null; }
        showStatus(d);
      } catch { /* si riprova */ }
    }, 1000);
  }
  const runNow = el('button', {
    type: 'button',
    onclick: guard(async () => {
      await api('POST', '/api/admin/archive/run');
      barBox.hidden = false; // subito, prima del primo aggiornamento: la barra parte indeterminata
      bar.removeAttribute('value');
      barLabel.textContent = t('arc.preparing');
      watch();
    }),
  }, t('arc.runNow'));
  load().catch(() => {});
  // Un disco USB montato o smontato dalla sezione "Dischi USB": si aggiorna l'elenco dei dischi senza toccare ciò che si sta scrivendo.
  const onUsb = async () => {
    if (!document.body.contains(info)) { document.removeEventListener('argo:usb', onUsb); return; }
    try { mounts = (await api('GET', '/api/admin/archive')).mounts || []; fillMounts(); refreshFields(); } catch { /* si vedrà al prossimo caricamento */ }
  };
  document.addEventListener('argo:usb', onUsb);
  return section(t('arc.title'), el('p', { class: 'note' }, t('arc.hint')), info, barBox, row(t('arc.type'), driver), fields,
    row(t('arc.after'), after), row(t('arc.keep'), keep), el('p', { class: 'note' }, t('arc.keepHint')), enabled.node,
    el('div', { class: 'srow-inline' }, save, test, runNow), out);
}

// ---------- copia di sicurezza (argo-backup) ----------
// L'app non esegue nulla: lascia una richiesta che un servizio di sistema (root) convalida (vedi server.js). Le scelte
// che si fanno qui — destinazione, orario, ripristino — passano tutte da lì.
function backupSection() {
  const info = el('p', { class: 'note' });
  const out = el('p', { class: 'note' });
  const when = (iso) => new Date(iso).toLocaleString(getLang());
  const OTHER = '__other';
  const dest = el('select', {});
  const destText = el('input', { class: 'bk-path', type: 'text', autocomplete: 'off', autocapitalize: 'none', spellcheck: false, placeholder: '/mnt/backup' });
  const keep = number(7, 1, 365);
  const events = check(t('bk.withEvents'), false);
  const mode = el('select', {});
  for (const [v, k] of [['off', 'bk.schedOff'], ['daily', 'bk.schedDaily'], ['weekly', 'bk.schedWeekly']]) mode.add(new Option(t(k), v));
  const time = el('input', { type: 'time', value: '03:30' });
  const day = el('select', {});
  ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].forEach((d, i) => day.add(new Option(new Date(2024, 0, 1 + i).toLocaleDateString(getLang(), { weekday: 'long' }), d)));
  const timeRow = row(t('bk.time'), time);
  const dayRow = row(t('bk.day'), day);
  const pass = el('input', { type: 'text', autocomplete: 'off', spellcheck: false });
  const passRow = row(t('bk.pass'), pass);
  const gen = el('button', {
    type: 'button',
    onclick: () => {
      const b = crypto.getRandomValues(new Uint8Array(18));
      pass.value = btoa(String.fromCharCode(...b)).replace(/[+/=]/g, 'x');
      genNote.textContent = t('bk.passShown');
    },
  }, t('bk.passGen'));
  const genNote = el('p', { class: 'note' });
  const passBox = el('div', {}, passRow, el('div', { class: 'srow-inline' }, gen), genNote);
  const save = el('button', { type: 'button', class: 'primary' }, t('bk.save'));
  const runBtn = el('button', { type: 'button' }, t('bk.run'));
  const list = el('div', {});
  const restorePass = el('input', { type: 'password', autocomplete: 'off' });
  const restoreBox = el('div', {}, el('p', { class: 'note' }, t('bk.restoreHint')), row(t('bk.restorePass'), restorePass), list);
  let state = null;
  let timer = null;

  const refreshFields = () => {
    destText.hidden = dest.value !== OTHER;
    timeRow.hidden = mode.value === 'off';
    dayRow.hidden = mode.value !== 'weekly';
  };
  const fillMounts = (mounts, current) => {
    dest.textContent = '';
    for (const m of mounts) dest.add(new Option(`${m.path} (${m.type})`, m.path));
    dest.add(new Option(t('bk.otherPath'), OTHER));
    if (current && !mounts.some((m) => m.path === current)) { dest.value = OTHER; destText.value = current; } else if (current) dest.value = current;
  };
  const apply = (d) => {
    state = d;
    const c = d.config || {};
    if (!apply.done) { // i campi si riempiono una volta sola: gli aggiornamenti dello stato non cancellano ciò che si sta scrivendo
      fillMounts(d.mounts, c.dest);
      keep.value = c.keep || 7;
      events.input.checked = !!c.withEvents;
      mode.value = c.schedule?.mode || 'daily';
      time.value = c.schedule?.time || '03:30';
      day.value = c.schedule?.day || 'Mon';
      apply.done = true;
    }
    passBox.hidden = !!c.passwordSet;
    refreshFields();
    for (const b of [save, runBtn]) b.disabled = !d.available || d.pending;
    if (!d.available) { out.className = 'note'; out.textContent = t('bk.unavailable'); }
    const st = d.last;
    if (!st) { info.className = 'note'; info.textContent = c.configured ? t('bk.none') : t('bk.notConfigured'); } else {
      info.className = st.ok ? 'note ok' : 'note err';
      info.textContent = st.ok
        ? t('bk.ok', { when: when(st.at), size: fmtBytes(st.size), file: st.file })
        : t('bk.fail', { when: when(st.at), err: st.error || t('bk.unknownErr') });
    }
    if (d.configError) { out.className = 'note err'; out.textContent = t('bk.configFail', { err: d.configError.error || t('bk.unknownErr') }); }
    runBtn.hidden = !c.configured;
    restoreBox.hidden = !c.configured || !d.backups.length;
    list.textContent = '';
    for (const b of d.backups) {
      list.append(el('div', { class: 'srow-inline' },
        el('span', {}, `${when(b.at)} · ${fmtBytes(b.size)}`),
        el('button', { type: 'button', class: 'danger', disabled: !d.available || d.pending, onclick: () => restore(b) }, t('bk.restore'))));
    }
    if (c.configured && !d.destAvailable) { out.className = 'note err'; out.textContent = t('bk.destMissing', { dest: c.dest }); }
  };
  const load = async () => { const d = await api('GET', '/api/admin/backup'); apply(d); return d; };

  // Aspetta che la richiesta venga eseguita (e, per il ripristino, che il servizio riparta).
  const wait = (onDone) => {
    clearInterval(timer);
    timer = setInterval(async () => {
      if (!document.body.contains(info)) { clearInterval(timer); timer = null; return; }
      try { const d = await load(); if (!d.pending) { clearInterval(timer); timer = null; onDone(d); } } catch { /* si riprova */ }
    }, 2000);
  };
  const fail = (err) => { out.className = 'note err'; out.textContent = errorText(err); };
  save.onclick = async () => {
    try {
      const p = dest.value === OTHER ? destText.value.trim() : dest.value;
      const body = { dest: p, keep: Number(keep.value), withEvents: events.input.checked, schedule: { mode: mode.value, time: time.value, day: day.value } };
      if (!passBox.hidden) {
        if (pass.value.length < 8) { out.className = 'note err'; out.textContent = t('bk.passNeeded'); return; }
        body.passphrase = pass.value;
      }
      await api('PUT', '/api/admin/backup/config', body);
      out.className = 'note'; out.textContent = t('bk.saving');
      save.disabled = runBtn.disabled = true;
      wait((d) => { if (!d.configError) { out.className = 'note ok'; out.textContent = t('bk.saved'); genNote.textContent = ''; } });
    } catch (err) { fail(err); }
  };
  runBtn.onclick = async () => {
    try {
      const before = state?.last?.at || null;
      await api('POST', '/api/admin/backup/run');
      out.className = 'note'; out.textContent = t('bk.running');
      save.disabled = runBtn.disabled = true;
      wait((d) => { if (d.last?.at !== before) { out.className = d.last?.ok ? 'note ok' : 'note err'; out.textContent = d.last?.ok ? t('bk.done') : ''; } });
    } catch (err) { fail(err); }
  };
  async function restore(b) {
    if (restorePass.value.length < 8) { out.className = 'note err'; out.textContent = t('bk.passNeeded'); return; }
    if (!confirm(t('bk.restoreConfirm', { when: when(b.at) }))) return;
    try {
      const before = state?.restore?.at || null;
      await api('POST', '/api/admin/backup/restore', { file: b.name, passphrase: restorePass.value, confirm: true });
      restorePass.value = '';
      out.className = 'note'; out.textContent = t('bk.restoring');
      // Il servizio si ferma e riparte: se non si ferma, il ripristino è fallito subito (password errata…) e l'esito
      // si legge dalla pagina di stato; se riparte, si ricarica per entrare con gli utenti ripristinati.
      let down = false;
      const poll = setInterval(async () => {
        try {
          const res = await fetch('/healthz', { cache: 'no-store' });
          if (res.ok && down) { clearInterval(poll); location.reload(); return; }
          if (res.ok && !down) {
            const d = await api('GET', '/api/admin/backup');
            if (!d.pending && d.restore && d.restore.at !== before) {
              clearInterval(poll);
              if (d.restore.ok) location.reload(); else { out.className = 'note err'; out.textContent = t('bk.restoreFail', { err: d.restore.error || t('bk.unknownErr') }); apply(d); }
            }
          }
        } catch { down = true; }
      }, 3000);
    } catch (err) { fail(err); }
  }
  dest.onchange = refreshFields;
  mode.onchange = refreshFields;
  load().catch(() => {});
  const onUsb = async () => { // un disco USB montato o smontato dalla sezione "Dischi USB"
    if (!document.body.contains(info)) { document.removeEventListener('argo:usb', onUsb); return; }
    try {
      const d = await api('GET', '/api/admin/backup');
      fillMounts(d.mounts, dest.value === OTHER ? destText.value.trim() : dest.value);
      refreshFields();
    } catch { /* si vedrà al prossimo caricamento */ }
  };
  document.addEventListener('argo:usb', onUsb);
  return section(t('bk.title'), el('p', { class: 'note' }, t('bk.hint')), info,
    row(t('bk.dest'), dest), destText, row(t('bk.keep'), keep), events.node,
    row(t('bk.sched'), mode), timeRow, dayRow, passBox,
    el('div', { class: 'srow-inline' }, save, runBtn), out, restoreBox);
}

// ---------- sistema ----------
function systemSection() {
  const box = el('div');
  const out = el('p', { class: 'note' });
  const days = (s) => (s >= 86400 ? `${Math.floor(s / 86400)} d ${Math.floor((s % 86400) / 3600)} h` : s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min` : `${Math.max(1, Math.floor(s / 60))} min`);
  api('GET', '/api/admin/system').then((r) => {
    if (!r.rebootAvailable) { out.textContent = t('set.sysNoReboot'); return; }
    out.textContent = t('set.sysUptime', { t: days(r.uptime) });
    box.append(el('button', {
      type: 'button',
      class: 'danger',
      onclick: async (e) => {
        if (!confirm(t('set.sysConfirm'))) return;
        e.target.disabled = true;
        try {
          await api('POST', '/api/admin/system/reboot', { confirm: true });
        } catch (err) { out.className = 'note err'; out.textContent = errorText(err); e.target.disabled = false; return; }
        out.className = 'note ok';
        out.textContent = t('set.sysRebooting');
        // Il sistema si spegne e riparte: si aspetta che torni a rispondere, poi si ricarica la pagina.
        let down = false;
        const wait = setInterval(async () => {
          try {
            const res = await fetch('/healthz', { cache: 'no-store' });
            if (res.ok && down) { clearInterval(wait); location.reload(); }
          } catch { down = true; }
        }, 3000);
      },
    }, t('set.sysReboot')));
  }).catch(() => {});
  return section(t('set.system'), el('p', { class: 'note' }, t('set.sysHint')), box, out);
}

// ---------- finestra ----------
async function build() {
  const s = state.settings;
  let body = $('#settings-body');
  body.replaceChildren();
  const content = el('div');
  const empty = el('p', { class: 'note', hidden: true }, t('set.searchNone'));
  const search = el('input', { type: 'search', class: 'set-search', placeholder: t('set.searchPlaceholder'), 'aria-label': t('set.search'), autocomplete: 'off' });
  const refilter = () => { empty.hidden = !search.value.trim() || applySearch(content, search.value) > 0; if (!search.value.trim()) applySearch(content, ''); };
  search.addEventListener('input', refilter);
  // Alcune sezioni si riempiono dopo (stato dei dischi, di Eufy…): il filtro si rifà quando arrivano.
  new MutationObserver(() => { if (search.value.trim()) refilter(); }).observe(content, { childList: true, subtree: true });
  body.append(el('div', { class: 'set-search-bar' }, search), empty, content);
  body = content;

  // Generale
  const lang = el('select');
  for (const [code, name] of LANGS) lang.add(new Option(name, code));
  lang.value = getLang();
  lang.addEventListener('change', () => {
    setLang(lang.value);
    build(); // ridisegna la finestra nella nuova lingua
  });
  const wake = number(s.wakeLimit ?? 60, 0, 3600);
  const admin = isAdmin();
  $('#settings-save').hidden = !admin;
  // Popup con immagine all'arrivo di un evento: preferenza di questo dispositivo.
  const evPopup = check(t('set.eventPopup'), pref.get('eventPopup') !== '0');
  evPopup.input.addEventListener('change', () => pref.set('eventPopup', evPopup.input.checked ? '1' : '0'));
  const wakeEv = check(t('set.wakeOnEvent'), pref.get('wakeOnEvent') !== '0');
  wakeEv.input.addEventListener('change', () => pref.set('wakeOnEvent', wakeEv.input.checked ? '1' : '0'));
  body.append(section(t('set.general'), row(t('set.language'), lang), evPopup.node, wakeEv.node,
    ...(admin ? [row(t('set.wakeLimit'), wake), el('p', { class: 'note' }, t('set.wakeHint'))] : [])));

  // Audio
  body.append(await audioSection());

  // Utenti non amministratori: solo lingua e audio di questo dispositivo, più le notifiche del sistema.
  if (!admin) {
    const note = el('span', { class: 'note' });
    if ('Notification' in window && Notification.permission === 'granted') note.textContent = t('set.notifyGranted');
    body.append(section(t('set.alerts'), 'Notification' in window ? el('div', { class: 'srow-inline' },
      el('button', { type: 'button', onclick: async () => { const r = await Notification.requestPermission(); note.textContent = t(r === 'granted' ? 'set.notifyGranted' : 'set.notifyDenied'); } }, t('set.notifyPerm')), note) : null));
    body.append(pushSection());
    return;
  }

  // Allarmi
  const flash = Object.fromEntries(FLASH_KINDS.map((k) => [k, check(t(`kind.${k}`), s.flash.kinds.includes(k))]));
  const fallback = check(t('set.flashFallback'), s.flash.motionFallback);
  const popup = check(t('set.bellPopup'), s.doorbell.popup);
  const notify = check(t('set.bellNotify'), s.doorbell.notify);
  const chime = check(t('set.bellChime'), s.doorbell.chime);
  const autoClose = number(s.doorbell.autoCloseSeconds, 0, 3600);
  const permNote = el('span', { class: 'note' });
  const perm = 'Notification' in window ? el('button', {
    type: 'button',
    onclick: async () => {
      const r = await Notification.requestPermission();
      permNote.textContent = t(r === 'granted' ? 'set.notifyGranted' : 'set.notifyDenied');
    },
  }, t('set.notifyPerm')) : null;
  if (perm && Notification.permission === 'granted') permNote.textContent = t('set.notifyGranted');
  const testCam = el('select');
  for (const c of state.cameras) testCam.add(new Option(c.name, c.id));
  const test = (kind) => () => testCam.value && api('POST', '/api/events/test', { camId: testCam.value, kind }).catch((e) => toast(errorText(e), { kind: 'err' }));
  body.append(section(t('set.alerts'),
    el('p', { class: 'note' }, t('set.flashKinds')),
    el('div', { class: 'checks' }, Object.values(flash).map((f) => f.node)),
    fallback.node,
    el('h4', {}, t('set.bell')),
    popup.node, notify.node, chime.node,
    row(t('set.bellClose'), autoClose),
    el('div', { class: 'srow-inline' }, perm, permNote),
    el('div', { class: 'srow-inline' }, el('span', {}, t('set.test')), testCam,
      el('button', { type: 'button', onclick: test('person') }, t('set.testFlash')),
      el('button', { type: 'button', onclick: test('visitor') }, t('set.testBell')))));

  // Notifiche su telefono e PC (anche a pagina chiusa)
  body.append(pushSection());

  // Eventi e database
  const ev = {
    enabled: check(t('set.evEnabled'), s.events.enabled),
    snapshot: check(t('set.evSnapshot'), s.events.snapshot),
    clip: number(s.events.clipSeconds, 0, 120),
    keep: number(s.events.retentionDays, 0, 3650),
    cooldown: number(s.events.cooldown, 0, 600),
  };
  const stats = el('p', { class: 'note' });
  api('GET', '/api/events?limit=1').then((r) => { stats.textContent = t('set.evStats', { events: r.counts.events, persons: r.counts.persons, faces: r.counts.faces }); }).catch(() => {});
  body.append(section(t('set.events'), ev.enabled.node, ev.snapshot.node,
    row(t('set.evClip'), ev.clip), row(t('set.evRetention'), ev.keep), row(t('set.evCooldown'), ev.cooldown), stats));

  // Eufy
  body.append(eufySection());

  // Home Assistant
  body.append(haSection());

  // Certificato per i telefoni
  body.append(certSection());

  // Dischi USB collegati al computer (da montare per l'archivio e la copia di sicurezza)
  body.append(usbSection());

  // Importa video da un disco esterno (diventano eventi, con analisi e ricerca)
  body.append(importSection());
  body.append(dayExportSection());

  // Archivio di rete degli eventi
  body.append(archiveSection());

  // Copia di sicurezza su dispositivo esterno
  body.append(backupSection());

  // Rete: indirizzo IP del computer
  body.append(networkSection());

  // Sistema (riavvio del CT)
  body.append(systemSection());

  // Riconoscimento
  const rec = {
    faces: check(t('set.recFaces'), s.recognition.faces), vehicles: check(t('set.recVehicles'), s.recognition.vehicles), pets: check(t('set.recPets'), s.recognition.pets),
    vehicleIds: check(t('set.recVehicleIds'), s.recognition.vehicleIds), suggest: check(t('set.recSuggest'), s.recognition.suggest !== false), boxes: check(t('set.recBoxes'), s.recognition.boxes !== false),
  };
  const vehThr = el('input', { type: 'range', min: 0.5, max: 0.99, step: 0.01, value: s.recognition.vehicleThreshold ?? 0.85 });
  const thr =el('input', { type: 'range', min: 0.2, max: 0.7, step: 0.01, value: s.recognition.faceThreshold });
  const petThr = el('input', { type: 'range', min: 0.5, max: 0.97, step: 0.01, value: s.recognition.petThreshold ?? 0.82 });
  // Quanto il soggetto deve vedersi bene: 1 = anche i pezzi, 5 = solo se è evidente.
  const strict = (value) => {
    const input = el('input', { type: 'range', min: 1, max: 5, step: 1, value });
    const out = el('output', {}, t(`set.strict${value}`));
    input.addEventListener('input', () => { out.textContent = t(`set.strict${input.value}`); });
    return { input, node: el('span', { class: 'slider' }, input, out) };
  };
  const strictness = { face: strict(s.recognition.faceStrict ?? 2), pet: strict(s.recognition.petStrict ?? 2), vehicle: strict(s.recognition.vehicleStrict ?? 3) };
  const models = el('p', { class: 'note' });
  const petNote = el('p', { class: 'note' }, t('set.recPetsHint'));
  api('GET', '/api/recognition/status').then((r) => {
    models.textContent = t('set.recModels', { state: r.ready ? t('set.recReady') : t('set.recMissing') });
    petNote.textContent = t('set.recPetsHint') + ' ' + (r.pets ? t('set.recPetsReady') : t('set.recPetsMissing'));
  }).catch(() => { models.textContent = t('set.recModels', { state: t('set.recMissing') }); });
  // Trascrizione dell'audio degli eventi (in locale)
  const tr = { enabled: check(t('set.trEnabled'), s.transcription?.enabled === true) };
  const trLang = el('select', {}, ...TR_LANGS.map(([code, name]) => el('option', { value: code }, code === 'auto' ? t('set.trAuto') : name)));
  trLang.value = s.transcription?.language || 'it';
  const trModel = el('select', {}, el('option', { value: 'base' }, t('set.trModelBase')), el('option', { value: 'small' }, t('set.trModelSmall')));
  trModel.value = s.transcription?.model || 'base';
  const trState = el('p', { class: 'note' });
  const showTr = (st) => { trState.textContent = t('set.trStatus', { state: st?.models?.[trModel.value] ? t('set.trReady') : t('set.trMissing') }); };
  let trInfo = null;
  api('GET', '/api/transcription/status').then((r) => { trInfo = r; showTr(r); }).catch(() => showTr(null));
  trModel.addEventListener('change', () => showTr(trInfo));
  body.append(section(t('set.transcription'), tr.enabled.node, row(t('set.trLanguage'), trLang), row(t('set.trModel'), trModel), trState, el('p', { class: 'note' }, t('set.trPrivacy'))));
  body.append(section(t('set.recognition'), rec.faces.node, rec.vehicles.node, row(t('set.recThreshold'), thr), rec.pets.node, row(t('set.recPetThreshold'), petThr), rec.vehicleIds.node, row(t('set.recVehicleThreshold'), vehThr), rec.suggest.node, rec.boxes.node, el('p', { class: 'note' }, t('set.strictHint')), row(t('set.strictFace'), strictness.face.node), row(t('set.strictPet'), strictness.pet.node), row(t('set.strictVehicle'), strictness.vehicle.node), petNote, models, el('p', { class: 'note' }, t('set.recPrivacy'))));

  // Allerta incendio e allagamento (controllo sul video, per telecamera)
  const hz = s.hazard || { cams: {}, sensitivity: 2 };
  const hzSens = el('select', {}, ...[1, 2, 3].map((n) => new Option(t(`set.hzSens${n}`), n)));
  hzSens.value = String(hz.sensitivity || 2);
  const hzRows = state.cameras.filter((c) => !c.battery).map((c) => {
    const fire = check(`🔥 ${t('set.hzFire')}`, !!hz.cams?.[c.id]?.fire);
    const flood = check(`💧 ${t('set.hzFlood')}`, !!hz.cams?.[c.id]?.flood);
    return { id: c.id, fire, flood, node: el('div', { class: 'hzcam' }, el('b', {}, c.name), fire.node, flood.node) };
  });
  body.append(section(t('set.hazard'), el('p', { class: 'note' }, t('set.hazardHint')), row(t('set.hzSens'), hzSens), ...hzRows.map((r) => r.node), learnedRow()));

  // Segnalazione di un problema
  // Allarmi di sistema (Registro)
  const AL_TYPES = ['disk-host', 'disk-archive', 'cam-offline', 'cam-online', 'battery-low', 'archive-down', 'backup', 'cert', 'error'];
  const al = {
    enabled: check(t('set.sysAlertsOn'), s.alerts.enabled),
    kinds: Object.fromEntries(AL_TYPES.map((k) => [k, check(t(`al.${k}`), s.alerts.kinds.includes(k))])),
    gb: number(s.alerts.diskMinFreeGb, 0, 100000),
    pct: number(s.alerts.diskMinFreePct, 0, 90),
    offline: number(s.alerts.offlineAfterSec, 30, 3600),
    battery: number(s.alerts.batteryPct, 1, 90),
  };
  body.append(section(t('set.sysAlerts'), el('p', { class: 'note' }, t('set.sysAlertsHint')), al.enabled.node,
    el('div', { class: 'checks' }, Object.values(al.kinds).map((k) => k.node)),
    row(t('set.alDiskGb'), al.gb), row(t('set.alDiskPct'), al.pct), row(t('set.alOffline'), al.offline), row(t('set.alBattery'), al.battery)));
  body.append(updateSection());
  body.append(bugReportSection());

  // Salvataggio
  $('#settings-save').onclick = async () => {
    const next = {
      wakeLimit: Number(wake.value),
      flash: { kinds: FLASH_KINDS.filter((k) => flash[k].input.checked), motionFallback: fallback.input.checked },
      events: { enabled: ev.enabled.input.checked, snapshot: ev.snapshot.input.checked, clipSeconds: Number(ev.clip.value), retentionDays: Number(ev.keep.value), cooldown: Number(ev.cooldown.value) },
      alerts: {
        enabled: al.enabled.input.checked, kinds: AL_TYPES.filter((k) => al.kinds[k].input.checked),
        diskMinFreeGb: Number(al.gb.value), diskMinFreePct: Number(al.pct.value), offlineAfterSec: Number(al.offline.value), batteryPct: Number(al.battery.value),
      },
      doorbell: { popup: popup.input.checked, notify: notify.input.checked, chime: chime.input.checked, autoCloseSeconds: Number(autoClose.value) },
      recognition: {
        faces: rec.faces.input.checked, vehicles: rec.vehicles.input.checked, pets: rec.pets.input.checked, faceThreshold: Number(thr.value), petThreshold: Number(petThr.value),
        vehicleIds: rec.vehicleIds.input.checked, vehicleThreshold: Number(vehThr.value), faceStrict: Number(strictness.face.input.value), petStrict: Number(strictness.pet.input.value), vehicleStrict: Number(strictness.vehicle.input.value), suggest: rec.suggest.input.checked, boxes: rec.boxes.input.checked,
      },
      transcription: { enabled: tr.enabled.input.checked, language: trLang.value, model: trModel.value },
      hazard: {
        sensitivity: Number(hzSens.value),
        cams: Object.fromEntries(hzRows.filter((r) => r.fire.input.checked || r.flood.input.checked).map((r) => [r.id, { fire: r.fire.input.checked, flood: r.flood.input.checked }])),
      },
    };
    try {
      state.settings = await api('PUT', '/api/settings', next);
      toast(t('set.saved'));
      $('#settings').close();
    } catch (err) {
      toast(errorText(err), { kind: 'err' });
    }
  };
}

// Bug report: il testo si vede prima di condividerlo; non viene inviato a nessuno.
function bugReportSection() {
  const text = el('textarea', { class: 'bug-text', readOnly: true, rows: 12, hidden: true });
  const save = el('button', { type: 'button', hidden: true }, t('bug.download'));
  const issue = el('a', { href: 'https://github.com/powerklash/ARGO/issues/new', target: '_blank', rel: 'noopener noreferrer', hidden: true }, t('bug.issue'));
  const make = el('button', { type: 'button' }, 'BUG REPORT');
  make.onclick = async () => {
    make.disabled = true;
    try {
      text.value = (await api('POST', '/api/admin/bug-report', { client: clientReport() })).text;
      text.hidden = save.hidden = issue.hidden = false;
    } catch (err) {
      toast(errorText(err), { kind: 'err' });
    }
    make.disabled = false;
  };
  save.onclick = () => {
    const url = URL.createObjectURL(new Blob([text.value], { type: 'text/plain' }));
    el('a', { href: url, download: `argo-bug-report-${new Date().toISOString().slice(0, 10)}.txt` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  // Versione installata (solo amministratore, come tutta la sezione): serve anche per la segnalazione.
  const version = el('p', { class: 'note app-version' });
  api('GET', '/api/admin/system').then((r) => { if (r.version) version.textContent = `Argo ${r.version}`; }).catch(() => {});
  return section(t('bug.title'), el('p', { class: 'note' }, t('bug.hint')), el('div', { class: 'srow-inline' }, make, save, issue), text, version);
}

export function initSettings(appApi) {
  app = appApi;
  $('#btn-settings').addEventListener('click', async () => {
    await build();
    $('#settings').showModal();
  });
  $('#settings-close').addEventListener('click', () => $('#settings').close());
  // Aperto dal nuovo indirizzo dopo un cambio di rete: le Impostazioni si aprono da sole sulla conferma.
  if (isAdmin()) {
    networkPending().then(async (pending) => {
      if (!pending) return;
      await build();
      $('#settings').showModal();
      $('#settings-body').querySelector('[data-net]')?.scrollIntoView();
    });
  }
}

// Zone imparate dai falsi allarmi di incendio e allagamento: quante sono, e come dimenticarle.
function learnedRow() {
  const note = el('span', { class: 'note' });
  const btn = el('button', { type: 'button', hidden: true }, t('set.hzForget'));
  const box = el('div', { class: 'row' }, note, btn);
  const show = (n) => { note.textContent = t('set.hzLearned', { n }); btn.hidden = !n; };
  btn.onclick = async () => { if (confirm(t('set.hzForgetConfirm'))) show((await api('DELETE', '/api/admin/hazard-learn')).regions); };
  api('GET', '/api/admin/hazard-learn').then((r) => show(r.regions)).catch(() => { box.hidden = true; });
  return box;
}
