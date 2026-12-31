/**
 * src/renderer/app.mjs — Innertainment Media Desktop Entertainment Controller
 * Powers Cinema Hero, Continue Watching, Watch Progress, Watchlist, Persistent Audio Dock,
 * In-App Stripe Billing, Online Connectivity Check, and Native Auto-Updater.
 */

import { mountSearchableDropdowns, attachInputAutocomplete } from './searchable-select.mjs';

const api = window.innertainmentApp;
const $ = (id) => document.getElementById(id);

let dashboard = null;
let currentAccount = null;
let authMode = 'signin';
let billingPlans = [];
let siteOrigin = 'https://innertainment.media';
let activeView = 'home';
let activeVideoFilter = 'all';
let activeLibTab = 'continue';
let searchQuery = '';
let shopSearchQuery = '';
let heroIndex = 0;
let heroTimer = null;

// Remote-Hosted Unified Player Engine (loaded dynamically from innertainment.media/player/ with offline fallback)
let playerEngine = null;
let loadedPlayerVersion = '2.0.0';
let loadedPlayerSource = 'fallback';
let activeStageController = null;
let syncStatus = null;

// Theater Player state
let activeTheaterItem = null;
let lastRecordedPos = 0;
let billingWebview = null;

// Persistent Audio Dock state (powered by Unified Audio Engine)
let audioEngine = null;
let audioDockState = { track: null, isPlaying: false, currentTime: 0, duration: 126, shuffle: false, repeat: 'off', speed: 1 };
let activeAudioItem = null;
let lastAudioSavedPos = 0;

function injectRemotePlayerCss(cssUrl, version) {
  if (!cssUrl) return;
  const href = `${cssUrl}${cssUrl.includes('?') ? '&' : '?'}v=${encodeURIComponent(version || Date.now())}`;
  let link = document.getElementById('im-remote-player-css');
  if (!link) {
    link = document.createElement('link');
    link.id = 'im-remote-player-css';
    link.rel = 'stylesheet';
    document.head.appendChild(link);
  }
  if (link.href !== href) link.href = href;
}

async function loadUnifiedPlayerEngine(status = null) {
  const remoteUrl = status?.playerEngineUrl || `${siteOrigin}/player/player-engine.js`;
  const remoteCss = status?.playerCssUrl || `${siteOrigin}/player/player-engine.css`;
  const targetVer = status?.playerVersion || '2.0.0';

  if (playerEngine && loadedPlayerSource === 'remote' && loadedPlayerVersion === targetVer) {
    return playerEngine;
  }

  // Try remote-hosted Player Engine first so upgrades on innertainment.media reflect immediately without reinstall!
  if (navigator.onLine && remoteUrl) {
    try {
      injectRemotePlayerCss(remoteCss, targetVer);
      const bustUrl = `${remoteUrl}${remoteUrl.includes('?') ? '&' : '?'}v=${encodeURIComponent(targetVer)}`;
      const mod = await import(bustUrl);
      if (mod && typeof mod.mountUnifiedMediaStage === 'function' && typeof mod.createUnifiedAudioEngine === 'function') {
        playerEngine = mod;
        loadedPlayerVersion = mod.PLAYER_ENGINE_VERSION || targetVer;
        loadedPlayerSource = 'remote';
        updateSyncBadgeUi();
        return playerEngine;
      }
    } catch {
      // Fall back cleanly to bundled local engine when offline or unreachable
    }
  }

  if (!playerEngine) {
    const fallbackMod = await import('./player-fallback/player-engine.js');
    playerEngine = fallbackMod;
    loadedPlayerVersion = fallbackMod.PLAYER_ENGINE_VERSION || '2.0.0';
    loadedPlayerSource = 'fallback';
  }
  updateSyncBadgeUi();
  return playerEngine;
}

function updateSyncBadgeUi() {
  const btn = $('btn-sync-catalog');
  if (!btn) return;
  const total = syncStatus?.totalItems || dashboard?.items?.length || 0;
  const srcLabel = syncStatus?.source === 'live' ? 'Live' : syncStatus?.source === 'cached' ? 'Cached' : 'Local';
  btn.textContent = `↻ ${srcLabel} · ${total} Titles · Player v${loadedPlayerVersion}`;
  btn.title = `Catalog source: ${srcLabel} (${total} titles) · Player Engine v${loadedPlayerVersion} (${loadedPlayerSource}). Click to sync now.`;
}

function esc(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtTime(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

function toast(msg, tone = 'info') {
  const stack = $('toast-stack');
  const el = document.createElement('div');
  el.className = `toast ${tone}`;
  el.textContent = msg;
  stack.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.25s';
    setTimeout(() => el.remove(), 260);
  }, 3800);
}

/* --------------------------------------------------------------------------
   ONLINE CONNECTIVITY GUARD (Streaming requires internet)
   -------------------------------------------------------------------------- */
async function checkConnectivity(showToast = false) {
  const pill = $('pill-network');
  const overlay = $('offline-overlay');
  const r = await api.checkConnection();
  const isOnline = Boolean(r?.online && navigator.onLine);
  if (pill) {
    pill.className = isOnline ? 'pill online' : 'pill offline';
    pill.textContent = isOnline ? '● ONLINE' : '● OFFLINE';
  }
  if (overlay) {
    overlay.classList.toggle('visible', !isOnline);
  }
  if (showToast) {
    toast(isOnline ? 'Connected to innertainment.media!' : 'Still offline — check your internet connection.', isOnline ? 'ok' : 'err');
  }
  return isOnline;
}

/* --------------------------------------------------------------------------
   VIEW NAVIGATION & RENDERING
   -------------------------------------------------------------------------- */
