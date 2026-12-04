// Cambio dell'indirizzo IP: regole di convalida, riscrittura delle configurazioni e flusso completo di argo-netconfig
// (applica → conferma, scadenza, riavvio, errori) in cartelle temporanee e con ARGO_NET_DRY=1: non tocca la rete vera.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { validateNetwork, parseIPv4, isPrivateIPv4 } from '../lib/netconfig.js';
import { parseRequest, renderIfupdown, renderNetworkd, updateEnvText, checkIfupdown } from '../deploy/argo-netconfig-helper.mjs';

const DEPLOY = path.resolve(import.meta.dirname, '..', 'deploy');
const have = (cmd) => spawnSync('sh', ['-c', `command -v ${cmd}`]).status === 0;
const skip = !(have('bash') && have('flock') && process.platform !== 'win32') && 'servono bash e flock';

const GOOD = { iface: 'eth0', mode: 'static', address: '192.168.1.50', prefix: 24, gateway: '192.168.1.1', dns: ['192.168.1.1', '1.1.1.1'] };

test('convalida: richieste valide', () => {
  assert.deepEqual(validateNetwork({ iface: 'eth0', mode: 'dhcp' }), { iface: 'eth0', mode: 'dhcp' });
  assert.deepEqual(validateNetwork(GOOD), GOOD);
  assert.equal(validateNetwork({ ...GOOD, address: '10.0.0.5', prefix: '8', gateway: '10.0.0.1', dns: undefined }).dns.length, 0);
  assert.equal(validateNetwork({ ...GOOD, address: '172.31.1.2', prefix: 16, gateway: '172.31.0.1' }).address, '172.31.1.2');
  assert.deepEqual(validateNetwork({ ...GOOD, dns: ['1.1.1.1', '1.1.1.1'] }).dns, ['1.1.1.1']);
  assert.equal(validateNetwork(GOOD, ['eth0', 'eth1']).iface, 'eth0');
});

test('convalida: richieste respinte', () => {
  const bad = (patch, re, ifaces) => assert.throws(() => validateNetwork({ ...GOOD, ...patch }, ifaces), re);
  bad({ iface: 'eth0\nauto lo' }, /Scheda di rete/);
  bad({ iface: 'eth0; reboot' }, /Scheda di rete/);
  bad({ iface: '-rf' }, /Scheda di rete/);
  bad({ iface: 'eth1' }, /Scheda di rete/, ['eth0']);
  bad({ mode: 'manual' }, /Modalità/);
  bad({ address: '8.8.8.8', gateway: '8.8.8.1' }, /privato/);          // pubblico: l'HTTPS locale si romperebbe
  bad({ address: '192.168.1.050' }, /non valido/);                       // zero iniziale (ottale)
  bad({ address: '192.168.1.5\nDNS=1.2.3.4' }, /non valido/);
  bad({ address: '192.168.1.256' }, /non valido/);
  bad({ address: '169.254.1.1', gateway: '169.254.1.2' }, /privato/);    // link-local
  bad({ address: '127.0.0.1', gateway: '127.0.0.2' }, /privato/);
  bad({ prefix: 31 }, /maschera/);
  bad({ prefix: 7 }, /maschera/);
  bad({ prefix: '24; x' }, /maschera/);
  bad({ address: '192.168.1.0' }, /rete o di broadcast/);
  bad({ address: '192.168.1.255' }, /rete o di broadcast/);
  bad({ gateway: '192.168.2.1' }, /Gateway/);                            // fuori dalla rete
  bad({ gateway: '192.168.1.50' }, /Gateway/);                           // coincide con l'indirizzo
  bad({ gateway: '192.168.1.0' }, /Gateway/);
  bad({ dns: ['1.1.1.1', '8.8.8.8', '9.9.9.9', '8.8.4.4'] }, /DNS/);
  bad({ dns: ['127.0.0.1'] }, /DNS/);
  bad({ dns: ['224.0.0.1'] }, /DNS/);
  bad({ dns: ['dns.example'] }, /DNS/);
  bad({ dns: '1.1.1.1' }, /DNS/);
  assert.equal(parseIPv4('1.2.3'), null);
  assert.equal(parseIPv4(5), null);
  assert.equal(isPrivateIPv4(parseIPv4('172.32.0.1')), false);
  assert.equal(isPrivateIPv4(parseIPv4('172.16.0.1')), true);
});

