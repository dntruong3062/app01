// Contract of the API that preload exposes on `window.meetpulse` through contextBridge.

import type {
  ActionItem,
  ActionItemInput,
  ActionItemPatch,
  ActionItemWithMeeting,
  AppInfo,
  AppNotice,
  AppSettings,
  AudioChunkPayload,
  Bookmark,
  ConnectionTestResult,
  FinalizeResult,
  FocusAlert,
  FocusStatus,
  LiveSession,
  Meeting,
  MeetingPatch,
  MeetingSummary,
  NavigateTarget,
  SaveFileResult,
  SaveTextInput,
  SegmentPatch,
  StartMeetingInput,
} from './types';

export type Unsubscribe = () => void;

export interface MeetPulseAPI {
  settings: {
    get(): Promise<AppSettings>;
    save(patch: Partial<AppSettings>): Promise<AppSettings>;
    resetRules(): Promise<AppSettings>;
    testConnection(input: { apiKey: string; model: string }): Promise<ConnectionTestResult>;
  };
  meeting: {
    start(input: StartMeetingInput): Promise<LiveSession>;
    getSession(): Promise<LiveSession | null>;
    sendChunk(payload: AudioChunkPayload): Promise<void>;
    appendRecording(sessionId: string, data: Uint8Array): Promise<void>;
    addBookmark(note: string): Promise<Bookmark | null>;
    removeBookmark(bookmarkId: string): Promise<void>;
    updateSegment(segmentId: string, patch: SegmentPatch): Promise<void>;
    finalize(): Promise<FinalizeResult>;
    cancel(): Promise<void>;
    requestStop(): Promise<void>;
    simulateDistraction(): Promise<void>;
    simulateMention(): Promise<void>;
    onSession(callback: (session: LiveSession | null) => void): Unsubscribe;
    onStopRequested(callback: () => void): Unsubscribe;
  };
  focus: {
    getStatus(): Promise<FocusStatus>;
    onStatus(callback: (status: FocusStatus) => void): Unsubscribe;
    onAlert(callback: (alert: FocusAlert) => void): Unsubscribe;
  };
  meetings: {
    list(): Promise<MeetingSummary[]>;
    get(id: string): Promise<Meeting | null>;
    update(id: string, patch: MeetingPatch): Promise<Meeting>;
    updateSegment(id: string, segmentId: string, patch: SegmentPatch): Promise<Meeting>;
    remove(id: string): Promise<void>;
    regenerateReport(id: string): Promise<Meeting>;
    readRecording(id: string): Promise<Uint8Array | null>;
    showRecording(id: string): Promise<void>;
    onChanged(callback: () => void): Unsubscribe;
  };
  actionItems: {
    listAll(): Promise<ActionItemWithMeeting[]>;
    update(meetingId: string, itemId: string, patch: ActionItemPatch): Promise<ActionItem>;
    add(meetingId: string, item: ActionItemInput): Promise<ActionItem>;
    remove(meetingId: string, itemId: string): Promise<void>;
  };
  files: {
    saveText(input: SaveTextInput): Promise<SaveFileResult>;
    showInFolder(filePath: string): Promise<void>;
  };
  widget: {
    setVisible(visible: boolean): Promise<boolean>;
    isVisible(): Promise<boolean>;
    onVisibility(callback: (visible: boolean) => void): Unsubscribe;
  };
  app: {
    getInfo(): Promise<AppInfo>;
    showMainWindow(): Promise<void>;
    openDataFolder(): Promise<void>;
    ensureMediaAccess(): Promise<boolean>;
    onNotice(callback: (notice: AppNotice) => void): Unsubscribe;
    onNavigate(callback: (target: NavigateTarget) => void): Unsubscribe;
  };
}
