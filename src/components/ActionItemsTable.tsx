import { useState } from 'react';
import { CalendarClock, Check, ExternalLink, Pencil, Plus, Trash2, User, X } from 'lucide-react';
import type { ActionItem, ActionItemInput, ActionItemPatch, Priority } from '../../shared/types';
import { PRIORITY_LABEL } from '../lib/exporters';
import { formatDate } from '../lib/format';
import { PriorityBadge, Spinner } from './ui';

export interface ActionRow extends ActionItem {
  meetingId: string;
  meetingTitle?: string;
  meetingStartedAt?: string;
}

const PRIORITIES: Priority[] = ['High', 'Medium', 'Low'];

interface Draft {
  task: string;
  assignee: string;
  deadline: string;
  priority: Priority;
  timestamp: string;
}

function toDraft(item: ActionItem): Draft {
  return { task: item.task, assignee: item.assignee, deadline: item.deadline, priority: item.priority, timestamp: item.timestamp };
}

function DraftFields({ draft, onChange }: { draft: Draft; onChange: (draft: Draft) => void }) {
  return (
    <div className="grid grid-cols-12 gap-2">
      <textarea
        className="input col-span-12 min-h-[60px] resize-y"
        placeholder="Nội dung công việc"
        value={draft.task}
        autoFocus
        onChange={(event) => onChange({ ...draft, task: event.target.value })}
      />
      <input
        className="input col-span-4"
        placeholder="Người phụ trách"
        value={draft.assignee}
        onChange={(event) => onChange({ ...draft, assignee: event.target.value })}
      />
      <input
        className="input col-span-3"
        placeholder="Hạn chót"
        value={draft.deadline}
        onChange={(event) => onChange({ ...draft, deadline: event.target.value })}
      />
      <select
        className="input col-span-3"
        value={draft.priority}
        onChange={(event) => onChange({ ...draft, priority: event.target.value as Priority })}
      >
        {PRIORITIES.map((priority) => (
          <option key={priority} value={priority}>
            Ưu tiên: {PRIORITY_LABEL[priority]}
          </option>
        ))}
      </select>
      <input
        className="input col-span-2 font-mono"
        placeholder="MM:SS"
        value={draft.timestamp}
        onChange={(event) => onChange({ ...draft, timestamp: event.target.value })}
      />
    </div>
  );
}