test('richiesta dell\'app: solo campi convalidati, mai testo libero', () => {
  assert.deepEqual(parseRequest('{"action":"confirm","iface":"x;y"}'), { ACTION: 'confirm' });
  assert.deepEqual(parseRequest('{"action":"revert"}'), { ACTION: 'revert' });
  const r = parseRequest(JSON.stringify({ action: 'apply', ...GOOD, extra: '$(reboot)' }), ['eth0']);
  assert.deepEqual(r, { ACTION: 'apply', IFACE: 'eth0', MODE: 'static', ADDRESS: '192.168.1.50', PREFIX: '24', GATEWAY: '192.168.1.1', DNS: '192.168.1.1 1.1.1.1' });
  assert.deepEqual(parseRequest('{"action":"apply","iface":"eth0","mode":"dhcp"}'), { ACTION: 'apply', IFACE: 'eth0', MODE: 'dhcp' });
  for (const t of ['non json', 'null', '[]', '{"action":"run"}', '{"action":"apply","iface":"eth9","mode":"dhcp"}']) {
    assert.throws(() => parseRequest(t, ['eth0']), /richiesta|azione|Scheda/, t);
  }
  assert.throws(() => parseRequest(JSON.stringify({ action: 'apply', ...GOOD, address: '192.168.1.5\nauto eth1' }), ['eth0']));
});

const IFACES = [
  '# This file describes the network interfaces',
  'source /etc/network/interfaces.d/*', '',
  'auto lo', 'iface lo inet loopback', '',
  '# The primary network interface', 'allow-hotplug enp1s0', 'iface enp1s0 inet dhcp',
  'iface enp1s0 inet6 auto', '',
  'allow-hotplug enp2s0', 'iface enp2s0 inet dhcp', '',
].join('\n');

test('ifupdown: riscrive solo la scheda indicata, tiene il resto e si può ripetere', () => {
  const st = renderIfupdown(IFACES, 'enp1s0', { mode: 'static', address: '192.168.1.50', prefix: 24, gateway: '192.168.1.1', dns: ['192.168.1.1', '1.1.1.1'] });
  assert.match(st, /iface lo inet loopback/);
  assert.match(st, /source \/etc\/network\/interfaces\.d\/\*/);
  assert.match(st, /iface enp1s0 inet6 auto/);                           // IPv6 resta
  assert.match(st, /allow-hotplug enp2s0\niface enp2s0 inet dhcp/);      // l'altra scheda resta
  assert.match(st, /iface enp1s0 inet static\n {4}address 192\.168\.1\.50\/24\n {4}gateway 192\.168\.1\.1\n {4}dns-nameservers 192\.168\.1\.1 1\.1\.1\.1\n$/);
  assert.equal((st.match(/iface enp1s0 inet /g) || []).length, 1);
  assert.ok(!/iface enp1s0 inet dhcp/.test(st));
  const back = renderIfupdown(st, 'enp1s0', { mode: 'dhcp' });
  assert.match(back, /iface enp1s0 inet dhcp\n$/);
  assert.equal((back.match(/Gestito da Argo/g) || []).length, 1);
  assert.equal((back.match(/allow-hotplug enp1s0/g) || []).length, 1);
  assert.ok(!/address 192\.168\.1\.50/.test(back));
  assert.equal(renderIfupdown('', 'eth0', { mode: 'dhcp' }).includes('iface eth0 inet dhcp'), true);
});

