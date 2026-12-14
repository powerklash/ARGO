// PostToolUse hook (Edit|Write): fast syntax check of the JS file that was just changed.
// Exit code 2 shows the error to Claude so it can fix it right away.
import { spawnSync } from 'node:child_process';

let raw = '';
for await (const chunk of process.stdin) raw += chunk;

let input;
try { input = JSON.parse(raw); } catch { process.exit(0); }

const p = input?.tool_input?.file_path;
if (!p || !/\.(m?js)$/.test(p) || p.split(/[\\/]/).includes('node_modules')) process.exit(0);

const r = spawnSync(process.execPath, ['--check', p], { encoding: 'utf8' });
if (r.status !== 0) {
  console.error(`Syntax error in ${p}:\n${(r.stderr || '').trim()}`);
  process.exit(2);
}