function switchView(view) {
  activeView = view;
  document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${view}`));
  $('main-area').scrollTop = 0;
  if (view === 'billing') mountBillingPortal(`${siteOrigin}/account`);
  if (view === 'shop') loadDesktopShop(false);
  renderAll();
}

const DESKTOP_SHOP_PAGE_SIZE = 12;
let desktopShopItems = [];
let desktopShopLoaded = false;
let desktopShopFilter = 'all';
let desktopShopVisible = DESKTOP_SHOP_PAGE_SIZE;

async function loadDesktopShop(force = false) {
  const grid = $('grid-shop');
  if (!grid || !api.shop?.list) return;
  if (!force && desktopShopLoaded && desktopShopItems.length > 0) return renderDesktopShop();
  grid.innerHTML = '<div style="color:var(--muted);font-size:13px;">Syncing official Innertainment storefront catalog…</div>';
  const res = await api.shop.list({ refresh: force }).catch(() => null);
  desktopShopItems = Array.isArray(res?.items) ? res.items : [];
  desktopShopLoaded = desktopShopItems.length > 0;
  if (force) desktopShopVisible = DESKTOP_SHOP_PAGE_SIZE;
  renderDesktopShop();
  if (force && desktopShopItems.length) {
    toast(`Synced ${desktopShopItems.length} storefront items ✓`, 'ok');
  }
}

function renderDesktopShop() {
  const grid = $('grid-shop');
  const pager = $('desktop-shop-pager');
  if (!grid) return;
  const q = (shopSearchQuery || searchQuery || '').trim().toLowerCase();
  const list = desktopShopItems.filter((p) => {
    const hay = `${p.title} ${p.category} ${p.description || ''} ${(p.tags || []).join(' ')}`.toLowerCase();
    if (desktopShopFilter === 'dfect' && !/d\.f\.e\.c\.t|character|faction|cabal|quip/i.test(hay)) return false;
    if (desktopShopFilter === 'tarot' && !/tarot|dibịa|dibia/i.test(hay)) return false;
    if (desktopShopFilter === 'academy' && !/streaming|pass|token|academy|workbook|ascended|elevate/i.test(hay)) return false;
    if (desktopShopFilter === 'music' && !/music|master|kav/i.test(hay)) return false;
    if (desktopShopFilter === 'handmade' && !p.isHandmade) return false;
    if (desktopShopFilter === 'digital' && !p.isDigital) return false;
    if (desktopShopFilter === 'physical' && p.isDigital) return false;
    if (desktopShopFilter === 'drive' && p.source !== 'google_drive') return false;
    if (q && !hay.includes(q)) return false;
    return true;
  });
  const countEl = $('shop-search-count');
  if (countEl) {
    countEl.textContent = desktopShopItems.length
      ? `${list.length} of ${desktopShopItems.length} items`
      : '';
  }
  const clearBtn = $('btn-shop-search-clear');
  if (clearBtn) clearBtn.style.display = shopSearchQuery.trim() ? 'inline-flex' : 'none';
  if (!list.length) {
    grid.innerHTML = '<div style="color:var(--muted);font-size:13px;">No products match this filter yet.</div>';
    if (pager) pager.innerHTML = '';
    return;
  }
  const visible = list.slice(0, desktopShopVisible);
  const remaining = Math.max(0, list.length - visible.length);

  grid.innerHTML = visible.map((p) => {
    const thumb = (p.images && p.images[0]) || `${siteOrigin}/assets/images/dfect-hero-chamber.jpg`;
    const cents = Number(p.pricing?.basePrice ?? p.priceCents ?? 0);
    const suffix = p.pricing?.billingInterval === 'month' ? '/mo' : (p.pricing?.billingInterval === 'year' ? '/yr' : '');
    const priceLabel = cents <= 0 ? 'FREE' : `$${(cents / 100).toFixed(2)}${suffix}`;
    const buyUrl = p.paymentLinkUrl || `${siteOrigin}/detail?id=${encodeURIComponent(p.slug || p.id)}`;
    return `
      <article class="media-card shop-card">
        <div class="media-thumb-wrap shop-thumb-wrap" data-shop-slug="${esc(p.slug || p.id)}">
          <img class="media-thumb" src="${esc(thumb)}" alt="${esc(p.title)}" loading="lazy" decoding="async" />
          <span class="thumb-badge ${p.isDigital ? '' : 'vault'}">${esc(p.category || 'SHOP')}</span>
          <span class="thumb-duration" style="color:var(--gold);">${esc(priceLabel)}</span>
        </div>
        <div class="media-body">
          <div class="media-title" data-shop-slug="${esc(p.slug || p.id)}" style="cursor:pointer;">${esc(p.title)}</div>
          <div class="media-meta">${esc(p.source === 'google_drive' ? 'Google Drive Catalog' : (p.isDigital ? 'Digital Release' : 'Print-to-Order Physical'))}${(p.images?.length || 0) > 1 ? ` · 📷 ${p.images.length}` : ''}</div>
          <div class="media-actions" style="margin-top:auto;">
            <button class="btn sm ${cents > 0 ? 'gold' : 'cyan'}" data-shop-buy="${esc(buyUrl)}" type="button">${cents <= 0 ? 'Claim Free ↗' : 'Buy Now ↗'}</button>
            <button class="btn sm" data-shop-slug="${esc(p.slug || p.id)}" type="button">Details</button>
          </div>
        </div>
      </article>
    `;
  }).join('');

  grid.querySelectorAll('[data-shop-slug]').forEach((el) => {
    el.addEventListener('click', () => {
      api.openExternal?.(`${siteOrigin}/detail?id=${encodeURIComponent(el.dataset.shopSlug)}`);
    });
  });
  grid.querySelectorAll('[data-shop-buy]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      api.openExternal?.(btn.dataset.shopBuy);
    });
  });

  if (pager) {
    pager.innerHTML = `
      <div style="font-size:12px;color:var(--muted);font-family:var(--mono);">Showing ${visible.length} of ${list.length} products</div>
      ${remaining > 0 ? `<button id="btn-desktop-shop-more" class="btn sm primary" type="button">Load More Products (+${Math.min(DESKTOP_SHOP_PAGE_SIZE, remaining)} of ${remaining} remaining)</button>` : ''}
    `;
    $('btn-desktop-shop-more')?.addEventListener('click', () => {
      desktopShopVisible += DESKTOP_SHOP_PAGE_SIZE;
      renderDesktopShop();
    });
  }
}

function getFilteredItems() {
  const items = dashboard?.items || [];
  const q = searchQuery.trim().toLowerCase();
  if (!q) return items;
  return items.filter(
    (it) =>
      String(it.title || '').toLowerCase().includes(q) ||
      String(it.subtitle || '').toLowerCase().includes(q) ||
      String(it.category || '').toLowerCase().includes(q) ||
      (it.tags || []).some((t) => String(t).toLowerCase().includes(q))
  );
}

function renderMediaCard(item) {
  const wp = item.watchProgress || { percentWatched: 0, status: 'unwatched', remainingFormatted: '' };
  const isDone = wp.status === 'completed';
  const inProg = wp.status === 'in_progress' && wp.percentWatched > 0;
  const isLocked = !item.hasAccess;

  const topBadgeClass =
    item.mediaType === 'live' ? 'thumb-badge live' : item.access !== 'free' ? 'thumb-badge vault' : 'thumb-badge';

  const statusLine = isDone
    ? `<div class="progress-caption done">✓ Watched (100%)</div>`
    : inProg
      ? `<div class="progress-caption">▶ ${wp.percentWatched}% watched · ${esc(wp.remainingFormatted)}</div>`
      : item.inWatchlist
        ? `<div class="progress-caption" style="color:var(--gold);">📌 In Watchlist · Ready to Watch</div>`
        : `<div class="progress-caption" style="color:var(--muted);">Unwatched · ${esc(item.duration)}</div>`;

  const playLabel =
    item.mediaType === 'audio'
      ? '🎵 Listen'
      : inProg
        ? `▶ Resume (${wp.resumeLabel})`
        : isDone
          ? '↻ Watch Again'
          : isLocked
            ? '▶ Preview / Unlock'
            : '▶ Watch';

  return `
    <article class="media-card" data-card-id="${esc(item.id)}">
      <div class="media-thumb-wrap" data-play="${esc(item.id)}">
        <img class="media-thumb" src="${esc(item.thumbnail)}" alt="${esc(item.title)}" loading="lazy" decoding="async" />
        <span class="${topBadgeClass}">${esc(item.badge)}</span>
        ${isDone ? `<span class="thumb-badge watched">✓ WATCHED</span>` : ''}
        <span class="thumb-duration">${esc(item.duration)}</span>
        ${
          wp.percentWatched > 0
            ? `<div class="thumb-progress-track"><div class="thumb-progress-fill ${isDone ? 'done' : ''}" style="width:${wp.percentWatched}%;"></div></div>`
            : ''
        }
      </div>
      <div class="media-body">
        <div class="media-title" data-play="${esc(item.id)}">${esc(item.title)}</div>
        <div class="media-meta">${esc(item.subtitle)}</div>
        ${statusLine}
        <div class="media-actions">
          <button class="btn sm ${isLocked ? 'gold' : 'primary'}" data-play="${esc(item.id)}" type="button">${playLabel}</button>
          <button class="btn sm" data-wl="${esc(item.id)}" type="button" title="Toggle Watchlist">${item.inWatchlist ? '✓ Listed' : '+ List'}</button>
          <button class="btn sm" data-done="${esc(item.id)}" type="button" title="${isDone ? 'Reset watch progress' : 'Mark as Watched'}">${isDone ? '↺' : '✓'}</button>
        </div>
      </div>
    </article>
  `;
}

function wireCardActions(container) {
  if (!container) return;
  container.querySelectorAll('[data-play]').forEach((el) =>
    el.addEventListener('click', () => {
      const item = (dashboard?.items || []).find((x) => x.id === el.dataset.play);
      if (!item) return;
      if (item.mediaType === 'audio') playAudioItem(item);
      else openTheater(item);
    })
  );
  container.querySelectorAll('[data-wl]').forEach((el) =>
    el.addEventListener('click', async () => {
      const r = await api.toggleWatchlist(el.dataset.wl);
      dashboard = r.dashboard;
      renderAll();
      toast(r.inWatchlist ? 'Added to Your Watchlist (To Watch)' : 'Removed from Watchlist', 'ok');
    })
  );
  container.querySelectorAll('[data-done]').forEach((el) =>
    el.addEventListener('click', async () => {
      const item = (dashboard?.items || []).find((x) => x.id === el.dataset.done);
      if (!item) return;
      if (item.watchProgress?.status === 'completed') {
        dashboard = await api.resetProgress(item.id);
        toast(`Reset progress for "${item.title}"`, 'info');
      } else {
        dashboard = await api.markCompleted(item.id, item.durationSeconds);
        toast(`Marked "${item.title}" as Watched ✓`, 'ok');
      }
      renderAll();
    })
  );
}

function renderHero() {
  const slides = (dashboard?.items || []).filter((x) => x.heroFeatured);
  if (!slides.length) return;
  if (heroIndex >= slides.length) heroIndex = 0;
  const item = slides[heroIndex];

  $('hero-img').src = item.thumbnail;
  $('hero-kicker').textContent = item.badge || 'INNERTAINMENT ORIGINAL';
  $('hero-title').textContent = item.title;
  $('hero-desc').textContent = item.description;

  const wp = item.watchProgress || {};
  $('btn-hero-play').textContent =
    item.mediaType === 'audio'
      ? '🎵 Listen Now'
      : wp.status === 'in_progress' && wp.percentWatched > 0
        ? `▶ Resume (${wp.resumeLabel})`
        : wp.status === 'completed'
          ? '↻ Watch Again'
          : '▶ Watch Now';
  $('btn-hero-watchlist').textContent = item.inWatchlist ? '✓ In Watchlist' : '+ Add to Watchlist';

  const pill = $('hero-progress-pill');
  if (wp.percentWatched > 0) {
    pill.style.display = 'inline-flex';
    pill.textContent = wp.status === 'completed' ? '✓ WATCHED (100%)' : `${wp.percentWatched}% WATCHED · ${wp.remainingFormatted}`;
  } else {
    pill.style.display = 'none';
  }

  $('btn-hero-play').onclick = () => (item.mediaType === 'audio' ? playAudioItem(item) : openTheater(item));
  $('btn-hero-watchlist').onclick = async () => {
    const r = await api.toggleWatchlist(item.id);
    dashboard = r.dashboard;
    renderAll();
    toast(r.inWatchlist ? 'Added to Watchlist' : 'Removed from Watchlist', 'ok');
  };

  $('hero-dots').innerHTML = slides
    .map((_, i) => `<button class="hero-dot ${i === heroIndex ? 'active' : ''}" data-hdot="${i}" type="button"></button>`)
    .join('');
  $('hero-dots').querySelectorAll('[data-hdot]').forEach((b) =>
    b.addEventListener('click', () => {
      heroIndex = Number(b.dataset.hdot);
      renderHero();
    })
  );
}

function renderAll() {
  if (!dashboard) return;
  const items = getFilteredItems();
  const stats = dashboard.stats;
  const prof = dashboard.profile;

  // Sidebar & topbar indicators
  const tierLabel =
    prof.planTier === 'ascended_master'
      ? '👑 ASCENDED MASTER'
      : prof.planTier === 'all_access'
        ? '✦ ALL-ACCESS PASS'
        : 'FREE TIER';
  $('pill-plan-tier').textContent = tierLabel;
  $('badge-originals').textContent = String((dashboard.items || []).filter((x) => x.section === 'originals').length);
  $('badge-watchlist').textContent = String(stats.watchlistCount);
  $('sb-pct').textContent = `${stats.overallCompletionPercent}%`;
  $('sb-bar').style.width = `${stats.overallCompletionPercent}%`;
  $('sb-stats').textContent = `${stats.completedCount} watched · ${stats.inProgressCount} in progress · ${stats.totalWatchFormatted} watched`;

  // Active-view-only rendering (5x faster tab switches, zero hidden DOM churn!)
  if (activeView === 'home') {
    renderHero();

    const cwWrap = $('home-continue-wrap');
    const cwRail = $('home-continue-rail');
    if (dashboard.continueWatching.length) {
      cwWrap.style.display = 'block';
      cwRail.innerHTML = dashboard.continueWatching.map(renderMediaCard).join('');
      wireCardActions(cwRail);
    } else {
      cwWrap.style.display = 'none';
    }

    const fyWrap = $('home-foryou-wrap');
    const fyRail = $('home-foryou-rail');
    const recItems = !searchQuery.trim() && Array.isArray(dashboard.recommendedForYou) ? dashboard.recommendedForYou : [];
    if (fyWrap && fyRail) {
      if (recItems.length) {
        fyWrap.style.display = 'block';
        fyRail.innerHTML = recItems.map(renderMediaCard).join('');
        wireCardActions(fyRail);
      } else {
        fyWrap.style.display = 'none';
      }
    }

    const origRail = $('home-originals-rail');
    origRail.innerHTML = items.filter((x) => x.section === 'originals').map(renderMediaCard).join('');
    wireCardActions(origRail);

    const podRail = $('home-podcasts-rail');
    podRail.innerHTML = items.filter((x) => x.section === 'podcasts' || x.section === 'audio').slice(0, 18).map(renderMediaCard).join('');
    wireCardActions(podRail);

    const wlRail = $('home-watchlist-rail');
    if (dashboard.toWatch.length) {
      wlRail.innerHTML = dashboard.toWatch.map(renderMediaCard).join('');
      wireCardActions(wlRail);
    } else {
      wlRail.innerHTML = `<div style="color:var(--muted);font-size:13px;padding:12px 0;">Your Watchlist is empty. Click "+ List" on any video, podcast, or Original to queue it here.</div>`;
    }
    return;
  }

  if (activeView === 'originals') {
    const gOrig = $('grid-originals');
    gOrig.innerHTML = items.filter((x) => x.section === 'originals').map(renderMediaCard).join('');
    wireCardActions(gOrig);
    return;
  }

  if (activeView === 'videos') {
    const gVid = $('grid-videos');
    let vidItems = items.filter((x) => x.section === 'videos' || x.section === 'shorts' || x.section === 'originals');
    if (activeVideoFilter === 'full') vidItems = vidItems.filter((x) => x.section !== 'shorts');
    else if (activeVideoFilter === 'shorts') vidItems = vidItems.filter((x) => x.section === 'shorts');
    else if (activeVideoFilter === 'unwatched') vidItems = vidItems.filter((x) => x.watchProgress?.status !== 'completed');
    gVid.innerHTML = vidItems.length
      ? vidItems.map(renderMediaCard).join('')
      : '<div style="color:var(--muted);">No matching videos found.</div>';
    wireCardActions(gVid);
    return;
  }

  if (activeView === 'podcasts') {
    const gPod = $('grid-podcasts');
    gPod.innerHTML = items.filter((x) => x.section === 'podcasts').map(renderMediaCard).join('');
    wireCardActions(gPod);
    return;
  }

  if (activeView === 'audio') {
    const gAud = $('grid-audio');
    gAud.innerHTML = items.filter((x) => x.section === 'audio').map(renderMediaCard).join('');
    wireCardActions(gAud);
    return;
  }

  if (activeView === 'live') {
    const gLive = $('grid-live');
    gLive.innerHTML = items.filter((x) => x.section === 'live').map(renderMediaCard).join('');
    wireCardActions(gLive);
    return;
  }

  if (activeView === 'shop') {
    renderDesktopShop();
    return;
  }

  if (activeView === 'library') {
    $('library-stats-grid').innerHTML = `
      <div class="stat-card">
        <div class="stat-label">Total Time Watched</div>
        <div class="stat-value" style="color:var(--cyan);">${esc(stats.totalWatchFormatted)}</div>
        <div class="stat-sub">Across video, podcasts &amp; audio</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Watched &amp; Completed</div>
        <div class="stat-value" style="color:var(--emerald);">${stats.completedCount}</div>
        <div class="stat-sub">Of ${stats.totalCatalogCount} catalog titles</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">In Progress</div>
        <div class="stat-value" style="color:var(--gold);">${stats.inProgressCount}</div>
        <div class="stat-sub">Ready to resume anytime</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">To Watch (Watchlist)</div>
        <div class="stat-value">${stats.watchlistCount}</div>
        <div class="stat-sub">${stats.unwatchedCount} unwatched remaining</div>
      </div>
    `;
    $('lib-overall-pct').textContent = `${stats.overallCompletionPercent}% (${stats.completedCount}/${stats.totalCatalogCount})`;
    $('lib-overall-bar').style.width = `${stats.overallCompletionPercent}%`;

    const pers = dashboard.personalization || { enabled: true, topTopics: [] };
    const persToggle = $('lib-pers-toggle');
    if (persToggle) persToggle.checked = pers.enabled !== false;
    const persTopicsEl = $('lib-pers-topics');
    if (persTopicsEl) {
      persTopicsEl.innerHTML = pers.enabled === false
        ? '<span>Personalization is paused on this desktop.</span>'
        : pers.topTopics?.length
          ? pers.topTopics.map((t) => `<span class="pill" style="color:var(--cyan);border-color:rgba(44,230,230,0.35);">#${esc(t.key)}</span>`).join('')
          : '<span>Watch or bookmark titles to build your personal feed.</span>';
    }

    const gLib = $('grid-library');
    let libList = [];
    if (activeLibTab === 'continue') libList = dashboard.continueWatching;
    else if (activeLibTab === 'towatch') libList = dashboard.toWatch;
    else if (activeLibTab === 'watched') libList = dashboard.watchedHistory;
    else if (activeLibTab === 'favorites') libList = (dashboard.items || []).filter((x) => x.isFavorite);

    const emptyMsgs = {
      continue: 'No titles in progress yet — start watching any episode or podcast to track your exact resume point.',
      towatch: 'Your Watchlist is empty. Click "+ List" on any title to save it to watch later.',
      watched: 'No completed titles yet. Titles auto-mark Watched at 90% or when you click ✓.',
      favorites: 'No favorites yet. Click ♡ inside any player or the audio dock.',
    };
    gLib.innerHTML = libList.length
      ? libList.map(renderMediaCard).join('')
      : `<div style="color:var(--muted);font-size:13.5px;padding:12px 0;">${emptyMsgs[activeLibTab]}</div>`;
    wireCardActions(gLib);
    return;
  }

  // Account & Billing view
  renderDesktopAccountUi();

  const plansBox = $('billing-plans-grid');
  const emailParam = currentAccount?.email ? `?prefilled_email=${encodeURIComponent(currentAccount.email)}` : '';
  plansBox.innerHTML = billingPlans
    .map((p) => {
      const isActive = prof.planTier === p.planTier;
      return `
        <div class="plan-card ${isActive ? 'active-tier' : ''}">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <span class="pill" style="color:${p.accent};border-color:${p.accent}55;">${esc(p.badge)}</span>
            ${isActive ? `<span class="pill online">ACTIVE PLAN</span>` : ''}
          </div>
          <h3 style="margin:2px 0 0;font-size:16px;color:#fff;">${esc(p.name)}</h3>
          <div class="plan-price">${esc(p.priceLabel)}</div>
          <p style="margin:0;font-size:12.5px;color:var(--muted);line-height:1.5;">${esc(p.description)}</p>
          <ul class="plan-features">${(p.features || []).map((f) => `<li>${esc(f)}</li>`).join('')}</ul>
          <div style="margin-top:auto;display:flex;gap:8px;">
            <button class="btn ${isActive ? '' : 'gold'}" style="flex:1;" data-checkout-plan="${esc(p.id)}" type="button">
              ${isActive ? 'Manage / Renew' : 'Checkout in App →'}
            </button>
          </div>
        </div>
      `;
    })
    .join('');

  plansBox.querySelectorAll('[data-checkout-plan]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const plan = billingPlans.find((p) => p.id === btn.dataset.checkoutPlan);
      if (!plan) return;
      api.openCheckout({
        url: `${plan.stripePaymentLink}${emailParam}`,
        title: `Innertainment Media Billing — ${plan.name}`,
        planTier: plan.planTier,
      });
    })
  );
}