test('ifupdown: configurazioni che non si sanno riscrivere vengono rifiutate', () => {
  assert.doesNotThrow(() => checkIfupdown(IFACES, 'enp1s0'));
  assert.doesNotThrow(() => checkIfupdown('auto eth0\niface eth0 inet static\n  address 10.0.0.2/24\n  gateway 10.0.0.1\n  dns-nameservers 10.0.0.1\n', 'eth0'));
  const cases = {
    ponte: 'auto vmbr0\niface vmbr0 inet static\n  address 192.168.1.2/24\n  bridge-ports eno1\n',
    'membro di un ponte': 'iface eno1 inet manual\nauto vmbr0\niface vmbr0 inet static\n  address 192.168.1.2/24\n  bridge_ports eno1\n',
    'up/down': 'iface eth0 inet static\n  address 10.0.0.2/24\n  post-up ip route add 10.9.0.0/16 via 10.0.0.9\n',
    wifi: 'iface eth0 inet dhcp\n  wpa-conf /etc/wpa.conf\n',
    bond: 'iface eth0 inet static\n  address 10.0.0.2/24\n  bond-mode 4\n',
    manuale: 'iface eth0 inet manual\n',
    assente: 'auto lo\niface lo inet loopback\n',
  };
  for (const [name, text] of Object.entries(cases)) assert.throws(() => checkIfupdown(text, name === 'ponte' ? 'vmbr0' : 'eth0'), /non gestisce/, name);
  assert.throws(() => checkIfupdown('iface eth0.10 inet dhcp\n', 'eth0.10'), /non gestisce/);   // VLAN
});

test('systemd-networkd: file .network', () => {
  const dhcp = renderNetworkd('enp1s0', { mode: 'dhcp' });
  assert.match(dhcp, /\[Match\]\nName=enp1s0\n\n\[Network\]\nDHCP=ipv4\n$/);
  const st = renderNetworkd('enp1s0', { mode: 'static', address: '10.0.0.5', prefix: 24, gateway: '10.0.0.1', dns: ['10.0.0.1'] });
  assert.match(st, /Address=10\.0\.0\.5\/24\nGateway=10\.0\.0\.1\nDNS=10\.0\.0\.1\n$/);
});

test('WEBRTC_CANDIDATES: gli indirizzi vecchi diventano il nuovo, il resto resta', () => {
  const env = 'PORT=8780\nWEBRTC_CANDIDATES=192.168.1.20:8555,203.0.113.7:8555,stun:stun.example:3478\nX=1\n';
  assert.equal(updateEnvText(env, '192.168.1.50', ['192.168.1.20']), 'PORT=8780\nWEBRTC_CANDIDATES=192.168.1.50:8555,203.0.113.7:8555,stun:stun.example:3478\nX=1\n');
  assert.match(updateEnvText('A=1\nWEBRTC_CANDIDATES=\n', '10.0.0.5', []), /WEBRTC_CANDIDATES=10\.0\.0\.5:8555\n/);
  assert.equal(updateEnvText('A=1\n', '10.0.0.5', ['1.1.1.1']), 'A=1\n');   // senza la riga non si inventa nulla
  assert.equal(updateEnvText('WEBRTC_CANDIDATES=10.0.0.5:9000\n', '10.0.0.5', ['10.0.0.5']), 'WEBRTC_CANDIDATES=10.0.0.5:9000\n');
});

