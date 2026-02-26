/* examples/dock/dock.js */
import { InlineReaderRuntime } from "../dist/src/inlineReaderRuntime.js";
import { createDuplicateRunsDecorator } from "../dist/src/duplicateRunsDecorator.js";

// Mount context (allows embedding without ID collisions)
let __irDockDomRoot = document;
let __irDockCssVarTarget = document.documentElement;
let __irDockOnHeight = null;
let __irDockRootSelector = null;
let __irDockEnableLoadUrl = false;
let __irDockPlayHintStyle = "shimmer";

const EMPTY_TEXT_FALLBACK = "(no text found)";
const END_OF_SEGMENT_HOLD_MS = 250; // let last word land before advancing

const SPEED_MIN_WPM = 30;
const SPEED_MAX_WPM = 520;

function __irCssEscape(s) {
    try {
        if (typeof CSS !== 'undefined' && CSS && typeof CSS.escape === 'function')
            return CSS.escape(s);
    } catch {}
    return String(s).replace(/[^a-zA-Z0-9_\-]/g, (ch) => `\${ch}`);
}

function byId(id) {
    const root = __irDockDomRoot || document;
    if (root && typeof root.getElementById === 'function')
        return root.getElementById(id);
    if (root && typeof root.querySelector === 'function')
        return root.querySelector(`#${__irCssEscape(id)}`);
    return document.getElementById(id);
}

function clamp01(n) {
    if (!Number.isFinite(n))
        return 0;
    if (n < 0)
        return 0;
    if (n > 1)
        return 1;
    return n;
}

function clampInt(min, v, max) {
    const n = Math.floor(Number(v));
    if (!Number.isFinite(n))
        return min;
    return Math.max(min, Math.min(max, n));
}

