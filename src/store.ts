import { Course, Session } from './model';
import * as storage from './storage';

export type State = { courses: Course[]; active: Session | null; results: Session[]; recognitionUrl: string };
export const emptyState: State = { courses: [], active: null, results: [], recognitionUrl: '' };
const storageKey = 'changan-training-v1';
export async function read(): Promise<State> {
  const serialized = await storage.get(storageKey);
  return serialized ? { ...emptyState, ...JSON.parse(serialized) } : emptyState;
}
export async function write(state: State): Promise<void> {
  await storage.set(storageKey, JSON.stringify(state));
}
