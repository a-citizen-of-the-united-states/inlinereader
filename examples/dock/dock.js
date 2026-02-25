/* examples/dock/dock.js */
import { mountDock } from "../../dock-widget/dock-app.js";

// Dock example page: mount against the full document.
const hintSelect = document.getElementById("playHintStyle");
const initialHintStyle = (hintSelect && hintSelect.value) ? hintSelect.value : "shimmer";

mountDock(document, {
  cssVarTarget: document.documentElement,
  playHintStyle: initialHintStyle,
});

function setHintStyle(style, preview = false) {
  document.dispatchEvent(new CustomEvent("ir:setPlayHintStyle", {
    detail: { style, preview }
  }));
}

if (hintSelect) {
  hintSelect.addEventListener("change", () => {
    setHintStyle(hintSelect.value, true);
  });
}
