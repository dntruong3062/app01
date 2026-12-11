import fs from 'node:fs';
import path from 'node:path';
import { safeStorage } from 'electron';
import type { AppSettings, AudioSourceMode, Meeting } from '../shared/types';
import {
  BLACKLIST_ADDED_V2,
  DEFAULT_MODEL,
  DEFAULT_SETTINGS,
  LEGACY_DEFAULT_MODEL,
  LIMITS,
  normalizeModelId,
} from '../shared/defaults';
import { clampNumber } from '../shared/text';

const SCHEMA_VERSION = 3;
const ENCRYPTED_PREFIX = 'enc:';

type StoredSettings = Omit<AppSettings, 'apiKey'> & { apiKey: string };

interface DatabaseFile {
  schemaVersion: number;
  settings: StoredSettings;
  meetings: Meeting[];
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

function writeFileAtomic(filePath: string, content: string): void {
  const tmp = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, content, 'utf-8');
  try {
    fs.renameSync(tmp, filePath);
  } catch {
    // Some antivirus tools briefly lock the target on Windows; fall back to a direct write.
    fs.writeFileSync(filePath, content, 'utf-8');
    fs.rmSync(tmp, { force: true });
  }
}

function sanitizeList(value: unknown, fallback: string[]): string[] {
  if (!Array.isArray(value)) return [...fallback];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

function sanitizeAudioSource(value: unknown): AudioSourceMode {
  return value === 'mic' || value === 'system' || value === 'both' ? value : DEFAULT_SETTINGS.defaultAudioSource;
}

/** Fills in missing fields and clamps values so the rest of the app can trust the settings object. */
export function sanitizeSettings(input: Partial<AppSettings>): AppSettings {
  const merged = { ...DEFAULT_SETTINGS, ...input };
  return {
    apiKey: typeof merged.apiKey === 'string' ? merged.apiKey.trim() : '',
    model: (typeof merged.model === 'string' && normalizeModelId(merged.model)) || DEFAULT_SETTINGS.model,
    mockMode: Boolean(merged.mockMode),
    chunkSeconds: Math.round(
      clampNumber(merged.chunkSeconds, LIMITS.chunkSeconds.min, LIMITS.chunkSeconds.max, DEFAULT_SETTINGS.chunkSeconds),
    ),
    offTaskThresholdSec: Math.round(
      clampNumber(
        merged.offTaskThresholdSec,
        LIMITS.offTaskThresholdSec.min,
        LIMITS.offTaskThresholdSec.max,
        DEFAULT_SETTINGS.offTaskThresholdSec,
      ),
    ),
    aiClassification: Boolean(merged.aiClassification),
    notificationsEnabled: Boolean(merged.notificationsEnabled),
    nameMentionAlerts: Boolean(merged.nameMentionAlerts),
    autoShowWidget: Boolean(merged.autoShowWidget),
    defaultUserName: typeof merged.defaultUserName === 'string' ? merged.defaultUserName.trim() : '',
    defaultAudioSource: sanitizeAudioSource(merged.defaultAudioSource),
    whitelist: sanitizeList(merged.whitelist, DEFAULT_SETTINGS.whitelist),
    blacklist: sanitizeList(merged.blacklist, DEFAULT_SETTINGS.blacklist),
    meetingApps: sanitizeList(merged.meetingApps, DEFAULT_SETTINGS.meetingApps),
  };
}

/** A typed CRUD view over one array stored in the database file. */
export class Collection<T extends { id: string }> {
  constructor(
    private readonly read: () => T[],
    private readonly write: (items: T[]) => void,
  ) {}

  findAll(): T[] {
    return this.read().map(clone);
  }

  findById(id: string): T | null {
    const found = this.read().find((item) => item.id === id);
    return found ? clone(found) : null;
  }

  exists(id: string): boolean {
    return this.read().some((item) => item.id === id);
  }

  insert(item: T): T {
    const items = this.read();
    if (items.some((existing) => existing.id === item.id)) {
      throw new Error(`Bản ghi ${item.id} đã tồn tại`);
    }
    this.write([...items, clone(item)]);
    return clone(item);
  }

  update(id: string, updater: (current: T) => T): T {
    const items = this.read();
    const index = items.findIndex((item) => item.id === id);
    if (index === -1) throw new Error('Không tìm thấy bản ghi cần cập nhật');
    const next = updater(clone(items[index]));
    if (next.id !== id) throw new Error('Không được đổi id của bản ghi');
    const copy = [...items];
    copy[index] = clone(next);
    this.write(copy);
    return clone(next);
  }

  remove(id: string): boolean {
    const items = this.read();
    const next = items.filter((item) => item.id !== id);
    if (next.length === items.length) return false;
    this.write(next);
    return true;
  }
}

/**
 * Local JSON database stored in the user's data folder. Every mutation is written to disk
 * immediately through an atomic temp-file + rename, so a crash never leaves a half-written file.
 */
export class LocalDatabase {
  readonly filePath: string;
  readonly draftPath: string;
  readonly meetings: Collection<Meeting>;
  private data: DatabaseFile;

  constructor(directory: string) {
    fs.mkdirSync(directory, { recursive: true });
    this.filePath = path.join(directory, 'meetpulse-db.json');
    this.draftPath = path.join(directory, 'session-draft.json');
    this.data = this.load();
    this.meetings = new Collection<Meeting>(
      () => this.data.meetings,
      (items) => {
        this.data.meetings = items;
        this.persist();
      },
    );
  }

  private emptyFile(): DatabaseFile {
    return { schemaVersion: SCHEMA_VERSION, settings: { ...DEFAULT_SETTINGS }, meetings: [] };
  }

  private load(): DatabaseFile {
    if (!fs.existsSync(this.filePath)) {
      const fresh = this.emptyFile();
      writeFileAtomic(this.filePath, JSON.stringify(fresh, null, 2));
      return fresh;
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf-8')) as Partial<DatabaseFile>;
      const storedSettings = (parsed.settings ?? {}) as Partial<StoredSettings>;
      const fromVersion = typeof parsed.schemaVersion === 'number' ? parsed.schemaVersion : 1;
      if (fromVersion < 2 && Array.isArray(storedSettings.blacklist)) {
        // v2 added common games to the default blacklist; keep the user's own list and append the new entries.
        storedSettings.blacklist = [...storedSettings.blacklist, ...BLACKLIST_ADDED_V2];
      }
      if (fromVersion < 3 && storedSettings.model === LEGACY_DEFAULT_MODEL) {
        // The old default no longer works for new API keys (404 "no longer available to new users").
        storedSettings.model = DEFAULT_MODEL;
      }
      const data: DatabaseFile = {
        schemaVersion: SCHEMA_VERSION,
        settings: { ...sanitizeSettings({ ...storedSettings, apiKey: '' }), apiKey: storedSettings.apiKey ?? '' },
        meetings: Array.isArray(parsed.meetings) ? parsed.meetings : [],
      };
      // An invalid model id (e.g. a project name typed into the model field) is replaced during sanitizing; save that fix too.
      const modelReplaced = data.settings.model !== storedSettings.model;
      if (fromVersion < SCHEMA_VERSION || modelReplaced) writeFileAtomic(this.filePath, JSON.stringify(data, null, 2));
      return data;
    } catch (error) {
      const backup = this.filePath.replace(/\.json$/, `.corrupt-${Date.now()}.json`);
      try {
        fs.renameSync(this.filePath, backup);
      } catch {
        // If even the rename fails we still start with an empty database rather than crash.
      }
      console.error('[database] Could not parse database file, a fresh one was created:', error);
      const fresh = this.emptyFile();
      writeFileAtomic(this.filePath, JSON.stringify(fresh, null, 2));
      return fresh;
    }
  }

  private persist(): void {
    writeFileAtomic(this.filePath, JSON.stringify(this.data, null, 2));
  }

  private encryptSecret(secret: string): string {
    if (!secret) return '';
    if (safeStorage.isEncryptionAvailable()) {
      return ENCRYPTED_PREFIX + safeStorage.encryptString(secret).toString('base64');
    }
    return secret;
  }

  private decryptSecret(stored: string): string {
    if (!stored) return '';
    if (!stored.startsWith(ENCRYPTED_PREFIX)) return stored;
    try {
      return safeStorage.decryptString(Buffer.from(stored.slice(ENCRYPTED_PREFIX.length), 'base64'));
    } catch (error) {
      console.error('[database] Could not decrypt the stored API key:', error);
      return '';
    }
  }

  getSettings(): AppSettings {
    const stored = this.data.settings;
    return sanitizeSettings({ ...stored, apiKey: this.decryptSecret(stored.apiKey) });
  }

  updateSettings(patch: Partial<AppSettings>): AppSettings {
    const next = sanitizeSettings({ ...this.getSettings(), ...patch });
    this.data.settings = { ...next, apiKey: this.encryptSecret(next.apiKey) };
    this.persist();
    return next;
  }

  saveDraft(draft: unknown): void {
    try {
      writeFileAtomic(this.draftPath, JSON.stringify(draft));
    } catch (error) {
      console.error('[database] Could not write the session draft:', error);
    }
  }

  readDraft<T>(): T | null {
    if (!fs.existsSync(this.draftPath)) return null;
    try {
      return JSON.parse(fs.readFileSync(this.draftPath, 'utf-8')) as T;
    } catch (error) {
      console.error('[database] Session draft is unreadable and will be discarded:', error);
      this.clearDraft();
      return null;
    }
  }

  clearDraft(): void {
    fs.rmSync(this.draftPath, { force: true });
  }
}
