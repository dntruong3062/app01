import { useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BellRing,
  Bookmark,
  CalendarDays,
  Check,
  CircleAlert,
  CircleHelp,
  Clock,
  Copy,
  FileDown,
  FileText,
  FlaskConical,
  Gavel,
  Lightbulb,
  ListTodo,
  MessageSquareText,
  Pencil,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  Timer,
  Trash2,
  X,
  type LucideIcon,
} from 'lucide-react';
import type { Meeting, MeetingReport } from '../../shared/types';
import { parseNames } from '../../shared/text';
import { useConfirm } from '../context/ConfirmContext';
import { useToast } from '../context/ToastContext';
import { useMeetingDetail } from '../hooks/useMeetings';
import { api, errorMessage } from '../lib/api';
import { exportFileName, meetingToMarkdown, transcriptToText } from '../lib/exporters';
import { formatClock, formatDateTime, formatDuration, parseClock } from '../lib/format';
import { ActionItemsTable, AddActionItemForm, type ActionRow } from '../components/ActionItemsTable';
import { AudioPlayer, type AudioPlayerHandle } from '../components/AudioPlayer';
import { SOURCE_LABEL } from '../components/FocusIndicator';
import { TranscriptList } from '../components/TranscriptList';
import { Badge, EmptyState, ScoreRing, Spinner, StatTile, Tabs, type TabItem } from '../components/ui';

type DetailTab = 'summary' | 'actions' | 'transcript';
type ListField = 'keyPoints' | 'decisions' | 'openQuestions';

