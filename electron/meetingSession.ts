// Owns the live meeting: receives audio chunks from the renderer, transcribes them in order,
// tracks bookmarks and name mentions, autosaves a crash-recovery draft and, at the end,
// builds the AI report and stores the finished meeting in the local database.

import fs from 'node:fs';
import path from 'node:path';
import type {
  ActionItem,
  AppNotice,
  AppSettings,
  AudioChunkPayload,
  Bookmark,
  FinalizeResult,
  FocusEvent,
  FocusStats,
  LiveSession,
  Meeting,
  MeetingReport,
  NameMention,
  SegmentPatch,
  StartMeetingInput,
  TranscriptSegment,
} from '../shared/types';
import { computeFocusScore, createId, findMentionedName, formatClock, parseNames } from '../shared/text';
import type { LocalDatabase } from './database';
import type { FocusGuardian } from './focusGuardian';
import { friendlyError, type GeminiService, type RawReport, type TranscribedLine } from './gemini';
import { heuristicReport, mockMentionLine, mockTranscribe } from './mockAi';

interface InternalSession extends LiveSession {
  startedAtMs: number;
  recordingFile: string | null;
  processedUntilSec: number;
  linkedBookmarkIds: string[];
  lastActivityAt: string;
}

export interface SessionManagerDeps {
  db: LocalDatabase;
  gemini: GeminiService;
  guardian: FocusGuardian;
  recordingsDir: string;
  broadcastSession: (session: LiveSession | null) => void;
  notice: (notice: Omit<AppNotice, 'id'>) => void;
  onNameMention: (mention: NameMention, session: LiveSession) => void;
  onMeetingsChanged: () => void;
  onSessionStarted: (session: LiveSession) => void;
  onSessionEnded: () => void;
}

const QUEUE_DRAIN_TIMEOUT_MS = 180_000;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function toActionItems(raw: RawReport['actionItems']): ActionItem[] {
  return raw.map((item) => ({ ...item, id: createId(), completed: false }));
}

export function computeFocusStats(durationSec: number, events: FocusEvent[], mentions: NameMention[]): FocusStats {
  const distractionSec = Math.min(
    durationSec,
    events.reduce((sum, event) => sum + Math.max(0, event.durationSec), 0),
  );
  return {
    score: computeFocusScore(durationSec, distractionSec),
    trackedSec: durationSec,
    distractionSec,
    distractionCount: events.length,
    mentionCount: mentions.length,
    missedMentionCount: mentions.filter((mention) => mention.alerted).length,
  };
}

/** Builds a meeting report with Gemini, or with the offline extractor in Demo Mode / for empty transcripts. */
export async function createReport(
  gemini: GeminiService,
  settings: AppSettings,
  meeting: Pick<Meeting, 'title' | 'userName' | 'durationSec' | 'transcript' | 'bookmarks'>,
  useMock: boolean,
): Promise<MeetingReport> {
  const generatedAt = new Date().toISOString();
  const transcript = meeting.transcript.filter((seg) => seg.text.trim());

  if (useMock || transcript.length === 0) {
    const raw = heuristicReport({ ...meeting, transcript });
    return {
      summary: raw.summary,
      keyPoints: raw.keyPoints,
      decisions: raw.decisions,
      openQuestions: raw.openQuestions,
      actionItems: toActionItems(raw.actionItems),
      generatedAt,
      model: useMock ? 'Chế độ Demo (trích xuất theo quy tắc)' : 'Không cần AI (không có nội dung)',
      mock: useMock,
    };
  }

  const raw = await gemini.generateReport({
    apiKey: settings.apiKey,
    model: settings.model,
    title: meeting.title,
    userName: meeting.userName,
    durationSec: meeting.durationSec,
    transcript,
    bookmarks: meeting.bookmarks,
  });
  return {
    summary: raw.summary,
    keyPoints: raw.keyPoints,
    decisions: raw.decisions,
    openQuestions: raw.openQuestions,
    actionItems: toActionItems(raw.actionItems),
    generatedAt,
    model: settings.model,
    mock: false,
  };
}

