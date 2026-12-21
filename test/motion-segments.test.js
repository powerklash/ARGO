import test from 'node:test';
import assert from 'node:assert/strict';
import { motionSegments } from '../public/motion-segments.js';

const box = [['person', 0.1, 0.1, 0.2, 0.2]];

test('consecutive frames with boxes form one segment, a pause splits it', () => {
  const frames = [[1, box], [1.5, box], [2, box], [2.5, []], [3, []], [10, box], [10.5, box]];
  const s = motionSegments(frames, { gap: 1, pad: 0 });
  assert.deepEqual(s, [{ from: 1, to: 2 }, { from: 10, to: 10.5 }]);
});

test('a single frame gets a visible width and stays inside the video', () => {
  assert.deepEqual(motionSegments([[0.1, box]], { pad: 0.25, duration: 5 }), [{ from: 0, to: 0.35 }]);
  assert.deepEqual(motionSegments([[4.9, box]], { pad: 0.25, duration: 5 }), [{ from: 4.65, to: 5 }]);
});

test('padding does not leave overlapping segments', () => {
  const s = motionSegments([[1, box], [2.4, box]], { gap: 1, pad: 0.5 });
  assert.deepEqual(s, [{ from: 0.5, to: 1.5 }, { from: 1.9, to: 2.9 }]);
  const t2 = motionSegments([[1, box], [2.2, box]], { gap: 1, pad: 0.7 });
  assert.equal(t2.length, 1);
});

test('empty or missing data gives no segments', () => {
  assert.deepEqual(motionSegments(null), []);
  assert.deepEqual(motionSegments([[1, []]]), []);
});
