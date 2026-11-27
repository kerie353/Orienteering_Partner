import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canCertifyOneMeter, Course, punch, remaining, Session } from './model';
import { makeRouter, nextTurn, recommend } from './routing';
import { calibration } from './location';

const layout: Course = {
  id: 'sample', version: 1, name: 'Fixture', width: 100, height: 100, source: null,
  mode: 'ordered', anchors: [],
  markers: [
    { id: 's', role: 'start', xy: [0, 0] },
    { id: 'a', role: 'control', xy: [2, 0], code: '33' },
    { id: 'b', role: 'control', xy: [3, 0], code: '34' },
    { id: 'f', role: 'finish', xy: [4, 0] },
  ],
  edges: [
    { id: 's-a', a: 's', b: 'a', line: [[0, 0], [2, 0]] },
    { id: 'a-b', a: 'a', b: 'b', line: [[2, 0], [3, 0]] },
    { id: 'b-f', a: 'b', b: 'f', line: [[3, 0], [4, 0]] },
  ],
};
const start = (mode: Course['mode']): Session => ({ id: 's1', course: { ...layout, mode },
  status: 'running', simulated: false, punches: [], started: 1000 });
test('ordered strict order, early finish and duplicate', () => {
  const session = start('ordered');
  assert.equal(punch(session, 'b', 1200)[0], session);
  assert.equal(punch(session, 'f', 1200)[0], session);
  const [a] = punch(session, 'a', 1300);
  assert.equal(punch(a, 'a', 1500)[0], a);
  const [b] = punch(a, 'b', 1800);
  const [f] = punch(b, 'f', 2100);
  assert.equal(f.status, 'finished');
  assert.deepEqual(f.punches.map((m) => m.elapsed), [300, 800, 1100]);
});
test('score can start with any unvisited control and recover after serialization', () => {
  const [b] = punch(start('score'), 'b', 1100);
  const restored: Session = JSON.parse(JSON.stringify(b));
  assert.deepEqual(remaining(restored).map((m) => m.id), ['a']);
  const [a] = punch(restored, 'a', 1400);
  assert.equal(punch(a, 'f', 1500)[0].status, 'finished');
});
test('routes resolve through the road graph, optimize remaining points, and reject missing edges', () => {
  const route = makeRouter(layout);
  assert.deepEqual(route('f', 's')?.line, [[4, 0], [3, 0], [2, 0], [0, 0]]);
  assert.deepEqual(recommend('s', ['b', 'a'], 'f', route), { order: ['a', 'b'], complete: true });
  assert.deepEqual(recommend('s', ['a', 'missing'], 'f', route), { order: [], complete: false });
});
test('strict arrival requires a verified error and rejects an ambiguous boundary', () => {
  assert.equal(canCertifyOneMeter(0.3, null), false);
  assert.equal(canCertifyOneMeter(0.9, 0.2), false);
  assert.equal(canCertifyOneMeter(0.5, 0.5), true);
});
test('calibration recovers control coordinates and rejects collinear locations', () => {
  const anchors = [
    { xy: [0, 0] as [number, number], latitude: 34, longitude: 108, accuracy: 4 },
    { xy: [10, 0] as [number, number], latitude: 34, longitude: 108.001, accuracy: 4 },
    { xy: [0, 10] as [number, number], latitude: 34.001, longitude: 108, accuracy: 4 },
  ];
  const value = calibration(anchors);
  assert.ok(value);
  assert.deepEqual(value.project(anchors[2]).map(Math.round), [0, 10]);
  assert.equal(calibration([anchors[0], anchors[0], anchors[2]]), null);
});

test('route instructions use turns on the recorded route', () => {
  assert.deepEqual(nextTurn([[0, 0], [20, 0], [20, 20]], [4, 1]), { xy: [20, 0], direction: '右转' });
  assert.equal(nextTurn([[0, 0], [20, 0]], [0, 100]), null);
});