export function ActionItemsTable({
  items,
  showMeeting = false,
  onUpdate,
  onDelete,
  onOpenMeeting,
  onSeek,
  emptyText = 'Chưa có công việc nào.',
}: {
  items: ActionRow[];
  showMeeting?: boolean;
  onUpdate: (row: ActionRow, patch: ActionItemPatch) => Promise<void>;
  onDelete: (row: ActionRow) => Promise<void>;
  onOpenMeeting?: (meetingId: string) => void;
  onSeek?: (timestamp: string) => void;
  emptyText?: string;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const run = async (row: ActionRow, action: () => Promise<void>) => {
    setBusyId(row.id);
    try {
      await action();
    } catch {
      // Errors are reported by the parent's handlers.
    } finally {
      setBusyId(null);
    }
  };

  const save = async (row: ActionRow) => {
    if (!draft || !draft.task.trim()) return;
    await run(row, async () => {
      await onUpdate(row, {
        task: draft.task.trim(),
        assignee: draft.assignee.trim() || 'Chưa phân công',
        deadline: draft.deadline.trim() || 'Chưa xác định',
        priority: draft.priority,
        timestamp: draft.timestamp.trim(),
      });
      setEditingId(null);
    });
  };

  if (items.length === 0) {
    return <p className="py-10 text-center text-sm text-slate-500">{emptyText}</p>;
  }

  return (
    <ul className="divide-y divide-white/[0.05]">
      {items.map((row) => {
        const editingDraft = editingId === row.id ? draft : null;
        const busy = busyId === row.id;
        return (
          <li key={`${row.meetingId}-${row.id}`} className="group py-3">
            {editingDraft ? (
              <div className="space-y-2 rounded-xl border border-indigo-400/20 bg-ink-900/60 p-3">
                <DraftFields draft={editingDraft} onChange={setDraft} />
                <div className="flex justify-end gap-2">
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditingId(null)}>
                    <X className="h-3.5 w-3.5" /> Hủy
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={busy || !editingDraft.task.trim()}
                    onClick={() => void save(row)}
                  >
                    {busy ? <Spinner className="h-3.5 w-3.5" /> : <Check className="h-3.5 w-3.5" />} Lưu thay đổi
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex items-start gap-3">
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={row.completed}
                  disabled={busy}
                  onClick={() => void run(row, () => onUpdate(row, { completed: !row.completed }))}
                  className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors ${
                    row.completed ? 'border-emerald-400 bg-emerald-500 text-white' : 'border-ink-500 hover:border-indigo-400'
                  }`}
                  title={row.completed ? 'Đánh dấu chưa hoàn thành' : 'Đánh dấu hoàn thành'}
                >
                  {busy ? <Spinner className="h-3 w-3" /> : row.completed && <Check className="h-3.5 w-3.5" />}
                </button>
                <div className="min-w-0 flex-1">
                  <p className={`text-sm leading-relaxed ${row.completed ? 'text-slate-500 line-through' : 'text-slate-100'}`}>{row.task}</p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400">
                    <span className="inline-flex items-center gap-1">
                      <User className="h-3.5 w-3.5" /> {row.assignee}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <CalendarClock className="h-3.5 w-3.5" /> {row.deadline}
                    </span>
                    <PriorityBadge priority={row.priority} />
                    {row.timestamp && (
                      <button
                        type="button"
                        className={`font-mono ${onSeek ? 'text-indigo-300 hover:underline' : 'cursor-default'}`}
                        onClick={() => onSeek?.(row.timestamp)}
                      >
                        [{row.timestamp}]
                      </button>
                    )}
                    {showMeeting && row.meetingTitle && (
                      <button
                        type="button"
                        className="inline-flex max-w-[280px] items-center gap-1 truncate text-slate-400 hover:text-indigo-300"
                        onClick={() => onOpenMeeting?.(row.meetingId)}
                        title="Mở cuộc họp"
                      >
                        <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">
                          {row.meetingTitle}
                          {row.meetingStartedAt ? ` · ${formatDate(row.meetingStartedAt)}` : ''}
                        </span>
                      </button>
                    )}
                  </div>
                </div>
                <div className="flex shrink-0 gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                  <button
                    type="button"
                    className="icon-btn"
                    title="Chỉnh sửa"
                    onClick={() => {
                      setEditingId(row.id);
                      setDraft(toDraft(row));
                    }}
                  >
                    <Pencil className="h-4 w-4" />
                  </button>
                  <button type="button" className="icon-btn hover:text-rose-400" title="Xóa" disabled={busy} onClick={() => void run(row, () => onDelete(row))}>
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function AddActionItemForm({ onAdd }: { onAdd: (item: ActionItemInput) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<Draft>({ task: '', assignee: '', deadline: '', priority: 'Medium', timestamp: '' });

  if (!open) {
    return (
      <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOpen(true)}>
        <Plus className="h-4 w-4" /> Thêm công việc
      </button>
    );
  }

  const submit = async () => {
    if (!draft.task.trim()) return;
    setBusy(true);
    try {
      await onAdd({
        task: draft.task.trim(),
        assignee: draft.assignee.trim() || 'Chưa phân công',
        deadline: draft.deadline.trim() || 'Chưa xác định',
        priority: draft.priority,
        timestamp: draft.timestamp.trim(),
        completed: false,
      });
      setDraft({ task: '', assignee: '', deadline: '', priority: 'Medium', timestamp: '' });
      setOpen(false);
    } catch {
      // The parent shows the error; keep the form open.
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="w-full space-y-2 rounded-xl border border-indigo-400/20 bg-ink-900/60 p-3">
      <DraftFields draft={draft} onChange={setDraft} />
      <div className="flex justify-end gap-2">
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(false)}>
          Hủy
        </button>
        <button type="button" className="btn btn-primary btn-sm" disabled={busy || !draft.task.trim()} onClick={() => void submit()}>
          {busy ? <Spinner className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />} Thêm
        </button>
      </div>
    </div>
  );
}
