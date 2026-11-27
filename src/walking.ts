import { useEffect, useRef, useState } from 'react';
import type { Fix } from './location';
import { validServiceUrl } from './serviceUrl';

export type Geo = { latitude: number; longitude: number };
type Step = { instruction: string; distance: number; points: Geo[] };
export type Walk = { provider: 'amap' | 'osm'; target: string; distance: number; duration: number; steps: Step[]; roadOffset?: number; order?: string[]; overview?: Geo[]; totalDistance?: number };
type Target = Geo & { id: string };

export function meters(a: Geo, b: Geo) {
  return Math.hypot((a.latitude - b.latitude) * 111320,
    (a.longitude - b.longitude) * 111320 * Math.cos(a.latitude * Math.PI / 180));
}

export function walkProgress(walk: Walk, fix?: Geo) {
  if (!fix) return { instruction: walk.steps[0]?.instruction, offset: 0, remaining: walk.distance };
  let closest = Infinity;
  let stepAt = 0;
  let fromStart = 0;
  let total = 0;
  for (const [index, step] of walk.steps.entries()) {
    for (let i = 1; i < step.points.length; i++) {
      const a = step.points[i - 1], b = step.points[i];
      const dx = (b.longitude - a.longitude) * Math.cos(a.latitude * Math.PI / 180);
      const dy = b.latitude - a.latitude;
      const squared = dx * dx + dy * dy;
      if (!squared) continue;
      const u = (fix.longitude - a.longitude) * Math.cos(a.latitude * Math.PI / 180);
      const v = fix.latitude - a.latitude;
      const t = Math.max(0, Math.min(1, (u * dx + v * dy) / squared));
      const offset = Math.hypot(u - t * dx, v - t * dy) * 111320;
      const length = Math.sqrt(squared) * 111320;
      if (offset < closest) {
        closest = offset;
        stepAt = index;
        fromStart = total + t * length;
      }
      total += length;
    }
  }
  return { instruction: walk.steps[stepAt]?.instruction, offset: closest,
    remaining: total > 0 ? walk.distance * Math.max(0, 1 - fromStart / total) : walk.distance };
}

export function shortlist(origin: Geo, destinations: Target[]) {
  return [...destinations].sort((a, b) => meters(origin, a) - meters(origin, b)).slice(0, 3);
}

type WalkState = { key: string; walk?: Walk; error?: string; loading: boolean };
export function useWalking(url: string, routeKey: string, start?: Geo, destinations: Target[] = [], fix?: Fix, tour?: Target[]) {
  const key = url && validServiceUrl(url) && start && destinations.length ? url + '|' + routeKey : '';
  const requestOrigin = fix ?? start;
  const last = useRef<{ key: string; origin: Geo; time: number } | null>(null);
  const inflight = useRef<AbortController | undefined>(undefined);
  const [state, setState] = useState<WalkState>({ key: '', loading: false });
  const walk = state.key === key ? state.walk : undefined;
  const offset = walk && fix ? walkProgress(walk, fix).offset : 0;
  useEffect(() => () => inflight.current?.abort(), []);
  useEffect(() => {
    if (!key || !requestOrigin) {
      inflight.current?.abort();
      last.current = null;
      return;
    }
    const previous = last.current;
    if (previous?.key === key) {
      if (!fix || Date.now() - previous.time < 12000 || meters(fix, previous.origin) < 15) return;
      if (walk && offset <= Math.max(25, 1.5 * fix.accuracy)) return;
    }
    inflight.current?.abort();
    const controller = new AbortController();
    inflight.current = controller;
    last.current = { key, origin: requestOrigin, time: Date.now() };
    setState({ key, loading: true, walk });
    const timeout = setTimeout(() => controller.abort(), 18000);
    void (async () => {
      try {
        const reply = await fetch(url.replace(/\/$/, '') + '/walk', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ origin: requestOrigin, destinations: shortlist(requestOrigin, destinations), tour }),
          signal: controller.signal,
        });
        const payload = await reply.json();
        if (inflight.current !== controller) return;
        if (!reply.ok) throw new Error(payload.error || '自动路线暂不可用');
        const valid = ['amap', 'osm'].includes(payload.provider) && destinations.some((p) => p.id === payload.target) &&
          Number.isFinite(payload.distance) && Number.isFinite(payload.duration) &&
          Array.isArray(payload.steps) && payload.steps.length && payload.steps.every((step: Step) =>
            typeof step.instruction === 'string' && Array.isArray(step.points) && step.points.length > 1 &&
            step.points.every((p) => Number.isFinite(p.latitude) && Number.isFinite(p.longitude)));
        if (!valid) throw new Error('导航服务返回的路线不完整');
        if (!Array.isArray(payload.overview) || !payload.overview.every((p: Geo) =>
          Number.isFinite(p?.latitude) && Number.isFinite(p?.longitude)) || !Array.isArray(payload.order)) {
          delete payload.overview; delete payload.order; delete payload.totalDistance;
        }
        setState({ key, loading: false, walk: payload });
      } catch (error) {
        if (inflight.current !== controller) return;
        const message = controller.signal.aborted || error instanceof TypeError ? '无法连接步行导航服务' :
          (error instanceof Error ? error.message : '自动路线暂不可用');
        setState({ key, loading: false, walk, error: message });
      } finally {
        clearTimeout(timeout);
      }
    })();
  }, [key, fix, offset, walk]);
  return state.key === key ? state : { key, loading: Boolean(key) };
}
