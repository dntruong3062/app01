// Smart Focus Guardian: polls the foreground window every 2 seconds during a meeting,
// classifies it (rules first, then AI with a per-session cache keyed by window title),
// debounces off-task streaks and raises alerts when they last longer than the threshold.

import type {
  AppSettings,
  ClassificationSource,
  FocusEvent,
  FocusLevel,
  FocusStatus,
  WindowCategory,
} from '../shared/types';
import { createId, findKeyword, normalizeText } from '../shared/text';
import type { ActiveWindowInfo, ActiveWindowReader } from './activeWindow';
import type { WindowVerdict } from './gemini';
import { heuristicClassify } from './mockAi';

const TICK_MS = 2000;
const REMIND_EVERY_MS = 120_000;
const MAX_PARALLEL_AI = 2;

/** Shell surfaces that are neither work nor distraction (desktop, task switcher, start menu, lock screen). */
const SYSTEM_PROCESSES = new Set([
  'shellexperiencehost',
  'startmenuexperiencehost',
  'searchhost',
  'searchapp',
  'lockapp',
  'textinputhost',
  'shellhost',
  'loginwindow',
  'dock',
]);
const SYSTEM_TITLES = new Set(['program manager', 'task switching', 'task view', 'start', 'search', 'windows shell experience host']);

const SIMULATED_WINDOW: ActiveWindowInfo = {
  processName: 'chrome',
  windowTitle: 'Video giải trí hot nhất tuần - YouTube - Google Chrome',
  pid: -1,
};

interface Classification {
  category: WindowCategory;
  source: ClassificationSource;
  reason: string;
}

interface CachedVerdict {
  status: 'RELEVANT' | 'OFF_TASK';
  reason: string;
  source: 'ai' | 'heuristic';
}

export interface OffTaskAlert {
  processName: string;
  windowTitle: string;
  reason: string;
  offTaskSec: number;
  reminder: boolean;
}

export interface FocusGuardianDeps {
  reader: ActiveWindowReader;
  getSettings: () => AppSettings;
  /** Calls the AI classifier. Should throw when AI is unavailable so the heuristic fallback is used. */
  classifyWithAi: (topic: string, processName: string, windowTitle: string) => Promise<WindowVerdict>;
  canUseAi: () => boolean;
  onStatus: (status: FocusStatus) => void;
  onAlert: (alert: OffTaskAlert) => void;
  onAiError: (message: string) => void;
}

function idleStatus(supported: boolean, thresholdSec: number): FocusStatus {
  return {
    active: false,
    level: 'IDLE',
    category: 'UNKNOWN',
    source: 'none',
    processName: '',
    windowTitle: '',
    reason: 'Chưa có cuộc họp nào đang diễn ra',
    offTaskSec: 0,
    thresholdSec,
    isMeetingWindow: false,
    alerting: false,
    simulated: false,
    platformSupported: supported,
    updatedAt: Date.now(),
  };
}

export class FocusGuardian {
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;
  private ticking = false;
  private generation = 0;
  private topic = '';
  private sessionStartMs = 0;
  private cache = new Map<string, CachedVerdict>();
  private pendingAi = new Set<string>();
  private aiErrorReported = false;
  private offTaskSince: number | null = null;
  private episode: (FocusEvent & { startedAtMs: number }) | null = null;
  private events: FocusEvent[] = [];
  private lastAlertAt = 0;
  private simulateUntil = 0;
  /** False until the first window reading of the session has been classified. */
  private hasReading = false;
  private status: FocusStatus;

  constructor(private readonly deps: FocusGuardianDeps) {
    this.status = idleStatus(deps.reader.supported, deps.getSettings().offTaskThresholdSec);
  }

  start(topic: string, sessionStartMs: number): void {
    this.stop();
    this.generation += 1;
    this.running = true;
    this.topic = topic;
    this.sessionStartMs = sessionStartMs;
    this.cache.clear();
    this.pendingAi.clear();
    this.aiErrorReported = false;
    this.offTaskSince = null;
    this.episode = null;
    this.events = [];
    this.lastAlertAt = 0;
    this.simulateUntil = 0;
    this.hasReading = false;
    this.status = {
      ...idleStatus(this.deps.reader.supported, this.deps.getSettings().offTaskThresholdSec),
      active: true,
      level: 'FOCUSED',
      reason: 'Đang khởi động theo dõi cửa sổ…',
    };
    this.deps.onStatus(this.status);
    void this.tick();
    this.timer = setInterval(() => void this.tick(), TICK_MS);
  }