function EditableList({
  title,
  icon: Icon,
  items,
  emptyText,
  accent,
  onSave,
}: {
  title: string;
  icon: LucideIcon;
  items: string[];
  emptyText: string;
  accent: string;
  onSave: (items: string[]) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    try {
      await onSave(draft.split('\n').map((line) => line.replace(/^[-•*]\s*/, '').trim()).filter(Boolean));
      setEditing(false);
    } catch {
      // The error toast is shown by the caller; keep the editor open so nothing is lost.
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="card p-5">
      <div className="mb-3 flex items-center justify-between">
        <h3 className={`flex items-center gap-2 text-sm font-semibold ${accent}`}>
          <Icon className="h-4 w-4" /> {title}
          <span className="text-xs font-normal text-slate-500">({items.length})</span>
        </h3>
        {!editing && (
          <button
            type="button"
            className="icon-btn h-7 w-7"
            title="Chỉnh sửa"
            onClick={() => {
              setDraft(items.join('\n'));
              setEditing(true);
            }}
          >
            <Pencil className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      {editing ? (
        <div>
          <textarea className="input min-h-[120px] resize-y text-sm" value={draft} autoFocus onChange={(e) => setDraft(e.target.value)} />
          <p className="mt-1 text-[11px] text-slate-500">Mỗi dòng là một mục.</p>
          <div className="mt-2 flex justify-end gap-2">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(false)}>
              <X className="h-3.5 w-3.5" /> Hủy
            </button>
            <button type="button" className="btn btn-primary btn-sm" disabled={saving} onClick={() => void save()}>
              {saving ? <Spinner className="h-3.5 w-3.5" /> : <Check className="h-3.5 w-3.5" />} Lưu
            </button>
          </div>
        </div>
      ) : items.length ? (
        <ul className="space-y-2">
          {items.map((item, index) => (
            <li key={index} className="flex gap-2 text-sm leading-relaxed text-slate-200">
              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-slate-500" />
              <span>{item}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-slate-500">{emptyText}</p>
      )}
    </div>
  );
}

function SummaryTab({
  meeting,
  report,
  onSaveReport,
  onSeek,
  onRegenerate,
  regenerating,
}: {
  meeting: Meeting;
  report: MeetingReport | null;
  onSaveReport: (patch: Partial<Pick<MeetingReport, 'summary' | ListField>>) => Promise<void>;
  onSeek: (seconds: number) => void;
  onRegenerate: () => void;
  regenerating: boolean;
}) {
  const [editingSummary, setEditingSummary] = useState(false);
  const [summaryDraft, setSummaryDraft] = useState('');
  const stats = meeting.focusStats;

  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
      <div className="space-y-5">
        {report ? (
          <>
            <div className="card p-5">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="flex items-center gap-2 text-sm font-semibold text-indigo-300">
                  <Sparkles className="h-4 w-4" /> Tóm tắt tổng quan
                </h3>
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-slate-500">
                    {report.model} · {formatDateTime(report.generatedAt)}
                  </span>
                  {!editingSummary && (
                    <button
                      type="button"
                      className="icon-btn h-7 w-7"
                      title="Chỉnh sửa tóm tắt"
                      onClick={() => {
                        setSummaryDraft(report.summary);
                        setEditingSummary(true);
                      }}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
              {editingSummary ? (
                <div>
                  <textarea
                    className="input min-h-[100px] resize-y"
                    value={summaryDraft}
                    autoFocus
                    onChange={(e) => setSummaryDraft(e.target.value)}
                  />
                  <div className="mt-2 flex justify-end gap-2">
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditingSummary(false)}>
                      Hủy
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() =>
                        void onSaveReport({ summary: summaryDraft.trim() })
                          .then(() => setEditingSummary(false))
                          .catch(() => undefined)
                      }
                    >
                      <Check className="h-3.5 w-3.5" /> Lưu
                    </button>
                  </div>
                </div>
              ) : (
                <p className="text-[15px] leading-relaxed text-slate-100">{report.summary || 'Không có tóm tắt.'}</p>
              )}
            </div>
            <EditableList
              title="Điểm thảo luận chính"
              icon={Lightbulb}
              accent="text-sky-300"
              items={report.keyPoints}
              emptyText="Không có điểm thảo luận nào được ghi nhận."
              onSave={(keyPoints) => onSaveReport({ keyPoints })}
            />
            <div className="grid gap-5 lg:grid-cols-2">
              <EditableList
                title="Quyết định đã chốt"
                icon={Gavel}
                accent="text-emerald-300"
                items={report.decisions}
                emptyText="Chưa có quyết định nào được chốt."
                onSave={(decisions) => onSaveReport({ decisions })}
              />
              <EditableList
                title="Câu hỏi / vấn đề bỏ ngỏ"
                icon={CircleHelp}
                accent="text-amber-300"
                items={report.openQuestions}
                emptyText="Không có vấn đề nào còn bỏ ngỏ."
                onSave={(openQuestions) => onSaveReport({ openQuestions })}
              />
            </div>
          </>
        ) : (
          <div className="card p-6">
            <div className="flex items-start gap-3">
              <CircleAlert className="mt-0.5 h-5 w-5 shrink-0 text-rose-300" />
              <div className="flex-1">
                <h3 className="text-sm font-semibold text-white">Chưa có báo cáo AI</h3>
                <p className="mt-1 text-sm text-slate-400">{meeting.reportError ?? 'Báo cáo chưa được tạo cho cuộc họp này.'}</p>
                <button type="button" className="btn btn-primary mt-4" disabled={regenerating} onClick={onRegenerate}>
                  {regenerating ? <Spinner /> : <Sparkles className="h-4 w-4" />} Tạo báo cáo ngay
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="space-y-5">
        <div className="card flex flex-col items-center p-5">
          <ScoreRing score={stats.score} />
          <p className="mt-3 text-center text-xs text-slate-400">
            Điểm tập trung = thời gian không làm việc riêng / tổng thời gian họp. Chỉ tính các lần xao nhãng vượt ngưỡng cảnh báo.
          </p>
          <div className="mt-4 grid w-full grid-cols-2 gap-3">
            <StatTile icon={ShieldAlert} label="Xao nhãng" value={`${stats.distractionCount} lần`} />
            <StatTile icon={Timer} label="Thời gian" value={formatDuration(stats.distractionSec)} />
            <StatTile icon={BellRing} label="Được gọi tên" value={`${stats.mentionCount} lần`} />
            <StatTile icon={CircleAlert} label="Lúc vắng mặt" value={`${stats.missedMentionCount} lần`} />
          </div>
        </div>

        <div className="card p-5">
          <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-rose-300">
            <ShieldAlert className="h-4 w-4" /> Lịch sử xao nhãng
          </h3>
          {meeting.focusEvents.length ? (
            <ul className="space-y-3">
              {meeting.focusEvents.map((event) => (
                <li key={event.id} className="text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <button type="button" className="font-mono text-indigo-300 hover:underline" onClick={() => onSeek(event.startOffsetSec)}>
                      [{formatClock(event.startOffsetSec)} → {formatClock(event.endOffsetSec)}]
                    </button>
                    <span className="text-rose-300">{formatDuration(event.durationSec)}</span>
                  </div>
                  <p className="mt-0.5 truncate text-slate-200" title={event.windowTitle}>
                    {event.windowTitle || event.processName}
                  </p>
                  <p className="text-slate-500">
                    {event.reason} · {SOURCE_LABEL[event.source]}
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-slate-500">Không có lần xao nhãng nào vượt ngưỡng. Tuyệt vời!</p>
          )}
        </div>

        {meeting.nameMentions.length > 0 && (
          <div className="card p-5">
            <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-fuchsia-300">
              <BellRing className="h-4 w-4" /> Những lần được gọi tên
            </h3>
            <ul className="space-y-2">
              {meeting.nameMentions.map((mention) => (
                <li key={mention.id} className="text-xs text-slate-300">
                  <button type="button" className="font-mono text-indigo-300 hover:underline" onClick={() => onSeek(mention.offsetSec)}>
                    [{formatClock(mention.offsetSec)}]
                  </button>{' '}
                  {mention.text}
                  {mention.alerted && <span className="ml-1 text-rose-300">· bạn đang vắng mặt, đã cảnh báo</span>}
                </li>
              ))}
            </ul>
          </div>
        )}

        {meeting.bookmarks.length > 0 && (
          <div className="card p-5">
            <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-indigo-300">
              <Bookmark className="h-4 w-4" /> Bookmark
            </h3>
            <ul className="space-y-1.5">
              {meeting.bookmarks.map((bookmark) => (
                <li key={bookmark.id} className="text-xs text-slate-300">
                  <button type="button" className="font-mono text-indigo-300 hover:underline" onClick={() => onSeek(bookmark.offsetSec)}>
                    [{formatClock(bookmark.offsetSec)}]
                  </button>{' '}
                  {bookmark.note || 'Bookmark nhanh'}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}

export function MeetingDetailPage({ meetingId, onBack }: { meetingId: string; onBack: () => void }) {
  const { data: meeting, loading } = useMeetingDetail(meetingId);
  const confirm = useConfirm();
  const toast = useToast();
  const [tab, setTab] = useState<DetailTab>('summary');
  const [query, setQuery] = useState('');
  const [regenerating, setRegenerating] = useState(false);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const playerRef = useRef<AudioPlayerHandle>(null);

  const names = useMemo(() => (meeting ? parseNames(meeting.userName) : []), [meeting]);
  const rows = useMemo<ActionRow[]>(
    () => (meeting?.report?.actionItems ?? []).map((item) => ({ ...item, meetingId: meeting?.id ?? meetingId })),
    [meeting, meetingId],
  );

  if (loading && !meeting) {
    return (
      <div className="flex h-full items-center justify-center text-slate-400">
        <Spinner className="h-6 w-6" />
      </div>
    );
  }

  if (!meeting) {
    return (
      <EmptyState
        icon={FileText}
        title="Không tìm thấy cuộc họp"
        description="Cuộc họp có thể đã bị xóa."
        action={
          <button type="button" className="btn btn-secondary" onClick={onBack}>
            <ArrowLeft className="h-4 w-4" /> Quay lại Lịch sử
          </button>
        }
      />
    );
  }

  const report = meeting.report;
  const seek = (seconds: number) => playerRef.current?.seek(seconds);

  const regenerate = async () => {
    if (report) {
      const ok = await confirm({
        title: 'Tạo lại báo cáo?',
        message: 'Báo cáo hiện tại, kể cả danh sách công việc và trạng thái hoàn thành, sẽ được thay bằng báo cáo mới.',
        confirmLabel: 'Tạo lại',
      });
      if (!ok) return;
    }
    setRegenerating(true);
    try {
      await api.meetings.regenerateReport(meeting.id);
      toast.push({ kind: 'success', title: 'Đã tạo báo cáo mới' });
    } catch (error) {
      toast.push({ kind: 'error', title: 'Không tạo được báo cáo', message: errorMessage(error) });
    } finally {
      setRegenerating(false);
    }
  };

  const saveReport = async (patch: Partial<Pick<MeetingReport, 'summary' | ListField>>) => {
    if (!report) return;
    try {
      await api.meetings.update(meeting.id, {
        report: {
          summary: patch.summary ?? report.summary,
          keyPoints: patch.keyPoints ?? report.keyPoints,
          decisions: patch.decisions ?? report.decisions,
          openQuestions: patch.openQuestions ?? report.openQuestions,
        },
      });
    } catch (error) {
      toast.push({ kind: 'error', title: 'Không lưu được', message: errorMessage(error) });
      throw error;
    }
  };

  const saveTitle = async () => {
    const title = titleDraft.trim();
    if (!title || title === meeting.title) {
      setEditingTitle(false);
      return;
    }
    try {
      await api.meetings.update(meeting.id, { title });
      setEditingTitle(false);
    } catch (error) {
      toast.push({ kind: 'error', title: 'Không đổi được tiêu đề', message: errorMessage(error) });
    }
  };

  const exportMarkdown = async () => {
    try {
      const result = await api.files.saveText({
        defaultName: exportFileName(`bien-ban-${meeting.title.slice(0, 40)}`, 'md'),
        content: meetingToMarkdown(meeting),
        filters: [{ name: 'Markdown', extensions: ['md'] }],
      });
      if (result.saved && result.filePath) {
        toast.push({ kind: 'success', title: 'Đã xuất biên bản', message: result.filePath });
        void api.files.showInFolder(result.filePath);
      }
    } catch (error) {
      toast.push({ kind: 'error', title: 'Không xuất được file', message: errorMessage(error) });
    }
  };

  const remove = async () => {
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
      onBack();
    } catch (error) {
      toast.push({ kind: 'error', title: 'Không xóa được', message: errorMessage(error) });
    }
  };

  const tabs: TabItem<DetailTab>[] = [
    { id: 'summary', label: 'Tóm tắt & Focus Score', icon: Sparkles },
    { id: 'actions', label: 'Công việc', icon: ListTodo, count: rows.length },
    { id: 'transcript', label: 'Bản ghi đầy đủ', icon: MessageSquareText, count: meeting.transcript.length },
  ];

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-white/[0.06] px-8 pb-4 pt-6">
        <button type="button" className="mb-3 inline-flex items-center gap-1.5 text-sm text-slate-400 hover:text-white" onClick={onBack}>
          <ArrowLeft className="h-4 w-4" /> Lịch sử cuộc họp
        </button>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            {editingTitle ? (
              <div className="flex max-w-2xl gap-2">
                <input
                  className="input text-lg font-semibold"
                  value={titleDraft}
                  autoFocus
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void saveTitle();
                    if (e.key === 'Escape') setEditingTitle(false);
                  }}
                />
                <button type="button" className="btn btn-primary" onClick={() => void saveTitle()}>
                  <Check className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <div className="group flex items-center gap-2">
                <h1 className="truncate text-2xl font-semibold tracking-tight text-white">{meeting.title}</h1>
                <button
                  type="button"
                  className="icon-btn opacity-0 group-hover:opacity-100"
                  title="Đổi tiêu đề"
                  onClick={() => {
                    setTitleDraft(meeting.title);
                    setEditingTitle(true);
                  }}
                >
                  <Pencil className="h-4 w-4" />
                </button>
              </div>
            )}
            <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <CalendarDays className="h-4 w-4" /> {formatDateTime(meeting.startedAt)}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Clock className="h-4 w-4" /> {formatDuration(meeting.durationSec)}
              </span>
              {meeting.userName && <span>Người ghi: {meeting.userName}</span>}
              {meeting.mock && (
                <Badge className="border-fuchsia-500/30 bg-fuchsia-500/10 text-fuchsia-300">
                  <FlaskConical className="h-3 w-3" /> Demo
                </Badge>
              )}
              {meeting.recovered && <Badge className="border-amber-500/30 bg-amber-500/10 text-amber-300">Khôi phục</Badge>}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-secondary" onClick={() => void exportMarkdown()}>
              <FileDown className="h-4 w-4" /> Xuất biên bản (.md)
            </button>
            <button type="button" className="btn btn-secondary" disabled={regenerating} onClick={() => void regenerate()}>
              {regenerating ? <Spinner /> : <RefreshCw className="h-4 w-4" />} {report ? 'Tạo lại báo cáo' : 'Tạo báo cáo'}
            </button>
            <button type="button" className="icon-btn h-9 w-9 hover:text-rose-400" title="Xóa cuộc họp" onClick={() => void remove()}>
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-4">
          <Tabs tabs={tabs} active={tab} onChange={setTab} />
          <div className="min-w-[320px] max-w-xl flex-1">
            <AudioPlayer ref={playerRef} meetingId={meeting.id} hasRecording={Boolean(meeting.recordingFile)} />
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-8 py-6">
        {tab === 'summary' && (
          <SummaryTab
            meeting={meeting}
            report={report}
            onSaveReport={saveReport}
            onSeek={seek}
            onRegenerate={() => void regenerate()}
            regenerating={regenerating}
          />
        )}

        {tab === 'actions' && (
          <div className="card mx-auto max-w-5xl p-5">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-white">Công việc từ cuộc họp</h3>
                <p className="text-xs text-slate-500">
                  {rows.filter((r) => r.completed).length}/{rows.length} đã hoàn thành · bấm vào mốc thời gian để nghe lại đoạn được giao việc
                </p>
              </div>
              <AddActionItemForm
                onAdd={async (item) => {
                  try {
                    await api.actionItems.add(meeting.id, item);
                    toast.push({ kind: 'success', title: 'Đã thêm công việc', durationMs: 2500 });
                  } catch (error) {
                    toast.push({ kind: 'error', title: 'Không thêm được', message: errorMessage(error) });
                    throw error;
                  }
                }}
              />
            </div>
            <ActionItemsTable
              items={rows}
              emptyText={report ? 'AI không tìm thấy công việc nào trong cuộc họp này. Bạn có thể thêm thủ công.' : 'Chưa có báo cáo nên chưa có công việc.'}
              onUpdate={async (row, patch) => {
                try {
                  await api.actionItems.update(row.meetingId, row.id, patch);
                } catch (error) {
                  toast.push({ kind: 'error', title: 'Không cập nhật được', message: errorMessage(error) });
                  throw error;
                }
              }}
              onDelete={async (row) => {
                const ok = await confirm({ title: 'Xóa công việc?', message: row.task, confirmLabel: 'Xóa', tone: 'danger' });
                if (ok) await api.actionItems.remove(row.meetingId, row.id);
              }}
              onSeek={(timestamp) => {
                const seconds = parseClock(timestamp);
                if (seconds !== null) seek(seconds);
              }}
            />
          </div>
        )}

        {tab === 'transcript' && (
          <div className="card mx-auto flex max-w-5xl flex-col p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div className="relative w-80">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                <input className="input pl-9" placeholder="Tìm trong bản ghi…" value={query} onChange={(e) => setQuery(e.target.value)} />
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={!meeting.transcript.length}
                onClick={() => {
                  void navigator.clipboard
                    .writeText(transcriptToText(meeting))
                    .then(() => toast.push({ kind: 'success', title: 'Đã sao chép transcript', durationMs: 2500 }))
                    .catch((error: unknown) => toast.push({ kind: 'error', title: 'Không sao chép được', message: errorMessage(error) }));
                }}
              >
                <Copy className="h-4 w-4" /> Sao chép toàn bộ
              </button>
            </div>
            <TranscriptList
              segments={meeting.transcript}
              bookmarks={meeting.bookmarks}
              names={names}
              query={query}
              editable
              emptyText="Cuộc họp này không có nội dung chép lời."
              onSeek={seek}
              onToggleBookmark={async (segment) => {
                try {
                  await api.meetings.updateSegment(meeting.id, segment.id, { bookmarked: !segment.bookmarked });
                } catch (error) {
                  toast.push({ kind: 'error', title: 'Không cập nhật được', message: errorMessage(error) });
                }
              }}
              onEditText={async (segment, text) => {
                try {
                  await api.meetings.updateSegment(meeting.id, segment.id, { text });
                } catch (error) {
                  toast.push({ kind: 'error', title: 'Không lưu được chỉnh sửa', message: errorMessage(error) });
                  throw error;
                }
              }}
            />
          </div>
        )}
      </div>
    </div>
  );
}