function renderDesktopAccountUi() {
  const topBtn = $('btn-top-billing');
  const authCard = $('desk-auth-card');
  const sumCard = $('desk-account-summary');
  const editCard = $('desk-account-editor');

  if (currentAccount) {
    const name = currentAccount.displayName || currentAccount.email?.split('@')[0] || 'Member';
    if (topBtn) {
      topBtn.textContent = `👤 ${name}`;
      topBtn.className = 'btn sm gold';
    }
    if (authCard) authCard.style.display = 'none';
    if (sumCard) sumCard.style.display = 'block';
    if (editCard) editCard.style.display = 'block';

    const av = $('da-avatar');
    if (av) {
      av.innerHTML = currentAccount.photoURL
        ? `<img src="${esc(currentAccount.photoURL)}" style="width:100%;height:100%;object-fit:cover;" alt="" />`
        : esc(name.charAt(0).toUpperCase());
    }
    if ($('da-disp-name')) $('da-disp-name').textContent = name;
    if ($('da-disp-email')) $('da-disp-email').textContent = currentAccount.email || '';

    const planNames = {
      ascended_master: 'Ascended Master ($27.95/mo)',
      all_access: 'All-Access Streaming ($4.95/mo)',
      free: 'Free Member',
    };
    if ($('da-det-plan')) $('da-det-plan').textContent = planNames[currentAccount.planTier] || 'Free Member';
    if ($('da-det-role')) $('da-det-role').textContent = String(currentAccount.role || 'subscriber').replace(/^./, (c) => c.toUpperCase());
    if ($('da-det-uid')) $('da-det-uid').textContent = `${String(currentAccount.uid || '').slice(0, 14)}…`;
    if ($('da-det-since')) {
      const dt = currentAccount.createdAt ? new Date(currentAccount.createdAt) : null;
      $('da-det-since').textContent = dt && !Number.isNaN(dt.getTime()) ? dt.toLocaleDateString() : 'Active';
    }

    if ($('prof-name') && document.activeElement !== $('prof-name')) $('prof-name').value = currentAccount.displayName || '';
    if ($('prof-bio') && document.activeElement !== $('prof-bio')) $('prof-bio').value = currentAccount.bio || '';
    if ($('prof-genre') && document.activeElement !== $('prof-genre')) $('prof-genre').value = currentAccount.favoriteGenre || '';
    if ($('prof-photo') && document.activeElement !== $('prof-photo')) $('prof-photo').value = currentAccount.photoURL || '';
  } else {
    if (topBtn) {
      topBtn.textContent = '👤 Sign In / Account';
      topBtn.className = 'btn sm cyan';
    }
    if (authCard) authCard.style.display = 'block';
    if (sumCard) sumCard.style.display = 'none';
    if (editCard) editCard.style.display = 'none';
  }
}