// ---------- argo-netconfig (bash) ----------
function box(root, ifaces = IFACES) {
  const d = {
    data: path.join(root, 'data'), env: path.join(root, 'cam-app.env'), ifaces: path.join(root, 'interfaces'),
    resolv: path.join(root, 'resolv.conf'), ndir: path.join(root, 'networkd'), status: path.join(root, 'status'),
    fake: path.join(root, 'ip'),
  };
  fs.mkdirSync(d.data);
  fs.writeFileSync(d.env, `DATA_DIR=${d.data}\nWEBRTC_CANDIDATES=192.168.1.20:8555\nCAMAPP_SECRET_KEY=chiave\n`);
  fs.writeFileSync(d.ifaces, ifaces);
  fs.writeFileSync(d.resolv, 'nameserver 192.168.1.1\n');
  fs.writeFileSync(d.fake, '192.168.1.20');
  d.read = (f) => fs.readFileSync(d[f], 'utf8');
  d.st = () => JSON.parse(fs.readFileSync(path.join(d.status, 'network-status.json'), 'utf8'));
  d.pending = () => fs.existsSync(path.join(d.status, 'state', 'pending'));
  return d;
}
const run = (args, d, extra = {}) => spawnSync('bash', [path.join(DEPLOY, 'argo-netconfig'), ...args], {
  encoding: 'utf8',
  env: {
    ...process.env, ARGO_TEST: '1', ARGO_NET_DRY: '1', ARGO_NO_SERVICE: '1', ARGO_NET_LIST: 'enp1s0', ARGO_NET_STATUS_DIR: d.status,
    ARGO_INTERFACES_FILE: d.ifaces, ARGO_NETWORKD_DIR: d.ndir, ARGO_RESOLV_FILE: d.resolv, ARGO_ENV_FILE: d.env, ARGO_DATA_DIR: d.data,
    ARGO_NET_HELPER: path.join(DEPLOY, 'argo-netconfig-helper.mjs'), ARGO_NET_FAKE_IP_FILE: d.fake, ARGO_NET_FAKE_DHCP_IP: '192.168.1.20',
    ARGO_NET_LEASE_WAIT: '2', ARGO_TMPDIR: os.tmpdir(), ...extra,
  },
});
const STATIC = ['--static', '192.168.1.50/24', '--gateway', '192.168.1.1', '--dns', '192.168.1.1,1.1.1.1', '--iface', 'enp1s0'];
const withBox = (fn, ifaces) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'argo-net-'));
  try { return fn(box(root, ifaces), root); } finally { fs.rmSync(root, { recursive: true, force: true }); }
};

test('applica un IP fisso, lo conferma e l\'esito arriva all\'interfaccia', { skip }, () => withBox((d) => {
  let r = run(['--probe'], d);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(d.st().backend, 'ifupdown'); assert.equal(d.st().mode, 'dhcp'); assert.equal(d.st().iface, 'enp1s0');

  r = run(STATIC, d);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(d.read('ifaces'), /iface enp1s0 inet static\n {4}address 192\.168\.1\.50\/24\n {4}gateway 192\.168\.1\.1/);
  assert.match(d.read('ifaces'), /iface enp2s0|iface lo inet loopback/);
  assert.match(d.read('env'), /WEBRTC_CANDIDATES=192\.168\.1\.50:8555\n/);
  assert.match(d.read('env'), /CAMAPP_SECRET_KEY=chiave/);
  let st = d.st();
  assert.equal(st.pending.address, '192.168.1.50'); assert.equal(st.pending.mode, 'static'); assert.ok(st.pending.deadline > Date.now() / 1000);
  assert.equal(st.last.action, 'apply'); assert.equal(st.last.ok, true);

  r = run(['--static', '192.168.1.60/24', '--gateway', '192.168.1.1', '--iface', 'enp1s0'], d);   // una alla volta
  assert.notEqual(r.status, 0); assert.match(r.stderr, /già in corso/);
  assert.match(d.read('env'), /192\.168\.1\.50:8555/);

  r = run(['--confirm'], d);
  assert.equal(r.status, 0, r.stderr);
  st = d.st();
  assert.equal(st.pending, null); assert.equal(st.last.action, 'confirm'); assert.equal(st.last.ok, true); assert.equal(st.mode, 'static');
  assert.ok(!d.pending());
  assert.match(d.read('ifaces'), /inet static/);   // confermato: resta

  r = run(['--rollback'], d);                       // il timer scattato dopo la conferma non deve fare nulla
  assert.equal(r.status, 0);
  assert.match(d.read('ifaces'), /inet static/);
  r = run(['--confirm'], d);
  assert.notEqual(r.status, 0); assert.match(r.stderr, /Nessuna modifica/);
}));

