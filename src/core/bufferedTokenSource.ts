import { Token, TokenSource } from "./readerEngine.js";

type Direction = 1 | -1;

export class BufferedTokenSource implements TokenSource {
  private future: Token[] = [];
  private past: Token[] = [];

  private futureBytes = 0;
  private pastBytes = 0;
  private positionBytes = 0;

  private readonly raw: TokenSource;
  private readonly secondsAhead: number;
  private readonly historySeconds: number;

  private wpm = 300;
  private direction: Direction = 1;

  constructor(raw: TokenSource, secondsAhead = 60, historySeconds = 60) {
    this.raw = raw;
    this.secondsAhead = secondsAhead;
    this.historySeconds = historySeconds;
  }

  setWpm(wpm: number) {
    this.wpm = wpm;
  }

  setDirection(dir: Direction) {
    this.direction = dir;
  }

  private get wordsPerSecond(): number {
    return this.wpm / 60;
  }

  private get targetFutureSize(): number {
    return Math.ceil(this.wordsPerSecond * this.secondsAhead);
  }

  private get maxHistorySize(): number {
    return Math.ceil(this.wordsPerSecond * this.historySeconds);
  }

  private refillFuture() {
    while (this.future.length < this.targetFutureSize) {
      const next = this.raw.next();
      if (!next) break;
      this.future.push(next);
      this.futureBytes += next.byteLen;
    }
  }

  /**
   * Runtime/policy-only visibility into buffered tokens.
   * Does not advance playback; may trigger a refill to satisfy requested size.
   */
  peekFuture(count: number): readonly Token[] {
    const n = Math.max(0, Math.floor(count));
    if (n === 0) return [];
    this.refillFuture();
    return this.future.slice(0, n);
  }

  /**
   * Runtime/policy-only visibility into recently played tokens.
   * Returns the most recent tokens in forward-playback order.
   */
  peekPast(count: number): readonly Token[] {
    const n = Math.max(0, Math.floor(count));
    if (n === 0) return [];
    const start = Math.max(0, this.past.length - n);
    return this.past.slice(start);
  }

  next(): Token | null {
    // Forward playback
    if (this.direction === 1) {
      this.refillFuture();

      if (this.future.length === 0) {
        return null;
      }

      const token = this.future.shift()!;
      this.futureBytes -= token.byteLen;
      this.past.push(token);
      this.pastBytes += token.byteLen;
      this.positionBytes += token.byteLen;

      // enforce history bound
      if (this.past.length > this.maxHistorySize) {
        const dropped = this.past.shift()!;
        this.pastBytes -= dropped.byteLen;
      }

      return token;
    }

    // Rewind playback
    if (this.direction === -1) {
      if (this.past.length === 0) {
        return null;
      }

      const token = this.past.pop()!;
      this.pastBytes -= token.byteLen;
      this.positionBytes = Math.max(0, this.positionBytes - token.byteLen);
      this.future.unshift(token);
      this.futureBytes += token.byteLen;
      return token;
    }

    return null;
  }


  getPlayedBytes(): number {
    return this.positionBytes;
  }

  getTotalBufferedBytes(): { futureBytes: number; pastBytes: number } {
    return { futureBytes: this.futureBytes, pastBytes: this.pastBytes };
  }
}