/* --------------------------------------------------------------------------
   CINEMA THEATER PLAYER (Remote-Upgradable Unified Player Engine v2.0+)
   -------------------------------------------------------------------------- */
function updateTheaterMetaUi(item) {
  if (!item) return;
  const wp = item.watchProgress || { positionSeconds: 0, durationSeconds: item.durationSeconds || 0, percentWatched: 0, remainingFormatted: '' };
  $('th-badge').textContent = item.badge || 'STREAM';
  $('th-title').textContent = item.title;
  $('th-sub').textContent = `${item.subtitle} · ${item.duration}`;
  $('th-desc').textContent = item.description;
  $('th-progress-text').textContent = `Watched: ${fmtTime(wp.positionSeconds)} / ${fmtTime(wp.durationSeconds || item.durationSeconds)} (${wp.percentWatched}%)`;
  $('th-remaining-text').textContent = wp.status === 'completed' ? '✓ Completed' : wp.remainingFormatted;
  $('th-progress-fill').style.width = `${wp.percentWatched}%`;
  $('btn-th-watchlist').textContent = item.inWatchlist ? '✓ In Watchlist' : '+ Watchlist';
  $('btn-th-fav').textContent = item.isFavorite ? '♥ Favorited' : '♡ Favorite';
  $('btn-th-complete').textContent = wp.status === 'completed' ? '✓ Watched' : '✓ Mark Watched';
  $('btn-th-unlock').style.display = item.hasAccess ? 'none' : 'inline-flex';
  $('btn-th-yt').style.display = item.youtubeUrl ? 'inline-flex' : 'none';
}

