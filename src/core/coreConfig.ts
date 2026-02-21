// File: src/coreConfig.ts

export interface CoreSpeedConfig {
  /**
   * Default normalized speed (0..1) used when options.speed is not provided.
   */
  default: number;

  /**
   * Minimum words-per-minute mapped from speed=0.
   */
  minWpm: number;

  /**
   * Maximum words-per-minute mapped from speed=1.
   */
  maxWpm: number;
}

export interface CoreBufferConfig {
  /**
   * Target seconds of future tokens to keep buffered ahead of playback.
   */
  secondsAhead: number;

  /**
   * Seconds of history to keep for rewind.
   */
  historySeconds: number;
}

export interface CoreConfig {
  speed: CoreSpeedConfig;
  buffer: CoreBufferConfig;
}

export type CoreConfigOverride = {
  speed?: Partial<CoreSpeedConfig>;
  buffer?: Partial<CoreBufferConfig>;
};

export const DEFAULT_CORE_CONFIG: CoreConfig = {
  speed: { default: 0.5, minWpm: 30, maxWpm: 520 },
  buffer: { secondsAhead: 60, historySeconds: 60 },
};

function finiteOr(fallback: number, value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

export function normalizeCoreConfig(override?: CoreConfigOverride): CoreConfig {
  const o = override ?? {};
  const speedDefault = finiteOr(
    DEFAULT_CORE_CONFIG.speed.default,
    o.speed?.default,
  );

  const minWpm = finiteOr(DEFAULT_CORE_CONFIG.speed.minWpm, o.speed?.minWpm);
  const maxWpm = finiteOr(DEFAULT_CORE_CONFIG.speed.maxWpm, o.speed?.maxWpm);

  const secondsAhead = finiteOr(
    DEFAULT_CORE_CONFIG.buffer.secondsAhead,
    o.buffer?.secondsAhead,
  );
  const historySeconds = finiteOr(
    DEFAULT_CORE_CONFIG.buffer.historySeconds,
    o.buffer?.historySeconds,
  );

  // Light sanity to avoid division-by-zero / negative sizes.
  const safeMinWpm = minWpm > 0 ? minWpm : DEFAULT_CORE_CONFIG.speed.minWpm;
  const safeMaxWpm = maxWpm > 0 ? maxWpm : DEFAULT_CORE_CONFIG.speed.maxWpm;

  return {
    speed: {
      default: Math.min(1, Math.max(0, speedDefault)),
      minWpm: safeMinWpm,
      maxWpm: safeMaxWpm,
    },
    buffer: {
      secondsAhead: secondsAhead >= 0 ? secondsAhead : DEFAULT_CORE_CONFIG.buffer.secondsAhead,
      historySeconds: historySeconds >= 0 ? historySeconds : DEFAULT_CORE_CONFIG.buffer.historySeconds,
    },
  };
}
