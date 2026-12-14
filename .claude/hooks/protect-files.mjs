// PreToolUse hook (Edit|Write|NotebookEdit): refuse edits to files that hold real
// installation data or secrets. Exit code 2 blocks the call and shows the message to Claude.
import { basename, sep } from 'node:path';

let raw = '';
for await (const chunk of process.stdin) raw += chunk;

let input;
try { input = JSON.parse(raw); } catch { process.exit(0); }

const p = input?.tool_input?.file_path ?? input?.tool_input?.notebook_path;
if (!p) process.exit(0);

const parts = p.split(/[\\/]/);
const name = basename(p);
const inClaudeDir = parts.includes('.claude');

const exact = new Set([
  'cameras.json', 'settings.json', 'eufy-account.json', 'eufy-hosts.json',
  'archive.json', 'homeassistant.json', 'push-vapid.json',
  'first-run-admin.txt', 'go2rtc.yaml', 'package-lock.json',
]);
const reasons = [];
if (!inClaudeDir && exact.has(name)) reasons.push(`${name} is installation data or a generated lockfile`);
if (parts.slice(0, -1).includes('data')) reasons.push('files under data/ are real installation data');
if (/\.(db|db-shm|db-wal|pem|key|crt|p12|mobileconfig)$/i.test(name)) reasons.push('database, certificate or key file');
if (/^\.env(\..*)?$/.test(name)) reasons.push('environment file with secrets');

if (reasons.length) {
  console.error(`Blocked: ${p} (${reasons.join('; ')}). Do not edit it; ask the maintainer. Use \`npm install\` for the lockfile.`);
  process.exit(2);
}
