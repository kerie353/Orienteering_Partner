import { UndirectedGraph } from 'graphology';
import { dijkstra } from 'graphology-shortest-path';
import { Course, distance, XY } from './model';

export function makeRouter(course: Course) {
  const graph = new UndirectedGraph<{ xy: XY }, { metersOrPixels: number; a: string; line: XY[] }>();
  for (const edge of course.edges) {
    if (edge.a === edge.b || edge.line.length < 2) continue;
    const weight = edge.line.slice(1).reduce((sum, point, index) => sum + distance(edge.line[index], point), 0);
    if (weight <= 0) continue;
    graph.mergeNode(edge.a, { xy: edge.line[0] });
    graph.mergeNode(edge.b, { xy: edge.line[edge.line.length - 1] });
    if (!graph.hasEdge(edge.a, edge.b)) {
      graph.addUndirectedEdge(edge.a, edge.b, { metersOrPixels: weight, a: edge.a, line: edge.line });
    }
  }
  return (from: string, to: string) => {
    if (!graph.hasNode(from) || !graph.hasNode(to)) return null;
    const path = dijkstra.bidirectional(graph, from, to, 'metersOrPixels');
    if (!path) return null;
    const line: XY[] = [];
    let cost = 0;
    for (let index = 1; index < path.length; index++) {
      const edge = graph.getEdgeAttributes(path[index - 1], path[index]);
      const shape = edge.a === path[index - 1] ? edge.line : [...edge.line].reverse();
      line.push(...(line.length ? shape.slice(1) : shape));
      cost += edge.metersOrPixels;
    }
    return { line, cost };
  };
}

type Route = ReturnType<ReturnType<typeof makeRouter>>;

export function recommend(from: string, targets: string[], finish: string, route: (a: string, b: string) => Route) {
  const count = targets.length;
  if (count === 0) return { order: [], complete: Boolean(route(from, finish)) };
  const cost = (a: string, b: string) => route(a, b)?.cost ?? Infinity;
  const starts = targets.map((target) => cost(from, target));
  const ends = targets.map((target) => cost(target, finish));
  const between = targets.map((a) => targets.map((b) => cost(a, b)));
  if (count > 16) {
    const pending = new Set(targets);
    const order = [];
    let current = from;
    while (pending.size) {
      const next = [...pending].sort((a, b) => cost(current, a) - cost(current, b))[0];
      if (!Number.isFinite(cost(current, next))) break;
      order.push(next);
      pending.delete(next);
      current = next;
    }
    return { order, complete: !pending.size && Number.isFinite(cost(current, finish)) };
  }
  const memo = new Float64Array((1 << count) * count).fill(-1);
  const nextStep = new Int8Array(memo.length).fill(-1);
  function bestAfter(at: number, remaining: number): number {
    if (!remaining) return ends[at];
    const slot = remaining * count + at;
    if (memo[slot] >= 0) return memo[slot];
    let best = Infinity;
    for (let next = 0; next < count; next++) {
      if (!(remaining & (1 << next)) || !Number.isFinite(between[at][next])) continue;
      const value = between[at][next] + bestAfter(next, remaining ^ (1 << next));
      if (value < best) {
        best = value;
        nextStep[slot] = next;
      }
    }
    memo[slot] = best;
    return best;
  }
  let mask = (1 << count) - 1;
  let first = -1;
  let best = Infinity;
  for (let at = 0; at < count; at++) {
    if (!Number.isFinite(starts[at])) continue;
    const value = starts[at] + bestAfter(at, mask ^ (1 << at));
    if (value < best) {
      best = value;
      first = at;
    }
  }
  if (first < 0) return { order: [], complete: false };
  const order: string[] = [];
  for (let at = first; at >= 0 && mask; at = nextStep[mask * count + at]) {
    order.push(targets[at]);
    mask ^= 1 << at;
    if (!mask) break;
  }
  return { order, complete: !mask };
}

/** Locate the next bend along an already selected route in display-map coordinates. */
export function nextTurn(line: XY[], origin: XY) {
  let segment = -1;
  let leastOffset = Infinity;
  for (let index = 1; index < line.length; index++) {
    const [a, b] = [line[index - 1], line[index]];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const squared = dx * dx + dy * dy;
    if (!squared) continue;
    const fraction = Math.max(0, Math.min(1, ((origin[0] - a[0]) * dx + (origin[1] - a[1]) * dy) / squared));
    const offset = distance(origin, [a[0] + fraction * dx, a[1] + fraction * dy]);
    if (offset < leastOffset) {
      leastOffset = offset;
      segment = index;
    }
  }
  if (segment < 0 || leastOffset > 45) return null;
  for (let index = segment; index + 1 < line.length; index++) {
    const [a, b, c] = [line[index - 1], line[index], line[index + 1]];
    const ax = b[0] - a[0], ay = b[1] - a[1], bx = c[0] - b[0], by = c[1] - b[1];
    const angle = Math.atan2(ax * by - ay * bx, ax * bx + ay * by);
    if (Math.abs(angle) > Math.PI / 5) return { xy: b, direction: angle > 0 ? '右转' : '左转' };
  }
  return { xy: line[line.length - 1], direction: '沿路线前行' };
}
