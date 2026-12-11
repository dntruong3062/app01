// Offline engines: the scripted transcript used by Demo Mode, plus rule-based fallbacks
// for window classification and report extraction that work without any API key.

import type { Bookmark, Priority, TranscriptSegment } from '../shared/types';
import { findKeyword, formatClock, normalizeText, parseNames } from '../shared/text';
import type { RawActionItem, RawReport, TranscribedLine, WindowVerdict } from './gemini';

// ---------------------------------------------------------------------------
// Demo transcript
// ---------------------------------------------------------------------------

function demoScript(topic: string, name: string): string[] {
  return [
    `Chào mọi người, hôm nay chúng ta họp về "${topic}".`,
    'Mục tiêu buổi này là rà soát tiến độ và phân công công việc cho tuần tới.',
    'Bên backend đã hoàn thành khoảng 70% API, còn lại phần xác thực người dùng.',
    `${name} ơi, bạn cập nhật giúp tiến độ phần giao diện được không?`,
    'Phần giao diện đã xong màn hình chính, màn hình báo cáo vẫn đang làm dở.',
    'Mình đề xuất chốt deadline bản demo vào thứ Sáu tuần này.',
    'Mọi người thống nhất chốt deadline bản demo vào thứ Sáu tuần này nhé.',
    'Anh Minh sẽ viết tài liệu API trước thứ Năm.',
    'Chị Lan sẽ kiểm thử luồng thanh toán trước ngày 20, việc này ưu tiên cao.',
    'Còn một vấn đề chưa rõ là có cần hỗ trợ đăng nhập bằng Google không?',
    `${name}, bạn nhận phần thiết kế màn hình báo cáo được không?`,
    'Quyết định dùng Gemini 2.5 Flash cho tính năng tóm tắt để tối ưu chi phí.',
    'Ai theo dõi chi phí API hàng tháng thì mình chưa chốt, để buổi sau bàn tiếp.',
    'Hùng sẽ cấu hình CI/CD cho môi trường staging trong tuần này, việc này gấp.',
    `${name} sẽ hoàn thiện màn hình báo cáo trước thứ Tư tuần sau.`,
    'Ok, vậy mình tổng kết lại các đầu việc và kết thúc buổi họp tại đây.',
  ];
}

function demoName(userName: string): string {
  return parseNames(userName)[0] ?? 'Bạn';
}

export function mockTranscribe(options: {
  topic: string;
  userName: string;
  chunkIndex: number;
  durationSec: number;
}): TranscribedLine[] {
  if (options.durationSec < 3) return [];
  const script = demoScript(options.topic, demoName(options.userName));
  const perChunk = options.durationSec >= 30 ? 3 : 2;
  const lines: TranscribedLine[] = [];
  for (let i = 0; i < perChunk; i += 1) {
    const index = (options.chunkIndex * perChunk + i) % script.length;
    const start = Math.min(options.durationSec - 1, (options.durationSec / perChunk) * i + 1.5);
    lines.push({ start: Math.max(0, start), text: script[index] });
  }
  return lines;
}

export function mockMentionLine(userName: string): string {
  const name = demoName(userName);
  return `${name} ơi, bạn có nghe không? Mọi người đang chờ ý kiến của bạn về phần này.`;
}

// ---------------------------------------------------------------------------
// Heuristic window classification (Tầng 2 fallback)
// ---------------------------------------------------------------------------

const STOPWORDS = new Set([
  'cuộc', 'họp', 'buổi', 'về', 'và', 'của', 'cho', 'các', 'những', 'với', 'trong', 'là', 'một', 'này', 'kế',
  'hoạch', 'thảo', 'luận', 'nhóm', 'team', 'tuần', 'tháng', 'năm', 'the', 'and', 'for', 'with', 'meeting',
  'sync', 'daily', 'weekly', 'google', 'chrome', 'microsoft', 'edge', 'firefox', 'window', 'new', 'tab',
]);

const WORK_HINTS = [
  'Docs', 'Document', 'Sheets', 'Slides', 'Drive', 'Stack Overflow', 'StackOverflow', 'localhost', 'Terminal',
  'PowerShell', 'Command Prompt', 'Windows Terminal', 'Postman', 'Calendar', 'Lịch', 'Gmail', 'Mail', 'Slack',
  'ChatGPT', 'Gemini', 'Claude', 'Copilot', 'Tài liệu', 'Báo cáo', 'Hợp đồng', 'Kế hoạch', 'PDF', 'Acrobat',
  'API', 'Dashboard', 'Console', 'Admin', 'Wiki', 'Documentation', 'Tutorial', 'Learn', 'MDN', 'npm',
];

