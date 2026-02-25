/* examples/dock/dock.js */
import { mountDock } from "../../dock-widget/dock-app.js";

// Dock example page: mount against the full document.
mountDock(document, {
  cssVarTarget: document.documentElement,
});
