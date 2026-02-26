// File: src/runtime/inlineReaderRuntime.ts
import { CanvasRenderer } from "./canvasRenderer.js";
import {
  InlineReaderCore,
  type InlineReaderCoreHandle,
  type InlineReaderCoreOptions,
  type InlineReaderSource,
  type BaseRenderState,
  type TickResult,
} from "../core/inlineReaderCore.js";

export interface RenderState extends BaseRenderState {
  opacity?: number;
  suffix?: string;

  /**
   * Optional peripheral context (runtime-only).
   */
  leftGhost?: string;
  rightTokens?: string[];
  rightAfter?: string;
}

export interface RenderTransformCtx {
  nowMs: number;
  advanced: boolean;
  msSinceAdvance: number;

  /**
   * True while the runtime is in press-and-hold rewind mode.
   * Core stays unaware; decorators may choose to change peripheral rendering.
   */
  rewinding?: boolean;

  /**
   * True for one render cycle after any explicit playback-head jump
   * (seek/scrub/replay/source swap). Runtime sets this; core remains unaware.
   */
  headJumped?: boolean;
}

export type ScheduleFn = (
  base: BaseRenderState,
  ctx: RenderTransformCtx,
) => number | null | undefined;

export type InlineReaderOptions = InlineReaderCoreOptions & {
  element: HTMLElement | string;
  renderTransform?: (state: RenderState, ctx?: RenderTransformCtx) => RenderState;

  /**
   * Runtime-only scheduler hook.
   *
   * If it returns a positive number, runtime will stop calling core.tick()
   * until that many milliseconds have elapsed.
   */
  schedule?: ScheduleFn;

  /**
   * Runtime-only tick observer.
   * Called whenever runtime calls core.tick().
   */
  onTick?: (r: TickResult) => void;
};

// Back-compat: runtime expects rewind(active)
export type InlineReaderHandle = Omit<InlineReaderCoreHandle, "setRewind"> & {
  rewind(active: boolean): void;
  setRewind(active: boolean): void;

  resize(): void;
  setZoom(zoom: number): void;
};

export type { InlineReaderSource };

/** @internal Used by runtime schedule handling; exported for unit tests. */
export function normalizeHoldMs(v: number | null | undefined): number | null {
  if (v == null) return null;
  if (!Number.isFinite(v)) return null;
  const ms = Math.max(0, v);
  return ms > 0 ? ms : null;
}

/**
 * InlineReaderRuntime is the "host" layer that wires the deterministic core
 * to a real rendering surface and scheduling loop (RAF), and provides
 * runtime/workbench-style input policies (e.g., press-and-hold rewind).
 *
 
 */