const LEISURE_HINTS = [
  'Music', 'Nhạc', 'MP3', 'Phim', 'Video', 'Truyện', 'Manga', 'Anime', 'Game', 'Shop', 'Sale', 'Khuyến mãi',
  'Giảm giá', 'Bóng đá', 'Livestream', 'Stream', 'Reels', 'Meme', 'Spotify', 'SoundCloud', 'Zing', 'Hài',
];

function tokens(value: string): string[] {
  return normalizeText(value)
    .toLocaleLowerCase('vi')
    .split(/[^\p{L}\p{N}]+/u)
    .filter((token) => token.length >= 3 && !STOPWORDS.has(token));
}

/** Unreal Engine games ship as "<Name>-Win64-Shipping.exe", e.g. TFTClient-Win64-Shipping. */
const GAME_PROCESS_RE = /-(?:win64|win32|wingdk)-shipping$/i;

export function heuristicClassify(topic: string, processName: string, windowTitle: string): WindowVerdict {
  if (GAME_PROCESS_RE.test(processName)) {
    return { status: 'OFF_TASK', reason: `Tiến trình game ("${processName}")` };
  }
  const topicTokens = new Set(tokens(topic));
  const shared = tokens(windowTitle).find((token) => topicTokens.has(token));
  if (shared) {
    return { status: 'RELEVANT', reason: `Tiêu đề có từ khóa của chủ đề họp ("${shared}")` };
  }
  const haystack = `${processName} ${windowTitle}`;
  const leisure = findKeyword(LEISURE_HINTS, haystack);
  if (leisure) {
    return { status: 'OFF_TASK', reason: `Có dấu hiệu giải trí/làm việc riêng ("${leisure}")` };
  }
  const work = findKeyword(WORK_HINTS, haystack);
  if (work) {
    return { status: 'RELEVANT', reason: `Công cụ làm việc ("${work}")` };
  }
  return { status: 'RELEVANT', reason: 'Không có dấu hiệu xao nhãng rõ ràng' };
}

// ---------------------------------------------------------------------------
// Rule-based report extraction (Demo Mode)
// ---------------------------------------------------------------------------

const OPEN_RE = /(\?|chưa rõ|chưa chốt|chưa có kết luận|chưa thống nhất|cần làm rõ|bỏ ngỏ|để buổi sau|bàn tiếp|chưa quyết)/iu;
const DECISION_RE = /(chốt|quyết định|thống nhất|đồng ý|phê duyệt)/iu;
const PROPOSAL_RE = /(đề xuất|đề nghị|gợi ý)/iu;
const ACTION_RE =
  /^(.{1,40}?)\s+(?:sẽ|phụ trách|chịu trách nhiệm|đảm nhận|nhận làm|cần phải)\s+(.+)$/iu;
const DEADLINE_RE =
  /\s*,?\s*(?:trước|trong|vào|hạn chót|deadline|hạn)\s+((?:ngày\s+)?\d{1,2}(?:\/\d{1,2}(?:\/\d{2,4})?)?|thứ\s+(?:hai|ba|tư|năm|sáu|bảy|\d)(?:\s+tuần\s+(?:này|sau|tới))?|chủ nhật(?:\s+tuần\s+(?:này|sau|tới))?|tuần\s+(?:này|sau|tới)|cuối\s+(?:tuần|tháng)(?:\s+(?:này|sau|tới))?|hôm nay|ngày mai|tháng\s+(?:này|sau|tới|\d{1,2}))/iu;
const HIGH_RE = /(gấp|khẩn|ưu tiên cao|quan trọng|ngay lập tức|asap|blocker)/iu;
const LOW_RE = /(không gấp|ưu tiên thấp|khi rảnh|nếu có thời gian)/iu;
const SELF_WORDS = new Set(['mình', 'tôi', 'em', 'tớ']);
const GROUP_WORDS = new Set(['chúng ta', 'mọi người', 'chúng tôi', 'cả nhóm', 'team', 'nhóm', 'ai', 'cái này', 'việc này']);

function capitalize(value: string): string {
  return value ? value.charAt(0).toLocaleUpperCase('vi') + value.slice(1) : value;
}

