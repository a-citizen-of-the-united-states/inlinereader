import { InlineReader } from "../src/inlineReader.js";
import type { CoreConfigOverride } from "../src/coreConfig.js";
import type { InlineReaderHandle } from "../src/runtime/index.js";
import { ProgressOverlay } from "./progressOverlay.js";
import { createDuplicateRunsDecorator } from "../src/duplicateRunsDecorator.js";

type FileSourceConfigOverride = {
  chunkBytes?: number;
  maxQueueTokens?: number;
  resumeQueueTokens?: number;
};

type WorkbenchConfigJson = CoreConfigOverride & {
  file?: FileSourceConfigOverride;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function finiteIntOr(fallback: number, value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.floor(value) : fallback;
}

async function loadOptionalWorkbenchConfig(): Promise<WorkbenchConfigJson | undefined> {
  try {
    const res = await fetch("./core.config.json", { cache: "no-store" });
    if (!res.ok) return undefined;
    const json = (await res.json()) as unknown;
    if (!isRecord(json)) return undefined;
    return json as WorkbenchConfigJson;
  } catch {
    return undefined;
  }
}

function clampWholePercent(v: number): number {
  return Math.max(0, Math.min(100, Math.floor(v)));
}

(async () => {
  const configJson = await loadOptionalWorkbenchConfig();
  const coreConfig: CoreConfigOverride | undefined = configJson;

  // Local-file ingestion defaults (overridable via workbench config).
  const fileDefaults = {
    maxQueueTokens: 80,
    resumeQueueTokens: 10,
    chunkBytes: 4 * 1024,
  };

  const fileCfg = isRecord(configJson?.file) ? (configJson!.file as FileSourceConfigOverride) : undefined;

  const fileSourceOptions = {
    maxQueueTokens: finiteIntOr(fileDefaults.maxQueueTokens, fileCfg?.maxQueueTokens),
    resumeQueueTokens: finiteIntOr(fileDefaults.resumeQueueTokens, fileCfg?.resumeQueueTokens),
    chunkBytes: finiteIntOr(fileDefaults.chunkBytes, fileCfg?.chunkBytes),
  };

  const playPause = document.getElementById("playPause") as HTMLButtonElement;
  const speedSlider = document.getElementById("speedSlider") as HTMLInputElement;
  const fileInput = document.getElementById("fileInput") as HTMLInputElement;
  const loadFile = document.getElementById("loadFile") as HTMLButtonElement;
  const replay = document.getElementById("replay") as HTMLButtonElement;
  const progressSlider = document.getElementById("progressSlider") as HTMLInputElement;
  const progressPercent = document.getElementById("progressPercent") as HTMLDivElement;
  const seekSlider = document.getElementById("seekSlider") as HTMLInputElement;
  const seekPercent = document.getElementById("seekPercent") as HTMLDivElement;

  let lastProgressWhole = -1;
  let lastSeekWhole = -1;
  let playing = false;
  let lastFile: File | null = null;

  let seeking = false;
  let lastTotalBytes = 0;

  const updateSeekUi = (ratio: number) => {
    const whole = clampWholePercent(ratio * 100);
    if (whole === lastSeekWhole) return;
    lastSeekWhole = whole;
    seekSlider.value = whole.toString();
    seekPercent.textContent = `${whole}%`;
  };

  const updateProgressUi = (ratio: number) => {
    const whole = clampWholePercent(ratio * 100);
    if (whole === lastProgressWhole) return;
    lastProgressWhole = whole;
    progressSlider.value = whole.toString();
    progressPercent.textContent = `${whole}%`;
  };

  const resetProgressUi = () => {
    lastProgressWhole = -1;
    updateProgressUi(0);

    lastSeekWhole = -1;
    updateSeekUi(0);
  };

  // Reader handle is created by mount; renderTransform gets access via getReader().
  // Definite assignment is safe: renderTransform runs inside RAF after mount returns.
  let reader!: InlineReaderHandle;
  reader = InlineReader.mount({
    element: "#readerHost",
    config: coreConfig,
    renderTransform: createDuplicateRunsDecorator({
      configJson,
      coreConfig,
      getReader: () => reader,
    }),
    onTick: (r) => {
      lastTotalBytes = r.totalBytes;
      updateProgressUi(r.progressRatio);
      if (!seeking) {
        updateSeekUi(r.progressRatio);
      }
      seekSlider.disabled = !(r.totalBytes > 0);
    },
  });

  const readerHost = document.querySelector("#readerHost") as HTMLElement;
  const canvas = readerHost.querySelector("canvas") as HTMLCanvasElement;

  const progressOverlay = new ProgressOverlay();

  playPause.addEventListener("click", () => {
    reader.toggle();
    playing = !playing;
    playPause.textContent = playing ? "❚❚" : "▶";

    if (!playing) {
      const { index, total } = reader.getProgress();
      progressOverlay.update(index, total);
    }
  });

  canvas.addEventListener("keydown", (e) => {
    if (e.code === "Space") {
      reader.toggle();
    }
  });

  // Speed
  speedSlider.value = reader.getSpeed().toString();
  speedSlider.addEventListener("input", () => {
    reader.setSpeed(parseFloat(speedSlider.value));

    const { index, total } = reader.getProgress();
    progressOverlay.update(index, total);
  });



  // Seek (workbench-only). Progress slider remains read-only.
  seekSlider.disabled = true;

  seekSlider.addEventListener("pointerdown", () => {
    seeking = true;
  });

  const endSeekGesture = () => {
    seeking = false;
  };

  seekSlider.addEventListener("pointerup", endSeekGesture);
  seekSlider.addEventListener("pointercancel", endSeekGesture);

  seekSlider.addEventListener("input", () => {
    const whole = clampWholePercent(parseFloat(seekSlider.value));
    seekPercent.textContent = `${whole}%`;

    const total = lastTotalBytes;
    const targetBytes = total > 0 ? Math.round((whole / 100) * total) : total;

    reader.seekToBytes(targetBytes);

    // Update progress UI immediately to reflect the new intended position.
    // If this feels misleading during aggressive scrubbing, we can change to update-on-release later.
    updateProgressUi(whole / 100);
  });

  // Load file
  loadFile.addEventListener("click", () => fileInput.click());

  fileInput.addEventListener("change", () => {
    const file = fileInput.files?.[0];
    // Reset input so selecting the same file again still fires "change".
    fileInput.value = "";
    if (!file) return;

    lastFile = file;
    replay.disabled = false;

    lastTotalBytes = file.size;
    seekSlider.disabled = !(lastTotalBytes > 0);

    reader.pause();
    playing = false;
    playPause.textContent = "▶";

    resetProgressUi();

    reader.setSource({
      type: "file",
      value: file,
      maxQueueTokens: fileSourceOptions.maxQueueTokens,
      resumeQueueTokens: fileSourceOptions.resumeQueueTokens,
      chunkBytes: fileSourceOptions.chunkBytes,
    });

    const { index, total } = reader.getProgress();
    progressOverlay.update(index, total);
  });

  replay.addEventListener("click", () => {
    if (!lastFile) return;

    resetProgressUi();

    lastTotalBytes = lastFile.size;
    seekSlider.disabled = !(lastTotalBytes > 0);

    reader.setSource({
      type: "file",
      value: lastFile,
      maxQueueTokens: fileSourceOptions.maxQueueTokens,
      resumeQueueTokens: fileSourceOptions.resumeQueueTokens,
      chunkBytes: fileSourceOptions.chunkBytes,
    });

    const { index, total } = reader.getProgress();
    progressOverlay.update(index, total);
  });
})();
