import { useMemo, useState } from 'react';
import { Bookmark, CalendarDays, CircleAlert, Clock, FlaskConical, History, ListTodo, MessageSquareText, Search, Trash2 } from 'lucide-react';
import type { MeetingSummary } from '../../shared/types';
import { useConfirm } from '../context/ConfirmContext';
import { useToast } from '../context/ToastContext';
import { useMeetingSummaries } from '../hooks/useMeetings';
import { api, errorMessage } from '../lib/api';
import { formatDuration, formatTime, relativeDay, scoreTone, TONE_BADGE } from '../lib/format';
import { Badge, EmptyState, PageHeader, Spinner } from '../components/ui';

function MeetingCard({ meeting, onOpen, onDelete }: { meeting: MeetingSummary; onOpen: () => void; onDelete: () => void }) {
  const tone = scoreTone(meeting.focusScore);
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.key === 'Enter') onOpen();
      }}
      className="card group cursor-pointer p-5 transition-colors hover:border-indigo-400/30 hover:bg-ink-800"
    >
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="truncate text-base font-semibold text-white">{meeting.title}</h3>
            {meeting.mock && (
              <Badge className="border-fuchsia-500/30 bg-fuchsia-500/10 text-fuchsia-300">
                <FlaskConical className="h-3 w-3" /> Demo
              </Badge>
            )}
            {meeting.recovered && <Badge className="border-amber-500/30 bg-amber-500/10 text-amber-300">Khôi phục</Badge>}
            {!meeting.hasReport && (
              <Badge className="border-rose-500/30 bg-rose-500/10 text-rose-300">
                <CircleAlert className="h-3 w-3" /> Chưa có báo cáo
              </Badge>
            )}
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400">
            <span className="inline-flex items-center gap-1">
              <CalendarDays className="h-3.5 w-3.5" /> {relativeDay(meeting.startedAt)} · {formatTime(meeting.startedAt)}
            </span>
            <span className="inline-flex items-center gap-1">
              <Clock className="h-3.5 w-3.5" /> {formatDuration(meeting.durationSec)}
            </span>
            <span className="inline-flex items-center gap-1">
              <MessageSquareText className="h-3.5 w-3.5" /> {meeting.segmentCount} đoạn
            </span>
            <span className="inline-flex items-center gap-1">
              <ListTodo className="h-3.5 w-3.5" /> {meeting.openActionItemCount}/{meeting.actionItemCount} việc chưa xong
            </span>
            {meeting.bookmarkCount > 0 && (
              <span className="inline-flex items-center gap-1">
                <Bookmark className="h-3.5 w-3.5" /> {meeting.bookmarkCount}
              </span>
            )}
          </div>
          {meeting.summary ? (
            <p className="mt-3 line-clamp-2 text-sm text-slate-300">{meeting.summary}</p>
          ) : meeting.reportError ? (
            <p className="mt-3 line-clamp-2 text-sm text-rose-300/80">{meeting.reportError}</p>
          ) : null}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-3">
          <div className={`rounded-xl border px-3 py-1.5 text-center ${TONE_BADGE[tone]}`}>
            <div className="text-lg font-bold leading-none">{meeting.focusScore}%</div>
            <div className="mt-0.5 text-[10px] uppercase tracking-wide opacity-80">Focus</div>
          </div>
          <button
            type="button"
            className="icon-btn opacity-0 transition-opacity hover:text-rose-400 group-hover:opacity-100"
            title="Xóa cuộc họp"
            onClick={(event) => {
              event.stopPropagation();
              onDelete();
            }}
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}

export function HistoryPage({ onOpenMeeting, onStartMeeting }: { onOpenMeeting: (id: string) => void; onStartMeeting: () => void }) {
  const { data: meetings, loading, error } = useMeetingSummaries();
  const confirm = useConfirm();
  const toast = useToast();
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('vi');
    if (!q) return meetings;
    return meetings.filter((m) => m.title.toLocaleLowerCase('vi').includes(q) || m.summary.toLocaleLowerCase('vi').includes(q));
  }, [meetings, query]);

  const stats = useMemo(() => {
    const totalSec = meetings.reduce((sum, m) => sum + m.durationSec, 0);
    const avgFocus = meetings.length ? Math.round(meetings.reduce((sum, m) => sum + m.focusScore, 0) / meetings.length) : 0;
    const openItems = meetings.reduce((sum, m) => sum + m.openActionItemCount, 0);
    return { totalSec, avgFocus, openItems };
  }, [meetings]);

  const remove = async (meeting: MeetingSummary) => {
    const ok = await confirm({
      title: 'Xóa cuộc họp?',
      message: `"${meeting.title}" cùng transcript, báo cáo, công việc và file ghi âm sẽ bị xóa vĩnh viễn.`,
      confirmLabel: 'Xóa vĩnh viễn',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await api.meetings.remove(meeting.id);
      toast.push({ kind: 'success', title: 'Đã xóa cuộc họp' });
    } catch (err) {
      toast.push({ kind: 'error', title: 'Không xóa được', message: errorMessage(err) });
    }
  };

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title="Lịch sử cuộc họp"
        description={
          meetings.length
            ? `${meetings.length} cuộc họp · ${formatDuration(stats.totalSec)} · Focus trung bình ${stats.avgFocus}% · ${stats.openItems} việc chưa xong`
            : 'Các cuộc họp đã kết thúc sẽ được lưu tại đây.'
        }
        actions={
          <div className="relative w-72">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
            <input className="input pl-9" placeholder="Tìm theo tiêu đề hoặc nội dung tóm tắt…" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
        }
      />
      <div className="flex-1 overflow-y-auto px-8 py-6">
        {loading ? (
          <div className="flex justify-center py-16 text-slate-400">
            <Spinner className="h-6 w-6" />
          </div>
        ) : error ? (
          <p className="text-sm text-rose-300">{error}</p>
        ) : meetings.length === 0 ? (
          <EmptyState
            icon={History}
            title="Chưa có cuộc họp nào"
            description="Bắt đầu một cuộc họp ở Phòng họp trực tiếp. Khi kết thúc, báo cáo AI và danh sách công việc sẽ xuất hiện ở đây."
            action={
              <button type="button" className="btn btn-primary" onClick={onStartMeeting}>
                Bắt đầu cuộc họp đầu tiên
              </button>
            }
          />
        ) : filtered.length === 0 ? (
          <p className="py-10 text-center text-sm text-slate-500">Không có cuộc họp nào khớp "{query}".</p>
        ) : (
          <div className="mx-auto grid max-w-5xl gap-3">
            {filtered.map((meeting) => (
              <MeetingCard key={meeting.id} meeting={meeting} onOpen={() => onOpenMeeting(meeting.id)} onDelete={() => void remove(meeting)} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
