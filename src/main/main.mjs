/**
 * src/main/main.mjs — Innertainment Media Desktop (Streaming, Podcasts, Audio & Billing)
 * Built on Electron + ProtectJS v3.1 + Native GitHub Releases Auto-Updater.
 */

import { app, BrowserWindow, ipcMain, shell, safeStorage, nativeImage, session, Menu } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { VERSION as PROTECT_VERSION } from '../../vendor/protectjs/protect.esm.min.js';
import { SITE_ORIGIN, BILLING_PLANS, buildEntertainmentCatalog } from '../core/catalog.mjs';
import { LibraryStore } from '../core/library-store.mjs';
import { UpdaterService } from '../services/updater-service.mjs';
import { FirebaseAccountService } from '../services/firebase-account-service.mjs';
import { RemoteSyncService } from '../services/remote-sync-service.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const APP_ROOT = path.resolve(__dirname, '..', '..');

let mainWindow = null;
let library = null;
let accounts = null;
let updater = null;
let remoteSync = null;
let syncTimer = null;
let cloudLibrarySyncTimer = null;
let lastCloudLibrarySyncAt = 0;
let catalog = [];

function scheduleCloudLibrarySync(immediate = false) {
  if (!accounts || !library) return;
  const run = () => {
    cloudLibrarySyncTimer = null;
    lastCloudLibrarySyncAt = Date.now();
    accounts.syncWatchLibrary(library.getState()).catch(() => {});
  };
  if (immediate || Date.now() - lastCloudLibrarySyncAt >= 30000) {
    if (cloudLibrarySyncTimer) {
      clearTimeout(cloudLibrarySyncTimer);
      cloudLibrarySyncTimer = null;
    }
    run();
    return;
  }
  if (!cloudLibrarySyncTimer) {
    cloudLibrarySyncTimer = setTimeout(run, 30000);
  }
}

function initServices() {
  const dataDir = path.join(app.getPath('userData'), 'innertainment-media-desktop');
  fs.mkdirSync(dataDir, { recursive: true });
  library = new LibraryStore(dataDir);
  accounts = new FirebaseAccountService(dataDir, safeStorage, SITE_ORIGIN);
  remoteSync = new RemoteSyncService(dataDir, SITE_ORIGIN);
  catalog = remoteSync.getCatalog();
  updater = new UpdaterService({
    owner: 'earlalex',
    repo: 'innertainment-desktop',
    productName: 'Innertainment Media',
    currentVersion: app.getVersion(),
  });
}

async function runLiveCatalogSync(notifyRenderer = true) {
  if (!remoteSync) return { ok: false, error: 'Sync service not initialized' };
  const result = await remoteSync.syncNow();
  catalog = remoteSync.getCatalog();
  const dashboard = library.buildPersonalizedDashboard(catalog);
  if (notifyRenderer && (result.changed !== false || result.playerUpgraded || result.addedCount > 0) && mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('catalog:updated', {
      ok: result.ok,
      syncStatus: result.status,
      playerUpgraded: result.playerUpgraded,
      addedCount: result.addedCount,
      dashboard,
    });
  }
  return { ...result, syncStatus: result.status, dashboard };
}

function applyAccountToLibrary(account) {
  if (!account) return;
  library.updateProfile({
    displayName: account.displayName || '',
    email: account.email || '',
    planTier: account.planTier || 'free',
  });
  if (account.watchLibrary) {
    library.mergeCloudWatchLibrary(account.watchLibrary);
  }
}

function getAppIcon() {
  const iconPath = path.join(APP_ROOT, 'assets', process.platform === 'win32' ? 'icon.ico' : 'icon.png');
  return fs.existsSync(iconPath) ? nativeImage.createFromPath(iconPath) : undefined;
}

function configureYoutubeRefererGuard() {
  try {
    const filter = {
      urls: [
        'https://www.youtube.com/*',
        'https://www.youtube-nocookie.com/*',
        'https://*.youtube.com/*',
        'https://*.googlevideo.com/*',
      ],
    };
    session.defaultSession.webRequest.onBeforeSendHeaders(filter, (details, callback) => {
      const headers = { ...details.requestHeaders };
      const ref = headers.Referer || headers.referer || '';
      if (!ref || ref.startsWith('file:')) {
        headers.Referer = `${SITE_ORIGIN}/`;
      }
      callback({ requestHeaders: headers });
    });
  } catch {
    // Non-fatal fallback: remote HTTPS bridge at innertainment.media/player/embed.html still supplies Referer
  }
}

