import { GoogleGenAI, Type, type GenerateContentConfig, type Part, type Schema } from '@google/genai';
import type { Bookmark, ConnectionTestResult, Priority, TranscriptSegment } from '../shared/types';
import { formatClock } from '../shared/text';

export interface TranscribedLine {
  start: number;
  text: string;
}

export interface WindowVerdict {
  status: 'RELEVANT' | 'OFF_TASK';
  reason: string;
}

export interface RawActionItem {
  task: string;
  assignee: string;
  deadline: string;
  priority: Priority;
  timestamp: string;
}

export interface RawReport {
  summary: string;
  keyPoints: string[];
  decisions: string[];
  openQuestions: string[];
  actionItems: RawActionItem[];
}

const TIMEOUTS = {
  transcribe: 90_000,
  classify: 20_000,
  report: 240_000,
  test: 25_000,
};

/** Turns raw SDK / network errors into short Vietnamese messages for the UI. */
export function friendlyError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  const lower = raw.toLowerCase();
  if (lower.includes('api key not valid') || lower.includes('api_key_invalid') || lower.includes('invalid api key')) {
    return 'API Key không hợp lệ hoặc đã bị thu hồi.';
  }
  if (lower.includes('permission_denied') || lower.includes('403')) {
    return 'API Key không có quyền truy cập Gemini API (403).';
  }
  if (lower.includes('resource_exhausted') || lower.includes('429') || lower.includes('quota')) {
    return 'Đã vượt hạn mức (quota) của Gemini API. Hãy thử lại sau ít phút.';
  }
  if (lower.includes('no longer available')) {
    return 'Google đã ngừng mở model này cho tài khoản mới. Vào Cài đặt và chọn model "gemini-3.5-flash-lite" (hoặc "gemini-3.5-flash").';
  }
  if (lower.includes('404') || (lower.includes('not found') && lower.includes('model'))) {
    return 'Model không tồn tại hoặc tài khoản chưa được dùng model này. Vào Cài đặt và chọn model khác, ví dụ "gemini-3.5-flash-lite".';
  }
  if (lower.includes('quá thời gian') || lower.includes('timeout') || lower.includes('timed out')) {
    return 'Gemini phản hồi quá lâu (timeout). Hãy thử lại.';
  }
  if (
    lower.includes('fetch failed') ||
    lower.includes('enotfound') ||
    lower.includes('econnrefused') ||
    lower.includes('econnreset') ||
    lower.includes('network')
  ) {
    return 'Không kết nối được tới Gemini API. Kiểm tra kết nối Internet.';
  }
  if (lower.includes('503') || lower.includes('unavailable') || lower.includes('overloaded')) {
    return 'Máy chủ Gemini đang quá tải, hãy thử lại sau.';
  }
  if (lower.includes('safety') || lower.includes('blocked')) {
    return 'Gemini từ chối xử lý nội dung này (bộ lọc an toàn).';
  }
  return raw.length > 300 ? `${raw.slice(0, 300)}…` : raw;
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label}: quá thời gian chờ ${Math.round(ms / 1000)} giây`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

/** Parses JSON returned by the model, tolerating Markdown code fences and leading prose. */
export function parseModelJson<T>(text: string): T {
  const cleaned = text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const start = cleaned.search(/[[{]/);
    const end = Math.max(cleaned.lastIndexOf('}'), cleaned.lastIndexOf(']'));
    if (start !== -1 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1)) as T;
    }
    throw new Error('Gemini trả về dữ liệu không phải JSON hợp lệ.');
  }
}

/** Gemini 2.5 Flash models think by default; turning it off makes short tasks much faster. */
function fastThinking(model: string): Pick<GenerateContentConfig, 'thinkingConfig'> {
  return /gemini-2\.5-flash/i.test(model) ? { thinkingConfig: { thinkingBudget: 0 } } : {};
}

const transcriptSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    segments: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          start: { type: Type.NUMBER, description: 'Giây bắt đầu câu nói, tính từ đầu đoạn âm thanh.' },
          text: { type: Type.STRING, description: 'Nguyên văn câu nói bằng tiếng Việt.' },
        },
        required: ['start', 'text'],
        propertyOrdering: ['start', 'text'],
      },
    },
  },
  required: ['segments'],
};

const verdictSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    status: { type: Type.STRING, enum: ['RELEVANT', 'OFF_TASK'] },
    reason: { type: Type.STRING, description: 'Lý do ngắn gọn bằng tiếng Việt, tối đa 15 từ.' },
  },
  required: ['status', 'reason'],
  propertyOrdering: ['status', 'reason'],
};

const reportSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    summary: { type: Type.STRING },
    keyPoints: { type: Type.ARRAY, items: { type: Type.STRING } },
    decisions: { type: Type.ARRAY, items: { type: Type.STRING } },
    openQuestions: { type: Type.ARRAY, items: { type: Type.STRING } },
    actionItems: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          task: { type: Type.STRING },
          assignee: { type: Type.STRING },
          deadline: { type: Type.STRING },
          priority: { type: Type.STRING, enum: ['High', 'Medium', 'Low'] },
          timestamp: { type: Type.STRING, description: 'Mốc thời gian MM:SS trong bản chép lời.' },
        },
        required: ['task', 'assignee', 'deadline', 'priority', 'timestamp'],
        propertyOrdering: ['task', 'assignee', 'deadline', 'priority', 'timestamp'],
      },
    },
  },
  required: ['summary', 'keyPoints', 'decisions', 'openQuestions', 'actionItems'],
  propertyOrdering: ['summary', 'keyPoints', 'decisions', 'openQuestions', 'actionItems'],
};

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter(Boolean);
}

function asPriority(value: unknown): Priority {
  return value === 'High' || value === 'Low' ? value : 'Medium';
}

export class GeminiService {
  private client: GoogleGenAI | null = null;
  private clientKey = '';

  private getClient(apiKey: string): GoogleGenAI {
    const key = apiKey.trim();
    if (!key) throw new Error('Chưa cấu hình Gemini API Key. Vào Cài đặt để nhập key hoặc bật Chế độ Demo.');
    if (!this.client || this.clientKey !== key) {
      this.client = new GoogleGenAI({ apiKey: key });
      this.clientKey = key;
    }
    return this.client;
  }

  private async generateJson<T>(
    apiKey: string,
    model: string,
    parts: Part[],
    config: GenerateContentConfig,
    timeoutMs: number,
    label: string,
  ): Promise<T> {
    const client = this.getClient(apiKey);
    const response = await withTimeout(
      client.models.generateContent({
        model,
        contents: [{ role: 'user', parts }],
        config: { responseMimeType: 'application/json', ...config },
      }),
      timeoutMs,
      label,
    );
    const text = response.text;
    if (!text || !text.trim()) {
      throw new Error('Gemini không trả về nội dung (có thể bị bộ lọc an toàn chặn).');
    }
    return parseModelJson<T>(text);
  }

  async transcribe(options: {
    apiKey: string;
    model: string;
    audio: Buffer;
    mimeType: string;
    durationSec: number;
    topic: string;
    previousText: string;
  }): Promise<TranscribedLine[]> {
    const prompt = [
      'Bạn là hệ thống chép lời (speech-to-text) chuyên nghiệp cho các cuộc họp nói tiếng Việt.',
      `Hãy chép lại CHÍNH XÁC lời nói trong đoạn âm thanh dài khoảng ${Math.round(options.durationSec)} giây.`,
      'Quy tắc:',
      '- Mỗi phần tử trong "segments" là một câu hoặc một ý nói hoàn chỉnh, kèm "start" là số giây bắt đầu (tính từ đầu đoạn âm thanh này).',
      '- Viết tiếng Việt có dấu, đúng chính tả; giữ nguyên thuật ngữ tiếng Anh và tên riêng như được nói.',
      '- Không thêm, không tóm tắt, không bịa nội dung. Bỏ qua tiếng ồn, nhạc nền, tiếng "ừm/à" vô nghĩa.',
      '- Nếu không có lời nói rõ ràng, trả về "segments": [].',
      `Ngữ cảnh: chủ đề cuộc họp là "${options.topic}".`,
      options.previousText ? `Câu nói ngay trước đoạn này (chỉ để tham khảo, không chép lại): "${options.previousText}"` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const result = await this.generateJson<{ segments?: unknown }>(
      options.apiKey,
      options.model,
      [{ text: prompt }, { inlineData: { mimeType: options.mimeType, data: options.audio.toString('base64') } }],
      { responseSchema: transcriptSchema, temperature: 0, ...fastThinking(options.model) },
      TIMEOUTS.transcribe,
      'Chép lời',
    );

    const segments = Array.isArray(result.segments) ? result.segments : [];
    return segments
      .map((raw): TranscribedLine | null => {
        if (!raw || typeof raw !== 'object') return null;
        const record = raw as Record<string, unknown>;
        const text = typeof record.text === 'string' ? record.text.trim() : '';
        if (!text) return null;
        const startNum = typeof record.start === 'number' ? record.start : Number(record.start);
        const start = Number.isFinite(startNum) ? Math.min(Math.max(0, startNum), options.durationSec) : 0;
        return { start, text };
      })
      .filter((line): line is TranscribedLine => line !== null)
      .sort((a, b) => a.start - b.start);
  }

  async classifyWindow(options: {
    apiKey: string;
    model: string;
    topic: string;
    processName: string;
    windowTitle: string;
  }): Promise<WindowVerdict> {
    const prompt = [
      'Bạn là bộ phân loại giúp người dùng giữ tập trung trong cuộc họp trực tuyến.',
      `Chủ đề cuộc họp: "${options.topic}"`,
      `Ứng dụng đang mở (process): "${options.processName || 'không rõ'}"`,
      `Tiêu đề cửa sổ: "${options.windowTitle}"`,
      'Hãy xác định cửa sổ này phục vụ cuộc họp/công việc liên quan (RELEVANT) hay là làm việc riêng, giải trí, mua sắm, mạng xã hội không liên quan (OFF_TASK).',
      'Tài liệu kỹ thuật, công cụ lập trình, email công việc, tra cứu liên quan đến chủ đề được coi là RELEVANT.',
      'Trả về JSON {"status": "RELEVANT" | "OFF_TASK", "reason": "lý do ngắn bằng tiếng Việt"}.',
    ].join('\n');

    const result = await this.generateJson<{ status?: unknown; reason?: unknown }>(
      options.apiKey,
      options.model,
      [{ text: prompt }],
      { responseSchema: verdictSchema, temperature: 0, ...fastThinking(options.model) },
      TIMEOUTS.classify,
      'Phân loại cửa sổ',
    );
    const status = result.status === 'OFF_TASK' ? 'OFF_TASK' : 'RELEVANT';
    const reason = typeof result.reason === 'string' && result.reason.trim() ? result.reason.trim() : 'AI không nêu lý do';
    return { status, reason: reason.slice(0, 160) };
  }

  async generateReport(options: {
    apiKey: string;
    model: string;
    title: string;
    userName: string;
    durationSec: number;
    transcript: TranscriptSegment[];
    bookmarks: Bookmark[];
  }): Promise<RawReport> {
    const transcriptText = options.transcript
      .map((seg) => `[${formatClock(seg.offsetSec)}]${seg.bookmarked ? ' ⭐' : ''} ${seg.text}`)
      .join('\n');
    const bookmarkText = options.bookmarks.length
      ? options.bookmarks
          .map((b) => `- [${formatClock(b.offsetSec)}] ${b.note.trim() || '(đánh dấu nhanh, không ghi chú)'}`)
          .join('\n')
      : '- (không có)';

    const prompt = [
      'Bạn là thư ký cuộc họp chuyên nghiệp. Dựa trên bản chép lời bên dưới, hãy lập biên bản cuộc họp bằng TIẾNG VIỆT.',
      `Chủ đề: "${options.title}"`,
      `Thời lượng: ${formatClock(options.durationSec)} (phút:giây)`,
      options.userName ? `Người ghi biên bản: ${options.userName}` : '',
      '',
      'Yêu cầu từng trường:',
      '- summary: tóm tắt tổng quan trong 2-3 câu.',
      '- keyPoints: các điểm thảo luận chính, mỗi ý một câu ngắn. Ưu tiên các dòng có ⭐ và các mốc được bookmark.',
      '- decisions: chỉ các quyết định đã được chốt rõ ràng trong cuộc họp, không suy diễn.',
      '- openQuestions: câu hỏi hoặc vấn đề còn bỏ ngỏ, chưa có kết luận.',
      '- actionItems: các đầu việc cụ thể cần làm sau cuộc họp.',
      '  + assignee: tên người phụ trách nếu được nhắc, nếu không thì "Chưa phân công".',
      '  + deadline: hạn chót đúng như được nói (ví dụ "Thứ Sáu tuần này", "20/12"), nếu không có thì "Chưa xác định".',
      '  + priority: "High" nếu gấp/quan trọng/chặn việc khác, "Low" nếu không gấp, còn lại "Medium".',
      '  + timestamp: mốc MM:SS của câu nói nhắc tới đầu việc, lấy từ bản chép lời.',
      'Chỉ dùng thông tin có trong bản chép lời. Mục nào không có nội dung thì trả về mảng rỗng.',
      '',
      'Các mốc được người dùng bookmark:',
      bookmarkText,
      '',
      'Bản chép lời:',
      transcriptText,
    ]
      .filter((line) => line !== '')
      .join('\n');

    const result = await this.generateJson<Record<string, unknown>>(
      options.apiKey,
      options.model,
      [{ text: prompt }],
      { responseSchema: reportSchema, temperature: 0.3 },
      TIMEOUTS.report,
      'Tạo báo cáo',
    );

    const items = Array.isArray(result.actionItems) ? result.actionItems : [];
    return {
      summary: typeof result.summary === 'string' ? result.summary.trim() : '',
      keyPoints: asStringArray(result.keyPoints),
      decisions: asStringArray(result.decisions),
      openQuestions: asStringArray(result.openQuestions),
      actionItems: items
        .map((raw): RawActionItem | null => {
          if (!raw || typeof raw !== 'object') return null;
          const record = raw as Record<string, unknown>;
          const task = typeof record.task === 'string' ? record.task.trim() : '';
          if (!task) return null;
          const str = (key: string, fallback: string): string =>
            typeof record[key] === 'string' && (record[key] as string).trim() ? (record[key] as string).trim() : fallback;
          return {
            task,
            assignee: str('assignee', 'Chưa phân công'),
            deadline: str('deadline', 'Chưa xác định'),
            priority: asPriority(record.priority),
            timestamp: str('timestamp', '').replace(/^\[|\]$/g, ''),
          };
        })
        .filter((item): item is RawActionItem => item !== null),
    };
  }

  async testConnection(apiKey: string, model: string): Promise<ConnectionTestResult> {
    const started = Date.now();
    try {
      const client = this.getClient(apiKey);
      const response = await withTimeout(
        client.models.generateContent({
          model,
          contents: [{ role: 'user', parts: [{ text: 'Trả lời đúng một từ: OK' }] }],
          config: { temperature: 0, ...fastThinking(model) },
        }),
        TIMEOUTS.test,
        'Kiểm tra kết nối',
      );
      const reply = (response.text ?? '').trim();
      return {
        ok: true,
        message: `Kết nối thành công tới ${model}${reply ? ` (phản hồi: "${reply.slice(0, 40)}")` : ''}.`,
        latencyMs: Date.now() - started,
      };
    } catch (error) {
      return { ok: false, message: friendlyError(error), latencyMs: Date.now() - started };
    }
  }
}