function cleanClause(value: string): string {
  return value
    .replace(/,?\s*(việc này|cái này)\s+(ưu tiên cao|gấp|quan trọng|không gấp|ưu tiên thấp)\.?$/iu, '')
    .replace(/\s+(nhé|nha|nhá|ạ)\.?$/iu, '')
    .replace(/[.!,;:\s]+$/u, '')
    .trim();
}

function detectPriority(text: string): Priority {
  if (LOW_RE.test(text)) return 'Low';
  if (HIGH_RE.test(text)) return 'High';
  return 'Medium';
}

function extractAction(segment: TranscriptSegment, userName: string): RawActionItem | null {
  const text = normalizeText(segment.text).trim();
  if (text.includes('?')) return null;
  const match = text.match(ACTION_RE);
  if (!match) return null;
  const who = match[1].replace(/^(vậy|ok|còn|thì|rồi)[,\s]+/iu, '').trim();
  const whoLower = who.toLocaleLowerCase('vi');
  if (!who || who.split(/\s+/).length > 5 || GROUP_WORDS.has(whoLower) || /^ai\b/iu.test(who)) return null;

  let assignee = who;
  if (SELF_WORDS.has(whoLower)) assignee = parseNames(userName)[0] ?? 'Chưa phân công';

  let rest = match[2];
  let deadline = 'Chưa xác định';
  const deadlineMatch = rest.match(DEADLINE_RE);
  if (deadlineMatch) {
    deadline = capitalize(deadlineMatch[1].trim());
    rest = rest.replace(deadlineMatch[0], '');
  }
  const task = capitalize(cleanClause(rest));
  if (task.length < 4) return null;
  return {
    task,
    assignee: capitalize(assignee),
    deadline,
    priority: detectPriority(text),
    timestamp: formatClock(segment.offsetSec),
  };
}

export function heuristicReport(options: {
  title: string;
  userName: string;
  durationSec: number;
  transcript: TranscriptSegment[];
  bookmarks: Bookmark[];
}): RawReport {
  const segments = options.transcript.filter((seg) => seg.text.trim());
  if (segments.length === 0) {
    return {
      summary: 'Cuộc họp không ghi nhận được nội dung lời nói nên không có gì để tóm tắt.',
      keyPoints: options.bookmarks.filter((b) => b.note.trim()).map((b) => `Ghi chú [${formatClock(b.offsetSec)}]: ${b.note.trim()}`),
      decisions: [],
      openQuestions: [],
      actionItems: [],
    };
  }

  const decisions: string[] = [];
  const openQuestions: string[] = [];
  const actionItems: RawActionItem[] = [];
  const used = new Set<string>();

  for (const seg of segments) {
    const text = cleanClause(normalizeText(seg.text).trim());
    if (OPEN_RE.test(seg.text)) {
      openQuestions.push(capitalize(text));
      used.add(seg.id);
      continue;
    }
    const action = extractAction(seg, options.userName);
    if (action) {
      actionItems.push(action);
      used.add(seg.id);
      continue;
    }
    if (DECISION_RE.test(seg.text) && !PROPOSAL_RE.test(seg.text)) {
      decisions.push(capitalize(text));
      used.add(seg.id);
    }
  }

  const keyPoints: string[] = [];
  const pushPoint = (value: string) => {
    const point = capitalize(cleanClause(value));
    if (point && !keyPoints.includes(point)) keyPoints.push(point);
  };
  for (const seg of segments) if (seg.bookmarked) pushPoint(seg.text);
  for (const bookmark of options.bookmarks) {
    if (bookmark.note.trim()) pushPoint(`Ghi chú [${formatClock(bookmark.offsetSec)}]: ${bookmark.note.trim()}`);
  }
  for (const seg of segments) {
    if (keyPoints.length >= 6) break;
    if (!used.has(seg.id) && seg.text.trim().length >= 25) pushPoint(seg.text);
  }

  const minutes = Math.max(1, Math.round(options.durationSec / 60));
  const parts = [
    `Cuộc họp "${options.title}" kéo dài khoảng ${minutes} phút với ${segments.length} đoạn hội thoại được ghi nhận.`,
  ];
  if (keyPoints[0]) parts.push(`Nội dung nổi bật: ${keyPoints[0].replace(/[.!]+$/u, '')}.`);
  parts.push(
    `Đã chốt ${decisions.length} quyết định và giao ${actionItems.length} đầu việc` +
      (openQuestions.length ? `, còn ${openQuestions.length} vấn đề bỏ ngỏ.` : '.'),
  );

  return { summary: parts.join(' '), keyPoints, decisions, openQuestions, actionItems };
}
