import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Bookmark as BookmarkIcon, Check, Pencil, Star, Trash2, X } from 'lucide-react';
import type { Bookmark, TranscriptSegment } from '../../shared/types';
import { formatClock } from '../lib/format';
import { Spinner } from './ui';

interface TranscriptListProps {
  segments: TranscriptSegment[];
  bookmarks?: Bookmark[];
  /** Names of the user; occurrences are highlighted in the text. */
  names?: string[];
  query?: string;
  editable?: boolean;
  autoScroll?: boolean;
  emptyText?: string;
  onToggleBookmark?: (segment: TranscriptSegment) => Promise<void> | void;
  onEditText?: (segment: TranscriptSegment, text: string) => Promise<void>;
  onRemoveBookmark?: (bookmark: Bookmark) => Promise<void> | void;
  onSeek?: (seconds: number) => void;
}

type TimelineItem = { kind: 'segment'; at: number; segment: TranscriptSegment } | { kind: 'bookmark'; at: number; bookmark: Bookmark };

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Wraps search matches and name mentions in <mark> elements. */
function highlight(text: string, query: string, names: string[]): ReactNode {
  const terms: { term: string; kind: 'query' | 'name' }[] = [];
  if (query.trim()) terms.push({ term: query.trim(), kind: 'query' });
  for (const name of names) if (name.trim()) terms.push({ term: name.trim(), kind: 'name' });
  if (!terms.length) return text;
  const pattern = new RegExp(`(${terms.map((t) => escapeRegExp(t.term)).join('|')})`, 'giu');
  const parts = text.split(pattern);
  return parts.map((part, index) => {
    if (index % 2 === 0) return part;
    const lower = part.toLocaleLowerCase('vi');
    const isName = names.some((name) => name.trim().toLocaleLowerCase('vi') === lower);
    return (
      <mark
        key={index}
        className={isName ? 'rounded bg-fuchsia-500/25 px-0.5 text-fuchsia-200' : 'rounded bg-amber-400/30 px-0.5 text-amber-100'}
      >
        {part}
      </mark>
    );
  });
}