function getNextPlayableTheaterItem(current) {
  const list = (dashboard?.items || []).filter((x) => x.mediaType !== 'audio' && (x.youtubeId || x.videoUrl));
  const idx = list.findIndex((x) => x.id === current?.id);
  if (idx < 0 || idx + 1 >= list.length) return null;
  return list[idx + 1];
}

async function openTheater(item) {
  closeTheater(false);
  activeTheaterItem = item;
  lastRecordedPos = item.watchProgress?.positionSeconds || 0;
  updateTheaterMetaUi(item);
  $('theater-modal').classList.add('open');

  // Pause audio dock if video opens
  if (audioEngine && audioDockState.isPlaying) {
    audioEngine.pause();
  }

  const engine = await loadUnifiedPlayerEngine(syncStatus);
  const startSec =
    item.watchProgress?.status === 'completed' ? 0 : Math.max(0, Number(item.watchProgress?.positionSeconds || 0));
  const nextItem = getNextPlayableTheaterItem(item);

  activeStageController = engine.mountUnifiedMediaStage({
    stageEl: $('theater-stage'),
    controlsEl: $('theater-uplayer-controls'),
    item,
    startSeconds: startSec,
    apiOrigin: siteOrigin,
    isAuthenticated: () => Boolean(currentAccount?.uid),
    getAuthToken: async () => (api?.auth?.getIdToken ? await api.auth.getIdToken() : ''),
    onRequireAuth: (msg) => {
      toast(msg || 'Sign in to like or comment on content.', 'info');
      closeTheater(true);
      switchView('account');
    },
    onProgress: async (cur, dur) => {
      if (!activeTheaterItem) return;
      const c = Math.floor(cur || 0);
      const d = Math.floor(dur || activeTheaterItem.durationSeconds || 60);
      const delta = c > lastRecordedPos ? Math.min(10, c - lastRecordedPos) : 3;
      lastRecordedPos = c;
      dashboard = await api.recordProgress({
        itemId: activeTheaterItem.id,
        positionSeconds: c,
        durationSeconds: d,
        deltaSeconds: delta,
      });
      activeTheaterItem = dashboard.items.find((x) => x.id === activeTheaterItem.id) || activeTheaterItem;
      updateTheaterMetaUi(activeTheaterItem);
      renderAll();
    },
    onEnded: async () => {
      if (!activeTheaterItem) return;
      const dur = Math.round(activeTheaterItem.durationSeconds || 60);
      dashboard = await api.markCompleted(activeTheaterItem.id, dur);
      activeTheaterItem = dashboard.items.find((x) => x.id === activeTheaterItem.id) || activeTheaterItem;
      updateTheaterMetaUi(activeTheaterItem);
      renderAll();
      toast(`Completed "${activeTheaterItem.title}" ✓`, 'ok');
    },
    onNext: nextItem ? () => openTheater(nextItem) : null,
    onAudioFallback: (podItem) => {
      closeTheater(true);
      playAudioItem(podItem, lastRecordedPos);
      toast('Switched podcast to Audio Dock 🎧', 'ok');
    },
  });
}

function closeTheater(hideModal = true) {
  if (activeStageController) {
    try { activeStageController.destroy(); } catch { /* ignore */ }
    activeStageController = null;
  }
  $('theater-stage').innerHTML = '';
  if ($('theater-uplayer-controls')) $('theater-uplayer-controls').innerHTML = '';
  activeTheaterItem = null;
  if (hideModal) $('theater-modal').classList.remove('open');
}

/* --------------------------------------------------------------------------
   PERSISTENT AUDIO DOCK (Remote-Upgradable Unified Audio Engine)
   -------------------------------------------------------------------------- */
function getPlayableAudioTracks() {
  return (dashboard?.items || []).filter((x) => Boolean(x.audioUrl || x.remoteAudioUrl));
}

function syncAudioDockFromState(st) {
  audioDockState = st;
  const track = st.track || activeAudioItem || getPlayableAudioTracks()[0];
  if (track) {
    activeAudioItem = (dashboard?.items || []).find((x) => x.id === track.id) || track;
    $('dock-cover').src = activeAudioItem.thumbnail;
    $('dock-title').textContent = activeAudioItem.title;
    $('dock-artist').textContent = activeAudioItem.subtitle;
    $('dock-fav').textContent = activeAudioItem.isFavorite ? '♥' : '♡';
  }
  $('dock-play').textContent = st.isPlaying ? '⏸ Pause' : '▶ Play';
  const cur = st.currentTime || 0;
  const dur = st.duration || activeAudioItem?.durationSeconds || 126;
  $('dock-cur').textContent = fmtTime(cur);
  $('dock-dur').textContent = fmtTime(dur);
  $('dock-scrub').value = String(dur > 0 ? Math.min(100, Math.round((cur / dur) * 100)) : 0);

  if ($('dock-shuffle')) {
    $('dock-shuffle').style.borderColor = st.shuffle ? 'var(--cyan)' : '';
    $('dock-shuffle').style.color = st.shuffle ? 'var(--cyan)' : '';
    $('dock-shuffle').title = `Shuffle: ${st.shuffle ? 'On' : 'Off'}`;
  }
  if ($('dock-repeat')) {
    $('dock-repeat').textContent = st.repeat === 'one' ? '🔂' : '🔁';
    $('dock-repeat').style.borderColor = st.repeat !== 'off' ? 'var(--cyan)' : '';
    $('dock-repeat').style.color = st.repeat !== 'off' ? 'var(--cyan)' : '';
    $('dock-repeat').title = `Repeat: ${st.repeat}`;
  }
  if ($('dock-speed')) $('dock-speed').value = String(st.speed || 1);
}

function playAudioItem(item, startAtOverride = null) {
  if (!audioEngine || !item) return;
  const tracks = getPlayableAudioTracks();
  const resume =
    startAtOverride !== null
      ? startAtOverride
      : item.watchProgress?.status === 'completed'
        ? 0
        : item.watchProgress?.positionSeconds || 0;
  lastAudioSavedPos = resume;
  audioEngine.playTrack(item, tracks, resume);
}

