import { Token, TokenSource } from "./readerEngine.js";

export interface FileTokenSourceOptions {
  chunkBytes?: number;
  maxQueueTokens?: number;
  resumeQueueTokens?: number;
  /**
   * Absolute byte offset to start reading from.
   * Used for runtime-level seeking. Must be within [0, file.size].
   */
  startOffsetBytes?: number;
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

type TextEncoding = "utf-8" | "utf-16le" | "utf-16be";

type SeekDirection = 1 | -1;

function detectBom(bytes: Uint8Array): { encoding: TextEncoding; skip: number } {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return { encoding: "utf-8", skip: 3 };
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return { encoding: "utf-16le", skip: 2 };
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return { encoding: "utf-16be", skip: 2 };
  }
  return { encoding: "utf-8", skip: 0 };
}


function utf8ByteLenRange(s: string, start: number, end: number): number {
  let bytes = 0;
  for (let i = start; i < end; i++) {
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

function byteLenForEncodingRange(
  s: string,
  start: number,
  end: number,
  encoding: TextEncoding,
): number {
  if (encoding === "utf-16le" || encoding === "utf-16be") {
    return Math.max(0, end - start) * 2;
  }
  return utf8ByteLenRange(s, start, end);
}

function byteLenForEncoding(s: string, encoding: TextEncoding): number {
  return byteLenForEncodingRange(s, 0, s.length, encoding);
}

function alignChunkBytes(chunkBytes: number, encoding: TextEncoding): number {
  if (encoding === "utf-16le" || encoding === "utf-16be") {
    return chunkBytes - (chunkBytes % 2);
  }
  return chunkBytes;
}


function isWhitespaceCodePoint(code: number): boolean {
  if (code <= 32) return true;
  return code === 0x00a0 || code === 0x2028 || code === 0x2029 || code === 0x3000;
}

function isWhitespaceByte(b: number): boolean {
  return b <= 0x20;
}

function produceTokens(
  input: string,
  startIndex: number,
  queue: Token[],
  maxQueueTokens: number,
  final: boolean,
  encoding: TextEncoding,
): { buffer: string; index: number } {
  let buffer = input;
  let i = startIndex;

  while (queue.length < maxQueueTokens) {
    const len = buffer.length;

    const spanStart = i;

    while (i < len && isWhitespaceCodePoint(buffer.charCodeAt(i))) i++;

    if (i >= len) {
      if (!final && spanStart > 0) {
        // Drop already-consumed prefix to avoid unbounded whitespace carry.
        buffer = buffer.slice(spanStart);
        i = 0;
      }
      return { buffer: final ? "" : buffer, index: final ? 0 : i };
    }

    const tokenStart = i;

    while (i < len && !isWhitespaceCodePoint(buffer.charCodeAt(i))) i++;

    if (i >= len) {
      if (final) {
        const t = buffer.slice(tokenStart);
        const byteLen = byteLenForEncodingRange(buffer, spanStart, len, encoding);
        queue.push({ text: t, byteLen });
        return { buffer: "", index: 0 };
      }
      // Keep pending token (and any leading whitespace) to complete in next chunk.
      return { buffer: buffer.slice(spanStart), index: 0 };
    }

    const tokenEnd = i;

    while (i < len && isWhitespaceCodePoint(buffer.charCodeAt(i))) i++;

    const t = buffer.slice(tokenStart, tokenEnd);
    const byteLen = byteLenForEncodingRange(buffer, spanStart, i, encoding);

    queue.push({ text: t, byteLen });

    if (i > 4096 && i > buffer.length / 2) {
      buffer = buffer.slice(i);
      i = 0;
    }
  }

  if (i > 4096 && i > buffer.length / 2) {
    buffer = buffer.slice(i);
    i = 0;
  }

  return { buffer, index: i };
}

export async function findTokenStartBoundary(
  file: File,
  targetBytes: number,
  direction: SeekDirection,
  options: { backtrackBytes?: number; windowBytes?: number } = {},
): Promise<number> {
  const totalBytes = file.size;
  if (totalBytes <= 0) return 0;

  const target = Math.max(0, Math.min(totalBytes, Math.floor(targetBytes)));
  const backtrackBytes = Math.max(0, Math.floor(options.backtrackBytes ?? 1024));
  const windowBytes = Math.max(256, Math.floor(options.windowBytes ?? 32 * 1024));

  // Detect BOM / encoding using the first few bytes.
  const headEnd = Math.min(totalBytes, 4);
  const headSlice = file.slice(0, headEnd);
  const headBuf = new Uint8Array(await headSlice.arrayBuffer());
  const { encoding, skip } = detectBom(headBuf);

  const scanStartRaw = Math.max(0, target - backtrackBytes);
  const scanEndRaw = Math.min(totalBytes, target + windowBytes);

  // Keep UTF-16 aligned.
  let scanStart = scanStartRaw;
  let scanEnd = scanEndRaw;
  if (encoding === "utf-16le" || encoding === "utf-16be") {
    scanStart -= scanStart % 2;
    scanEnd -= scanEnd % 2;
  }

  if (scanEnd <= scanStart) {
    return totalBytes; // EOF fallback
  }

  let ab = await file.slice(scanStart, scanEnd).arrayBuffer();
  let bytes = new Uint8Array(ab);

  const windowIsFileStart = scanStart === 0;
  let baseOffset = scanStart;

  if (windowIsFileStart && skip > 0) {
    const s = Math.min(skip, bytes.length);
    bytes = bytes.subarray(s);
    baseOffset += s;
  }

  // Empty after BOM removal.
  if (bytes.length === 0) {
    return totalBytes;
  }

  let best: number | null = null;
  let first: number | null = null;
  let last: number | null = null;

  if (encoding === "utf-8") {
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i]!;
      if (isWhitespaceByte(b)) continue;

      const isStart =
        (i > 0 && isWhitespaceByte(bytes[i - 1]!)) || (i === 0 && windowIsFileStart);

      if (!isStart) continue;

      const abs = baseOffset + i;

      first ??= abs;
      last = abs;

      if (direction === 1) {
        if (abs >= target && (best == null || abs < best)) best = abs;
      } else {
        if (abs <= target && (best == null || abs > best)) best = abs;
      }
    }
  } else {
    const decoder = new TextDecoder(encoding);
    const text = decoder.decode(bytes);

    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      if (isWhitespaceCodePoint(code)) continue;

      const prevIsWs = i > 0 ? isWhitespaceCodePoint(text.charCodeAt(i - 1)) : false;
      const isStart = prevIsWs || (i === 0 && windowIsFileStart);
      if (!isStart) continue;

      const abs = baseOffset + i * 2;

      first ??= abs;
      last = abs;

      if (direction === 1) {
        if (abs >= target && (best == null || abs < best)) best = abs;
      } else {
        if (abs <= target && (best == null || abs > best)) best = abs;
      }
    }
  }

  if (best != null) return best;

  if (direction === -1) {
    return first ?? 0;
  }

  return last ?? totalBytes;
}

