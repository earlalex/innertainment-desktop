/**
 * shared/foundation-sync/searchable-select.mjs
 *
 * Universal Searchable Combobox & Long-List Autocomplete Engine (Zero Dependencies).
 * Shared bidirectionally across:
 *   - Foundation Core    (`foundation-main`)
 *   - Foundation Studio  (`foundation-studio`)
 *   - Foundation Manager (`foundation-manager`)
 *   - Brand Desktop Apps (`innertainment-desktop` & Companion App Shell)
 *
 * Guarantees:
 *  1. Preserves every native `<select>` element's `id`, `name`, `.value`, and `change` listeners
 *     so existing application code and automated tests continue working with zero regressions.
 *  2. Upgrades every site/project/module selector and any `<select>` with >= 4 options into a
 *     keyboard-first searchable combobox with live fuzzy autocomplete suggestions (`↑`/`↓`/`Enter`/`Tab`/`Esc`).
 *  3. Automatically attaches compact inline search + live autocomplete suggestion bars above long
 *     tables, file trees, activity feeds, and item lists (`>= 5` rows/items) — hidden cleanly when short.
 */

export const SEARCHABLE_SELECT_VERSION = '1.1.0';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Pure fuzzy + prefix + multi-token matcher for autocomplete suggestions.
 */