function createWindow() {
  const appIcon = getAppIcon();
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1020,
    minHeight: 680,
    show: false,
    frame: false,
    backgroundColor: '#05070B',
    title: 'Innertainment Media — Streaming, Podcasts & Audio',
    icon: appIcon,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
      sandbox: false,
      spellcheck: false,
      backgroundThrottling: true,
    },
  });
  mainWindow.setMenuBarVisibility(false);
  if (appIcon && !appIcon.isEmpty()) mainWindow.setIcon(appIcon);
  mainWindow.on('maximize', () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('win:maximized-changed', true);
  });
  mainWindow.on('unmaximize', () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('win:maximized-changed', false);
  });
  mainWindow.once('ready-to-show', () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.show();
  });
  mainWindow.on('minimize', () => {
    session.defaultSession.clearCache().catch(() => {});
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  mainWindow.loadFile(path.join(APP_ROOT, 'src', 'renderer', 'index.html'));
}

function openCheckoutWindow({ url, title = 'Innertainment Media — Secure Billing', planTier = '', itemId = '' }) {
  if (!/^https?:\/\//i.test(String(url || ''))) {
    return { ok: false, error: 'Invalid checkout URL' };
  }
  const win = new BrowserWindow({
    width: 980,
    height: 780,
    parent: mainWindow || undefined,
    backgroundColor: '#080B10',
    title,
    icon: getAppIcon(),
    webPreferences: {
      partition: 'persist:innertainment-member',
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  win.loadURL(url);

  const handleNav = (navUrl) => {
    // Detect return from Stripe Checkout to innertainment.media success route
    if (/innertainment\.media.*(success|checkout_success|thank|session_id=)/i.test(String(navUrl || ''))) {
      if (planTier === 'all_access' || planTier === 'ascended_master') {
        library.updateProfile({ planTier });
      } else if (planTier === 'token_72h' && itemId) {
        library.unlockWatchToken(itemId, 72);
      }
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('billing:updated', {
          planTier,
          itemId,
          dashboard: library.buildPersonalizedDashboard(catalog),
        });
      }
    }
  };
  win.webContents.on('did-navigate', (_e, navUrl) => handleNav(navUrl));
  win.webContents.on('did-redirect-navigation', (_e, navUrl) => handleNav(navUrl));
  return { ok: true };
}

function registerIpc() {
  ipcMain.handle('app:bootstrap', () => ({
    appVersion: app.getVersion(),
    protectVersion: PROTECT_VERSION,
    siteOrigin: SITE_ORIGIN,
    billingPlans: BILLING_PLANS,
    account: accounts.getCurrentAccount(),
    syncStatus: remoteSync ? remoteSync.getStatus() : null,
    dashboard: library.buildPersonalizedDashboard(catalog),
  }));

  // Live Media Catalog & Remote Player Engine Auto-Sync
  ipcMain.handle('sync:status', () => (remoteSync ? remoteSync.getStatus() : null));
  ipcMain.handle('sync:now', async () => runLiveCatalogSync(true));

  // Native Firebase Authentication, Account Details & Cloud Watch Sync
  ipcMain.handle('auth:restore', async () => {
    const r = await accounts.restoreSession();
    if (r.authenticated && r.account) applyAccountToLibrary(r.account);
    return { ...r, dashboard: library.buildPersonalizedDashboard(catalog) };
  });
  ipcMain.handle('auth:signup', async (_e, payload) => {
    const r = await accounts.signUp(payload || {});
    if (r.ok && r.account) {
      applyAccountToLibrary(r.account);
      await accounts.syncWatchLibrary(library.getState());
    }
    return { ...r, dashboard: library.buildPersonalizedDashboard(catalog) };
  });
  ipcMain.handle('auth:signin', async (_e, payload) => {
    const r = await accounts.signIn(payload || {});
    if (r.ok && r.account) {
      applyAccountToLibrary(r.account);
      await accounts.syncWatchLibrary(library.getState());
    }
    return { ...r, dashboard: library.buildPersonalizedDashboard(catalog) };
  });
  ipcMain.handle('auth:update-details', async (_e, payload) => {
    const r = await accounts.updateAccountDetails(payload || {});
    if (r.ok && r.account) applyAccountToLibrary(r.account);
    return { ...r, dashboard: library.buildPersonalizedDashboard(catalog) };
  });
  ipcMain.handle('auth:reset-password', async (_e, email) => accounts.sendPasswordReset(email));
  ipcMain.handle('auth:sync-library', async () => accounts.syncWatchLibrary(library.getState()));
  ipcMain.handle('auth:get-id-token', async () => accounts.getIdToken());
  ipcMain.handle('auth:signout', () => {
    accounts.signOut();
    library.updateProfile({ displayName: 'Guest Viewer', email: '', planTier: 'free' });
    return { ok: true, account: null, dashboard: library.buildPersonalizedDashboard(catalog) };
  });

  ipcMain.handle('net:check', async () => {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6000);
      const res = await fetch(`${SITE_ORIGIN}/api/public-config`, { signal: controller.signal });
      clearTimeout(timer);
      let publicConfig = null;
      if (res.ok) {
        try { publicConfig = await res.json(); } catch { /* ignore */ }
      }
      return { ok: true, online: true, status: res.status, siteOrigin: SITE_ORIGIN, publicConfig };
    } catch (err) {
      return { ok: false, online: false, error: err.message || 'Offline' };
    }
  });

  // Personalization, Watch Progress & Watchlist IPC (debounced cloud sync prevents Firestore write storms)
  ipcMain.handle('library:dashboard', () => library.buildPersonalizedDashboard(catalog));
  ipcMain.handle('library:record-progress', (_e, payload) => {
    library.recordProgress(payload || {});
    const item = catalog.find((x) => x.id === payload?.itemId);
    if (item && Number(payload?.deltaSeconds || 0) >= 3) {
      library.recordAffinitySignal(item, 0.5);
    }
    scheduleCloudLibrarySync(false);
    return library.buildPersonalizedDashboard(catalog);
  });
  ipcMain.handle('library:mark-completed', (_e, { itemId, durationSeconds }) => {
    library.markCompleted(itemId, durationSeconds);
    const item = catalog.find((x) => x.id === itemId);
    if (item) library.recordAffinitySignal(item, 3);
    scheduleCloudLibrarySync(true);
    return library.buildPersonalizedDashboard(catalog);
  });
  ipcMain.handle('library:reset-progress', (_e, itemId) => {
    library.resetProgress(itemId);
    scheduleCloudLibrarySync(true);
    return library.buildPersonalizedDashboard(catalog);
  });
  ipcMain.handle('library:toggle-watchlist', (_e, itemId) => {
    const r = library.toggleWatchlist(itemId);
    if (r.inWatchlist) {
      const item = catalog.find((x) => x.id === itemId);
      if (item) library.recordAffinitySignal(item, 2.5);
    }
    scheduleCloudLibrarySync(true);
    return { ...r, dashboard: library.buildPersonalizedDashboard(catalog) };
  });
  ipcMain.handle('library:toggle-favorite', (_e, itemId) => {
    const r = library.toggleFavorite(itemId);
    if (r.isFavorite) {
      const item = catalog.find((x) => x.id === itemId);
      if (item) library.recordAffinitySignal(item, 3);
    }
    scheduleCloudLibrarySync(true);
    return { ...r, dashboard: library.buildPersonalizedDashboard(catalog) };
  });
  ipcMain.handle('library:set-personalization', (_e, enabled) => {
    library.setPersonalizationEnabled(Boolean(enabled));
    return library.buildPersonalizedDashboard(catalog);
  });
  ipcMain.handle('library:reset-personalization', () => {
    library.resetPersonalization();
    return library.buildPersonalizedDashboard(catalog);
  });
  ipcMain.handle('library:update-profile', (_e, patch) => {
    library.updateProfile(patch || {});
    return library.buildPersonalizedDashboard(catalog);
  });
  ipcMain.handle('library:unlock-token', (_e, { itemId, hours }) => {
    library.unlockWatchToken(itemId, hours || 72);
    return library.buildPersonalizedDashboard(catalog);
  });

  // In-App Secure Billing Checkout Window
  ipcMain.handle('billing:open-checkout', (_e, payload) => openCheckoutWindow(payload || {}));

  // Built-in In-App Auto-Updater
  ipcMain.handle('updater:status', () => updater.getStatus());
  ipcMain.handle('updater:check', async () => {
    try { return await updater.checkForUpdates(); } catch (err) { return { ok: false, error: err.message }; }
  });
  ipcMain.handle('updater:download-install', async () => {
    try {
      const dl = await updater.downloadUpdate((progress) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('updater:progress', progress);
        }
      });
      if (!dl.ok) return dl;
      return updater.launchDownloadedInstaller(dl.filePath, {
        onQuit: () => app.quit(),
        openExternalPath: (fp) => shell.openPath(fp),
      });
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('desktop:open-external', (_e, url) => {
    if (/^https?:\/\//i.test(String(url || ''))) {
      shell.openExternal(url);
      return { ok: true };
    }
    return { ok: false };
  });

  // Live Google Drive Etsy Storefront & Official Merch Catalog
  ipcMain.handle('shop:list', async (_e, { refresh = false } = {}) => {
    const items = [];
    const seen = new Set();
    try {
      const dr = await fetch(`${SITE_ORIGIN}/api/drive-products${refresh ? '?refresh=1' : ''}`, { signal: AbortSignal.timeout(8000) });
      if (dr.ok) {
        const dd = await dr.json().catch(() => null);
        for (const p of dd?.products || []) {
          const slug = String(p.slug || p.id || '');
          if (!slug || seen.has(slug)) continue;
          seen.add(slug);
          items.push({
            ...p,
            slug,
            source: 'google_drive',
            images: (p.images || []).map((img) => (/^https?:\/\//i.test(img) ? img : `${SITE_ORIGIN}/${String(img).replace(/^\/+/, '')}`)),
          });
        }
      }
    } catch {}
    try {
      const mr = await fetch(`${SITE_ORIGIN}/data/merch-catalog.json`, { signal: AbortSignal.timeout(6000) });
      if (mr.ok) {
        const md = await mr.json().catch(() => null);
        const list = Array.isArray(md) ? md : (md?.products || md?.items || []);
        for (const p of list) {
          const slug = String(p.slug || p.id || '');
          if (!slug || seen.has(slug)) continue;
          seen.add(slug);
          const rawImg = p.image || p.thumbnail || (Array.isArray(p.images) ? p.images[0] : '');
          const absImg = rawImg ? (/^https?:\/\//i.test(rawImg) ? rawImg : `${SITE_ORIGIN}/${String(rawImg).replace(/^\/+/, '')}`) : '';
          items.push({
            id: p.id || slug,
            slug,
            title: p.title || p.name || 'Innertainment Merch',
            description: p.description || '',
            category: p.category || 'Merch',
            pricing: p.pricing || { basePrice: Math.round(Number(p.price || 0) * 100) },
            images: absImg ? [absImg] : [],
            isHandmade: Boolean(p.isHandmade),
            isDigital: Boolean(p.isDigital),
            source: 'merch',
          });
        }
      }
    } catch {}
    return { ok: true, items, origin: SITE_ORIGIN };
  });

  // Frameless window controls
  ipcMain.handle('win:minimize', () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.minimize();
    return { ok: true };
  });
  ipcMain.handle('win:toggle-maximize', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return { ok: false, maximized: false };
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
    return { ok: true, maximized: mainWindow.isMaximized() };
  });
  ipcMain.handle('win:is-maximized', () => ({
    maximized: Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isMaximized()),
  }));
  ipcMain.handle('win:close', () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close();
    return { ok: true };
  });
}

app.commandLine.appendSwitch('js-flags', '--max-old-space-size=320');
app.commandLine.appendSwitch('disk-cache-size', String(50 * 1024 * 1024));

if (process.platform === 'win32') {
  app.setAppUserModelId('media.innertainment.desktop');
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      if (!mainWindow.isVisible()) mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    configureYoutubeRefererGuard();
    initServices();
    registerIpc();
    createWindow();

    // Pull fresh live catalog & remote player manifest right after launch + every 10 minutes (skipped while minimized)
    setTimeout(() => runLiveCatalogSync(true).catch(() => {}), 1500);
    syncTimer = setInterval(() => {
      if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isMinimized()) return;
      runLiveCatalogSync(true).catch(() => {});
    }, 10 * 60 * 1000);
    if (typeof syncTimer.unref === 'function') syncTimer.unref();
  });
}

function cleanupResources() {
  if (syncTimer) {
    clearInterval(syncTimer);
    syncTimer = null;
  }
  if (cloudLibrarySyncTimer) {
    clearTimeout(cloudLibrarySyncTimer);
    cloudLibrarySyncTimer = null;
  }
}

app.on('before-quit', cleanupResources);

app.on('window-all-closed', () => {
  cleanupResources();
  if (process.platform !== 'darwin') app.quit();
});
