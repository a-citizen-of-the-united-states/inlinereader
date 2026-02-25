/**
 * Public convenience exports.
 *
 * InlineReaderRuntime is the host/runtime wrapper around InlineReaderCore.
 * InlineReader is provided as a shorter alias for embedding.
 */
export { InlineReaderRuntime as InlineReader } from "./inlineReaderRuntime.js";
export { InlineReaderRuntime } from "./inlineReaderRuntime.js";
export type {
  RenderState,
  InlineReaderHandle,
  InlineReaderOptions,
  InlineReaderSource,
} from "./inlineReaderRuntime.js";