function normalizeText(s) {
    return (s || "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function isTypingTarget(el) {
    if (!el)
        return false;
    const tag = el.tagName ? el.tagName.toLowerCase() : "";
    return tag === "input" || tag === "textarea" || el.isContentEditable;
}

function setText(el, text) {
    if (!el)
        return;
    el.textContent = text;
}

function setDisabled(el, disabled) {
    if (!el)
        return;
    el.disabled = !!disabled;
}

function updateRangeFill(rangeEl) {
    if (!rangeEl)
        return;
    const min = Number(rangeEl.min || 0);
    const max = Number(rangeEl.max || 100);
    const v = Number(rangeEl.value);
    if (!Number.isFinite(min) || !Number.isFinite(max) || max === min)
        return;
    const pct = Math.max(0, Math.min(100, ((v - min) / (max - min)) * 100));
    rangeEl.style.setProperty("--pct", `${pct}%`);
}

function sameOriginUrl(urlStr) {
    const url = new URL(urlStr, location.href);
    if (url.origin !== location.origin) {
        throw new Error("Cross-site URLs are blocked (same-origin only).");
    }
    return url;
}

const ROOT_SELECTOR_CANDIDATES = [{
        sel: "main",
        w: 1000
    }, {
        sel: '[role="main"]',
        w: 1000
    }, {
        sel: "article",
        w: 900
    }, {
        sel: "#content",
        w: 800
    }, {
        sel: "#main",
        w: 750
    }, {
        sel: "#page",
        w: 700
    }, {
        sel: "#primary",
        w: 650
    }, {
        sel: ".entry-content",
        w: 600
    }, {
        sel: ".content",
        w: 550
    }, {
        sel: ".post",
        w: 500
    }, {
        sel: ".main",
        w: 500
    },
];

function scanRootCandidates(doc) {
    const itemsBySel = new Map(); // sel -> { sel, len, score }

    for (const c of ROOT_SELECTOR_CANDIDATES) {
        const nodes = Array.from(doc.querySelectorAll(c.sel));
        for (const el of nodes) {
            if (!el)
                continue;
            const tag = (el.tagName || "").toUpperCase();
            if (tag === "NAV" || tag === "ASIDE" || tag === "FOOTER" || tag === "HEADER")
                continue;
            if (el.closest("nav,aside,footer,header"))
                continue;

            const len = ((el.innerText || "").trim()).length;
            if (len < 200)
                continue; // ignore tiny containers

            const score = c.w + len;

            const prev = itemsBySel.get(c.sel);
            if (!prev || score > prev.score) {
                itemsBySel.set(c.sel, {
                    sel: c.sel,
                    len,
                    score
                });
            }
        }
    }

    const items = Array.from(itemsBySel.values()).sort((a, b) => b.score - a.score);
    const bestSel = items.length ? items[0].sel : "#content";
    return {
        bestSel,
        items
    };
}

function populateDatalist(listEl, items) {
    if (!listEl)
        return;
    while (listEl.firstChild)
        listEl.removeChild(listEl.firstChild);

    for (const it of items) {
        const opt = document.createElement("option");
        opt.value = it.sel;

        // Some browsers display label text in datalist pickers.
        const k = it.len >= 1000 ? `${Math.round(it.len / 1000)}k` : String(it.len);
        opt.label = `${it.sel} (${k} chars)`;

        listEl.appendChild(opt);
    }
}

function findReadableRoot(doc, selector) {
    const sel = (selector || "").trim();
    if (sel) {
        const explicit = doc.querySelector(sel);
        if (explicit)
            return explicit;
    }

    const article = doc.querySelector("article");
    if (article)
        return article;

    const main = doc.querySelector("main");
    if (main)
        return main;

    // heuristic: largest text block among common containers
    let best = doc.body;
    let bestLen = 0;

    const candidates = Array.from(doc.querySelectorAll("main, article, section, div"));
    for (const el of candidates) {
        if (el.closest("nav,aside,footer,header"))
            continue;
        const t = (el.innerText || "").trim();
        if (t.length > bestLen) {
            bestLen = t.length;
            best = el;
        }
    }
    return best;
}

function classifyNonReadable(el) {
    const tag = el.tagName.toLowerCase();
    if (tag === "table")
        return "table";
    if (tag === "figure")
        return "figure";
    if (tag === "img" || tag === "svg" || tag === "canvas" || tag === "video")
        return "media";
    if (tag === "pre" || tag === "code")
        return "code";
    return "block";
}

function labelForNonReadable(el) {
    const tag = el.tagName.toLowerCase();
    if (tag === "table") {
        const caption = el.querySelector("caption");
        const t = normalizeText(caption ? caption.innerText : "");
        return t ? `Table: ${t}` : "Table";
    }
    if (tag === "figure") {
        const cap = el.querySelector("figcaption");
        const t = normalizeText(cap ? cap.innerText : "");
        return t ? `Figure: ${t}` : "Figure";
    }
    if (tag === "pre" || tag === "code")
        return "Code block";
    if (tag === "img") {
        const alt = normalizeText(el.getAttribute("alt") || "");
        return alt ? `Image: ${alt}` : "Image";
    }
    return el.tagName;
}

function buildSegments(root, opts, {
    livePage
} = {
        livePage: true
    }) {
    const segments = [];

    const skipNonReadable = !!opts.skipNonReadable;
    const readLists = !!opts.readLists;
    const pauseNonReadable = !!opts.pauseNonReadable;

    // Always keep headings + paragraphs. Everything else is opt-in.
    const selectorParts = ["h1,h2,h3,h4,h5,h6", "p"];

    if (!skipNonReadable) {
        selectorParts.push("blockquote");
        if (readLists)
            selectorParts.push("li");
        if (pauseNonReadable)
            selectorParts.push("table,figure,img,svg,canvas,video,pre");
    }

    const selector = selectorParts.join(",");
    const nodes = Array.from(root.querySelectorAll(selector));

    for (const el of nodes) {
        if (el.closest("nav,aside,footer,header,#readerPanel"))
            continue;

        const tag = el.tagName.toLowerCase();

        if (tag === "li") {
            if (el.closest("nav"))
                continue;
            const t = normalizeText(el.innerText);
            if (!t)
                continue;
            segments.push({
                kind: "li",
                readable: true,
                text: `• ${t}`,
                el: livePage ? el : null,
                wordCount: t.split(/\s+/).filter(Boolean).length,
            });
            continue;
        }

        if (tag === "table" || tag === "figure" || tag === "img" || tag === "svg" || tag === "canvas" || tag === "video" || tag === "pre") {
            segments.push({
                kind: classifyNonReadable(el),
                readable: false,
                text: "",
                label: labelForNonReadable(el),
                el: livePage ? el : null,
                wordCount: 0,
            });
            continue;
        }

        const t = normalizeText(el.innerText);
        if (!t)
            continue;

        segments.push({
            kind: tag,
            readable: true,
            text: t,
            el: livePage ? el : null,
            wordCount: t.split(/\s+/).filter(Boolean).length,
        });
    }

    if (livePage) {
        for (const s of segments) {
            if (!s.el)
                continue;
            s.el.classList.add("ir-segment");
            if (!s.readable)
                s.el.classList.add("ir-nonreadable");
        }
    }

    return segments;
}

function computeEffectiveSpeed(baseSpeed, seg, adaptiveCadence) {
    if (!adaptiveCadence)
        return baseSpeed;

    const tag = (seg.kind || "").toString().toLowerCase();
    let mult = 1;

    if (tag.startsWith("h"))
        mult = 0.85; // headings linger
    else if (tag === "p" && seg.wordCount <= 8)
        mult = 1.05;
    else if (tag === "li")
        mult = 1.0;

    return clamp01(baseSpeed * mult);
}

function splitWords(text) {
    return (text || "").split(/\s+/).filter(Boolean);
}

function init() {
    const host = byId("readerHost");
    const readerPanel = byId("readerPanel");

    const dockHandle = byId("dockHandle");
    const dockToggle = byId("dockToggle");
    const dockBody = byId("dockBody");

    const btnPlayPause = byId("playPause");
    const speed = byId("speed");
    const wpmEl = byId("wpm");

    const seek = byId("seek");
    const seekPct = byId("seekPct");

    const settingsToggle = byId("settingsToggle");
    const settingsChevron = byId("settingsChevron");
    const advancedPanel = byId("advancedPanel");

    const btnReloadPage = byId("reloadPage");

    const chkSkipNonReadable = byId("skipNonReadable");
    const chkReadLists = byId("readLists");
    const chkPauseNonReadable = byId("pauseNonReadable");
    const chkFollowAlong = byId("followAlong");
    const chkAdaptiveCadence = byId("adaptiveCadence");

    const progressEl = byId("progress");
    const statusEl = byId("status");

    if (!host || !readerPanel || !dockHandle || !dockToggle || !dockBody
         || !btnPlayPause || !speed || !wpmEl || !seek || !seekPct || !settingsToggle || !settingsChevron || !advancedPanel
         || !btnReloadPage
         || !chkSkipNonReadable || !chkReadLists || !chkPauseNonReadable || !chkFollowAlong || !chkAdaptiveCadence
         || !progressEl || !statusEl) {
        console.error("Dock: missing required DOM elements.");
        return;
    }


    // Dock open/close (shutter collapse). We intentionally do NOT persist open/closed state.
    // (Reloading the page should always start collapsed.)
    function applyDockOffset() {
        const h = readerPanel.offsetHeight || 0;

        // Dock height must be visible to the *page* (follow-along / scroll margin).
        // Don't tie this to cssVarTarget, because in the widget build cssVarTarget is the shadow-root wrapper (.irDock).
        const root = __irDockDomRoot || document;
        const doc = root.ownerDocument || (root.nodeType === 9 ? root : null) || (root.host && root.host.ownerDocument) || document;
        const docEl = (doc && doc.documentElement) || document.documentElement;
        docEl.style.setProperty("--dock-offset", `${h}px`);

        if (typeof __irDockOnHeight === "function")
            __irDockOnHeight(h);

        return h;
    }

    function setDockOpen(open) {
        readerPanel.dataset.collapsed = open ? "false" : "true";

        // Disable the resize affordance when collapsed (toggle remains usable).
        dockHandle.tabIndex = open ? 0 : -1;
        // Simple, obvious affordance.
        dockToggle.textContent = open ? "▾" : "▴";
        dockToggle.title = open ? "Collapse dock" : "Expand dock";
        dockToggle.setAttribute("aria-label", open ? "Collapse dock" : "Expand dock");

        // Keep page padding feeling immediate; RO will also catch this.
        applyDockOffset();

        // Play-button hint is only relevant when dock is open.
        if (open) schedulePlayHint();
        else clearPlayHint();
    }

    // Always start collapsed on page load.
    let dockOpen = false;
    setDockOpen(dockOpen);


    // Expand affordance hint (Option C): after a short idle delay, pulse the expand button
    // ONLY if the dock is collapsed AND the user has not interacted with playback controls.
    // This is intentionally per-page-load (not persisted) so you can hard refresh to verify.
    const HINT_PULSE_DELAY_MS = 10000;
    let hintTimer = null;
    let hasInteracted = false;

    function clearHintPulse() {
        if (hintTimer != null) {
            try {
                clearTimeout(hintTimer);
            } catch {}
            hintTimer = null;
        }
        dockToggle.classList.remove("irPulse");
    }

    function markInteracted() {
        if (hasInteracted)
            return;
        hasInteracted = true;
        clearHintPulse();
    }

    function scheduleHintPulse() {
        clearHintPulse();
        if (dockOpen)
            return;
        if (hasInteracted)
            return;
        hintTimer = setTimeout(() => {
            hintTimer = null;
            if (!dockOpen && !hasInteracted) {
                dockToggle.classList.add("irPulse");
            }
        }, HINT_PULSE_DELAY_MS);
    }

    // Cancel the hint if the user is already interacting with the dock controls.
    btnPlayPause.addEventListener("pointerdown", markInteracted, {
        passive: true
    });
    speed.addEventListener("pointerdown", markInteracted, {
        passive: true
    });
    seek.addEventListener("pointerdown", markInteracted, {
        passive: true
    });
    speed.addEventListener("input", markInteracted, {
        passive: true
    });
    seek.addEventListener("input", markInteracted, {
        passive: true
    });
    settingsToggle.addEventListener("pointerdown", markInteracted, {
        passive: true
    });
    dockHandle.addEventListener("pointerdown", markInteracted, {
        passive: true
    });

    scheduleHintPulse();

    // Play button hint (pulse/shimmer). Default is shimmer. Removed after Play is used.
    const PLAY_HINT_DELAY_MS = 1200;
    var playHintTimer = null;
    var hasPressedPlayThisRefresh = false;

    function normalizePlayHintStyle(v) {
        const s = (v || "").toString().trim().toLowerCase();
        if (s === "pulse" || s === "shimmer" || s === "none")
            return s;
        return null;
    }

    var playHintStyle = normalizePlayHintStyle(__irDockPlayHintStyle) || "shimmer";

    function clearPlayHint() {
        if (playHintTimer != null) {
            try { clearTimeout(playHintTimer); } catch {}
            playHintTimer = null;
        }
        btnPlayPause.classList.remove("irHintPulse", "irHintShimmer");
    }

    function applyPlayHintClass() {
        btnPlayPause.classList.remove("irHintPulse", "irHintShimmer");
        if (playHintStyle === "pulse")
            btnPlayPause.classList.add("irHintPulse");
        else if (playHintStyle === "shimmer")
            btnPlayPause.classList.add("irHintShimmer");
    }

    function schedulePlayHint() {
        clearPlayHint();
        if (!dockOpen)
            return;
        if (hasPressedPlayThisRefresh)
            return;
        if (playHintStyle === "none")
            return;

        playHintTimer = setTimeout(() => {
            playHintTimer = null;
            if (!dockOpen || hasPressedPlayThisRefresh)
                return;
            applyPlayHintClass();
        }, PLAY_HINT_DELAY_MS);
    }

    function setPlayHintStyle(style, preview = false) {
        const norm = normalizePlayHintStyle(style) || "shimmer";
        playHintStyle = norm;
        __irDockPlayHintStyle = norm;

        if (preview) {
            // Allow the example page to preview different styles even after Play was pressed.
            hasPressedPlayThisRefresh = false;
            clearPlayHint();
            applyPlayHintClass();
            return;
        }

        schedulePlayHint();
    }

    // Stop the hint on first Play.
    btnPlayPause.addEventListener("click", () => {
        hasPressedPlayThisRefresh = true;
        clearPlayHint();
    }, { capture: true });

    // Allow host pages / examples to change hint style without rebuilding.
    function handleHintStyleEvent(e) {
        const d = (e && e.detail != null) ? e.detail : null;
        if (typeof d === "string") {
            setPlayHintStyle(d, true);
            return;
        }
        if (d && typeof d === "object") {
            setPlayHintStyle(d.style, !!d.preview);
        }
    }

    try {
        const evtTarget = (__irDockDomRoot && __irDockDomRoot.addEventListener) ? __irDockDomRoot : document;
        evtTarget.addEventListener("ir:setPlayHintStyle", handleHintStyleEvent);
        if (evtTarget !== document) {
            document.addEventListener("ir:setPlayHintStyle", handleHintStyleEvent);
        }
    } catch {}


    // Transport UI will be initialized after state variables are declared.

    dockToggle.addEventListener("pointerdown", (e) => e.stopPropagation());
    dockToggle.addEventListener("click", (e) => {
        e.stopPropagation();
        markInteracted();
        dockOpen = !dockOpen;
        setDockOpen(dockOpen);
        // If they collapse again later, don't resume hinting.
        clearHintPulse();
    });
    // Dock sizing -> keep content visible
    if (typeof ResizeObserver !== "undefined") {
        const ro = new ResizeObserver(() => {
            applyDockOffset();
        });
        ro.observe(readerPanel);
    } else {
        // Fallback: update on window resize only.
        const updateDockOffset = () => {
            applyDockOffset();
        };
        window.addEventListener("resize", updateDockOffset);
        updateDockOffset();
    }
    // Dock resize handle: adjust --reader-height (persists to localStorage)
    const ROOT = __irDockCssVarTarget;
    const LS_KEY = "ir.readerHeight";
    const MIN_READER_H = 120;
    const DEFAULT_READER_H = (() => {
        const raw = getComputedStyle(ROOT).getPropertyValue("--reader-height").trim();
        const n = Number.parseFloat(raw);
        return Number.isFinite(n) && n > 0 ? n : 240;
    })();

    function maxReaderH() {
        // Leave room for controls + some content.
        return Math.max(MIN_READER_H, (window.innerHeight || 800) - 220);
    }

    function getReaderH() {
        const raw = getComputedStyle(ROOT).getPropertyValue("--reader-height").trim();
        const n = Number.parseFloat(raw);
        return Number.isFinite(n) && n > 0 ? n : DEFAULT_READER_H;
    }

    function setReaderH(px, {
        persist = true
    } = {}) {
        const clamped = Math.round(Math.max(MIN_READER_H, Math.min(maxReaderH(), px)));
        ROOT.style.setProperty("--reader-height", `${clamped}px`);
        if (persist) {
            try {
                localStorage.setItem(LS_KEY, String(clamped));
            } catch { /* ignore */
            }
        }
    }

    // Restore persisted reader height (if any)
    try {
        const saved = Number.parseFloat(localStorage.getItem(LS_KEY) || "");
        if (Number.isFinite(saved) && saved > 0)
            setReaderH(saved, {
                persist: false
            });
    } catch { /* ignore */
    }

    let resizing = false;
    let startY = 0;
    let startH = DEFAULT_READER_H;
    let activePointerId = null;

    function moveResize(e) {
        if (!resizing)
            return;
        if (activePointerId != null && e.pointerId !== activePointerId)
            return;

        const dy = e.clientY - startY;
        setReaderH(startH - dy, {
            persist: false
        });
        e.preventDefault();
    }

    function endResize(e) {
        if (!resizing)
            return;
        if (activePointerId != null && e.pointerId !== activePointerId)
            return;

        resizing = false;
        activePointerId = null;

        window.removeEventListener("pointermove", moveResize);
        window.removeEventListener("pointerup", endResize);
        window.removeEventListener("pointercancel", endResize);

        // Persist the final clamped height
        setReaderH(getReaderH(), {
            persist: true
        });
        e.preventDefault();
    }

    function beginResize(e) {
        if (readerPanel.dataset.collapsed === "true")
            return;

        // Only left-click for mouse; touch/pen always ok.
        if (e.pointerType === "mouse" && e.button !== 0)
            return;

        // If they clicked the expand/collapse toggle, don't treat it as a resize drag.
        if (e.target === dockToggle || dockToggle.contains(e.target))
            return;

        resizing = true;
        activePointerId = e.pointerId;
        startY = e.clientY;
        startH = getReaderH();

        // Capture if available, but don't depend on it.
        try {
            dockHandle.setPointerCapture(e.pointerId);
        } catch { /* ignore */
        }

        window.addEventListener("pointermove", moveResize, {
            passive: false
        });
        window.addEventListener("pointerup", endResize, {
            passive: false
        });
        window.addEventListener("pointercancel", endResize, {
            passive: false
        });

        e.preventDefault();
    }

    dockHandle.addEventListener("pointerdown", beginResize, {
        passive: false
    });

    // Keyboard resize (accessibility)
    dockHandle.addEventListener("keydown", (e) => {
        if (readerPanel.dataset.collapsed === "true")
            return;
        const step = e.shiftKey ? 48 : 16;
        if (e.key === "ArrowUp") {
            e.preventDefault();
            setReaderH(getReaderH() + step);
        } else if (e.key === "ArrowDown") {
            e.preventDefault();
            setReaderH(getReaderH() - step);
        } else if (e.key === "Home") {
            e.preventDefault();
            setReaderH(DEFAULT_READER_H);
        }
    });

    // UI policy: if headings+paragraphs only is enabled, the other toggles are moot.
    function syncTogglePolicy() {
        const hpOnly = chkSkipNonReadable.checked;
        setDisabled(chkReadLists, hpOnly);
        setDisabled(chkPauseNonReadable, hpOnly);
        if (hpOnly) {
            chkReadLists.checked = false;
            // leaving pause checked is harmless; it simply won't generate pause segments
        }
    }
    chkSkipNonReadable.addEventListener("change", () => {
        syncTogglePolicy();
        buildFromCurrentPage({
            autoplay: false
        });
    });
    chkReadLists.addEventListener("change", () => buildFromCurrentPage({
            autoplay: false
        }));
    chkPauseNonReadable.addEventListener("change", () => buildFromCurrentPage({
            autoplay: false
        }));
    syncTogglePolicy();

    // Settings (advanced) toggle
    function setAdvancedOpen(open) {
        advancedPanel.hidden = !open;
        settingsToggle.setAttribute("aria-expanded", open ? "true" : "false");
        settingsToggle.title = open ? "Close settings" : "Settings";
        settingsToggle.setAttribute("aria-label", open ? "Close settings" : "Settings");
        settingsChevron.textContent = open ? "▾" : "▸";
        if (open)
            settingsToggle.classList.add("isOpen");
        else
            settingsToggle.classList.remove("isOpen");
    }
    let advancedOpen = false;
    settingsToggle.addEventListener("click", () => {
        advancedOpen = !advancedOpen;
        setAdvancedOpen(advancedOpen);
    });
    setAdvancedOpen(false);

    // State
    let reader = null;
    let isPlaying = false;
    let pausedByNonReadable = false;

    let segments = [];
    let currentSegIndex = -1;

    // Global seek mapping across *readable* words only.
    let readableRanges = []; // { segIndex, start, count }
    let totalReadableWords = 0;

    // Within-segment starting offset (for scrub seek into the middle of a segment).
    let segmentStartWordOffset = 0;
    let segmentGlobalStartWord = 0;

    let lastAdvanceAtMs = 0;
    let endArmedAtMs = 0;

    let seeking = false;

    function setStatus(msg) {
        setText(statusEl, msg || "");
    }

    function updateWpmLabel() {
        const v = clamp01(Number(speed.value));
        const wpm = Math.round(SPEED_MIN_WPM + v * (SPEED_MAX_WPM - SPEED_MIN_WPM));
        setText(wpmEl, `${wpm} wpm`);
        speed.setAttribute("aria-valuetext", `${wpm} wpm`);
        updateRangeFill(speed);
    }

    function clearActiveHighlight() {
        const active = document.querySelector(".ir-active");
        if (active)
            active.classList.remove("ir-active", "ir-paused-hint");
    }

    function setActiveSegment(i) {
        clearActiveHighlight();
        const seg = segments[i];
        if (!seg || !seg.el)
            return;

        seg.el.classList.add("ir-active");

        if (chkFollowAlong.checked) {
            seg.el.scrollIntoView({
                block: "center",
                inline: "nearest",
                behavior: "smooth"
            });
        }
    }

    function rebuildReadableIndex() {
        readableRanges = [];
        totalReadableWords = 0;

        for (let i = 0; i < segments.length; i++) {
            const seg = segments[i];
            if (!seg || !seg.readable)
                continue;
            const count = Math.max(0, seg.wordCount || 0);
            readableRanges.push({
                segIndex: i,
                start: totalReadableWords,
                count
            });
            totalReadableWords += count;
        }
    }

    function findRangeForSegIndex(segIndex) {
        for (const r of readableRanges) {
            if (r.segIndex === segIndex)
                return r;
        }
        return null;
    }

    function findSegForGlobalWord(wordIndex) {
        const w = Math.max(0, Math.min(totalReadableWords, Math.floor(wordIndex)));
        if (readableRanges.length === 0)
            return null;

        // Linear scan is fine for dock/workbench size; can binary-search later if needed.
        for (const r of readableRanges) {
            const end = r.start + r.count;
            if (w >= r.start && w < end) {
                return {
                    segIndex: r.segIndex,
                    offset: w - r.start,
                    segStart: r.start
                };
            }
        }

        // If wordIndex == totalReadableWords, land on the last readable segment end.
        const last = readableRanges[readableRanges.length - 1];
        return {
            segIndex: last.segIndex,
            offset: Math.max(0, last.count - 1),
            segStart: last.start
        };
    }

    function computeGlobalWordIndex() {
        if (!reader || currentSegIndex < 0 || totalReadableWords <= 0)
            return 0;
        const seg = segments[currentSegIndex];
        if (!seg || !seg.readable)
            return segmentGlobalStartWord;

        const prog = reader.getProgress ? reader.getProgress() : {
            index: 0,
            total: 0
        };
        const within = prog.total > 0 ? Math.min(prog.index, prog.total) : 0;
        return Math.min(totalReadableWords, segmentGlobalStartWord + segmentStartWordOffset + within);
    }

    function computeGlobalPercent() {
        if (totalReadableWords <= 0)
            return 0;
        const idx = computeGlobalWordIndex();
        return Math.max(0, Math.min(100, Math.floor((idx / totalReadableWords) * 100)));
    }

    function setProgressText() {
        const segCount = segments.length;
        if (segCount <= 0) {
            setText(progressEl, "");
            return;
        }

        const i = Math.max(0, currentSegIndex);
        const seg = segments[i] || null;

        const pct = computeGlobalPercent();
        const globalWord = computeGlobalWordIndex();

        const segLabel = seg
             ? (seg.readable ? seg.kind : `paused:${seg.kind}`)
             : "";

        setText(
            progressEl,
`${pct}% | word ${globalWord}/${totalReadableWords} | segment ${i + 1}/${segCount} | ${segLabel}`, );
    }

    function updateSeekUiFromProgress() {
        const pct = computeGlobalPercent();
        setText(seekPct, `${pct}%`);
        seek.setAttribute("aria-valuetext", `${pct}%`);
        if (!seeking) {
            seek.value = String(pct);
        }
        updateRangeFill(seek);
    }

    function updateTransportUi() {
        const playing = !!isPlaying;
        btnPlayPause.textContent = playing ? "❚❚" : "▶";
        btnPlayPause.setAttribute("aria-label", playing ? "Pause" : "Play");
        btnPlayPause.setAttribute("aria-pressed", playing ? "true" : "false");
        btnPlayPause.title = playing ? "Pause" : "Play";
        readerPanel.classList.toggle("isPaused", !playing);
    }

    function applySpeedForSegment(seg) {
        const base = clamp01(Number(speed.value));
        const eff = computeEffectiveSpeed(base, seg, chkAdaptiveCadence.checked);
        if (reader)
            reader.setSpeed(eff);
    }

    function findNextReadable(from) {
        for (let i = from; i < segments.length; i++) {
            if (segments[i].readable)
                return i;
            if (!chkSkipNonReadable.checked && chkPauseNonReadable.checked)
                return i;
        }
        return -1;
    }

    function loadSegment(i, {
        autoplay = false,
        startWordOffset = 0
    } = {}) {
        if (segments.length <= 0)
            return;

        const idx = Math.max(0, Math.min(segments.length - 1, i));
        currentSegIndex = idx;
        pausedByNonReadable = false;
        endArmedAtMs = 0;

        const seg = segments[idx];

        setActiveSegment(idx);

        // If this is a readable segment, set global start word + per-segment offset.
        const range = seg.readable ? findRangeForSegIndex(idx) : null;
        segmentGlobalStartWord = range ? range.start : segmentGlobalStartWord;
        segmentStartWordOffset = seg.readable ? Math.max(0, Math.min(startWordOffset, Math.max(0, seg.wordCount - 1))) : 0;

        if (!seg.readable) {
            // pause-point segment
            if (chkPauseNonReadable.checked && !chkSkipNonReadable.checked) {
                pausedByNonReadable = true;
                isPlaying = false;
                if (reader)
                    reader.pause();
                if (seg.el)
                    seg.el.classList.add("ir-paused-hint");
                updateTransportUi();
                setStatus(`Paused at ${seg.label || seg.kind}. Press Play to continue.`);
                setProgressText();
                updateSeekUiFromProgress();
                return;
            }

            // otherwise skip
            const next = findNextReadable(idx + 1);
            if (next !== -1)
                return loadSegment(next, {
                    autoplay,
                    startWordOffset: 0
                });

            setStatus("End of content.");
            isPlaying = false;
            if (reader)
                reader.pause();
            updateTransportUi();
            setProgressText();
            updateSeekUiFromProgress();
            return;
        }

        // readable segment
        applySpeedForSegment(seg);

        const words = splitWords(seg.text || "");
        const sliced = words.slice(segmentStartWordOffset);
        const text = sliced.length ? sliced.join(" ") : (seg.text || EMPTY_TEXT_FALLBACK);

        if (reader)
            reader.setSource({
                type: "text",
                value: text
            });

        if (autoplay) {
            isPlaying = true;
            if (reader)
                reader.play();
        } else {
            isPlaying = false;
            if (reader)
                reader.pause();
        }

        updateTransportUi();
        setStatus(autoplay ? "" : "");
        setProgressText();
        updateSeekUiFromProgress();
    }

    function buildFromCurrentPage({
        autoplay = false
    } = {}) {
        const scan = scanRootCandidates(document);
        const sel = normalizeText(__irDockRootSelector) || (scan.bestSel || "#content");
        const root = findReadableRoot(document, sel) || document.body;

        clearActiveHighlight();
        segments = buildSegments(
                root, {
                skipNonReadable: chkSkipNonReadable.checked,
                readLists: chkReadLists.checked,
                pauseNonReadable: chkPauseNonReadable.checked,
            }, {
                livePage: true
            }, );

        rebuildReadableIndex();

        if (segments.length <= 0 || totalReadableWords <= 0) {
            setStatus("No readable content found.");
            setText(progressEl, "");
            seek.value = "0";
            setText(seekPct, "0%");
            seek.setAttribute("aria-valuetext", "0%");
            updateRangeFill(seek);
            return;
        }

        // Initial load should land on the first readable segment (avoid starting on images/tables).
        const first = segments.findIndex(s => s && s.readable);
        if (first === -1) {
            setStatus("No readable content found.");
            setText(progressEl, "");
            return;
        }

        loadSegment(first, {
            autoplay,
            startWordOffset: 0
        });
    }

    function doPlayPause() {
        if (!reader)
            return;

        // If we were paused by a non-readable segment, Play continues to next readable.
        if (!isPlaying && pausedByNonReadable) {
            const next = findNextReadable(currentSegIndex + 1);
            if (next !== -1) {
                loadSegment(next, {
                    autoplay: true,
                    startWordOffset: 0
                });
                return;
            }

            // If we're at the end (no next readable), restart from the beginning.
            const first = findNextReadable(0);
            if (first !== -1) {
                loadSegment(first, {
                    autoplay: true,
                    startWordOffset: 0
                });
                return;
            }
        }

        // If we're paused at the end of a readable segment, treat Play as "continue",
        // and if there is nothing to continue to, treat Play as "restart from beginning".
        if (!isPlaying && segments.length > 0 && currentSegIndex >= 0) {
            const p = reader.getProgress ? reader.getProgress() : null;
            const atSegEnd = !!p && p.total > 0 && p.index >= p.total;

            if (atSegEnd) {
                const next = findNextReadable(currentSegIndex + 1);
                if (next !== -1) {
                    loadSegment(next, {
                        autoplay: true,
                        startWordOffset: 0
                    });
                    return;
                }

                const first = findNextReadable(0);
                if (first !== -1) {
                    loadSegment(first, {
                        autoplay: true,
                        startWordOffset: 0
                    });
                    return;
                }
            }
        }

        if (isPlaying) {
            reader.pause();
            isPlaying = false;
        } else {
            reader.play();
            isPlaying = true;
        }
        updateTransportUi();
    }

    // Seek (scrub): map percent → global word index → (segment + offset)
    seek.addEventListener("pointerdown", () => {
        seeking = true;
    });
    const endSeekGesture = () => {
        seeking = false;
    };
    seek.addEventListener("pointerup", endSeekGesture);
    seek.addEventListener("pointercancel", endSeekGesture);

    seek.addEventListener("input", () => {
        if (totalReadableWords <= 0)
            return;

        const whole = clampInt(0, seek.value, 100);
        seek.value = String(whole);
        setText(seekPct, `${whole}%`);
        seek.setAttribute("aria-valuetext", `${whole}%`);
        updateRangeFill(seek);

        const target = Math.round((whole / 100) * totalReadableWords);
        const dest = findSegForGlobalWord(target);
        if (!dest)
            return;

        loadSegment(dest.segIndex, {
            autoplay: isPlaying,
            startWordOffset: dest.offset
        });
    });

    // Speed
    updateWpmLabel();
    seek.setAttribute("aria-valuetext", `${clampInt(0, seek.value, 100)}%`);
    updateRangeFill(seek);
    speed.addEventListener("input", () => {
        updateWpmLabel();

        // Speed changes should apply immediately.
        const seg = segments[currentSegIndex];
        if (seg && seg.readable) {
            applySpeedForSegment(seg);
        } else {
            if (reader)
                reader.setSpeed(clamp01(Number(speed.value)));
        }

        setProgressText();
    });

    btnPlayPause.addEventListener("click", doPlayPause);

    btnReloadPage.addEventListener("click", () => {
        setStatus("Reloaded page text.");
        buildFromCurrentPage({
            autoplay: false
        });
    });

    // Keyboard shortcuts
    window.addEventListener("keydown", (ev) => {
        if (isTypingTarget(document.activeElement))
            return;

        if (ev.key === " " || ev.code === "Space") {
            ev.preventDefault();
            doPlayPause();
        }
    });

    // Mount reader (runtime layer). Core stays deterministic.
    const decorator = createDuplicateRunsDecorator({
        configJson: {},
        coreConfig: undefined,
        getReader: () => reader,
    });

    reader = InlineReaderRuntime.mount({
        element: host,
        autoplay: false,
        speed: clamp01(Number(speed.value)),
        source: {
            type: "text",
            value: ""
        },
        renderTransform: (state, ctx) => decorator(state, ctx),
        onTick: (r) => {
            const now = performance.now();

            if (r.advanced) {
                lastAdvanceAtMs = now;
                endArmedAtMs = 0;
            }

            setProgressText();
            updateSeekUiFromProgress();

            if (!isPlaying)
                return;
            if (segments.length <= 0 || currentSegIndex < 0)
                return;

            const seg = segments[currentSegIndex];
            if (!seg || !seg.readable)
                return;

            const p = reader.getProgress();
            if (p.total > 0 && p.index >= p.total) {
                if (!endArmedAtMs)
                    endArmedAtMs = now;

                if (now - endArmedAtMs >= END_OF_SEGMENT_HOLD_MS) {
                    const next = findNextReadable(currentSegIndex + 1);
                    if (next === -1) {
                        isPlaying = false;
                        reader.pause();
                        updateTransportUi();
                        setStatus("End of content.");
                        return;
                    }
                    loadSegment(next, {
                        autoplay: true,
                        startWordOffset: 0
                    });
                }
            }
        },
    });

    // Initial load: build from current page and be ready to play.
    buildFromCurrentPage({
        autoplay: false
    });
    updateTransportUi();
    setStatus("Tip: Space=Play/Pause. Drag Seek to scrub. Hold on canvas to rewind.");
}

export function mountDock(domRoot = document, opts = {}) {
    __irDockDomRoot = domRoot || document;
    __irDockCssVarTarget = opts.cssVarTarget || (domRoot && domRoot.documentElement ? domRoot.documentElement : domRoot) || document.documentElement;
    __irDockOnHeight = opts.onDockHeightChanged || null;
    __irDockRootSelector = typeof opts.rootSelector === "string" ? opts.rootSelector : null;
    __irDockEnableLoadUrl = !!opts.enableLoadUrl;
    __irDockPlayHintStyle = typeof opts.playHintStyle === "string" ? opts.playHintStyle : __irDockPlayHintStyle;
    const panel = byId('readerPanel');
    if (panel && panel.dataset)
        panel.dataset.irMounted = '1';
    return init();
}