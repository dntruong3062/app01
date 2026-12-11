import { useEffect, useMemo, useState } from 'react';
import {
  BellRing,
  Bookmark,
  CircleStop,
  FlaskConical,
  Headphones,
  KeyRound,
  Mic,
  MicVocal,
  MonitorSpeaker,
  PictureInPicture2,
  Play,
  Search,
  Sparkles,
  TriangleAlert,
  X,
  CircleX,
  type LucideIcon,
} from 'lucide-react';
import type { AudioSourceMode, FocusAlert, LiveSession } from '../../shared/types';
import { parseNames } from '../../shared/text';
import { useConfirm } from '../context/ConfirmContext';
import { useMeeting } from '../context/MeetingContext';
import { useElapsed } from '../hooks/useElapsed';
import { useSettings } from '../context/SettingsContext';
import { useToast } from '../context/ToastContext';
import { api, errorMessage } from '../lib/api';
import { formatClock } from '../lib/format';
import { FocusIndicator } from '../components/FocusIndicator';
import { LevelMeter } from '../components/LevelMeter';
import { TranscriptList } from '../components/TranscriptList';
import { PageHeader, Spinner } from '../components/ui';

const SOURCES: { id: AudioSourceMode; label: string; description: string; icon: LucideIcon }[] = [
  { id: 'mic', label: 'Micro', description: 'Chỉ thu giọng nói của bạn', icon: Mic },
  { id: 'system', label: 'Âm thanh hệ thống', description: 'Loa / Zoom / Meet / Teams', icon: MonitorSpeaker },
  { id: 'both', label: 'Cả hai', description: 'Micro + âm thanh hệ thống (khuyên dùng)', icon: Headphones },
];

function SetupForm({ onNavigateSettings }: { onNavigateSettings: () => void }) {
  const { settings } = useSettings();
  const { startMeeting, phase } = useMeeting();
  const [title, setTitle] = useState('');
  const [userName, setUserName] = useState('');
  const [source, setSource] = useState<AudioSourceMode>('both');
  const [touched, setTouched] = useState(false);
  const [initialized, setInitialized] = useState(false);

  useEffect(() => {
    if (settings && !initialized) {
      setUserName(settings.defaultUserName);
      setSource(settings.defaultAudioSource);
      setInitialized(true);
    }
  }, [settings, initialized]);

  const missingKey = settings ? !settings.mockMode && !settings.apiKey : false;
  const titleError = touched && !title.trim();
  const preparing = phase === 'preparing';

  const submit = async () => {
    setTouched(true);
    if (!title.trim() || missingKey) return;
    await startMeeting({ title: title.trim(), userName: userName.trim(), audioSource: source });
  };

  return (
    <div className="mx-auto w-full max-w-3xl px-8 py-8">
      {missingKey && (
        <div className="mb-6 flex items-start gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4">
          <KeyRound className="mt-0.5 h-5 w-5 shrink-0 text-amber-300" />
          <div className="flex-1 text-sm">
            <p className="font-semibold text-amber-100">Chưa có Gemini API Key</p>
            <p className="mt-0.5 text-amber-200/80">
              Nhập API Key để chép lời và tóm tắt bằng AI, hoặc bật Chế độ Demo để thử toàn bộ luồng họp mà không cần key.
            </p>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onNavigateSettings}>
            Mở Cài đặt
          </button>
        </div>
      )}
      {settings?.mockMode && (
        <div className="mb-6 flex items-start gap-3 rounded-2xl border border-fuchsia-500/30 bg-fuchsia-500/10 p-4 text-sm">
          <FlaskConical className="mt-0.5 h-5 w-5 shrink-0 text-fuchsia-300" />
          <p className="text-fuchsia-100/90">
            <span className="font-semibold text-fuchsia-100">Chế độ Demo đang bật.</span> Transcript là kịch bản mẫu sinh theo chủ đề và tên của
            bạn, báo cáo được trích xuất theo quy tắc. Theo dõi cửa sổ vẫn chạy thật. Không có lời gọi API nào được gửi đi.
          </p>
        </div>
      )}

      <form
        className="card space-y-6 p-6"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <div>
          <label className="label" htmlFor="meeting-title">
            Tiêu đề / Chủ đề cuộc họp <span className="text-rose-400">*</span>
          </label>
          <input
            id="meeting-title"
            className={`input text-base ${titleError ? 'border-rose-500 focus:border-rose-500 focus:ring-rose-500/25' : ''}`}
            placeholder="Ví dụ: Sprint planning tuần 50 - tính năng thanh toán"
            value={title}
            autoFocus
            onChange={(event) => setTitle(event.target.value)}
            onBlur={() => setTouched(true)}
          />
          <p className={`mt-1.5 text-xs ${titleError ? 'text-rose-400' : 'text-slate-500'}`}>
            {titleError ? 'Vui lòng nhập chủ đề cuộc họp.' : 'Bắt buộc. AI dùng chủ đề này làm ngữ cảnh để phân biệt cửa sổ liên quan và làm việc riêng.'}
          </p>
        </div>

        <div>
          <label className="label" htmlFor="meeting-user">
            Tên hoặc biệt danh của bạn
          </label>
          <input
            id="meeting-user"
            className="input"
            placeholder="Ví dụ: Trường, anh Trường, Truong"
            value={userName}
            onChange={(event) => setUserName(event.target.value)}
          />
          <p className="mt-1.5 text-xs text-slate-500">
            Ngăn cách nhiều cách gọi bằng dấu phẩy. Khi có người gọi tên bạn lúc bạn đang làm việc riêng, ứng dụng sẽ cảnh báo khẩn cấp.
            {parseNames(userName).length > 0 && (
              <span className="ml-1 text-slate-400">Đang lắng nghe: {parseNames(userName).join(' · ')}</span>
            )}
          </p>
        </div>

        <div>
          <span className="label">Nguồn âm thanh</span>
          <div className="grid grid-cols-3 gap-3">
            {SOURCES.map((option) => {
              const Icon = option.icon;
              const selected = option.id === source;
              return (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => setSource(option.id)}
                  className={`rounded-xl border p-4 text-left transition-colors ${
                    selected ? 'border-indigo-400/60 bg-indigo-500/10' : 'border-white/[0.06] bg-ink-900 hover:border-white/15'
                  }`}
                >
                  <Icon className={`h-5 w-5 ${selected ? 'text-indigo-300' : 'text-slate-400'}`} />
                  <div className="mt-2 text-sm font-semibold text-white">{option.label}</div>
                  <div className="mt-0.5 text-xs text-slate-400">{option.description}</div>
                </button>
              );
            })}
          </div>
          <p className="mt-2 text-xs text-slate-500">
            Âm thanh hệ thống được thu qua desktopCapturer (loopback) - hỗ trợ tốt nhất trên Windows. Mỗi {settings?.chunkSeconds ?? 20} giây âm
            thanh được gửi tới Gemini để chép lời tiếng Việt.
          </p>
        </div>

        <div className="flex items-center justify-between border-t border-white/[0.06] pt-5">
          <p className="text-xs text-slate-500">
            Cảnh báo xao nhãng sau {settings?.offTaskThresholdSec ?? 15} giây liên tục · Model {settings?.mockMode ? 'Demo' : settings?.model}
          </p>
          <button type="submit" className="btn btn-primary px-5 py-2.5 text-base" disabled={preparing || missingKey}>
            {preparing ? <Spinner className="h-5 w-5" /> : <Play className="h-5 w-5" />}
            {preparing ? 'Đang chuẩn bị…' : 'Bắt đầu họp'}
          </button>
        </div>
      </form>
    </div>
  );
}

