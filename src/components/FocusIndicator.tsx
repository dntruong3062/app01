import { AppWindow, Brain, ShieldAlert, ShieldCheck, ShieldQuestion } from 'lucide-react';
import type { ClassificationSource, FocusLevel, FocusStatus } from '../../shared/types';

export const LEVEL_META: Record<FocusLevel, { label: string; dot: string; text: string; ring: string }> = {
  FOCUSED: { label: 'Tập trung', dot: 'bg-emerald-400', text: 'text-emerald-300', ring: 'ring-emerald-400/30' },
  SUSPECT: { label: 'Nghi ngờ', dot: 'bg-amber-400', text: 'text-amber-300', ring: 'ring-amber-400/30' },
  OFF_TASK: { label: 'Làm việc riêng', dot: 'bg-rose-500', text: 'text-rose-300', ring: 'ring-rose-500/40' },
  IDLE: { label: 'Chưa theo dõi', dot: 'bg-slate-500', text: 'text-slate-400', ring: 'ring-slate-500/20' },
};

export const SOURCE_LABEL: Record<ClassificationSource, string> = {
  self: 'Ứng dụng MeetPulse',
  system: 'Màn hình hệ thống',
  whitelist: 'Tầng 1 · Whitelist',
  blacklist: 'Tầng 1 · Blacklist',
  ai: 'Tầng 2 · AI',
  'ai-cache': 'Tầng 2 · AI (cache)',
  heuristic: 'Tầng 2 · Từ khóa dự phòng',
  simulated: 'Mô phỏng Demo',
  none: 'Không xác định',
};

export function FocusDot({ level, className = 'h-3 w-3' }: { level: FocusLevel; className?: string }) {
  const meta = LEVEL_META[level];
  return (
    <span className="relative inline-flex">
      {level === 'OFF_TASK' && <span className={`absolute inline-flex h-full w-full animate-ping rounded-full ${meta.dot} opacity-60`} />}
      <span className={`relative inline-flex rounded-full ${meta.dot} ${className}`} />
    </span>
  );
}

export function FocusIndicator({ status }: { status: FocusStatus | null }) {
  const level = status?.level ?? 'IDLE';
  const meta = LEVEL_META[level];
  const Icon = level === 'OFF_TASK' ? ShieldAlert : level === 'SUSPECT' ? ShieldQuestion : ShieldCheck;
  const progress = status && status.thresholdSec > 0 ? Math.min(1, status.offTaskSec / status.thresholdSec) : 0;

  return (
    <div className={`card p-5 ring-1 ${meta.ring} ${level === 'OFF_TASK' ? 'animate-alert-pulse' : ''}`}>
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-400">
          <Brain className="h-4 w-4" />
          Smart Focus Guardian
        </div>
        <div className={`flex items-center gap-2 text-sm font-semibold ${meta.text}`}>
          <FocusDot level={level} />
          {meta.label}
        </div>
      </div>

      <div className="mt-4 flex items-start gap-3">
        <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-ink-700 ${meta.text}`}>
          <Icon className="h-5 w-5" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-sm text-slate-200">
            <AppWindow className="h-3.5 w-3.5 shrink-0 text-slate-500" />
            <span className="truncate" title={status?.windowTitle}>
              {status?.windowTitle || (status?.active ? 'Đang đọc cửa sổ…' : 'Chưa bắt đầu')}
            </span>
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {status?.processName ? `${status.processName} · ` : ''}
            {status ? SOURCE_LABEL[status.source] : ''}
          </div>
          <p className="mt-2 text-sm text-slate-300">{status?.reason ?? 'Chưa có cuộc họp nào đang diễn ra'}</p>
        </div>
      </div>

      {status?.active && (status.category === 'OFF_TASK' || status.offTaskSec > 0) && (
        <div className="mt-4">
          <div className="mb-1 flex justify-between text-xs text-slate-400">
            <span>{status.alerting ? 'Đã cảnh báo' : 'Thời gian rời cuộc họp'}</span>
            <span>
              {status.offTaskSec}s / {status.thresholdSec}s
            </span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-ink-700">
            <div
              className={`h-full rounded-full transition-all duration-500 ${status.alerting ? 'bg-rose-500' : 'bg-amber-400'}`}
              style={{ width: `${progress * 100}%` }}
            />
          </div>
        </div>
      )}

      {status && !status.platformSupported && (
        <p className="mt-3 rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
          Hệ điều hành này chưa hỗ trợ đọc cửa sổ đang mở (Linux cần cài xdotool).
        </p>
      )}
    </div>
  );
}
