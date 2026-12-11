import fs from 'node:fs';
import path from 'node:path';
import { app, dialog, ipcMain, shell, systemPreferences, type IpcMainInvokeEvent } from 'electron';
import { EVENTS, IPC } from '../shared/ipc';
import { DEFAULT_BLACKLIST, DEFAULT_MEETING_APPS, DEFAULT_WHITELIST, normalizeModelId } from '../shared/defaults';
import type {
  ActionItem,
  ActionItemInput,
  ActionItemPatch,
  ActionItemWithMeeting,
  AppInfo,
  AppSettings,
  AudioChunkPayload,
  AudioSourceMode,
  Meeting,
  MeetingPatch,
  MeetingReport,
  MeetingSummary,
  Priority,
  SaveFileResult,
  SaveTextInput,
  SegmentPatch,
  StartMeetingInput,
} from '../shared/types';
import { createId } from '../shared/text';
import type { LocalDatabase } from './database';
import type { FocusGuardian } from './focusGuardian';
import { friendlyError, type GeminiService } from './gemini';
import { createReport, type MeetingSessionManager } from './meetingSession';
import type { WindowManager } from './windows';

export interface IpcContext {
  db: LocalDatabase;
  gemini: GeminiService;
  windows: WindowManager;
  guardian: FocusGuardian;
  sessions: MeetingSessionManager;
  recordingsDir: string;
  devServerUrl: string | undefined;
}

// ---------------------------------------------------------------------------
// Input validation helpers: the renderer is treated as untrusted input.
// ---------------------------------------------------------------------------

function requireString(value: unknown, field: string, maxLength = 10_000): string {
  if (typeof value !== 'string') throw new Error(`Trường "${field}" không hợp lệ.`);
  return value.slice(0, maxLength);
}

function requireObject(value: unknown, field: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`Dữ liệu "${field}" không hợp lệ.`);
  return value as Record<string, unknown>;
}

function toBuffer(value: unknown): Buffer | null {
  if (value === null || value === undefined) return null;
  if (value instanceof ArrayBuffer) return Buffer.from(value);
  if (ArrayBuffer.isView(value)) return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  throw new Error('Dữ liệu âm thanh không hợp lệ.');
}

function isAudioSource(value: unknown): value is AudioSourceMode {
  return value === 'mic' || value === 'system' || value === 'both';
}

function isPriority(value: unknown): value is Priority {
  return value === 'High' || value === 'Medium' || value === 'Low';
}

function sanitizeActionPatch(raw: unknown): ActionItemPatch {
  const input = requireObject(raw, 'công việc');
  const patch: ActionItemPatch = {};
  if (typeof input.task === 'string') patch.task = input.task.trim().slice(0, 1000);
  if (typeof input.assignee === 'string') patch.assignee = input.assignee.trim().slice(0, 200);
  if (typeof input.deadline === 'string') patch.deadline = input.deadline.trim().slice(0, 200);
  if (typeof input.timestamp === 'string') patch.timestamp = input.timestamp.trim().slice(0, 20);
  if (typeof input.completed === 'boolean') patch.completed = input.completed;
  if (isPriority(input.priority)) patch.priority = input.priority;
  if (patch.task !== undefined && !patch.task) throw new Error('Nội dung công việc không được để trống.');
  return patch;
}

function sanitizeSegmentPatch(raw: unknown): SegmentPatch {
  const input = requireObject(raw, 'đoạn transcript');
  const patch: SegmentPatch = {};
  if (typeof input.text === 'string') patch.text = input.text.slice(0, 5000);
  if (typeof input.bookmarked === 'boolean') patch.bookmarked = input.bookmarked;
  return patch;
}

function sanitizeStringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string').map((item) => item.trim().slice(0, 1000)).filter(Boolean)
    : [];
}

function safeFileName(name: string): string {
  const cleaned = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').replace(/\s+/g, ' ').trim();
  return cleaned.slice(0, 120) || 'meetpulse-export';
}

