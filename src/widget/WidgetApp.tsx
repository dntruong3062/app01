import { useEffect, useRef, useState } from 'react';
import { Bookmark, BookmarkCheck, CircleStop, GripVertical, Maximize2, Minus } from 'lucide-react';
import type { FocusAlert, FocusLevel, FocusStatus, LiveSession } from '../../shared/types';
import { api } from '../lib/api';
import { formatClock } from '../lib/format';
import { useElapsed } from '../hooks/useElapsed';
import { FocusDot, LEVEL_META } from '../components/FocusIndicator';

const SHELL_STYLE: Record<FocusLevel, string> = {
  FOCUSED: 'border-emerald-400/40 bg-ink-900/95',
  SUSPECT: 'border-amber-400/50 bg-ink-900/95',
  OFF_TASK: 'border-rose-500/70 bg-rose-950/95 animate-alert-pulse',
  IDLE: 'border-white/10 bg-ink-900/95',
};

/** Mini floating widget: always-on-top, frameless and draggable. */
export default function WidgetApp() {
  const [session, setSession] = useState<LiveSession | null>(null);
  const [focus, setFocus] = useState<FocusStatus | null>(null);
  const [alert, setAlert] = useState<FocusAlert | null>(null);
  const [bookmarked, setBookmarked] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);
  const alertTimer = useRef<number | null>(null);
  const elapsed = useElapsed(session?.startedAt);

  useEffect(() => {
    let disposed = false;
    void api.meeting.getSession().then((live) => !disposed && setSession(live));
    void api.focus.getStatus().then((status) => !disposed && setFocus(status));
    const unsubscribers = [
      api.meeting.onSession(setSession),
      api.focus.onStatus(setFocus),
      api.focus.onAlert((next) => {
        setAlert(next);
        if (alertTimer.current) window.clearTimeout(alertTimer.current);
        alertTimer.current = window.setTimeout(() => setAlert(null), next.kind === 'name-mention' ? 15000 : 8000);
      }),
    ];
    return () => {
      disposed = true;
      unsubscribers.forEach((unsubscribe) => unsubscribe());
      if (alertTimer.current) window.clearTimeout(alertTimer.current);
    };
  }, []);

  useEffect(() => {
    if (!confirmStop) return;
    const timer = window.setTimeout(() => setConfirmStop(false), 3000);
    return () => window.clearTimeout(timer);
  }, [confirmStop]);

  const level: FocusLevel = session ? (alert?.kind === 'name-mention' ? 'OFF_TASK' : focus?.level ?? 'FOCUSED') : 'IDLE';
  const meta = LEVEL_META[level];
  const finishing = session !== null && session.status !== 'recording';

  const onBookmark = async () => {
    const result = await api.meeting.addBookmark('');
    if (result) {
      setBookmarked(true);
      window.setTimeout(() => setBookmarked(false), 1500);
    }
  };

  const onStop = () => {
    if (!confirmStop) {
      setConfirmStop(true);
      return;
    }
    setConfirmStop(false);
    void api.meeting.requestStop();
  };

  const detail = alert
    ? alert.title
    : !session
      ? 'Chưa có cuộc họp nào đang diễn ra'
      : finishing
        ? 'Đang tổng hợp báo cáo…'
        : focus?.windowTitle
          ? `${focus.windowTitle}`
          : focus?.reason ?? 'Đang theo dõi…';

  return (
    <div className="h-full w-full p-1.5">
      <div className={`drag-region flex h-full flex-col justify-center rounded-2xl border px-2.5 py-2 shadow-2xl backdrop-blur ${SHELL_STYLE[level]}`}>
        <div className="flex items-center gap-2">
          <GripVertical className="h-4 w-4 shrink-0 text-slate-500" />
          <div className="flex min-w-0 items-center gap-1.5">
            <FocusDot level={level} className="h-3 w-3" />
            <span className={`truncate text-xs font-semibold ${meta.text}`}>{alert?.kind === 'name-mention' ? 'Bị gọi tên!' : meta.label}</span>
          </div>
          <span className="ml-auto font-mono text-lg font-semibold tabular-nums text-white">{session ? formatClock(elapsed) : '--:--'}</span>
          <div className="no-drag flex items-center gap-0.5">
            <button
              type="button"
              className="icon-btn h-8 w-8"
              title="Bookmark đoạn quan trọng"
              disabled={!session || finishing}
              onClick={() => void onBookmark()}
            >
              {bookmarked ? <BookmarkCheck className="h-4 w-4 text-emerald-300" /> : <Bookmark className="h-4 w-4" />}
            </button>
            <button
              type="button"
              className={`inline-flex h-8 items-center justify-center gap-1 rounded-lg px-2 text-xs font-semibold transition-colors disabled:opacity-40 ${
                confirmStop ? 'bg-rose-500 text-white' : 'text-rose-300 hover:bg-rose-500/20'
              }`}
              title="Dừng họp"
              disabled={!session || finishing}
              onClick={onStop}
            >
              <CircleStop className="h-4 w-4" />
              {confirmStop && 'Dừng?'}
            </button>
            <button type="button" className="icon-btn h-8 w-8" title="Mở cửa sổ chính" onClick={() => void api.app.showMainWindow()}>
              <Maximize2 className="h-4 w-4" />
            </button>
            <button type="button" className="icon-btn h-8 w-8" title="Ẩn cửa sổ nổi" onClick={() => void api.widget.setVisible(false)}>
              <Minus className="h-4 w-4" />
            </button>
          </div>
        </div>
        <p className={`mt-1 truncate pl-6 text-[11px] ${alert ? 'font-medium text-white' : 'text-slate-400'}`} title={alert?.message ?? detail}>
          {detail}
        </p>
      </div>
    </div>
  );
}
