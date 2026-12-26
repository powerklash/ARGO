// Il modello di «costume / nudo» arriva con l'aggiornamento: si esegue il blocco di install.sh con comandi finti.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

const script = fs.readFileSync(new URL('../deploy/install.sh', import.meta.url), 'utf8');
const block = script.match(/^if \[ "\$ENV_ONLY" -eq 0 \] && \{ \[ "\$UPDATE".*?^fi$/ms)?.[0];

function run({ envOnly = 0, update = 0, models = 0, fail = 0, down = 0 }) {
  const stubs = `set -euo pipefail
log() { :; }; warn() { echo "WARN $*"; }
timeout() { shift; "$@"; }
systemctl() { return ${down}; }
runuser() { echo "RUN $*"; return ${fail}; }
ENV_ONLY=${envOnly}; UPDATE=${update}; WITH_MODELS=${models}; SVC_USER=camapp; DATA_DIR=/tmp/d; APP_DIR=/tmp/a
`;
  return spawnSync('bash', ['-c', `${stubs}${block}\necho END`], { encoding: 'utf8' });
}

test('install.sh scarica il modello con --update e --with-models, e un errore non ferma l\'aggiornamento', { skip: process.platform === 'win32' }, () => {
  assert.ok(block, 'blocco del modello in install.sh');
  for (const opts of [{ update: 1 }, { models: 1 }]) assert.match(run(opts).stdout, /RUN .*get-models\.mjs --only-attire\nEND/);
  for (const opts of [{}, { envOnly: 1, update: 1 }, { update: 1, down: 1 }]) assert.equal(run(opts).stdout, 'END\n');
  const failed = run({ update: 1, fail: 1 });
  assert.equal(failed.status, 0);
  assert.match(failed.stdout, /WARN .*\nEND/);
});