function emptyReport(): MeetingReport {
  return {
    summary: '',
    keyPoints: [],
    decisions: [],
    openQuestions: [],
    actionItems: [],
    generatedAt: new Date().toISOString(),
    model: 'Nhập thủ công',
    mock: false,
  };
}

function toSummary(meeting: Meeting): MeetingSummary {
  const items = meeting.report?.actionItems ?? [];
  return {
    id: meeting.id,
    title: meeting.title,
    startedAt: meeting.startedAt,
    durationSec: meeting.durationSec,
    focusScore: meeting.focusStats.score,
    distractionCount: meeting.focusStats.distractionCount,
    segmentCount: meeting.transcript.length,
    bookmarkCount: meeting.bookmarks.length,
    actionItemCount: items.length,
    openActionItemCount: items.filter((item) => !item.completed).length,
    hasReport: meeting.report !== null,
    reportError: meeting.reportError,
    summary: meeting.report?.summary ?? '',
    mock: meeting.mock,
    recovered: meeting.recovered,
  };
}

export function registerIpcHandlers(ctx: IpcContext): void {
  const { db, gemini, windows, guardian, sessions, recordingsDir } = ctx;

  const isTrustedSender = (event: IpcMainInvokeEvent): boolean => {
    const url = event.senderFrame?.url ?? '';
    if (ctx.devServerUrl && url.startsWith(ctx.devServerUrl)) return true;
    return url.startsWith('file://');
  };

  function handle(channel: string, handler: (...args: unknown[]) => unknown): void {
    ipcMain.handle(channel, async (event, ...args: unknown[]) => {
      if (!isTrustedSender(event)) throw new Error('Yêu cầu IPC bị từ chối: nguồn không tin cậy.');
      return handler(...args);
    });
  }

  const meetingsChanged = () => windows.broadcast(EVENTS.meetingsChanged);

  const getMeetingOrThrow = (id: unknown): Meeting => {
    const meeting = db.meetings.findById(requireString(id, 'id cuộc họp', 100));
    if (!meeting) throw new Error('Không tìm thấy cuộc họp.');
    return meeting;
  };

  const touch = (meeting: Meeting): Meeting => ({ ...meeting, updatedAt: new Date().toISOString() });

  // ----- Settings -----------------------------------------------------------

  handle(IPC.settingsGet, () => db.getSettings());

  handle(IPC.settingsSave, (patch) => db.updateSettings(requireObject(patch, 'cài đặt') as Partial<AppSettings>));

  handle(IPC.settingsResetRules, () =>
    db.updateSettings({
      whitelist: DEFAULT_WHITELIST,
      blacklist: DEFAULT_BLACKLIST,
      meetingApps: DEFAULT_MEETING_APPS,
    }),
  );

  handle(IPC.settingsTestConnection, (raw) => {
    const input = requireObject(raw, 'kiểm tra kết nối');
    const settings = db.getSettings();
    const apiKey = typeof input.apiKey === 'string' && input.apiKey.trim() ? input.apiKey.trim() : settings.apiKey;
    const requested = typeof input.model === 'string' && input.model.trim() ? input.model : settings.model;
    const model = normalizeModelId(requested);
    if (!model) {
      return {
        ok: false,
        latencyMs: 0,
        message: `"${requested.trim().slice(0, 60)}" không phải tên model Gemini (tên model bắt đầu bằng "gemini-", ví dụ "gemini-3.5-flash-lite").`,
      };
    }
    return gemini.testConnection(apiKey, model);
  });

  // ----- Live meeting -------------------------------------------------------

  handle(IPC.meetingStart, (raw) => {
    const input = requireObject(raw, 'cuộc họp');
    const start: StartMeetingInput = {
      title: requireString(input.title, 'tiêu đề', 300),
      userName: typeof input.userName === 'string' ? input.userName.slice(0, 200) : '',
      audioSource: isAudioSource(input.audioSource) ? input.audioSource : 'mic',
    };
    return sessions.start(start);
  });

  handle(IPC.meetingGetSession, () => sessions.getSession());

  handle(IPC.meetingSendChunk, (raw) => {
    const input = requireObject(raw, 'đoạn âm thanh');
    const payload: AudioChunkPayload = {
      sessionId: requireString(input.sessionId, 'sessionId', 100),
      chunkIndex: Math.max(0, Math.floor(Number(input.chunkIndex) || 0)),
      startSec: Math.max(0, Number(input.startSec) || 0),
      durationSec: Math.max(0, Number(input.durationSec) || 0),
      mimeType: typeof input.mimeType === 'string' ? input.mimeType.slice(0, 100) : 'audio/webm',
      data: null,
      silent: Boolean(input.silent),
    };
    sessions.enqueueChunk(payload, toBuffer(input.data));
  });

  handle(IPC.meetingAppendRecording, async (sessionId, data) => {
    const buffer = toBuffer(data);
    if (buffer) await sessions.appendRecording(requireString(sessionId, 'sessionId', 100), buffer);
  });

  handle(IPC.meetingAddBookmark, (note) => sessions.addBookmark(typeof note === 'string' ? note : ''));

  handle(IPC.meetingRemoveBookmark, (id) => sessions.removeBookmark(requireString(id, 'bookmark', 100)));

  handle(IPC.meetingUpdateSegment, (segmentId, patch) =>
    sessions.updateSegment(requireString(segmentId, 'đoạn transcript', 100), sanitizeSegmentPatch(patch)),
  );

  handle(IPC.meetingFinalize, () => sessions.finalize());

  handle(IPC.meetingCancel, () => sessions.cancel());

  handle(IPC.meetingRequestStop, () => {
    if (!sessions.isActive()) return;
    windows.showMain();
    windows.sendToMain(EVENTS.stopRequested);
  });

  handle(IPC.meetingSimulateDistraction, () => {
    const live = sessions.getSession();
    if (!live) throw new Error('Chưa có cuộc họp nào đang diễn ra.');
    if (!live.mock) throw new Error('Chức năng mô phỏng chỉ dùng trong Chế độ Demo.');
    guardian.simulateDistraction(db.getSettings().offTaskThresholdSec + 10);
  });

  handle(IPC.meetingSimulateMention, () => {
    const live = sessions.getSession();
    if (!live) throw new Error('Chưa có cuộc họp nào đang diễn ra.');
    if (!live.mock) throw new Error('Chức năng mô phỏng chỉ dùng trong Chế độ Demo.');
    sessions.simulateMention();
  });

  handle(IPC.focusGetStatus, () => guardian.getStatus());

  // ----- Saved meetings -----------------------------------------------------

  handle(IPC.meetingsList, () =>
    db.meetings
      .findAll()
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
      .map(toSummary),
  );

  handle(IPC.meetingsGet, (id) => db.meetings.findById(requireString(id, 'id cuộc họp', 100)));

  handle(IPC.meetingsUpdate, (id, rawPatch) => {
    const meeting = getMeetingOrThrow(id);
    const patch = requireObject(rawPatch, 'cuộc họp') as MeetingPatch;
    const updated = db.meetings.update(meeting.id, (current) => {
      const next = { ...current };
      if (typeof patch.title === 'string') {
        const title = patch.title.trim().slice(0, 300);
        if (!title) throw new Error('Tiêu đề cuộc họp không được để trống.');
        next.title = title;
      }
      if (patch.report && typeof patch.report === 'object') {
        const base = current.report ?? emptyReport();
        next.report = {
          ...base,
          summary: typeof patch.report.summary === 'string' ? patch.report.summary.trim() : base.summary,
          keyPoints: patch.report.keyPoints ? sanitizeStringList(patch.report.keyPoints) : base.keyPoints,
          decisions: patch.report.decisions ? sanitizeStringList(patch.report.decisions) : base.decisions,
          openQuestions: patch.report.openQuestions ? sanitizeStringList(patch.report.openQuestions) : base.openQuestions,
        };
      }
      return touch(next);
    });
    meetingsChanged();
    return updated;
  });

  handle(IPC.meetingsUpdateSegment, (id, segmentId, rawPatch) => {
    const meeting = getMeetingOrThrow(id);
    const targetId = requireString(segmentId, 'đoạn transcript', 100);
    const patch = sanitizeSegmentPatch(rawPatch);
    const updated = db.meetings.update(meeting.id, (current) => {
      const transcript = current.transcript.map((seg) => {
        if (seg.id !== targetId) return seg;
        const next = { ...seg };
        if (typeof patch.text === 'string') {
          const text = patch.text.trim();
          if (!text) throw new Error('Nội dung đoạn transcript không được để trống.');
          if (text !== seg.text) {
            next.text = text;
            next.edited = true;
          }
        }
        if (typeof patch.bookmarked === 'boolean') next.bookmarked = patch.bookmarked;
        return next;
      });
      return touch({ ...current, transcript });
    });
    meetingsChanged();
    return updated;
  });

  handle(IPC.meetingsRemove, (id) => {
    const meeting = getMeetingOrThrow(id);
    if (meeting.recordingFile) fs.rmSync(path.join(recordingsDir, path.basename(meeting.recordingFile)), { force: true });
    db.meetings.remove(meeting.id);
    meetingsChanged();
  });

  handle(IPC.meetingsRegenerateReport, async (id) => {
    const meeting = getMeetingOrThrow(id);
    const settings = db.getSettings();
    try {
      const report = await createReport(gemini, settings, meeting, settings.mockMode);
      const updated = db.meetings.update(meeting.id, (current) =>
        touch({ ...current, report, reportError: null }),
      );
      meetingsChanged();
      return updated;
    } catch (error) {
      const message = friendlyError(error);
      db.meetings.update(meeting.id, (current) => touch({ ...current, reportError: message }));
      meetingsChanged();
      throw new Error(message);
    }
  });

  handle(IPC.meetingsReadRecording, async (id) => {
    const meeting = getMeetingOrThrow(id);
    if (!meeting.recordingFile) return null;
    const filePath = path.join(recordingsDir, path.basename(meeting.recordingFile));
    if (!fs.existsSync(filePath)) return null;
    const buffer = await fs.promises.readFile(filePath);
    return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  });

  handle(IPC.meetingsShowRecording, (id) => {
    const meeting = getMeetingOrThrow(id);
    if (!meeting.recordingFile) throw new Error('Cuộc họp này không có file ghi âm.');
    const filePath = path.join(recordingsDir, path.basename(meeting.recordingFile));
    if (!fs.existsSync(filePath)) throw new Error('File ghi âm không còn tồn tại.');
    shell.showItemInFolder(filePath);
  });

  // ----- Action items -------------------------------------------------------

  handle(IPC.actionItemsListAll, () => {
    const rows: ActionItemWithMeeting[] = [];
    for (const meeting of db.meetings.findAll()) {
      for (const item of meeting.report?.actionItems ?? []) {
        rows.push({ ...item, meetingId: meeting.id, meetingTitle: meeting.title, meetingStartedAt: meeting.startedAt });
      }
    }
    return rows.sort((a, b) => b.meetingStartedAt.localeCompare(a.meetingStartedAt));
  });

  handle(IPC.actionItemsUpdate, (meetingId, itemId, rawPatch) => {
    const meeting = getMeetingOrThrow(meetingId);
    const targetId = requireString(itemId, 'id công việc', 100);
    const patch = sanitizeActionPatch(rawPatch);
    let result: ActionItem | null = null;
    db.meetings.update(meeting.id, (current) => {
      if (!current.report) throw new Error('Cuộc họp chưa có danh sách công việc.');
      const actionItems = current.report.actionItems.map((item) => {
        if (item.id !== targetId) return item;
        result = { ...item, ...patch };
        return result;
      });
      if (!result) throw new Error('Không tìm thấy công việc cần cập nhật.');
      return touch({ ...current, report: { ...current.report, actionItems } });
    });
    meetingsChanged();
    return result;
  });

  handle(IPC.actionItemsAdd, (meetingId, rawItem) => {
    const meeting = getMeetingOrThrow(meetingId);
    const patch = sanitizeActionPatch(rawItem);
    if (!patch.task) throw new Error('Nội dung công việc không được để trống.');
    const input: ActionItemInput = {
      task: patch.task,
      assignee: patch.assignee || 'Chưa phân công',
      deadline: patch.deadline || 'Chưa xác định',
      priority: patch.priority ?? 'Medium',
      timestamp: patch.timestamp ?? '',
      completed: patch.completed ?? false,
    };
    const item: ActionItem = { ...input, id: createId() };
    db.meetings.update(meeting.id, (current) => {
      const report = current.report ?? emptyReport();
      return touch({ ...current, report: { ...report, actionItems: [...report.actionItems, item] } });
    });
    meetingsChanged();
    return item;
  });

  handle(IPC.actionItemsRemove, (meetingId, itemId) => {
    const meeting = getMeetingOrThrow(meetingId);
    const targetId = requireString(itemId, 'id công việc', 100);
    db.meetings.update(meeting.id, (current) => {
      if (!current.report) return current;
      return touch({
        ...current,
        report: { ...current.report, actionItems: current.report.actionItems.filter((item) => item.id !== targetId) },
      });
    });
    meetingsChanged();
  });

  // ----- Files --------------------------------------------------------------

  handle(IPC.filesSaveText, async (raw): Promise<SaveFileResult> => {
    const input = requireObject(raw, 'xuất file') as unknown as SaveTextInput;
    const content = requireString(input.content, 'nội dung', 50_000_000);
    const defaultName = safeFileName(requireString(input.defaultName, 'tên file', 200));
    const filters = Array.isArray(input.filters)
      ? input.filters
          .filter((f) => f && typeof f.name === 'string' && Array.isArray(f.extensions))
          .map((f) => ({ name: f.name, extensions: f.extensions.filter((ext) => typeof ext === 'string') }))
      : [];
    const options = { defaultPath: path.join(app.getPath('documents'), defaultName), filters };
    const result = windows.main
      ? await dialog.showSaveDialog(windows.main, options)
      : await dialog.showSaveDialog(options);
    if (result.canceled || !result.filePath) return { saved: false, filePath: null };
    await fs.promises.writeFile(result.filePath, content, 'utf-8');
    return { saved: true, filePath: result.filePath };
  });

  handle(IPC.filesShowInFolder, (filePath) => {
    const target = requireString(filePath, 'đường dẫn', 2000);
    if (fs.existsSync(target)) shell.showItemInFolder(target);
  });

  // ----- Widget & app -------------------------------------------------------

  handle(IPC.widgetSetVisible, (visible) => {
    if (visible === true && !sessions.isActive()) return false;
    return windows.setWidgetVisible(visible === true);
  });

  handle(IPC.widgetIsVisible, () => windows.isWidgetVisible());

  handle(
    IPC.appGetInfo,
    (): AppInfo => ({
      version: app.getVersion(),
      platform: process.platform,
      electronVersion: process.versions.electron,
      userDataPath: app.getPath('userData'),
      recordingsPath: recordingsDir,
      databasePath: db.filePath,
    }),
  );

  handle(IPC.appShowMain, () => windows.showMain());

  handle(IPC.appOpenDataFolder, async () => {
    const error = await shell.openPath(app.getPath('userData'));
    if (error) throw new Error(error);
  });

  handle(IPC.appEnsureMediaAccess, async () => {
    if (process.platform !== 'darwin') return true;
    const status = systemPreferences.getMediaAccessStatus('microphone');
    if (status === 'granted') return true;
    return systemPreferences.askForMediaAccess('microphone');
  });
}
