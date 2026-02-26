import { describe, it, expect } from "vitest";
import { ReaderEngine, type Token, type TokenSource } from "./readerEngine.js";

function createMockSource(tokens: Token[]): TokenSource {
  let i = 0;
  return {
    next() {
      if (i >= tokens.length) return null;
      return tokens[i++] ?? null;
    },
  };
}

describe("ReaderEngine", () => {
  it("returns null when paused", () => {
    const source = createMockSource([{ text: "one", byteLen: 3 }]);
    const engine = new ReaderEngine(source);
    engine.pause();
    expect(engine.tick(0)).toBeNull();
    expect(engine.tick(10000)).toBeNull();
  });

  it("advances one token per tick when interval elapsed (300 WPM = 200ms/word)", () => {
    const source = createMockSource([
      { text: "one", byteLen: 3 },
      { text: "two", byteLen: 3 },
      { text: "three", byteLen: 5 },
    ]);
    const engine = new ReaderEngine(source);
    engine.resume(0);
    // First token only after msPerWord has elapsed (tick(0) has 0 elapsed)
    expect(engine.tick(0)).toBeNull();
    expect(engine.tick(200)).toEqual({ text: "one", byteLen: 3 });
    expect(engine.tick(250)).toBeNull();
    expect(engine.tick(399)).toBeNull();
    expect(engine.tick(400)).toEqual({ text: "two", byteLen: 3 });
    expect(engine.tick(600)).toEqual({ text: "three", byteLen: 5 });
    expect(engine.tick(800)).toBeNull();
  });

  it("respects setWpm", () => {
    const source = createMockSource([{ text: "a", byteLen: 1 }, { text: "b", byteLen: 1 }]);
    const engine = new ReaderEngine(source);
    engine.setWpm(600); // 100ms per word
    engine.resume(0);

    expect(engine.tick(0)).toBeNull();
    expect(engine.tick(100)).toEqual({ text: "a", byteLen: 1 });
    expect(engine.tick(150)).toBeNull();
    expect(engine.tick(200)).toEqual({ text: "b", byteLen: 1 });
  });

  it("toggle switches pause/resume", () => {
    const source = createMockSource([{ text: "x", byteLen: 1 }]);
    const engine = new ReaderEngine(source);
    engine.resume(0);
    expect(engine.tick(200)).toEqual({ text: "x", byteLen: 1 });

    engine.toggle(200);
    expect(engine.tick(400)).toBeNull();

    const source2 = createMockSource([{ text: "y", byteLen: 1 }]);
    const engine2 = new ReaderEngine(source2);
    engine2.resume(0);
    engine2.toggle(0);
    expect(engine2.tick(0)).toBeNull();
    engine2.toggle(0);
    expect(engine2.tick(200)).toEqual({ text: "y", byteLen: 1 });
  });

  it("returns null when source is exhausted", () => {
    const source = createMockSource([{ text: "last", byteLen: 4 }]);
    const engine = new ReaderEngine(source);
    engine.resume(0);
    expect(engine.tick(0)).toBeNull();
    expect(engine.tick(200)).toEqual({ text: "last", byteLen: 4 });
    expect(engine.tick(400)).toBeNull();
    expect(engine.tick(10000)).toBeNull();
  });
});
