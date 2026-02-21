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

export class StaticTokenSource implements TokenSource {
  private tokens: Token[];
  private index = 0;

  constructor(text: string) {
    this.tokens = text
      .split(/\s+/)
      .filter(Boolean)
      .map(t => ({ text: t, byteLen: utf8ByteLen(t) }));
  }

  getTotalTokens(): number {
    return this.tokens.length;
  }

  next(): Token | null {
    if (this.index >= this.tokens.length) {
      return null;
    }
    return this.tokens[this.index++];
  }
}