/**
 * Chunked, backpressured token source for local File inputs.
 *
 * Reads bytes incrementally via file.slice(...).arrayBuffer() and produces
 * whitespace-delimited tokens without ever materializing the full file.
 */
export class FileTokenSource implements TokenSource {
  private queue: Token[] = [];
  private done = false;
  private aborted = false;

  private readonly file: File;
  private readonly chunkBytes: number;

  private readonly maxQueueTokens: number;
  private readonly resumeQueueTokens: number;
  private readonly startOffsetBytes: number;

  private resumeWaiter: Deferred | null = null;

  constructor(file: File, options: FileTokenSourceOptions = {}) {
    this.file = file;

    const chunk = Math.floor(options.chunkBytes ?? 256 * 1024);
    this.chunkBytes = Number.isFinite(chunk) ? Math.max(4 * 1024, chunk) : 256 * 1024;

    const max = Math.floor(options.maxQueueTokens ?? 5000);
    const clampedMax = Number.isFinite(max) ? Math.max(16, max) : 5000;

    const resume = Math.floor(options.resumeQueueTokens ?? Math.floor(clampedMax / 2));
    const clampedResume = Number.isFinite(resume)
      ? Math.max(0, Math.min(clampedMax - 1, resume))
      : Math.floor(clampedMax / 2);

    this.maxQueueTokens = clampedMax;
    this.resumeQueueTokens = clampedResume;

    const startOffset = Math.floor(options.startOffsetBytes ?? 0);
    this.startOffsetBytes = Number.isFinite(startOffset) ? Math.max(0, startOffset) : 0;

    this.startRead().catch((err) => {
      if (!this.aborted) {
        // eslint-disable-next-line no-console
        console.error("FileTokenSource error:", err);
      }
      this.done = true;
      this.resumeWaiter?.resolve();
    });
  }

  destroy(): void {
    if (this.aborted) return;
    this.aborted = true;
    this.done = true;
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

  private async startRead() {
    const totalBytes = this.file.size;

    // Detect BOM / encoding using the first few bytes.
    const headEnd = Math.min(totalBytes, 4);
    const headSlice = this.file.slice(0, headEnd);
    const headBuf = new Uint8Array(await headSlice.arrayBuffer());
    const { encoding, skip } = detectBom(headBuf);

    const decoder = new TextDecoder(encoding);
    const chunkBytes = alignChunkBytes(this.chunkBytes, encoding);

    let offset = Math.min(totalBytes, this.startOffsetBytes);
    if (encoding === "utf-16le" || encoding === "utf-16be") {
      offset -= offset % 2;
    }

    let bomCreditBytes = offset === 0 ? skip : 0;
    let buffer = "";
    let index = 0;

    while (!this.aborted && offset < totalBytes) {
      if (this.queue.length >= this.maxQueueTokens) {
        await this.waitForDrain();
        continue;
      }

      const isFirstChunk = offset === 0;

      const end = Math.min(totalBytes, offset + chunkBytes);
      const slice = this.file.slice(offset, end);
      const ab = await slice.arrayBuffer();
      offset = end;

      let bytes = new Uint8Array(ab);
      if (isFirstChunk && skip > 0) {
        bytes = bytes.subarray(Math.min(skip, bytes.length));
      }

      buffer += decoder.decode(bytes, { stream: true });

      const produced = produceTokens(buffer, index, this.queue, this.maxQueueTokens, false, encoding);
      buffer = produced.buffer;
      index = produced.index;

      if (bomCreditBytes > 0 && this.queue.length > 0) {
        this.queue[0].byteLen += bomCreditBytes;
        bomCreditBytes = 0;
      }
    }

// Flush decoder and remaining tokens.
    if (!this.aborted) {
      buffer += decoder.decode();
    }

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
        encoding,
      );
      buffer = produced.buffer;
      index = produced.index;

      if (bomCreditBytes > 0 && this.queue.length > 0) {
        this.queue[0].byteLen += bomCreditBytes;
        bomCreditBytes = 0;
      }

      if (buffer.length === 0) break;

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
