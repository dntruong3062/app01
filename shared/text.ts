// Text helpers shared by main and renderer. Matching is accent-sensitive on purpose:
// Vietnamese names collide with common words once accents are removed ("Minh" / "mình", "Lan" / "lần").

export function normalizeText(value: string): string {
  return value.normalize('NFC').replace(/[​-‍﻿]/g, '');
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function wholeWordPattern(keyword: string): RegExp {
  return new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(keyword)}(?![\\p{L}\\p{N}])`, 'iu');
}

/** Returns the first keyword found in `haystack` as a whole word (case-insensitive), or null. */
export function findKeyword(keywords: readonly string[], haystack: string): string | null {
  const text = normalizeText(haystack);
  if (!text.trim()) return null;
  for (const raw of keywords) {
    const keyword = normalizeText(raw).trim();
    if (!keyword) continue;
    if (wholeWordPattern(keyword).test(text)) return raw.trim();
  }
  return null;
}

/** Splits "Trường, anh Trường; Truong" into individual names to listen for. */
export function parseNames(input: string): string[] {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const part of input.split(/[,;|/]/)) {
    const name = normalizeText(part).trim().replace(/\s+/g, ' ');
    if (name.length < 2) continue;
    const key = name.toLocaleLowerCase('vi');
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(name);
  }
  return names;
}

export function findMentionedName(text: string, names: readonly string[]): string | null {
  return names.length ? findKeyword(names, text) : null;
}

/** Formats seconds as MM:SS (minutes keep counting past 59, e.g. 75:12). */
export function formatClock(totalSeconds: number): string {
  const safe = Number.isFinite(totalSeconds) ? Math.max(0, Math.floor(totalSeconds)) : 0;
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

/** Parses "MM:SS" or "H:MM:SS" into seconds. Returns null when the text is not a clock value. */
export function parseClock(value: string): number | null {
  const match = value.trim().replace(/^\[|\]$/g, '').match(/^(\d{1,3}):(\d{2})(?::(\d{2}))?$/);
  if (!match) return null;
  const a = Number(match[1]);
  const b = Number(match[2]);
  if (match[3] !== undefined) return a * 3600 + b * 60 + Number(match[3]);
  return a * 60 + b;
}

export function createId(): string {
  const cryptoApi = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (cryptoApi?.randomUUID) return cryptoApi.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

export function computeFocusScore(trackedSec: number, distractionSec: number): number {
  if (trackedSec <= 0) return 100;
  const ratio = Math.min(1, Math.max(0, distractionSec / trackedSec));
  return Math.round((1 - ratio) * 100);
}
