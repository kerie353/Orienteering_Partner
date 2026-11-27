export type XY = [number, number];
export type Mode = 'ordered' | 'score';
export type Role = 'start' | 'control' | 'finish';
export type Marker = { id: string; role: Role; xy: XY; code?: string; clue?: string; proof?: number; detected?: boolean };
export type Edge = { id: string; a: string; b: string; line: XY[] };
export type Anchor = { xy: XY; latitude: number; longitude: number; accuracy: number };
export type Course = {
  id: string; version: number; name: string; mode: Mode; source: number | null; imageUri?: string;
  width: number; height: number; printedKm?: number; markers: Marker[]; edges: Edge[];
  anchors: Anchor[]; finishLeg?: number;
};
export type Method = 'manual' | 'simulated';
export type Punch = { markerId: string; elapsed: number; method: Method };
export type Session = {
  id: string; course: Course; started: number; ended?: number; status: 'running' | 'finished' | 'stopped';
  punches: Punch[]; simulated: boolean; track?: XY[];
};

export const distance = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const controls = (course: Course) => course.markers.filter((marker) => marker.role === 'control');
export const remaining = (session: Session) => controls(session.course)
  .filter((marker) => !session.punches.some((punch) => punch.markerId === marker.id));
export const clock = (ms: number) => {
  const seconds = Math.floor(Math.max(0, ms) / 1000);
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((value) => String(value).padStart(2, '0')).join(':');
};

export function validate(course: Course) {
  return course.markers.filter((m) => m.role === 'start').length === 1 &&
    course.markers.filter((m) => m.role === 'finish').length === 1 &&
    controls(course).length > 0 && new Set(course.markers.map((m) => m.id)).size === course.markers.length;
}

export function punch(session: Session, id: string, now: number): [Session, string] {
  if (session.status !== 'running') return [session, '这次训练已经结束'];
  const marker = session.course.markers.find((point) => point.id === id);
  if (!marker || marker.role === 'start') return [session, '请选择控制点或终点'];
  if (session.punches.some((item) => item.markerId === id)) return [session, '已记录此点'];
  const todo = remaining(session);
  if (marker.role === 'finish' && todo.length) return [session, `还有 ${todo.length} 个点未到访`];
  if (marker.role === 'control' && session.course.mode === 'ordered' && todo[0]?.id !== id) {
    return [session, `请先前往点标 ${todo[0]?.code ?? '—'}`];
  }
  const elapsed = Math.max(0, now - session.started, session.punches.at(-1)?.elapsed ?? 0);
  const result: Session = { ...session, punches: [...session.punches, {
    markerId: id, elapsed, method: session.simulated ? 'simulated' : 'manual',
  }] };
  if (marker.role === 'finish') {
    result.status = 'finished';
    result.ended = session.started + elapsed;
  }
  return [result, marker.role === 'finish' ? '训练完成' : `已到访 ${marker.code}`];
}

export function canCertifyOneMeter(distanceMeters: number, validatedError: number | null): boolean {
  return Number.isFinite(distanceMeters) && distanceMeters >= 0 &&
    validatedError !== null && Number.isFinite(validatedError) && validatedError >= 0 &&
    distanceMeters + validatedError <= 1;
}
