import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { FolderOpen, Headphones } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import { formatBytes } from '../lib/format';
import { Spinner } from './ui';

export interface AudioPlayerHandle {
  seek: (seconds: number) => void;
}

type State = { kind: 'idle' } | { kind: 'loading' } | { kind: 'ready'; url: string; size: number } | { kind: 'error'; message: string };

/** Lazily loads the meeting recording from disk and plays it; transcript timestamps can seek into it. */
export const AudioPlayer = forwardRef<AudioPlayerHandle, { meetingId: string; hasRecording: boolean }>(function AudioPlayer(
  { meetingId, hasRecording },
  ref,
) {
  const [state, setState] = useState<State>({ kind: 'idle' });
  const audioRef = useRef<HTMLAudioElement>(null);
  const pendingSeek = useRef<number | null>(null);
  const fixingDuration = useRef(false);
  const urlRef = useRef<string | null>(null);

  useEffect(
    () => () => {
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    },
    [],
  );

  const load = useCallback(async () => {
    setState({ kind: 'loading' });
    try {
      const bytes = await api.meetings.readRecording(meetingId);
      if (!bytes || bytes.byteLength === 0) {
        setState({ kind: 'error', message: 'Không tìm thấy file ghi âm của cuộc họp này.' });
        return;
      }
      const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'audio/webm' }));
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      urlRef.current = url;
      setState({ kind: 'ready', url, size: bytes.byteLength });
    } catch (error) {
      setState({ kind: 'error', message: errorMessage(error) });
    }
  }, [meetingId]);

  useImperativeHandle(
    ref,
    () => ({
      seek: (seconds: number) => {
        const audio = audioRef.current;
        if (audio && state.kind === 'ready' && !fixingDuration.current) {
          audio.currentTime = seconds;
          void audio.play();
        } else {
          pendingSeek.current = seconds;
          if (state.kind === 'idle' && hasRecording) void load();
        }
      },
    }),
    [state.kind, hasRecording, load],
  );

  if (!hasRecording) {
    return <p className="text-xs text-slate-500">Cuộc họp này không có file ghi âm (Chế độ Demo không thiết bị hoặc ghi âm bị tắt).</p>;
  }

  if (state.kind === 'idle') {
    return (
      <button type="button" className="btn btn-secondary btn-sm" onClick={() => void load()}>
        <Headphones className="h-4 w-4" /> Nghe lại bản ghi âm
      </button>
    );
  }

  if (state.kind === 'loading') {
    return (
      <span className="inline-flex items-center gap-2 text-sm text-slate-400">
        <Spinner /> Đang tải bản ghi âm…
      </span>
    );
  }

  if (state.kind === 'error') {
    return <p className="text-xs text-rose-300">{state.message}</p>;
  }

  return (
    <div className="flex w-full items-center gap-3">
      <audio
        ref={audioRef}
        src={state.url}
        controls
        preload="metadata"
        className="h-9 flex-1"
        onLoadedMetadata={(event) => {
          const audio = event.currentTarget;
          // MediaRecorder WebM files have no duration header; seeking far ahead makes Chromium compute it.
          if (!Number.isFinite(audio.duration)) {
            fixingDuration.current = true;
            audio.currentTime = 1e101;
          } else if (pendingSeek.current !== null) {
            audio.currentTime = pendingSeek.current;
            pendingSeek.current = null;
            void audio.play();
          }
        }}
        onDurationChange={(event) => {
          const audio = event.currentTarget;
          if (fixingDuration.current && Number.isFinite(audio.duration)) {
            fixingDuration.current = false;
            audio.currentTime = pendingSeek.current ?? 0;
            if (pendingSeek.current !== null) void audio.play();
            pendingSeek.current = null;
          }
        }}
      />
      <span className="text-xs text-slate-500">{formatBytes(state.size)}</span>
      <button type="button" className="icon-btn" title="Mở thư mục chứa file ghi âm" onClick={() => void api.meetings.showRecording(meetingId)}>
        <FolderOpen className="h-4 w-4" />
      </button>
    </div>
  );
});
