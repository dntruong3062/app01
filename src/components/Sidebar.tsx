import { Activity, FlaskConical, History, KeyRound, ListTodo, Radio, Settings, type LucideIcon } from 'lucide-react';
import type { AppTab } from '../../shared/types';
import { useMeeting } from '../context/MeetingContext';
import { useElapsed } from '../hooks/useElapsed';
import { useSettings } from '../context/SettingsContext';
import { formatClock } from '../lib/format';
import { FocusDot } from './FocusIndicator';

const NAV: { id: AppTab; label: string; hint: string; icon: LucideIcon }[] = [
  { id: 'live', label: 'Phòng họp trực tiếp', hint: 'Live Meeting', icon: Radio },
  { id: 'history', label: 'Lịch sử cuộc họp', hint: 'History', icon: History },
  { id: 'actions', label: 'Quản lý công việc', hint: 'Action Items', icon: ListTodo },
  { id: 'settings', label: 'Cài đặt & Quy tắc', hint: 'Settings', icon: Settings },
];

export function Sidebar({ active, onNavigate }: { active: AppTab; onNavigate: (tab: AppTab) => void }) {
  const { session, focus } = useMeeting();
  const { settings } = useSettings();
  const elapsed = useElapsed(session?.startedAt);

  return (
    <aside className="flex w-64 shrink-0 flex-col border-r border-white/[0.06] bg-ink-950">
      <div className="flex items-center gap-3 px-5 pb-6 pt-6">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-fuchsia-500 shadow-lg shadow-indigo-500/20">
          <Activity className="h-5 w-5 text-white" />
        </div>
        <div>
          <div className="text-base font-semibold text-white">MeetPulse AI</div>
          <div className="text-xs text-slate-500">Trợ lý họp nhóm thông minh</div>
        </div>
      </div>

      <nav className="flex-1 space-y-1 px-3">
        {NAV.map((item) => {
          const Icon = item.icon;
          const selected = item.id === active;
          const isLive = item.id === 'live' && session;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigate(item.id)}
              className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
                selected ? 'bg-indigo-500/15 text-white' : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-200'
              }`}
            >
              <Icon className={`h-5 w-5 shrink-0 ${selected ? 'text-indigo-300' : ''}`} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{item.label}</span>
                <span className="block text-[11px] text-slate-500">{item.hint}</span>
              </span>
              {isLive && (
                <span className="flex items-center gap-1.5 rounded-full bg-rose-500/15 px-2 py-0.5 font-mono text-[11px] text-rose-300">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-rose-400" />
                  {formatClock(elapsed)}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="space-y-2 border-t border-white/[0.06] p-4">
        {session && focus && (
          <div className="flex items-center gap-2 rounded-xl bg-ink-850 px-3 py-2 text-xs text-slate-300">
            <FocusDot level={focus.level} className="h-2.5 w-2.5" />
            <span className="truncate">{focus.reason}</span>
          </div>
        )}
        {settings?.mockMode ? (
          <button
            type="button"
            onClick={() => onNavigate('settings')}
            className="flex w-full items-center gap-2 rounded-xl border border-fuchsia-500/30 bg-fuchsia-500/10 px-3 py-2 text-xs text-fuchsia-200"
          >
            <FlaskConical className="h-4 w-4" /> Đang bật Chế độ Demo
          </button>
        ) : settings && !settings.apiKey ? (
          <button
            type="button"
            onClick={() => onNavigate('settings')}
            className="flex w-full items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
          >
            <KeyRound className="h-4 w-4" /> Chưa có Gemini API Key
          </button>
        ) : settings ? (
          <div className="flex items-center gap-2 rounded-xl bg-ink-850 px-3 py-2 text-xs text-slate-400">
            <span className="h-2 w-2 rounded-full bg-emerald-400" /> {settings.model}
          </div>
        ) : null}
      </div>
    </aside>
  );
}