function AlertBanner({ alert, onDismiss }: { alert: FocusAlert; onDismiss: () => void }) {
  const urgent = alert.kind === 'name-mention';
  return (
    <div
      className={`mx-8 mt-4 flex animate-fade-in items-start gap-3 rounded-2xl border p-4 ${
        urgent ? 'border-fuchsia-500/40 bg-fuchsia-500/15' : 'border-rose-500/40 bg-rose-500/15'
      }`}
    >
      {urgent ? <BellRing className="mt-0.5 h-5 w-5 shrink-0 text-fuchsia-300" /> : <TriangleAlert className="mt-0.5 h-5 w-5 shrink-0 text-rose-300" />}
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-white">{alert.title}</p>
        <p className="mt-0.5 text-sm text-slate-200">{alert.message}</p>
      </div>
      <button type="button" className="icon-btn" onClick={onDismiss} aria-label="Đóng cảnh báo">
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}

function SessionStatusLine({ session }: { session: LiveSession }) {
  if (session.status === 'finalizing') {
    return (
      <span className="inline-flex items-center gap-2 text-amber-300">
        <Spinner /> Đang chép lời các đoạn cuối…
      </span>
    );
  }
  if (session.status === 'summarizing') {
    return (
      <span className="inline-flex items-center gap-2 text-indigo-300">
        <Spinner /> {session.mock ? 'Đang trích xuất báo cáo (Demo)…' : 'Gemini đang tóm tắt và trích xuất công việc…'}
      </span>
    );
  }
  if (session.pendingChunks > 0) {
    return (
      <span className="inline-flex items-center gap-2 text-slate-400">
        <Spinner className="h-3.5 w-3.5" /> Đang chép lời {session.pendingChunks} đoạn…
      </span>
    );
  }
  return <span className="text-slate-500">Đã xử lý {session.processedChunks} đoạn âm thanh</span>;
}

function ActiveMeeting({ session }: { session: LiveSession }) {
  const { level, phase, audio, focus, latestAlert, dismissAlert, widgetVisible, stopMeeting, cancelMeeting, addBookmark, toggleWidget, orphaned } =
    useMeeting();
  const confirm = useConfirm();
  const toast = useToast();
  const elapsed = useElapsed(session.startedAt);
  const [note, setNote] = useState('');
  const [query, setQuery] = useState('');
  const names = useMemo(() => parseNames(session.userName), [session.userName]);
  const busy = phase === 'stopping' || session.status !== 'recording';

  const onStop = async () => {
    const ok = await confirm({
      title: 'Kết thúc cuộc họp?',
      message: 'Ứng dụng sẽ chép lời đoạn cuối, tạo báo cáo AI (tóm tắt, quyết định, công việc) và lưu vào Lịch sử.',
      confirmLabel: 'Kết thúc & tạo báo cáo',
    });
    if (ok) await stopMeeting();
  };

  const onCancel = async () => {
    const ok = await confirm({
      title: 'Hủy cuộc họp này?',
      message: 'Toàn bộ bản ghi âm, transcript và bookmark của cuộc họp đang diễn ra sẽ bị xóa và không lưu vào Lịch sử.',
      confirmLabel: 'Hủy & xóa',
      tone: 'danger',
    });
    if (ok) await cancelMeeting();
  };

  const onBookmark = async () => {
    await addBookmark(note);
    setNote('');
  };

  const runDemo = async (action: () => Promise<void>, title: string) => {
    try {
      await action();
      toast.push({ kind: 'info', title, durationMs: 3000 });
    } catch (error) {
      toast.push({ kind: 'error', title: 'Không chạy được mô phỏng', message: errorMessage(error) });
    }
  };

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title={session.title}
        description={`${session.userName ? `${session.userName} · ` : ''}${
          session.audioSource === 'both' ? 'Micro + âm thanh hệ thống' : session.audioSource === 'mic' ? 'Micro' : 'Âm thanh hệ thống'
        }${session.mock ? ' · Chế độ Demo' : ''}`}
        actions={
          <>
            <button type="button" className={`btn ${widgetVisible ? 'btn-secondary' : 'btn-ghost'}`} onClick={() => void toggleWidget()}>
              <PictureInPicture2 className="h-4 w-4" />
              {widgetVisible ? 'Ẩn cửa sổ nổi' : 'Hiện cửa sổ nổi'}
            </button>
            <button type="button" className="btn btn-ghost text-slate-400" disabled={busy} onClick={() => void onCancel()}>
              <CircleX className="h-4 w-4" /> Hủy họp
            </button>
            <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void onStop()}>
              {phase === 'stopping' ? <Spinner /> : <CircleStop className="h-4 w-4" />}
              Kết thúc cuộc họp
            </button>
          </>
        }
      />

      {latestAlert && <AlertBanner alert={latestAlert} onDismiss={dismissAlert} />}
      {orphaned && (
        <div className="mx-8 mt-4 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-100">
          Cửa sổ vừa được tải lại nên bộ ghi âm đã dừng. Transcript đã có vẫn được giữ - bấm <b>Kết thúc cuộc họp</b> để lưu và tạo báo cáo.
        </div>
      )}

      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_360px] gap-6 px-8 py-6">
        <section className="card flex min-h-0 flex-col p-5">
          <div className="mb-4 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <MicVocal className="h-4 w-4 text-indigo-300" />
              <h2 className="text-sm font-semibold text-white">Live Transcript</h2>
              <span className="text-xs text-slate-500">({session.transcript.length} đoạn)</span>
            </div>
            <div className="relative w-60">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <input className="input py-1.5 pl-9" placeholder="Tìm trong transcript…" value={query} onChange={(event) => setQuery(event.target.value)} />
            </div>
          </div>
          <div className="min-h-0 flex-1">
            <TranscriptList
              segments={session.transcript}
              bookmarks={session.bookmarks}
              names={names}
              query={query}
              editable
              autoScroll
              emptyText={`Đang lắng nghe… Đoạn chép lời đầu tiên sẽ xuất hiện sau khoảng ${session.chunkSeconds} giây.`}
              onToggleBookmark={async (segment) => {
                try {
                  await api.meeting.updateSegment(segment.id, { bookmarked: !segment.bookmarked });
                } catch (error) {
                  toast.push({ kind: 'error', title: 'Không cập nhật được', message: errorMessage(error) });
                }
              }}
              onEditText={async (segment, text) => {
                try {
                  await api.meeting.updateSegment(segment.id, { text });
                } catch (error) {
                  toast.push({ kind: 'error', title: 'Không lưu được chỉnh sửa', message: errorMessage(error) });
                  throw error;
                }
              }}
              onRemoveBookmark={(bookmark) => api.meeting.removeBookmark(bookmark.id)}
            />
          </div>
          <div className="mt-3 border-t border-white/[0.06] pt-3 text-xs">
            <SessionStatusLine session={session} />
            {session.lastError && <p className="mt-1 text-rose-300">{session.lastError}</p>}
          </div>
        </section>

        <aside className="flex min-h-0 flex-col gap-4 overflow-y-auto">
          <div className="card p-5">
            <div className="flex items-baseline justify-between">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-400">Thời gian họp</span>
              <span className="flex items-center gap-1.5 text-xs text-rose-300">
                <span className="h-2 w-2 animate-pulse rounded-full bg-rose-400" /> REC
              </span>
            </div>
            <div className="mt-1 font-mono text-4xl font-semibold tracking-tight text-white">{formatClock(elapsed)}</div>
            <div className="mt-4">
              <LevelMeter level={level} disabled={audio?.simulated} />
              <p className="mt-1.5 text-xs text-slate-500">
                {audio?.simulated
                  ? 'Demo không có thiết bị âm thanh - transcript dùng kịch bản mẫu.'
                  : `Nguồn: ${[audio?.mic ? 'Micro' : '', audio?.system ? 'Âm thanh hệ thống' : ''].filter(Boolean).join(' + ') || '-'}`}
              </p>
            </div>
          </div>

          <div className="card p-5">
            <div className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-400">
              <Bookmark className="h-4 w-4" /> Bookmark nhanh
            </div>
            <div className="flex gap-2">
              <input
                className="input"
                placeholder="Ghi chú (không bắt buộc)"
                value={note}
                onChange={(event) => setNote(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') void onBookmark();
                }}
              />
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void onBookmark()}>
                <Bookmark className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-2 text-xs text-slate-500">
              Đánh dấu đoạn đang nói là quan trọng. Đã có {session.bookmarks.length} bookmark · {session.transcript.filter((s) => s.bookmarked).length} đoạn
              gắn sao.
            </p>
          </div>

          <FocusIndicator status={focus} />

          {session.nameMentions.length > 0 && (
            <div className="card p-5">
              <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-400">
                <BellRing className="h-4 w-4" /> Lần được gọi tên ({session.nameMentions.length})
              </div>
              <ul className="space-y-2">
                {session.nameMentions.slice(-4).map((mention) => (
                  <li key={mention.id} className="text-xs text-slate-300">
                    <span className="font-mono text-fuchsia-300">[{formatClock(mention.offsetSec)}]</span> {mention.text}
                    {mention.alerted && <span className="ml-1 text-rose-300">· đã cảnh báo</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {session.mock && (
            <div className="card border-fuchsia-500/20 p-5">
              <div className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-fuchsia-300">
                <Sparkles className="h-4 w-4" /> Bảng điều khiển Demo
              </div>
              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  className="btn btn-secondary justify-start"
                  disabled={busy}
                  onClick={() => void runDemo(() => api.meeting.simulateDistraction(), 'Đang mô phỏng mở YouTube - cảnh báo sẽ bật sau ngưỡng')}
                >
                  <TriangleAlert className="h-4 w-4 text-rose-300" /> Giả lập mở YouTube trong giờ họp
                </button>
                <button
                  type="button"
                  className="btn btn-secondary justify-start"
                  disabled={busy}
                  onClick={() => void runDemo(() => api.meeting.simulateMention(), 'Đã chèn câu gọi tên bạn vào transcript')}
                >
                  <BellRing className="h-4 w-4 text-fuchsia-300" /> Giả lập có người gọi tên bạn
                </button>
              </div>
            </div>
          )}
        </aside>
      </div>

      {session.status !== 'recording' && (
        <div className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-ink-950/60 backdrop-blur-sm">
          <div className="card flex items-center gap-4 px-6 py-5">
            <Spinner className="h-6 w-6 text-indigo-300" />
            <div>
              <p className="text-sm font-semibold text-white">Đang hoàn tất cuộc họp</p>
              <p className="text-xs text-slate-400">
                <SessionStatusLine session={session} />
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function LiveMeetingPage({ onNavigateSettings }: { onNavigateSettings: () => void }) {
  const { session } = useMeeting();
  if (session) return <ActiveMeeting session={session} />;
  return (
    <div className="h-full overflow-y-auto">
      <PageHeader title="Phòng họp trực tiếp" description="Ghi âm, chép lời tiếng Việt theo thời gian thực và giữ bạn tập trung trong suốt cuộc họp." />
      <SetupForm onNavigateSettings={onNavigateSettings} />
    </div>
  );
}