export class InlineReaderRuntime {
  static mount(options: InlineReaderOptions): InlineReaderHandle {
    const container =
      typeof options.element === "string"
        ? document.querySelector(options.element)
        : options.element;

    if (!container) {
      throw new Error("InlineReaderRuntime: mount element not found");
    }

    const canvas = document.createElement("canvas");
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    canvas.style.display = "block";
    container.appendChild(canvas);

    const renderer = new CanvasRenderer(canvas);

    const core = InlineReaderCore.create({
      source: options.source,
      speed: options.speed,
      autoplay: options.autoplay,
      config: options.config,
    });

    let destroyed = false;
    let rafId = 0;

    // Runtime state (core remains timing/token-only)
    let playing = options.autoplay ?? false;
    let rewinding = false;

    let nextTickAllowedAtMs = 0;

    let lastBaseState: BaseRenderState | null = null;
    let lastAdvanceAtMs = 0;

    // One-shot flag indicating the playback head was explicitly moved (seek/scrub/replay/source swap).
    // Runtime-layer decorators can use this to clear transient state and avoid history-based false cues.
    let headJumped = false;

    const renderMayDependOnTime = !!options.renderTransform
      && options.renderTransform.length >= 2;

    const clearHold = () => {
      nextTickAllowedAtMs = 0;
    };

    const frame = (now: number) => {
      if (destroyed) return;

      let r: TickResult = { advanced: false, token: null, state: null, progressRatio: 0, playedBytes: 0, totalBytes: 0 };

      const holdActive = !rewinding && nextTickAllowedAtMs > now;
      const canTick = playing && !holdActive;

      if (canTick) {
        r = core.tick(now);

        options.onTick?.(r);

        if (r.state) {
          lastBaseState = r.state;
          lastAdvanceAtMs = now;
        }

        if (!rewinding && r.advanced && r.state && options.schedule) {
          const holdMs = normalizeHoldMs(
            options.schedule(r.state, { nowMs: now, advanced: true, msSinceAdvance: 0 }),
          );
          nextTickAllowedAtMs = holdMs ? now + holdMs : 0;
        } else if (r.advanced) {
          nextTickAllowedAtMs = 0;
        }
      }

      if (lastBaseState) {
        const shouldRender = r.advanced || renderMayDependOnTime;

        if (shouldRender) {
          const base: RenderState = { text: lastBaseState.text };
          const ctx: RenderTransformCtx = {
            nowMs: now,
            advanced: r.advanced,
            msSinceAdvance: lastAdvanceAtMs
              ? Math.max(0, now - lastAdvanceAtMs)
              : 0,
            rewinding,
            headJumped,
          };

          const effective = options.renderTransform
            ? options.renderTransform(base, ctx)
            : base;

          renderer.drawWord(effective.text, {
            opacity: effective.opacity,
            suffix: effective.suffix,
            leftGhost: effective.leftGhost,
            rightTokens: effective.rightTokens,
            rightAfter: effective.rightAfter,
          });

          // Consume one-shot after giving renderTransform a chance to react.
          headJumped = false;
        }
      }

      rafId = requestAnimationFrame(frame);
    };

    rafId = requestAnimationFrame(frame);

    // Runtime owns resize + wheel zoom
    const onResize = () => renderer.resize();
    window.addEventListener("resize", onResize);

    // Also react to container size changes (dock resizing, shutters, layout reflows).
    // Without this, the canvas backing store can lag behind its CSS size, causing
    // the browser to non-uniformly scale the bitmap ("squashed/stretched" text).
    let ro: ResizeObserver | null = null;
    let resizeScheduled = false;
    const scheduleResize = () => {
      if (resizeScheduled) return;
      resizeScheduled = true;
      requestAnimationFrame(() => {
        resizeScheduled = false;
        renderer.resize();
      });
    };

    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(scheduleResize);
      ro.observe(container);
    }

    // Catch initial layout sizing (flex/grid can settle after mount).
    scheduleResize();

    let zoom = 1.0;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.1 : 0.9;
      zoom *= factor;
      renderer.setZoom(zoom);
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });

    // Runtime transport policy: press-and-hold rewind
    canvas.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      canvas.setPointerCapture(e.pointerId);
      // Direction change: clear transient decorator state so we don't treat
      // rewind-originated adjacency as a duplicate run.
      headJumped = true;
      rewinding = true;
      clearHold();
      core.setRewind(true);
      renderer.setRewind(true);
    });

    canvas.addEventListener("pointerup", (e) => {
      // Direction change back to forward.
      headJumped = true;
      rewinding = false;
      clearHold();
      core.setRewind(false);
      renderer.setRewind(false);
      canvas.releasePointerCapture(e.pointerId);
    });

    canvas.addEventListener("pointercancel", () => {
      headJumped = true;
      rewinding = false;
      clearHold();
      core.setRewind(false);
      renderer.setRewind(false);
    });

    return {
      ...core,

      play() {
        playing = true;
        clearHold();
        core.play();
      },

      pause() {
        playing = false;
        clearHold();
        core.pause();
      },

      toggle() {
        playing = !playing;
        clearHold();
        core.toggle();
      },

      setSource(source: InlineReaderSource) {
        headJumped = true;
        clearHold();
        lastBaseState = null;
        lastAdvanceAtMs = 0;
        renderer.drawWord("");
        core.setSource(source);
      },


      seekToBytes(targetBytes: number) {
        headJumped = true;
        clearHold();
        core.seekToBytes(targetBytes);
      },

      getBytePosition() {
        return core.getBytePosition();
      },

      rewind(active: boolean) {
        headJumped = true;
        rewinding = active;
        clearHold();
        core.setRewind(active);
        renderer.setRewind(active);
      },

      setRewind(active: boolean) {
        headJumped = true;
        rewinding = active;
        clearHold();
        core.setRewind(active);
        renderer.setRewind(active);
      },

      resize() {
        renderer.resize();
      },

      setZoom(nextZoom: number) {
        zoom = nextZoom;
        renderer.setZoom(nextZoom);
      },

      destroy() {
        destroyed = true;
        cancelAnimationFrame(rafId);
        core.destroy();
        window.removeEventListener("resize", onResize);
        ro?.disconnect();
        canvas.removeEventListener("wheel", onWheel);
        container.removeChild(canvas);
      },
    };
  }
}

