import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  BellRing,
  Brain,
  CircleCheck,
  CircleX,
  ExternalLink,
  Eye,
  EyeOff,
  FlaskConical,
  FolderOpen,
  HardDrive,
  KeyRound,
  Mic,
  Plus,
  RotateCcw,
  Save,
  ShieldCheck,
  ShieldX,
  Video,
  Wifi,
  X,
  type LucideIcon,
} from 'lucide-react';
import type { AppInfo, AppSettings, AudioSourceMode, ConnectionTestResult } from '../../shared/types';
import { LIMITS, SUPPORTED_MODELS, normalizeModelId } from '../../shared/defaults';
import { useConfirm } from '../context/ConfirmContext';
import { useMeeting } from '../context/MeetingContext';
import { useSettings } from '../context/SettingsContext';
import { useToast } from '../context/ToastContext';
import { api, errorMessage } from '../lib/api';
import { PageHeader, Spinner, Toggle } from '../components/ui';

const CUSTOM_MODEL = '__custom__';

function Section({ icon: Icon, title, description, children }: { icon: LucideIcon; title: string; description?: string; children: ReactNode }) {
  return (
    <section className="card p-6">
      <div className="mb-5 flex items-start gap-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-300">
          <Icon className="h-5 w-5" />
        </div>
        <div>
          <h2 className="text-base font-semibold text-white">{title}</h2>
          {description && <p className="mt-0.5 text-sm text-slate-400">{description}</p>}
        </div>
      </div>
      <div className="space-y-5">{children}</div>
    </section>
  );
}

function KeywordEditor({
  title,
  description,
  icon: Icon,
  accent,
  values,
  onChange,
}: {
  title: string;
  description: string;
  icon: LucideIcon;
  accent: string;
  values: string[];
  onChange: (values: string[]) => void;
}) {
  const [input, setInput] = useState('');

  const add = () => {
    const existing = new Set(values.map((v) => v.toLowerCase()));
    const additions: string[] = [];
    for (const raw of input.split(',')) {
      const value = raw.trim();
      if (value && !existing.has(value.toLowerCase())) {
        existing.add(value.toLowerCase());
        additions.push(value);
      }
    }
    if (additions.length) onChange([...values, ...additions]);
    setInput('');
  };

  return (
    <div className="rounded-xl border border-white/[0.06] bg-ink-900/60 p-4">
      <div className="flex items-center gap-2">
        <Icon className={`h-4 w-4 ${accent}`} />
        <h3 className="text-sm font-semibold text-white">{title}</h3>
        <span className="text-xs text-slate-500">({values.length})</span>
      </div>
      <p className="mt-1 text-xs text-slate-400">{description}</p>
      <div className="mt-3 flex gap-2">
        <input
          className="input py-1.5"
          placeholder="Thêm từ khóa, ngăn cách bằng dấu phẩy…"
          value={input}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              add();
            }
          }}
        />
        <button type="button" className="btn btn-secondary btn-sm" onClick={add} disabled={!input.trim()}>
          <Plus className="h-4 w-4" /> Thêm
        </button>
      </div>
      <div className="mt-3 flex max-h-44 flex-wrap gap-1.5 overflow-y-auto">
        {values.length === 0 && <span className="text-xs text-slate-500">Danh sách trống.</span>}
        {values.map((value) => (
          <span key={value} className="chip">
            {value}
            <button
              type="button"
              className="-mr-1 rounded-full p-0.5 text-slate-400 hover:bg-white/10 hover:text-white"
              onClick={() => onChange(values.filter((v) => v !== value))}
              aria-label={`Xóa ${value}`}
            >
              <X className="h-3 w-3" />
            </button>
          </span>
        ))}
      </div>
    </div>
  );
}

