import { describe, it, expect } from "vitest";
import { StaticTokenSource } from "./staticTokenSource.js";

describe("StaticTokenSource", () => {
  it("tokenizes on whitespace and filters empty tokens", () => {
    const source = new StaticTokenSource("  one   two  three  ");
    expect(source.getTotalTokens()).toBe(3);
    expect(source.next()).toEqual({ text: "one", byteLen: 3 });
    expect(source.next()).toEqual({ text: "two", byteLen: 3 });
    expect(source.next()).toEqual({ text: "three", byteLen: 5 });
    expect(source.next()).toBeNull();
  });

  it("returns getTotalTokens matching number of tokens", () => {
    const source = new StaticTokenSource("a b c");
    expect(source.getTotalTokens()).toBe(3);
    source.next();
    source.next();
    expect(source.getTotalTokens()).toBe(3);
  });

  it("computes byteLen for ASCII", () => {
    const source = new StaticTokenSource("ab");
    expect(source.next()).toEqual({ text: "ab", byteLen: 2 });
  });

  it("computes byteLen for UTF-8 multi-byte (e.g. 2-byte)", () => {
    const source = new StaticTokenSource("é"); // U+00E9 = 2 bytes in UTF-8
    expect(source.next()?.byteLen).toBe(2);
  });

  it("returns null after exhaustion", () => {
    const source = new StaticTokenSource("single");
    expect(source.next()).toEqual({ text: "single", byteLen: 6 });
    expect(source.next()).toBeNull();
    expect(source.next()).toBeNull();
  });

  it("handles empty string", () => {
    const source = new StaticTokenSource("");
    expect(source.getTotalTokens()).toBe(0);
    expect(source.next()).toBeNull();
  });

  it("handles only whitespace", () => {
    const source = new StaticTokenSource("   \n\t  ");
    expect(source.getTotalTokens()).toBe(0);
    expect(source.next()).toBeNull();
  });
});
