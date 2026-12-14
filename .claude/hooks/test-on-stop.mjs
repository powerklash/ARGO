// Stop hook: when the session changed code (lib/, server.js, public/, test/, tools/, deploy/) and has not
// been checked yet, run `npm test` before Claude finishes. Exit code 2 sends the failures back to Claude,
// which keeps working. `stop_hook_active` stops it from looping: the second time it only lets Claude end.
import { spawnSync } from 'node:child_process';

let raw = '';
for await (const chunk of process.stdin) raw += chunk;

let input = {};
try { input = JSON.parse(raw); } catch { /* no input: carry on */ }
if (input.stop_hook_active) process.exit(0);

const cwd = input.cwd || process.cwd();
const st = spawnSync('git', ['status', '--porcelain'], { cwd, encoding: 'utf8' });
if (st.status !== 0) process.exit(0);
const touched = st.stdout.split('\n').some((l) => /^.{3}("?)(lib\/|server\.js|public\/|test\/|tools\/|deploy\/)/.test(l));
if (!touched) process.exit(0);

const r = spawnSync('npm', ['test', '--silent'], { cwd, encoding: 'utf8', timeout: 280000, shell: process.platform === 'win32' });
if (r.status === 0) process.exit(0);

// Show the failures, not the many passing tests before them: start at the first "not ok" (node --test), else the tail.
const lines = `${r.stdout || ''}\n${r.stderr || ''}`.trim().split('\n');
const first = lines.findIndex((l) => /^\s*not ok /.test(l));
const out = (first >= 0 ? lines.slice(first, first + 40) : lines.slice(-40)).join('\n');
console.error(`npm test failed (code changed in this session). Fix the failures before finishing:\n${out}`);
process.exit(2);
