import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { FocusAlert, FocusStatus, LiveSession, StartMeetingInput } from '../../shared/types';
import { api, errorMessage } from '../lib/api';
import { formatClock } from '../lib/format';
import { meetingRecorder, type PreparedAudio } from '../lib/recorder';
import { useToast } from './ToastContext';

export type MeetingPhase = 'idle' | 'preparing' | 'recording' | 'stopping';

interface MeetingContextValue {
  session: LiveSession | null;
  focus: FocusStatus | null;
  level: number;
  phase: MeetingPhase;
  audio: PreparedAudio | null;
  /** True when main still has a session but this window lost its recorder (e.g. after a reload). */
  orphaned: boolean;
  latestAlert: FocusAlert | null;
  widgetVisible: boolean;
  startMeeting: (input: StartMeetingInput) => Promise<boolean>;
  stopMeeting: () => Promise<void>;
  cancelMeeting: () => Promise<void>;
  addBookmark: (note?: string) => Promise<void>;
  toggleWidget: () => Promise<void>;
  dismissAlert: () => void;
}

const MeetingContext = createContext<MeetingContextValue | null>(null);

/** Short two-tone chime for urgent alerts, generated with Web Audio (no audio assets needed). */
function playChime(): void {
  try {
    const context = new AudioContext();
    const now = context.currentTime;
    [880, 1320].forEach((frequency, index) => {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = 'sine';
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, now + index * 0.18);
      gain.gain.exponentialRampToValueAtTime(0.25, now + index * 0.18 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + index * 0.18 + 0.32);
      oscillator.connect(gain).connect(context.destination);
      oscillator.start(now + index * 0.18);
      oscillator.stop(now + index * 0.18 + 0.35);
    });
    window.setTimeout(() => void context.close(), 1000);
  } catch {
    // Audio output unavailable; the visual alert is still shown.
  }
}