export class MeetingSessionManager {
  private session: InternalSession | null = null;
  private queue: Promise<void> = Promise.resolve();
  private writeChain: Promise<void> = Promise.resolve();
  private lastErrorNoticeAt = 0;

  constructor(private readonly deps: SessionManagerDeps) {
    fs.mkdirSync(deps.recordingsDir, { recursive: true });
  }

  isActive(): boolean {
    return this.session !== null;
  }

  getSession(): LiveSession | null {
    return this.session ? this.toLive(this.session) : null;
  }

  private toLive(session: InternalSession): LiveSession {
    return {
      id: session.id,
      title: session.title,
      userName: session.userName,
      audioSource: session.audioSource,
      startedAt: session.startedAt,
      status: session.status,
      chunkSeconds: session.chunkSeconds,
      mock: session.mock,
      transcript: session.transcript.map((seg) => ({ ...seg })),
      bookmarks: session.bookmarks.map((b) => ({ ...b })),
      nameMentions: session.nameMentions.map((m) => ({ ...m })),
      focusEvents: this.deps.guardian.getEvents(),
      pendingChunks: session.pendingChunks,
      processedChunks: session.processedChunks,
      lastError: session.lastError,
    };
  }

  private publish(): void {
    const session = this.session;
    if (!session) {
      this.deps.broadcastSession(null);
      return;
    }
    session.lastActivityAt = new Date().toISOString();
    this.deps.db.saveDraft({ ...session, focusEvents: this.deps.guardian.getEvents() });
    this.deps.broadcastSession(this.toLive(session));
  }

  private elapsedSec(): number {
    return this.session ? (Date.now() - this.session.startedAtMs) / 1000 : 0;
  }

  start(input: StartMeetingInput): LiveSession {
    if (this.session) throw new Error('Đang có một cuộc họp diễn ra. Hãy kết thúc cuộc họp hiện tại trước.');
    const title = input.title.trim();
    if (!title) throw new Error('Vui lòng nhập tiêu đề / chủ đề cuộc họp.');
    const settings = this.deps.db.getSettings();
    if (!settings.mockMode && !settings.apiKey) {
      throw new Error('Chưa có Gemini API Key. Vào Cài đặt để nhập key hoặc bật Chế độ Demo để dùng thử.');
    }

    const now = Date.now();
    const session: InternalSession = {
      id: createId(),
      title,
      userName: input.userName.trim(),
      audioSource: input.audioSource,
      startedAt: new Date(now).toISOString(),
      startedAtMs: now,
      status: 'recording',
      chunkSeconds: settings.chunkSeconds,
      mock: settings.mockMode,
      transcript: [],
      bookmarks: [],
      nameMentions: [],
      focusEvents: [],
      pendingChunks: 0,
      processedChunks: 0,
      lastError: null,
      recordingFile: null,
      processedUntilSec: 0,
      linkedBookmarkIds: [],
      lastActivityAt: new Date(now).toISOString(),
    };
    this.session = session;
    this.queue = Promise.resolve();
    this.writeChain = Promise.resolve();
    this.deps.guardian.start(title, now);
    this.publish();
    const live = this.toLive(session);
    this.deps.onSessionStarted(live);
    return live;
  }

  enqueueChunk(payload: AudioChunkPayload, data: Buffer | null): void {
    const session = this.session;
    if (!session || session.id !== payload.sessionId) return;
    session.pendingChunks += 1;
    this.publish();
    this.queue = this.queue
      .then(() => this.processChunk(session, payload, data))
      .catch((error: unknown) => console.error('[session] chunk processing failed:', error));
  }

