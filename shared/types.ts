// Data model shared by the Electron main process, the preload bridge and the React renderer.

export type AudioSourceMode = 'mic' | 'system' | 'both';
export type Priority = 'High' | 'Medium' | 'Low';

/** Overall focus light shown in the UI: green, yellow, red, or grey when no meeting is running. */
export type FocusLevel = 'FOCUSED' | 'SUSPECT' | 'OFF_TASK' | 'IDLE';

/** Classification of the foreground window for the current meeting. */
export type WindowCategory = 'RELEVANT' | 'OFF_TASK' | 'PENDING' | 'UNKNOWN';

export type ClassificationSource =
  | 'self'
  | 'system'
  | 'whitelist'
  | 'blacklist'
  | 'ai'
  | 'ai-cache'
  | 'heuristic'
  | 'simulated'
  | 'none';

export interface AppSettings {
  apiKey: string;
  model: string;
  mockMode: boolean;
  chunkSeconds: number;
  offTaskThresholdSec: number;
  aiClassification: boolean;
  notificationsEnabled: boolean;
  nameMentionAlerts: boolean;
  autoShowWidget: boolean;
  defaultUserName: string;
  defaultAudioSource: AudioSourceMode;
  whitelist: string[];
  blacklist: string[];
  meetingApps: string[];
}

export interface TranscriptSegment {
  id: string;
  /** Seconds from the start of the meeting. */
  offsetSec: number;
  text: string;
  bookmarked: boolean;
  edited: boolean;
  chunkIndex: number;
}

export interface Bookmark {
  id: string;
  offsetSec: number;
  note: string;
  createdAt: string;
}

export interface FocusEvent {
  id: string;
  startedAt: string;
  startOffsetSec: number;
  endOffsetSec: number;
  durationSec: number;
  processName: string;
  windowTitle: string;
  reason: string;
  source: ClassificationSource;
}

export interface NameMention {
  id: string;
  offsetSec: number;
  text: string;
  matchedName: string;
  createdAt: string;
  /** True when the user was away from the meeting and an urgent notification was fired. */
  alerted: boolean;
}

export interface ActionItem {
  id: string;
  task: string;
  assignee: string;
  deadline: string;
  priority: Priority;
  /** Transcript position the task was mentioned at, formatted MM:SS. */
  timestamp: string;
  completed: boolean;
}

export type ActionItemInput = Omit<ActionItem, 'id'>;
export type ActionItemPatch = Partial<ActionItemInput>;

export interface MeetingReport {
  summary: string;
  keyPoints: string[];
  decisions: string[];
  openQuestions: string[];
  actionItems: ActionItem[];
  generatedAt: string;
  model: string;
  mock: boolean;
}

export interface FocusStats {
  /** 0-100 */
  score: number;
  trackedSec: number;
  distractionSec: number;
  distractionCount: number;
  mentionCount: number;
  missedMentionCount: number;
}

export interface Meeting {
  id: string;
  title: string;
  userName: string;
  audioSource: AudioSourceMode;
  startedAt: string;
  endedAt: string;
  durationSec: number;
  transcript: TranscriptSegment[];
  bookmarks: Bookmark[];
  focusEvents: FocusEvent[];
  nameMentions: NameMention[];
  focusStats: FocusStats;
  report: MeetingReport | null;
  reportError: string | null;
  /** File name inside the recordings folder, or null when no audio was captured. */
  recordingFile: string | null;
  mock: boolean;
  recovered: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface MeetingSummary {
  id: string;
  title: string;
  startedAt: string;
  durationSec: number;
  focusScore: number;
  distractionCount: number;
  segmentCount: number;
  bookmarkCount: number;
  actionItemCount: number;
  openActionItemCount: number;
  hasReport: boolean;
  reportError: string | null;
  summary: string;
  mock: boolean;
  recovered: boolean;
}

export interface ActionItemWithMeeting extends ActionItem {
  meetingId: string;
  meetingTitle: string;
  meetingStartedAt: string;
}

export interface MeetingPatch {
  title?: string;
  report?: Pick<MeetingReport, 'summary' | 'keyPoints' | 'decisions' | 'openQuestions'>;
}

export interface SegmentPatch {
  text?: string;
  bookmarked?: boolean;
}

export type SessionStatus = 'recording' | 'finalizing' | 'summarizing';

export interface LiveSession {
  id: string;
  title: string;
  userName: string;
  audioSource: AudioSourceMode;
  startedAt: string;
  status: SessionStatus;
  chunkSeconds: number;
  mock: boolean;
  transcript: TranscriptSegment[];
  bookmarks: Bookmark[];
  nameMentions: NameMention[];
  focusEvents: FocusEvent[];
  pendingChunks: number;
  processedChunks: number;
  lastError: string | null;
}

export interface StartMeetingInput {
  title: string;
  userName: string;
  audioSource: AudioSourceMode;
}

export interface AudioChunkPayload {
  sessionId: string;
  chunkIndex: number;
  /** Seconds from the start of the meeting at which this chunk begins. */
  startSec: number;
  durationSec: number;
  mimeType: string;
  data: Uint8Array | null;
  /** True when the chunk contains no audible signal and should not be sent to the AI. */
  silent: boolean;
}

export interface FocusStatus {
  active: boolean;
  level: FocusLevel;
  category: WindowCategory;
  source: ClassificationSource;
  processName: string;
  windowTitle: string;
  reason: string;
  offTaskSec: number;
  thresholdSec: number;
  isMeetingWindow: boolean;
  alerting: boolean;
  simulated: boolean;
  platformSupported: boolean;
  updatedAt: number;
}

export interface FocusAlert {
  id: string;
  kind: 'off-task' | 'name-mention';
  title: string;
  message: string;
  at: number;
}

export interface AppNotice {
  id: string;
  kind: 'info' | 'success' | 'warning' | 'error';
  title: string;
  message: string;
}

export interface ConnectionTestResult {
  ok: boolean;
  message: string;
  latencyMs: number;
}

export interface SaveTextInput {
  defaultName: string;
  content: string;
  filters: { name: string; extensions: string[] }[];
}

export interface SaveFileResult {
  saved: boolean;
  filePath: string | null;
}

export interface AppInfo {
  version: string;
  platform: string;
  electronVersion: string;
  userDataPath: string;
  recordingsPath: string;
  databasePath: string;
}

export interface FinalizeResult {
  meetingId: string;
}

export type AppTab = 'live' | 'history' | 'actions' | 'settings';

export interface NavigateTarget {
  tab: AppTab;
  meetingId?: string;
}
