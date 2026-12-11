// Audio engine of the live meeting (renderer side).
// - Microphone via getUserMedia, system audio via getDisplayMedia (the main process answers with
//   desktopCapturer + loopback audio), both mixed with the Web Audio API.
// - A chunk MediaRecorder is rotated every N seconds so each chunk is a complete, decodable WebM file.
//   The next recorder starts before the previous one stops, so no audio falls between chunks.
// - A second MediaRecorder streams the whole meeting to disk for later playback.

import type { AudioSourceMode } from '../../shared/types';
import { blobToWav } from './wav';

export interface PreparedAudio {
  simulated: boolean;
  warnings: string[];
  mic: boolean;
  system: boolean;
}

export interface ReadyChunk {
  chunkIndex: number;
  startSec: number;
  durationSec: number;
  mimeType: string;
  data: Uint8Array | null;
  silent: boolean;
}

export interface RecorderHandlers {
  onChunk: (chunk: ReadyChunk) => Promise<void>;
  onRecordingData: (data: Uint8Array) => Promise<void>;
  onLevel: (level: number) => void;
  onWarning: (message: string) => void;
}

export interface RecorderStartOptions {
  chunkSeconds: number;
  /** False in Demo Mode: audio is still recorded locally but chunks are not converted or sent. */
  sendAudio: boolean;
  handlers: RecorderHandlers;
}

interface ChunkMeta {
  index: number;
  startSec: number;
  endSec: number;
  peak: number;
}

/** Peak amplitude under which a chunk is treated as silence and not sent to the AI. */
const SILENCE_PEAK = 0.012;
const MIN_CHUNK_SEC = 1;
const STOP_TIMEOUT_MS = 6000;

function pickMimeType(): string {
  const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'];
  return candidates.find((type) => MediaRecorder.isTypeSupported(type)) ?? '';
}

function describeMediaError(error: unknown): string {
  const name = error instanceof DOMException ? error.name : '';
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'quyền truy cập bị từ chối';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'không tìm thấy thiết bị phù hợp';
    case 'NotReadableError':
      return 'thiết bị đang bị ứng dụng khác chiếm dụng';
    case 'AbortError':
      return 'thao tác bị hủy';
    case 'NotSupportedError':
      return 'hệ điều hành không hỗ trợ';
    default:
      return error instanceof Error ? error.message : String(error);
  }
}

function withTimeout(promise: Promise<unknown>, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    promise.then(
      () => {
        clearTimeout(timer);
        resolve();
      },
      () => {
        clearTimeout(timer);
        resolve();
      },
    );
  });
}

export class MeetingRecorder {
  private streams: MediaStream[] = [];
  private context: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private mixed: MediaStream | null = null;
  private mimeType = '';
  private simulated = false;
  private running = false;
  private sendAudio = true;
  private handlers: RecorderHandlers | null = null;
  private startedAt = 0;
  private chunkIndex = 0;
  private simulatedChunkStart = 0;
  private chunkRecorder: MediaRecorder | null = null;
  private currentMeta: ChunkMeta | null = null;
  private pendingStops = new Set<Promise<void>>();
  private fullRecorder: MediaRecorder | null = null;
  private fullStopped: Promise<void> = Promise.resolve();
  private sendChain: Promise<void> = Promise.resolve();
  private recordingChain: Promise<void> = Promise.resolve();
  private rotateTimer: ReturnType<typeof setInterval> | null = null;
  private levelTimer: ReturnType<typeof setInterval> | null = null;

  isRunning(): boolean {
    return this.running;
  }