export function SettingsPage() {
  const { settings, save, resetRules } = useSettings();
  const { session } = useMeeting();
  const toast = useToast();
  const confirm = useConfirm();
  const [draft, setDraft] = useState<AppSettings | null>(null);
  const [showKey, setShowKey] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<ConnectionTestResult | null>(null);
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [customModelMode, setCustomModelMode] = useState(false);

  useEffect(() => {
    if (settings && !draft) {
      setDraft(settings);
      setCustomModelMode(!SUPPORTED_MODELS.some((m) => m.id === settings.model));
    }
  }, [settings, draft]);

  useEffect(() => {
    void api.app.getInfo().then(setInfo);
  }, []);

  const dirty = useMemo(() => Boolean(settings && draft && JSON.stringify(settings) !== JSON.stringify(draft)), [settings, draft]);

  if (!draft || !settings) {
    return (
      <div className="flex h-full items-center justify-center text-slate-400">
        <Spinner className="h-6 w-6" />
      </div>
    );
  }

  const update = <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => {
    setDraft((current) => (current ? { ...current, [key]: value } : current));
  };

  const saveAll = async () => {
    if (!draft.model.trim()) {
      toast.push({ kind: 'error', title: 'Tên model không được để trống' });
      return;
    }
    const model = normalizeModelId(draft.model);
    if (!model) {
      toast.push({
        kind: 'error',
        title: 'Tên model không hợp lệ',
        message: 'Tên model bắt đầu bằng "gemini-", ví dụ "gemini-3.5-flash-lite". Tên project Google Cloud (gen-lang-client-…) không phải tên model.',
      });
      return;
    }
    setSaving(true);
    try {
      const next = await save({ ...draft, model });
      setDraft(next);
      toast.push({ kind: 'success', title: 'Đã lưu cài đặt', durationMs: 2500 });
    } catch (error) {
      toast.push({ kind: 'error', title: 'Không lưu được cài đặt', message: errorMessage(error) });
    } finally {
      setSaving(false);
    }
  };

  const testConnection = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      setTestResult(await api.settings.testConnection({ apiKey: draft.apiKey, model: draft.model }));
    } catch (error) {
      setTestResult({ ok: false, message: errorMessage(error), latencyMs: 0 });
    } finally {
      setTesting(false);
    }
  };

  const restoreRules = async () => {
    const ok = await confirm({
      title: 'Khôi phục quy tắc mặc định?',
      message: 'Whitelist, Blacklist và danh sách ứng dụng họp sẽ được đặt lại về mặc định. Các thay đổi chưa lưu khác vẫn được giữ.',
      confirmLabel: 'Khôi phục',
    });
    if (!ok) return;
    try {
      const next = await resetRules();
      setDraft((current) =>
        current ? { ...current, whitelist: next.whitelist, blacklist: next.blacklist, meetingApps: next.meetingApps } : current,
      );
      toast.push({ kind: 'success', title: 'Đã khôi phục quy tắc mặc định', durationMs: 2500 });
    } catch (error) {
      toast.push({ kind: 'error', title: 'Không khôi phục được', message: errorMessage(error) });
    }
  };

  const modelSelectValue = customModelMode ? CUSTOM_MODEL : draft.model;

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title="Cài đặt & Quy tắc tập trung"
        description="Cấu hình Gemini AI, ghi âm, Smart Focus Guardian và quy tắc phân loại cửa sổ."
        actions={
          session ? <span className="text-xs text-amber-300">Đang họp: thay đổi quy tắc được áp dụng ngay sau khi lưu.</span> : undefined
        }
      />
      <div className="flex-1 overflow-y-auto px-8 py-6">
        <div className="mx-auto max-w-4xl space-y-6 pb-24">
          <Section icon={KeyRound} title="Gemini AI" description="API Key được mã hóa bằng khóa của hệ điều hành và chỉ lưu trên máy này.">
            <div>
              <label className="label" htmlFor="api-key">
                Gemini API Key
              </label>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <input
                    id="api-key"
                    className="input pr-10 font-mono"
                    type={showKey ? 'text' : 'password'}
                    placeholder="Dán API Key (dạng AIza… hoặc AQ.…)"
                    value={draft.apiKey}
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(event) => {
                      update('apiKey', event.target.value.trim());
                      setTestResult(null);
                    }}
                  />
                  <button
                    type="button"
                    className="icon-btn absolute right-1 top-1/2 h-8 w-8 -translate-y-1/2"
                    onClick={() => setShowKey((v) => !v)}
                    aria-label={showKey ? 'Ẩn key' : 'Hiện key'}
                  >
                    {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                <button type="button" className="btn btn-secondary" disabled={testing || !draft.apiKey} onClick={() => void testConnection()}>
                  {testing ? <Spinner /> : <Wifi className="h-4 w-4" />} Kiểm tra kết nối
                </button>
              </div>
              <p className="mt-1.5 text-xs text-slate-500">
                Lấy key miễn phí tại{' '}
                <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-indigo-300 hover:underline">
                  Google AI Studio <ExternalLink className="h-3 w-3" />
                </a>
                , dán vào ô trên rồi bấm <b>Lưu thay đổi</b>.
              </p>
              {testResult && (
                <div
                  className={`mt-3 flex items-start gap-2 rounded-xl px-3 py-2 text-sm ${
                    testResult.ok ? 'bg-emerald-500/10 text-emerald-200' : 'bg-rose-500/10 text-rose-200'
                  }`}
                >
                  {testResult.ok ? <CircleCheck className="mt-0.5 h-4 w-4 shrink-0" /> : <CircleX className="mt-0.5 h-4 w-4 shrink-0" />}
                  <span>
                    {testResult.message}
                    {testResult.latencyMs > 0 && <span className="ml-1 text-xs opacity-70">({testResult.latencyMs} ms)</span>}
                  </span>
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="label" htmlFor="model">
                  Model
                </label>
                <select
                  id="model"
                  className="input"
                  value={modelSelectValue}
                  onChange={(event) => {
                    if (event.target.value === CUSTOM_MODEL) {
                      setCustomModelMode(true);
                    } else {
                      setCustomModelMode(false);
                      update('model', event.target.value);
                    }
                    setTestResult(null);
                  }}
                >
                  {SUPPORTED_MODELS.map((model) => (
                    <option key={model.id} value={model.id}>
                      {model.label}
                    </option>
                  ))}
                  <option value={CUSTOM_MODEL}>Model khác (nhập tên)…</option>
                </select>
              </div>
              {customModelMode && (
                <div>
                  <label className="label" htmlFor="custom-model">
                    Tên model
                  </label>
                  <input
                    id="custom-model"
                    className="input font-mono"
                    placeholder="vd: gemini-3.5-flash"
                    value={draft.model}
                    onChange={(event) => update('model', event.target.value.trim())}
                  />
                  {draft.model.trim() !== '' && !normalizeModelId(draft.model) && (
                    <p className="mt-1.5 text-xs text-rose-400">
                      Đây không phải tên model. Tên model bắt đầu bằng "gemini-", ví dụ gemini-3.5-flash-lite.
                    </p>
                  )}
                </div>
              )}
            </div>
          </Section>

          <Section icon={FlaskConical} title="Chế độ Demo (Mock Mode)" description="Bấm thử toàn bộ luồng họp mà không cần API Key.">
            <Toggle
              checked={draft.mockMode}
              onChange={(value) => update('mockMode', value)}
              label="Bật Chế độ Demo"
              description="Transcript dùng kịch bản tiếng Việt mẫu theo chủ đề và tên của bạn; báo cáo được trích xuất bằng quy tắc; theo dõi cửa sổ vẫn chạy thật. Có thêm nút giả lập xao nhãng và gọi tên trong phòng họp. Không gửi dữ liệu lên Internet."
            />
          </Section>

          <Section icon={Mic} title="Ghi âm & chép lời">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="label" htmlFor="default-name">
                  Tên / biệt danh mặc định
                </label>
                <input
                  id="default-name"
                  className="input"
                  placeholder="Ví dụ: Trường, anh Trường"
                  value={draft.defaultUserName}
                  onChange={(event) => update('defaultUserName', event.target.value)}
                />
              </div>
              <div>
                <label className="label" htmlFor="default-source">
                  Nguồn âm thanh mặc định
                </label>
                <select
                  id="default-source"
                  className="input"
                  value={draft.defaultAudioSource}
                  onChange={(event) => update('defaultAudioSource', event.target.value as AudioSourceMode)}
                >
                  <option value="both">Micro + âm thanh hệ thống</option>
                  <option value="mic">Chỉ micro</option>
                  <option value="system">Chỉ âm thanh hệ thống</option>
                </select>
              </div>
            </div>
            <div>
              <label className="label" htmlFor="chunk">
                Độ dài mỗi đoạn gửi AI: <span className="text-white">{draft.chunkSeconds} giây</span>
              </label>
              <input
                id="chunk"
                type="range"
                className="w-full accent-indigo-500"
                min={LIMITS.chunkSeconds.min}
                max={LIMITS.chunkSeconds.max}
                step={5}
                value={draft.chunkSeconds}
                onChange={(event) => update('chunkSeconds', Number(event.target.value))}
              />
              <p className="mt-1 text-xs text-slate-500">Mặc định 20 giây. Đoạn ngắn hiển thị nhanh hơn, đoạn dài chép lời liền mạch hơn. Áp dụng từ cuộc họp tiếp theo.</p>
            </div>
            <Toggle
              checked={draft.autoShowWidget}
              onChange={(value) => update('autoShowWidget', value)}
              label="Tự hiện cửa sổ nổi khi bắt đầu họp"
              description="Widget nhỏ luôn nằm trên cùng: thời gian họp, đèn tập trung, nút Bookmark và Dừng họp."
            />
          </Section>

          <Section icon={Brain} title="Smart Focus Guardian" description="Theo dõi cửa sổ đang mở mỗi 2 giây trong suốt cuộc họp.">
            <div>
              <label className="label" htmlFor="threshold">
                Ngưỡng cảnh báo làm việc riêng: <span className="text-white">{draft.offTaskThresholdSec} giây</span>
              </label>
              <input
                id="threshold"
                type="range"
                className="w-full accent-indigo-500"
                min={LIMITS.offTaskThresholdSec.min}
                max={120}
                step={5}
                value={Math.min(120, draft.offTaskThresholdSec)}
                onChange={(event) => update('offTaskThresholdSec', Number(event.target.value))}
              />
              <p className="mt-1 text-xs text-slate-500">Chống báo giả: chỉ cảnh báo khi trạng thái làm việc riêng kéo dài liên tục quá ngưỡng này.</p>
            </div>
            <Toggle
              checked={draft.aiClassification}
              onChange={(value) => update('aiClassification', value)}
              label="Phân loại ngữ cảnh bằng AI (Tầng 2)"
              description="Cửa sổ không khớp Whitelist/Blacklist được gửi (chủ đề họp, tên ứng dụng, tiêu đề cửa sổ) cho Gemini phân loại. Kết quả được cache theo tiêu đề trong suốt phiên họp. Tắt để dùng bộ phân loại từ khóa offline."
            />
            <Toggle
              checked={draft.notificationsEnabled}
              onChange={(value) => update('notificationsEnabled', value)}
              label="Thông báo hệ điều hành"
              description="Bắn thông báo native khi làm việc riêng quá ngưỡng hoặc khi có người gọi tên bạn."
            />
            <Toggle
              checked={draft.nameMentionAlerts}
              onChange={(value) => update('nameMentionAlerts', value)}
              label="Cảnh báo khẩn khi bị gọi tên"
              description="Khi transcript mới chứa tên của bạn trong lúc bạn đang làm việc riêng hoặc không mở cửa sổ họp."
            />
          </Section>

          <Section icon={ShieldCheck} title="Quy tắc tập trung (Tầng 1)" description="So khớp nguyên từ, không phân biệt hoa thường, với tên tiến trình và tiêu đề cửa sổ. Blacklist được kiểm tra trước Whitelist.">
            <KeywordEditor
              title="Whitelist - được coi là đang họp / làm việc"
              description="Ví dụ: Zoom, Microsoft Teams, Google Meet, Visual Studio Code, Notion, PowerPoint."
              icon={ShieldCheck}
              accent="text-emerald-300"
              values={draft.whitelist}
              onChange={(values) => update('whitelist', values)}
            />
            <KeywordEditor
              title="Blacklist - làm việc riêng"
              description="Ví dụ: Facebook, YouTube, TikTok, Shopee, Steam, game."
              icon={ShieldX}
              accent="text-rose-300"
              values={draft.blacklist}
              onChange={(values) => update('blacklist', values)}
            />
            <KeywordEditor
              title="Cửa sổ họp - dùng cho cảnh báo gọi tên"
              description="Nếu bạn không ở một trong các cửa sổ này khi bị gọi tên, ứng dụng sẽ cảnh báo khẩn."
              icon={Video}
              accent="text-sky-300"
              values={draft.meetingApps}
              onChange={(values) => update('meetingApps', values)}
            />
            <button type="button" className="btn btn-ghost" onClick={() => void restoreRules()}>
              <RotateCcw className="h-4 w-4" /> Khôi phục quy tắc mặc định
            </button>
          </Section>

          <Section icon={HardDrive} title="Dữ liệu cục bộ" description="Mọi cuộc họp, transcript và bản ghi âm chỉ lưu trên máy của bạn.">
            {info && (
              <dl className="grid grid-cols-[160px_1fr] gap-x-4 gap-y-2 text-sm">
                <dt className="text-slate-400">Cơ sở dữ liệu</dt>
                <dd className="break-all font-mono text-xs text-slate-300">{info.databasePath}</dd>
                <dt className="text-slate-400">Bản ghi âm</dt>
                <dd className="break-all font-mono text-xs text-slate-300">{info.recordingsPath}</dd>
                <dt className="text-slate-400">Phiên bản</dt>
                <dd className="text-xs text-slate-300">
                  MeetPulse AI {info.version} · Electron {info.electronVersion} · {info.platform}
                </dd>
              </dl>
            )}
            <button type="button" className="btn btn-secondary" onClick={() => void api.app.openDataFolder()}>
              <FolderOpen className="h-4 w-4" /> Mở thư mục dữ liệu
            </button>
          </Section>

          <p className="flex items-center justify-center gap-2 text-xs text-slate-600">
            <BellRing className="h-3.5 w-3.5" /> Thông báo trên Windows có thể bị ẩn khi bật Focus Assist / Không làm phiền.
          </p>
        </div>
      </div>

      {dirty && (
        <div className="border-t border-white/[0.06] bg-ink-950/95 px-8 py-3 backdrop-blur">
          <div className="mx-auto flex max-w-4xl items-center justify-between">
            <span className="text-sm text-amber-200">Bạn có thay đổi chưa lưu.</span>
            <div className="flex gap-2">
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  setDraft(settings);
                  setCustomModelMode(!SUPPORTED_MODELS.some((m) => m.id === settings.model));
                }}
              >
                Hoàn tác
              </button>
              <button type="button" className="btn btn-primary" disabled={saving} onClick={() => void saveAll()}>
                {saving ? <Spinner /> : <Save className="h-4 w-4" />} Lưu thay đổi
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
