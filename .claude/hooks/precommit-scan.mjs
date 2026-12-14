// PreToolUse hook (Bash): before a `git commit`, scan the lines about to be committed for things that must
// never reach the public repository: private IP addresses, the maintainer's personal name, tokens and private keys.
// Exit code 2 blocks the commit and shows the findings to Claude. Documentation addresses (192.0.2.x, 198.51.100.x,
// 203.0.113.x), loopback and 0.0.0.0 are fine.
import { spawnSync } from 'node:child_process';

let raw = '';
for await (const chunk of process.stdin) raw += chunk;

let input;
try { input = JSON.parse(raw); } catch { process.exit(0); }

const cmd = input?.tool_input?.command ?? '';
if (!/\bgit\b[^|;&\n]*\bcommit\b/.test(cmd)) process.exit(0);

// `git commit -a` / `--all` / `-am` also commits unstaged changes of tracked files.
const all = /\bcommit\b[^|;&\n]*(\s-[a-zA-Z]*a[a-zA-Z]*\b|\s--all\b)/.test(cmd);
const diff = spawnSync('git', ['diff', ...(all ? ['HEAD'] : ['--cached']), '--unified=0', '--no-color'], {
  encoding: 'utf8', cwd: input?.cwd || process.cwd(), maxBuffer: 64 * 1024 * 1024,
});
if (diff.status !== 0) process.exit(0);

const checks = [
  ['private IP address', /\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b/],
  ['personal name of the maintainer', /\bpaolo\b/i],
  ['GitHub token', /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b|\bgithub_pat_[A-Za-z0-9_]{30,}\b/],
  ['AWS access key', /\bAKIA[0-9A-Z]{16}\b/],
  ['private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['hard-coded secret', /\b(?:password|passwd|secret|api[_-]?key|token)\b["']?\s*[:=]\s*["'][^"'\s]{12,}["']/i],
];

const findings = [];
let file = '';
let skip = false;
for (const line of diff.stdout.split('\n')) {
  if (line.startsWith('+++ ')) {
    file = line.slice(6);
    // the scanner itself spells out the patterns
    skip = file === '.claude/hooks/precommit-scan.mjs';
    continue;
  }
  if (skip || !line.startsWith('+') || line.startsWith('+++')) continue;
  for (const [label, re] of checks) {
    if (re.test(line)) findings.push(`${file}: ${label}: ${line.slice(1).trim().slice(0, 100)}`);
  }
}

if (findings.length) {
  console.error('Commit blocked: the changes to be committed contain data that must not be public (see CLAUDE.md, "Never commit"):\n'
    + findings.slice(0, 20).join('\n')
    + '\nReplace them with neutral examples (192.0.2.10, example.local) or remove them, then commit again. If a finding is a false positive, tell the maintainer.');
  process.exit(2);
}
