import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { audioFilterArgs, cleanAudioFilter, go2rtcAudioFilter } from '../lib/audio-filter.js';

test('filtro audio: valori ammessi e argomenti ffmpeg', () => {
  assert.equal(cleanAudioFilter('strong'), 'strong');
  assert.equal(cleanAudioFilter('x'), 'off');
  assert.equal(cleanAudioFilter(undefined), 'off');
  assert.deepEqual(audioFilterArgs({}), []);
  assert.deepEqual(audioFilterArgs({ audioFilter: 'off' }), []);
  for (const l of ['light', 'strong']) {
    const a = audioFilterArgs({ audioFilter: l });
    assert.equal(a[0], '-af');
    assert.match(a[1], /afftdn/);
  }
});

test('filtro audio: parametro go2rtc per il video in diretta', () => {
  assert.equal(go2rtcAudioFilter({}), '');
  const p = go2rtcAudioFilter({ audioFilter: 'light' });
  assert.match(p, /^#raw=-af .*afftdn/);
  assert.ok(!p.includes('#', 1)); // un solo parametro: non rompe l'URL del flusso
});

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const rms = (src, af) => {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-f', 'lavfi', '-i', src, '-af', `${af},astats=metadata=1:reset=0`, '-f', 'null', '-'], { encoding: 'utf8' });
  const m = [...r.stderr.matchAll(/RMS level dB: (-?[\d.]+)/g)].pop();
  return m ? Number(m[1]) : NaN;
};

test('filtro audio: il fruscio costante si abbassa', { skip: !hasFfmpeg }, () => {
  const hiss = 'anoisesrc=d=4:c=white:a=0.005:seed=1'; // fruscio a circa -50 dB
  const raw = rms(hiss, 'anull');
  for (const l of ['light', 'strong']) {
    const out = rms(hiss, audioFilterArgs({ audioFilter: l })[1]);
    assert.ok(out < raw - 3, `${l}: ${out} dB contro ${raw} dB`);
  }
});

test('filtro audio: un suono di voce sopra il fruscio resta', { skip: !hasFfmpeg }, () => {
  const mix = 'aevalsrc=0.2*sin(2*PI*400*t)+0.005*(random(0)*2-1):d=4:s=44100';
  const raw = rms(mix, 'anull');
  for (const l of ['light', 'strong']) {
    const out = rms(mix, audioFilterArgs({ audioFilter: l })[1]);
    assert.ok(out > raw - 3, `${l}: ${out} dB contro ${raw} dB`);
  }
});
