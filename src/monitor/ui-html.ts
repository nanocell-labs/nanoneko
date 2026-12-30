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
 * App MCP Apps (`aux_pane` and `global` entrypoints): the 4-tab **Sandbox Console**
 * (`Monitor` [unmodified read-only Sandbox Monitor], `MCP Servers`, `ToolPacks`, `Settings`).
 */
export function renderMonitorHtml(
  opts: {
    readonly serverVersion?: string;
    readonly i18n?: MonitorLocalizationService;
  } = {},
): string {
  const version = opts.serverVersion ?? '0.3.0';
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
<title>Nanoneko Sandbox Console</title>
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
    --nk-font-heading: var(--font-heading-sm-size, 15px);
    --nk-font-base: var(--font-text-md-size, 14px);
    --nk-font-sm: var(--font-text-sm-size, 13px);
    --nk-font-xs: var(--font-text-xs-size, 12px);
    --nk-font-2xs: 11.5px;
    --nk-line-base: var(--font-text-md-line-height, 1.5);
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
    font-size: var(--nk-font-base);
    line-height: var(--nk-line-base);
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
    flex-shrink: 0;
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
    font-size: var(--nk-font-heading);
    font-weight: 600;
    letter-spacing: -0.01em;
    white-space: nowrap;
  }
  .badge {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 7px;
    border-radius: 4px;
    font-size: var(--nk-font-xs);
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
  .monitor-only { display: inline-flex; align-items: center; gap: 5px; flex-wrap: wrap; }
  .hidden { display: none !important; }

  select, button, input, textarea {
    font: inherit;
    font-size: var(--nk-font-sm);
    color: var(--nk-text);
    background: var(--nk-surface);
    border: 1px solid var(--nk-border);
    border-radius: 5px;
    padding: 5px 9px;
    line-height: 1.4;
  }
  select option {
    background: var(--nk-surface);
    color: var(--nk-text);
  }
  button {
    font-size: var(--nk-font-sm);
    padding: 4px 9px;
    cursor: pointer;
  }
  select {
    font-size: var(--nk-font-sm);
    padding: 4px 9px;
    cursor: pointer;
  }
  select:hover, button:hover:not(:disabled) {
    background: var(--nk-surface-alt);
  }
  button:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }
  button.btn-primary {
    background: var(--nk-info);
    border-color: var(--nk-info);
    color: #ffffff;
    font-weight: 500;
  }
  button.btn-primary:hover:not(:disabled) {
    filter: brightness(1.08);
    background: var(--nk-info);
  }
  button.btn-danger {
    color: var(--nk-err);
    border-color: var(--nk-border);
  }
  button.btn-danger:hover:not(:disabled) {
    background: var(--nk-err-bg);
    border-color: var(--nk-err);
  }
  select:focus-visible, button:focus-visible, input:focus-visible, textarea:focus-visible {
    outline: 2px solid var(--nk-info);
    outline-offset: 1px;
  }

  /* Lightweight Sandbox Console 4-tab bar */
  .console-tabs {
    display: flex;
    align-items: center;
    gap: 4px;
    border-bottom: 1px solid var(--nk-border);
    padding-bottom: 6px;
    flex-shrink: 0;
    overflow-x: auto;
  }
  .console-tab {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 5px 11px;
    border-radius: 5px;
    border: 1px solid transparent;
    background: transparent;
    color: var(--nk-muted);
    font-size: var(--nk-font-sm);
    font-weight: 500;
    white-space: nowrap;
  }
  .console-tab:hover {
    color: var(--nk-text);
    background: var(--nk-surface-alt);
  }
  .console-tab.active {
    background: var(--nk-surface);
    border-color: var(--nk-border);
    color: var(--nk-text);
    font-weight: 600;
  }
  .tab-count {
    font-size: var(--nk-font-2xs);
    padding: 0 6px;
    border-radius: 99px;
    background: var(--nk-surface-alt);
    color: var(--nk-muted);
  }
  .console-tab.active .tab-count {
    background: var(--nk-info-bg);
    color: var(--nk-info);
  }

  .tab-view {
    display: none;
    flex-direction: column;
    flex: 1;
    min-height: 0;
    gap: 8px;
  }
  .tab-view.active {
    display: flex;
  }

  /* Custom theme-matched dropdowns (avoids native Windows white select popups) */
  .dropdown {
    position: relative;
    display: inline-flex;
  }
  .dropdown-block {
    display: flex;
    width: 100%;
  }
  .dropdown-trigger {
    display: inline-flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    max-width: 210px;
  }
  .dropdown-block > .dropdown-trigger {
    width: 100%;
    max-width: none;
    padding: 5px 9px;
  }
  .dropdown-label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .dropdown-caret {
    width: 12px;
    height: 12px;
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
    position: fixed;
    min-width: 120px;
    width: max-content;
    max-width: 320px;
    max-height: 260px;
    overflow-y: auto;
    padding: 4px;
    border-radius: var(--nk-radius);
    border: 1px solid var(--nk-border);
    background: var(--nk-surface);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.32);
    z-index: 1000;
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
    padding: 6px 9px;
    border: 1px solid transparent;
    border-radius: 4px;
    background: transparent;
    color: var(--nk-text);
    font-size: var(--nk-font-sm);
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
    font-size: var(--nk-font-xs);
    flex-shrink: 0;
    opacity: 0;
  }
  .dropdown-option.selected .dropdown-check {
    opacity: 1;
  }

  /* Subtle host-matched scrollbars */
  .panel-scroll, .feed, .dropdown-menu, .mgmt-scroll {
    scrollbar-width: thin;
    scrollbar-color: var(--nk-border) transparent;
  }
  .panel-scroll::-webkit-scrollbar,
  .feed::-webkit-scrollbar,
  .dropdown-menu::-webkit-scrollbar,
  .mgmt-scroll::-webkit-scrollbar {
    width: 7px;
    height: 7px;
  }
  .panel-scroll::-webkit-scrollbar-track,
  .feed::-webkit-scrollbar-track,
  .dropdown-menu::-webkit-scrollbar-track,
  .mgmt-scroll::-webkit-scrollbar-track {
    background: transparent;
  }
  .panel-scroll::-webkit-scrollbar-thumb,
  .feed::-webkit-scrollbar-thumb,
  .dropdown-menu::-webkit-scrollbar-thumb,
  .mgmt-scroll::-webkit-scrollbar-thumb {
    background: var(--nk-border);
    border-radius: 99px;
  }
  .panel-scroll::-webkit-scrollbar-thumb:hover,
  .feed::-webkit-scrollbar-thumb:hover,
  .dropdown-menu::-webkit-scrollbar-thumb:hover,
  .mgmt-scroll::-webkit-scrollbar-thumb:hover {
    background: var(--nk-muted);
  }

  /* ===== UNMODIFIED MONITOR VIEW STYLES ===== */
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
    font-size: var(--nk-font-base);
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .ribbon-preview {
    font-size: var(--nk-font-sm);
    color: var(--nk-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .ribbon-wait {
    font-size: var(--nk-font-sm);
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
  .col-left { width: 100%; }
  .col-right { width: 100%; flex: 1; }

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
  .splitter-row { height: 10px; width: 100%; cursor: row-resize; }
  .splitter-row::before { width: 36px; height: 3px; }
  .splitter-col { height: 10px; width: 100%; cursor: row-resize; }
  .splitter-col::before { width: 36px; height: 3px; }

  @media (min-width: 780px) {
    .grid { flex-direction: row; align-items: stretch; }
    .col-left {
      width: var(--nk-left-w, 37%);
      min-width: 240px;
      max-width: calc(100% - 280px);
      height: 100%;
      flex-shrink: 0;
    }
    .col-right { flex: 1; min-width: 260px; height: 100%; }
    .splitter-col { width: 10px; height: 100%; cursor: col-resize; }
    .splitter-col::before { width: 3px; height: 36px; }
    #activityBottomSplitter { display: none; }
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
    font-size: var(--nk-font-sm);
    flex-shrink: 0;
  }
  .panel-scroll { flex: 1; min-height: 0; overflow-y: auto; }
  #activityPanel { height: 320px; }
  @media (min-width: 780px) {
    #topologyPanel { flex: var(--nk-p1-grow, 1.32) 1 0%; }
    #occupancyPanel { flex: var(--nk-p2-grow, 1.25) 1 0%; }
    #processesPanel { flex: var(--nk-p3-grow, 0.58) 1 0%; }
    #activityPanel { flex: 1 1 0%; height: 100%; }
  }

  .kv-list { display: flex; flex-direction: column; }
  .kv-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 10px;
    border-bottom: 1px solid var(--nk-border);
  }
  .kv-row:last-child { border-bottom: none; }
  .kv-label { color: var(--nk-muted); font-size: var(--nk-font-sm); white-space: nowrap; }
  .kv-val { font-size: var(--nk-font-sm); text-align: right; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

  .metrics-stack { display: flex; flex-direction: column; }
  .metric-band { padding: 8px 10px; border-bottom: 1px solid var(--nk-border); min-width: 0; }
  .metric-band:last-child { border-bottom: none; }
  .metric-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
  .metric-inline { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 4px 12px; margin-top: 2px; }
  .metric-chips { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; }
  .metric-chip { font-size: var(--nk-font-xs); color: var(--nk-muted); white-space: nowrap; }
  .metrics-row { display: grid; grid-template-columns: repeat(auto-fit, minmax(100px, 1fr)); border-bottom: 1px solid var(--nk-border); }
  .metric-cell { padding: 8px 10px; border-right: 1px solid var(--nk-border); min-width: 0; }
  .metric-cell:last-child { border-right: none; }
  .metric-label { font-size: var(--nk-font-xs); color: var(--nk-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .metric-value { font-size: 16px; font-weight: 600; margin-top: 2px; white-space: nowrap; }
  .metric-sub { font-size: var(--nk-font-xs); color: var(--nk-muted); margin-top: 2px; line-height: 1.35; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

  .bar-track { height: 5px; border-radius: 3px; background: var(--nk-surface-alt); border: 1px solid var(--nk-border); overflow: hidden; margin-top: 5px; }
  .bar-fill { height: 100%; background: var(--nk-info); transition: width 160ms linear; }
  .bar-fill.warn { background: var(--nk-warn); }
  .bar-fill.err { background: var(--nk-err); }

  .filters { display: inline-flex; gap: 4px; }
  .chip { padding: 2px 8px; font-size: var(--nk-font-xs); border-radius: 4px; background: transparent; border: 1px solid transparent; color: var(--nk-muted); }
  .chip.active { background: var(--nk-surface); border-color: var(--nk-border); color: var(--nk-text); font-weight: 600; }

  .feed { flex: 1; min-height: 0; overflow-y: auto; }
  .feed-item { padding: 7px 10px; border-bottom: 1px solid var(--nk-border); display: flex; flex-direction: column; gap: 3px; }
  .feed-item:last-child { border-bottom: none; }
  .feed-top { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
  .feed-tags { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; min-width: 0; }
  .feed-time { font-size: var(--nk-font-xs); color: var(--nk-muted); white-space: nowrap; }
  .feed-summary { font-size: var(--nk-font-sm); color: var(--nk-text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .feed-meta { display: flex; flex-wrap: wrap; gap: 4px 10px; font-size: var(--nk-font-xs); color: var(--nk-muted); }
  .feed-meta span + span::before { content: '·'; margin-right: 10px; opacity: 0.6; }

  .proc-row { padding: 7px 10px; border-bottom: 1px solid var(--nk-border); display: flex; flex-direction: column; gap: 4px; }
  .proc-row:last-child { border-bottom: none; }
  .proc-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; }

  .empty-state { padding: 20px 16px; text-align: center; color: var(--nk-muted); }
  .empty-state h3 { margin: 0 0 6px; font-size: var(--nk-font-heading); color: var(--nk-text); }
  .empty-state p { margin: 0; font-size: var(--nk-font-sm); }

  .footer {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding-top: 6px;
    border-top: 1px solid var(--nk-border);
    font-size: var(--nk-font-xs);
    color: var(--nk-muted);
    flex-shrink: 0;
  }

  /* ===== MANAGEMENT TABS STYLES (MCP SERVERS / TOOLPACKS / SETTINGS) ===== */
  .notice-bar {
    padding: 8px 11px;
    border-radius: var(--nk-radius);
    border: 1px solid var(--nk-border);
    background: var(--nk-info-bg);
    color: var(--nk-text);
    font-size: var(--nk-font-sm);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-shrink: 0;
  }
  .notice-bar.ok { background: var(--nk-ok-bg); border-color: var(--nk-ok); }
  .notice-bar.warn { background: var(--nk-warn-bg); border-color: var(--nk-warn); }
  .notice-bar.err { background: var(--nk-err-bg); border-color: var(--nk-err); }
  .notice-dismiss {
    border: none;
    background: transparent;
    padding: 0 4px;
    color: var(--nk-muted);
    font-size: 15px;
    line-height: 1;
  }

  .mgmt-scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding-right: 2px;
  }
  .mgmt-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-shrink: 0;
  }
  .mgmt-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  .mgmt-card {
    border: 1px solid var(--nk-border);
    border-radius: var(--nk-radius);
    background: var(--nk-surface);
    flex-shrink: 0;
  }
  .mgmt-card-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 11px;
    background: var(--nk-surface-alt);
    border-bottom: 1px solid var(--nk-border);
    border-radius: calc(var(--nk-radius) - 1px) calc(var(--nk-radius) - 1px) 0 0;
    font-weight: 600;
    font-size: var(--nk-font-sm);
  }
  .mgmt-list { display: flex; flex-direction: column; }
  .mgmt-item {
    padding: 10px 11px;
    border-bottom: 1px solid var(--nk-border);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .mgmt-item:last-child { border-bottom: none; }
  .mgmt-item-top {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .mgmt-item-title {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    font-weight: 600;
    font-size: var(--nk-font-base);
    min-width: 0;
  }
  .mgmt-item-sub {
    font-size: var(--nk-font-xs);
    color: var(--nk-muted);
    word-break: break-all;
  }
  .pill-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
  }
  .pill {
    padding: 2px 7px;
    border-radius: 4px;
    font-size: var(--nk-font-xs);
    background: var(--nk-surface-alt);
    border: 1px solid var(--nk-border);
    color: var(--nk-text);
  }
  .pill.wit {
    background: var(--nk-info-bg);
    border-color: transparent;
    color: var(--nk-info);
  }

  .form-panel {
    border: 1px solid var(--nk-info);
    border-radius: var(--nk-radius);
    background: var(--nk-surface);
    padding: 11px 13px;
    display: flex;
    flex-direction: column;
    gap: 9px;
    flex-shrink: 0;
  }
  .form-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
    gap: 9px;
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .field label {
    font-size: var(--nk-font-xs);
    color: var(--nk-muted);
    font-weight: 500;
  }
  .field input, .field textarea, .field select {
    width: 100%;
  }
  .field textarea {
    min-height: 56px;
    resize: vertical;
  }

  .setting-row {
    padding: 10px 11px;
    border-bottom: 1px solid var(--nk-border);
    display: grid;
    grid-template-columns: minmax(180px, 1fr) minmax(180px, 290px);
    gap: 12px;
    align-items: start;
  }
  @media (max-width: 620px) {
    .setting-row { grid-template-columns: 1fr; }
  }
  .setting-row:last-child { border-bottom: none; }
  .setting-meta { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
  .setting-label {
    font-weight: 500;
    font-size: var(--nk-font-base);
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  .setting-desc { font-size: var(--nk-font-xs); color: var(--nk-muted); }
  .setting-warn {
    margin-top: 4px;
    padding: 6px 9px;
    border-radius: 4px;
    background: var(--nk-warn-bg);
    color: var(--nk-warn);
    font-size: var(--nk-font-xs);
  }
  .setting-control {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 6px;
  }
  .setting-control input[type="text"],
  .setting-control input[type="number"],
  .setting-control select,
  .setting-control textarea {
    width: 100%;
  }
  .toggle-wrap {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    cursor: pointer;
    font-size: var(--nk-font-sm);
  }
  .toggle-wrap input[type="checkbox"] {
    width: 15px;
    height: 15px;
    accent-color: var(--nk-info);
    cursor: pointer;
  }
</style>
</head>
<body>
<div class="shell">
  <header class="topbar">
    <div class="brand">
      <span id="statusDot" class="status-dot"></span>
      <div class="title-wrap">
        <span class="title" id="appTitle">Sandbox Console</span>
        <span class="badge" id="readOnlyBadge">Read-only</span>
        <span class="badge" id="stateBadge">Idle</span>
      </div>
    </div>
    <div class="toolbar">
      <div id="monitorToolbarControls" class="monitor-only">
        <div class="dropdown" id="sessionDropdown">
          <button id="sessionTrigger" class="dropdown-trigger" type="button" aria-haspopup="listbox" aria-expanded="false">
            <span class="dropdown-label" id="sessionTriggerLabel"></span>
            <svg class="dropdown-caret" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M2.5 4.25L6 7.75L9.5 4.25" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
          </button>
          <div id="sessionMenu" class="dropdown-menu align-right-wide" role="listbox"></div>
        </div>
        <button id="pauseBtn" type="button">Pause</button>
        <button id="refreshBtn" type="button">Refresh</button>
        <button id="copyBtn" type="button">Copy JSON</button>
      </div>
      <div class="dropdown" id="localeDropdown">
        <button id="localeTrigger" class="dropdown-trigger" type="button" aria-haspopup="listbox" aria-expanded="false">
          <span class="dropdown-label" id="localeTriggerLabel"></span>
          <svg class="dropdown-caret" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M2.5 4.25L6 7.75L9.5 4.25" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </button>
        <div id="localeMenu" class="dropdown-menu align-right" role="listbox"></div>
      </div>
    </div>
  </header>

  <nav class="console-tabs" role="tablist" id="consoleTabs">
    <button type="button" role="tab" class="console-tab active" data-tab="monitor" aria-selected="true">
      <span id="tabLabelMonitor">Monitor</span>
    </button>
    <button type="button" role="tab" class="console-tab" data-tab="mcp" aria-selected="false">
      <span id="tabLabelMcp">MCP Servers</span>
      <span id="tabCountMcp" class="tab-count mono hidden">0</span>
    </button>
    <button type="button" role="tab" class="console-tab" data-tab="toolboxes" aria-selected="false">
      <span id="tabLabelToolboxes">ToolPacks</span>
      <span id="tabCountToolboxes" class="tab-count mono hidden">0</span>
    </button>
    <button type="button" role="tab" class="console-tab" data-tab="settings" aria-selected="false">
      <span id="tabLabelSettings">Settings</span>
    </button>
  </nav>

  <div id="consoleNotice" class="notice-bar hidden" role="status" aria-live="polite">
    <span id="consoleNoticeText"></span>
    <button type="button" class="notice-dismiss" id="consoleNoticeDismiss" aria-label="Dismiss">&times;</button>
  </div>

  <!-- TAB 1: UNMODIFIED READ-ONLY SANDBOX MONITOR -->
  <div id="tabMonitor" class="tab-view active" role="tabpanel">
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

  <!-- TAB 2: FEDERATED MCP SERVERS & HANDOFF -->
  <div id="tabMcp" class="tab-view" role="tabpanel">
    <div class="mgmt-bar">
      <span id="mcpPathMeta" class="mono" style="font-size:var(--nk-font-xs);color:var(--nk-muted);"></span>
      <div class="mgmt-actions">
        <button type="button" id="mcpAddToggleBtn" class="btn-primary"></button>
        <button type="button" id="mcpRefreshBtn"></button>
      </div>
    </div>
    <div id="mcpContent" class="mgmt-scroll"></div>
  </div>

  <!-- TAB 3: WASI 0.3 TOOLPACKS -->
  <div id="tabToolboxes" class="tab-view" role="tabpanel">
    <div class="mgmt-bar">
      <span id="tbStoreMeta" class="mono" style="font-size:var(--nk-font-xs);color:var(--nk-muted);"></span>
      <div class="mgmt-actions">
        <button type="button" id="tbCheckUpdatesBtn"></button>
        <button type="button" id="tbUpdateAllBtn"></button>
        <button type="button" id="tbInstallCustomToggleBtn" class="btn-primary"></button>
        <button type="button" id="tbRefreshBtn"></button>
      </div>
    </div>
    <div id="tbContent" class="mgmt-scroll"></div>
  </div>

  <!-- TAB 4: GLOBAL SETTINGS -->
  <div id="tabSettings" class="tab-view" role="tabpanel">
    <div class="mgmt-bar">
      <span id="settingsPathMeta" class="mono" style="font-size:var(--nk-font-xs);color:var(--nk-muted);"></span>
      <div class="mgmt-actions">
        <button type="button" id="settingsSaveBtn" class="btn-primary"></button>
        <button type="button" id="settingsResetBtn" class="btn-danger"></button>
        <button type="button" id="settingsRefreshBtn"></button>
      </div>
    </div>
    <div id="settingsContent" class="mgmt-scroll"></div>
  </div>
</div>

<script>
(() => {
  const CATALOGS = ${catalogsJson};
  const BASE_LOCALE = ${baseLocaleJson};
  const SERVER_VERSION = ${versionJson};

  const AVAILABLE_LOCALES = Object.keys(CATALOGS);
  let currentLocale = resolveLocale(${defaultLocaleJson}) || resolveLocale(navigator.language) || BASE_LOCALE;
  let activeTab = 'monitor';
  let selectedSessionId = '__auto__';
  let activeFilter = 'all';
  let paused = false;
  let latestData = null;
  let lastCallActivityMs = 0;
  let pollInFlight = false;
  let pollTimer = null;
  let nextRpcId = 1;
  const pendingRpcs = new Map();

  // Management tabs state
  let tabCounts = { mcp: null, toolboxes: null };
  let mcpState = null;
  let mcpFormOpen = false;
  let mcpEditingName = null;
  let mcpFormTransport = 'stdio';
  let mcpTestResults = {};
  let mcpBusy = false;

  let tbState = null;
  let tbUpdateChecks = {};
  let tbCustomFormOpen = false;
  let tbFilterOpenId = null;
  let tbBusy = false;

  let settingsState = null;
  let settingsDraft = {};
  let settingsBusy = false;

  function setMcpState(next) {
    mcpState = next;
    if (mcpState) {
      tabCounts.mcp = (mcpState.configuredServers?.length || 0) + (mcpState.adoptedServers?.length || 0);
    }
  }

  function setTbState(next) {
    tbState = next;
    if (tbState) {
      tabCounts.toolboxes = (tbState.installed || []).filter((x) => x.enabled).length;
    }
  }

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

  function showNotice(kind, text) {
    const bar = document.getElementById('consoleNotice');
    const txt = document.getElementById('consoleNoticeText');
    bar.className = 'notice-bar' + (kind ? ' ' + kind : '');
    txt.textContent = text;
  }

  function clearNotice() {
    document.getElementById('consoleNotice').className = 'notice-bar hidden';
  }

  function extractErrorText(res, fallback) {
    if (res && Array.isArray(res.content) && res.content[0] && res.content[0].text) {
      return res.content[0].text;
    }
    if (res && res.message) return res.message;
    return fallback;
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
        renderAll();
      }
    }
  }

  function sendRpc(method, params) {
    if (typeof window.__nkMockRpc === 'function') {
      return Promise.resolve(window.__nkMockRpc(method, params));
    }
    return new Promise((resolve, reject) => {
      if (!window.parent || window.parent === window) {
        reject(new Error('No MCP Apps host'));
        return;
      }
      const id = nextRpcId++;
      const timeoutMs = method === 'tools/call' && params && params.name === 'console_toolbox' ? 120000 : 20000;
      const timer = setTimeout(() => {
        pendingRpcs.delete(id);
        reject(new Error('RPC timeout'));
      }, timeoutMs);
      pendingRpcs.set(id, { resolve, reject, timer });
      window.parent.postMessage({ jsonrpc: '2.0', id, method, params }, '*');
    });
  }

  function sendNotify(method, params) {
    if (!window.parent || window.parent === window) return;
    window.parent.postMessage({ jsonrpc: '2.0', method, params }, '*');
  }

  async function callConsoleTool(name, args) {
    return sendRpc('tools/call', { name, arguments: args || {} });
  }

  function maybeShowReloadNotice(reloadOutcomes, fallbackOkMsg) {
    const blocked = Array.isArray(reloadOutcomes)
      ? reloadOutcomes.filter((o) => o.status !== 'reloaded')
      : [];
    if (blocked.length > 0) {
      showNotice('warn', t('common.reloadBusyNotice', { count: blocked.length }));
    } else if (fallbackOkMsg) {
      showNotice('ok', fallbackOkMsg);
    }
  }

  function ingestToolPayload(structured) {
    if (!structured || typeof structured !== 'object') return;
    if (structured.consoleCounts && typeof structured.consoleCounts === 'object') {
      if (typeof structured.consoleCounts.mcp === 'number') {
        tabCounts.mcp = structured.consoleCounts.mcp;
      }
      if (typeof structured.consoleCounts.toolboxes === 'number') {
        tabCounts.toolboxes = structured.consoleCounts.toolboxes;
      }
    }
    const agg = structured.telemetry || structured;
    if (!agg || !Array.isArray(agg.instances)) {
      updateTabChrome();
      return;
    }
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
    if (pollInFlight || paused || document.hidden || activeTab !== 'monitor') return;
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
    if (paused || document.hidden || activeTab !== 'monitor') return;
    pollTimer = setTimeout(() => {
      pollTimer = null;
      void pollOnce();
    }, currentPollIntervalMs());
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
    } else if (!paused && activeTab === 'monitor') {
      void pollOnce();
    }
  });

  function closeAllDropdowns() {
    for (const dd of document.querySelectorAll('.dropdown.open')) {
      dd.classList.remove('open');
      const trig = dd.querySelector('.dropdown-trigger');
      if (trig) trig.setAttribute('aria-expanded', 'false');
    }
  }

  function positionDropdownMenu(dd) {
    const trig = dd.querySelector('.dropdown-trigger');
    const menu = dd.querySelector('.dropdown-menu');
    if (!trig || !menu) return;
    const rect = trig.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const gap = 4;

    menu.style.minWidth = Math.round(rect.width) + 'px';
    menu.style.maxWidth = Math.min(320, Math.max(160, vw - 16)) + 'px';
    menu.style.left = '0px';
    menu.style.top = '0px';
    menu.style.maxHeight = '260px';

    const menuRect = menu.getBoundingClientRect();
    const menuW = Math.max(menuRect.width, rect.width);
    const menuH = Math.min(menuRect.height || 200, 260);
    const alignRight =
      menu.classList.contains('align-right') ||
      (menu.classList.contains('align-right-wide') && vw >= 780);

    let left = alignRight ? rect.right - menuW : rect.left;
    left = Math.max(8, Math.min(left, vw - menuW - 8));

    const spaceBelow = vh - rect.bottom - gap - 8;
    const spaceAbove = rect.top - gap - 8;
    let top;
    if (spaceBelow >= menuH || spaceBelow >= spaceAbove) {
      top = rect.bottom + gap;
      menu.style.maxHeight = Math.max(100, Math.min(260, Math.floor(spaceBelow))) + 'px';
    } else {
      const availH = Math.max(100, Math.min(260, Math.floor(spaceAbove)));
      menu.style.maxHeight = availH + 'px';
      const actualH = Math.min(menuRect.height || availH, availH);
      top = Math.max(8, rect.top - gap - actualH);
    }

    menu.style.left = Math.round(left) + 'px';
    menu.style.top = Math.round(top) + 'px';
  }

  function openDropdown(dd) {
    const trig = dd.querySelector('.dropdown-trigger');
    dd.classList.add('open');
    if (trig) trig.setAttribute('aria-expanded', 'true');
    positionDropdownMenu(dd);
  }

  function renderCustomDropdown(opts) {
    const options = opts.options || [];
    const currentVal = String(opts.value ?? '');
    const active = options.find((o) => String(o.value) === currentVal) || options[0];
    const activeVal = active ? String(active.value) : currentVal;
    const activeLabel = active ? active.label : '';
    const hiddenAttrs = [
      'type="hidden"',
      opts.name ? 'name="' + esc(opts.name) + '"' : '',
      opts.id ? 'id="' + esc(opts.id) + '"' : '',
      opts.settingKey ? 'data-setting-key="' + esc(opts.settingKey) + '"' : '',
      'value="' + esc(activeVal) + '"',
    ].filter(Boolean).join(' ');

    return (
      '<div class="dropdown' + (opts.fullWidth !== false ? ' dropdown-block' : '') + '" data-nk-select="1">' +
        '<input ' + hiddenAttrs + ' />' +
        '<button type="button" class="dropdown-trigger" aria-haspopup="listbox" aria-expanded="false">' +
          '<span class="dropdown-label">' + esc(activeLabel) + '</span>' +
          '<svg class="dropdown-caret" viewBox="0 0 12 12" fill="none" aria-hidden="true">' +
            '<path d="M2.5 4.25L6 7.75L9.5 4.25" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>' +
          '</svg>' +
        '</button>' +
        '<div class="dropdown-menu' + (opts.alignRight ? ' align-right' : '') + '" role="listbox">' +
          options.map((o) => {
            const val = String(o.value);
            const isSel = val === activeVal;
            return '<button type="button" role="option" aria-selected="' + (isSel ? 'true' : 'false') +
              '" class="dropdown-option' + (isSel ? ' selected' : '') + '" data-value="' + esc(val) + '">' +
              '<span class="dropdown-label">' + esc(o.label) + '</span>' +
              '<span class="dropdown-check" aria-hidden="true">✓</span>' +
            '</button>';
          }).join('') +
        '</div>' +
      '</div>'
    );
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

  function updateTabChrome() {
    document.getElementById('tabLabelMonitor').textContent = t('tab.monitor');
    document.getElementById('tabLabelMcp').textContent = t('tab.mcp');
    document.getElementById('tabLabelToolboxes').textContent = t('tab.toolboxes');
    document.getElementById('tabLabelSettings').textContent = t('tab.settings');

    const monCtrl = document.getElementById('monitorToolbarControls');
    const roBadge = document.getElementById('readOnlyBadge');
    if (activeTab === 'monitor') {
      monCtrl.classList.remove('hidden');
      roBadge.classList.remove('hidden');
    } else {
      monCtrl.classList.add('hidden');
      roBadge.classList.add('hidden');
    }

    for (const btn of document.querySelectorAll('#consoleTabs .console-tab')) {
      const id = btn.getAttribute('data-tab');
      const isAct = id === activeTab;
      btn.classList.toggle('active', isAct);
      btn.setAttribute('aria-selected', isAct ? 'true' : 'false');
    }
    document.getElementById('tabMonitor').classList.toggle('active', activeTab === 'monitor');
    document.getElementById('tabMcp').classList.toggle('active', activeTab === 'mcp');
    document.getElementById('tabToolboxes').classList.toggle('active', activeTab === 'toolboxes');
    document.getElementById('tabSettings').classList.toggle('active', activeTab === 'settings');

    const mcpCountEl = document.getElementById('tabCountMcp');
    if (tabCounts.mcp !== null) {
      mcpCountEl.textContent = String(tabCounts.mcp);
      mcpCountEl.classList.remove('hidden');
    }
    const tbCountEl = document.getElementById('tabCountToolboxes');
    if (tabCounts.toolboxes !== null) {
      tbCountEl.textContent = String(tabCounts.toolboxes);
      tbCountEl.classList.remove('hidden');
    }
  }

  function render() {
    document.documentElement.lang = currentLocale;
    document.getElementById('appTitle').textContent = t('console.title');
    document.getElementById('readOnlyBadge').textContent = t('app.readOnlyBadge');
    document.getElementById('pauseBtn').textContent = paused ? t('controls.resume') : t('controls.pause');
    document.getElementById('refreshBtn').textContent = t('controls.refresh');
    document.getElementById('copyBtn').textContent = t('controls.copyDiagnostics');
    document.getElementById('sessionTrigger').setAttribute('aria-label', t('controls.sessionSelectorLabel'));
    document.getElementById('localeTrigger').setAttribute('aria-label', t('controls.languageLabel'));
    syncLocaleSelect();
    updateTabChrome();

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
              '<div class="feed-tags">' + it.badge + '<span class="mono" style="font-size:var(--nk-font-sm);font-weight:600">' + esc(it.tag) + '</span></div>' +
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

  // ===== TAB 2: MCP SERVERS =====
  function parseKvLines(text) {
    const out = {};
    for (const rawLine of String(text || '').split(/\\r?\\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      const eq = line.indexOf('=');
      if (eq > 0) {
        out[line.slice(0, eq).trim()] = line.slice(eq + 1);
      }
    }
    return out;
  }

  function formatKvLines(rec) {
    if (!rec || typeof rec !== 'object') return '';
    return Object.entries(rec).map(([k, v]) => k + '=' + v).join('\\n');
  }

  async function loadMcpTab() {
    mcpBusy = true;
    renderMcpTab();
    try {
      const res = await callConsoleTool('console_mcp', { action: 'status' });
      if (res && res.structuredContent && res.structuredContent.snapshot) {
        setMcpState(res.structuredContent.snapshot);
      } else if (res && res.isError) {
        showNotice('err', t('common.errorPrefix', { message: extractErrorText(res, 'Failed to load MCP servers') }));
      }
    } catch (err) {
      showNotice('err', t('common.errorPrefix', { message: err && err.message ? err.message : String(err) }));
    } finally {
      mcpBusy = false;
      updateTabChrome();
      renderMcpTab();
    }
  }

  function renderMcpStatusBadge(srv) {
    if (srv.runtimeStatus === 'connected') {
      return '<span class="badge ok">' + esc(t('mcp.statusConnected', { tools: srv.toolCount || 0 })) + '</span>';
    }
    if (srv.runtimeStatus === 'error') {
      return '<span class="badge err">' + esc(t('mcp.statusError')) + '</span>';
    }
    if (srv.runtimeStatus === 'disabled') {
      return '<span class="badge">' + esc(t('mcp.statusDisabled')) + '</span>';
    }
    return '<span class="badge">' + esc(t('mcp.statusIdle')) + '</span>';
  }

  function renderMcpTab() {
    document.getElementById('mcpAddToggleBtn').textContent = mcpFormOpen ? t('common.cancel') : t('mcp.addBtn');
    document.getElementById('mcpRefreshBtn').textContent = t('controls.refresh');
    document.getElementById('mcpPathMeta').textContent = mcpState ? mcpState.configPath : '';

    const root = document.getElementById('mcpContent');
    if (!mcpState) {
      root.innerHTML = '<div class="empty-state"><p>' + esc(t('common.loading')) + '</p></div>';
      return;
    }

    const parts = [];

    // Inline Add / Edit Form
    if (mcpFormOpen) {
      const editing = mcpEditingName
        ? (mcpState.configuredServers || []).find((s) => s.name === mcpEditingName)
        : null;
      const spec = editing ? editing.spec : null;
      const transport = mcpFormTransport;
      parts.push(
        '<form id="mcpServerForm" class="form-panel">' +
          '<div style="font-weight:600;font-size:var(--nk-font-base)">' +
            esc(editing ? t('mcp.formTitleEdit', { name: editing.name }) : t('mcp.formTitleAdd')) +
          '</div>' +
          '<div class="form-grid">' +
            '<div class="field"><label>' + esc(t('mcp.fieldName')) + '</label>' +
              '<input type="text" name="name" class="mono" required ' + (editing ? 'readonly ' : '') + 'value="' + esc(editing ? editing.name : '') + '" placeholder="my_mcp" /></div>' +
            '<div class="field"><label>' + esc(t('mcp.fieldTransport')) + '</label>' +
              renderCustomDropdown({
                name: 'type',
                id: 'mcpTransportSelect',
                value: transport,
                options: [
                  { value: 'stdio', label: 'stdio' },
                  { value: 'http', label: 'http' },
                ],
              }) + '</div>' +
            '<div class="field"><label>' + esc(t('mcp.fieldDescription')) + '</label>' +
              '<input type="text" name="description" value="' + esc(spec?.description || '') + '" /></div>' +
            '<div class="field"><label>' + esc(t('mcp.fieldTimeout')) + '</label>' +
              '<input type="number" name="timeoutSeconds" min="1" max="600" value="' + esc(spec?.timeoutSeconds ?? '') + '" placeholder="180" /></div>' +
          '</div>' +
          (transport === 'stdio'
            ? '<div class="form-grid">' +
                '<div class="field"><label>' + esc(t('mcp.fieldCommand')) + '</label>' +
                  '<input type="text" name="command" class="mono" required value="' + esc(spec?.type === 'stdio' ? spec.command : '') + '" placeholder="npx" /></div>' +
                '<div class="field"><label>' + esc(t('mcp.fieldCwd')) + '</label>' +
                  '<input type="text" name="cwd" class="mono" value="' + esc(spec?.type === 'stdio' ? (spec.cwd || '') : '') + '" /></div>' +
                '<div class="field"><label>' + esc(t('mcp.fieldArgs')) + '</label>' +
                  '<textarea name="args" class="mono" placeholder="-y&#10;@modelcontextprotocol/server-sqlite">' + esc(spec?.type === 'stdio' && spec.args ? spec.args.join('\\n') : '') + '</textarea></div>' +
                '<div class="field"><label>' + esc(t('mcp.fieldEnv')) + '</label>' +
                  '<textarea name="env" class="mono" placeholder="API_KEY=value">' + esc(spec?.type === 'stdio' ? formatKvLines(spec.env) : '') + '</textarea></div>' +
              '</div>'
            : '<div class="form-grid">' +
                '<div class="field"><label>' + esc(t('mcp.fieldUrl')) + '</label>' +
                  '<input type="text" name="url" class="mono" required value="' + esc(spec?.type === 'http' ? spec.url : '') + '" placeholder="https://mcp.example.com/mcp" /></div>' +
                '<div class="field"><label>' + esc(t('mcp.fieldHeaders')) + '</label>' +
                  '<textarea name="headers" class="mono" placeholder="Authorization=Bearer ...">' + esc(spec?.type === 'http' ? formatKvLines(spec.headers) : '') + '</textarea></div>' +
              '</div>') +
          '<div class="mgmt-actions">' +
            '<button type="submit" class="btn-primary"' + (mcpBusy ? ' disabled' : '') + '>' + esc(t('common.save')) + '</button>' +
            '<button type="button" data-mcp-action="cancel-form">' + esc(t('common.cancel')) + '</button>' +
          '</div>' +
        '</form>'
      );
    }

    // 1. Configured Federated MCP Servers
    const configured = mcpState.configuredServers || [];
    parts.push(
      '<section class="mgmt-card">' +
        '<div class="mgmt-card-head"><span>' + esc(t('mcp.sectionConfigured')) + '</span><span class="mono">' + configured.length + '</span></div>' +
        '<div class="mgmt-list">' +
        (configured.length === 0
          ? '<div class="empty-state"><p>' + esc(t('mcp.emptyConfigured')) + '</p></div>'
          : configured.map((srv) => {
              const testRes = mcpTestResults[srv.name];
              return '<div class="mgmt-item">' +
                '<div class="mgmt-item-top">' +
                  '<div class="mgmt-item-title">' +
                    '<span class="mono">ptc.' + esc(srv.name) + '.*</span>' +
                    '<span class="badge mono">' + esc(srv.transport) + '</span>' +
                    renderMcpStatusBadge(srv) +
                  '</div>' +
                  '<div class="mgmt-actions">' +
                    '<button type="button" data-mcp-action="test" data-name="' + esc(srv.name) + '"' + (mcpBusy ? ' disabled' : '') + '>' + esc(t('common.test')) + '</button>' +
                    '<button type="button" data-mcp-action="edit" data-name="' + esc(srv.name) + '"' + (mcpBusy ? ' disabled' : '') + '>' + esc(t('common.edit')) + '</button>' +
                    '<button type="button" data-mcp-action="' + (srv.enabled ? 'disable' : 'enable') + '" data-name="' + esc(srv.name) + '"' + (mcpBusy ? ' disabled' : '') + '>' + esc(t(srv.enabled ? 'common.disable' : 'common.enable')) + '</button>' +
                    '<button type="button" class="btn-danger" data-mcp-action="remove" data-name="' + esc(srv.name) + '"' + (mcpBusy ? ' disabled' : '') + '>' + esc(t('common.remove')) + '</button>' +
                  '</div>' +
                '</div>' +
                '<div class="mgmt-item-sub mono">' + esc(srv.target) + '</div>' +
                (srv.description ? '<div class="mgmt-item-sub">' + esc(srv.description) + '</div>' : '') +
                (srv.error ? '<div class="mgmt-item-sub" style="color:var(--nk-err)">' + esc(srv.error) + '</div>' : '') +
                (testRes
                  ? '<div class="mgmt-item-sub" style="color:' + (testRes.ok ? 'var(--nk-ok)' : 'var(--nk-err)') + '">' +
                      esc(testRes.ok
                        ? t('mcp.testOk', { tools: testRes.toolCount, ms: testRes.latencyMs })
                        : t('mcp.testFail', { error: testRes.error || 'error' })) +
                    '</div>'
                  : '') +
                (srv.tools && srv.tools.length > 0
                  ? '<div class="pill-row">' + srv.tools.slice(0, 12).map((tl) => '<span class="pill mono">' + esc(tl.name) + '</span>').join('') +
                    (srv.tools.length > 12 ? '<span class="pill mono">+' + (srv.tools.length - 12) + '</span>' : '') + '</div>'
                  : '') +
              '</div>';
            }).join('')) +
        '</div>' +
      '</section>'
    );

    // 2. Adopted via MCP Handoff
    const adopted = mcpState.adoptedServers || [];
    parts.push(
      '<section class="mgmt-card">' +
        '<div class="mgmt-card-head"><span>' + esc(t('mcp.sectionAdopted')) + '</span>' +
          '<div class="mgmt-actions"><span class="mono">' + adopted.length + '</span>' +
            (adopted.length > 0 ? '<button type="button" class="btn-danger" data-mcp-action="restore"' + (mcpBusy ? ' disabled' : '') + '>' + esc(t('mcp.restoreAllBtn')) + '</button>' : '') +
          '</div>' +
        '</div>' +
        '<div class="mgmt-list">' +
        (adopted.length === 0
          ? '<div class="empty-state"><p>' + esc(t('mcp.emptyAdopted')) + '</p></div>'
          : adopted.map((srv) => {
              const testRes = mcpTestResults[srv.name];
              return '<div class="mgmt-item">' +
                '<div class="mgmt-item-top">' +
                  '<div class="mgmt-item-title">' +
                    '<span class="mono">ptc.' + esc(srv.name) + '.*</span>' +
                    '<span class="badge mono">' + esc(srv.scope || 'global') + '</span>' +
                    (srv.disabledInAgy ? '<span class="badge info">' + esc(t('mcp.disabledInAgyBadge')) + '</span>' : '') +
                    renderMcpStatusBadge(srv) +
                  '</div>' +
                  '<div class="mgmt-actions">' +
                    '<button type="button" data-mcp-action="test" data-name="' + esc(srv.name) + '"' + (mcpBusy ? ' disabled' : '') + '>' + esc(t('common.test')) + '</button>' +
                    '<button type="button" class="btn-danger" data-mcp-action="release" data-name="' + esc(srv.name) + '"' + (mcpBusy ? ' disabled' : '') + '>' + esc(t('mcp.releaseBtn')) + '</button>' +
                  '</div>' +
                '</div>' +
                '<div class="mgmt-item-sub mono">' + esc(srv.target) + '</div>' +
                (testRes
                  ? '<div class="mgmt-item-sub" style="color:' + (testRes.ok ? 'var(--nk-ok)' : 'var(--nk-err)') + '">' +
                      esc(testRes.ok
                        ? t('mcp.testOk', { tools: testRes.toolCount, ms: testRes.latencyMs })
                        : t('mcp.testFail', { error: testRes.error || 'error' })) +
                    '</div>'
                  : '') +
              '</div>';
            }).join('')) +
        '</div>' +
      '</section>'
    );

    // 3. Adoptable Antigravity MCP Candidates
    const candidates = mcpState.adoptableCandidates || [];
    parts.push(
      '<section class="mgmt-card">' +
        '<div class="mgmt-card-head"><span>' + esc(t('mcp.sectionCandidates')) + '</span><span class="mono">' + candidates.length + '</span></div>' +
        '<div class="mgmt-list">' +
        (candidates.length === 0
          ? '<div class="empty-state"><p>' + esc(t('mcp.emptyCandidates')) + '</p></div>'
          : candidates.map((c) =>
              '<div class="mgmt-item">' +
                '<div class="mgmt-item-top">' +
                  '<div class="mgmt-item-title">' +
                    '<span class="mono">' + esc(c.serverName) + '</span>' +
                    '<span class="badge mono">' + esc(c.scope) + '</span>' +
                    '<span class="badge mono">' + esc(c.transport) + '</span>' +
                  '</div>' +
                  '<div class="mgmt-actions">' +
                    '<button type="button" class="btn-primary" data-mcp-action="adopt-disable" data-name="' + esc(c.serverName) + '" data-ws="' + esc(c.workspaceDir || '') + '" data-src="' + esc(c.sourceConfigPath) + '"' + (mcpBusy ? ' disabled' : '') + '>' + esc(t('mcp.adoptDisableBtn')) + '</button>' +
                    '<button type="button" data-mcp-action="adopt-keep" data-name="' + esc(c.serverName) + '" data-ws="' + esc(c.workspaceDir || '') + '" data-src="' + esc(c.sourceConfigPath) + '"' + (mcpBusy ? ' disabled' : '') + '>' + esc(t('mcp.adoptKeepBtn')) + '</button>' +
                  '</div>' +
                '</div>' +
                '<div class="mgmt-item-sub mono">' + esc(c.target) + '</div>' +
              '</div>'
            ).join('')) +
        '</div>' +
      '</section>'
    );

    root.innerHTML = parts.join('');
  }

  // ===== TAB 3: WASI 0.3 TOOLPACKS =====
  function pickLocalizedMeta(enText, zhText) {
    if (currentLocale.toLowerCase().startsWith('zh') && zhText) return zhText;
    return enText || zhText || '';
  }

  async function loadToolboxesTab() {
    tbBusy = true;
    renderToolboxesTab();
    try {
      const res = await callConsoleTool('console_toolbox', { action: 'list' });
      if (res && res.structuredContent && res.structuredContent.list) {
        setTbState(res.structuredContent.list);
      } else if (res && res.isError) {
        showNotice('err', t('common.errorPrefix', { message: extractErrorText(res, 'Failed to load ToolPacks') }));
      }
    } catch (err) {
      showNotice('err', t('common.errorPrefix', { message: err && err.message ? err.message : String(err) }));
    } finally {
      tbBusy = false;
      updateTabChrome();
      renderToolboxesTab();
    }
  }

  function renderToolboxesTab() {
    document.getElementById('tbCheckUpdatesBtn').textContent = tbBusy ? t('tb.checkingUpdates') : t('tb.checkUpdatesBtn');
    document.getElementById('tbUpdateAllBtn').textContent = t('tb.updateAllBtn');
    document.getElementById('tbInstallCustomToggleBtn').textContent = tbCustomFormOpen ? t('common.cancel') : t('tb.installCustomBtn');
    document.getElementById('tbRefreshBtn').textContent = t('controls.refresh');
    document.getElementById('tbStoreMeta').textContent = tbState ? t('tb.storeLabel', { dir: tbState.toolboxesDir }) : '';
    document.getElementById('tbCheckUpdatesBtn').disabled = tbBusy || !tbState || (tbState.installed || []).length === 0;
    document.getElementById('tbUpdateAllBtn').disabled = tbBusy || !tbState || (tbState.installed || []).length === 0;

    const root = document.getElementById('tbContent');
    if (!tbState) {
      root.innerHTML = '<div class="empty-state"><p>' + esc(t('common.loading')) + '</p></div>';
      return;
    }

    const parts = [];

    if (tbCustomFormOpen) {
      parts.push(
        '<form id="tbCustomForm" class="form-panel">' +
          '<div style="font-weight:600;font-size:var(--nk-font-base)">' + esc(t('tb.customFormTitle')) + '</div>' +
          '<div class="form-grid">' +
            '<div class="field"><label>' + esc(t('tb.customSpecifier')) + '</label>' +
              '<input type="text" name="specifier" class="mono" required placeholder="@acme/toolbox-custom or /path/to/pack" /></div>' +
            '<div class="field"><label>' + esc(t('tb.customId')) + '</label>' +
              '<input type="text" name="id" class="mono" placeholder="custom" /></div>' +
            '<div class="field"><label>' + esc(t('tb.customPreset')) + '</label>' +
              '<input type="text" name="preset" class="mono" placeholder="all" /></div>' +
          '</div>' +
          '<div class="mgmt-actions">' +
            '<button type="submit" class="btn-primary"' + (tbBusy ? ' disabled' : '') + '>' + esc(t('common.install')) + '</button>' +
            '<button type="button" data-tb-action="cancel-custom">' + esc(t('common.cancel')) + '</button>' +
          '</div>' +
        '</form>'
      );
    }

    // 1. Installed ToolPacks
    const installed = tbState.installed || [];
    parts.push(
      '<section class="mgmt-card">' +
        '<div class="mgmt-card-head"><span>' + esc(t('tb.sectionInstalled')) + '</span><span class="mono">' + installed.length + '</span></div>' +
        '<div class="mgmt-list">' +
        (installed.length === 0
          ? '<div class="empty-state"><p>' + esc(t('tb.emptyInstalled')) + '</p></div>'
          : installed.map((tb) => {
              const chk = tbUpdateChecks[tb.id];
              const titleText = pickLocalizedMeta(tb.title, tb.titleZh) || tb.id;
              const descText = pickLocalizedMeta(tb.description, tb.descriptionZh);
              const filterOpen = tbFilterOpenId === tb.id;
              return '<div class="mgmt-item">' +
                '<div class="mgmt-item-top">' +
                  '<div class="mgmt-item-title">' +
                    '<span>' + esc(titleText) + '</span>' +
                    '<span class="badge mono">' + esc(tb.id) + '</span>' +
                    '<span class="badge ' + (tb.enabled ? 'ok' : '') + '">' + esc(t(tb.enabled ? 'common.enabled' : 'common.disabled')) + '</span>' +
                    (tb.official ? '<span class="badge info">' + esc(t('tb.badgeOfficial')) + '</span>' : '') +
                    '<span class="badge">' + esc(t(tb.sourceKind === 'local' ? 'tb.badgeLocal' : 'tb.badgeNpm')) + '</span>' +
                    (tb.healthy
                      ? '<span class="badge ok mono">' + esc(t('tb.badgeHealthy', { version: tb.version || '?' })) + '</span>'
                      : '<span class="badge err">' + esc(t('tb.badgeError')) + '</span>') +
                    (chk && chk.updateAvailable
                      ? '<span class="badge warn mono">' + esc(t('tb.updateAvailableBadge', { version: chk.latestVersion || '?' })) + '</span>'
                      : chk && !chk.error && tb.sourceKind === 'npm'
                        ? '<span class="badge ok">' + esc(t('tb.upToDateBadge')) + '</span>'
                        : '') +
                  '</div>' +
                  '<div class="mgmt-actions">' +
                    '<button type="button" data-tb-action="update" data-id="' + esc(tb.id) + '"' + (tbBusy ? ' disabled' : '') + '>' +
                      esc(t(tb.sourceKind === 'local' ? 'common.reload' : 'common.update')) +
                    '</button>' +
                    '<button type="button" data-tb-action="toggle-filters" data-id="' + esc(tb.id) + '">' + esc(t('tb.filtersLabel')) + '</button>' +
                    '<button type="button" data-tb-action="' + (tb.enabled ? 'disable' : 'enable') + '" data-id="' + esc(tb.id) + '"' + (tbBusy ? ' disabled' : '') + '>' +
                      esc(t(tb.enabled ? 'common.disable' : 'common.enable')) +
                    '</button>' +
                    '<button type="button" class="btn-danger" data-tb-action="uninstall" data-id="' + esc(tb.id) + '"' + (tbBusy ? ' disabled' : '') + '>' +
                      esc(t('common.uninstall')) +
                    '</button>' +
                  '</div>' +
                '</div>' +
                '<div class="mgmt-item-sub mono">' + esc(tb.source) + '</div>' +
                (descText ? '<div class="mgmt-item-sub">' + esc(descText) + '</div>' : '') +
                (tb.error ? '<div class="mgmt-item-sub" style="color:var(--nk-err)">' + esc(tb.error) + '</div>' : '') +
                (tb.allCommands && tb.allCommands.length > 0
                  ? '<div class="pill-row"><span style="font-size:var(--nk-font-xs);color:var(--nk-muted)">' + esc(t('tb.cliLabel')) + ':</span>' +
                      tb.allCommands.map((c) => '<span class="pill mono">' + esc(c) + '</span>').join('') + '</div>'
                  : '') +
                (tb.witNamespaces && tb.witNamespaces.length > 0
                  ? '<div class="pill-row"><span style="font-size:var(--nk-font-xs);color:var(--nk-muted)">' + esc(t('tb.witLabel')) + ':</span>' +
                      tb.witNamespaces.map((ns) => '<span class="pill wit mono">ptc.' + esc(ns) + '.*</span>').join('') + '</div>'
                  : '') +
                (filterOpen
                  ? '<form class="form-panel tb-filter-form" data-id="' + esc(tb.id) + '" style="margin-top:4px">' +
                      '<div class="form-grid">' +
                        '<div class="field"><label>' + esc(t('tb.presetLabel')) + '</label>' +
                          renderCustomDropdown({
                            name: 'preset',
                            value: tb.preset || '',
                            options: [
                              { value: '', label: t('tb.presetAll') },
                              ...(tb.availablePresets || []).map((p) => ({ value: p, label: p })),
                            ],
                          }) + '</div>' +
                        '<div class="field"><label>' + esc(t('tb.commandsFilterLabel')) + '</label>' +
                          '<input type="text" name="commands" class="mono" value="' + esc((tb.commandsFilter || []).join(', ')) + '" placeholder="pdf, xlsx" /></div>' +
                        '<div class="field"><label>' + esc(t('tb.includeLabel')) + '</label>' +
                          '<input type="text" name="include" class="mono" value="' + esc((tb.include || []).join(', ')) + '" /></div>' +
                        '<div class="field"><label>' + esc(t('tb.excludeLabel')) + '</label>' +
                          '<input type="text" name="exclude" class="mono" value="' + esc((tb.exclude || []).join(', ')) + '" /></div>' +
                      '</div>' +
                      '<div class="mgmt-actions">' +
                        '<button type="submit" class="btn-primary"' + (tbBusy ? ' disabled' : '') + '>' + esc(t('common.apply')) + '</button>' +
                        '<button type="button" data-tb-action="toggle-filters" data-id="' + esc(tb.id) + '">' + esc(t('common.cancel')) + '</button>' +
                      '</div>' +
                    '</form>'
                  : '') +
              '</div>';
            }).join('')) +
        '</div>' +
      '</section>'
    );

    // 2. Official ToolPack Catalog
    const catalog = tbState.availableCatalog || [];
    parts.push(
      '<section class="mgmt-card">' +
        '<div class="mgmt-card-head"><span>' + esc(t('tb.sectionCatalog')) + '</span><span class="mono">' + catalog.length + '</span></div>' +
        '<div class="mgmt-list">' +
        catalog.map((item) => {
          const titleText = pickLocalizedMeta(item.title, item.titleZh);
          const descText = pickLocalizedMeta(item.description, item.descriptionZh);
          return '<div class="mgmt-item">' +
            '<div class="mgmt-item-top">' +
              '<div class="mgmt-item-title">' +
                '<span>' + esc(titleText) + '</span>' +
                '<span class="badge mono">' + esc(item.packageName) + '</span>' +
                (item.installed ? '<span class="badge ok">' + esc(t('tb.installedBadge')) + '</span>' : '') +
              '</div>' +
              '<div class="mgmt-actions">' +
                '<button type="button" class="btn-primary" data-tb-action="install-official" data-spec="' + esc(item.id) + '"' + (tbBusy || item.installed ? ' disabled' : '') + '>' +
                  esc(t(item.installed ? 'tb.installedBadge' : 'common.install')) +
                '</button>' +
              '</div>' +
            '</div>' +
            '<div class="mgmt-item-sub">' + esc(descText) + '</div>' +
            '<div class="mgmt-item-sub mono">' + esc(t('tb.presetsAvail', { presets: (item.presets || []).join(', ') })) + '</div>' +
          '</div>';
        }).join('') +
        '</div>' +
      '</section>'
    );

    root.innerHTML = parts.join('');
  }

  // ===== TAB 4: GLOBAL SETTINGS (5 GROUPS) =====
  async function loadSettingsTab() {
    settingsBusy = true;
    renderSettingsTab();
    try {
      const res = await callConsoleTool('console_config', { action: 'list' });
      if (res && res.structuredContent && res.structuredContent.config) {
        settingsState = res.structuredContent.config;
        settingsDraft = {};
        for (const e of settingsState.entries || []) {
          settingsDraft[e.key] = Array.isArray(e.value) ? [...e.value] : e.value;
        }
      } else if (res && res.isError) {
        showNotice('err', t('common.errorPrefix', { message: extractErrorText(res, 'Failed to load settings') }));
      }
    } catch (err) {
      showNotice('err', t('common.errorPrefix', { message: err && err.message ? err.message : String(err) }));
    } finally {
      settingsBusy = false;
      renderSettingsTab();
    }
  }

  function renderSettingControl(entry) {
    const val = settingsDraft[entry.key] !== undefined ? settingsDraft[entry.key] : entry.value;
    if (entry.type === 'boolean') {
      const checked = val === true;
      return '<label class="toggle-wrap">' +
        '<input type="checkbox" data-setting-key="' + esc(entry.key) + '"' + (checked ? ' checked' : '') + ' />' +
        '<span>' + esc(t(checked ? 'common.enabled' : 'common.disabled')) + '</span>' +
      '</label>';
    }
    if (entry.type === 'enum') {
      const opts = entry.key === 'os.distro' ? ['', ...(entry.enumValues || [])] : (entry.enumValues || []);
      return renderCustomDropdown({
        settingKey: entry.key,
        value: String(val ?? ''),
        options: opts.map((opt) => {
          const label = opt === ''
            ? t('common.none')
            : entry.key === 'ui.locale' && opt === 'auto'
              ? t('settings.localeAuto')
              : entry.key === 'ui.locale' && CATALOGS[opt] && CATALOGS[opt]._localeName
                ? CATALOGS[opt]._localeName + ' (' + opt + ')'
                : opt;
          return { value: opt, label };
        }),
      });
    }
    if (entry.type === 'integer') {
      return '<input type="number" class="mono" data-setting-key="' + esc(entry.key) + '" value="' + esc(val ?? '') + '"' +
        (entry.min !== undefined ? ' min="' + entry.min + '"' : '') +
        (entry.max !== undefined ? ' max="' + entry.max + '"' : '') + ' />';
    }
    if (entry.type === 'string[]') {
      const text = Array.isArray(val) ? val.join('\\n') : String(val ?? '');
      return '<textarea class="mono" data-setting-key="' + esc(entry.key) + '" placeholder="' + esc(t('settings.arrayHint')) + '">' + esc(text) + '</textarea>';
    }
    return '<input type="text" class="mono" data-setting-key="' + esc(entry.key) + '" value="' + esc(val ?? '') + '" />';
  }

  function renderSettingsTab() {
    document.getElementById('settingsSaveBtn').textContent = t('settings.saveBtn');
    document.getElementById('settingsResetBtn').textContent = t('settings.resetBtn');
    document.getElementById('settingsRefreshBtn').textContent = t('controls.refresh');
    document.getElementById('settingsSaveBtn').disabled = settingsBusy || !settingsState;
    document.getElementById('settingsResetBtn').disabled = settingsBusy || !settingsState;
    document.getElementById('settingsPathMeta').textContent = settingsState ? settingsState.configPath : '';

    const root = document.getElementById('settingsContent');
    if (!settingsState) {
      root.innerHTML = '<div class="empty-state"><p>' + esc(t('common.loading')) + '</p></div>';
      return;
    }

    const groups = [
      ['execution', 'settings.groupExecution'],
      ['network', 'settings.groupNetwork'],
      ['os', 'settings.groupOs'],
      ['security', 'settings.groupSecurity'],
      ['ui', 'settings.groupUi'],
    ];

    root.innerHTML = groups.map(([groupId, headingKey]) => {
      const items = (settingsState.entries || []).filter((e) => e.group === groupId);
      return '<section class="mgmt-card">' +
        '<div class="mgmt-card-head"><span>' + esc(t(headingKey)) + '</span><span class="mono">' + items.length + '</span></div>' +
        '<div>' +
        items.map((entry) => {
          const labelKey = 'settings.key.' + entry.key;
          const localizedLabel = t(labelKey);
          const displayLabel = localizedLabel !== labelKey ? localizedLabel : entry.key;
          const descKey = 'settings.desc.' + entry.key;
          const localizedDesc = t(descKey);
          const displayDesc = localizedDesc !== descKey ? localizedDesc : entry.description;
          return '<div class="setting-row">' +
            '<div class="setting-meta">' +
              '<div class="setting-label">' +
                '<span>' + esc(displayLabel) + '</span>' +
                '<span class="mono" style="font-size:var(--nk-font-xs);color:var(--nk-muted)">' + esc(entry.key) + '</span>' +
                (entry.isOverridden ? '<span class="badge info">' + esc(t('settings.overrideBadge')) + '</span>' : '') +
              '</div>' +
              '<div class="setting-desc">' + esc(displayDesc) + '</div>' +
              (entry.key === 'ptc.allow_overlay_commit'
                ? '<div class="setting-warn">' + esc(t('settings.commitWarning')) + '</div>'
                : '') +
            '</div>' +
            '<div class="setting-control">' + renderSettingControl(entry) + '</div>' +
          '</div>';
        }).join('') +
        '</div>' +
      '</section>';
    }).join('');
  }

  function renderAll() {
    render();
    if (activeTab === 'mcp') renderMcpTab();
    else if (activeTab === 'toolboxes') renderToolboxesTab();
    else if (activeTab === 'settings') renderSettingsTab();
  }

  function switchTab(nextTab) {
    if (!['monitor', 'mcp', 'toolboxes', 'settings'].includes(nextTab)) return;
    activeTab = nextTab;
    clearNotice();
    updateTabChrome();
    if (activeTab === 'monitor') {
      render();
      if (!paused) void pollOnce();
    } else {
      if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
      if (activeTab === 'mcp') void loadMcpTab();
      else if (activeTab === 'toolboxes') void loadToolboxesTab();
      else if (activeTab === 'settings') void loadSettingsTab();
    }
  }

  // ===== EVENT BINDINGS =====
  document.getElementById('consoleNoticeDismiss').addEventListener('click', clearNotice);

  document.getElementById('consoleTabs').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-tab]');
    if (!btn) return;
    switchTab(btn.getAttribute('data-tab'));
  });

  function wireDropdown(dropdownId, triggerId, menuId, onSelect) {
    const dd = document.getElementById(dropdownId);
    const trig = document.getElementById(triggerId);
    const menu = document.getElementById(menuId);
    trig.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = !dd.classList.contains('open');
      closeAllDropdowns();
      if (willOpen) {
        openDropdown(dd);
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
          openDropdown(dd);
        }
        const items = Array.from(menu.querySelectorAll('.dropdown-option'));
        if (items.length === 0) return;
        const idx = items.indexOf(document.activeElement);
        const nextIdx = idx < 0 ? 0 : (idx + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length;
        items[nextIdx].focus();
      }
    });
  }

  // Delegated handler for all theme-matched [data-nk-select] form & settings dropdowns
  document.addEventListener('click', (e) => {
    const nkSelect = e.target.closest && e.target.closest('.dropdown[data-nk-select]');
    if (!nkSelect) {
      closeAllDropdowns();
      return;
    }
    const opt = e.target.closest('.dropdown-option');
    if (opt) {
      e.stopPropagation();
      const val = opt.getAttribute('data-value') ?? '';
      const hiddenInput = nkSelect.querySelector('input[type="hidden"]');
      const labelEl = nkSelect.querySelector('.dropdown-trigger .dropdown-label');
      const optLabel = opt.querySelector('.dropdown-label')?.textContent || val;
      if (labelEl) labelEl.textContent = optLabel;
      for (const item of nkSelect.querySelectorAll('.dropdown-option')) {
        const isSel = item === opt;
        item.classList.toggle('selected', isSel);
        item.setAttribute('aria-selected', isSel ? 'true' : 'false');
      }
      closeAllDropdowns();
      if (hiddenInput && hiddenInput.value !== val) {
        hiddenInput.value = val;
        hiddenInput.dispatchEvent(new Event('change', { bubbles: true }));
      }
      return;
    }
    const trig = e.target.closest('.dropdown-trigger');
    if (trig) {
      e.stopPropagation();
      const willOpen = !nkSelect.classList.contains('open');
      closeAllDropdowns();
      if (willOpen) {
        openDropdown(nkSelect);
      }
    }
  });

  document.addEventListener('keydown', (e) => {
    const nkSelect = e.target.closest && e.target.closest('.dropdown[data-nk-select]');
    if (!nkSelect) return;
    const trig = nkSelect.querySelector('.dropdown-trigger');
    const menu = nkSelect.querySelector('.dropdown-menu');
    if (e.key === 'Escape') {
      closeAllDropdowns();
      if (trig) trig.focus();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!nkSelect.classList.contains('open')) {
        closeAllDropdowns();
        openDropdown(nkSelect);
      }
      const items = menu ? Array.from(menu.querySelectorAll('.dropdown-option')) : [];
      if (items.length === 0) return;
      const idx = items.indexOf(document.activeElement);
      const nextIdx = idx < 0 ? 0 : (idx + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length;
      items[nextIdx].focus();
    }
  });

  document.addEventListener('scroll', (e) => {
    if (e.target && e.target.closest && e.target.closest('.dropdown-menu')) return;
    closeAllDropdowns();
  }, true);
  window.addEventListener('resize', () => closeAllDropdowns());

  wireDropdown('sessionDropdown', 'sessionTrigger', 'sessionMenu', (val) => {
    selectedSessionId = val;
    render();
    void pollOnce();
  });

  wireDropdown('localeDropdown', 'localeTrigger', 'localeMenu', (val) => {
    window.__nkUserPickedLocale = true;
    currentLocale = val;
    if (settingsDraft) settingsDraft['ui.locale'] = val;
    syncLocaleSelect();
    renderAll();
    // Persist display language selection silently when connected to MCP host
    void callConsoleTool('console_config', { action: 'set', key: 'ui.locale', value: val }).catch(() => {});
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

  // MCP Tab Events
  document.getElementById('mcpAddToggleBtn').addEventListener('click', () => {
    mcpFormOpen = !mcpFormOpen;
    mcpEditingName = null;
    mcpFormTransport = 'stdio';
    renderMcpTab();
  });
  document.getElementById('mcpRefreshBtn').addEventListener('click', () => void loadMcpTab());

  document.getElementById('mcpContent').addEventListener('change', (e) => {
    if (e.target && e.target.id === 'mcpTransportSelect') {
      mcpFormTransport = e.target.value === 'http' ? 'http' : 'stdio';
      renderMcpTab();
    }
  });

  document.getElementById('mcpContent').addEventListener('submit', async (e) => {
    const form = e.target.closest('#mcpServerForm');
    if (!form) return;
    e.preventDefault();
    const fd = new FormData(form);
    const type = fd.get('type') === 'http' ? 'http' : 'stdio';
    const rawTimeout = String(fd.get('timeoutSeconds') || '').trim();
    const argsRaw = String(fd.get('args') || '').trim();
    const argsList = argsRaw
      ? (argsRaw.includes('\\n') ? argsRaw.split(/\\r?\\n/) : argsRaw.split(/\\s+/)).map((s) => s.trim()).filter(Boolean)
      : [];

    mcpBusy = true;
    renderMcpTab();
    try {
      const payload = {
        action: 'add',
        name: String(fd.get('name') || '').trim(),
        type,
        description: String(fd.get('description') || '').trim() || undefined,
        ...(rawTimeout ? { timeoutSeconds: Number(rawTimeout) } : {}),
        ...(type === 'stdio'
          ? {
              command: String(fd.get('command') || '').trim(),
              args: argsList,
              cwd: String(fd.get('cwd') || '').trim() || undefined,
              env: parseKvLines(fd.get('env')),
            }
          : {
              url: String(fd.get('url') || '').trim(),
              headers: parseKvLines(fd.get('headers')),
            }),
      };
      const res = await callConsoleTool('console_mcp', payload);
      if (res && res.isError) {
        showNotice('err', t('common.errorPrefix', { message: extractErrorText(res, 'Save failed') }));
      } else {
        setMcpState(res.structuredContent?.snapshot || mcpState);
        mcpFormOpen = false;
        mcpEditingName = null;
        showNotice('ok', t('common.savedNotice', { path: mcpState?.configPath || 'config.toml' }));
      }
    } catch (err) {
      showNotice('err', t('common.errorPrefix', { message: err && err.message ? err.message : String(err) }));
    } finally {
      mcpBusy = false;
      updateTabChrome();
      renderMcpTab();
    }
  });

  document.getElementById('mcpContent').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-mcp-action]');
    if (!btn) return;
    const action = btn.getAttribute('data-mcp-action');
    const name = btn.getAttribute('data-name') || '';

    if (action === 'cancel-form') {
      mcpFormOpen = false;
      mcpEditingName = null;
      renderMcpTab();
      return;
    }
    if (action === 'edit') {
      const existing = (mcpState?.configuredServers || []).find((s) => s.name === name);
      if (!existing) return;
      mcpEditingName = name;
      mcpFormTransport = existing.transport;
      mcpFormOpen = true;
      renderMcpTab();
      return;
    }

    mcpBusy = true;
    renderMcpTab();
    try {
      let res;
      if (action === 'test') {
        res = await callConsoleTool('console_mcp', { action: 'test', name });
        const tr = res?.structuredContent?.testResult;
        if (tr) mcpTestResults[name] = tr;
      } else if (action === 'enable' || action === 'disable' || action === 'remove' || action === 'release') {
        res = await callConsoleTool('console_mcp', { action, name });
        if (!res?.isError && res?.structuredContent?.snapshot) {
          setMcpState(res.structuredContent.snapshot);
          showNotice('ok', extractErrorText(res, 'Updated'));
        }
      } else if (action === 'restore') {
        res = await callConsoleTool('console_mcp', { action: 'restore' });
        if (!res?.isError && res?.structuredContent?.snapshot) {
          setMcpState(res.structuredContent.snapshot);
          showNotice('ok', extractErrorText(res, 'Restored'));
        }
      } else if (action === 'adopt-disable' || action === 'adopt-keep') {
        res = await callConsoleTool('console_mcp', {
          action: 'adopt',
          name,
          disableInAgy: action === 'adopt-disable',
          workspaceDir: btn.getAttribute('data-ws') || undefined,
          sourceConfigPath: btn.getAttribute('data-src') || undefined,
        });
        if (!res?.isError && res?.structuredContent?.snapshot) {
          setMcpState(res.structuredContent.snapshot);
          showNotice('ok', extractErrorText(res, 'Adopted'));
        }
      }
      if (res && res.isError && action !== 'test') {
        showNotice('err', t('common.errorPrefix', { message: extractErrorText(res, 'Action failed') }));
      }
    } catch (err) {
      showNotice('err', t('common.errorPrefix', { message: err && err.message ? err.message : String(err) }));
    } finally {
      mcpBusy = false;
      updateTabChrome();
      renderMcpTab();
    }
  });

  // ToolPacks Tab Events
  document.getElementById('tbInstallCustomToggleBtn').addEventListener('click', () => {
    tbCustomFormOpen = !tbCustomFormOpen;
    renderToolboxesTab();
  });
  document.getElementById('tbRefreshBtn').addEventListener('click', () => void loadToolboxesTab());
  document.getElementById('tbCheckUpdatesBtn').addEventListener('click', async () => {
    tbBusy = true;
    renderToolboxesTab();
    try {
      const res = await callConsoleTool('console_toolbox', { action: 'check_updates' });
      const checks = res?.structuredContent?.checks || [];
      tbUpdateChecks = {};
      let updates = 0;
      for (const c of checks) {
        tbUpdateChecks[c.id] = c;
        if (c.updateAvailable) updates++;
      }
      showNotice(updates > 0 ? 'warn' : 'ok', t('tb.checkComplete', { count: checks.length, updates }));
    } catch (err) {
      showNotice('err', t('common.errorPrefix', { message: err && err.message ? err.message : String(err) }));
    } finally {
      tbBusy = false;
      renderToolboxesTab();
    }
  });
  document.getElementById('tbUpdateAllBtn').addEventListener('click', async () => {
    tbBusy = true;
    renderToolboxesTab();
    try {
      const res = await callConsoleTool('console_toolbox', { action: 'update', all: true });
      if (res?.structuredContent?.list) setTbState(res.structuredContent.list);
      tbUpdateChecks = {};
      if (res?.isError) {
        showNotice('err', extractErrorText(res, 'Update failed'));
      } else {
        maybeShowReloadNotice(res?.structuredContent?.reloadOutcomes, extractErrorText(res, 'Updated'));
      }
    } catch (err) {
      showNotice('err', t('common.errorPrefix', { message: err && err.message ? err.message : String(err) }));
    } finally {
      tbBusy = false;
      updateTabChrome();
      renderToolboxesTab();
    }
  });

  document.getElementById('tbContent').addEventListener('submit', async (e) => {
    const customForm = e.target.closest('#tbCustomForm');
    if (customForm) {
      e.preventDefault();
      const fd = new FormData(customForm);
      tbBusy = true;
      renderToolboxesTab();
      try {
        const res = await callConsoleTool('console_toolbox', {
          action: 'install',
          specifier: String(fd.get('specifier') || '').trim(),
          id: String(fd.get('id') || '').trim() || undefined,
          preset: String(fd.get('preset') || '').trim() || undefined,
        });
        if (res?.isError) {
          showNotice('err', extractErrorText(res, 'Install failed'));
        } else {
          if (res?.structuredContent?.list) setTbState(res.structuredContent.list);
          tbCustomFormOpen = false;
          maybeShowReloadNotice(res?.structuredContent?.reloadOutcomes, extractErrorText(res, 'Installed'));
        }
      } catch (err) {
        showNotice('err', t('common.errorPrefix', { message: err && err.message ? err.message : String(err) }));
      } finally {
        tbBusy = false;
        updateTabChrome();
        renderToolboxesTab();
      }
      return;
    }

    const filterForm = e.target.closest('.tb-filter-form');
    if (filterForm) {
      e.preventDefault();
      const id = filterForm.getAttribute('data-id');
      const fd = new FormData(filterForm);
      tbBusy = true;
      renderToolboxesTab();
      try {
        const res = await callConsoleTool('console_toolbox', {
          action: 'config',
          id,
          preset: String(fd.get('preset') || '').trim() || null,
          commands: String(fd.get('commands') || '').trim() || null,
          include: String(fd.get('include') || '').trim() || null,
          exclude: String(fd.get('exclude') || '').trim() || null,
        });
        if (res?.isError) {
          showNotice('err', extractErrorText(res, 'Config failed'));
        } else {
          if (res?.structuredContent?.list) setTbState(res.structuredContent.list);
          tbFilterOpenId = null;
          maybeShowReloadNotice(res?.structuredContent?.reloadOutcomes, extractErrorText(res, 'Saved'));
        }
      } catch (err) {
        showNotice('err', t('common.errorPrefix', { message: err && err.message ? err.message : String(err) }));
      } finally {
        tbBusy = false;
        updateTabChrome();
        renderToolboxesTab();
      }
    }
  });

  document.getElementById('tbContent').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-tb-action]');
    if (!btn) return;
    const action = btn.getAttribute('data-tb-action');
    const id = btn.getAttribute('data-id') || '';

    if (action === 'cancel-custom') {
      tbCustomFormOpen = false;
      renderToolboxesTab();
      return;
    }
    if (action === 'toggle-filters') {
      tbFilterOpenId = tbFilterOpenId === id ? null : id;
      renderToolboxesTab();
      return;
    }

    tbBusy = true;
    renderToolboxesTab();
    try {
      let res;
      if (action === 'install-official') {
        res = await callConsoleTool('console_toolbox', {
          action: 'install',
          specifier: btn.getAttribute('data-spec') || '',
        });
      } else if (action === 'update') {
        res = await callConsoleTool('console_toolbox', { action: 'update', id });
        delete tbUpdateChecks[id];
      } else if (action === 'enable' || action === 'disable' || action === 'uninstall') {
        res = await callConsoleTool('console_toolbox', { action, id });
      }
      if (res?.structuredContent?.list) setTbState(res.structuredContent.list);
      if (res?.isError) {
        showNotice('err', extractErrorText(res, 'Action failed'));
      } else if (res) {
        maybeShowReloadNotice(res?.structuredContent?.reloadOutcomes, extractErrorText(res, 'Updated'));
      }
    } catch (err) {
      showNotice('err', t('common.errorPrefix', { message: err && err.message ? err.message : String(err) }));
    } finally {
      tbBusy = false;
      updateTabChrome();
      renderToolboxesTab();
    }
  });

  // Settings Tab Events
  document.getElementById('settingsRefreshBtn').addEventListener('click', () => void loadSettingsTab());
  document.getElementById('settingsContent').addEventListener('change', (e) => {
    const el = e.target.closest('[data-setting-key]');
    if (!el || !settingsState) return;
    const key = el.getAttribute('data-setting-key');
    const spec = (settingsState.entries || []).find((x) => x.key === key);
    if (!spec) return;
    if (spec.type === 'boolean') {
      settingsDraft[key] = Boolean(el.checked);
      renderSettingsTab();
    } else if (spec.type === 'integer') {
      settingsDraft[key] = el.value === '' ? null : Number(el.value);
    } else if (spec.type === 'string[]') {
      settingsDraft[key] = String(el.value || '')
        .split(/[\\r\\n,]/)
        .map((s) => s.trim())
        .filter(Boolean);
    } else {
      settingsDraft[key] = el.value;
    }
  });

  document.getElementById('settingsSaveBtn').addEventListener('click', async () => {
    if (!settingsState) return;
    // Capture latest text/textarea values in case user clicked Save before blur
    for (const el of document.querySelectorAll('#settingsContent [data-setting-key]')) {
      const key = el.getAttribute('data-setting-key');
      const spec = (settingsState.entries || []).find((x) => x.key === key);
      if (!spec) continue;
      if (spec.type === 'boolean') settingsDraft[key] = Boolean(el.checked);
      else if (spec.type === 'integer') settingsDraft[key] = el.value === '' ? null : Number(el.value);
      else if (spec.type === 'string[]') {
        settingsDraft[key] = String(el.value || '')
          .split(/[\\r\\n,]/)
          .map((s) => s.trim())
          .filter(Boolean);
      } else settingsDraft[key] = el.value;
    }

    settingsBusy = true;
    renderSettingsTab();
    try {
      const res = await callConsoleTool('console_config', { action: 'patch', patch: settingsDraft });
      if (res?.isError) {
        showNotice('err', t('common.errorPrefix', { message: extractErrorText(res, 'Save failed') }));
      } else {
        if (res?.structuredContent?.config) {
          settingsState = res.structuredContent.config;
          const nextLocale = settingsState.values && settingsState.values['ui.locale'];
          if (nextLocale && nextLocale !== 'auto') {
            const matched = resolveLocale(nextLocale);
            if (matched) {
              window.__nkUserPickedLocale = true;
              currentLocale = matched;
              syncLocaleSelect();
            }
          }
        }
        maybeShowReloadNotice(
          res?.structuredContent?.reloadOutcomes,
          t('common.savedNotice', { path: settingsState?.configPath || 'config.toml' }),
        );
      }
    } catch (err) {
      showNotice('err', t('common.errorPrefix', { message: err && err.message ? err.message : String(err) }));
    } finally {
      settingsBusy = false;
      renderAll();
    }
  });

  document.getElementById('settingsResetBtn').addEventListener('click', async () => {
    settingsBusy = true;
    renderSettingsTab();
    try {
      const res = await callConsoleTool('console_config', { action: 'reset' });
      if (res?.isError) {
        showNotice('err', t('common.errorPrefix', { message: extractErrorText(res, 'Reset failed') }));
      } else if (res?.structuredContent?.config) {
        settingsState = res.structuredContent.config;
        settingsDraft = {};
        for (const e of settingsState.entries || []) {
          settingsDraft[e.key] = Array.isArray(e.value) ? [...e.value] : e.value;
        }
        maybeShowReloadNotice(
          res?.structuredContent?.reloadOutcomes,
          t('common.savedNotice', { path: settingsState.configPath }),
        );
      }
    } catch (err) {
      showNotice('err', t('common.errorPrefix', { message: err && err.message ? err.message : String(err) }));
    } finally {
      settingsBusy = false;
      renderAll();
    }
  });

  // Draggable split-pane layout controller (Monitor tab — preserved unchanged)
  (function initResizableLayout() {
    const WIDE_BREAKPOINT = 780;
    const MIN_LEFT_W = 240;
    const MIN_RIGHT_W = 280;
    const MIN_PANEL_H = 84;
    const MAX_NARROW_H = 900;
    const DEFAULT_LEFT_PCT = 37;
    const DEFAULT_GROWS = [1.32, 1.25, 0.58];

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
    if (activeTab === 'monitor' && agg && agg.activeCallsCount > 0 && !document.hidden) {
      render();
    }
  }, 250);

  syncLocaleSelect();
  render();

  // MCP Apps handshake
  sendRpc('ui/initialize', {
    appInfo: { name: 'nanoneko-sandbox-console', version: SERVER_VERSION },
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