  private async transcribeWithRetry(
    session: InternalSession,
    payload: AudioChunkPayload,
    data: Buffer,
  ): Promise<TranscribedLine[]> {
    const settings = this.deps.db.getSettings();
    const previousText = session.transcript.at(-1)?.text ?? '';
    const run = () =>
      this.deps.gemini.transcribe({
        apiKey: settings.apiKey,
        model: settings.model,
        audio: data,
        mimeType: payload.mimeType,
        durationSec: payload.durationSec,
        topic: session.title,
        previousText: previousText.slice(-300),
      });
    try {
      return await run();
    } catch (firstError) {
      console.warn('[session] transcription failed, retrying once:', firstError);
      await delay(1500);
      return run();
    }
  }

  private async processChunk(session: InternalSession, payload: AudioChunkPayload, data: Buffer | null): Promise<void> {
    let lines: TranscribedLine[] = [];
    try {
      if (session.mock) {
        lines = mockTranscribe({
          topic: session.title,
          userName: session.userName,
          chunkIndex: payload.chunkIndex,
          durationSec: payload.durationSec,
        });
      } else if (!payload.silent && data && data.length > 0) {
        lines = await this.transcribeWithRetry(session, payload, data);
      }
    } catch (error) {
      const message = friendlyError(error);
      session.lastError = `Đoạn #${payload.chunkIndex + 1} [${formatClock(payload.startSec)}]: ${message}`;
      if (Date.now() - this.lastErrorNoticeAt > 30_000) {
        this.lastErrorNoticeAt = Date.now();
        this.deps.notice({ kind: 'error', title: 'Lỗi chép lời', message: session.lastError });
      }
    }

    if (this.session !== session) return;

    const newSegments: TranscriptSegment[] = lines.map((line) => ({
      id: createId(),
      offsetSec: round1(payload.startSec + line.start),
      text: line.text,
      bookmarked: false,
      edited: false,
      chunkIndex: payload.chunkIndex,
    }));
    session.transcript.push(...newSegments);
    session.transcript.sort((a, b) => a.offsetSec - b.offsetSec);
    session.processedUntilSec = Math.max(session.processedUntilSec, payload.startSec + payload.durationSec);
    session.pendingChunks = Math.max(0, session.pendingChunks - 1);
    session.processedChunks += 1;
    // A successful transcription means the connection works again; older errors were already shown as notices.
    if (newSegments.length > 0) session.lastError = null;

    this.linkBookmarks(session);
    this.checkMentions(session, newSegments);
    this.publish();
  }

  /** Marks the segment that was being spoken when a bookmark was pressed, once its chunk is transcribed. */
  private linkBookmarks(session: InternalSession): void {
    for (const bookmark of session.bookmarks) {
      if (session.linkedBookmarkIds.includes(bookmark.id)) continue;
      if (session.processedUntilSec < bookmark.offsetSec) continue;
      const before = session.transcript.filter((seg) => seg.offsetSec <= bookmark.offsetSec + 1);
      const target = before.at(-1) ?? session.transcript.find((seg) => seg.offsetSec >= bookmark.offsetSec);
      if (target) target.bookmarked = true;
      if (target || session.processedUntilSec >= bookmark.offsetSec + session.chunkSeconds) {
        session.linkedBookmarkIds.push(bookmark.id);
      }
    }
  }

  private checkMentions(session: InternalSession, segments: TranscriptSegment[]): void {
    const settings = this.deps.db.getSettings();
    const names = parseNames(session.userName);
    if (!names.length || !segments.length) return;
    let alertedThisChunk = false;
    for (const seg of segments) {
      const matchedName = findMentionedName(seg.text, names);
      if (!matchedName) continue;
      const away = settings.nameMentionAlerts && this.deps.guardian.isUserAway();
      const mention: NameMention = {
        id: createId(),
        offsetSec: seg.offsetSec,
        text: seg.text,
        matchedName,
        createdAt: new Date().toISOString(),
        alerted: away,
      };
      session.nameMentions.push(mention);
      if (away && !alertedThisChunk) {
        alertedThisChunk = true;
        this.deps.onNameMention(mention, this.toLive(session));
      }
    }
  }

