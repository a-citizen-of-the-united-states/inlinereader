// examples/embed.js
import { InlineReaderRuntime } from "../../dist/src/inlineReaderRuntime.js";

const CONTENT_SELECTOR = "#content";
const EMPTY_TEXT_FALLBACK = "(no text found)";

function byId(id) {
  return document.getElementById(id);
}

function requireEl(el, id) {
  if (!el) {
    throw new Error(
      `InlineReader embed: missing required element #${id}. ` +
        `Check embed.html for matching id attributes.`
    );
  }
  return el;
}

function clamp01(n) {
  if (!Number.isFinite(n)) return 0;
  if (n < 0) return 0;
  if (n > 1) return 1;
  return n;
}

function extractTextFrom(selector) {
  const el = document.querySelector(selector);
  if (!el) return "";

  // innerText = what a user sees. Normalize whitespace to keep tokenization sane.
  return el.innerText
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function init() {
  const host = requireEl(byId("readerHost"), "readerHost");
  const readerPanel = requireEl(byId("readerPanel"), "readerPanel");

  const btnRead = requireEl(byId("readPage"), "readPage");
  const btnReplay = requireEl(byId("replay"), "replay");
  const btnPlayPause = requireEl(byId("playPause"), "playPause");
  const speed = requireEl(byId("speed"), "speed");

  if (!(speed instanceof HTMLInputElement)) {
    throw new Error("InlineReader embed: #speed must be an <input> element.");
  }

  let loadedText = "";
  let isPlaying = false;

  const reader = InlineReaderRuntime.mount({
    element: host,
    autoplay: false,
    speed: clamp01(Number(speed.value)),
    source: {
      type: "text",
      value: "Click 'Read #content' to load text from this page.",
    },
  });

  function setPlayButton() {
    btnPlayPause.textContent = isPlaying ? "Pause" : "Play";
  }

  function setSourceText(text) {
    reader.setSource({ type: "text", value: text || EMPTY_TEXT_FALLBACK });
    isPlaying = false;
    setPlayButton();
  }

  function updateDockOffset() {
    const h = readerPanel.getBoundingClientRect().height;
    document.documentElement.style.setProperty("--dock-offset", `${Math.ceil(h)}px`);
  }

  function loadFromPage({ forceRefresh }) {
    if (forceRefresh || !loadedText) {
      loadedText = extractTextFrom(CONTENT_SELECTOR);
    }
    setSourceText(loadedText);
    updateDockOffset();
  }

  // Initial dock measurement (handles fonts/layout).
  updateDockOffset();

  btnRead.addEventListener("click", () => loadFromPage({ forceRefresh: true }));
  btnReplay.addEventListener("click", () => loadFromPage({ forceRefresh: false }));

  btnPlayPause.addEventListener("click", () => {
    reader.toggle();
    isPlaying = !isPlaying;
    setPlayButton();
  });

  speed.addEventListener("input", () => {
    reader.setSpeed(clamp01(Number(speed.value)));
  });

  // Keep the content padding correct if viewport changes.
  window.addEventListener("resize", updateDockOffset);
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init, { once: true });
} else {
  init();
}

function extractReadableText(root, { paragraphsOnly = true } = {}) {
  // paragraphsOnly=true => only headings + paragraphs (default)
  // paragraphsOnly=false => you can expand later (blockquote, li, etc.)
  const selectors = paragraphsOnly
    ? "h1,h2,h3,h4,h5,h6,p"
    : "h1,h2,h3,h4,h5,h6,p,blockquote,li";

  const parts = [];
  for (const el of root.querySelectorAll(selectors)) {
    // Skip obvious non-article zones if your root is too broad
    if (el.closest("nav,aside,footer,header,form")) continue;

    const t = (el.innerText || "").replace(/\s+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
    if (!t) continue;

    // Space headings more so they “sound” like section breaks
    const isHeading = /^H[1-6]$/i.test(el.tagName);
    parts.push(isHeading ? `\n\n${t}\n` : t);
  }
  return parts.join("\n\n").trim();
}
