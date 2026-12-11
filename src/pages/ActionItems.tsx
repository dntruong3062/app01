import { useMemo, useState } from 'react';
import { CircleCheck, Flame, ListChecks, ListTodo, Search, Sheet, FileDown } from 'lucide-react';
import type { Priority } from '../../shared/types';
import { useConfirm } from '../context/ConfirmContext';
import { useToast } from '../context/ToastContext';
import { useAllActionItems } from '../hooks/useMeetings';
import { api, errorMessage } from '../lib/api';
import { actionItemsToCsv, actionItemsToMarkdown, exportFileName, PRIORITY_LABEL } from '../lib/exporters';
import { formatDate } from '../lib/format';
import { ActionItemsTable } from '../components/ActionItemsTable';
import { EmptyState, PageHeader, Spinner, StatTile } from '../components/ui';

type StatusFilter = 'all' | 'open' | 'done';
type PriorityFilter = 'all' | Priority;
type SortMode = 'meeting' | 'priority';

const PRIORITY_RANK: Record<Priority, number> = { High: 0, Medium: 1, Low: 2 };

export function ActionItemsPage({ onOpenMeeting }: { onOpenMeeting: (meetingId: string) => void }) {
  const { data: items, loading, error } = useAllActionItems();
  const toast = useToast();
  const confirm = useConfirm();
  const [status, setStatus] = useState<StatusFilter>('open');
  const [priority, setPriority] = useState<PriorityFilter>('all');
  const [meetingFilter, setMeetingFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortMode>('meeting');

  const meetings = useMemo(() => {
    const map = new Map<string, { id: string; title: string; startedAt: string }>();
    for (const item of items) {
      if (!map.has(item.meetingId)) map.set(item.meetingId, { id: item.meetingId, title: item.meetingTitle, startedAt: item.meetingStartedAt });
    }
    return [...map.values()];
  }, [items]);

  const filtered = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('vi');
    const result = items.filter((item) => {
      if (status === 'open' && item.completed) return false;
      if (status === 'done' && !item.completed) return false;
      if (priority !== 'all' && item.priority !== priority) return false;
      if (meetingFilter !== 'all' && item.meetingId !== meetingFilter) return false;
      if (q && ![item.task, item.assignee, item.deadline, item.meetingTitle].some((v) => v.toLocaleLowerCase('vi').includes(q))) return false;
      return true;
    });
    if (sort === 'priority') {
      return [...result].sort(
        (a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || b.meetingStartedAt.localeCompare(a.meetingStartedAt),
      );
    }
    return result;
  }, [items, status, priority, meetingFilter, query, sort]);

  const stats = useMemo(() => {
    const done = items.filter((i) => i.completed).length;
    const highOpen = items.filter((i) => !i.completed && i.priority === 'High').length;
    return { total: items.length, done, open: items.length - done, highOpen };
  }, [items]);

  const exportItems = async (format: 'md' | 'csv') => {
    if (!filtered.length) {
      toast.push({ kind: 'warning', title: 'Không có công việc nào để xuất', message: 'Hãy đổi bộ lọc để chọn công việc cần xuất.' });
      return;
    }
    try {
      const result = await api.files.saveText(
        format === 'md'
          ? {
              defaultName: exportFileName('meetpulse-cong-viec', 'md'),
              content: actionItemsToMarkdown(filtered),
              filters: [{ name: 'Markdown', extensions: ['md'] }],
            }
          : {
              defaultName: exportFileName('meetpulse-cong-viec', 'csv'),
              content: actionItemsToCsv(filtered),
              filters: [{ name: 'CSV (Excel)', extensions: ['csv'] }],
            },
      );
      if (result.saved && result.filePath) {
        toast.push({ kind: 'success', title: `Đã xuất ${filtered.length} công việc`, message: result.filePath });
        void api.files.showInFolder(result.filePath);
      }
    } catch (err) {
      toast.push({ kind: 'error', title: 'Không xuất được file', message: errorMessage(err) });
    }
  };

  const segmented = <T extends string>(value: T, options: { id: T; label: string }[], onChange: (v: T) => void) => (
    <div className="flex rounded-xl border border-white/[0.06] bg-ink-900 p-1">
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          onClick={() => onChange(option.id)}
          className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
            value === option.id ? 'bg-ink-700 text-white' : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title="Quản lý công việc"
        description="Tổng hợp mọi đầu việc AI trích xuất từ các cuộc họp. Tích hoàn thành, chỉnh sửa và xuất ra Markdown hoặc CSV."
        actions={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => void exportItems('md')}>
              <FileDown className="h-4 w-4" /> Xuất Markdown
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => void exportItems('csv')}>
              <Sheet className="h-4 w-4" /> Xuất CSV
            </button>
          </>
        }
      />
      <div className="flex-1 overflow-y-auto px-8 py-6">
        <div className="mx-auto max-w-6xl space-y-5">
          <div className="grid grid-cols-4 gap-3">
            <StatTile icon={ListTodo} label="Tổng công việc" value={stats.total} />
            <StatTile icon={ListChecks} label="Chưa hoàn thành" value={stats.open} />
            <StatTile icon={CircleCheck} label="Đã hoàn thành" value={stats.done} hint={stats.total ? `${Math.round((stats.done / stats.total) * 100)}%` : undefined} />
            <StatTile icon={Flame} label="Ưu tiên cao còn mở" value={stats.highOpen} />
          </div>

          <div className="card p-5">
            <div className="mb-4 flex flex-wrap items-center gap-3">
              {segmented<StatusFilter>(
                status,
                [
                  { id: 'open', label: 'Chưa xong' },
                  { id: 'done', label: 'Đã xong' },
                  { id: 'all', label: 'Tất cả' },
                ],
                setStatus,
              )}
              {segmented<PriorityFilter>(
                priority,
                [
                  { id: 'all', label: 'Mọi ưu tiên' },
                  { id: 'High', label: PRIORITY_LABEL.High },
                  { id: 'Medium', label: PRIORITY_LABEL.Medium },
                  { id: 'Low', label: PRIORITY_LABEL.Low },
                ],
                setPriority,
              )}
              <select className="input w-auto py-1.5 text-xs" value={meetingFilter} onChange={(e) => setMeetingFilter(e.target.value)}>
                <option value="all">Tất cả cuộc họp</option>
                {meetings.map((meeting) => (
                  <option key={meeting.id} value={meeting.id}>
                    {meeting.title.slice(0, 50)} ({formatDate(meeting.startedAt)})
                  </option>
                ))}
              </select>
              <select className="input w-auto py-1.5 text-xs" value={sort} onChange={(e) => setSort(e.target.value as SortMode)}>
                <option value="meeting">Sắp xếp: cuộc họp mới nhất</option>
                <option value="priority">Sắp xếp: ưu tiên cao trước</option>
              </select>
              <div className="relative ml-auto w-64">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                <input className="input py-1.5 pl-9" placeholder="Tìm công việc, người phụ trách…" value={query} onChange={(e) => setQuery(e.target.value)} />
              </div>
            </div>

            {loading ? (
              <div className="flex justify-center py-12 text-slate-400">
                <Spinner className="h-6 w-6" />
              </div>
            ) : error ? (
              <p className="text-sm text-rose-300">{error}</p>
            ) : items.length === 0 ? (
              <EmptyState
                icon={ListTodo}
                title="Chưa có công việc nào"
                description="Sau mỗi cuộc họp, AI sẽ trích xuất các đầu việc (người phụ trách, hạn chót, độ ưu tiên) và tổng hợp tại đây."
              />
            ) : (
              <>
                <p className="mb-1 text-xs text-slate-500">Đang hiển thị {filtered.length} / {items.length} công việc</p>
                <ActionItemsTable
                  items={filtered}
                  showMeeting
                  emptyText="Không có công việc nào khớp bộ lọc."
                  onOpenMeeting={onOpenMeeting}
                  onUpdate={async (row, patch) => {
                    try {
                      await api.actionItems.update(row.meetingId, row.id, patch);
                    } catch (err) {
                      toast.push({ kind: 'error', title: 'Không cập nhật được', message: errorMessage(err) });
                      throw err;
                    }
                  }}
                  onDelete={async (row) => {
                    const ok = await confirm({ title: 'Xóa công việc?', message: row.task, confirmLabel: 'Xóa', tone: 'danger' });
                    if (!ok) return;
                    try {
                      await api.actionItems.remove(row.meetingId, row.id);
                    } catch (err) {
                      toast.push({ kind: 'error', title: 'Không xóa được', message: errorMessage(err) });
                    }
                  }}
                />
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
