// dock-widget/dock-widget.bundle-entry.js
// Bundled entrypoint (esbuild): produces ONE JS bundle that mounts the dock.
// CSS is kept external (CSP-friendly): this bundle injects <link rel="stylesheet"> tags,
// but does NOT inject <style> tags.

import { mountDock } from "./dock-app.js";

(function () {
  const DEFAULTS = {
    rootSelector: null,
    enableLoadUrl: false,
  };

  function parseBool(v) {
    if (v == null) return undefined;
    const s = String(v).trim().toLowerCase();
    if (!s) return undefined;
    if (s === "1" || s === "true" || s === "yes" || s === "on") return true;
    if (s === "0" || s === "false" || s === "no" || s === "off") return false;
    return undefined;
  }

  // In module scripts, document.currentScript is null. Find the <script> tag by src.
  function findWidgetScriptTag() {
    const scripts = Array.from(document.querySelectorAll('script[type="module"][src]'));
    const selfPath = new URL(import.meta.url, location.href).pathname;
    for (let i = scripts.length - 1; i >= 0; i--) {
      const s = scripts[i];
      try {
        const p = new URL(s.src, location.href).pathname;
        // Prefer exact match to this bundle URL (best for caching/renames).
        if (p === selfPath) return s;
      } catch {
        /* ignore */
      }
    }
    return null;
  }

  // Prevent double-mount.
  if (document.getElementById('irDockHost')) return;

  const scriptTag = findWidgetScriptTag();
  const ds = (scriptTag && scriptTag.dataset) ? scriptTag.dataset : {};

  const cfg = Object.assign({}, DEFAULTS);
  const rootSel = (ds.irRoot || ds.irRootSelector || '').trim();
  if (rootSel) cfg.rootSelector = rootSel;

  const b = parseBool(ds.irEnableLoadUrl);
  if (typeof b === 'boolean') cfg.enableLoadUrl = b;

  // CSS sits next to the bundled JS output in dist-bundle/.
  const cssHref = new URL('./inlinereader-dock.min.css', import.meta.url).href;

  function ensureGlobalCssLinkOnce() {
    if (!document.head) return;
    if (document.getElementById('irDockGlobalCssLink')) return;

    const l = document.createElement('link');
    l.id = 'irDockGlobalCssLink';
    l.rel = 'stylesheet';
    l.href = cssHref;
    document.head.appendChild(l);
  }

  // Global CSS is needed for follow-along highlighting and spacer.
  // (External stylesheet, safe under strict CSP when served from the same origin.)
  try { ensureGlobalCssLinkOnce(); } catch { /* ignore */ }

  // Host element (Shadow DOM container)
  const host = document.createElement('div');
  host.id = 'irDockHost';
  host.setAttribute('data-ir-dock-widget', '1');
  host.setAttribute('aria-hidden', 'false');

  const shadow = host.attachShadow({ mode: 'open' });

  // Load widget CSS inside the ShadowRoot to isolate from host-site styles.
  const shadowCss = document.createElement('link');
  shadowCss.rel = 'stylesheet';
  shadowCss.href = cssHref;
  shadow.appendChild(shadowCss);

  // UI wrapper inside the shadow tree.
  const wrap = document.createElement('div');
  wrap.className = 'irDock';
  wrap.setAttribute('data-ir-dock-ui', '1');
  wrap.setAttribute('aria-hidden', 'false');

  // Minimal dock markup (no example content). IDs match the Dock app.
  wrap.innerHTML = `
    <div id="readerPanel" data-collapsed="true" aria-label="InlineReader dock">
      <div id="dockHandle" class="dockHandle" role="separator" aria-orientation="horizontal" aria-label="Resize reader panel" tabindex="0">
        <div class="dockGrip" aria-hidden="true"></div>
        <button id="dockToggle" class="dockToggle" type="button" aria-label="Expand dock" title="Expand dock">▴</button>
      </div>

      <div id="dockBody">
        <div id="readerHost" aria-label="InlineReader host"></div>

        <div class="primaryControls" aria-label="InlineReader controls">
          <div class="transportRow" aria-label="Transport">
            <label class="speed" aria-label="Speed">
              <span class="label">Speed</span>
              <div class="rangeWrap">
                <input id="speed" type="range" min="0" max="1" step="0.01" value="0.35" />
                <div id="wpm" class="rangeVal" aria-hidden="true">– wpm</div>
              </div>
            </label>

            <button id="playPause" class="playPauseBtn" type="button" aria-label="Play" aria-pressed="false" title="Play">▶</button>

            <button id="settingsToggle" class="settingsToggle" type="button" aria-label="Settings" title="Settings" aria-expanded="false" aria-controls="advancedPanel">
              ⚙<span id="settingsChevron" class="chev" aria-hidden="true">▸</span>
            </button>

            <label class="seek" aria-label="Seek">
              <span class="label">Seek</span>
              <div class="rangeWrap">
                <input id="seek" type="range" min="0" max="100" step="1" value="0" />
                <div id="seekPct" class="rangeVal" aria-hidden="true">0%</div>
              </div>
            </label>
          </div>
        </div>

        <div id="advancedPanel" class="advancedPanel" hidden>
          <div class="advHeader">
            <button id="reloadPage" class="iconBtn" type="button" title="Restart Reader" aria-label="Restart Reader">↺</button>
          </div>

          <div class="advRow checks">
            <label><input id="skipNonReadable" type="checkbox" /> Headings + paragraphs only</label>
            <label><input id="readLists" type="checkbox" /> Read lists</label>
            <label><input id="pauseNonReadable" type="checkbox" checked /> Pause at figures/tables/code</label>
            <label><input id="followAlong" type="checkbox" checked /> Follow along</label>
            <label><input id="adaptiveCadence" type="checkbox" checked /> Adaptive cadence</label>
          </div>
        </div>

        <div class="statusRow" aria-label="Status">
          <div id="progress" class="statusItem"></div>
          <div id="status" class="statusItem"></div>
        </div>
      </div>
    </div>
  `;

  shadow.appendChild(wrap);

  // Spacer keeps the page scrollable under the fixed dock.
  const spacer = document.createElement('div');
  spacer.className = 'irDockSpacer';
  spacer.setAttribute('aria-hidden', 'true');

  // Mount in DOM.
  document.body.appendChild(host);
  document.body.appendChild(spacer);

  // Mount the Dock app (static import => bundle stays single-file).
  try {
    mountDock(wrap, {
      cssVarTarget: wrap,
      rootSelector: cfg.rootSelector,
      enableLoadUrl: cfg.enableLoadUrl,
      onDockHeightChanged: (h) => {
        const px = `${Math.max(0, h)}px`;
        spacer.style.height = px;
        try { document.documentElement.style.setProperty('--ir-dock-offset', px); } catch {}
      },
    });
  } catch (e) {
    console.error('InlineReader Dock widget: failed to mount.', e);
  }
})();
