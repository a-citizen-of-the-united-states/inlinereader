export interface DrawWordOptions {
  opacity?: number;
  suffix?: string;

  // Runtime-only peripheral context. Renderer stays passive.
  leftGhost?: string;
  rightTokens?: string[];
  rightAfter?: string;
}

export class CanvasRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;

  private lastDpr = 0;

  private zoom = 1.0;
  private readonly minZoom = 0.2;
  private readonly maxZoom = 5.0;

  private lastWord = "";
  private lastOpacity = 1;

  private lastSuffix = "";
  private lastLeftGhost = "";
  private lastRightTokens: string[] = [];
  private lastRightAfter = "";

  // ── Rewind state ──
  private rewinding = false;

  // ── Palette ──
  private readonly bgForward = "#111";
  private readonly bgRewind = "#0f1620";

  private readonly orpForward = "#ff5252"; // red
  private readonly orpRewind = "#6ec1ff"; // pale blue

  constructor(canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Canvas not supported");
    }

    this.canvas = canvas;
    this.ctx = ctx;

    this.resize();
  }

  setRewind(active: boolean) {
    this.rewinding = active;
    this.redraw();
  }

  resize() {
    const dpr = window.devicePixelRatio || 1;
    const rect = this.canvas.getBoundingClientRect();

    // If we're hidden/collapsed, skip. A later ResizeObserver/window resize
    // will re-run this once we have a real size.
    if (rect.width <= 0 || rect.height <= 0) return;

    const targetW = Math.round(rect.width * dpr);
    const targetH = Math.round(rect.height * dpr);

    // Avoid redundant work (ResizeObserver can fire frequently during drags).
    if (
      this.canvas.width === targetW &&
      this.canvas.height === targetH &&
      this.lastDpr === dpr
    ) {
      return;
    }

    this.lastDpr = dpr;

    // Backing store size
    this.canvas.width = targetW;
    this.canvas.height = targetH;

    // Logical coordinate space
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.scale(dpr, dpr);

    this.redraw();
  }

  setZoom(zoom: number) {
    this.zoom = Math.min(this.maxZoom, Math.max(this.minZoom, zoom));
    this.redraw();
  }

  private clearCanvas() {
    this.ctx.fillStyle = this.rewinding ? this.bgRewind : this.bgForward;

    const rect = this.canvas.getBoundingClientRect();
    this.ctx.fillRect(0, 0, rect.width, rect.height);
  }

  private getOrpIndex(word: string): number {
    const len = word.length;
    if (len <= 4) return 0;
    if (len <= 8) return 1;
    if (len <= 12) return 2;
    return 3;
  }

  drawWord(word: string, opts?: DrawWordOptions) {
    const opacity = opts?.opacity ?? 1;
    const suffix = opts?.suffix ?? "";
    const leftGhost = opts?.leftGhost ?? "";
    const rightTokens = opts?.rightTokens ?? [];
    const rightAfter = opts?.rightAfter ?? "";

    this.lastWord = word;
    this.lastOpacity = opacity;
    this.lastSuffix = suffix;
    this.lastLeftGhost = leftGhost;
    this.lastRightTokens = rightTokens;
    this.lastRightAfter = rightAfter;

    this.clearCanvas();

    const orpIndex = this.getOrpIndex(word);
    const fontSize = 48 * this.zoom;

    this.ctx.font = `${fontSize}px sans-serif`;
    this.ctx.textBaseline = "middle";

    const pre = word.slice(0, orpIndex);
    const orp = word[orpIndex] ?? "";
    const post = word.slice(orpIndex + 1);

    const preWidth = this.ctx.measureText(pre).width;
    const orpWidth = this.ctx.measureText(orp).width;
    const postWidth = this.ctx.measureText(post).width;

    const totalWidth = preWidth + orpWidth + postWidth;
    const rect = this.canvas.getBoundingClientRect();

    // Anchor the ORP glyph at the horizontal center of the canvas (CSS pixels).
    // The word expands left/right around this stable anchor.
    const orpAnchorX = rect.width / 2;
    const orpX = orpAnchorX - orpWidth / 2;
    const startX = orpX - preWidth;
    const y = rect.height / 2;

    this.ctx.save();
    this.ctx.globalAlpha = opacity;

    // Pre
    this.ctx.fillStyle = "#aaa";
    this.ctx.textAlign = "left";
    this.ctx.fillText(pre, startX, y);

    // ORP (color shifts on rewind)
    this.ctx.fillStyle = this.rewinding ? this.orpRewind : this.orpForward;
    this.ctx.fillText(orp, startX + preWidth, y);

    // Post
    this.ctx.fillStyle = "#fff";
    this.ctx.fillText(post, startX + preWidth + orpWidth, y);

    this.ctx.restore();

    if (suffix) {
      const suffixFontSize = fontSize * 0.45;
      const suffixX = startX + totalWidth + fontSize * 0.08;
      const suffixY = y - fontSize * 0.55;

      this.ctx.save();
      this.ctx.globalAlpha = 1;
      this.ctx.font = `${suffixFontSize}px sans-serif`;
      this.ctx.textBaseline = "alphabetic";
      this.ctx.fillStyle = "#fff";
      this.ctx.textAlign = "left";
      this.ctx.fillText(suffix, suffixX, suffixY);
      this.ctx.restore();
    }

    // Peripheral context (only when provided): render adjacent tokens at the same size,
    // subdued, without affecting ORP anchoring or cadence.
    if (leftGhost || (rightTokens && rightTokens.length > 0) || rightAfter) {
      this.drawInlineContext({
        fontSize,
        y,
        wordStartX: startX,
        wordEndX: startX + totalWidth,
        leftGhost,
        rightTokens,
        rightAfter,
      });
    }
  }

  private truncateLeadingToWidth(text: string, maxWidth: number): string {
    const ell = "…";
    if (maxWidth <= 0) return "";
    if (this.ctx.measureText(text).width <= maxWidth) return text;
    if (this.ctx.measureText(ell).width > maxWidth) return "";

    // Keep the tail of the string and prefix with an ellipsis.
    // Binary search the smallest prefix to drop.
    let lo = 0;
    let hi = text.length;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      const candidate = ell + text.slice(mid);
      if (this.ctx.measureText(candidate).width <= maxWidth) {
        hi = mid;
      } else {
        lo = mid + 1;
      }
    }
    return ell + text.slice(lo);
  }

  private drawInlineContext(args: {
    fontSize: number;
    y: number;
    wordStartX: number;
    wordEndX: number;
    leftGhost: string;
    rightTokens: string[];
    rightAfter: string;
  }) {
    const { fontSize, y, wordStartX, wordEndX, leftGhost, rightTokens, rightAfter } = args;
    const rect = this.canvas.getBoundingClientRect();

    // Adjacent rendering: same size as main word, but subdued.
    const gap = Math.max(8, fontSize * 0.25);
    const laneAlpha = 0.35;

    this.ctx.save();
    this.ctx.globalAlpha = laneAlpha;
    this.ctx.font = `${fontSize}px sans-serif`;
    this.ctx.textBaseline = "middle";

    // Left ghost (immediately before the word, if it fits).
    if (leftGhost) {
      const maxWidth = Math.max(0, wordStartX - gap);
      if (maxWidth > 0) {
        let s = leftGhost;
        if (this.ctx.measureText(s).width > maxWidth) {
          s = this.truncateLeadingToWidth(s, maxWidth);
        }
        if (s) {
          const w = this.ctx.measureText(s).width;
          const x = Math.max(0, wordStartX - gap - w);
          this.ctx.fillStyle = "#c0c0c0";
          this.ctx.textAlign = "left";
          this.ctx.fillText(s, x, y);
        }
      }
    }

    // Right preview (immediately after the word, constrained to available width).
    const availableRight = rect.width - (wordEndX + gap);
    const hasRight = (rightTokens && rightTokens.length > 0) || !!rightAfter;
    if (hasRight && availableRight > 8) {
      let toks = (rightTokens ?? []).slice();
      let includeAfter = !!rightAfter;

      const build = (t: string[], withAfter: boolean) => {
        const base = t.join(" ");
        if (withAfter && rightAfter) {
          return base ? `${base}  → ${rightAfter}` : `→ ${rightAfter}`;
        }
        return base;
      };

      const fits = (s: string) => this.ctx.measureText(s).width <= availableRight;

      let preview = build(toks, includeAfter);

      // Drop after-word first if needed.
      if (includeAfter && preview && !fits(preview)) {
        includeAfter = false;
        preview = build(toks, includeAfter);
      }

      // Then drop tokens from the end until it fits.
      let truncated = false;
      while (toks.length > 0 && preview && !fits(preview)) {
        toks.pop();
        truncated = true;
        preview = build(toks, includeAfter);
      }

      // If we truncated, try adding ellipsis.
      if (truncated && preview) {
        const withEllipsis = `${preview} …`;
        if (fits(withEllipsis)) preview = withEllipsis;
      }

      // Worst case: show ellipsis if nothing fits.
      if (preview && !fits(preview)) {
        preview = fits("…") ? "…" : "";
      }

      if (preview) {
        this.ctx.fillStyle = "#c0c0c0";
        this.ctx.textAlign = "left";
        this.ctx.fillText(preview, wordEndX + gap, y);
      }
    }

    this.ctx.restore();
  }

  private redraw() {
    if (!this.lastWord) {
      this.clearCanvas();   // paint the theme background immediately
      return;
    }

    this.drawWord(this.lastWord, {
      opacity: this.lastOpacity,
      suffix: this.lastSuffix,
      leftGhost: this.lastLeftGhost,
      rightTokens: this.lastRightTokens,
      rightAfter: this.lastRightAfter,
    });
  }
}