async function initAudioDock() {
  const engine = await loadUnifiedPlayerEngine(syncStatus);
  audioEngine = engine.createUnifiedAudioEngine({
    onStateChange: (st) => syncAudioDockFromState(st),
    onProgress: async (track, cur, dur) => {
      if (!track) return;
      const delta = cur > lastAudioSavedPos ? Math.min(10, cur - lastAudioSavedPos) : 4;
      lastAudioSavedPos = cur;
      dashboard = await api.recordProgress({
        itemId: track.id,
        positionSeconds: cur,
        durationSeconds: dur || track.durationSeconds || 126,
        deltaSeconds: delta,
      });
      renderAll();
    },
  });
  audioEngine.setVolume(0.9);
  const tracks = getPlayableAudioTracks();
  audioEngine.setQueue(tracks);
  if (tracks[0]) {
    activeAudioItem = tracks[0];
    $('dock-cover').src = tracks[0].thumbnail;
    $('dock-title').textContent = tracks[0].title;
    $('dock-artist').textContent = tracks[0].subtitle;
    $('dock-fav').textContent = tracks[0].isFavorite ? '♥' : '♡';
  }

  $('dock-play').addEventListener('click', () => {
    if (!audioDockState.track) {
      const list = getPlayableAudioTracks();
      if (list[0]) playAudioItem(list[0]);
      return;
    }
    audioEngine.togglePlay();
  });
  $('dock-prev')?.addEventListener('click', () => audioEngine.prev());
  $('dock-next')?.addEventListener('click', () => audioEngine.next());
  $('dock-shuffle')?.addEventListener('click', () => audioEngine.toggleShuffle());
  $('dock-repeat')?.addEventListener('click', () => audioEngine.cycleRepeat());
  $('dock-speed')?.addEventListener('change', (e) => audioEngine.setSpeed(e.target.value));
  $('dock-back15').addEventListener('click', () => audioEngine.seek(Math.max(0, (audioDockState.currentTime || 0) - 15)));
  $('dock-fwd15').addEventListener('click', () => audioEngine.seek(Math.min(audioDockState.duration || 126, (audioDockState.currentTime || 0) + 15)));
  $('dock-scrub').addEventListener('input', (e) => {
    const dur = audioDockState.duration || activeAudioItem?.durationSeconds || 126;
    audioEngine.seek((Number(e.target.value) / 100) * dur);
  });
  $('dock-vol').addEventListener('input', (e) => audioEngine.setVolume(Number(e.target.value)));
  $('dock-fav').addEventListener('click', async () => {
    if (!activeAudioItem) return;
    const r = await api.toggleFavorite(activeAudioItem.id);
    dashboard = r.dashboard;
    activeAudioItem = dashboard.items.find((x) => x.id === activeAudioItem.id) || activeAudioItem;
    $('dock-fav').textContent = r.isFavorite ? '♥' : '♡';
    renderAll();
  });
}

/* --------------------------------------------------------------------------
   IN-APP BILLING & ACCOUNT PORTAL WEBVIEW
   -------------------------------------------------------------------------- */
function mountBillingPortal(url) {
  const host = $('billing-webview-host');
  if (!host) return;
  if (!billingWebview) {
    host.innerHTML = '';
    const wv = document.createElement('webview');
    wv.setAttribute('partition', 'persist:innertainment-member');
    wv.setAttribute('src', url);
    wv.setAttribute('allowpopups', 'true');
    wv.style.width = '100%';
    wv.style.height = '100%';
    host.appendChild(wv);
    billingWebview = wv;
  } else if (url) {
    billingWebview.loadURL(url);
  }
}

/* --------------------------------------------------------------------------
   IN-APP AUTO-UPDATER
   -------------------------------------------------------------------------- */
function initAppUpdaterUi(currentVersion) {
  const btn = $('btn-app-update');
  if (!btn || !api.updater) return;
  let pending = null;
  let busy = false;
  btn.textContent = `v${currentVersion} · ↻ Updates`;

  api.updater.onProgress((p) => {
    if (p.phase === 'downloading') btn.textContent = `⬇️ ${p.percent || 0}%...`;
    else if (p.phase === 'verified') btn.textContent = '✓ Installing...';
  });

  async function runCheck(silent = false) {
    if (busy) return;
    busy = true;
    if (!silent) btn.textContent = '↻ Checking...';
    const r = await api.updater.checkForUpdates();
    busy = false;
    if (!r?.ok) {
      btn.textContent = `v${currentVersion} · ↻ Updates`;
      if (!silent) toast(r?.error || 'Could not check for updates', 'err');
      return;
    }
    if (r.updateAvailable) {
      pending = r;
      btn.className = 'btn sm gold';
      btn.textContent = `⬇️ Update v${r.latestVersion}`;
      toast(`Innertainment Media v${r.latestVersion} is ready! Click "Update v${r.latestVersion}" in the top bar.`, 'ok');
    } else {
      pending = null;
      btn.className = 'btn sm';
      btn.textContent = `v${currentVersion} · ✓ Latest`;
      if (!silent) toast(`Innertainment Media v${currentVersion} is up to date!`, 'ok');
    }
  }

  btn.addEventListener('click', async () => {
    if (busy) return;
    if (pending) {
      if (!confirm(`Download and install Innertainment Media v${pending.latestVersion} now?\n\nThe app will upgrade silently and restart automatically.`)) {
        return;
      }
      busy = true;
      btn.textContent = '⬇️ Starting...';
      const r = await api.updater.downloadAndInstall();
      busy = false;
      if (!r?.ok) {
        btn.textContent = `⬇️ Update v${pending.latestVersion}`;
        toast(r?.error || 'Update failed', 'err');
      } else if (r.restarting) {
        toast('Verified update downloaded — installing & restarting now!', 'ok');
      }
      return;
    }
    await runCheck(false);
  });

  setTimeout(() => runCheck(true), 4500);
}

/* --------------------------------------------------------------------------
   BOOT & EVENT BINDINGS
   -------------------------------------------------------------------------- */
