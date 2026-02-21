import type { CoreConfigOverride } from "../src/coreConfig.js";
import type {
  InlineReaderHandle,
  RenderState,
  RenderTransformCtx,
} from "../src/demo/index.js";

export type KeyMode = "raw" | "edgePunct" | "edgePunctLower";
export type SuperscriptMode = "off" | "runs" | "alwaysAboveWpm";

export type DuplicateRunsConfig = {
  keyMode: KeyMode;
  superscriptMode: SuperscriptMode;
  superscriptMinWpm: number;
  lookaheadTokens: number;
  showAfterWord: boolean;

  /**
   * When true, show peripheral left/right context while rewinding.
   * Superscripts remain reserved for true duplicate runs.
   */
  rewindContext: boolean;
};

const DEFAULTS: DuplicateRunsConfig = {
  keyMode: "edgePunct",
  // Default: superscripts are reserved for true duplicate runs.
  superscriptMode: "runs",
  superscriptMinWpm: 380,
  lookaheadTokens: 32,
  showAfterWord: true,
  rewindContext: true,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function finiteIntOr(fallback: number, value: unknown): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.floor(value)
    : fallback;
}

function finiteNumOr(fallback: number, value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function stripEdgePunct(word: string): string {
  // Edge-only punctuation stripping (policy; display text stays raw).
  // Uses Unicode property escapes when available; falls back to a conservative ASCII set.
  try {
    return word.replace(/^[\p{P}]+/gu, "").replace(/[\p{P}]+$/gu, "");
  } catch {
    return word
      .replace(/^[\s"'“”‘’.,!?;:()\[\]{}<>]+/g, "")
      .replace(/[\s"'“”‘’.,!?;:()\[\]{}<>]+$/g, "");
  }
}

function toSuperscript(n: number): string {
  // Build any integer superscript by digit glyph mapping (handles > 9).
  const map: Record<string, string> = {
    "0": "⁰",
    "1": "¹",
    "2": "²",
    "3": "³",
    "4": "⁴",
    "5": "⁵",
    "6": "⁶",
    "7": "⁷",
    "8": "⁸",
    "9": "⁹",
  };
  const s = Math.max(0, Math.floor(n)).toString();
  let out = "";
  for (let i = 0; i < s.length; i++) out += map[s[i]] ?? "";
  return out || "¹";
}

function parseConfig(configJson: unknown): DuplicateRunsConfig {
  if (!isRecord(configJson)) return DEFAULTS;
  const decorators = isRecord(configJson.decorators) ? configJson.decorators : undefined;
  const dupe = decorators && isRecord(decorators.duplicateRuns)
    ? (decorators.duplicateRuns as Record<string, unknown>)
    : undefined;

  const keyMode: KeyMode =
    dupe?.keyMode === "raw" || dupe?.keyMode === "edgePunct" || dupe?.keyMode === "edgePunctLower"
      ? (dupe.keyMode as KeyMode)
      : DEFAULTS.keyMode;

  const superscriptMode: SuperscriptMode =
    dupe?.superscriptMode === "off" || dupe?.superscriptMode === "runs" || dupe?.superscriptMode === "alwaysAboveWpm"
      ? (dupe.superscriptMode as SuperscriptMode)
      : DEFAULTS.superscriptMode;

  const superscriptMinWpm = finiteNumOr(DEFAULTS.superscriptMinWpm, dupe?.superscriptMinWpm);
  const lookaheadTokens = Math.max(0, finiteIntOr(DEFAULTS.lookaheadTokens, dupe?.lookaheadTokens));
  const showAfterWord = dupe?.showAfterWord === false ? false : DEFAULTS.showAfterWord;
  const rewindContext = dupe?.rewindContext === false ? false : DEFAULTS.rewindContext;

  return {
    keyMode,
    superscriptMode,
    superscriptMinWpm,
    lookaheadTokens,
    showAfterWord,
    rewindContext,
  };
}

export function createDuplicateRunsDecorator(args: {
  configJson: unknown;
  coreConfig: CoreConfigOverride | undefined;
  getReader: () => InlineReaderHandle | null;
}): (state: RenderState, ctx?: RenderTransformCtx) => RenderState {
  const cfg = parseConfig(args.configJson);

  // Demo-only duplicate-run cues. Keeps RSVP cadence and ORP anchor stable.
  // Display text stays raw; repeat key is policy. All cues are canvas decorators.
  let prevDisplay = "";
  let prevKey = "";
  // Forward-only within-run index (1-based). Rewind uses a fresh, direction-aware computation.
  let runIndexFwd = 0;

  // Stable adjacent context around the *current* center token in text order.
  // These are updated only on token advances so they remain stable while the head is held.
  let leftOfCenter = "";
  let rightOfCenter = "";
  let leftKeyOfCenter = "";
  let rightKeyOfCenter = "";

  // One-frame post-run carry: show the last duplicate on the left while the after-word is centered.
  let postRunPending: { text: string; sup: number } | null = null;
  let postRunActive: { text: string; sup: number } | null = null;

  const minWpm = args.coreConfig?.speed?.minWpm ?? 30;
  const maxWpm = args.coreConfig?.speed?.maxWpm ?? 520;
  const speedToWpm = (v: number) => {
    const t = Math.min(1, Math.max(0, v));
    return minWpm + t * (maxWpm - minWpm);
  };

  const toKey = (displayText: string) => {
    if (!displayText) return "";
    if (cfg.keyMode === "raw") return displayText;
    const stripped = stripEdgePunct(displayText);
    return cfg.keyMode === "edgePunctLower" ? stripped.toLowerCase() : stripped;
  };

  return (state, ctx) => {
    const reader = args.getReader();
    const display = state.text;
    const key = toKey(display);

    const isRewinding = !!ctx?.rewinding;

    // If the playback head jumped (seek/scrub/replay/source swap), clear all transient
    // decorator state so we don't create history-based false duplicate cues.
    if (ctx?.headJumped) {
      prevDisplay = "";
      prevKey = "";
      runIndexFwd = 0;
      postRunPending = null;
      postRunActive = null;

      leftOfCenter = "";
      rightOfCenter = "";
      leftKeyOfCenter = "";
      rightKeyOfCenter = "";
    }

    const isFwd = !isRewinding;

    // Superscript draw policy (demo-only):
    // - "runs": superscripts only for true duplicate runs
    // - "alwaysAboveWpm": superscripts only for true duplicate runs *and only*
    //   when WPM ≥ superscriptMinWpm (useful to reduce clutter at slower speeds)
    const wpm = speedToWpm(reader?.getSpeed?.() ?? 0);
    const superscriptsEnabled =
      cfg.superscriptMode === "runs" ||
      (cfg.superscriptMode === "alwaysAboveWpm" && wpm >= cfg.superscriptMinWpm);

    // Peek tokens in *playback order* (direction-aware). Used for:
    // - forward: lookahead (right side in text)
    // - rewind: lookbehind (left side in text)
    let peek: { text: string }[] = [];
    try {
      peek = (reader?.peekNextTokens?.(cfg.lookaheadTokens) as { text: string }[]) ?? [];
    } catch {
      peek = [];
    }

    // After an explicit head jump (including direction flips), the buffer can momentarily
    // present the current token at the head of the playback stream. Skip it only on
    // non-advanced frames so we don't break true adjacent duplicates.
    let peekStart = 0;
    if (ctx?.headJumped && !ctx?.advanced && peek.length > 0) {
      const first = peek[0];
      if (first && first.text === display && toKey(first.text) === key) {
        peekStart = 1;
      }
    }
    const peekScan = peekStart ? peek.slice(peekStart) : peek;

    // Post-run carry lifecycle is forward-only: promote pending → active on the next token
    // advance, and clear active on the *following* advance.
    if (ctx?.advanced && isFwd) {
      if (postRunActive) postRunActive = null;
      if (postRunPending) {
        postRunActive = postRunPending;
        postRunPending = null;
      }
    }

    // Update forward-run index only on token advance while moving forward.
    if (ctx?.advanced && isFwd) {
      if (key && prevKey && key === prevKey) runIndexFwd += 1;
      else runIndexFwd = 1;
    }

    // Update stable text-order neighbors only on advances.
    if (ctx?.advanced) {
      if (isFwd) {
        // Forward: previous center is left neighbor in text.
        leftOfCenter = prevDisplay;
        leftKeyOfCenter = prevKey;

        // Forward: peekNextTokens(1) is right neighbor in text.
        const r = peekScan[0]?.text ?? "";
        rightOfCenter = r;
        rightKeyOfCenter = r ? toKey(r) : "";
      } else {
        // Rewind: previous center is right neighbor in text.
        rightOfCenter = prevDisplay;
        rightKeyOfCenter = prevKey;

        // Rewind: peekNextTokens(1) is left neighbor in text (because playback is reverse).
        const l = peekScan[0]?.text ?? "";
        leftOfCenter = l;
        leftKeyOfCenter = l ? toKey(l) : "";
      }
    }

    // Direction-aware duplicate run analysis.
    // We always number runs in *text order* (left-to-right): ¹,²,³...
    // That means when rewinding, the rightmost duplicate should still show the highest index.
    let inDupRun = false;
    let runIndex = 1;

    // Forward-only lookahead (right side in text).
    let dupAheadCount = 0;
    let nextDupText = "";
    let afterText = "";

    // Rewind-only lookbehind (left side in text).
    let dupLeftCount = 0;

    if (key) {
      if (isFwd) {
        for (const t of peekScan) {
          const tk = toKey(t.text);
          if (tk === key) {
            dupAheadCount += 1;
            if (!nextDupText) nextDupText = t.text;
          } else {
            if (cfg.showAfterWord) afterText = t.text;
            break;
          }
        }

        inDupRun = dupAheadCount > 0 || runIndexFwd > 1;
        runIndex = inDupRun ? Math.max(1, runIndexFwd || 1) : 1;
      } else {
        for (const t of peekScan) {
          const tk = toKey(t.text);
          if (tk === key) dupLeftCount += 1;
          else break;
        }

        const rightIsDup = !!(rightKeyOfCenter && rightKeyOfCenter === key);
        inDupRun = dupLeftCount > 0 || rightIsDup;
        runIndex = inDupRun ? dupLeftCount + 1 : 1;

        // In rewind, the first non-dup to the *right* is just the right neighbor we came from.
        if (!rightIsDup && cfg.showAfterWord) afterText = rightOfCenter;

        // In rewind, the next duplicate to the right is also the right neighbor we came from.
        if (rightIsDup) {
          nextDupText = rightOfCenter;
          dupAheadCount = 1;
        }
      }
    }

    const isLastDupFwd = isFwd && inDupRun && runIndex > 1 && dupAheadCount === 0;

    let leftGhost: string | undefined;
    let rightTokens: string[] | undefined;

    // Post-run frame (after word centered): show last duplicate on the left only.
    // Suppress all other cues for this one frame.
    let suppressSuffix = false;
    if (postRunActive) {
      leftGhost = superscriptsEnabled
        ? `${postRunActive.text}${toSuperscript(postRunActive.sup)}`
        : postRunActive.text;
      rightTokens = undefined;
      suppressSuffix = true;
    } else if (inDupRun) {
      // During duplicate run frames:
      // - First dup frame: center w¹, right shows next dup w²
      // - Middle dup frames: left shows previous dup, center current, right next dup
      // - Final dup frame: left shows previous dup, center current, right shows after-word,
      //   and arm the post-run carry so the last dup shows on the left during the after-word frame.
      if (runIndex > 1 && leftOfCenter) {
        leftGhost = superscriptsEnabled
          ? `${leftOfCenter}${toSuperscript(runIndex - 1)}`
          : leftOfCenter;
      }

      if (dupAheadCount > 0 && nextDupText) {
        rightTokens = superscriptsEnabled
          ? [`${nextDupText}${toSuperscript(runIndex + 1)}`]
          : [nextDupText];
      } else if (afterText) {
        // Forward: afterText is the first non-dup to the right.
        // Rewind: afterText (if set) is the first non-dup to the right (the token we came from).
        rightTokens = [afterText];
        if (isLastDupFwd && ctx?.advanced) {
          postRunPending = { text: display, sup: runIndex };
        }
      }
    }

    // Optional peripheral context while rewinding.
    // This is meant to aid scrubbing/rewind navigation without polluting normal playback.
    if (
      isRewinding &&
      cfg.rewindContext &&
      !postRunActive &&
      !inDupRun
    ) {
      // Text-order neighbors remain stable while the head is held.
      if (leftOfCenter) leftGhost = leftOfCenter;
      if (rightOfCenter) rightTokens = [rightOfCenter];
    }

    // Center-word superscript policy.
    let suffix = "";
    if (!suppressSuffix) {
      if (inDupRun && superscriptsEnabled) {
        suffix = toSuperscript(runIndex || 1);
      } else {
        // "runs" and "off" do nothing outside runs.
      }
    }

    // Update previous token tracking after we've used it for this frame.
    if (ctx?.advanced) {
      prevDisplay = display;
      prevKey = key;
    }

    return {
      ...state,
      leftGhost,
      rightTokens,
      rightAfter: undefined,
      suffix,
    };
  };
}
