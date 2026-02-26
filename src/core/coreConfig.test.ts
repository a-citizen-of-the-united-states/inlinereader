import { describe, it, expect } from "vitest";
import {
  normalizeCoreConfig,
  DEFAULT_CORE_CONFIG,
  type CoreConfigOverride,
} from "./coreConfig.js";

describe("normalizeCoreConfig", () => {
  it("returns default config when override is undefined", () => {
    const cfg = normalizeCoreConfig(undefined);
    expect(cfg).toEqual(DEFAULT_CORE_CONFIG);
  });

  it("returns default config when override is empty", () => {
    const cfg = normalizeCoreConfig({});
    expect(cfg).toEqual(DEFAULT_CORE_CONFIG);
  });

  it("merges partial speed override", () => {
    const override: CoreConfigOverride = {
      speed: { default: 0.8, maxWpm: 600 },
    };
    const cfg = normalizeCoreConfig(override);
    expect(cfg.speed.default).toBe(0.8);
    expect(cfg.speed.maxWpm).toBe(600);
    expect(cfg.speed.minWpm).toBe(DEFAULT_CORE_CONFIG.speed.minWpm);
  });

  it("merges partial buffer override", () => {
    const override: CoreConfigOverride = {
      buffer: { secondsAhead: 30, historySeconds: 120 },
    };
    const cfg = normalizeCoreConfig(override);
    expect(cfg.buffer.secondsAhead).toBe(30);
    expect(cfg.buffer.historySeconds).toBe(120);
  });

  it("clamps speed.default to [0, 1]", () => {
    expect(normalizeCoreConfig({ speed: { default: -0.5 } }).speed.default).toBe(0);
    expect(normalizeCoreConfig({ speed: { default: 1.5 } }).speed.default).toBe(1);
  });

  it("rejects non-finite speed values and uses defaults", () => {
    const cfg = normalizeCoreConfig({
      speed: { default: NaN, minWpm: NaN, maxWpm: Infinity },
    });
    expect(cfg.speed.default).toBe(DEFAULT_CORE_CONFIG.speed.default);
    expect(cfg.speed.minWpm).toBe(DEFAULT_CORE_CONFIG.speed.minWpm);
    expect(cfg.speed.maxWpm).toBe(DEFAULT_CORE_CONFIG.speed.maxWpm);
  });

  it("rejects negative buffer values and uses defaults", () => {
    const cfg = normalizeCoreConfig({
      buffer: { secondsAhead: -1, historySeconds: -10 },
    });
    expect(cfg.buffer.secondsAhead).toBe(DEFAULT_CORE_CONFIG.buffer.secondsAhead);
    expect(cfg.buffer.historySeconds).toBe(DEFAULT_CORE_CONFIG.buffer.historySeconds);
  });

  it("uses safe min/max WPM when zero or negative", () => {
    const cfg = normalizeCoreConfig({ speed: { minWpm: 0, maxWpm: 0 } });
    expect(cfg.speed.minWpm).toBe(DEFAULT_CORE_CONFIG.speed.minWpm);
    expect(cfg.speed.maxWpm).toBe(DEFAULT_CORE_CONFIG.speed.maxWpm);
  });
});