test('senza conferma la rete torna com\'era (scadenza del timer)', { skip }, () => withBox((d) => {
  const before = { ifaces: d.read('ifaces'), env: d.read('env'), resolv: d.read('resolv') };
  assert.equal(run(STATIC, d).status, 0);
  assert.notEqual(d.read('ifaces'), before.ifaces);
  const r = run(['--rollback'], d);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(d.read('ifaces'), before.ifaces);
  assert.equal(d.read('env'), before.env);
  assert.equal(d.read('resolv'), before.resolv);
  assert.equal(fs.readFileSync(d.fake, 'utf8'), '192.168.1.20');
  const st = d.st();
  assert.equal(st.pending, null); assert.equal(st.last.action, 'rollback'); assert.equal(st.mode, 'dhcp');
}));

test('"Annulla" a mano e riavvio prima della conferma', { skip }, () => withBox((d) => {
  const before = { ifaces: d.read('ifaces'), env: d.read('env') };
  assert.equal(run(STATIC, d).status, 0);
  assert.equal(run(['--revert'], d).status, 0);
  assert.equal(d.read('ifaces'), before.ifaces); assert.equal(d.read('env'), before.env);
  assert.equal(d.st().last.action, 'revert');

  assert.equal(run(STATIC, d).status, 0);
  const r = run(['--boot-check'], d);                // il computer si è riavviato senza conferma
  assert.equal(r.status, 0, r.stderr);
  assert.equal(d.read('ifaces'), before.ifaces); assert.equal(d.read('env'), before.env);
  assert.ok(!d.pending()); assert.equal(d.st().last.action, 'rollback');
  assert.equal(run(['--boot-check'], d).status, 0);  // senza modifiche in sospeso non fa nulla
}));

