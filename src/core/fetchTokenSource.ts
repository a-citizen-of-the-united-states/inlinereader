import { Token, TokenSource } from "./readerEngine.js";


function utf8ByteLen(s: string): number {
  // Fast path for ASCII.
  let bytes = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) bytes += 1;
    else if (c < 0x800) bytes += 2;
    else if (c >= 0xd800 && c <= 0xdbff) {
      // surrogate pair
      i++;
      bytes += 4;
    } else bytes += 3;
  }
  return bytes;
}

export interface FetchTokenSourceOptions {
  maxQueueTokens?: number;
  resumeQueueTokens?: number;
}

type Deferred = {
  promise: Promise<void>;
  resolve: () => void;
};

function createDeferred(): Deferred {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function isWhitespaceCodePoint(code: number): boolean {
  // Fast path for ASCII whitespace + common unicode spaces.
  if (code <= 32) return true;
  return code === 0x00a0 || code === 0x2028 || code === 0x2029 || code === 0x3000;
}

function produceTokens(
  input: string,
  startIndex: number,
  queue: Token[],
  maxQueueTokens: number,
  final: boolean,
): { buffer: string; index: number } {
  let buffer = input;
  let i = startIndex;

  while (queue.length < maxQueueTokens) {
    const len = buffer.length;

    // Skip whitespace.
    while (i < len && isWhitespaceCodePoint(buffer.charCodeAt(i))) i++;

    if (i >= len) {
      return { buffer: "", index: 0 };
    }

    const tokenStart = i;

    // Scan token.
    while (i < len && !isWhitespaceCodePoint(buffer.charCodeAt(i))) i++;

    if (i >= len) {
      if (final) {
        queue.push({ text: buffer.slice(tokenStart), byteLen: utf8ByteLen(buffer.slice(tokenStart)) });
        return { buffer: "", index: 0 };
      }

      // Keep partial token only.
      return { buffer: buffer.slice(tokenStart), index: 0 };
    }

    queue.push({ text: buffer.slice(tokenStart, i), byteLen: utf8ByteLen(buffer.slice(tokenStart, i)) });

    // Compact if we have consumed a lot.
    if (i > 4096 && i > buffer.length / 2) {
      buffer = buffer.slice(i);
      i = 0;
    }
  }

  // Queue full: compact a bit to avoid retaining huge prefixes.
  if (i > 4096 && i > buffer.length / 2) {
    buffer = buffer.slice(i);
    i = 0;
  }

  return { buffer, index: i };
}

export class FetchTokenSource implements TokenSource {
  private queue: Token[] = [];
  private done = false;
  private aborted = false;

  private readonly maxQueueTokens: number;
  private readonly resumeQueueTokens: number;

  private resumeWaiter: Deferred | null = null;
  private abortController = new AbortController();

  constructor(url: string, options: FetchTokenSourceOptions = {}) {
    const max = Math.floor(options.maxQueueTokens ?? 5000);
    const clampedMax = Number.isFinite(max) ? Math.max(16, max) : 5000;

    const resume = Math.floor(options.resumeQueueTokens ?? Math.floor(clampedMax / 2));
    const clampedResume = Number.isFinite(resume)
      ? Math.max(0, Math.min(clampedMax - 1, resume))
      : Math.floor(clampedMax / 2);

    this.maxQueueTokens = clampedMax;
    this.resumeQueueTokens = clampedResume;

    this.startFetch(url).catch((err) => {
      if (!this.aborted) {
        // eslint-disable-next-line no-console
        console.error("FetchTokenSource error:", err);
      }
      this.done = true;
      this.resumeWaiter?.resolve();
    });
  }

  destroy(): void {
    if (this.aborted) return;
    this.aborted = true;
    this.done = true;
    this.abortController.abort();
    this.resumeWaiter?.resolve();
    this.resumeWaiter = null;
  }

  private waitForDrain(): Promise<void> {
    if (!this.resumeWaiter) {
      this.resumeWaiter = createDeferred();
    }
    return this.resumeWaiter.promise;
  }

  private maybeResumeProducer() {
    if (!this.resumeWaiter) return;
    if (this.queue.length <= this.resumeQueueTokens) {
      const waiter = this.resumeWaiter;
      this.resumeWaiter = null;
      waiter.resolve();
    }
  }

  private async startFetch(url: string) {
    const response = await fetch(url, { signal: this.abortController.signal });
    if (!response.body) {
      throw new Error("Streaming not supported");
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();

    let buffer = "";
    let index = 0;
    let doneReading = false;

    while (!this.aborted && !doneReading) {
      if (this.queue.length >= this.maxQueueTokens) {
        await this.waitForDrain();
        continue;
      }

      const { value, done } = await reader.read();
      if (done) {
        doneReading = true;
        buffer += decoder.decode();
      } else if (value) {
        buffer += decoder.decode(value, { stream: true });
      }

      const produced = produceTokens(
        buffer,
        index,
        this.queue,
        this.maxQueueTokens,
        false,
      );
      buffer = produced.buffer;
      index = produced.index;
    }

    // Flush remaining buffer once reading is complete.
    while (!this.aborted) {
      if (this.queue.length >= this.maxQueueTokens) {
        await this.waitForDrain();
        continue;
      }

      const produced = produceTokens(
        buffer,
        index,
        this.queue,
        this.maxQueueTokens,
        true,
      );
      buffer = produced.buffer;
      index = produced.index;

      if (buffer.length === 0) break;

      // If buffer is non-empty, queue is full, or partial token remains; loop.
      if (this.queue.length >= this.maxQueueTokens) {
        await this.waitForDrain();
      }
    }

    this.done = true;
    this.resumeWaiter?.resolve();
    this.resumeWaiter = null;
  }

  next(): Token | null {
    if (this.queue.length > 0) {
      const t = this.queue.shift()!;
      this.maybeResumeProducer();
      return t;
    }

    if (this.done) {
      return null;
    }

    return null;
  }
}
