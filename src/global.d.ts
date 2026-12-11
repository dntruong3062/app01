import type { MeetPulseAPI } from '../shared/api';

declare global {
  interface Window {
    /** Exposed by electron/preload.ts through contextBridge. Undefined outside Electron. */
    meetpulse: MeetPulseAPI;
  }
}

export {};
