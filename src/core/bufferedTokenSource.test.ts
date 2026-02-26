import { describe, it, expect } from "vitest";
import { BufferedTokenSource } from "./bufferedTokenSource.js";
import { RawTokenSource } from "./rawTokenSource.js";

describe("BufferedTokenSource", () => {
  it("forwards tokens in forward direction", () => {
    const raw = new RawTokenSource("one two three");
    const buf = new BufferedTokenSource(raw, 10, 10);
    buf.setWpm(60); // 1 word/sec -> targetFutureSize 10, maxHistory 10

    expect(buf.next()).toEqual({ text: "one", byteLen: 3 });
    expect(buf.next()).toEqual({ text: "two", byteLen: 3 });
    expect(buf.next()).toEqual({ text: "three", byteLen: 5 });
    expect(buf.next()).toBeNull();
  });

  it("tracks getPlayedBytes in forward direction", () => {
    const raw = new RawTokenSource("a bb ccc");
    const buf = new BufferedTokenSource(raw, 10, 10);
    buf.setWpm(60);

    expect(buf.getPlayedBytes()).toBe(0);
    buf.next();
    expect(buf.getPlayedBytes()).toBe(1);
    buf.next();
    expect(buf.getPlayedBytes()).toBe(1 + 2);
    buf.next();
    expect(buf.getPlayedBytes()).toBe(1 + 2 + 3);
  });

  it("rewinds when direction is -1", () => {
    const raw = new RawTokenSource("one two three");
    const buf = new BufferedTokenSource(raw, 10, 10);
    buf.setWpm(60);

    buf.next();
    buf.next();
    buf.setDirection(-1);

    expect(buf.next()).toEqual({ text: "two", byteLen: 3 });
    expect(buf.next()).toEqual({ text: "one", byteLen: 3 });
    expect(buf.next()).toBeNull();
  });

  it("decreases getPlayedBytes when rewinding", () => {
    const raw = new RawTokenSource("a b c");
    const buf = new BufferedTokenSource(raw, 10, 10);
    buf.setWpm(60);
    buf.next();
    buf.next();
    const beforeRewind = buf.getPlayedBytes();
    buf.setDirection(-1);
    buf.next();
    expect(buf.getPlayedBytes()).toBe(beforeRewind - 1);
    buf.next();
    expect(buf.getPlayedBytes()).toBe(0);
  });

  it("peekFuture does not advance playback", () => {
    const raw = new RawTokenSource("one two three");
    const buf = new BufferedTokenSource(raw, 10, 10);
    buf.setWpm(60);

    const peek = buf.peekFuture(2);
    expect(peek).toHaveLength(2);
    expect(peek[0]).toEqual({ text: "one", byteLen: 3 });
    expect(peek[1]).toEqual({ text: "two", byteLen: 3 });

    expect(buf.next()).toEqual({ text: "one", byteLen: 3 });
    expect(buf.next()).toEqual({ text: "two", byteLen: 3 });
  });

  it("peekPast returns recently played tokens (forward order)", () => {
    const raw = new RawTokenSource("a b c d");
    const buf = new BufferedTokenSource(raw, 10, 10);
    buf.setWpm(60);
    buf.next();
    buf.next();
    buf.next();

    const past = buf.peekPast(2);
    expect(past).toHaveLength(2);
    expect(past[0]).toEqual({ text: "b", byteLen: 1 });
    expect(past[1]).toEqual({ text: "c", byteLen: 1 });
  });

  it("limits history size when secondsAhead/historySeconds are small", () => {
    const raw = new RawTokenSource("a b c d e f g h");
    const buf = new BufferedTokenSource(raw, 0.5, 0.5); // 0.5 sec at 60 WPM = 0.5 token
    buf.setWpm(60);
    // maxHistorySize = ceil(1 * 0.5) = 1

    buf.next(); // a -> past [a]
    buf.next(); // b -> past [b], a dropped
    buf.next(); // c -> past [c], b dropped
    buf.setDirection(-1);
    expect(buf.next()).toEqual({ text: "c", byteLen: 1 });
    expect(buf.next()).toBeNull(); // only c was in history
  });
});
