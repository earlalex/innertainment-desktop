/**
 * src/main/preload.cjs — Innertainment Media Desktop Secure Bridge
 */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('innertainmentApp', {
  getBootstrap: () => ipcRenderer.invoke('app:bootstrap'),
  checkConnection: () => ipcRenderer.invoke('net:check'),

  // Live Media Catalog & Remote Player Manifest Auto-Sync
  getSyncStatus: () => ipcRenderer.invoke('sync:status'),
  syncCatalogNow: () => ipcRenderer.invoke('sync:now'),
  onCatalogUpdated: (cb) => {
    const handler = (_e, data) => cb(data);
    ipcRenderer.on('catalog:updated', handler);
    return () => ipcRenderer.removeListener('catalog:updated', handler);
  },

  // Native Firebase Authentication, Account Details & Cloud Watch Sync
  auth: {
    restore: () => ipcRenderer.invoke('auth:restore'),
    signUp: (payload) => ipcRenderer.invoke('auth:signup', payload),
    signIn: (payload) => ipcRenderer.invoke('auth:signin', payload),
    updateDetails: (payload) => ipcRenderer.invoke('auth:update-details', payload),
    sendPasswordReset: (email) => ipcRenderer.invoke('auth:reset-password', email),
    syncLibrary: () => ipcRenderer.invoke('auth:sync-library'),
    getIdToken: () => ipcRenderer.invoke('auth:get-id-token'),
    signOut: () => ipcRenderer.invoke('auth:signout'),
  },

  // Watch Progress, Continue Watching, Watchlist & Profile
  getDashboard: () => ipcRenderer.invoke('library:dashboard'),
  recordProgress: (payload) => ipcRenderer.invoke('library:record-progress', payload),
  markCompleted: (itemId, durationSeconds) =>
    ipcRenderer.invoke('library:mark-completed', { itemId, durationSeconds }),
  resetProgress: (itemId) => ipcRenderer.invoke('library:reset-progress', itemId),
  toggleWatchlist: (itemId) => ipcRenderer.invoke('library:toggle-watchlist', itemId),
  toggleFavorite: (itemId) => ipcRenderer.invoke('library:toggle-favorite', itemId),
  setPersonalization: (enabled) => ipcRenderer.invoke('library:set-personalization', enabled),
  resetPersonalization: () => ipcRenderer.invoke('library:reset-personalization'),
  updateProfile: (patch) => ipcRenderer.invoke('library:update-profile', patch),
  unlockToken: (itemId, hours = 72) => ipcRenderer.invoke('library:unlock-token', { itemId, hours }),

  // In-App Billing & Stripe Checkout
  openCheckout: (payload) => ipcRenderer.invoke('billing:open-checkout', payload),
  onBillingUpdated: (cb) => {
    const handler = (_e, data) => cb(data);
    ipcRenderer.on('billing:updated', handler);
    return () => ipcRenderer.removeListener('billing:updated', handler);
  },

  // Built-in In-App Auto-Updater
  updater: {
    getStatus: () => ipcRenderer.invoke('updater:status'),
    checkForUpdates: () => ipcRenderer.invoke('updater:check'),
    downloadAndInstall: () => ipcRenderer.invoke('updater:download-install'),
    onProgress: (cb) => {
      const handler = (_e, data) => cb(data);
      ipcRenderer.on('updater:progress', handler);
      return () => ipcRenderer.removeListener('updater:progress', handler);
    },
  },

  openExternal: (url) => ipcRenderer.invoke('desktop:open-external', url),

  // Live Google Drive Direct Storefront & Official Merch Catalog
  shop: {
    list: (opts = {}) => ipcRenderer.invoke('shop:list', { refresh: Boolean(opts?.refresh) }),
  },

  // Frameless window controls
  windowControls: {
    minimize: () => ipcRenderer.invoke('win:minimize'),
    toggleMaximize: () => ipcRenderer.invoke('win:toggle-maximize'),
    isMaximized: () => ipcRenderer.invoke('win:is-maximized'),
    close: () => ipcRenderer.invoke('win:close'),
    onMaximizeChange: (cb) => {
      const handler = (_e, isMax) => cb(Boolean(isMax));
      ipcRenderer.on('win:maximized-changed', handler);
      return () => ipcRenderer.removeListener('win:maximized-changed', handler);
    },
  },
});