  appendRecording(sessionId: string, data: Buffer): Promise<void> {
    const session = this.session;
    if (!session || session.id !== sessionId || data.length === 0) return Promise.resolve();
    if (!session.recordingFile) session.recordingFile = `${session.id}.webm`;
    const filePath = path.join(this.deps.recordingsDir, session.recordingFile);
    this.writeChain = this.writeChain
      .then(() => fs.promises.appendFile(filePath, data))
      .catch((error: unknown) => console.error('[session] could not append recording:', error));
    return this.writeChain;
  }

  addBookmark(note: string): Bookmark | null {
    const session = this.session;
    if (!session) return null;
    const bookmark: Bookmark = {
      id: createId(),
      offsetSec: round1(this.elapsedSec()),
      note: note.trim().slice(0, 500),
      createdAt: new Date().toISOString(),
    };
    session.bookmarks.push(bookmark);
    this.linkBookmarks(session);
    this.publish();
    return bookmark;
  }

  removeBookmark(bookmarkId: string): void {
    const session = this.session;
    if (!session) return;
    session.bookmarks = session.bookmarks.filter((b) => b.id !== bookmarkId);
    this.publish();
  }

  updateSegment(segmentId: string, patch: SegmentPatch): void {
    const session = this.session;
    if (!session) return;
    const segment = session.transcript.find((seg) => seg.id === segmentId);
    if (!segment) throw new Error('Không tìm thấy đoạn transcript cần sửa.');
    if (typeof patch.text === 'string') {
      const text = patch.text.trim();
      if (!text) throw new Error('Nội dung đoạn transcript không được để trống.');
      if (text !== segment.text) {
        segment.text = text;
        segment.edited = true;
      }
    }
    if (typeof patch.bookmarked === 'boolean') segment.bookmarked = patch.bookmarked;
    this.publish();
  }

  /** Demo helper: injects a transcript line that calls the user's name while they appear to be away. */
  simulateMention(): void {
    const session = this.session;
    if (!session) throw new Error('Chưa có cuộc họp nào đang diễn ra.');
    if (!parseNames(session.userName).length) {
      throw new Error('Hãy nhập "Tên hoặc biệt danh của bạn" khi bắt đầu họp để thử cảnh báo gọi tên.');
    }
    const settings = this.deps.db.getSettings();
    this.deps.guardian.simulateDistraction(settings.offTaskThresholdSec + 10);
    const segment: TranscriptSegment = {
      id: createId(),
      offsetSec: round1(this.elapsedSec()),
      text: mockMentionLine(session.userName),
      bookmarked: false,
      edited: false,
      chunkIndex: -1,
    };
    session.transcript.push(segment);
    session.transcript.sort((a, b) => a.offsetSec - b.offsetSec);
    this.checkMentions(session, [segment]);
    this.publish();
  }