test('se il nuovo indirizzo non arriva o non è privato, torna indietro da solo', { skip }, () => withBox((d) => {
  const before = { ifaces: d.read('ifaces'), env: d.read('env') };
  let r = run(['--dhcp', '--iface', 'enp1s0'], d, { ARGO_NET_FAKE_DHCP_IP: '' });
  assert.notEqual(r.status, 0); assert.match(r.stderr, /Non ho ottenuto l'indirizzo/);
  assert.equal(d.read('ifaces'), before.ifaces); assert.ok(!d.pending());
  assert.equal(d.st().last.ok, false); assert.match(d.st().last.error, /Non ho ottenuto/);

  r = run(['--dhcp', '--iface', 'enp1s0'], d, { ARGO_NET_FAKE_DHCP_IP: '8.8.8.8' });
  assert.notEqual(r.status, 0); assert.match(r.stderr, /non è privato/);
  assert.equal(d.read('ifaces'), before.ifaces); assert.equal(d.read('env'), before.env); assert.ok(!d.pending());
}));

test('richieste non valide o non supportate: la rete non si tocca', { skip }, () => withBox((d) => {
  const before = { ifaces: d.read('ifaces'), env: d.read('env') };
  const untouched = () => { assert.equal(d.read('ifaces'), before.ifaces); assert.equal(d.read('env'), before.env); assert.ok(!d.pending()); };
  let r = run(['--static', '8.8.8.8/24', '--gateway', '8.8.8.1', '--iface', 'enp1s0'], d);
  assert.notEqual(r.status, 0); assert.match(r.stderr, /privato/); untouched();
  r = run(['--dhcp', '--iface', 'eth9'], d);
  assert.notEqual(r.status, 0); assert.match(r.stderr, /Scheda di rete/); untouched();
  r = run(['--dhcp', '--iface', 'enp1s0'], d, { ARGO_NET_LIST: '' });   // contenitore o nessuna scheda fisica
  assert.notEqual(r.status, 0); untouched();
  r = run(['--probe'], d, { ARGO_NET_LIST: '' });
  assert.equal(r.status, 3); assert.equal(d.st().backend, null);
  r = run(['--dhcp', '--iface', 'enp1s0'], d, { ARGO_NET_BACKEND: 'none' });
  assert.notEqual(r.status, 0); untouched();
}));

test('scheda con ponte, VLAN o comandi up/down: rifiutata senza toccare nulla', { skip }, () => withBox((d) => {
  const text = 'auto lo\niface lo inet loopback\n\nauto enp1s0\niface enp1s0 inet static\n  address 192.168.1.20/24\n  gateway 192.168.1.1\n  post-up ip route add 10.9.0.0/16 via 192.168.1.9\n';
  fs.writeFileSync(d.ifaces, text);
  const r = run(['--dhcp', '--iface', 'enp1s0'], d);
  assert.notEqual(r.status, 0); assert.match(r.stderr, /non gestisce/);
  assert.equal(d.read('ifaces'), text); assert.ok(!d.pending());
  assert.match(d.st().last.error, /non gestisce/);
}));

test('richiesta dell\'app: file consumato, solo regole del server, niente collegamenti simbolici', { skip }, () => withBox((d, root) => {
  const req = path.join(d.data, 'netconfig-request');
  fs.writeFileSync(req, JSON.stringify({ action: 'apply', iface: 'enp1s0', mode: 'static', address: '192.168.1.50', prefix: 24, gateway: '192.168.1.1', dns: ['1.1.1.1'] }));
  let r = run(['--request'], d);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!fs.existsSync(req), 'richiesta consumata');
  assert.match(d.read('ifaces'), /address 192\.168\.1\.50\/24/);
  assert.equal(d.st().pending.address, '192.168.1.50');

  fs.writeFileSync(req, '{"action":"revert"}');
  assert.equal(run(['--request'], d).status, 0);
  assert.ok(!d.pending()); assert.match(d.read('ifaces'), /inet dhcp/);

  fs.writeFileSync(req, '{"action":"apply","iface":"enp1s0\\nauto lo","mode":"dhcp"}');   // iniezione di righe
  r = run(['--request'], d);
  assert.notEqual(r.status, 0); assert.ok(!fs.existsSync(req)); assert.ok(!d.pending());
  fs.writeFileSync(req, 'non json');
  assert.notEqual(run(['--request'], d).status, 0);

  const target = path.join(root, 'altro'); fs.writeFileSync(target, '{"action":"revert"}');
  fs.symlinkSync(target, req);
  r = run(['--request'], d);
  assert.notEqual(r.status, 0); assert.match(r.stderr, /richiesta non trovata/);
  assert.ok(fs.existsSync(target));
}));

test('systemd-networkd: crea 10-argo.network e lo toglie al ripristino', { skip }, () => withBox((d) => {
  fs.writeFileSync(d.ifaces, 'auto lo\niface lo inet loopback\n');   // niente ifupdown per la scheda
  const file = path.join(d.ndir, '10-argo.network');
  let r = run(STATIC, d, { ARGO_NET_BACKEND: 'networkd' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(fs.readFileSync(file, 'utf8'), /Name=enp1s0[\s\S]*Address=192\.168\.1\.50\/24\nGateway=192\.168\.1\.1\nDNS=192\.168\.1\.1\nDNS=1\.1\.1\.1\n/);
  assert.equal(d.st().backend, 'networkd');
  r = run(['--revert'], d, { ARGO_NET_BACKEND: 'networkd' });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!fs.existsSync(file));
  assert.match(d.read('env'), /192\.168\.1\.20:8555/);

  // con un file proprio già presente, il ripristino lo rimette
  fs.mkdirSync(d.ndir, { recursive: true }); fs.writeFileSync(file, '[Match]\nName=enp1s0\n[Network]\nDHCP=ipv4\n');
  assert.equal(run(STATIC, d, { ARGO_NET_BACKEND: 'networkd' }).status, 0);
  assert.equal(run(['--rollback'], d, { ARGO_NET_BACKEND: 'networkd' }).status, 0);
  assert.equal(fs.readFileSync(file, 'utf8'), '[Match]\nName=enp1s0\n[Network]\nDHCP=ipv4\n');
}));