export function MeetingProvider({ children, onMeetingSaved }: { children: ReactNode; onMeetingSaved: (meetingId: string) => void }) {
  const toast = useToast();
  const [session, setSession] = useState<LiveSession | null>(null);
  const [focus, setFocus] = useState<FocusStatus | null>(null);
  const [level, setLevel] = useState(0);
  const [phase, setPhase] = useState<MeetingPhase>('idle');
  const [audio, setAudio] = useState<PreparedAudio | null>(null);
  const [latestAlert, setLatestAlert] = useState<FocusAlert | null>(null);
  const [widgetVisible, setWidgetVisible] = useState(false);

  const phaseRef = useRef<MeetingPhase>('idle');
  const stoppingRef = useRef(false);
  const onSavedRef = useRef(onMeetingSaved);
  onSavedRef.current = onMeetingSaved;

  const updatePhase = useCallback((next: MeetingPhase) => {
    phaseRef.current = next;
    setPhase(next);
  }, []);

  const stopMeeting = useCallback(async () => {
    if (stoppingRef.current) return;
    stoppingRef.current = true;
    updatePhase('stopping');
    try {
      await meetingRecorder.stop();
      setLevel(0);
      const result = await api.meeting.finalize();
      setAudio(null);
      updatePhase('idle');
      toast.push({ kind: 'success', title: 'Đã lưu cuộc họp', message: 'Báo cáo và danh sách công việc đã sẵn sàng.' });
      onSavedRef.current(result.meetingId);
    } catch (error) {
      toast.push({ kind: 'error', title: 'Không kết thúc được cuộc họp', message: errorMessage(error) });
      const live = await api.meeting.getSession().catch(() => null);
      updatePhase(live ? 'recording' : 'idle');
    } finally {
      stoppingRef.current = false;
    }
  }, [toast, updatePhase]);

  // Keep the latest stop handler for events coming from the widget.
  const stopRef = useRef(stopMeeting);
  stopRef.current = stopMeeting;

  useEffect(() => {
    let disposed = false;
    void api.meeting.getSession().then((live) => {
      if (disposed) return;
      setSession(live);
      if (live && phaseRef.current === 'idle') updatePhase('recording');
    });
    void api.focus.getStatus().then((status) => !disposed && setFocus(status));
    void api.widget.isVisible().then((visible) => !disposed && setWidgetVisible(visible));

    const unsubscribers = [
      api.meeting.onSession((live) => {
        setSession(live);
        if (!live && phaseRef.current === 'recording' && !stoppingRef.current) {
          updatePhase('idle');
          setLevel(0);
        }
      }),
      api.focus.onStatus((status) => {
        setFocus(status);
        // An off-task banner goes away by itself once the user is back on track.
        if (status.level === 'FOCUSED') setLatestAlert((alert) => (alert?.kind === 'off-task' ? null : alert));
      }),
      api.focus.onAlert((alert) => {
        setLatestAlert(alert);
        if (alert.kind === 'name-mention') playChime();
      }),
      api.widget.onVisibility(setWidgetVisible),
      api.meeting.onStopRequested(() => void stopRef.current()),
    ];
    return () => {
      disposed = true;
      unsubscribers.forEach((unsubscribe) => unsubscribe());
    };
  }, [updatePhase]);

  const startMeeting = useCallback(
    async (input: StartMeetingInput) => {
      if (phaseRef.current !== 'idle') return false;
      updatePhase('preparing');
      try {
        const settings = await api.settings.get();
        if (!settings.mockMode && !settings.apiKey) {
          throw new Error('Chưa có Gemini API Key. Vào Cài đặt để nhập key hoặc bật Chế độ Demo để dùng thử.');
        }
        await api.app.ensureMediaAccess();
        const prepared = await meetingRecorder.prepare(input.audioSource, settings.mockMode);
        setAudio(prepared);
        for (const warning of prepared.warnings) toast.push({ kind: 'warning', title: 'Nguồn âm thanh', message: warning });

        let live: LiveSession;
        try {
          live = await api.meeting.start(input);
        } catch (error) {
          meetingRecorder.abort();
          throw error;
        }
        setSession(live);
        const sessionId = live.id;
        meetingRecorder.start({
          chunkSeconds: live.chunkSeconds,
          sendAudio: !live.mock,
          handlers: {
            onChunk: (chunk) => api.meeting.sendChunk({ ...chunk, sessionId }),
            onRecordingData: (data) => api.meeting.appendRecording(sessionId, data),
            onLevel: setLevel,
            onWarning: (message) => toast.push({ kind: 'warning', title: 'Ghi âm', message }),
          },
        });
        updatePhase('recording');
        return true;
      } catch (error) {
        setAudio(null);
        updatePhase('idle');
        toast.push({ kind: 'error', title: 'Không bắt đầu được cuộc họp', message: errorMessage(error) });
        return false;
      }
    },
    [toast, updatePhase],
  );

  const cancelMeeting = useCallback(async () => {
    meetingRecorder.abort();
    setLevel(0);
    setAudio(null);
    try {
      await api.meeting.cancel();
      toast.push({ kind: 'info', title: 'Đã hủy cuộc họp', message: 'Bản ghi âm và transcript của cuộc họp này đã bị xóa.' });
    } catch (error) {
      toast.push({ kind: 'error', title: 'Không hủy được cuộc họp', message: errorMessage(error) });
    }
    updatePhase('idle');
  }, [toast, updatePhase]);

  const addBookmark = useCallback(
    async (note = '') => {
      try {
        const bookmark = await api.meeting.addBookmark(note);
        if (bookmark) {
          toast.push({
            kind: 'success',
            title: `Đã bookmark tại [${formatClock(bookmark.offsetSec)}]`,
            message: bookmark.note || 'Đoạn đang nói sẽ được gắn sao khi chép lời xong.',
            durationMs: 3000,
          });
        }
      } catch (error) {
        toast.push({ kind: 'error', title: 'Không thêm được bookmark', message: errorMessage(error) });
      }
    },
    [toast],
  );

  const toggleWidget = useCallback(async () => {
    try {
      setWidgetVisible(await api.widget.setVisible(!widgetVisible));
    } catch (error) {
      toast.push({ kind: 'error', title: 'Cửa sổ nổi', message: errorMessage(error) });
    }
  }, [toast, widgetVisible]);

  const dismissAlert = useCallback(() => setLatestAlert(null), []);

  const orphaned = Boolean(session && session.status === 'recording' && phase === 'recording' && !meetingRecorder.isRunning());

  const value = useMemo<MeetingContextValue>(
    () => ({
      session,
      focus,
      level,
      phase,
      audio,
      orphaned,
      latestAlert,
      widgetVisible,
      startMeeting,
      stopMeeting,
      cancelMeeting,
      addBookmark,
      toggleWidget,
      dismissAlert,
    }),
    [session, focus, level, phase, audio, orphaned, latestAlert, widgetVisible, startMeeting, stopMeeting, cancelMeeting, addBookmark, toggleWidget, dismissAlert],
  );

  return <MeetingContext.Provider value={value}>{children}</MeetingContext.Provider>;
}

export function useMeeting(): MeetingContextValue {
  const context = useContext(MeetingContext);
  if (!context) throw new Error('useMeeting must be used inside MeetingProvider');
  return context;
}