  private buildMeeting(session: InternalSession, endedAtMs: number, focusEvents: FocusEvent[]): Meeting {
    const durationSec = Math.max(0, Math.round((endedAtMs - session.startedAtMs) / 1000));
    const nowIso = new Date().toISOString();
    const recordingExists =
      session.recordingFile !== null && fs.existsSync(path.join(this.deps.recordingsDir, session.recordingFile));
    return {
      id: session.id,
      title: session.title,
      userName: session.userName,
      audioSource: session.audioSource,
      startedAt: session.startedAt,
      endedAt: new Date(endedAtMs).toISOString(),
      durationSec,
      transcript: session.transcript,
      bookmarks: session.bookmarks,
      focusEvents,
      nameMentions: session.nameMentions,
      focusStats: computeFocusStats(durationSec, focusEvents, session.nameMentions),
      report: null,
      reportError: null,
      recordingFile: recordingExists ? session.recordingFile : null,
      mock: session.mock,
      recovered: false,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  }

  async finalize(): Promise<FinalizeResult> {
    const session = this.session;
    if (!session) throw new Error('Không có cuộc họp nào đang diễn ra.');
    if (session.status !== 'recording') throw new Error('Cuộc họp đang được tổng hợp, vui lòng đợi.');

    const endedAtMs = Date.now();
    session.status = 'finalizing';
    this.publish();

    await Promise.race([Promise.all([this.queue, this.writeChain]), delay(QUEUE_DRAIN_TIMEOUT_MS)]);
    const focusEvents = this.deps.guardian.stop();

    session.status = 'summarizing';
    this.publish();

    const meeting = this.buildMeeting(session, endedAtMs, focusEvents);
    try {
      meeting.report = await createReport(this.deps.gemini, this.deps.db.getSettings(), meeting, session.mock);
    } catch (error) {
      meeting.reportError = friendlyError(error);
      this.deps.notice({
        kind: 'error',
        title: 'Chưa tạo được báo cáo AI',
        message: `${meeting.reportError} Cuộc họp vẫn được lưu, bạn có thể bấm "Tạo lại báo cáo" sau.`,
      });
    }

    this.deps.db.meetings.insert(meeting);
    this.deps.db.clearDraft();
    this.session = null;
    this.deps.broadcastSession(null);
    this.deps.onSessionEnded();
    this.deps.onMeetingsChanged();
    return { meetingId: meeting.id };
  }

  async cancel(): Promise<void> {
    const session = this.session;
    if (!session) return;
    this.session = null;
    this.deps.guardian.stop();
    await Promise.race([this.writeChain, delay(5000)]);
    if (session.recordingFile) {
      fs.rmSync(path.join(this.deps.recordingsDir, session.recordingFile), { force: true });
    }
    this.deps.db.clearDraft();
    this.deps.broadcastSession(null);
    this.deps.onSessionEnded();
  }

  /** Writes the current state to the draft file right away (used before the app quits mid-meeting). */
  flushDraft(): void {
    if (this.session) {
      this.session.lastActivityAt = new Date().toISOString();
      this.deps.db.saveDraft({ ...this.session, focusEvents: this.deps.guardian.getEvents() });
    }
  }

  /** Converts a draft left by a crash or forced quit into a saved meeting without a report. */
  recoverDraft(): Meeting | null {
    const draft = this.deps.db.readDraft<Partial<InternalSession>>();
    if (!draft) return null;
    this.deps.db.clearDraft();
    if (!draft.id || !draft.startedAt || !draft.title || this.deps.db.meetings.exists(draft.id)) return null;

    const startedAtMs = Date.parse(draft.startedAt);
    const endedAtMs = Date.parse(draft.lastActivityAt ?? '') || Date.now();
    const session: InternalSession = {
      id: draft.id,
      title: draft.title,
      userName: draft.userName ?? '',
      audioSource: draft.audioSource ?? 'mic',
      startedAt: draft.startedAt,
      startedAtMs: Number.isFinite(startedAtMs) ? startedAtMs : endedAtMs,
      status: 'recording',
      chunkSeconds: draft.chunkSeconds ?? 20,
      mock: Boolean(draft.mock),
      transcript: Array.isArray(draft.transcript) ? draft.transcript : [],
      bookmarks: Array.isArray(draft.bookmarks) ? draft.bookmarks : [],
      nameMentions: Array.isArray(draft.nameMentions) ? draft.nameMentions : [],
      focusEvents: [],
      pendingChunks: 0,
      processedChunks: draft.processedChunks ?? 0,
      lastError: null,
      recordingFile: draft.recordingFile ?? null,
      processedUntilSec: draft.processedUntilSec ?? 0,
      linkedBookmarkIds: [],
      lastActivityAt: draft.lastActivityAt ?? new Date(endedAtMs).toISOString(),
    };
    const focusEvents = Array.isArray(draft.focusEvents) ? draft.focusEvents : [];
    const meeting = this.buildMeeting(session, endedAtMs, focusEvents);
    meeting.title = `${session.title} (khôi phục)`;
    meeting.recovered = true;
    meeting.reportError = 'Cuộc họp bị gián đoạn trước khi tạo báo cáo. Bấm "Tạo lại báo cáo" để tổng hợp từ bản ghi.';
    this.deps.db.meetings.insert(meeting);
    return meeting;
  }
}
