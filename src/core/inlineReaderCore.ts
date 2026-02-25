// File: src/inlineReaderCore.ts
import { ReaderEngine, type Token, type TokenSource } from "./readerEngine.js";
import { StaticTokenSource } from "./staticTokenSource.js";
import { FetchTokenSource } from "./fetchTokenSource.js";
import { FileTokenSource, findTokenStartBoundary } from "./fileTokenSource.js";
import { BufferedTokenSource } from "./bufferedTokenSource.js";
import { normalizeCoreConfig, type CoreConfigOverride } from "./coreConfig.js";

export type InlineReaderSource =
  | { type: "text"; value: string }
  | {
      type: "url";
      value: string;
      maxQueueTokens?: number;
      resumeQueueTokens?: number;
    }
  | {
      type: "file";
      value: File;
      chunkBytes?: number;
      maxQueueTokens?: number;
      resumeQueueTokens?: number;
    };

export interface InlineReaderCoreOptions {
  source?: InlineReaderSource;

  /**
   * Normalized speed (0.0 .. 1.0). If omitted, core uses config.speed.default.
   */
  speed?: number;

  autoplay?: boolean;

  /**
   * Optional config override (typically loaded by the runtime layer).
   */
  config?: CoreConfigOverride;
}

export interface ReaderProgress {
  index: number;
  total: number;
}

/**
 * Core-only state emitted by the engine.
 * Rendering concerns (opacity, suffix, offsets, etc.) live in the runtime layer.
 */
export interface BaseRenderState {
  text: string;
}

export interface TickResult {
  advanced: boolean;
  token: Token | null;
  state: BaseRenderState | null;
  /**
   * Playback progress in [0.0, 1.0]. Increases while playing forward and
   * decreases while rewinding.
   */
  progressRatio: number;

  /**
   * Absolute playback cursor in bytes (0..totalBytes).
   * For file sources, this is the primary seek/progress primitive.
   */
  playedBytes: number;

  /**
   * Total source size in bytes (0 if unknown/unavailable).
   */
  totalBytes: number;
}

export interface InlineReaderCoreHandle {
  play(): void;
  pause(): void;
  toggle(): void;

  // capability only; runtime decides binding/policy
  setRewind(active: boolean): void;

  // runtime drives scheduling
  tick(nowMs: number): TickResult;

  setSpeed(value: number): void;
  getSpeed(): number;

  setSource(source: InlineReaderSource): void;
  getProgress(): ReaderProgress;

  /**
   * Best-effort seek for file sources.
   * Snaps to a token start boundary without displaying partial tokens.
   */
  seekToBytes(targetBytes: number): void;

  /**
   * Returns the current absolute playback cursor and total size, in bytes.
   */
  getBytePosition(): { playedBytes: number; totalBytes: number };

  /**
   * Read-only visibility into the token buffer (runtime/policy use).
   * These do not advance playback.
   */
  peekNextTokens(count: number): Token[];
  peekPrevTokens(count: number): Token[];

  destroy(): void;
}