export function TranscriptList({
  segments,
  bookmarks = [],
  names = [],
  query = '',
  editable = false,
  autoScroll = false,
  emptyText = 'Chưa có nội dung chép lời.',
  onToggleBookmark,
  onEditText,
  onRemoveBookmark,
  onSeek,
}: TranscriptListProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);

  const items = useMemo<TimelineItem[]>(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase('vi');
    const segmentItems: TimelineItem[] = segments
      .filter((segment) => !normalizedQuery || segment.text.toLocaleLowerCase('vi').includes(normalizedQuery))
      .map((segment) => ({ kind: 'segment', at: segment.offsetSec, segment }));
    const bookmarkItems: TimelineItem[] = normalizedQuery
      ? []
      : bookmarks.map((bookmark) => ({ kind: 'bookmark', at: bookmark.offsetSec, bookmark }));
    return [...segmentItems, ...bookmarkItems].sort((a, b) => a.at - b.at || (a.kind === 'bookmark' ? -1 : 1));
  }, [segments, bookmarks, query]);

  useEffect(() => {
    const container = containerRef.current;
    if (autoScroll && container && stickToBottom.current && !editingId) {
      container.scrollTop = container.scrollHeight;
    }
  }, [items, autoScroll, editingId]);

  const startEdit = (segment: TranscriptSegment) => {
    setEditingId(segment.id);
    setDraft(segment.text);
  };

  const saveEdit = async (segment: TranscriptSegment) => {
    if (!onEditText) return;
    const text = draft.trim();
    if (!text || text === segment.text) {
      setEditingId(null);
      return;
    }
    setSaving(true);
    try {
      await onEditText(segment, text);
      setEditingId(null);
    } catch {
      // The caller already showed the error; keep the editor open so the text is not lost.
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      ref={containerRef}
      className="h-full overflow-y-auto pr-1"
      onScroll={(event) => {
        const el = event.currentTarget;
        stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
      }}
    >
      {items.length === 0 ? (
        <p className="py-10 text-center text-sm text-slate-500">{query ? 'Không tìm thấy đoạn nào khớp từ khóa.' : emptyText}</p>
      ) : (
        <ul className="space-y-1">
          {items.map((item) => {
            if (item.kind === 'bookmark') {
              const bookmark = item.bookmark;
              return (
                <li
                  key={`b-${bookmark.id}`}
                  className="flex items-center gap-2 rounded-lg border border-dashed border-indigo-400/30 bg-indigo-500/[0.06] px-3 py-1.5 text-xs text-indigo-200"
                >
                  <BookmarkIcon className="h-3.5 w-3.5 shrink-0" />
                  <button type="button" className="font-mono hover:underline" onClick={() => onSeek?.(bookmark.offsetSec)}>
                    [{formatClock(bookmark.offsetSec)}]
                  </button>
                  <span className="min-w-0 flex-1 truncate">{bookmark.note || 'Bookmark nhanh'}</span>
                  {onRemoveBookmark && (
                    <button type="button" className="icon-btn h-6 w-6" title="Xóa bookmark" onClick={() => void onRemoveBookmark(bookmark)}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </li>
              );
            }
            const segment = item.segment;
            const editing = editingId === segment.id;
            return (
              <li
                key={segment.id}
                className={`group flex gap-3 rounded-xl px-3 py-2 transition-colors ${
                  segment.bookmarked ? 'bg-amber-400/[0.07] ring-1 ring-amber-400/20' : 'hover:bg-white/[0.03]'
                }`}
              >
                <button
                  type="button"
                  className={`mt-0.5 shrink-0 font-mono text-xs ${onSeek ? 'text-indigo-300 hover:underline' : 'cursor-default text-slate-500'}`}
                  onClick={() => onSeek?.(segment.offsetSec)}
                  title={onSeek ? 'Nghe lại từ mốc này' : undefined}
                >
                  [{formatClock(segment.offsetSec)}]
                </button>
                <div className="min-w-0 flex-1">
                  {editing ? (
                    <div>
                      <textarea
                        className="input min-h-[72px] resize-y"
                        value={draft}
                        autoFocus
                        onChange={(event) => setDraft(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' && !event.shiftKey) {
                            event.preventDefault();
                            void saveEdit(segment);
                          }
                          if (event.key === 'Escape') setEditingId(null);
                        }}
                      />
                      <div className="mt-2 flex gap-2">
                        <button type="button" className="btn btn-primary btn-sm" disabled={saving} onClick={() => void saveEdit(segment)}>
                          {saving ? <Spinner className="h-3.5 w-3.5" /> : <Check className="h-3.5 w-3.5" />} Lưu
                        </button>
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditingId(null)}>
                          <X className="h-3.5 w-3.5" /> Hủy
                        </button>
                        <span className="self-center text-[11px] text-slate-500">Enter để lưu · Esc để hủy</span>
                      </div>
                    </div>
                  ) : (
                    <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-200">
                      {highlight(segment.text, query, names)}
                      {segment.edited && <span className="ml-2 align-middle text-[10px] uppercase tracking-wide text-slate-500">đã sửa</span>}
                    </p>
                  )}
                </div>
                {!editing && editable && (
                  <div className="flex shrink-0 items-start gap-0.5">
                    {onToggleBookmark && (
                      <button
                        type="button"
                        className={`icon-btn h-7 w-7 ${segment.bookmarked ? 'text-amber-300' : 'opacity-0 group-hover:opacity-100'}`}
                        title={segment.bookmarked ? 'Bỏ đánh dấu quan trọng' : 'Đánh dấu đoạn quan trọng'}
                        onClick={() => void onToggleBookmark(segment)}
                      >
                        <Star className={`h-4 w-4 ${segment.bookmarked ? 'fill-amber-300' : ''}`} />
                      </button>
                    )}
                    {onEditText && (
                      <button
                        type="button"
                        className="icon-btn h-7 w-7 opacity-0 group-hover:opacity-100"
                        title="Sửa nhanh nội dung"
                        onClick={() => startEdit(segment)}
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
