import type { AppSettings } from './types';

export const SUPPORTED_MODELS: { id: string; label: string }[] = [
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite (mặc định, nhanh nhất)' },
  { id: 'gemini-3.5-flash', label: 'Gemini 3.5 Flash (chính xác hơn, chậm hơn)' },
  { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash (chỉ tài khoản cũ)' },
  { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro (chỉ tài khoản cũ)' },
];

/** Google closed gemini-2.5-flash to new API keys; 3.5 Flash-Lite is the model it recommends instead. */
export const DEFAULT_MODEL = 'gemini-3.5-flash-lite';

/** Default model of schema v1/v2 databases, migrated to DEFAULT_MODEL in v3. */
export const LEGACY_DEFAULT_MODEL = 'gemini-2.5-flash';

/**
 * Accepts "gemini-3.5-flash" as well as the "models/gemini-3.5-flash" form Google shows in its docs.
 * Returns null for things that are not model ids, such as a Google Cloud project name ("gen-lang-client-…").
 */
export function normalizeModelId(value: string): string | null {
  const id = value.trim().replace(/^models\//i, '').toLowerCase();
  return /^(gemini|gemma|learnlm)-[a-z0-9][a-z0-9.\-]*$/.test(id) ? id : null;
}

/** Apps and pages that count as working on the meeting. Matched as whole words, case-insensitive. */
export const DEFAULT_WHITELIST: string[] = [
  'MeetPulse AI',
  'Zoom',
  'Zoom Meeting',
  'Zoom Workplace',
  'Microsoft Teams',
  'Teams',
  'ms-teams',
  'Google Meet',
  'Meet',
  'meet.google.com',
  'Webex',
  'Skype',
  'Visual Studio Code',
  'Visual Studio',
  'Code',
  'Notion',
  'PowerPoint',
  'POWERPNT',
  'Microsoft Word',
  'WINWORD',
  'Microsoft Excel',
  'EXCEL',
  'Google Docs',
  'Google Sheets',
  'Google Slides',
  'Google Tài liệu',
  'Google Trang tính',
  'Google Trang trình bày',
  'Jira',
  'Confluence',
  'Figma',
  'Miro',
  'Trello',
  'GitHub',
  'GitLab',
  'Outlook',
];

/** Blacklist entries introduced in database schema v2; merged into existing databases on upgrade. */
export const BLACKLIST_ADDED_V2: string[] = [
  'Teamfight Tactics',
  'TFT',
  'TFTClient',
  'Delta Force',
  'PUBG',
  'Counter-Strike',
  'cs2',
  'Dota 2',
  'Overwatch',
  'Fortnite',
  'Free Fire',
  'Liên Quân',
  'Overwolf',
];

/** Apps and pages that count as private, off-task activity. Checked before the whitelist. */
export const DEFAULT_BLACKLIST: string[] = [
  'Facebook',
  'YouTube',
  'TikTok',
  'Instagram',
  'Shopee',
  'Lazada',
  'Tiki',
  'Steam',
  'steamwebhelper',
  'Netflix',
  'Twitch',
  'Reddit',
  '9GAG',
  'Bilibili',
  'FPT Play',
  'VieON',
  'Liên Minh Huyền Thoại',
  'League of Legends',
  'LeagueClient',
  'Riot Client',
  'Valorant',
  'Genshin Impact',
  'Roblox',
  'Minecraft',
  'Epic Games',
  'Garena',
  'Truyện',
  'Phim',
  'game',
  ...BLACKLIST_ADDED_V2,
];

/** Windows where the meeting itself is shown. Used by the name-mention alert. */
export const DEFAULT_MEETING_APPS: string[] = [
  'MeetPulse AI',
  'Zoom',
  'Zoom Meeting',
  'Microsoft Teams',
  'Teams',
  'ms-teams',
  'Google Meet',
  'Meet',
  'meet.google.com',
  'Webex',
  'Skype',
];

export const DEFAULT_SETTINGS: AppSettings = {
  apiKey: '',
  model: DEFAULT_MODEL,
  mockMode: false,
  chunkSeconds: 20,
  offTaskThresholdSec: 15,
  aiClassification: true,
  notificationsEnabled: true,
  nameMentionAlerts: true,
  autoShowWidget: true,
  defaultUserName: '',
  defaultAudioSource: 'both',
  whitelist: DEFAULT_WHITELIST,
  blacklist: DEFAULT_BLACKLIST,
  meetingApps: DEFAULT_MEETING_APPS,
};

export const LIMITS = {
  chunkSeconds: { min: 10, max: 60 },
  offTaskThresholdSec: { min: 5, max: 300 },
} as const;