  /** Acquires the requested audio sources. In Demo Mode a missing device is not fatal. */
  async prepare(source: AudioSourceMode, allowSimulated: boolean): Promise<PreparedAudio> {
    this.cleanup();
    const warnings: string[] = [];
    let mic: MediaStream | null = null;
    let system: MediaStream | null = null;

    if (source !== 'system') {
      try {
        mic = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
          video: false,
        });
      } catch (error) {
        warnings.push(`Không truy cập được micro (${describeMediaError(error)}).`);
      }
    }

    if (source !== 'mic') {
      try {
        const display = await navigator.mediaDevices.getDisplayMedia({
          audio: true,
          video: { frameRate: 1, width: 320, height: 180 },
        });
        // The screen video is only a carrier for loopback audio; keep it alive but unused.
        for (const track of display.getVideoTracks()) track.enabled = false;
        if (display.getAudioTracks().length === 0) {
          for (const track of display.getTracks()) track.stop();
          warnings.push('Hệ điều hành không cho phép thu âm thanh hệ thống (loopback).');
        } else {
          system = display;
        }
      } catch (error) {
        warnings.push(`Không thu được âm thanh hệ thống (${describeMediaError(error)}).`);
      }
    }

    if (!mic && !system) {
      if (allowSimulated) {
        this.simulated = true;
        return {
          simulated: true,
          mic: false,
          system: false,
          warnings: [...warnings, 'Chế độ Demo vẫn chạy tiếp mà không cần thiết bị âm thanh.'],
        };
      }
      throw new Error(warnings.join(' ') || 'Không có nguồn âm thanh nào khả dụng.');
    }

    this.simulated = false;
    const context = new AudioContext();
    if (context.state === 'suspended') await context.resume();
    const destination = context.createMediaStreamDestination();
    const analyser = context.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.2;
    const bus = context.createGain();
    bus.connect(destination);
    bus.connect(analyser);

    const attach = (stream: MediaStream, label: string) => {
      const audioOnly = new MediaStream(stream.getAudioTracks());
      context.createMediaStreamSource(audioOnly).connect(bus);
      this.streams.push(stream);
      for (const track of stream.getAudioTracks()) {
        track.addEventListener('ended', () => {
          if (this.running) this.handlers?.onWarning(`${label} đã bị ngắt, cuộc họp vẫn tiếp tục với nguồn còn lại.`);
        });
      }
    };
    if (mic) attach(mic, 'Micro');
    if (system) attach(system, 'Âm thanh hệ thống');

    this.context = context;
    this.analyser = analyser;
    this.mixed = destination.stream;
    return { simulated: false, mic: Boolean(mic), system: Boolean(system), warnings };
  }

  start(options: RecorderStartOptions): void {
    this.handlers = options.handlers;
    this.sendAudio = options.sendAudio;
    this.startedAt = performance.now();
    this.chunkIndex = 0;
    this.simulatedChunkStart = 0;
    this.sendChain = Promise.resolve();
    this.recordingChain = Promise.resolve();
    this.running = true;

    if (!this.simulated && this.mixed) {
      this.mimeType = pickMimeType();
      this.startChunkRecorder(0);
      this.startFullRecorder();
      this.levelTimer = setInterval(() => this.sampleLevel(), 100);
    } else {
      options.handlers.onLevel(0);
    }
    this.rotateTimer = setInterval(() => this.rotate(), options.chunkSeconds * 1000);
  }

  private elapsedSec(): number {
    return (performance.now() - this.startedAt) / 1000;
  }

  private recorderOptions(): MediaRecorderOptions {
    return this.mimeType ? { mimeType: this.mimeType, audioBitsPerSecond: 64_000 } : { audioBitsPerSecond: 64_000 };
  }

  private startChunkRecorder(startSec: number): void {
    if (!this.mixed) return;
    const recorder = new MediaRecorder(this.mixed, this.recorderOptions());
    const meta: ChunkMeta = { index: this.chunkIndex, startSec, endSec: startSec, peak: 0 };
    this.chunkIndex += 1;
    const parts: Blob[] = [];
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) parts.push(event.data);
    };
    const stopped = new Promise<void>((resolve) => {
      recorder.onstop = () => {
        const type = recorder.mimeType || this.mimeType || 'audio/webm';
        this.queueChunk(meta, new Blob(parts, { type }));
        resolve();
      };
    });
    this.pendingStops.add(stopped);
    void stopped.then(() => this.pendingStops.delete(stopped));
    recorder.start();
    this.chunkRecorder = recorder;
    this.currentMeta = meta;
  }

  private startFullRecorder(): void {
    if (!this.mixed) return;
    const recorder = new MediaRecorder(this.mixed, this.recorderOptions());
    recorder.ondataavailable = (event) => {
      if (event.data.size === 0) return;
      const blob = event.data;
      this.recordingChain = this.recordingChain
        .then(async () => {
          const data = new Uint8Array(await blob.arrayBuffer());
          await this.handlers?.onRecordingData(data);
        })
        .catch((error: unknown) => console.error('[recorder] could not save recording data', error));
    };
    this.fullStopped = new Promise<void>((resolve) => {
      recorder.onstop = () => resolve();
    });
    recorder.start(4000);
    this.fullRecorder = recorder;
  }

  private rotate(): void {
    if (!this.running) return;
    const now = this.elapsedSec();
    if (this.simulated) {
      this.queueSimulatedChunk(this.simulatedChunkStart, now);
      this.simulatedChunkStart = now;
      return;
    }
    const previous = this.chunkRecorder;
    const previousMeta = this.currentMeta;
    this.startChunkRecorder(now);
    if (previousMeta) previousMeta.endSec = now;
    if (previous && previous.state !== 'inactive') previous.stop();
  }

  private queueSimulatedChunk(startSec: number, endSec: number): void {
    const index = this.chunkIndex;
    this.chunkIndex += 1;
    const durationSec = endSec - startSec;
    if (durationSec < MIN_CHUNK_SEC) return;
    this.sendChain = this.sendChain
      .then(() =>
        this.handlers?.onChunk({ chunkIndex: index, startSec, durationSec, mimeType: 'audio/none', data: null, silent: false }),
      )
      .catch((error: unknown) => this.handlers?.onWarning(`Không gửi được đoạn #${index + 1}: ${String(error)}`));
  }

  private queueChunk(meta: ChunkMeta, blob: Blob): void {
    const durationSec = Math.max(0, meta.endSec - meta.startSec);
    this.sendChain = this.sendChain
      .then(async () => {
        const handlers = this.handlers;
        if (!handlers || durationSec < MIN_CHUNK_SEC) return;
        if (!this.sendAudio) {
          await handlers.onChunk({
            chunkIndex: meta.index,
            startSec: meta.startSec,
            durationSec,
            mimeType: 'audio/none',
            data: null,
            silent: false,
          });
          return;
        }
        const silent = meta.peak < SILENCE_PEAK || blob.size === 0;
        let data: Uint8Array | null = null;
        let mimeType = (blob.type || 'audio/webm').split(';')[0];
        if (!silent) {
          try {
            data = await blobToWav(blob);
            mimeType = 'audio/wav';
          } catch (error) {
            console.warn('[recorder] WAV conversion failed, sending WebM instead', error);
            data = new Uint8Array(await blob.arrayBuffer());
          }
        }
        await handlers.onChunk({ chunkIndex: meta.index, startSec: meta.startSec, durationSec, mimeType, data, silent });
      })
      .catch((error: unknown) => this.handlers?.onWarning(`Không gửi được đoạn #${meta.index + 1}: ${String(error)}`));
  }

  private sampleLevel(): void {
    const analyser = this.analyser;
    if (!analyser) return;
    const buffer = new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(buffer);
    let sumSquares = 0;
    let peak = 0;
    for (let i = 0; i < buffer.length; i += 1) {
      const value = buffer[i];
      sumSquares += value * value;
      const abs = Math.abs(value);
      if (abs > peak) peak = abs;
    }
    if (this.currentMeta && peak > this.currentMeta.peak) this.currentMeta.peak = peak;
    const rms = Math.sqrt(sumSquares / buffer.length);
    const db = 20 * Math.log10(rms || 1e-8);
    this.handlers?.onLevel(Math.min(1, Math.max(0, (db + 60) / 55)));
  }

  /** Stops recording, flushes the last partial chunk and waits until everything has been handed over. */
  async stop(): Promise<void> {
    if (!this.running) {
      this.cleanup();
      return;
    }
    this.running = false;
    this.clearTimers();
    const now = this.elapsedSec();

    if (this.simulated) {
      this.queueSimulatedChunk(this.simulatedChunkStart, now);
    } else {
      if (this.currentMeta) this.currentMeta.endSec = now;
      if (this.chunkRecorder && this.chunkRecorder.state !== 'inactive') this.chunkRecorder.stop();
      if (this.fullRecorder && this.fullRecorder.state !== 'inactive') this.fullRecorder.stop();
      await withTimeout(Promise.all([...this.pendingStops, this.fullStopped]), STOP_TIMEOUT_MS);
    }
    await this.sendChain;
    await this.recordingChain;
    this.handlers?.onLevel(0);
    this.cleanup();
  }

  /** Stops everything immediately without sending the remaining audio. */
  abort(): void {
    this.running = false;
    this.handlers = null;
    this.clearTimers();
    for (const recorder of [this.chunkRecorder, this.fullRecorder]) {
      if (recorder && recorder.state !== 'inactive') {
        try {
          recorder.stop();
        } catch {
          // Already stopped.
        }
      }
    }
    this.cleanup();
  }

  private clearTimers(): void {
    if (this.rotateTimer) clearInterval(this.rotateTimer);
    if (this.levelTimer) clearInterval(this.levelTimer);
    this.rotateTimer = null;
    this.levelTimer = null;
  }

  private cleanup(): void {
    this.clearTimers();
    for (const stream of this.streams) for (const track of stream.getTracks()) track.stop();
    this.streams = [];
    if (this.context && this.context.state !== 'closed') void this.context.close();
    this.context = null;
    this.analyser = null;
    this.mixed = null;
    this.chunkRecorder = null;
    this.fullRecorder = null;
    this.currentMeta = null;
    this.pendingStops.clear();
    this.fullStopped = Promise.resolve();
    this.simulated = false;
  }
}

/** One recorder for the whole renderer: it must survive page navigation inside the app. */
export const meetingRecorder = new MeetingRecorder();
