import { describe, it, expect } from "vitest";
import { InlineReaderCore } from "./inlineReaderCore.js";

/** Core uses performance.now() in play(); use a time >= that + msPerWord to advance. */
function afterPlay(msFromPlay = 250): number {
  return performance.now() + msFromPlay;
}

describe("InlineReaderCore", () => {
  it("create with text source yields progress and advances on tick", () => {
    const handle = InlineReaderCore.create({
      source: { type: "text", value: "one two three" },
      autoplay: false,
    });

    expect(handle.getProgress()).toEqual({ index: 0, total: 3 });
    expect(handle.getSpeed()).toBeGreaterThanOrEqual(0);
    expect(handle.getSpeed()).toBeLessThanOrEqual(1);

    let r = handle.tick(0);
    expect(r.advanced).toBe(false);
    expect(r.token).toBeNull();

    handle.play();
    let t = afterPlay();
    r = handle.tick(t);
    expect(r.advanced).toBe(true);
    expect(r.token).toEqual({ text: "one", byteLen: 3 });
    expect(r.state).toEqual({ text: "one" });
    expect(handle.getProgress().index).toBe(1);

    const msPerWord = 250; // default config ~275 WPM => ~218ms; use 250 to be safe
    t += msPerWord;
    r = handle.tick(t);
    expect(r.advanced).toBe(true);
    expect(r.token?.text).toBe("two");
    expect(handle.getProgress().index).toBe(2);

    t += msPerWord;
    r = handle.tick(t);
    expect(r.advanced).toBe(true);
    expect(r.token?.text).toBe("three");
    expect(handle.getProgress().index).toBe(3);

    r = handle.tick(t + msPerWord);
    expect(r.advanced).toBe(false);
    expect(r.token).toBeNull();
    handle.destroy();
  });

  it("progressRatio and byte position for text source (totalBytes 0)", () => {
    const handle = InlineReaderCore.create({
      source: { type: "text", value: "a b" },
      autoplay: true,
    });
    handle.tick(0);
    const pos = handle.getBytePosition();
    expect(pos.totalBytes).toBe(0);
    expect(pos.playedBytes).toBe(0);
    handle.tick(200);
    expect(handle.getBytePosition().playedBytes).toBe(0);
    handle.destroy();
  });

  it("setSpeed changes effective WPM", () => {
    const handle = InlineReaderCore.create({
      source: { type: "text", value: "one two" },
      autoplay: true,
    });
    handle.setSpeed(1);
    let t = afterPlay(400);
    const first = handle.tick(t);
    expect(first.advanced).toBe(true);
    handle.setSpeed(0);
    handle.pause();
    handle.play();
    t = afterPlay(100);
    handle.tick(t);
    const r = handle.tick(t + 2000); // min WPM 30 => 2000ms/word
    expect(r.advanced).toBe(true);
    handle.destroy();
  });

  it("rewind direction produces previous token on tick", () => {
    const handle = InlineReaderCore.create({
      source: { type: "text", value: "a b c" },
      autoplay: true,
    });
    const ms = 250;
    let t = afterPlay();
    handle.tick(t);
    t += ms;
    handle.tick(t);
    t += ms;
    handle.tick(t);
    handle.setRewind(true);
    t += ms;
    let r = handle.tick(t);
    expect(r.advanced).toBe(true);
    expect(r.token?.text).toBe("c");
    t += ms;
    r = handle.tick(t);
    expect(r.advanced).toBe(true);
    expect(r.token?.text).toBe("b");
    t += ms;
    r = handle.tick(t);
    expect(r.advanced).toBe(true);
    expect(r.token?.text).toBe("a");
    r = handle.tick(t + ms);
    expect(r.advanced).toBe(false);
    handle.destroy();
  });

  it("setSource replaces content and resets progress", () => {
    const handle = InlineReaderCore.create({
      source: { type: "text", value: "old one" },
      autoplay: false,
    });
    handle.play();
    handle.tick(afterPlay());
    expect(handle.getProgress().index).toBe(1);
    handle.setSource({ type: "text", value: "new first second" });
    expect(handle.getProgress().index).toBe(0);
    expect(handle.getProgress().total).toBe(3);
    const r = handle.tick(afterPlay());
    expect(r.advanced).toBe(true);
    expect(r.token?.text).toBe("new");
    handle.destroy();
  });

  it("peekNextTokens / peekPrevTokens", () => {
    const handle = InlineReaderCore.create({
      source: { type: "text", value: "one two three four" },
      autoplay: false,
    });
    let next = handle.peekNextTokens(2);
    expect(next).toHaveLength(2);
    expect(next[0].text).toBe("one");
    expect(next[1].text).toBe("two");
    handle.play();
    let t = afterPlay();
    handle.tick(t);
    t += 250;
    handle.tick(t);
    const prev = handle.peekPrevTokens(2);
    expect(prev).toHaveLength(2);
    expect(prev[0].text).toBe("one");
    expect(prev[1].text).toBe("two");
    handle.destroy();
  });

  it("seekToBytes is no-op for text source", () => {
    const handle = InlineReaderCore.create({
      source: { type: "text", value: "a b c" },
    });
    handle.seekToBytes(100);
    handle.play();
    const r = handle.tick(afterPlay());
    expect(r.token?.text).toBe("a");
    handle.destroy();
  });

  it("config override affects speed mapping", () => {
    const handle = InlineReaderCore.create({
      source: { type: "text", value: "x" },
      config: { speed: { minWpm: 60, maxWpm: 120 } },
      speed: 0.5,
    });
    expect(handle.getSpeed()).toBe(0.5);
    handle.destroy();
  });
});