function bindEvents() {
  document.querySelectorAll('.nav-item').forEach((b) =>
    b.addEventListener('click', () => switchView(b.dataset.view))
  );
  document.querySelectorAll('[data-jump]').forEach((b) =>
    b.addEventListener('click', () => switchView(b.dataset.jump))
  );
  $('btn-top-billing').addEventListener('click', () => switchView('billing'));
  $('btn-retry-online').addEventListener('click', () => checkConnectivity(true));
  $('btn-open-yt-channel').addEventListener('click', () => api.openExternal('https://www.youtube.com/@Innertainment-Media'));
  $('btn-open-web-account').addEventListener('click', () => api.openExternal(`${siteOrigin}/account`));
  $('btn-buy-automaton').addEventListener('click', () => {
    const plan = billingPlans.find((p) => p.id === 'kav-ticket-automaton-master');
    if (plan) api.openCheckout({ url: plan.stripePaymentLink, title: plan.name, planTier: plan.planTier });
  });

  let searchTimer = null;
  $('global-search').addEventListener('input', (e) => {
    const val = e.target.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      searchQuery = val;
      if (searchQuery.trim() && activeView === 'home') switchView('videos');
      else renderAll();
    }, 130);
  });

  // Ctrl+K / Cmd+K instant search focus (matches Foundation v3.0)
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && String(e.key || '').toLowerCase() === 'k') {
      e.preventDefault();
      $('global-search')?.focus();
      $('global-search')?.select?.();
    }
  });

  document.querySelectorAll('[data-vfilter]').forEach((b) =>
    b.addEventListener('click', () => {
      activeVideoFilter = b.dataset.vfilter;
      document.querySelectorAll('[data-vfilter]').forEach((x) => x.classList.toggle('active', x === b));
      renderAll();
    })
  );

  document.querySelectorAll('[data-libtab]').forEach((b) =>
    b.addEventListener('click', () => {
      activeLibTab = b.dataset.libtab;
      document.querySelectorAll('[data-libtab]').forEach((x) => x.classList.toggle('active', x === b));
      renderAll();
    })
  );

  // Theater modal actions
  $('btn-th-close').addEventListener('click', () => closeTheater(true));
  $('theater-modal').addEventListener('click', (e) => {
    if (e.target === $('theater-modal')) closeTheater(true);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && $('theater-modal').classList.contains('open')) closeTheater(true);
  });
  $('btn-th-watchlist').addEventListener('click', async () => {
    if (!activeTheaterItem) return;
    const r = await api.toggleWatchlist(activeTheaterItem.id);
    dashboard = r.dashboard;
    activeTheaterItem = dashboard.items.find((x) => x.id === activeTheaterItem.id) || activeTheaterItem;
    updateTheaterMetaUi(activeTheaterItem);
    renderAll();
    toast(r.inWatchlist ? 'Added to Watchlist' : 'Removed from Watchlist', 'ok');
  });
  $('btn-th-complete').addEventListener('click', async () => {
    if (!activeTheaterItem) return;
    dashboard = await api.markCompleted(activeTheaterItem.id, activeTheaterItem.durationSeconds);
    activeTheaterItem = dashboard.items.find((x) => x.id === activeTheaterItem.id) || activeTheaterItem;
    updateTheaterMetaUi(activeTheaterItem);
    renderAll();
    toast(`Marked "${activeTheaterItem.title}" as Watched ✓`, 'ok');
  });
  $('btn-th-reset').addEventListener('click', async () => {
    if (!activeTheaterItem) return;
    dashboard = await api.resetProgress(activeTheaterItem.id);
    activeTheaterItem = dashboard.items.find((x) => x.id === activeTheaterItem.id) || activeTheaterItem;
    lastRecordedPos = 0;
    if (activeStageController) activeStageController.seekBy(-99999);
    updateTheaterMetaUi(activeTheaterItem);
    renderAll();
    toast('Watch progress reset to 0:00', 'info');
  });
  $('btn-th-fav').addEventListener('click', async () => {
    if (!activeTheaterItem) return;
    const r = await api.toggleFavorite(activeTheaterItem.id);
    dashboard = r.dashboard;
    activeTheaterItem = dashboard.items.find((x) => x.id === activeTheaterItem.id) || activeTheaterItem;
    updateTheaterMetaUi(activeTheaterItem);
    renderAll();
  });
  $('btn-th-unlock').addEventListener('click', () => {
    if (!activeTheaterItem) return;
    const plan =
      activeTheaterItem.access === 'ppv'
        ? billingPlans.find((p) => p.id === 'individual-watch-token-72h')
        : billingPlans.find((p) => p.id === 'innertainment-streaming-all-access');
    if (plan) {
      api.openCheckout({
        url: plan.stripePaymentLink,
        title: `Unlock ${activeTheaterItem.title}`,
        planTier: plan.planTier,
        itemId: activeTheaterItem.id,
      });
    }
  });
  $('btn-th-yt').addEventListener('click', () => {
    if (activeTheaterItem?.youtubeUrl) api.openExternal(activeTheaterItem.youtubeUrl);
  });

  // Native Firebase Auth & Desktop Account Editor controls
  const setAuthErr = (msg) => {
    const el = $('da-error');
    if (!el) return;
    el.style.display = msg ? 'block' : 'none';
    el.textContent = msg || '';
  };
  const setAuthMode = (mode) => {
    authMode = mode;
    setAuthErr('');
    $('da-tab-signin')?.classList.toggle('active', mode === 'signin');
    $('da-tab-signup')?.classList.toggle('active', mode === 'signup');
    if ($('da-name-wrap')) $('da-name-wrap').style.display = mode === 'signup' ? 'block' : 'none';
    if ($('da-submit')) $('da-submit').textContent = mode === 'signup' ? 'Create Free Account' : 'Sign In to Innertainment Media';
  };
  $('da-tab-signin')?.addEventListener('click', () => setAuthMode('signin'));
  $('da-tab-signup')?.addEventListener('click', () => setAuthMode('signup'));

  $('desk-auth-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    setAuthErr('');
    const btn = $('da-submit');
    btn.disabled = true;
    btn.textContent = authMode === 'signup' ? 'Creating Account...' : 'Signing In...';
    const payload = {
      displayName: $('da-name')?.value.trim() || '',
      email: $('da-email').value.trim(),
      password: $('da-password').value,
    };
    const r = authMode === 'signup' ? await api.auth.signUp(payload) : await api.auth.signIn(payload);
    btn.disabled = false;
    setAuthMode(authMode);
    if (!r?.ok) {
      setAuthErr(r?.error || 'Authentication failed.');
      return;
    }
    currentAccount = r.account;
    if (r.dashboard) dashboard = r.dashboard;
    $('da-password').value = '';
    renderAll();
    toast(authMode === 'signup' ? 'Account created & signed in!' : `Welcome back, ${currentAccount.displayName}!`, 'ok');
  });

  $('da-forgot')?.addEventListener('click', async () => {
    const email = $('da-email').value.trim();
    if (!email) return setAuthErr('Enter your email above first, then click Forgot Password.');
    setAuthErr('');
    const r = await api.auth.sendPasswordReset(email);
    toast(r?.ok ? `Password reset email sent to ${email}!` : r?.error || 'Reset failed', r?.ok ? 'ok' : 'err');
  });

  $('desk-profile-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('btn-save-profile');
    btn.disabled = true;
    btn.textContent = 'Saving to Cloud...';
    const r = await api.auth.updateDetails({
      displayName: $('prof-name').value.trim(),
      bio: $('prof-bio').value.trim(),
      favoriteGenre: $('prof-genre').value,
      photoURL: $('prof-photo').value.trim(),
    });
    btn.disabled = false;
    btn.textContent = '💾 Save Account Details to Cloud';
    if (!r?.ok) return toast(r?.error || 'Could not update account details', 'err');
    currentAccount = r.account;
    if (r.dashboard) dashboard = r.dashboard;
    renderAll();
    toast('Updated your Innertainment Media account details across all devices!', 'ok');
  });

  $('da-sync-now')?.addEventListener('click', async () => {
    const r = await api.auth.syncLibrary();
    toast(r?.ok ? 'Synced Watch Progress & Watchlist to Cloud ☁️' : r?.error || 'Sign in first to sync', r?.ok ? 'ok' : 'err');
  });
  $('da-reset-pw')?.addEventListener('click', async () => {
    const r = await api.auth.sendPasswordReset(currentAccount?.email);
    toast(r?.ok ? `Password reset link sent to ${currentAccount?.email}!` : r?.error || 'Reset failed', r?.ok ? 'ok' : 'err');
  });
  $('da-signout')?.addEventListener('click', async () => {
    const r = await api.auth.signOut();
    currentAccount = null;
    if (r?.dashboard) dashboard = r.dashboard;
    renderAll();
    toast('Signed out of Innertainment Media', 'info');
  });

  $('lib-pers-toggle')?.addEventListener('change', async (e) => {
    if (!api.setPersonalization) return;
    dashboard = await api.setPersonalization(Boolean(e.target.checked));
    renderAll();
    toast(e.target.checked ? 'On-device personalization enabled ✓' : 'Personalization paused', 'ok');
  });

  $('lib-pers-reset')?.addEventListener('click', async () => {
    if (!api.resetPersonalization) return;
    dashboard = await api.resetPersonalization();
    renderAll();
    toast('Taste profile reset ✓', 'info');
  });

  $('btn-portal-account').addEventListener('click', () => mountBillingPortal(`${siteOrigin}/account`));
  $('btn-portal-login').addEventListener('click', () => mountBillingPortal(`${siteOrigin}/login`));
  $('btn-portal-reload').addEventListener('click', () => billingWebview?.reload());

  $('btn-sync-catalog')?.addEventListener('click', async () => {
    const btn = $('btn-sync-catalog');
    if (btn) btn.textContent = '↻ Syncing...';
    const r = await api.syncCatalogNow();
    if (r?.syncStatus) syncStatus = r.syncStatus;
    if (r?.dashboard) dashboard = r.dashboard;
    await loadUnifiedPlayerEngine(syncStatus);
    if (audioEngine) audioEngine.setQueue(getPlayableAudioTracks());
    renderAll();
    updateSyncBadgeUi();
    toast(
      r?.ok
        ? `Synced ${syncStatus?.totalItems || 0} titles · Player Engine v${loadedPlayerVersion}`
        : `Sync offline (${r?.error || 'using cache'})`,
      r?.ok ? 'ok' : 'err'
    );
  });

  if (api.onCatalogUpdated) {
    api.onCatalogUpdated(async (ev) => {
      if (ev?.syncStatus) syncStatus = ev.syncStatus;
      if (ev?.dashboard) dashboard = ev.dashboard;
      await loadUnifiedPlayerEngine(syncStatus);
      if (audioEngine) audioEngine.setQueue(getPlayableAudioTracks());
      renderAll();
      updateSyncBadgeUi();
      if (ev?.playerUpgraded) {
        toast(`⚡ Media Player upgraded live to v${loadedPlayerVersion}!`, 'ok');
      } else if (ev?.addedCount > 0) {
        toast(`✨ ${ev.addedCount} new Innertainment Media title(s) synced live!`, 'ok');
      }
    });
  }

  api.onBillingUpdated((ev) => {
    if (ev?.dashboard) {
      dashboard = ev.dashboard;
      renderAll();
      toast('Billing confirmed! Your Innertainment Media access has been unlocked.', 'ok');
    }
  });

  window.addEventListener('online', () => {
    checkConnectivity(true);
    api.syncCatalogNow?.().catch(() => {});
  });
  window.addEventListener('offline', () => checkConnectivity(false));

  $('btn-shop-refresh')?.addEventListener('click', () => loadDesktopShop(true));
  $('btn-shop-open-web')?.addEventListener('click', () => api.openExternal?.(`${siteOrigin}/shop`));
  $('btn-shop-companions')?.addEventListener('click', () => api.openExternal?.(`${siteOrigin}/shop#amazon-curated-pane`));
  $('shop-quick-search')?.addEventListener('input', (e) => {
    shopSearchQuery = e.target.value || '';
    desktopShopVisible = DESKTOP_SHOP_PAGE_SIZE;
    renderDesktopShop();
  });
  $('btn-shop-search-clear')?.addEventListener('click', () => {
    shopSearchQuery = '';
    if ($('shop-quick-search')) $('shop-quick-search').value = '';
    desktopShopVisible = DESKTOP_SHOP_PAGE_SIZE;
    renderDesktopShop();
    $('shop-quick-search')?.focus();
  });

  // Live Autocomplete Spotlight on Global Search (Media Catalog + Shop Products)
  const globalSearchEl = $('global-search');
  if (globalSearchEl) {
    attachInputAutocomplete(globalSearchEl, {
      limit: 10,
      getOptions: () => {
        const mediaOpts = (dashboard?.items || []).map((it) => ({
          value: `media:${it.id}`,
          label: it.title || '',
          sub: `${it.subtitle || it.category || ''}${it.duration ? ` · ${it.duration}` : ''}`,
          badge: String(it.badge || it.mediaType || 'MEDIA').toUpperCase(),
          kind: 'media',
          item: it,
        }));
        const shopOpts = (desktopShopItems || []).map((p) => {
          const cents = Number(p.pricing?.basePrice ?? p.priceCents ?? 0);
          return {
            value: `shop:${p.slug || p.id}`,
            label: p.title || '',
            sub: `${p.category || 'Shop'} · ${cents <= 0 ? 'FREE' : `$${(cents / 100).toFixed(2)}`}`,
            badge: 'SHOP',
            kind: 'shop',
            product: p,
          };
        });
        return [...mediaOpts, ...shopOpts];
      },
      onSelect: (opt) => {
        if (opt.kind === 'media' && opt.item) {
          if (opt.item.mediaType === 'audio') {
            playAudioItem(opt.item);
          } else {
            openTheater(opt.item);
          }
        } else if (opt.kind === 'shop' && opt.product) {
          shopSearchQuery = opt.product.title || '';
          if ($('shop-quick-search')) $('shop-quick-search').value = shopSearchQuery;
          desktopShopFilter = 'all';
          switchView('shop');
          renderDesktopShop();
        }
      },
    });
  }

  // Dedicated Live Autocomplete on Shop & Merch Quick Search
  const shopSearchEl = $('shop-quick-search');
  if (shopSearchEl) {
    attachInputAutocomplete(shopSearchEl, {
      limit: 10,
      fillOnSelect: true,
      getOptions: () =>
        (desktopShopItems || []).map((p) => {
          const cents = Number(p.pricing?.basePrice ?? p.priceCents ?? 0);
          return {
            value: p.slug || p.id || p.title,
            label: p.title || '',
            fillValue: p.title || '',
            sub: `${p.category || 'Storefront'} · ${(p.tags || []).slice(0, 3).join(', ')}`,
            badge: cents <= 0 ? 'FREE' : `$${(cents / 100).toFixed(2)}`,
          };
        }),
      onSelect: (opt) => {
        shopSearchQuery = opt.fillValue || opt.label || '';
        desktopShopVisible = DESKTOP_SHOP_PAGE_SIZE;
        renderDesktopShop();
      },
    });
  }
  $('shop-filter-bar')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-sfilter]');
    if (!btn) return;
    desktopShopFilter = btn.dataset.sfilter;
    desktopShopVisible = DESKTOP_SHOP_PAGE_SIZE;
    $('shop-filter-bar').querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === btn));
    renderDesktopShop();
  });

  // Frameless window controls
  const wc = api.windowControls;
  if (wc) {
    const maxBtn = $('btn-win-max');
    const setMaxIcon = (isMax) => {
      if (!maxBtn) return;
      maxBtn.title = isMax ? 'Restore' : 'Maximize';
      maxBtn.setAttribute('aria-label', isMax ? 'Restore' : 'Maximize');
      maxBtn.innerHTML = isMax
        ? '<svg width="11" height="11" viewBox="0 0 12 12"><rect x="3.2" y="1.8" width="6.8" height="6.8" rx="1" fill="none" stroke="currentColor" stroke-width="1.2"/><rect x="1.8" y="3.4" width="6.8" height="6.8" rx="1" fill="#080B12" stroke="currentColor" stroke-width="1.2"/></svg>'
        : '<svg width="11" height="11" viewBox="0 0 12 12"><rect x="2" y="2" width="8" height="8" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>';
    };
    $('btn-win-min')?.addEventListener('click', () => wc.minimize());
    maxBtn?.addEventListener('click', async () => {
      const r = await wc.toggleMaximize();
      setMaxIcon(Boolean(r?.maximized));
    });
    $('btn-win-close')?.addEventListener('click', () => wc.close());
    wc.onMaximizeChange?.(setMaxIcon);
    wc.isMaximized?.().then((r) => setMaxIcon(Boolean(r?.maximized))).catch(() => {});
  }
}

async function boot() {
  bindEvents();
  const data = await api.getBootstrap();
  siteOrigin = data.siteOrigin || siteOrigin;
  billingPlans = data.billingPlans || [];
  currentAccount = data.account || null;
  syncStatus = data.syncStatus || null;
  dashboard = data.dashboard;

  await loadUnifiedPlayerEngine(syncStatus);
  await initAudioDock();
  mountSearchableDropdowns({ minOptions: 3, enableLongLists: false });
  initAppUpdaterUi(data.appVersion || '1.2.0');
  renderAll();
  updateSyncBadgeUi();
  loadDesktopShop(false).catch(() => {});
  await checkConnectivity(false);

  // Restore & refresh encrypted Firebase Auth session silently in background
  if (api.auth?.restore) {
    const restored = await api.auth.restore().catch(() => null);
    if (restored?.authenticated && restored.account) {
      currentAccount = restored.account;
      if (restored.dashboard) dashboard = restored.dashboard;
      renderAll();
    }
  }

  // Subtle hero auto-rotate every 9s when on Home
  heroTimer = setInterval(() => {
    if (activeView === 'home' && !$('theater-modal').classList.contains('open')) {
      heroIndex++;
      renderHero();
    }
  }, 9000);
}

boot();
