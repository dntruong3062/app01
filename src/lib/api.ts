import type { MeetPulseAPI } from '../../shared/api';

/** Typed bridge to the main process (see electron/preload.ts). */
export const api: MeetPulseAPI = window.meetpulse;

/** Strips Electron's "Error invoking remote method" wrapper so users see the real message. */
export function errorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  return raw
    .replace(/^Error invoking remote method '[^']+':\s*/, '')
    .replace(/^(Uncaught )?Error:\s*/, '')
    .trim();
}
