import {
  BASE_LOCALE,
  createMonitorLocalizationService,
  type MonitorLocalizationService,
} from './i18n.js';

export const MONITOR_UI_RESOURCE_URI = 'ui://nanoneko/monitor.html';
export const MONITOR_UI_MIME_TYPE = 'text/html;profile=mcp-app';

function safeEmbedJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * Render the self-contained, zero-CDN, default-deny CSP HTML bundle for Antigravity
 * App MCP Apps (`aux_pane` and `global` entrypoints).
 */
export function renderMonitorHtml(
  opts: {
    readonly serverVersion?: string;
    readonly i18n?: MonitorLocalizationService;
  } = {},
): string {
  const version = opts.serverVersion ?? '0.1.2';
  const i18n = opts.i18n ?? createMonitorLocalizationService();
  const catalogsJson = safeEmbedJson(i18n.getAllCatalogs());
  const defaultLocaleJson = safeEmbedJson(i18n.currentLanguage);
  const baseLocaleJson = safeEmbedJson(BASE_LOCALE);
  const versionJson = safeEmbedJson(version);

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Nanoneko Sandbox Monitor</title>
<style>
  :root {
    color-scheme: light dark;
    --nk-bg: var(--color-background-primary, #f6f8fa);
    --nk-surface: var(--color-background-secondary, #ffffff);
    --nk-surface-alt: var(--color-background-tertiary, #f0f3f6);
    --nk-border: var(--color-border-primary, #d8dee4);
    --nk-text: var(--color-text-primary, #1f2328);
    --nk-muted: var(--color-text-secondary, #59636e);
    --nk-ok: #1a7f37;
    --nk-ok-bg: rgba(26, 127, 55, 0.12);
    --nk-warn: #9a6700;
    --nk-warn-bg: rgba(154, 103, 0, 0.13);
    --nk-err: #cf222e;
    --nk-err-bg: rgba(207, 34, 46, 0.12);
    --nk-info: #0969da;
    --nk-info-bg: rgba(9, 105, 218, 0.11);
    --nk-font-sans: var(--font-sans, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif);
    --nk-font-mono: var(--font-mono, ui-monospace, 'Cascadia Mono', 'SFMono-Regular', Menlo, Consolas, monospace);
    --nk-radius: 6px;
  }

  @media (prefers-color-scheme: dark) {
    :root:not([data-theme='light']) {
      --nk-bg: var(--color-background-primary, #111418);
      --nk-surface: var(--color-background-secondary, #171b21);
      --nk-surface-alt: var(--color-background-tertiary, #1d222a);
      --nk-border: var(--color-border-primary, #28303b);
      --nk-text: var(--color-text-primary, #e6edf3);
      --nk-muted: var(--color-text-secondary, #8b949e);
      --nk-ok: #3fb950;
      --nk-ok-bg: rgba(63, 185, 80, 0.16);
      --nk-warn: #d29922;
      --nk-warn-bg: rgba(210, 153, 34, 0.17);
      --nk-err: #f85149;
      --nk-err-bg: rgba(248, 81, 73, 0.16);
      --nk-info: #58a6ff;
      --nk-info-bg: rgba(88, 166, 255, 0.16);
    }
  }

  :root[data-theme='dark'] {
    color-scheme: dark;
    --nk-bg: var(--color-background-primary, #111418);
    --nk-surface: var(--color-background-secondary, #171b21);
    --nk-surface-alt: var(--color-background-tertiary, #1d222a);
    --nk-border: var(--color-border-primary, #28303b);
    --nk-text: var(--color-text-primary, #e6edf3);
    --nk-muted: var(--color-text-secondary, #8b949e);
    --nk-ok: #3fb950;
    --nk-ok-bg: rgba(63, 185, 80, 0.16);
    --nk-warn: #d29922;
    --nk-warn-bg: rgba(210, 153, 34, 0.17);
    --nk-err: #f85149;
    --nk-err-bg: rgba(248, 81, 73, 0.16);
    --nk-info: #58a6ff;
    --nk-info-bg: rgba(88, 166, 255, 0.16);
  }

  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: var(--nk-bg);
    color: var(--nk-text);
    font-family: var(--nk-font-sans);
    font-size: 13px;
    line-height: 1.45;
    -webkit-font-smoothing: antialiased;
  }

  .mono {
    font-family: var(--nk-font-mono);
    font-variant-numeric: tabular-nums;
  }

  .shell {
    display: flex;
    flex-direction: column;
    min-height: 100vh;
    width: 100%;
    padding: 10px 12px 12px;
    gap: 8px;
  }
  @media (min-width: 780px) {
    html, body {
      height: 100%;
      overflow: hidden;
    }
    .shell {
      height: 100vh;
      overflow: hidden;
    }
  }
  body.nk-resizing-col, body.nk-resizing-col * {
    cursor: col-resize !important;
    user-select: none !important;
  }
  body.nk-resizing-row, body.nk-resizing-row * {
    cursor: row-resize !important;
    user-select: none !important;
  }

  .topbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding-bottom: 8px;
    border-bottom: 1px solid var(--nk-border);
  }

  .brand {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .status-dot {
    width: 9px;
    height: 9px;
    border-radius: 50%;
    flex-shrink: 0;
    background: var(--nk-muted);
  }
  .status-dot.idle { background: var(--nk-ok); }
  .status-dot.running {
    background: var(--nk-info);
    box-shadow: 0 0 0 3px var(--nk-info-bg);
    animation: nk-pulse 1.3s ease-in-out infinite;
  }
  .status-dot.awaiting-approval {
    background: var(--nk-warn);
    box-shadow: 0 0 0 3px var(--nk-warn-bg);
    animation: nk-pulse 1.1s ease-in-out infinite;
  }
  @keyframes nk-pulse {
    0%, 100% { opacity: 1; }
    50% { opacity: 0.45; }
  }
  @media (prefers-reduced-motion: reduce) {
    .status-dot.running, .status-dot.awaiting-approval { animation: none; }
  }

  .title-wrap {
    display: flex;
    align-items: baseline;
    gap: 6px;
    min-width: 0;
  }
  .title {
    font-size: 14px;
    font-weight: 600;
    letter-spacing: -0.01em;
    white-space: nowrap;
  }
  .badge {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 1px 6px;
    border-radius: 4px;
    font-size: 11px;
    font-weight: 500;
    border: 1px solid var(--nk-border);
    background: var(--nk-surface-alt);
    color: var(--nk-muted);
    white-space: nowrap;
  }
  .badge.ok { color: var(--nk-ok); background: var(--nk-ok-bg); border-color: transparent; }
  .badge.warn { color: var(--nk-warn); background: var(--nk-warn-bg); border-color: transparent; }
  .badge.err { color: var(--nk-err); background: var(--nk-err-bg); border-color: transparent; }
  .badge.info { color: var(--nk-info); background: var(--nk-info-bg); border-color: transparent; }

  .toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 5px;
  }
  select, button {
    font: inherit;
    font-size: 11.5px;
    color: var(--nk-text);
    background: var(--nk-surface);
    border: 1px solid var(--nk-border);
    border-radius: 5px;
    padding: 3px 8px;
    cursor: pointer;
    line-height: 1.4;
  }
  select:hover, button:hover {
    background: var(--nk-surface-alt);
  }
  select:focus-visible, button:focus-visible {
    outline: 2px solid var(--nk-info);
    outline-offset: 1px;
  }

  /* Custom theme-matched dropdowns (avoids native Windows white <select> popups) */
  .dropdown {
    position: relative;
    display: inline-flex;
  }
  .dropdown-trigger {
    display: inline-flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    max-width: 190px;
  }
  .dropdown-label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .dropdown-caret {
    width: 10px;
    height: 10px;
    flex-shrink: 0;
    opacity: 0.72;
    transition: transform 120ms ease;
  }
  .dropdown.open .dropdown-caret {
    transform: rotate(180deg);
  }
  .dropdown.open .dropdown-trigger {
    border-color: var(--nk-info);
    background: var(--nk-surface-alt);
  }
  .dropdown-menu {
    display: none;
    position: absolute;
    top: calc(100% + 4px);
    left: 0;
    min-width: 100%;
    width: max-content;
    max-width: 280px;
    max-height: 240px;
    overflow-y: auto;
    padding: 4px;
    border-radius: var(--nk-radius);
    border: 1px solid var(--nk-border);
    background: var(--nk-surface);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.32);
    z-index: 40;
  }
  .dropdown-menu.align-right {
    left: auto;
    right: 0;
  }
  @media (min-width: 780px) {
    .dropdown-menu.align-right-wide {
      left: auto;
      right: 0;
    }
  }
  .dropdown.open .dropdown-menu {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .dropdown-option {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    width: 100%;
    text-align: left;
    padding: 5px 8px;
    border: 1px solid transparent;
    border-radius: 4px;
    background: transparent;
    color: var(--nk-text);
    font-size: 12px;
    cursor: pointer;
  }
  .dropdown-option:hover,
  .dropdown-option:focus-visible {
    background: var(--nk-surface-alt);
    outline: none;
  }
  .dropdown-option.selected {
    background: var(--nk-info-bg);
    color: var(--nk-info);
    font-weight: 600;
  }
  .dropdown-check {
    font-size: 11px;
    flex-shrink: 0;
    opacity: 0;
  }
  .dropdown-option.selected .dropdown-check {
    opacity: 1;
  }

  /* Subtle host-matched scrollbars */
  .panel-scroll, .feed, .dropdown-menu {
    scrollbar-width: thin;
    scrollbar-color: var(--nk-border) transparent;
  }
  .panel-scroll::-webkit-scrollbar,
  .feed::-webkit-scrollbar,
  .dropdown-menu::-webkit-scrollbar {
    width: 7px;
    height: 7px;
  }
  .panel-scroll::-webkit-scrollbar-track,
  .feed::-webkit-scrollbar-track,
  .dropdown-menu::-webkit-scrollbar-track {
    background: transparent;
  }
  .panel-scroll::-webkit-scrollbar-thumb,
  .feed::-webkit-scrollbar-thumb,
  .dropdown-menu::-webkit-scrollbar-thumb {
    background: var(--nk-border);
    border-radius: 99px;
  }
  .panel-scroll::-webkit-scrollbar-thumb:hover,
  .feed::-webkit-scrollbar-thumb:hover,
  .dropdown-menu::-webkit-scrollbar-thumb:hover {
    background: var(--nk-muted);
  }

  /* Live Execution Ribbon — primary focal signal */
  .ribbon {
    border: 1px solid var(--nk-border);
    border-left: 3px solid var(--nk-border);
    border-radius: var(--nk-radius);
    background: var(--nk-surface);
    padding: 8px 10px;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .ribbon.running { border-left-color: var(--nk-info); }
  .ribbon.awaiting-approval { border-left-color: var(--nk-warn); background: var(--nk-warn-bg); }
  .ribbon-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }
  .ribbon-title {
    font-weight: 600;
    font-size: 12.5px;
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .ribbon-preview {
    font-size: 12px;
    color: var(--nk-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .ribbon-wait {
    font-size: 12px;
    color: var(--nk-warn);
    font-weight: 500;
  }

  .grid {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
    gap: 0;
  }
  .col {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    gap: 0;
  }
  .col-left {
    width: 100%;
  }
  .col-right {
    width: 100%;
    flex: 1;
  }

  /* Draggable splitters */
  .splitter {
    position: relative;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    touch-action: none;
    outline: none;
  }
  .splitter::before {
    content: '';
    border-radius: 99px;
    background: var(--nk-border);
    opacity: 0.7;
    transition: background-color 120ms ease, opacity 120ms ease;
  }
  .splitter:hover::before,
  .splitter:focus-visible::before,
  .splitter.dragging::before {
    background: var(--nk-info);
    opacity: 1;
  }
  .splitter-row {
    height: 10px;
    width: 100%;
    cursor: row-resize;
  }
  .splitter-row::before {
    width: 36px;
    height: 3px;
  }
  .splitter-col {
    height: 10px;
    width: 100%;
    cursor: row-resize;
  }
  .splitter-col::before {
    width: 36px;
    height: 3px;
  }

  @media (min-width: 780px) {
    .grid {
      flex-direction: row;
      align-items: stretch;
    }
    .col-left {
      width: var(--nk-left-w, 37%);
      min-width: 240px;
      max-width: calc(100% - 280px);
      height: 100%;
      flex-shrink: 0;
    }
    .col-right {
      flex: 1;
      min-width: 260px;
      height: 100%;
    }
    .splitter-col {
      width: 10px;
      height: 100%;
      cursor: col-resize;
    }
    .splitter-col::before {
      width: 3px;
      height: 36px;
    }
    #activityBottomSplitter {
      display: none;
    }
  }

  .panel {
    border: 1px solid var(--nk-border);
    border-radius: var(--nk-radius);
    background: var(--nk-surface);
    display: flex;
    flex-direction: column;
    min-height: 76px;
    overflow: hidden;
  }
  .panel-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 7px 10px;
    border-bottom: 1px solid var(--nk-border);
    background: var(--nk-surface-alt);
    font-weight: 600;
    font-size: 12px;
    flex-shrink: 0;
  }
  .panel-scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
  }
  #activityPanel {
    height: 320px;
  }
  @media (min-width: 780px) {
    #topologyPanel { flex: var(--nk-p1-grow, 1.15) 1 0%; }
    #occupancyPanel { flex: var(--nk-p2-grow, 1.25) 1 0%; }
    #processesPanel { flex: var(--nk-p3-grow, 0.75) 1 0%; }
    #activityPanel {
      flex: 1 1 0%;
      height: 100%;
    }
  }

  .kv-list {
    display: flex;
    flex-direction: column;
  }
  .kv-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 10px;
    border-bottom: 1px solid var(--nk-border);
  }
  .kv-row:last-child { border-bottom: none; }
  .kv-label { color: var(--nk-muted); font-size: 12px; white-space: nowrap; }
  .kv-val {
    font-size: 12px;
    text-align: right;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .metrics-stack {
    display: flex;
    flex-direction: column;
  }
  .metric-band {
    padding: 8px 10px;
    border-bottom: 1px solid var(--nk-border);
    min-width: 0;
  }
  .metric-band:last-child {
    border-bottom: none;
  }
  .metric-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
  }
  .metric-inline {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 4px 12px;
    margin-top: 2px;
  }
  .metric-chips {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 10px;
  }
  .metric-chip {
    font-size: 11px;
    color: var(--nk-muted);
    white-space: nowrap;
  }
  .metrics-row {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(100px, 1fr));
    border-bottom: 1px solid var(--nk-border);
  }
  .metric-cell {
    padding: 8px 10px;
    border-right: 1px solid var(--nk-border);
    min-width: 0;
  }
  .metric-cell:last-child {
    border-right: none;
  }
  .metric-label { font-size: 11.5px; color: var(--nk-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .metric-value { font-size: 15px; font-weight: 600; margin-top: 2px; white-space: nowrap; }
  .metric-sub { font-size: 11px; color: var(--nk-muted); margin-top: 2px; line-height: 1.35; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

  .bar-track {
    height: 5px;
    border-radius: 3px;
    background: var(--nk-surface-alt);
    border: 1px solid var(--nk-border);
    overflow: hidden;
    margin-top: 5px;
  }
  .bar-fill {
    height: 100%;
    background: var(--nk-info);
    transition: width 160ms linear;
  }
  .bar-fill.warn { background: var(--nk-warn); }
  .bar-fill.err { background: var(--nk-err); }

  .filters {
    display: inline-flex;
    gap: 4px;
  }
  .chip {
    padding: 2px 7px;
    font-size: 11.5px;
    border-radius: 4px;
    background: transparent;
    border: 1px solid transparent;
    color: var(--nk-muted);
  }
  .chip.active {
    background: var(--nk-surface);
    border-color: var(--nk-border);
    color: var(--nk-text);
    font-weight: 600;
  }

  .feed {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
  }
  .feed-item {
    padding: 6px 10px;
    border-bottom: 1px solid var(--nk-border);
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .feed-item:last-child { border-bottom: none; }
  .feed-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }
  .feed-tags {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 5px;
    min-width: 0;
  }
  .feed-time { font-size: 11px; color: var(--nk-muted); white-space: nowrap; }
  .feed-summary {
    font-size: 12px;
    color: var(--nk-text);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .feed-meta {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 10px;
    font-size: 11px;
    color: var(--nk-muted);
  }
  .feed-meta span + span::before {
    content: '·';
    margin-right: 10px;
    opacity: 0.6;
  }

  .proc-row {
    padding: 7px 10px;
    border-bottom: 1px solid var(--nk-border);
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .proc-row:last-child { border-bottom: none; }
  .proc-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }

  .empty-state {
    padding: 24px 16px;
    text-align: center;
    color: var(--nk-muted);
  }
  .empty-state h3 {
    margin: 0 0 6px;
    font-size: 13.5px;
    color: var(--nk-text);
  }
  .empty-state p { margin: 0; font-size: 12px; }

  .footer {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding-top: 6px;
    border-top: 1px solid var(--nk-border);
    font-size: 11.5px;
    color: var(--nk-muted);
  }
</style>
</head>
<body>
<div class="shell">
  <header class="topbar">
    <div class="brand">
      <span id="statusDot" class="status-dot"></span>
      <div class="title-wrap">
        <span class="title" id="appTitle">Sandbox Monitor</span>
        <span class="badge" id="readOnlyBadge">Read-only</span>
        <span class="badge" id="stateBadge">Idle</span>
      </div>
    </div>
    <div class="toolbar">
      <div class="dropdown" id="sessionDropdown">
        <button id="sessionTrigger" class="dropdown-trigger" type="button" aria-haspopup="listbox" aria-expanded="false">
          <span class="dropdown-label" id="sessionTriggerLabel"></span>
          <svg class="dropdown-caret" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M2.5 4.25L6 7.75L9.5 4.25" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </button>
        <div id="sessionMenu" class="dropdown-menu align-right-wide" role="listbox"></div>
      </div>
      <button id="pauseBtn" type="button">Pause</button>
      <button id="refreshBtn" type="button">Refresh</button>
      <div class="dropdown" id="localeDropdown">
        <button id="localeTrigger" class="dropdown-trigger" type="button" aria-haspopup="listbox" aria-expanded="false">
          <span class="dropdown-label" id="localeTriggerLabel"></span>
          <svg class="dropdown-caret" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M2.5 4.25L6 7.75L9.5 4.25" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </button>
        <div id="localeMenu" class="dropdown-menu align-right" role="listbox"></div>
      </div>
      <button id="copyBtn" type="button">Copy JSON</button>
    </div>
  </header>

  <section id="liveRibbon" class="ribbon" aria-live="polite"></section>

  <main id="contentGrid" class="grid">
    <div id="leftCol" class="col col-left">
      <section class="panel" id="topologyPanel">
        <div class="panel-head"><span id="topologyHeading"></span><span id="workspaceTag" class="mono" style="font-weight:400;color:var(--nk-muted);overflow:hidden;text-overflow:ellipsis;max-width:60%;white-space:nowrap;"></span></div>
        <div class="kv-list panel-scroll" id="topologyBody"></div>
      </section>

      <div id="splitLeft1" class="splitter splitter-row" role="separator" aria-orientation="horizontal" tabindex="0"></div>

      <section class="panel" id="occupancyPanel">
        <div class="panel-head"><span id="occupancyHeading"></span></div>
        <div class="panel-scroll"><div class="metrics-stack" id="occupancyBody"></div></div>
      </section>

      <div id="splitLeft2" class="splitter splitter-row" role="separator" aria-orientation="horizontal" tabindex="0"></div>

      <section class="panel" id="processesPanel">
        <div class="panel-head"><span id="processesHeading"></span><span id="processesCount" class="mono"></span></div>
        <div class="panel-scroll" id="processesBody"></div>
      </section>
    </div>

    <div id="colSplitter" class="splitter splitter-col" role="separator" aria-orientation="vertical" tabindex="0"></div>

    <div id="rightCol" class="col col-right">
      <section class="panel" id="activityPanel">
        <div class="panel-head">
          <span id="activityHeading"></span>
          <div class="filters" id="filterBar"></div>
        </div>
        <div class="feed" id="activityFeed"></div>
      </section>
      <div id="activityBottomSplitter" class="splitter splitter-row" role="separator" aria-orientation="horizontal" tabindex="0"></div>
    </div>
  </main>

  <footer class="footer">
    <span id="footerStats" class="mono"></span>
    <span id="footerUpdated" class="mono"></span>
  </footer>
</div>

<script>
(() => {
  const CATALOGS = ${catalogsJson};
  const BASE_LOCALE = ${baseLocaleJson};
  const SERVER_VERSION = ${versionJson};

  const AVAILABLE_LOCALES = Object.keys(CATALOGS);
  let currentLocale = resolveLocale(${defaultLocaleJson}) || resolveLocale(navigator.language) || BASE_LOCALE;
  let selectedSessionId = '__auto__';
  let activeFilter = 'all';
  let paused = false;
  let latestData = null;
  let lastCallActivityMs = 0;
  let pollInFlight = false;
  let pollTimer = null;
  let nextRpcId = 1;
  const pendingRpcs = new Map();

  function resolveLocale(raw) {
    if (!raw || typeof raw !== 'string') return '';
    const clean = raw.trim().replace(/\\..*$/, '').replace(/@.*$/, '').replace(/_/g, '-');
    if (!clean) return '';
    const lower = clean.toLowerCase();
    const exact = AVAILABLE_LOCALES.find((l) => l.toLowerCase() === lower);
    if (exact) return exact;
    const primary = lower.split('-')[0];
    return AVAILABLE_LOCALES.find((l) => l.toLowerCase().split('-')[0] === primary) || '';
  }

  function t(key, params) {
    const template =
      (CATALOGS[currentLocale] && CATALOGS[currentLocale][key]) ||
      (CATALOGS[BASE_LOCALE] && CATALOGS[BASE_LOCALE][key]) ||
      key;
    if (!params) return template;
    return template.replace(/\\{([a-zA-Z0-9_]+)\\}/g, (m, k) => (params[k] !== undefined ? String(params[k]) : m));
  }

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function fmtBytes(bytes) {
    const n = Number(bytes || 0);
    if (n >= 1024 * 1024 * 1024) return (n / (1024 * 1024 * 1024)).toFixed(2) + ' GiB';
    if (n >= 1024 * 1024) return (n / (1024 * 1024)).toFixed(1) + ' MiB';
    if (n >= 1024) return (n / 1024).toFixed(1) + ' KiB';
    return n + ' B';
  }

  function fmtDuration(ms) {
    const n = Math.max(0, Number(ms || 0));
    if (n >= 60000) return Math.floor(n / 60000) + 'm ' + Math.floor((n % 60000) / 1000) + 's';
    if (n >= 1000) return (n / 1000).toFixed(1) + 's';
    return Math.round(n) + 'ms';
  }

  function fmtClock(ts) {
    if (!ts) return '—';
    try {
      return new Date(ts).toLocaleTimeString([], { hour12: false });
    } catch {
      return '—';
    }
  }

  function baseName(p) {
    if (!p) return '';
    const parts = String(p).replace(/\\\\/g, '/').split('/').filter(Boolean);
    return parts[parts.length - 1] || p;
  }

  function applyHostContext(ctx) {
    if (!ctx || typeof ctx !== 'object') return;
    if (ctx.theme === 'dark' || ctx.theme === 'light') {
      document.documentElement.setAttribute('data-theme', ctx.theme);
    }
    if (ctx.styles && ctx.styles.variables && typeof ctx.styles.variables === 'object') {
      for (const [k, v] of Object.entries(ctx.styles.variables)) {
        if (typeof v === 'string' && k.startsWith('--')) {
          document.documentElement.style.setProperty(k, v);
        }
      }
    }
    if (typeof ctx.locale === 'string') {
      const matched = resolveLocale(ctx.locale);
      if (matched && !window.__nkUserPickedLocale) {
        currentLocale = matched;
        syncLocaleSelect();
        render();
      }
    }
  }

  function sendRpc(method, params) {
    return new Promise((resolve, reject) => {
      if (!window.parent || window.parent === window) {
        reject(new Error('No MCP Apps host'));
        return;
      }
      const id = nextRpcId++;
      const timer = setTimeout(() => {
        pendingRpcs.delete(id);
        reject(new Error('RPC timeout'));
      }, 8000);
      pendingRpcs.set(id, { resolve, reject, timer });
      window.parent.postMessage({ jsonrpc: '2.0', id, method, params }, '*');
    });
  }

  function sendNotify(method, params) {
    if (!window.parent || window.parent === window) return;
    window.parent.postMessage({ jsonrpc: '2.0', method, params }, '*');
  }

  function ingestToolPayload(structured) {
    if (!structured || typeof structured !== 'object') return;
    const agg = structured.telemetry || structured;
    if (!agg || !Array.isArray(agg.instances)) return;
    latestData = structured;
    if (agg.activeCallsCount > 0) {
      lastCallActivityMs = Date.now();
    } else {
      for (const inst of agg.instances) {
        if (inst.recentCalls && inst.recentCalls[0] && inst.recentCalls[0].endedAt > lastCallActivityMs) {
          lastCallActivityMs = inst.recentCalls[0].endedAt;
        }
      }
    }
    if (selectedSessionId === '__auto__' && structured.focusedSessionId) {
      selectedSessionId = structured.focusedSessionId;
    }
    render();
    scheduleNextPoll();
  }

  window.addEventListener('message', (event) => {
    const msg = event.data;
    if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0') return;
    if (msg.id !== undefined && pendingRpcs.has(msg.id)) {
      const pending = pendingRpcs.get(msg.id);
      pendingRpcs.delete(msg.id);
      clearTimeout(pending.timer);
      if (msg.error) pending.reject(msg.error);
      else pending.resolve(msg.result);
      return;
    }
    if (msg.method === 'ui/notifications/host-context-changed') {
      applyHostContext(msg.params);
    } else if (msg.method === 'ui/notifications/tool-result') {
      const sc = msg.params && msg.params.structuredContent;
      if (sc) ingestToolPayload(sc);
    }
  });

  function currentPollIntervalMs() {
    const agg = latestData && (latestData.telemetry || latestData);
    const active = agg && agg.activeCallsCount > 0;
    const recent = Date.now() - lastCallActivityMs < 10000;
    return active || recent ? 500 : 2500;
  }

  async function pollOnce() {
    if (pollInFlight || paused || document.hidden) return;
    pollInFlight = true;
    try {
      const args = selectedSessionId && selectedSessionId !== '__all__' && selectedSessionId !== '__auto__'
        ? { sessionId: selectedSessionId }
        : {};
      const res = await sendRpc('tools/call', { name: 'monitor_poll', arguments: args });
      if (res && res.structuredContent) {
        ingestToolPayload(res.structuredContent);
      }
    } catch {
      // Keep last known snapshot on transient poll errors
    } finally {
      pollInFlight = false;
      scheduleNextPoll();
    }
  }

  function scheduleNextPoll() {
    if (pollTimer) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
    if (paused || document.hidden) return;
    pollTimer = setTimeout(() => {
      pollTimer = null;
      void pollOnce();
    }, currentPollIntervalMs());
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
    } else if (!paused) {
      void pollOnce();
    }
  });

  function closeAllDropdowns() {
    for (const id of ['sessionDropdown', 'localeDropdown']) {
      const dd = document.getElementById(id);
      if (!dd) continue;
      dd.classList.remove('open');
      const trig = dd.querySelector('.dropdown-trigger');
      if (trig) trig.setAttribute('aria-expanded', 'false');
    }
  }

  function renderDropdownMenu(menuEl, labelEl, options, selectedValue) {
    const active = options.find((o) => o.value === selectedValue) || options[0];
    labelEl.textContent = active ? active.label : '';
    const sig = options.map((o) => o.value + ':' + o.label + ':' + (o.value === selectedValue ? '1' : '0')).join('|');
    if (menuEl.dataset.sig === sig) return;
    menuEl.dataset.sig = sig;
    menuEl.innerHTML = options.map((o) => {
      const isSel = o.value === selectedValue;
      return '<button type="button" role="option" aria-selected="' + (isSel ? 'true' : 'false') + '" class="dropdown-option' + (isSel ? ' selected' : '') + '" data-value="' + esc(o.value) + '">' +
        '<span class="dropdown-label">' + esc(o.label) + '</span>' +
        '<span class="dropdown-check" aria-hidden="true">✓</span>' +
      '</button>';
    }).join('');
  }

  function syncLocaleSelect() {
    const opts = AVAILABLE_LOCALES.map((tag) => ({
      value: tag,
      label: (CATALOGS[tag] && CATALOGS[tag]._localeName) || tag,
    }));
    renderDropdownMenu(
      document.getElementById('localeMenu'),
      document.getElementById('localeTriggerLabel'),
      opts,
      currentLocale,
    );
  }

  function getActiveTarget() {
    const agg = latestData && (latestData.telemetry || latestData);
    if (!agg) return { agg: null, pairs: [], focused: null };
    const pairs = [];
    for (const inst of agg.instances) {
      for (const s of inst.sessions) {
        pairs.push({ instance: inst, session: s });
      }
    }
    if (selectedSessionId === '__all__') {
      return { agg, pairs, focused: null };
    }
    let focused = pairs.find((p) => p.session.sessionId === selectedSessionId) || null;
    if (!focused && pairs.length > 0) {
      focused = pairs[0];
    }
    return { agg, pairs, focused };
  }

  function render() {
    document.documentElement.lang = currentLocale;
    document.getElementById('appTitle').textContent = t('app.title');
    document.getElementById('readOnlyBadge').textContent = t('app.readOnlyBadge');
    document.getElementById('pauseBtn').textContent = paused ? t('controls.resume') : t('controls.pause');
    document.getElementById('refreshBtn').textContent = t('controls.refresh');
    document.getElementById('copyBtn').textContent = t('controls.copyDiagnostics');
    document.getElementById('sessionTrigger').setAttribute('aria-label', t('controls.sessionSelectorLabel'));
    document.getElementById('localeTrigger').setAttribute('aria-label', t('controls.languageLabel'));
    syncLocaleSelect();
    document.getElementById('topologyHeading').textContent = t('section.topology');
    document.getElementById('occupancyHeading').textContent = t('section.occupancy');
    document.getElementById('processesHeading').textContent = t('section.processes');
    document.getElementById('activityHeading').textContent = t('section.activity');

    const isWide = window.innerWidth >= 780;
    const colTip = isWide ? t('splitter.resizeCols') : t('splitter.resizeRows');
    const rowTip = t('splitter.resizeRows');
    const colSpl = document.getElementById('colSplitter');
    colSpl.title = colTip;
    colSpl.setAttribute('aria-label', colTip);
    colSpl.setAttribute('aria-orientation', isWide ? 'vertical' : 'horizontal');
    for (const sid of ['splitLeft1', 'splitLeft2', 'activityBottomSplitter']) {
      const el = document.getElementById(sid);
      if (el) {
        el.title = rowTip;
        el.setAttribute('aria-label', rowTip);
      }
    }

    const filters = [
      ['all', t('filter.all')],
      ['calls', t('filter.calls')],
      ['ptc', t('filter.ptc')],
      ['denied', t('filter.denied')],
    ];
    document.getElementById('filterBar').innerHTML = filters
      .map(([id, label]) => '<button type="button" class="chip' + (activeFilter === id ? ' active' : '') + '" data-filter="' + id + '">' + esc(label) + '</button>')
      .join('');

    const { agg, pairs, focused } = getActiveTarget();
    const sessionOpts = [
      { value: '__all__', label: t('controls.allSessionsOption', { count: pairs.length }) },
      ...pairs.map((p) => ({
        value: p.session.sessionId,
        label: t('controls.sessionOption', {
          workspace: baseName(p.session.primaryWorkspaceHostDir) || p.session.sessionId,
          id: p.session.sessionId.slice(0, 8),
        }),
      })),
    ];
    const effectiveSessionVal =
      selectedSessionId === '__all__' || !focused ? '__all__' : focused.session.sessionId;
    renderDropdownMenu(
      document.getElementById('sessionMenu'),
      document.getElementById('sessionTriggerLabel'),
      sessionOpts,
      effectiveSessionVal,
    );

    const dot = document.getElementById('statusDot');
    const stateBadge = document.getElementById('stateBadge');
    const ribbon = document.getElementById('liveRibbon');

    if (!agg || agg.instances.length === 0) {
      dot.className = 'status-dot';
      stateBadge.className = 'badge';
      stateBadge.textContent = t('state.offline');
      ribbon.className = 'ribbon';
      ribbon.innerHTML = '<div class="ribbon-title">' + esc(t('empty.title')) + '</div><div class="ribbon-preview">' + esc(t('empty.body')) + '</div>';
      document.getElementById('topologyBody').innerHTML = '<div class="empty-state"><p>' + esc(t('empty.body')) + '</p></div>';
      document.getElementById('occupancyBody').innerHTML = '';
      document.getElementById('processesBody').innerHTML = '';
      document.getElementById('processesCount').textContent = '0';
      document.getElementById('activityFeed').innerHTML = '<div class="empty-state"><p>' + esc(t('feed.empty')) + '</p></div>';
      document.getElementById('footerStats').textContent = '';
      document.getElementById('footerUpdated').textContent = '';
      return;
    }

    const activeSessions = focused ? [focused.session] : pairs.map((p) => p.session);
    const allInFlight = activeSessions.flatMap((s) => s.inFlight || []);
    const awaiting = activeSessions.find((s) => s.awaitingApproval)?.awaitingApproval || null;
    const effectiveState = awaiting ? 'awaiting-approval' : allInFlight.length > 0 ? 'running' : 'idle';

    dot.className = 'status-dot ' + effectiveState;
    stateBadge.className = 'badge ' + (effectiveState === 'running' ? 'info' : effectiveState === 'awaiting-approval' ? 'warn' : 'ok');
    stateBadge.textContent =
      effectiveState === 'running' ? t('state.running') :
      effectiveState === 'awaiting-approval' ? t('state.awaitingApproval') : t('state.idle');

    // Live Execution Ribbon
    ribbon.className = 'ribbon ' + effectiveState;
    if (allInFlight.length === 0 && !awaiting) {
      ribbon.innerHTML = '<div class="ribbon-title">' + esc(t('ribbon.idle')) + '</div>';
    } else {
      const latest = allInFlight[0];
      const elapsed = latest ? fmtDuration(Date.now() - latest.startedAt) : '0ms';
      const rt = latest ? (latest.runtime ? latest.tool + ':' + latest.runtime : latest.tool) : '—';
      const titleText = allInFlight.length > 1
        ? t('ribbon.runningMultiple', { count: allInFlight.length, runtime: rt, elapsed })
        : t('ribbon.runningSingle', { runtime: rt, elapsed });
      const badges = [];
      if (latest && latest.escalatedFrom) {
        badges.push('<span class="badge info">' + esc(t('ribbon.escalatedBadge', { from: latest.escalatedFrom })) + '</span>');
      }
      if (latest && latest.atomic) {
        badges.push('<span class="badge">' + esc(t('ribbon.atomicBadge')) + '</span>');
      }
      const waitHtml = awaiting
        ? '<div class="ribbon-wait">' + esc(t(awaiting.kind === 'mount' ? 'ribbon.awaitingMount' : 'ribbon.awaitingNetwork', { target: awaiting.target })) + '</div>'
        : '';
      ribbon.innerHTML =
        '<div class="ribbon-head"><div class="ribbon-title mono">' + esc(titleText) + '</div><div>' + badges.join(' ') + '</div></div>' +
        (latest && latest.summary ? '<div class="ribbon-preview mono">' + esc(latest.summary) + '</div>' : '') +
        waitHtml;
    }

    // Topology & Policy Panel
    const primaryInst = focused ? focused.instance : agg.instances[0];
    const primarySess = focused ? focused.session : pairs[0]?.session || null;
    document.getElementById('workspaceTag').textContent = primarySess ? baseName(primarySess.primaryWorkspaceHostDir) : '';

    if (primarySess) {
      const osText = !primarySess.osSandbox.enabled
        ? t('topology.osOff')
        : !primarySess.osSandbox.available
          ? t('topology.osUnavailable')
          : primarySess.osSandbox.booted
            ? t('topology.osBooted', { backend: primarySess.osSandbox.backend })
            : t('topology.osStandby', { backend: primarySess.osSandbox.backend });
      const osClass = primarySess.osSandbox.booted ? 'info' : primarySess.osSandbox.available ? 'ok' : '';
      const syncClass = primarySess.workspaceSync === 'staged-cow' ? 'warn' : 'ok';
      const netGrants = primarySess.grantedNetworkDomains?.length || 0;
      const netText = netGrants > 0
        ? t('topology.networkGrants', { mode: primarySess.networkMode, count: netGrants })
        : primarySess.networkMode;
      const netClass = primarySess.networkMode === 'deny' ? 'err' : primarySess.networkMode === 'ask' || primarySess.networkMode === 'bypass' ? 'warn' : 'ok';
      const fedList = primaryInst.federatedServers || [];
      const fedConn = fedList.filter((f) => f.status === 'connected').length;
      const fedTools = fedList.reduce((acc, f) => acc + (f.toolCount || 0), 0);
      const fedText = fedList.length === 0
        ? t('topology.federatedNone')
        : t('topology.federatedSummary', { connected: fedConn, total: fedList.length, tools: fedTools });
      const tbText = primarySess.toolboxes.length > 0 ? primarySess.toolboxes.join(', ') : t('topology.toolboxesNone');

      document.getElementById('topologyBody').innerHTML = [
        [t('topology.coreSandbox'), '<span class="mono">' + esc(t('topology.coreEngines')) + '</span>'],
        [t('topology.osSandbox'), '<span class="badge ' + osClass + ' mono">' + esc(osText) + '</span>'],
        [t('topology.syncMode'), '<span class="badge ' + syncClass + ' mono">' + esc(primarySess.workspaceSync) + '</span>'],
        [t('topology.networkMode'), '<span class="badge ' + netClass + ' mono">' + esc(netText) + '</span>'],
        [t('topology.federatedMcp'), '<span class="mono">' + esc(fedText) + '</span>'],
        [t('topology.toolboxes'), '<span class="mono">' + esc(tbText) + '</span>'],
      ].map(([k, v]) => '<div class="kv-row"><span class="kv-label">' + esc(k) + '</span><span class="kv-val">' + v + '</span></div>').join('');
    } else {
      document.getElementById('topologyBody').innerHTML = '<div class="empty-state"><p>' + esc(t('processes.noSessions')) + '</p></div>';
    }

    // Occupancy Panel
    const proc = primaryInst.process;
    const rssTotal = focused ? proc.rssBytes : agg.totalRssBytes;
    const occ = primarySess ? primarySess.occupancy : null;
    const dirtyHtml = occ
      ? (occ.overlayDirty.total === 0
          ? '<span class="badge ok">' + esc(t('occupancy.overlayClean')) + '</span>'
          : '<span class="badge warn mono">' + esc(t('occupancy.overlayCounts', occ.overlayDirty)) + '</span>')
      : '—';
    const tmpPct = occ && occ.tmp.maxBytes > 0 ? Math.min(100, Math.round((occ.tmp.usedBytes / occ.tmp.maxBytes) * 100)) : 0;
    const tmpBarClass = tmpPct >= 85 ? 'err' : tmpPct >= 60 ? 'warn' : '';

    const tmpBytesText = occ
      ? t('occupancy.tmpBytes', { used: fmtBytes(occ.tmp.usedBytes), max: fmtBytes(occ.tmp.maxBytes) })
      : '—';
    const tmpNodesText = occ
      ? t('occupancy.tmpNodes', { nodes: occ.tmp.usedNodes, maxNodes: occ.tmp.maxNodes })
      : '';

    document.getElementById('occupancyBody').innerHTML =
      '<div class="metric-band">' +
        '<div class="metric-head">' +
          '<span class="metric-label">' + esc(t('occupancy.processMem')) + '</span>' +
          '<span class="metric-chip mono">' + esc(t('occupancy.cpu', { value: proc.cpuPercent.toFixed(1) })) + '</span>' +
        '</div>' +
        '<div class="metric-inline">' +
          '<span class="metric-value mono">' + esc(fmtBytes(rssTotal)) + '</span>' +
          '<div class="metric-chips mono">' +
            '<span class="metric-chip">' + esc(t('occupancy.heap', { value: fmtBytes(proc.heapUsedBytes) })) + '</span>' +
            '<span class="metric-chip">' + esc(t('occupancy.buffers', { value: fmtBytes(proc.arrayBuffersBytes) })) + '</span>' +
          '</div>' +
        '</div>' +
      '</div>' +
      '<div class="metrics-row">' +
        '<div class="metric-cell">' +
          '<div class="metric-label">' + esc(t('occupancy.overlayDirty')) + '</div>' +
          '<div class="metric-value">' + dirtyHtml + '</div>' +
        '</div>' +
        '<div class="metric-cell">' +
          '<div class="metric-label">' + esc(t('occupancy.snapshots')) + '</div>' +
          '<div class="metric-value mono">' + (occ ? esc(occ.snapshotCount) : '0') + '</div>' +
        '</div>' +
        '<div class="metric-cell">' +
          '<div class="metric-label">' + esc(t('occupancy.mounts')) + '</div>' +
          '<div class="metric-value mono">' + (occ ? esc(occ.mountCount) : '0') + '</div>' +
          (occ && occ.shadowAliasCount > 0 ? '<div class="metric-sub mono">' + esc(t('occupancy.aliasesSub', { count: occ.shadowAliasCount })) + '</div>' : '') +
        '</div>' +
      '</div>' +
      '<div class="metric-band">' +
        '<div class="metric-head">' +
          '<span class="metric-label">' + esc(t('occupancy.tmpQuota')) + '</span>' +
          '<span class="metric-chip mono">' + esc(tmpBytesText) + '</span>' +
        '</div>' +
        '<div class="bar-track"><div class="bar-fill ' + tmpBarClass + '" style="width:' + tmpPct + '%"></div></div>' +
        (tmpNodesText ? '<div class="metric-sub mono" style="margin-top:4px">' + esc(tmpNodesText) + '</div>' : '') +
      '</div>';

    // Processes Panel
    document.getElementById('processesCount').textContent = String(agg.instances.length);
    document.getElementById('processesBody').innerHTML = agg.instances.map((inst) => {
      const isLocal = agg.localPid !== undefined && inst.pid === agg.localPid;
      return '<div class="proc-row">' +
        '<div class="proc-head">' +
          '<span class="mono" style="font-weight:600">' + esc(t('processes.pid', { pid: inst.pid })) + '</span>' +
          '<span class="badge ' + (isLocal ? 'info' : '') + '">' + esc(t(isLocal ? 'processes.localTag' : 'processes.remoteTag')) + '</span>' +
        '</div>' +
        '<div class="metric-sub mono">' + esc(t('processes.meta', { sessions: inst.sessions.length, rss: fmtBytes(inst.process.rssBytes), uptime: fmtDuration(inst.process.uptimeMs) })) + '</div>' +
      '</div>';
    }).join('');

    // Activity & Audit Feed
    const targetInstances = focused ? [focused.instance] : agg.instances;
    const filterSid = focused ? focused.session.sessionId : null;
    const items = [];

    for (const call of allInFlight) {
      if (activeFilter === 'ptc' || activeFilter === 'denied') continue;
      items.push({
        ts: call.startedAt,
        kind: 'inflight',
        badge: '<span class="badge info">' + esc(t('feed.inFlightBadge')) + '</span>',
        tag: call.runtime ? call.tool + ':' + call.runtime : call.tool,
        summary: call.summary,
        meta: [fmtDuration(Date.now() - call.startedAt), call.escalatedFrom ? t('ribbon.escalatedBadge', { from: call.escalatedFrom }) : ''].filter(Boolean),
      });
    }

    for (const inst of targetInstances) {
      for (const rec of inst.recentCalls || []) {
        if (filterSid && rec.sessionId !== filterSid) continue;
        if (activeFilter === 'ptc' && rec.tool !== 'ptc') continue;
        if (activeFilter === 'denied' && (!rec.blockedDomains || rec.blockedDomains.length === 0) && rec.ok) continue;
        const meta = [fmtDuration(rec.durationMs)];
        if (rec.escalatedFrom) meta.push(t('ribbon.escalatedBadge', { from: rec.escalatedFrom }));
        if (rec.rolledBack) meta.push(t('feed.rolledBack'));
        if (rec.stdoutTruncated || rec.stderrTruncated) meta.push(t('feed.truncated'));
        if (rec.syncDiff && (rec.syncDiff.added || rec.syncDiff.modified || rec.syncDiff.deleted)) {
          meta.push(t('feed.syncDiff', rec.syncDiff));
        }
        if (rec.blockedDomains && rec.blockedDomains.length > 0) {
          meta.push(t('feed.blocked', { domains: rec.blockedDomains.join(', ') }));
        }
        items.push({
          ts: rec.endedAt,
          kind: 'call',
          badge: rec.ok
            ? '<span class="badge ok">' + esc(t('feed.okBadge')) + '</span>'
            : '<span class="badge err">' + esc(t('feed.errBadge', { code: rec.exitCode })) + '</span>',
          tag: rec.runtime ? rec.tool + ':' + rec.runtime : rec.tool,
          summary: rec.summary,
          meta,
        });
      }

      if (activeFilter !== 'calls') {
        for (const ev of inst.recentAudit || []) {
          if (filterSid && ev.sessionId !== filterSid) continue;
          const isPtc = ev.kind === 'ptc.call';
          const isDenied = ev.kind === 'fs.denied' || ev.kind === 'fs.quota' || ev.kind === 'mount.denied';
          if (activeFilter === 'ptc' && !isPtc) continue;
          if (activeFilter === 'denied' && !isDenied) continue;
          items.push({
            ts: ev.ts,
            kind: 'audit',
            badge: isDenied
              ? '<span class="badge err">' + esc(ev.kind) + '</span>'
              : isPtc
                ? '<span class="badge info">' + esc(ev.kind) + '</span>'
                : '<span class="badge">' + esc(ev.kind) + '</span>',
            tag: ev.target,
            summary: ev.detail || '',
            meta: ev.durationMs !== undefined ? [fmtDuration(ev.durationMs)] : [],
          });
        }
      }
    }

    items.sort((a, b) => {
      if (a.kind === 'inflight' && b.kind !== 'inflight') return -1;
      if (b.kind === 'inflight' && a.kind !== 'inflight') return 1;
      return b.ts - a.ts;
    });
    const trimmed = items.slice(0, 60);

    document.getElementById('activityFeed').innerHTML = trimmed.length === 0
      ? '<div class="empty-state"><p>' + esc(t('feed.empty')) + '</p></div>'
      : trimmed.map((it) =>
          '<div class="feed-item">' +
            '<div class="feed-top">' +
              '<div class="feed-tags">' + it.badge + '<span class="mono" style="font-size:12px;font-weight:600">' + esc(it.tag) + '</span></div>' +
              '<span class="feed-time mono">' + esc(fmtClock(it.ts)) + '</span>' +
            '</div>' +
            (it.summary ? '<div class="feed-summary mono">' + esc(it.summary) + '</div>' : '') +
            (it.meta.length > 0 ? '<div class="feed-meta mono">' + it.meta.map((m) => '<span>' + esc(m) + '</span>').join('') + '</div>' : '') +
          '</div>'
        ).join('');

    // Footer
    const totals = activeSessions.reduce((acc, s) => ({
      calls: acc.calls + s.counters.totalCalls,
      errors: acc.errors + s.counters.errorCalls,
      ptc: acc.ptc + s.counters.ptcSubCalls,
      denials: acc.denials + s.counters.policyDenials,
    }), { calls: 0, errors: 0, ptc: 0, denials: 0 });
    document.getElementById('footerStats').textContent = t('footer.stats', totals);
    const intervalLabel = currentPollIntervalMs() + 'ms';
    document.getElementById('footerUpdated').textContent = paused
      ? t('footer.paused', { time: fmtClock(agg.generatedAt) })
      : t('footer.updated', { time: fmtClock(agg.generatedAt), interval: intervalLabel });
  }

  // Event bindings
  function wireDropdown(dropdownId, triggerId, menuId, onSelect) {
    const dd = document.getElementById(dropdownId);
    const trig = document.getElementById(triggerId);
    const menu = document.getElementById(menuId);
    trig.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = !dd.classList.contains('open');
      closeAllDropdowns();
      if (willOpen) {
        dd.classList.add('open');
        trig.setAttribute('aria-expanded', 'true');
      }
    });
    menu.addEventListener('click', (e) => {
      const opt = e.target.closest('.dropdown-option');
      if (!opt) return;
      const val = opt.getAttribute('data-value');
      closeAllDropdowns();
      if (val !== null) onSelect(val);
    });
    dd.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeAllDropdowns();
        trig.focus();
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!dd.classList.contains('open')) {
          closeAllDropdowns();
          dd.classList.add('open');
          trig.setAttribute('aria-expanded', 'true');
        }
        const items = Array.from(menu.querySelectorAll('.dropdown-option'));
        if (items.length === 0) return;
        const idx = items.indexOf(document.activeElement);
        const nextIdx = idx < 0 ? 0 : (idx + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length;
        items[nextIdx].focus();
      }
    });
  }

  document.addEventListener('click', () => closeAllDropdowns());

  wireDropdown('sessionDropdown', 'sessionTrigger', 'sessionMenu', (val) => {
    selectedSessionId = val;
    render();
    void pollOnce();
  });

  wireDropdown('localeDropdown', 'localeTrigger', 'localeMenu', (val) => {
    window.__nkUserPickedLocale = true;
    currentLocale = val;
    syncLocaleSelect();
    render();
  });

  document.getElementById('pauseBtn').addEventListener('click', () => {
    paused = !paused;
    render();
    if (paused) {
      if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
    } else {
      void pollOnce();
    }
  });

  document.getElementById('refreshBtn').addEventListener('click', () => {
    void pollOnce();
  });

  document.getElementById('copyBtn').addEventListener('click', async () => {
    if (!latestData) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(latestData, null, 2));
      const btn = document.getElementById('copyBtn');
      btn.textContent = t('controls.copied');
      setTimeout(() => { btn.textContent = t('controls.copyDiagnostics'); }, 1200);
    } catch {
      // Clipboard may be restricted in isolated iframe
    }
  });

  document.getElementById('filterBar').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-filter]');
    if (!btn) return;
    activeFilter = btn.getAttribute('data-filter') || 'all';
    render();
  });

  // Draggable split-pane layout controller (left/right width + top/bottom section heights)
  (function initResizableLayout() {
    const WIDE_BREAKPOINT = 780;
    const MIN_LEFT_W = 240;
    const MIN_RIGHT_W = 280;
    const MIN_PANEL_H = 84;
    const MAX_NARROW_H = 900;
    const DEFAULT_LEFT_PCT = 37;
    const DEFAULT_GROWS = [1.15, 1.25, 0.75];

    const rootStyle = document.documentElement.style;
    const gridEl = document.getElementById('contentGrid');
    const leftColEl = document.getElementById('leftCol');
    const p1 = document.getElementById('topologyPanel');
    const p2 = document.getElementById('occupancyPanel');
    const p3 = document.getElementById('processesPanel');
    const pAct = document.getElementById('activityPanel');
    const colSplitter = document.getElementById('colSplitter');
    const split1 = document.getElementById('splitLeft1');
    const split2 = document.getElementById('splitLeft2');
    const actBottomSplitter = document.getElementById('activityBottomSplitter');

    let leftPct = DEFAULT_LEFT_PCT;
    let grows = [...DEFAULT_GROWS];
    let narrowHeights = {};

    function applyLayout() {
      const isWide = window.innerWidth >= WIDE_BREAKPOINT;
      if (isWide) {
        rootStyle.setProperty('--nk-left-w', leftPct.toFixed(2) + '%');
        rootStyle.setProperty('--nk-p1-grow', grows[0].toFixed(4));
        rootStyle.setProperty('--nk-p2-grow', grows[1].toFixed(4));
        rootStyle.setProperty('--nk-p3-grow', grows[2].toFixed(4));
        for (const el of [p1, p2, p3, pAct]) {
          el.style.height = '';
        }
      } else {
        for (const [id, el] of [['topologyPanel', p1], ['occupancyPanel', p2], ['processesPanel', p3], ['activityPanel', pAct]]) {
          el.style.height = narrowHeights[id] ? narrowHeights[id] + 'px' : '';
        }
      }
    }

    function resetWideCols() {
      leftPct = DEFAULT_LEFT_PCT;
      applyLayout();
    }

    function resetRowGroup(targetId) {
      if (window.innerWidth >= WIDE_BREAKPOINT) {
        grows = [...DEFAULT_GROWS];
      } else if (targetId) {
        delete narrowHeights[targetId];
      } else {
        narrowHeights = {};
      }
      applyLayout();
    }

    function bindSplitter(el, opts) {
      let dragging = false;
      let startX = 0;
      let startY = 0;
      let startState = null;

      el.addEventListener('dblclick', () => {
        if (opts.kind === 'col' && window.innerWidth >= WIDE_BREAKPOINT) {
          resetWideCols();
        } else {
          resetRowGroup(opts.narrowTargetId);
        }
      });

      el.addEventListener('keydown', (e) => {
        const isWide = window.innerWidth >= WIDE_BREAKPOINT;
        const step = e.shiftKey ? 40 : 16;
        if (opts.kind === 'col' && isWide) {
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            e.preventDefault();
            const totalW = gridEl.getBoundingClientRect().width || 800;
            const curPx = (leftPct / 100) * totalW;
            const nextPx = Math.max(MIN_LEFT_W, Math.min(totalW - MIN_RIGHT_W, curPx + (e.key === 'ArrowRight' ? step : -step)));
            leftPct = (nextPx / totalW) * 100;
            applyLayout();
          } else if (e.key === 'Enter' || e.key === 'Home') {
            e.preventDefault();
            resetWideCols();
          }
          return;
        }
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          const dy = e.key === 'ArrowDown' ? step : -step;
          if (isWide && opts.pairIndex !== undefined) {
            adjustWideRows(opts.pairIndex, dy);
          } else if (opts.narrowTarget) {
            const curH = opts.narrowTarget.getBoundingClientRect().height;
            narrowHeights[opts.narrowTargetId] = Math.max(MIN_PANEL_H, Math.min(MAX_NARROW_H, Math.round(curH + dy)));
            applyLayout();
          }
        } else if (e.key === 'Enter' || e.key === 'Home') {
          e.preventDefault();
          resetRowGroup(opts.narrowTargetId);
        }
      });

      function adjustWideRows(pairIndex, dy) {
        const panels = [p1, p2, p3];
        const heights = panels.map((p) => p.getBoundingClientRect().height);
        const a = pairIndex;
        const b = pairIndex + 1;
        const combined = heights[a] + heights[b];
        if (combined <= MIN_PANEL_H * 2) return;
        const nextA = Math.max(MIN_PANEL_H, Math.min(combined - MIN_PANEL_H, heights[a] + dy));
        const nextB = combined - nextA;
        heights[a] = nextA;
        heights[b] = nextB;
        const total = heights[0] + heights[1] + heights[2];
        if (total > 0) {
          grows = heights.map((h) => (h / total) * 3.15);
          applyLayout();
        }
      }

      el.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const isWide = window.innerWidth >= WIDE_BREAKPOINT;
        dragging = true;
        startX = e.clientX;
        startY = e.clientY;
        el.classList.add('dragging');
        const isColDrag = opts.kind === 'col' && isWide;
        document.body.classList.add(isColDrag ? 'nk-resizing-col' : 'nk-resizing-row');
        try { el.setPointerCapture(e.pointerId); } catch {}

        if (isColDrag) {
          startState = {
            mode: 'col',
            totalW: gridEl.getBoundingClientRect().width || 800,
            startLeftW: leftColEl.getBoundingClientRect().width,
          };
        } else if (isWide && opts.pairIndex !== undefined) {
          startState = {
            mode: 'wide-row',
            heights: [
              p1.getBoundingClientRect().height,
              p2.getBoundingClientRect().height,
              p3.getBoundingClientRect().height,
            ],
          };
        } else if (opts.narrowTarget) {
          startState = {
            mode: 'narrow-row',
            startH: opts.narrowTarget.getBoundingClientRect().height,
          };
        } else {
          startState = null;
        }
      });

      el.addEventListener('pointermove', (e) => {
        if (!dragging || !startState) return;
        if (startState.mode === 'col') {
          const dx = e.clientX - startX;
          const nextPx = Math.max(MIN_LEFT_W, Math.min(startState.totalW - MIN_RIGHT_W, startState.startLeftW + dx));
          leftPct = (nextPx / startState.totalW) * 100;
          applyLayout();
        } else if (startState.mode === 'wide-row') {
          const dy = e.clientY - startY;
          const a = opts.pairIndex;
          const b = opts.pairIndex + 1;
          const h = [...startState.heights];
          const combined = h[a] + h[b];
          if (combined <= MIN_PANEL_H * 2) return;
          const nextA = Math.max(MIN_PANEL_H, Math.min(combined - MIN_PANEL_H, h[a] + dy));
          h[a] = nextA;
          h[b] = combined - nextA;
          const total = h[0] + h[1] + h[2];
          if (total > 0) {
            grows = h.map((val) => (val / total) * 3.15);
            applyLayout();
          }
        } else if (startState.mode === 'narrow-row') {
          const dy = e.clientY - startY;
          narrowHeights[opts.narrowTargetId] = Math.max(MIN_PANEL_H, Math.min(MAX_NARROW_H, Math.round(startState.startH + dy)));
          applyLayout();
        }
      });

      const endDrag = (e) => {
        if (!dragging) return;
        dragging = false;
        startState = null;
        el.classList.remove('dragging');
        document.body.classList.remove('nk-resizing-col', 'nk-resizing-row');
        try { el.releasePointerCapture(e.pointerId); } catch {}
      };
      el.addEventListener('pointerup', endDrag);
      el.addEventListener('pointercancel', endDrag);
    }

    bindSplitter(colSplitter, { kind: 'col', narrowTarget: p3, narrowTargetId: 'processesPanel' });
    bindSplitter(split1, { kind: 'row', pairIndex: 0, narrowTarget: p1, narrowTargetId: 'topologyPanel' });
    bindSplitter(split2, { kind: 'row', pairIndex: 1, narrowTarget: p2, narrowTargetId: 'occupancyPanel' });
    bindSplitter(actBottomSplitter, { kind: 'row', narrowTarget: pAct, narrowTargetId: 'activityPanel' });

    window.addEventListener('resize', () => {
      applyLayout();
      render();
    });
    applyLayout();
  })();

  // Smooth elapsed-time ticker while any call is in-flight
  setInterval(() => {
    const agg = latestData && (latestData.telemetry || latestData);
    if (agg && agg.activeCallsCount > 0 && !document.hidden) {
      render();
    }
  }, 250);

  syncLocaleSelect();
  render();

  // MCP Apps handshake
  sendRpc('ui/initialize', {
    appInfo: { name: 'nanoneko-sandbox-monitor', version: SERVER_VERSION },
    appCapabilities: {},
    protocolVersion: '2026-01-26',
  })
    .then((initRes) => {
      if (initRes && initRes.hostContext) {
        applyHostContext(initRes.hostContext);
      }
      sendNotify('ui/notifications/initialized', {});
      void pollOnce();
    })
    .catch(() => {
      // Standalone preview without MCP Apps host
    });
})();
</script>
</body>
</html>
`;
}
