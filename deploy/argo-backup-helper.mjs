// Argo — aiuto di argo-backup (gira come root, dentro argo-backup; non è un comando da lanciare a mano).
//
//   request <file-richiesta> <cartella-di-lavoro>
//       Legge la richiesta scritta dall'app (che non ha privilegi), la convalida con regole rigide e stampa su stdout
//       righe CHIAVE=valore (mai interpretate come codice dallo script). Una password, se presente, va in <cartella>/pass
//       con permessi 600. Una richiesta non valida esce con codice 1 e un messaggio su stderr.
//   status
//       Scrive $ST_FILE (backup-status.json): esito dell'ultima copia, scelte attuali e elenco delle copie nella
//       destinazione. I dati arrivano da variabili d'ambiente ST_*.
//
// L'app può chiedere SOLO queste cose: eseguire una copia, cambiare le scelte (destinazione in /mnt, /media o /srv,
// orario da un elenco fisso), ripristinare una copia della destinazione già configurata. Non indica mai percorsi di file
// da leggere o scrivere, né comandi.
import fs from 'node:fs';
import path from 'node:path';

const NAME_RE = /^argo-backup-[A-Za-z0-9._-]+\.tar\.gz\.enc$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const ALLOWED_ROOTS = ['/mnt/', '/media/', '/srv/'];
if (process.env.ARGO_TEST === '1' && process.env.ARGO_TEST_ROOT) ALLOWED_ROOTS.push(`${process.env.ARGO_TEST_ROOT}/`); // solo nei test

const fail = (msg) => { process.stderr.write(`${msg}\n`); process.exit(1); };
const oneLine = (s) => typeof s === 'string' && !/[\0\r\n]/.test(s);

function request(file, work) {
  let req;
  try { req = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { fail('richiesta illeggibile'); }
  if (!req || typeof req !== 'object') fail('richiesta non valida');
  const out = {};
  const action = req.action;
  if (!['run', 'config', 'restore'].includes(action)) fail('azione sconosciuta');
  out.ACTION = action;
  const pass = req.passphrase;
  if (pass !== undefined) {
    if (typeof pass !== 'string' || !oneLine(pass) || pass.length < 8 || pass.length > 200) fail('password non valida (da 8 a 200 caratteri, su una riga)');
    fs.writeFileSync(path.join(work, 'pass'), pass, { mode: 0o600 });
    out.HAS_PASS = '1';
  }
  if (action === 'config') {
    if (!oneLine(req.dest) || !ALLOWED_ROOTS.some((r) => String(req.dest).startsWith(r)) || String(req.dest).split('/').includes('..')) {
      fail('la destinazione deve stare in /mnt, /media o /srv');
    }
    out.DEST = req.dest;
    const keep = Number(req.keep);
    if (!Number.isInteger(keep) || keep < 1 || keep > 365) fail('numero di copie da tenere non valido (1–365)');
    out.KEEP = String(keep);
    out.WITH_EVENTS = req.withEvents === true ? '1' : '0';
    const s = req.schedule || {};
    if (!['off', 'daily', 'weekly'].includes(s.mode)) fail('programmazione non valida');
    out.SCHED_MODE = s.mode;
    if (s.mode !== 'off') {
      if (!TIME_RE.test(String(s.time))) fail('orario non valido (HH:MM)');
      out.SCHED_TIME = s.time;
    }
    if (s.mode === 'weekly') {
      if (!DAYS.includes(s.day)) fail('giorno non valido');
      out.SCHED_DAY = s.day;
    }
  } else if (action === 'restore') {
    if (typeof req.file !== 'string' || !NAME_RE.test(req.file)) fail('nome della copia non valido');
    if (out.HAS_PASS !== '1') fail('serve la password di cifratura');
    if (req.confirm !== true) fail('conferma mancante');
    out.FILE = req.file;
  }
  for (const [k, v] of Object.entries(out)) process.stdout.write(`${k}=${v}\n`);
}

function status() {
  const e = process.env;
  const file = e.ST_FILE;
  let prev = {};
  try { prev = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* prima volta */ }
  const st = {
    last: prev.last || null,
    config: {
      configured: !!e.ST_DEST,
      dest: e.ST_DEST || null,
      keep: Number(e.ST_KEEP) || 7,
      withEvents: e.ST_WITH_EVENTS === '1',
      requireMount: e.ST_REQUIRE_MOUNT === '1',
      schedule: { mode: e.ST_SCHED_MODE || 'off', time: e.ST_SCHED_TIME || '03:30', day: e.ST_SCHED_DAY || 'Mon' },
      passwordSet: e.ST_PASS_SET === '1',
    },
    backups: [],
  };
  if (e.ST_KIND === 'backup') {
    st.last = {
      ok: e.ST_OK === '1', at: e.ST_AT, file: e.ST_RESULT_FILE || null, size: Number(e.ST_RESULT_SIZE) || 0,
      error: e.ST_ERROR || null,
    };
  } else if (e.ST_KIND === 'config' && e.ST_OK !== '1') {
    st.configError = { at: e.ST_AT, error: e.ST_ERROR || null };
  }
  if (e.ST_DEST) {
    try {
      st.backups = fs.readdirSync(e.ST_DEST).filter((f) => NAME_RE.test(f)).map((f) => {
        const s = fs.statSync(path.join(e.ST_DEST, f));
        return { name: f, size: s.size, at: s.mtime.toISOString() };
      }).sort((a, b) => (a.name < b.name ? 1 : -1)).slice(0, 60);
    } catch { /* destinazione non collegata */ st.destAvailable = false; }
  }
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(st), { mode: 0o600 });
  fs.renameSync(`${file}.tmp`, file);
}

const [cmd, ...args] = process.argv.slice(2);
if (cmd === 'request') request(args[0], args[1]);
else if (cmd === 'status') status();
else fail('uso: request|status');