export function scoreAutocompleteMatch(query, label, extra = '') {
  const q = String(query || '').trim().toLowerCase();
  const text = String(label || '').trim();
  const hay = `${text} ${extra || ''}`.toLowerCase();
  if (!q) return { matched: true, score: 1 };

  const textLower = text.toLowerCase();
  if (textLower === q) return { matched: true, score: 120 };
  if (textLower.startsWith(q)) return { matched: true, score: 105 };

  const idx = textLower.indexOf(q);
  if (idx > 0) {
    const prevCh = textLower[idx - 1];
    const boundary = /[\s\-_/.·(]/.test(prevCh);
    return { matched: true, score: boundary ? 92 : 78 };
  }

  // Multi-word token match across label + extra metadata (value/optgroup)
  const tokens = q.split(/\s+/).filter(Boolean);
  if (tokens.length > 1 && tokens.every((t) => hay.includes(t))) {
    return { matched: true, score: 74 };
  }
  if (hay.includes(q)) return { matched: true, score: 66 };

  // Acronym / initials match (e.g. "fc" -> "Fabulous Cuts", "tfe" -> "The Fabulous Experience")
  const words = textLower.split(/[^a-z0-9]+/).filter(Boolean);
  const initials = words.map((w) => w[0]).join('');
  if (q.length >= 2 && initials.includes(q)) {
    return { matched: true, score: 60 };
  }

  // Ordered fuzzy subsequence match
  let qi = 0;
  let consecutive = 0;
  let maxConsecutive = 0;
  for (let i = 0; i < textLower.length && qi < q.length; i++) {
    if (textLower[i] === q[qi]) {
      qi++;
      consecutive++;
      if (consecutive > maxConsecutive) maxConsecutive = consecutive;
    } else {
      consecutive = 0;
    }
  }
  if (qi === q.length) {
    return { matched: true, score: 35 + Math.min(20, maxConsecutive * 4) };
  }
  return { matched: false, score: 0 };
}

export function highlightMatchHtml(label, query) {
  const safe = escapeHtml(label);
  const q = String(query || '').trim();
  if (!q) return safe;
  const escapedQ = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  try {
    const re = new RegExp(`(${escapedQ})`, 'ig');
    return safe.replace(re, '<mark class="fs-ss-mark">$1</mark>');
  } catch {
    return safe;
  }
}

export function rankAutocompleteOptions(options = [], query = '', { limit = 80 } = {}) {
  const q = String(query || '').trim();
  const ranked = [];
  for (let i = 0; i < options.length; i++) {
    const opt = options[i];
    if (!opt) continue;
    const m = scoreAutocompleteMatch(q, opt.label || '', `${opt.group || ''} ${opt.value || ''} ${opt.sub || ''}`);
    if (!m.matched) continue;
    ranked.push({
      ...opt,
      score: m.score,
      origIndex: i,
      html: highlightMatchHtml(opt.label || '', q),
    });
  }
  if (q) {
    ranked.sort((a, b) => b.score - a.score || a.origIndex - b.origIndex);
  }
  return ranked.slice(0, limit);
}

const ALWAYS_SEARCH_ID_RE =
  /(site|project|module|zone|domain|jump|step|scope|country|category|provider|preset|snippet|slot|type|env|filter|genre|speed|template|target|account|owner|stage|client|branch|tier|tab|view)/i;

const ALWAYS_SITE_OR_JUMP_RE = /(site|project|module|zone|domain|jump)/i;

export function shouldEnhanceSelect(selectEl, minOptions = 4) {
  if (!selectEl || selectEl.tagName !== 'SELECT') return false;
  if (selectEl.multiple || Number(selectEl.size || 0) > 1) return false;
  if (selectEl.dataset.noSearch === 'true') return false;
  if (selectEl.dataset.searchable === 'true') return true;
  if (selectEl.classList.contains('project-select')) return true;
  const idAndClass = `${selectEl.id || ''} ${selectEl.className || ''}`;
  if (ALWAYS_SITE_OR_JUMP_RE.test(idAndClass) && selectEl.options.length >= 1) return true;
  if (ALWAYS_SEARCH_ID_RE.test(idAndClass) && selectEl.options.length >= 2) return true;
  return selectEl.options.length >= minOptions;
}

function injectStylesOnce() {
  if (typeof document === 'undefined' || document.getElementById('fs-searchable-select-styles')) return;
  const style = document.createElement('style');
  style.id = 'fs-searchable-select-styles';
  style.textContent = `
    .fs-ss-native-hidden {
      position: absolute !important;
      width: 1px !important;
      height: 1px !important;
      padding: 0 !important;
      margin: -1px !important;
      overflow: hidden !important;
      clip: rect(0, 0, 0, 0) !important;
      white-space: nowrap !important;
      border: 0 !important;
      pointer-events: none !important;
    }
    .fs-ss-trigger {
      display: inline-flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      min-height: 34px;
      padding: 6px 10px 6px 11px;
      border-radius: 8px;
      border: 1px solid var(--border-strong, var(--ca-border, var(--theme-color-border, rgba(44, 230, 230, 0.34))));
      background: var(--panel-2, var(--surface, var(--ca-surface, var(--theme-color-surface, #131A25))));
      color: var(--text, var(--ca-text, var(--theme-color-text-primary, #E8F0F8)));
      font-family: inherit;
      font-size: 12.5px;
      font-weight: 600;
      cursor: pointer;
      text-align: left;
      max-width: 100%;
      transition: border-color 0.15s ease, box-shadow 0.15s ease, background 0.15s ease;
    }
    .fs-ss-trigger:hover,
    .fs-ss-trigger[aria-expanded="true"] {
      border-color: var(--accent, var(--cyan, var(--ca-accent, var(--theme-color-primary, #2CE6E6))));
      box-shadow: 0 0 0 2px rgba(44, 230, 230, 0.14);
    }
    .fs-ss-trigger:disabled {
      opacity: 0.55;
      cursor: not-allowed;
    }
    .fs-ss-trigger-label {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      flex: 1;
      min-width: 0;
    }
    .fs-ss-trigger-caret {
      font-size: 10.5px;
      opacity: 0.72;
      flex-shrink: 0;
      display: inline-flex;
      align-items: center;
      gap: 4px;
    }
    .fs-ss-popover {
      position: fixed;
      z-index: 999999;
      background: var(--panel, var(--surface, var(--ca-surface, var(--theme-color-surface, #0E131B))));
      border: 1px solid var(--border-strong, var(--ca-border, var(--theme-color-border, rgba(44, 230, 230, 0.42))));
      border-radius: 11px;
      box-shadow: 0 18px 44px rgba(0, 0, 0, 0.58);
      overflow: hidden;
      display: flex;
      flex-direction: column;
      color: var(--text, var(--ca-text, var(--theme-color-text-primary, #E8F0F8)));
      font-family: var(--sans, system-ui, sans-serif);
    }
    .fs-ss-search-bar {
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 8px 9px;
      border-bottom: 1px solid var(--border, var(--ca-border, var(--theme-color-border, rgba(148, 178, 208, 0.18))));
      background: var(--panel-2, var(--surface, var(--ca-surface, var(--theme-color-surface, #131A25))));
    }
    .fs-ss-search-input {
      flex: 1;
      min-width: 0;
      border: 1px solid var(--border, var(--ca-border, var(--theme-color-border, rgba(148, 178, 208, 0.22))));
      border-radius: 7px;
      background: var(--bg, var(--ca-bg, var(--theme-color-background, #070A0F)));
      color: var(--text, var(--ca-text, var(--theme-color-text-primary, #E8F0F8)));
      padding: 6px 9px;
      font-size: 12.5px;
      outline: none;
    }
    .fs-ss-search-input:focus {
      border-color: var(--accent, var(--cyan, var(--ca-accent, var(--theme-color-primary, #2CE6E6))));
    }
    .fs-ss-count {
      font-family: var(--mono, monospace);
      font-size: 10px;
      color: var(--muted, var(--ca-muted, var(--theme-color-text-secondary, #8FA3B8)));
      white-space: nowrap;
    }
    .fs-ss-clear {
      border: none;
      background: transparent;
      color: var(--muted, var(--ca-muted, var(--theme-color-text-secondary, #8FA3B8)));
      cursor: pointer;
      font-size: 13px;
      padding: 2px 5px;
      border-radius: 5px;
    }
    .fs-ss-clear:hover {
      background: rgba(255, 255, 255, 0.08);
      color: var(--text, #fff);
    }
    .fs-ss-list {
      max-height: 280px;
      overflow-y: auto;
      padding: 5px;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .fs-ss-group-label {
      font-family: var(--mono, monospace);
      font-size: 10px;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: var(--muted, var(--ca-muted, var(--theme-color-text-secondary, #8FA3B8)));
      padding: 6px 8px 3px;
      font-weight: 700;
    }
    .fs-ss-opt {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      width: 100%;
      border: none;
      background: transparent;
      color: var(--text, var(--ca-text, var(--theme-color-text-primary, #E8F0F8)));
      padding: 7px 9px;
      border-radius: 7px;
      font-size: 12.5px;
      text-align: left;
      cursor: pointer;
      line-height: 1.35;
    }
    .fs-ss-opt:hover,
    .fs-ss-opt.is-highlighted {
      background: var(--accent-dim, rgba(44, 230, 230, 0.16));
      color: var(--text, #fff);
    }
    .fs-ss-opt.is-selected {
      font-weight: 700;
      color: var(--accent, var(--cyan, var(--ca-accent, var(--theme-color-primary, #2CE6E6))));
    }
    .fs-ss-opt:disabled {
      opacity: 0.45;
      cursor: not-allowed;
    }
    .fs-ss-opt-sub {
      font-size: 11px;
      color: var(--muted, var(--ca-muted, var(--theme-color-text-secondary, #8FA3B8)));
      display: block;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .fs-ss-opt-badge {
      font-family: var(--mono, monospace);
      font-size: 10px;
      padding: 2px 6px;
      border-radius: 999px;
      border: 1px solid var(--border, rgba(148, 178, 208, 0.28));
      color: var(--accent, var(--cyan, var(--ca-accent, #2CE6E6)));
      flex-shrink: 0;
      white-space: nowrap;
    }
    .fs-ss-mark {
      background: rgba(242, 184, 75, 0.28);
      color: inherit;
      border-radius: 3px;
      padding: 0 2px;
      font-weight: 700;
    }
    .fs-ss-empty {
      padding: 16px 10px;
      text-align: center;
      font-size: 12px;
      color: var(--muted, var(--ca-muted, var(--theme-color-text-secondary, #8FA3B8)));
    }
    .fs-ss-hint-bar {
      padding: 5px 9px;
      font-size: 10px;
      font-family: var(--mono, monospace);
      color: var(--muted, var(--ca-muted, var(--theme-color-text-secondary, #8FA3B8)));
      border-top: 1px solid var(--border, var(--ca-border, var(--theme-color-border, rgba(148, 178, 208, 0.14))));
      display: flex;
      justify-content: space-between;
      gap: 8px;
      background: rgba(0, 0, 0, 0.16);
    }

    /* Inline Long-List Live Search + Autocomplete Bar */
    .fs-list-filter-bar {
      display: flex;
      align-items: center;
      gap: 8px;
      margin-bottom: 8px;
      padding: 6px 8px;
      border-radius: 9px;
      border: 1px solid var(--border, var(--ca-border, var(--theme-color-border, rgba(148, 178, 208, 0.2))));
      background: var(--panel-2, var(--surface, var(--ca-surface, rgba(19, 26, 37, 0.88))));
      position: relative;
      flex-wrap: wrap;
    }
    .fs-list-filter-input-wrap {
      position: relative;
      flex: 1;
      min-width: 180px;
      display: flex;
      align-items: center;
    }
    .fs-list-filter-input {
      width: 100%;
      border: 1px solid var(--border, var(--ca-border, var(--theme-color-border, rgba(148, 178, 208, 0.2))));
      border-radius: 7px;
      background: var(--bg, var(--ca-bg, var(--theme-color-background, #070A0F)));
      color: var(--text, var(--ca-text, var(--theme-color-text-primary, #E8F0F8)));
      padding: 6px 26px 6px 10px;
      font-size: 12px;
      outline: none;
    }
    .fs-list-filter-input:focus {
      border-color: var(--accent, var(--cyan, var(--ca-accent, var(--theme-color-primary, #2CE6E6))));
    }
    .fs-list-filter-clear {
      position: absolute;
      right: 5px;
      border: none;
      background: transparent;
      color: var(--muted, var(--ca-muted, #8FA3B8));
      cursor: pointer;
      font-size: 13px;
      display: none;
    }
    .fs-list-filter-clear.visible { display: inline-flex; }
    .fs-list-filter-meta {
      font-family: var(--mono, monospace);
      font-size: 10.5px;
      color: var(--muted, var(--ca-muted, #8FA3B8));
      white-space: nowrap;
    }
    .fs-list-ac-menu {
      position: fixed;
      z-index: 999998;
      background: var(--panel, var(--surface, var(--ca-surface, var(--theme-color-surface, #0E131B))));
      border: 1px solid var(--border-strong, var(--ca-border, var(--theme-color-border, rgba(44, 230, 230, 0.4))));
      border-radius: 10px;
      box-shadow: 0 16px 40px rgba(0, 0, 0, 0.58);
      max-height: 280px;
      overflow-y: auto;
      padding: 5px;
      display: flex;
      flex-direction: column;
      gap: 2px;
      color: var(--text, var(--ca-text, var(--theme-color-text-primary, #E8F0F8)));
      font-family: var(--sans, system-ui, sans-serif);
    }
    .fs-list-hidden-item {
      display: none !important;
    }

    /* Day Theme support */
    :root[data-theme="day"] .fs-ss-trigger,
    :root[data-theme="day"] .fs-ss-popover,
    :root[data-theme="day"] .fs-ss-search-bar,
    :root[data-theme="day"] .fs-list-filter-bar,
    :root[data-theme="day"] .fs-list-ac-menu {
      background: #FFFFFF;
      color: #0F172A;
      border-color: rgba(15, 23, 42, 0.18);
    }
    :root[data-theme="day"] .fs-ss-search-input,
    :root[data-theme="day"] .fs-list-filter-input {
      background: #F8FAFC;
      color: #0F172A;
      border-color: rgba(15, 23, 42, 0.18);
    }
    :root[data-theme="day"] .fs-ss-opt {
      color: #0F172A;
    }
    :root[data-theme="day"] .fs-ss-opt:hover,
    :root[data-theme="day"] .fs-ss-opt.is-highlighted {
      background: rgba(37, 99, 235, 0.12);
      color: #0F172A;
    }
  `;
  document.head.appendChild(style);
}

function readSelectOptions(selectEl) {
  const out = [];
  for (const child of Array.from(selectEl.children)) {
    if (child.tagName === 'OPTGROUP') {
      const grp = child.label || '';
      for (const opt of Array.from(child.children)) {
        if (opt.tagName === 'OPTION') {
          out.push({
            value: opt.value,
            label: opt.textContent?.trim() || opt.value,
            group: grp,
            disabled: Boolean(opt.disabled),
          });
        }
      }
    } else if (child.tagName === 'OPTION') {
      out.push({
        value: child.value,
        label: child.textContent?.trim() || child.value,
        group: '',
        disabled: Boolean(child.disabled),
      });
    }
  }
  return out;
}

/**
 * Mounts universal searchable comboboxes on all qualifying `<select>` elements
 * plus live search + autocomplete bars above long scrollable tables & lists.
 */
export function mountSearchableDropdowns({
  root = typeof document !== 'undefined' ? document.body : null,
  minOptions = 4,
  minListItems = 5,
  enableLongLists = true,
} = {}) {
  if (!root || typeof document === 'undefined') {
    return { scan: () => {}, destroy: () => {} };
  }

  injectStylesOnce();

  let activePopover = null;
  const enhancedSelects = new Map();
  const enhancedLists = new Map();

  function closeActivePopover(restoreFocus = false) {
    if (!activePopover) return;
    const { popover, trigger, cleanup } = activePopover;
    activePopover = null;
    cleanup?.();
    popover?.remove();
    if (trigger) {
      trigger.setAttribute('aria-expanded', 'false');
      if (restoreFocus) trigger.focus?.();
    }
  }

  function openSelectPopover(selectEl, trigger) {
    if (selectEl.disabled) return;
    if (activePopover && activePopover.selectEl === selectEl) {
      closeActivePopover(true);
      return;
    }
    closeActivePopover(false);

    const popover = document.createElement('div');
    popover.className = 'fs-ss-popover';
    popover.setAttribute('role', 'dialog');
    popover.innerHTML = `
      <div class="fs-ss-search-bar">
        <input type="text" class="fs-ss-search-input" placeholder="🔍 Search options &amp; autocomplete…" autocomplete="off" data-lpignore="true" />
        <span class="fs-ss-count"></span>
        <button type="button" class="fs-ss-clear" title="Clear search" aria-label="Clear search">✕</button>
      </div>
      <div class="fs-ss-list" role="listbox"></div>
      <div class="fs-ss-hint-bar">
        <span>↑↓ Navigate · Enter/Tab Pick</span>
        <span>Esc Close</span>
      </div>
    `;
    document.body.appendChild(popover);
    trigger.setAttribute('aria-expanded', 'true');

    const input = popover.querySelector('.fs-ss-search-input');
    const listEl = popover.querySelector('.fs-ss-list');
    const countEl = popover.querySelector('.fs-ss-count');
    const clearBtn = popover.querySelector('.fs-ss-clear');

    let highlightIdx = 0;
    let currentMatches = [];

    function positionPopover() {
      const rect = trigger.getBoundingClientRect();
      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 800;
      const width = Math.min(vw - 20, Math.max(rect.width, 270));
      const left = Math.max(10, Math.min(rect.left, vw - width - 10));
      const spaceBelow = vh - rect.bottom - 12;
      const spaceAbove = rect.top - 12;
      const openUp = spaceBelow < 240 && spaceAbove > spaceBelow;
      popover.style.width = `${Math.round(width)}px`;
      popover.style.left = `${Math.round(left)}px`;
      if (openUp) {
        popover.style.bottom = `${Math.round(vh - rect.top + 4)}px`;
        popover.style.top = 'auto';
      } else {
        popover.style.top = `${Math.round(rect.bottom + 4)}px`;
        popover.style.bottom = 'auto';
      }
    }

    function commitSelection(opt) {
      if (!opt || opt.disabled) return;
      const changed = selectEl.value !== opt.value;
      selectEl.value = opt.value;
      syncTriggerLabel(selectEl, trigger);
      closeActivePopover(true);
      if (changed) {
        selectEl.dispatchEvent(new Event('input', { bubbles: true }));
        selectEl.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }

    function renderOptions() {
      const allOpts = readSelectOptions(selectEl);
      const q = input.value;
      currentMatches = rankAutocompleteOptions(allOpts, q, { limit: 150 });
      countEl.textContent = `${currentMatches.length}/${allOpts.length}`;
      clearBtn.style.visibility = q ? 'visible' : 'hidden';

      if (!currentMatches.length) {
        listEl.innerHTML = `<div class="fs-ss-empty">No matching options for "${escapeHtml(q)}"</div>`;
        highlightIdx = -1;
        return;
      }

      // Default highlight to currently selected item when query is empty, else top match
      if (!q) {
        const selIdx = currentMatches.findIndex((o) => o.value === selectEl.value && !o.disabled);
        highlightIdx = selIdx >= 0 ? selIdx : 0;
      } else {
        highlightIdx = currentMatches.findIndex((o) => !o.disabled);
        if (highlightIdx < 0) highlightIdx = 0;
      }

      let lastGroup = '';
      listEl.innerHTML = currentMatches
        .map((o, idx) => {
          const grpHeader =
            !q && o.group && o.group !== lastGroup
              ? `<div class="fs-ss-group-label">${escapeHtml(o.group)}</div>`
              : '';
          lastGroup = o.group;
          const isSel = o.value === selectEl.value;
          const isHi = idx === highlightIdx;
          return `${grpHeader}<button type="button" class="fs-ss-opt ${isSel ? 'is-selected' : ''} ${isHi ? 'is-highlighted' : ''}" data-idx="${idx}" role="option" aria-selected="${isSel}" ${o.disabled ? 'disabled' : ''}>
            <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${o.html}${q && o.group ? ` <span style="opacity:0.55;font-size:11px;">(${escapeHtml(o.group)})</span>` : ''}</span>
            <span style="flex-shrink:0;font-size:11px;">${isSel ? '✓' : ''}</span>
          </button>`;
        })
        .join('');

      listEl.querySelectorAll('.fs-ss-opt').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          commitSelection(currentMatches[Number(btn.dataset.idx)]);
        });
      });

      const hiEl = listEl.querySelector('.fs-ss-opt.is-highlighted');
      hiEl?.scrollIntoView?.({ block: 'nearest' });
    }

    function moveHighlight(delta) {
      if (!currentMatches.length) return;
      let next = highlightIdx;
      for (let step = 0; step < currentMatches.length; step++) {
        next = (next + delta + currentMatches.length) % currentMatches.length;
        if (!currentMatches[next].disabled) break;
      }
      highlightIdx = next;
      listEl.querySelectorAll('.fs-ss-opt').forEach((el, i) => {
        const active = i === highlightIdx;
        el.classList.toggle('is-highlighted', active);
        if (active) el.scrollIntoView?.({ block: 'nearest' });
      });
    }

    input.addEventListener('input', renderOptions);
    clearBtn.addEventListener('click', () => {
      input.value = '';
      renderOptions();
      input.focus();
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        moveHighlight(1);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        moveHighlight(-1);
      } else if (e.key === 'Enter' || (e.key === 'Tab' && input.value.trim())) {
        if (highlightIdx >= 0 && currentMatches[highlightIdx]) {
          e.preventDefault();
          commitSelection(currentMatches[highlightIdx]);
        }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        closeActivePopover(true);
      }
    });

    const onDocDown = (e) => {
      if (!popover.contains(e.target) && !trigger.contains(e.target)) {
        closeActivePopover(false);
      }
    };
    const onResizeScroll = () => positionPopover();
    document.addEventListener('mousedown', onDocDown, true);
    window.addEventListener('resize', onResizeScroll, { passive: true });
    window.addEventListener('scroll', onResizeScroll, true);

    activePopover = {
      selectEl,
      trigger,
      popover,
      cleanup: () => {
        document.removeEventListener('mousedown', onDocDown, true);
        window.removeEventListener('resize', onResizeScroll);
        window.removeEventListener('scroll', onResizeScroll, true);
      },
    };

    positionPopover();
    renderOptions();
    setTimeout(() => input.focus?.(), 0);
  }

  function syncTriggerLabel(selectEl, trigger) {
    const labelEl = trigger.querySelector('.fs-ss-trigger-label');
    if (!labelEl) return;
    const selOpt = selectEl.options[selectEl.selectedIndex] || selectEl.options[0];
    labelEl.textContent = selOpt ? selOpt.textContent.trim() : 'Select…';
    trigger.disabled = Boolean(selectEl.disabled);
    trigger.hidden = Boolean(selectEl.hidden);
    trigger.style.display = selectEl.style.display === 'none' || selectEl.hidden ? 'none' : '';
    trigger.title = `${labelEl.textContent} (Click to search & autocomplete)`;
    // Keep flex/width feel aligned with the original select
    if (selectEl.classList.contains('project-select')) {
      trigger.style.flex = '1';
      trigger.style.minWidth = '200px';
    } else if (selectEl.style.flex) {
      trigger.style.flex = selectEl.style.flex;
    } else if (selectEl.style.width) {
      trigger.style.width = selectEl.style.width;
    }
    if (selectEl.style.minWidth) trigger.style.minWidth = selectEl.style.minWidth;
    if (selectEl.style.maxWidth) trigger.style.maxWidth = selectEl.style.maxWidth;
  }

  function enhanceSelect(selectEl) {
    if (enhancedSelects.has(selectEl)) {
      syncTriggerLabel(selectEl, enhancedSelects.get(selectEl).trigger);
      return;
    }
    if (!shouldEnhanceSelect(selectEl, minOptions)) return;

    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'fs-ss-trigger';
    trigger.dataset.forSelect = selectEl.id || '';
    trigger.setAttribute('aria-haspopup', 'listbox');
    trigger.setAttribute('aria-expanded', 'false');
    trigger.innerHTML = `<span class="fs-ss-trigger-label"></span><span class="fs-ss-trigger-caret">🔍 ▾</span>`;

    selectEl.classList.add('fs-ss-native-hidden');
    selectEl.dataset.ssEnhanced = '1';
    selectEl.insertAdjacentElement('afterend', trigger);

    syncTriggerLabel(selectEl, trigger);

    trigger.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openSelectPopover(selectEl, trigger);
    });
    trigger.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openSelectPopover(selectEl, trigger);
      }
    });

    const onSelectChange = () => syncTriggerLabel(selectEl, trigger);
    selectEl.addEventListener('change', onSelectChange);

    const optObserver = new MutationObserver(() => syncTriggerLabel(selectEl, trigger));
    optObserver.observe(selectEl, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['disabled', 'style', 'hidden'],
    });

    enhancedSelects.set(selectEl, { trigger, optObserver, onSelectChange });
  }

  // --- Long List & Table Autocomplete Filter Bar ---
  const LONG_LIST_SELECTORS = [
    'table.fleet-table > tbody',
    '.file-tree',
    '.activity-list',
    '#ms-posts-list',
    '#posts-list',
    '#sv-items-list',
    '#mv-items-list',
    '#sp-dns-list',
    '#ns-avail-list',
    '#pending-uploads-list',
    '#workspace-files-list',
    '#pages-list',
    '#cms-posts-list',
    '#products-list',
    '#users-list',
    '[data-filterable-list="true"]',
  ].join(',');

  function getFilterableItems(container) {
    if (container.tagName === 'TBODY') {
      return Array.from(container.children).filter((tr) => tr.tagName === 'TR');
    }
    return Array.from(container.children).filter(
      (el) => el.nodeType === 1 && !el.classList.contains('fs-list-filter-bar')
    );
  }

  function extractItemLabel(el) {
    const primary = el.querySelector('strong, .post-title, .file-row, td:first-child, a, button');
    const raw = (primary?.textContent || el.textContent || '').replace(/\s+/g, ' ').trim();
    return raw.slice(0, 72);
  }

  function hasSiblingDedicatedSearch(anchor, container) {
    if (container.id === 'sv-items-list' && document.getElementById('sv-search')) return true;
    if (container.id === 'mv-items-list' && document.getElementById('mv-search')) return true;
    const prev = anchor.previousElementSibling;
    if (prev?.classList?.contains('fs-list-filter-bar')) return true;
    if (prev?.querySelector?.('input[type="search"]:not(.fs-list-filter-input), [data-list-search="true"]')) {
      return true;
    }
    const card = anchor.closest('.card');
    if (card?.querySelector?.('[data-list-search="true"]')) return true;
    return false;
  }

  function enhanceLongList(container) {
    if (!enableLongLists || !container) return;
    if (container.closest('[data-no-list-search="true"]') || container.dataset.noListSearch === 'true') return;

    const items = getFilterableItems(container);
    const existing = enhancedLists.get(container);
    const alwaysShow = container.dataset.alwaysSearch === 'true';

    if (!existing) {
      if (!alwaysShow && items.length < minListItems) return;

      const anchor = container.tagName === 'TBODY' ? container.closest('.pane-table-scroll') || container.closest('table') : container;
      if (!anchor || !anchor.parentElement) return;
      if (hasSiblingDedicatedSearch(anchor, container)) return;

      const bar = document.createElement('div');
      bar.className = 'fs-list-filter-bar';
      bar.innerHTML = `
        <div class="fs-list-filter-input-wrap">
          <input type="text" class="fs-list-filter-input" placeholder="🔍 Quick search &amp; autocomplete (${items.length} items)…" autocomplete="off" data-lpignore="true" />
          <button type="button" class="fs-list-filter-clear" title="Clear filter" aria-label="Clear filter">✕</button>
        </div>
        <span class="fs-list-filter-meta"></span>
      `;
      anchor.parentElement.insertBefore(bar, anchor);

      const input = bar.querySelector('.fs-list-filter-input');
      const clearBtn = bar.querySelector('.fs-list-filter-clear');
      const meta = bar.querySelector('.fs-list-filter-meta');
      let acMenu = null;
      let acHi = 0;
      let acMatches = [];

      function closeAc() {
        acMenu?.remove();
        acMenu = null;
      }

      function applyFilter() {
        const q = input.value.trim();
        clearBtn.classList.toggle('visible', Boolean(q));
        const curItems = getFilterableItems(container);
        let shown = 0;
        for (const el of curItems) {
          const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
          const m = scoreAutocompleteMatch(q, text);
          el.classList.toggle('fs-list-hidden-item', Boolean(q && !m.matched));
          if (!q || m.matched) shown++;
        }
        meta.textContent = q ? `${shown} / ${curItems.length}` : `${curItems.length} items`;
        input.placeholder = `🔍 Quick search & autocomplete (${curItems.length} items)…`;
        bar.style.display = alwaysShow || curItems.length >= minListItems || q ? 'flex' : 'none';
      }

      function renderAcSuggestions() {
        const q = input.value.trim();
        if (!q) {
          closeAc();
          return;
        }
        const curItems = getFilterableItems(container);
        const seen = new Set();
        const opts = [];
        for (const el of curItems) {
          const lbl = extractItemLabel(el);
          if (!lbl || seen.has(lbl.toLowerCase())) continue;
          seen.add(lbl.toLowerCase());
          opts.push({ value: lbl, label: lbl });
        }
        acMatches = rankAutocompleteOptions(opts, q, { limit: 8 });
        if (!acMatches.length) {
          closeAc();
          return;
        }
        if (!acMenu) {
          acMenu = document.createElement('div');
          acMenu.className = 'fs-list-ac-menu';
          document.body.appendChild(acMenu);
        }
        const r = input.getBoundingClientRect();
        acMenu.style.left = `${Math.round(r.left)}px`;
        acMenu.style.top = `${Math.round(r.bottom + 4)}px`;
        acMenu.style.width = `${Math.round(Math.max(r.width, 240))}px`;
        acHi = 0;
        acMenu.innerHTML = acMatches
          .map(
            (m, i) =>
              `<button type="button" class="fs-ss-opt ${i === acHi ? 'is-highlighted' : ''}" data-ac-idx="${i}"><span>${m.html}</span></button>`
          )
          .join('');
        acMenu.querySelectorAll('.fs-ss-opt').forEach((btn) => {
          btn.addEventListener('mousedown', (e) => {
            e.preventDefault();
            const picked = acMatches[Number(btn.dataset.acIdx)];
            if (picked) {
              input.value = picked.value;
              applyFilter();
              closeAc();
            }
          });
        });
      }

      input.addEventListener('input', () => {
        applyFilter();
        renderAcSuggestions();
      });
      input.addEventListener('focus', () => {
        if (input.value.trim()) renderAcSuggestions();
      });
      input.addEventListener('blur', () => setTimeout(closeAc, 120));
      input.addEventListener('keydown', (e) => {
        if (!acMenu || !acMatches.length) {
          if (e.key === 'Escape' && input.value) {
            input.value = '';
            applyFilter();
          }
          return;
        }
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          acHi = (acHi + 1) % acMatches.length;
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          acHi = (acHi - 1 + acMatches.length) % acMatches.length;
        } else if (e.key === 'Enter' || e.key === 'Tab') {
          e.preventDefault();
          const picked = acMatches[acHi];
          if (picked) {
            input.value = picked.value;
            applyFilter();
            closeAc();
          }
          return;
        } else if (e.key === 'Escape') {
          e.preventDefault();
          closeAc();
          return;
        }
        acMenu.querySelectorAll('.fs-ss-opt').forEach((el, i) => el.classList.toggle('is-highlighted', i === acHi));
      });
      clearBtn.addEventListener('click', () => {
        input.value = '';
        applyFilter();
        closeAc();
        input.focus();
      });

      enhancedLists.set(container, { bar, applyFilter, closeAc });
      applyFilter();
    } else {
      existing.applyFilter();
    }
  }

  function scan() {
    root.querySelectorAll('select').forEach(enhanceSelect);
    if (enableLongLists) {
      root.querySelectorAll(LONG_LIST_SELECTORS).forEach(enhanceLongList);
    }
  }

  scan();

  let rafPending = false;
  const observer = new MutationObserver(() => {
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(() => {
      rafPending = false;
      scan();
    });
  });
  observer.observe(root, { childList: true, subtree: true });

  // Keep native programmatic `.value = ...` changes visually synchronized
  const syncInterval = setInterval(() => {
    enhancedSelects.forEach(({ trigger }, sel) => {
      if (!sel.isConnected) {
        trigger.remove();
        enhancedSelects.delete(sel);
      } else {
        syncTriggerLabel(sel, trigger);
      }
    });
  }, 600);

  return {
    scan,
    destroy: () => {
      clearInterval(syncInterval);
      observer.disconnect();
      closeActivePopover(false);
      enhancedSelects.forEach(({ trigger, optObserver, onSelectChange }, sel) => {
        optObserver.disconnect();
        sel.removeEventListener('change', onSelectChange);
        sel.classList.remove('fs-ss-native-hidden');
        trigger.remove();
      });
      enhancedSelects.clear();
      enhancedLists.forEach(({ bar, closeAc }) => {
        closeAc();
        bar.remove();
      });
      enhancedLists.clear();
    },
  };
}

