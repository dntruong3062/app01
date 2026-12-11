import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { CircleCheck, CircleX, Info, TriangleAlert, X } from 'lucide-react';
import { api } from '../lib/api';

export type ToastKind = 'info' | 'success' | 'warning' | 'error';

export interface ToastInput {
  kind: ToastKind;
  title: string;
  message?: string;
  durationMs?: number;
}

interface Toast extends ToastInput {
  id: number;
}

interface ToastContextValue {
  push: (toast: ToastInput) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

const STYLES: Record<ToastKind, { icon: typeof Info; className: string }> = {
  info: { icon: Info, className: 'border-sky-500/30 text-sky-300' },
  success: { icon: CircleCheck, className: 'border-emerald-500/30 text-emerald-300' },
  warning: { icon: TriangleAlert, className: 'border-amber-500/30 text-amber-300' },
  error: { icon: CircleX, className: 'border-rose-500/30 text-rose-300' },
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const push = useCallback(
    (input: ToastInput) => {
      const id = nextId.current++;
      setToasts((current) => [...current.slice(-4), { ...input, id }]);
      const duration = input.durationMs ?? (input.kind === 'error' ? 9000 : 5000);
      window.setTimeout(() => dismiss(id), duration);
    },
    [dismiss],
  );

  // Notices pushed from the main process (transcription errors, recovered drafts…).
  useEffect(
    () => api.app.onNotice((notice) => push({ kind: notice.kind, title: notice.title, message: notice.message })),
    [push],
  );

  const value = useMemo(() => ({ push }), [push]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="pointer-events-none fixed bottom-5 right-5 z-[60] flex w-[380px] flex-col gap-2">
        {toasts.map((toast) => {
          const style = STYLES[toast.kind];
          const Icon = style.icon;
          return (
            <div
              key={toast.id}
              className={`pointer-events-auto animate-fade-in rounded-xl border bg-ink-800/95 p-3.5 shadow-2xl shadow-black/40 backdrop-blur ${style.className}`}
            >
              <div className="flex items-start gap-3">
                <Icon className="mt-0.5 h-5 w-5 shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-white">{toast.title}</p>
                  {toast.message && <p className="mt-0.5 break-words text-sm text-slate-300">{toast.message}</p>}
                </div>
                <button type="button" className="icon-btn -mr-1 -mt-1 h-7 w-7" onClick={() => dismiss(toast.id)} aria-label="Đóng">
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const context = useContext(ToastContext);
  if (!context) throw new Error('useToast must be used inside ToastProvider');
  return context;
}