  /** Stops monitoring and returns every distraction episode recorded during the session. */
  stop(): FocusEvent[] {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.running) {
      this.closeEpisode(Date.now());
      this.running = false;
      this.deps.reader.dispose();
    }
    this.generation += 1;
    this.status = idleStatus(this.deps.reader.supported, this.deps.getSettings().offTaskThresholdSec);
    this.deps.onStatus(this.status);
    const events = this.events;
    this.events = [];
    return events;
  }

  getStatus(): FocusStatus {
    return { ...this.status };
  }

  getEvents(): FocusEvent[] {
    const open = this.episode ? [this.snapshotEpisode(this.episode, Date.now())] : [];
    return [...this.events, ...open];
  }

  /** True when the user is off-task or not looking at a meeting window. Used by the name-mention alert. */
  isUserAway(): boolean {
    if (!this.running) return false;
    if (Date.now() < this.simulateUntil) return true;
    // Before the first reading we know nothing about the user, so never raise a false alarm.
    if (!this.hasReading) return false;
    return this.status.category === 'OFF_TASK' || !this.status.isMeetingWindow;
  }

  /** Demo helper: pretends a distracting window is in front for `seconds` seconds. */
  simulateDistraction(seconds: number): void {
    if (!this.running) return;
    this.simulateUntil = Date.now() + seconds * 1000;
    void this.tick();
  }

  private cacheKey(info: ActiveWindowInfo): string {
    const title = normalizeText(info.windowTitle).trim().toLocaleLowerCase('vi');
    return title || `process:${info.processName.toLowerCase()}`;
  }

  private classify(info: ActiveWindowInfo | null, settings: AppSettings): Classification {
    if (!info) {
      return {
        category: 'UNKNOWN',
        source: 'none',
        reason: this.deps.reader.supported
          ? 'Không đọc được cửa sổ đang hoạt động'
          : 'Hệ điều hành này chưa hỗ trợ theo dõi cửa sổ',
      };
    }
    if (info.pid === process.pid) {
      return { category: 'RELEVANT', source: 'self', reason: 'Đang xem MeetPulse AI' };
    }
    const title = info.windowTitle.trim();
    const processLower = info.processName.toLowerCase();
    if ((!title && !info.processName) || SYSTEM_PROCESSES.has(processLower) || SYSTEM_TITLES.has(title.toLowerCase())) {
      return { category: 'UNKNOWN', source: 'system', reason: 'Màn hình hệ thống (desktop, menu Start…)' };
    }

    const haystack = `${info.processName} ${title}`;
    const blocked = findKeyword(settings.blacklist, haystack);
    if (blocked) {
      return { category: 'OFF_TASK', source: 'blacklist', reason: `Khớp danh sách chặn: "${blocked}"` };
    }
    const allowed = findKeyword(settings.whitelist, haystack);
    if (allowed) {
      return { category: 'RELEVANT', source: 'whitelist', reason: `Khớp danh sách cho phép: "${allowed}"` };
    }
    if (!title) {
      return { category: 'UNKNOWN', source: 'system', reason: 'Cửa sổ không có tiêu đề' };
    }

    const key = this.cacheKey(info);
    const cached = this.cache.get(key);
    if (cached) {
      return {
        category: cached.status,
        source: cached.source === 'ai' ? 'ai-cache' : 'heuristic',
        reason: cached.reason,
      };
    }

    if (!settings.aiClassification || !this.deps.canUseAi()) {
      const verdict = heuristicClassify(this.topic, info.processName, title);
      this.cache.set(key, { ...verdict, source: 'heuristic' });
      return { category: verdict.status, source: 'heuristic', reason: verdict.reason };
    }

    this.requestAi(key, info);
    return { category: 'PENDING', source: 'ai', reason: 'AI đang phân tích ngữ cảnh cửa sổ…' };
  }

  private requestAi(key: string, info: ActiveWindowInfo): void {
    if (this.pendingAi.has(key) || this.pendingAi.size >= MAX_PARALLEL_AI) return;
    const generation = this.generation;
    this.pendingAi.add(key);
    this.deps
      .classifyWithAi(this.topic, info.processName, info.windowTitle)
      .then((verdict) => {
        if (generation !== this.generation) return;
        this.cache.set(key, { ...verdict, source: 'ai' });
      })
      .catch((error: unknown) => {
        if (generation !== this.generation) return;
        const verdict = heuristicClassify(this.topic, info.processName, info.windowTitle);
        this.cache.set(key, { status: verdict.status, reason: `${verdict.reason} (dự phòng khi AI lỗi)`, source: 'heuristic' });
        if (!this.aiErrorReported) {
          this.aiErrorReported = true;
          this.deps.onAiError(error instanceof Error ? error.message : String(error));
        }
      })
      .finally(() => {
        if (generation === this.generation) this.pendingAi.delete(key);
      });
  }

  private snapshotEpisode(episode: FocusEvent & { startedAtMs: number }, nowMs: number): FocusEvent {
    const { startedAtMs, ...event } = episode;
    return {
      ...event,
      endOffsetSec: Math.max(event.startOffsetSec, Math.round((nowMs - this.sessionStartMs) / 1000)),
      durationSec: Math.max(0, Math.round((nowMs - startedAtMs) / 1000)),
    };
  }

  private closeEpisode(nowMs: number): void {
    if (!this.episode) return;
    this.events.push(this.snapshotEpisode(this.episode, nowMs));
    this.episode = null;
  }

  private async tick(): Promise<void> {
    if (!this.running || this.ticking) return;
    this.ticking = true;
    const generation = this.generation;
    try {
      const simulated = Date.now() < this.simulateUntil;
      const info = simulated ? SIMULATED_WINDOW : await this.deps.reader.get();
      if (!this.running || generation !== this.generation) return;

      const settings = this.deps.getSettings();
      const now = Date.now();
      const classification: Classification = simulated
        ? { category: 'OFF_TASK', source: 'simulated', reason: 'Mô phỏng: đang xem YouTube trong giờ họp' }
        : this.classify(info, settings);

      const haystack = info ? `${info.processName} ${info.windowTitle}` : '';
      const isMeetingWindow =
        !simulated && !!info && (info.pid === process.pid || findKeyword(settings.meetingApps, haystack) !== null);

      const threshold = settings.offTaskThresholdSec;
      let offTaskSec = 0;

      if (classification.category === 'OFF_TASK') {
        if (this.offTaskSince === null) this.offTaskSince = now;
        offTaskSec = (now - this.offTaskSince) / 1000;
        if (offTaskSec >= threshold) {
          if (!this.episode) {
            this.episode = {
              id: createId(),
              startedAt: new Date(this.offTaskSince).toISOString(),
              startedAtMs: this.offTaskSince,
              startOffsetSec: Math.max(0, Math.round((this.offTaskSince - this.sessionStartMs) / 1000)),
              endOffsetSec: 0,
              durationSec: 0,
              processName: info?.processName ?? '',
              windowTitle: info?.windowTitle ?? '',
              reason: classification.reason,
              source: classification.source,
            };
            this.lastAlertAt = now;
            this.deps.onAlert({
              processName: info?.processName ?? '',
              windowTitle: info?.windowTitle ?? '',
              reason: classification.reason,
              offTaskSec: Math.round(offTaskSec),
              reminder: false,
            });
          } else if (now - this.lastAlertAt >= REMIND_EVERY_MS) {
            this.lastAlertAt = now;
            this.deps.onAlert({
              processName: info?.processName ?? '',
              windowTitle: info?.windowTitle ?? '',
              reason: classification.reason,
              offTaskSec: Math.round(offTaskSec),
              reminder: true,
            });
          }
        }
      } else if (classification.category === 'RELEVANT' || classification.category === 'UNKNOWN') {
        this.closeEpisode(now);
        this.offTaskSince = null;
      } else if (this.offTaskSince !== null) {
        // PENDING: keep an existing off-task streak running but never alert until the AI has answered.
        offTaskSec = (now - this.offTaskSince) / 1000;
      }

      let level: FocusLevel;
      if (classification.category === 'OFF_TASK') level = this.episode ? 'OFF_TASK' : 'SUSPECT';
      else if (classification.category === 'PENDING') level = 'SUSPECT';
      else level = 'FOCUSED';

      this.status = {
        active: true,
        level,
        category: classification.category,
        source: classification.source,
        processName: info?.processName ?? '',
        windowTitle: info?.windowTitle ?? '',
        reason: classification.reason,
        offTaskSec: Math.round(offTaskSec),
        thresholdSec: threshold,
        isMeetingWindow,
        alerting: this.episode !== null,
        simulated,
        platformSupported: this.deps.reader.supported,
        updatedAt: now,
      };
      this.hasReading = true;
      this.deps.onStatus(this.status);
    } catch (error) {
      console.error('[focus-guardian] tick failed:', error);
    } finally {
      this.ticking = false;
    }
  }
}