/**
 * Attaches a floating, keyboard-navigable autocomplete suggestion menu to any
 * existing `<input>` (sidebar search, global media spotlight, shop quick-search, vault search).
 */
export function attachInputAutocomplete(
  inputEl,
  {
    getOptions = () => [],
    onSelect = null,
    limit = 10,
    minChars = 1,
    showOnFocus = false,
    fillOnSelect = false,
    emptyText = '',
  } = {}
) {
  if (!inputEl || typeof document === 'undefined') {
    return { close: () => {}, destroy: () => {} };
  }
  if (inputEl.dataset.fsAcAttached === '1') {
    return { close: () => {}, destroy: () => {} };
  }
  inputEl.dataset.fsAcAttached = '1';
  injectStylesOnce();

  let menu = null;
  let matches = [];
  let hi = 0;

  function close() {
    if (menu) {
      menu.remove();
      menu = null;
    }
    matches = [];
    hi = 0;
  }

  function positionMenu() {
    if (!menu) return;
    const r = inputEl.getBoundingClientRect();
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    const width = Math.min(vw - 20, Math.max(r.width, 280));
    const left = Math.max(10, Math.min(r.left, vw - width - 10));
    const spaceBelow = vh - r.bottom - 12;
    const openUp = spaceBelow < 200 && r.top > spaceBelow;
    menu.style.width = `${Math.round(width)}px`;
    menu.style.left = `${Math.round(left)}px`;
    if (openUp) {
      menu.style.bottom = `${Math.round(vh - r.top + 4)}px`;
      menu.style.top = 'auto';
    } else {
      menu.style.top = `${Math.round(r.bottom + 4)}px`;
      menu.style.bottom = 'auto';
    }
  }

  function pick(opt) {
    if (!opt) return;
    if (fillOnSelect) {
      inputEl.value = opt.fillValue ?? opt.label ?? opt.value ?? '';
      inputEl.dispatchEvent(new Event('input', { bubbles: true }));
    }
    close();
    if (typeof onSelect === 'function') onSelect(opt);
  }

  function render() {
    const q = String(inputEl.value || '').trim();
    if (!showOnFocus && q.length < minChars) {
      close();
      return;
    }
    const rawOpts = Array.isArray(getOptions) ? getOptions : getOptions(q) || [];
    matches = rankAutocompleteOptions(rawOpts, q, { limit });
    if (!matches.length) {
      if (!emptyText || !q) {
        close();
        return;
      }
      if (!menu) {
        menu = document.createElement('div');
        menu.className = 'fs-list-ac-menu';
        menu.setAttribute('role', 'listbox');
        document.body.appendChild(menu);
      }
      positionMenu();
      menu.innerHTML = `<div class="fs-ss-empty">${escapeHtml(emptyText)}</div>`;
      return;
    }

    if (!menu) {
      menu = document.createElement('div');
      menu.className = 'fs-list-ac-menu';
      menu.setAttribute('role', 'listbox');
      document.body.appendChild(menu);
    }
    positionMenu();
    hi = 0;

    menu.innerHTML =
      matches
        .map(
          (m, i) => `
          <button type="button" class="fs-ss-opt ${i === hi ? 'is-highlighted' : ''}" data-ac-i="${i}" role="option">
            <span style="min-width:0;flex:1;overflow:hidden;">
              <span style="display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${m.html}</span>
              ${m.sub ? `<span class="fs-ss-opt-sub">${escapeHtml(m.sub)}</span>` : ''}
            </span>
            ${m.badge ? `<span class="fs-ss-opt-badge">${escapeHtml(m.badge)}</span>` : ''}
          </button>`
        )
        .join('') +
      `<div class="fs-ss-hint-bar"><span>↑↓ Navigate · Enter/Tab Pick</span><span>Esc Close</span></div>`;

    menu.querySelectorAll('.fs-ss-opt').forEach((btn) => {
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        pick(matches[Number(btn.dataset.acI)]);
      });
    });
  }

  const onInput = () => render();
  const onFocus = () => {
    if (showOnFocus || String(inputEl.value || '').trim().length >= minChars) render();
  };
  const onBlur = () => setTimeout(close, 140);
  const onKeydown = (e) => {
    if (!menu || !matches.length) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      hi = (hi + 1) % matches.length;
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      hi = (hi - 1 + matches.length) % matches.length;
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      if (matches[hi]) {
        e.preventDefault();
        e.stopImmediatePropagation?.();
        pick(matches[hi]);
        return;
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      close();
      return;
    } else {
      return;
    }
    menu.querySelectorAll('.fs-ss-opt').forEach((el, idx) => {
      const active = idx === hi;
      el.classList.toggle('is-highlighted', active);
      if (active) el.scrollIntoView?.({ block: 'nearest' });
    });
  };
  const onScrollResize = () => positionMenu();

  inputEl.addEventListener('input', onInput);
  inputEl.addEventListener('focus', onFocus);
  inputEl.addEventListener('blur', onBlur);
  inputEl.addEventListener('keydown', onKeydown, true);
  window.addEventListener('resize', onScrollResize, { passive: true });
  window.addEventListener('scroll', onScrollResize, true);

  return {
    close,
    refresh: render,
    destroy: () => {
      close();
      delete inputEl.dataset.fsAcAttached;
      inputEl.removeEventListener('input', onInput);
      inputEl.removeEventListener('focus', onFocus);
      inputEl.removeEventListener('blur', onBlur);
      inputEl.removeEventListener('keydown', onKeydown, true);
      window.removeEventListener('resize', onScrollResize);
      window.removeEventListener('scroll', onScrollResize, true);
    },
  };
}
