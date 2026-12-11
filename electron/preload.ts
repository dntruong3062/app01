// Preload bridge. Runs sandboxed with contextIsolation; exposes a narrow, typed API on window.meetpulse.

import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { EVENTS, IPC } from '../shared/ipc';
import type { MeetPulseAPI, Unsubscribe } from '../shared/api';
import type {
  ActionItem,
  ActionItemWithMeeting,
  AppInfo,
  AppNotice,
  AppSettings,
  Bookmark,
  ConnectionTestResult,
  FinalizeResult,
  FocusAlert,
  FocusStatus,
  LiveSession,
  Meeting,
  MeetingSummary,
  NavigateTarget,
  SaveFileResult,
} from '../shared/types';

function invoke<T>(channel: string, ...args: unknown[]): Promise<T> {
  return ipcRenderer.invoke(channel, ...args) as Promise<T>;
}

function subscribe<T>(channel: string, callback: (payload: T) => void): Unsubscribe {
  const listener = (_event: IpcRendererEvent, payload: T) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

const api: MeetPulseAPI = {
  settings: {
    get: () => invoke<AppSettings>(IPC.settingsGet),
    save: (patch) => invoke<AppSettings>(IPC.settingsSave, patch),
    resetRules: () => invoke<AppSettings>(IPC.settingsResetRules),
    testConnection: (input) => invoke<ConnectionTestResult>(IPC.settingsTestConnection, input),
  },
  meeting: {
    start: (input) => invoke<LiveSession>(IPC.meetingStart, input),
    getSession: () => invoke<LiveSession | null>(IPC.meetingGetSession),
    sendChunk: (payload) => invoke<void>(IPC.meetingSendChunk, payload),
    appendRecording: (sessionId, data) => invoke<void>(IPC.meetingAppendRecording, sessionId, data),
    addBookmark: (note) => invoke<Bookmark | null>(IPC.meetingAddBookmark, note),
    removeBookmark: (bookmarkId) => invoke<void>(IPC.meetingRemoveBookmark, bookmarkId),
    updateSegment: (segmentId, patch) => invoke<void>(IPC.meetingUpdateSegment, segmentId, patch),
    finalize: () => invoke<FinalizeResult>(IPC.meetingFinalize),
    cancel: () => invoke<void>(IPC.meetingCancel),
    requestStop: () => invoke<void>(IPC.meetingRequestStop),
    simulateDistraction: () => invoke<void>(IPC.meetingSimulateDistraction),
    simulateMention: () => invoke<void>(IPC.meetingSimulateMention),
    onSession: (callback) => subscribe<LiveSession | null>(EVENTS.session, callback),
    onStopRequested: (callback) => subscribe<void>(EVENTS.stopRequested, () => callback()),
  },
  focus: {
    getStatus: () => invoke<FocusStatus>(IPC.focusGetStatus),
    onStatus: (callback) => subscribe<FocusStatus>(EVENTS.focusStatus, callback),
    onAlert: (callback) => subscribe<FocusAlert>(EVENTS.focusAlert, callback),
  },
  meetings: {
    list: () => invoke<MeetingSummary[]>(IPC.meetingsList),
    get: (id) => invoke<Meeting | null>(IPC.meetingsGet, id),
    update: (id, patch) => invoke<Meeting>(IPC.meetingsUpdate, id, patch),
    updateSegment: (id, segmentId, patch) => invoke<Meeting>(IPC.meetingsUpdateSegment, id, segmentId, patch),
    remove: (id) => invoke<void>(IPC.meetingsRemove, id),
    regenerateReport: (id) => invoke<Meeting>(IPC.meetingsRegenerateReport, id),
    readRecording: (id) => invoke<Uint8Array | null>(IPC.meetingsReadRecording, id),
    showRecording: (id) => invoke<void>(IPC.meetingsShowRecording, id),
    onChanged: (callback) => subscribe<void>(EVENTS.meetingsChanged, () => callback()),
  },
  actionItems: {
    listAll: () => invoke<ActionItemWithMeeting[]>(IPC.actionItemsListAll),
    update: (meetingId, itemId, patch) => invoke<ActionItem>(IPC.actionItemsUpdate, meetingId, itemId, patch),
    add: (meetingId, item) => invoke<ActionItem>(IPC.actionItemsAdd, meetingId, item),
    remove: (meetingId, itemId) => invoke<void>(IPC.actionItemsRemove, meetingId, itemId),
  },
  files: {
    saveText: (input) => invoke<SaveFileResult>(IPC.filesSaveText, input),
    showInFolder: (filePath) => invoke<void>(IPC.filesShowInFolder, filePath),
  },
  widget: {
    setVisible: (visible) => invoke<boolean>(IPC.widgetSetVisible, visible),
    isVisible: () => invoke<boolean>(IPC.widgetIsVisible),
    onVisibility: (callback) => subscribe<boolean>(EVENTS.widgetVisibility, callback),
  },
  app: {
    getInfo: () => invoke<AppInfo>(IPC.appGetInfo),
    showMainWindow: () => invoke<void>(IPC.appShowMain),
    openDataFolder: () => invoke<void>(IPC.appOpenDataFolder),
    ensureMediaAccess: () => invoke<boolean>(IPC.appEnsureMediaAccess),
    onNotice: (callback) => subscribe<AppNotice>(EVENTS.notice, callback),
    onNavigate: (callback) => subscribe<NavigateTarget>(EVENTS.navigate, callback),
  },
};

contextBridge.exposeInMainWorld('meetpulse', api);
