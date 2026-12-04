import test from 'node:test';
import assert from 'node:assert/strict';
import { makeRedactor } from '../lib/redact.js';

const redact = makeRedactor([['Campanello', 'camera-1'], ['Mario Rossi', 'subject-3'], ['S3gr3t0!', '<password>'], ['cam.lan', '<host>']]);

test('il bug report non contiene dati privati', () => {
  const private_ = [
    '192.168.1.60', 'S3gr3t0!', 'Campanello', 'Mario Rossi', 'tizio@example.com', 'aa:bb:cc:dd:ee:ff', 'T8410P1234567890',
    'abcdef0123456789abcdef0123456789', 'nas.example.com', 'cam.lan', 'Anna', 'XXXXYYY-123456-ABCDE', 'fe80::1a2b:3c4d', 'hunter2', 'pippo', 'zeppelin',
  ];
  const out = redact([
    'error read tcp 192.168.1.60:554 url=rtsp://admin:S3gr3t0!@192.168.1.60:554/h264Preview_05_sub',
    '[eventi] istantanea di «Campanello» non riuscita; Mario Rossi tizio@example.com aa:bb:cc:dd:ee:ff',
    'serial T8410P1234567890 key abcdef0123456789abcdef0123456789 XXXXYYY-123456-ABCDE',
    'smb://pippo:hunter2@nas.example.com/video e http://cam.lan/api fe80::1a2b:3c4d',
    '[eufy-push] «Porta»: Anna è stata vista (evento 3101)',
    'password: hunter2',
    'config path="C:\\\\Users\\\\zeppelin\\\\AppData" e /home/zeppelin/dati',
  ].join('\n'));
  for (const secret of private_) assert.ok(!out.includes(secret), `trapelato: ${secret}\n${out}`);
});

test('restano le informazioni utili', () => {
  const out = makeRedactor([['Campanello', 'camera-1']])('10:33:42.756 i/o timeout rtsp://u:p@192.168.1.61:554/h264Preview_05_sub e di nuovo 192.168.1.61, locale 127.0.0.1:8554 «Campanello» Chrome/141.0.0.0');
  assert.equal(out, '10:33:42.756 i/o timeout rtsp://<ip1>:554/h264Preview_05_sub e di nuovo <ip1>, locale 127.0.0.1:8554 «camera-1» Chrome/141.0.0.0');
});
