// dock-widget/dock-widget.js
// Drop-in widget loader: injects the Dock UI + mounts it against the current page.

(function () {
  const DEFAULTS = {
    // Optional explicit content root selector (for sites with unusual markup).
    // If not provided, Dock uses heuristics to choose a readable root.
    rootSelector: null,

    // Same-origin URL loading is disabled by default for public-site deployments.
    // (The UI for it is not injected by default; this flag is reserved for future use.)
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
    for (let i = scripts.length - 1; i >= 0; i--) {
      const s = scripts[i];
      try {
        const p = new URL(s.src, location.href).pathname;
        if (p.endsWith('/dock-widget.js') || p.endsWith('/dock-widget/dock-widget.js')) return s;
      } catch { /* ignore */ }
    }
    return null;
  }

  const scriptTag = findWidgetScriptTag();
  const ds = (scriptTag && scriptTag.dataset) ? scriptTag.dataset : {};

  const cfg = Object.assign({}, DEFAULTS);
  const rootSel = (ds.irRoot || ds.irRootSelector || "").trim();
  if (rootSel) cfg.rootSelector = rootSel;

  const b = parseBool(ds.irEnableLoadUrl);
  if (typeof b === 'boolean') cfg.enableLoadUrl = b;

  // Prevent double-mount.
  if (document.querySelector('[data-ir-dock-widget="1"]')) return;

  const host = document.createElement('div');
  host.className = 'irDock';
  host.setAttribute('data-ir-dock-widget', '1');
  host.setAttribute('aria-hidden', 'false');

  // Spacer keeps the page scrollable under the fixed dock without touching site CSS.
  const spacer = document.createElement('div');
  spacer.className = 'irDockSpacer';
  spacer.setAttribute('aria-hidden', 'true');

  // Minimal dock markup (no example content). IDs match the Dock app.
  host.innerHTML = `
    <div id="readerPanel" data-collapsed="true" aria-label="InlineReader dock">
      <div
        id="dockHandle"
        class="dockHandle"
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize reader panel"
        tabindex="0"
      >
        <div class="dockGrip" aria-hidden="true"></div>
        <button
          id="dockToggle"
          class="dockToggle"
          type="button"
          aria-label="Expand dock"
          title="Expand dock"
        >
          ▴
        </button>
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

            <button
              id="playPause"
              class="playPauseBtn"
              type="button"
              aria-label="Play"
              aria-pressed="false"
              title="Play"
            >▶</button>

            <button
              id="settingsToggle"
              class="settingsToggle"
              type="button"
              aria-label="Settings"
              title="Settings"
              aria-expanded="false"
              aria-controls="advancedPanel"
            >⚙<span id="settingsChevron" class="chev" aria-hidden="true">▸</span></button>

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
            <button id="reloadPage" class="iconBtn" type="button" title="Reload page text" aria-label="Reload page text">↺</button>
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

  // Mount in DOM.
  document.body.appendChild(host);
  document.body.appendChild(spacer);

  // Load and mount the Dock app.
  import('./dock-app.js')
    .then((m) => {
      if (!m || typeof m.mountDock !== 'function') {
        console.error('InlineReader Dock widget: mountDock() not found.');
        return;
      }

      m.mountDock(host, {
        cssVarTarget: host,
        rootSelector: cfg.rootSelector,
        enableLoadUrl: cfg.enableLoadUrl,
        onDockHeightChanged: (h) => {
          spacer.style.height = `${Math.max(0, h)}px`;
        },
      });
    })
    .catch((err) => {
      console.error('InlineReader Dock widget: failed to load dock-app.js', err);
    });
})();
