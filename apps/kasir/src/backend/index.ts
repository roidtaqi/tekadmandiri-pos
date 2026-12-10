import { createDemoBackend } from './demo';
import { createTauriBackend, isTauri } from './tauri';
import type { KasirBackend } from './types';

export function createBackend(): KasirBackend {
  return isTauri() ? createTauriBackend() : createDemoBackend();
}

export type * from './types';
