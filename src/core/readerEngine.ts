export interface Token {
  text: string;
  /**
   * Byte length of the token content in the source encoding.
   * Used for cheap playback progress estimation.
   */
  byteLen: number;
}

export interface TokenSource {
  next(): Token | null;
  destroy?: () => void;
}

export class ReaderEngine {
  private source: TokenSource;
  private current: Token | null = null;

  private wpm = 300;
  private msPerWord = 200;

  private lastAdvanceMs = 0;
  private paused = false;

  constructor(source: TokenSource) {
    this.source = source;
    this.recalcTiming();
  }

  setWpm(wpm: number) {
    this.wpm = wpm;
    this.recalcTiming();
  }

  pause() {
    this.paused = true;
  }

  resume(nowMs: number) {
    this.paused = false;
    this.lastAdvanceMs = nowMs;
  }

  toggle(nowMs: number) {
    this.paused ? this.resume(nowMs) : this.pause();
  }

  private recalcTiming() {
    this.msPerWord = 60000 / this.wpm;
  }

  tick(nowMs: number): Token | null {
    if (this.paused) return null;

    if (nowMs - this.lastAdvanceMs < this.msPerWord) {
      return null;
    }

    const next = this.source.next();
    if (!next) return null;

    this.lastAdvanceMs = nowMs;
    this.current = next;
    return next;
  }
}