export class InlineReaderCore {
  static create(options: InlineReaderCoreOptions): InlineReaderCoreHandle {
    const cfg = normalizeCoreConfig(options.config);

    let totalTokens: number | null = null;
    let totalBytes = 0;
    let currentIndex = 0;

    let baseOffsetBytes = 0;
    let currentSource: InlineReaderSource | null = null;

    let bufferedSource: BufferedTokenSource | null = null;
    let engine: ReaderEngine | null = null;
    let playing = false;

    let rawRef: TokenSource | null = null;

    let speed = options.speed ?? cfg.speed.default;
    let direction: 1 | -1 = 1;

    const speedToWpm = (v: number) => {
      const t = Math.min(1, Math.max(0, v));
      return cfg.speed.minWpm + t * (cfg.speed.maxWpm - cfg.speed.minWpm);
    };

    function buildSource(src: InlineReaderSource, startOffsetBytes = 0) {
      currentSource = src;
      baseOffsetBytes = Math.max(0, Math.floor(startOffsetBytes));

      rawRef?.destroy?.();
      rawRef = null;

      let raw: TokenSource;

      if (src.type === "text") {
        const staticSource = new StaticTokenSource(src.value);
        totalTokens = staticSource.getTotalTokens();
        totalBytes = 0;
        raw = staticSource;
      } else if (src.type === "url") {
        totalTokens = null;
        totalBytes = 0;
        raw = new FetchTokenSource(src.value, {
          maxQueueTokens: src.maxQueueTokens,
          resumeQueueTokens: src.resumeQueueTokens,
        });
      } else {
        totalTokens = null;
        totalBytes = src.value.size;
        raw = new FileTokenSource(src.value, {
          chunkBytes: src.chunkBytes,
          maxQueueTokens: src.maxQueueTokens,
          resumeQueueTokens: src.resumeQueueTokens,
          startOffsetBytes: baseOffsetBytes,
        });
      }

      rawRef = raw;

      bufferedSource = new BufferedTokenSource(
        raw,
        cfg.buffer.secondsAhead,
        cfg.buffer.historySeconds,
      );
      bufferedSource.setWpm(speedToWpm(speed));

      engine = new ReaderEngine(bufferedSource);
      engine.setWpm(speedToWpm(speed));

      currentIndex = 0;

      if (playing) {
        engine.resume(performance.now());
      }
    }

    if (options.source) {
      buildSource(options.source);
    }

    if (options.autoplay) {
      playing = true;
    }

    function setRewind(active: boolean) {
      if (!bufferedSource) return;
      direction = active ? -1 : 1;
      bufferedSource.setDirection(direction);
    }
    function computeBytePosition(): { playedBytes: number; totalBytes: number } {
      if (!bufferedSource || totalBytes <= 0) return { playedBytes: 0, totalBytes };
      const playedBytes = Math.min(
        totalBytes,
        Math.max(0, baseOffsetBytes + bufferedSource.getPlayedBytes()),
      );
      return { playedBytes, totalBytes };
    }

    function computeProgressRatio(): number {
      if (!bufferedSource || totalBytes <= 0) return 0;
      const played = baseOffsetBytes + bufferedSource.getPlayedBytes();
      const ratio = played / totalBytes;
      return Math.min(1, Math.max(0, ratio));
    }

    return {
      play() {
        playing = true;
        engine?.resume(performance.now());
      },

      pause() {
        playing = false;
        engine?.pause();
      },

      toggle() {
        playing ? this.pause() : this.play();
      },

      setRewind(active: boolean) {
        setRewind(active);
      },

      tick(nowMs: number) {
        if (!playing || !engine) {
          return { advanced: false, token: null, state: null, progressRatio: computeProgressRatio(), ...computeBytePosition() };
        }

        const token = engine.tick(nowMs);
        if (!token) {
          return { advanced: false, token: null, state: null, progressRatio: computeProgressRatio(), ...computeBytePosition() };
        }

        if (direction === 1) {
          currentIndex++;
        } else {
          currentIndex = Math.max(0, currentIndex - 1);
        }
        return { advanced: true, token, state: { text: token.text }, progressRatio: computeProgressRatio(), ...computeBytePosition() };
      },

      setSpeed(v: number) {
        speed = Math.min(1, Math.max(0, v));
        const wpm = speedToWpm(speed);
        engine?.setWpm(wpm);
        bufferedSource?.setWpm(wpm);
      },

      getSpeed() {
        return speed;
      },

      setSource(src: InlineReaderSource) {
        buildSource(src);
      },

      seekToBytes(targetBytes: number) {
        const src = currentSource;
        if (!src || src.type !== "file") return;
        if (totalBytes <= 0) return;

        const current = baseOffsetBytes + (bufferedSource?.getPlayedBytes() ?? 0);
        const snapDir: 1 | -1 = targetBytes < current ? -1 : 1;

        (async () => {
          const boundary = await findTokenStartBoundary(src.value, targetBytes, snapDir);
          buildSource(src, boundary);
          bufferedSource?.setDirection(direction);
        })().catch(() => {
          // ignore seek errors in workbench context
        });
      },

      getBytePosition() {
        return computeBytePosition();
      },

      peekNextTokens(count: number) {
        if (!bufferedSource) return [];
        if (direction === 1) return Array.from(bufferedSource.peekFuture(count));
        // When rewinding, the next tokens to be played come from history (past), not future.
        // Return them in playback order (immediate-next first).
        return Array.from(bufferedSource.peekPast(count)).reverse();
      },

      peekPrevTokens(count: number) {
        return bufferedSource ? Array.from(bufferedSource.peekPast(count)) : [];
      },

      destroy() {
        playing = false;
        bufferedSource?.setDirection(1);

        rawRef?.destroy?.();
        rawRef = null;

        engine = null;
        bufferedSource = null;
        baseOffsetBytes = 0;
        currentSource = null;
      },

      getProgress: () => ({
        index: currentIndex,
        total: totalTokens ?? 0,
      }),
    };
  }
}
