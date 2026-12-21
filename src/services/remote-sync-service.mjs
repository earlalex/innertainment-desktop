/**
 * src/services/remote-sync-service.mjs
 *
 * ProtectJS-encapsulated Live Media Catalog & Remote Player Manifest Sync Service.
 * Fetches `https://innertainment.media/api/media-catalog` on startup, every 5 minutes,
 * and on demand so ANY newly published videos, podcasts, audio masters, livestreams,
 * OR remote Unified Player Engine upgrades automatically appear in every installed
 * Innertainment Media Desktop app with zero reinstall.
 */

import fs from 'node:fs';
import path from 'node:path';
import __Protect__ from '../../vendor/protectjs/protect.esm.min.js';
import { SITE_ORIGIN, buildEntertainmentCatalog, parseDurationToSeconds } from '../core/catalog.mjs';

const DEFAULT_PLAYER_VERSION = '2.0.4';

function normalizeRemoteItem(raw, siteOrigin = SITE_ORIGIN) {
  if (!raw || typeof raw !== 'object') return null;
  const ytId = String(raw.youtubeId || raw.yt || '').trim();
  const duration = String(raw.duration || '05:00');
  const durationSeconds = Number(raw.durationSeconds || raw.durationSec || parseDurationToSeconds(duration) || 300);
  const abs = (p) => {
    const s = String(p || '').trim();
    if (!s) return '';
    if (/^https?:\/\//i.test(s) || s.startsWith('../../')) return s;
    return `${siteOrigin}/${s.replace(/^\.?\//, '')}`;
  };
  const thumb =
    abs(raw.thumbnail || raw.heroImage) ||
    (ytId ? `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg` : `${siteOrigin}/assets/images/dfect-hero-chamber.jpg`);

  return {
    id: String(raw.id || (ytId ? `yt-${ytId}` : `im-${Date.now()}`)),
    mediaType: raw.mediaType || raw.type || 'video',
    section: raw.section || (raw.mediaType === 'audio' ? 'audio' : raw.mediaType === 'podcast' ? 'podcasts' : 'videos'),
    title: String(raw.title || 'Untitled'),
    subtitle: String(raw.subtitle || raw.author || 'Innertainment Media'),
    description: String(raw.description || 'Streaming on Innertainment Media.'),
    category: String(raw.category || 'Videos'),
    youtubeId: ytId,
    youtubeUrl: raw.youtubeUrl || (ytId ? `https://www.youtube.com/watch?v=${ytId}` : ''),
    videoUrl: raw.videoUrl || (ytId ? `https://www.youtube.com/watch?v=${ytId}` : ''),
    audioUrl: abs(raw.audioUrl || raw.remoteAudioUrl || ''),
    remoteAudioUrl: abs(raw.remoteAudioUrl || raw.audioUrl || ''),
    thumbnail: thumb,
    heroImage: abs(raw.heroImage) || thumb,
    duration,
    durationSeconds,
    durationSec: durationSeconds,
    access: raw.access || 'free',
    rentalPrice: raw.rentalPrice || (raw.access === 'ppv' || raw.access === 'subscription' ? 1.95 : undefined),
    heroFeatured: Boolean(raw.heroFeatured),
    badge: String(raw.badge || (raw.access === 'subscription' ? 'ORIGINALS VAULT' : raw.access === 'ppv' ? 'PPV SPECIAL' : 'FREE')),
    year: String(raw.year || (raw.date ? String(raw.date).slice(0, 4) : '2026')),
    date: String(raw.date || '2026-12-15'),
    views: Number(raw.views || 0),
    fromLiveCms: Boolean(raw.fromLiveCms),
    tags: Array.isArray(raw.tags) ? raw.tags : [raw.category || 'Innertainment Media'],
  };
}

function mergeCatalogLists(remoteItems, bundledItems, siteOrigin) {
  const byId = new Map();
  const bundledById = new Map(bundledItems.map((it) => [it.id, it]));

  for (const raw of remoteItems || []) {
    const item = normalizeRemoteItem(raw, siteOrigin);
    if (!item) continue;
    // Prefer local bundled audio file path when IDs match for instant offline/zero-latency playback
    const bundledMatch = bundledById.get(item.id);
    if (bundledMatch?.audioUrl && bundledMatch.audioUrl.startsWith('../../') && !item.fromLiveCms) {
      item.audioUrl = bundledMatch.audioUrl;
      item.remoteAudioUrl = item.remoteAudioUrl || bundledMatch.remoteAudioUrl;
    }
    byId.set(item.id, item);
  }

  // Keep bundled Live Arena streams or core entries only if not already present from remote
  for (const b of bundledItems || []) {
    if (!byId.has(b.id) && b.section === 'live') {
      byId.set(b.id, b);
    }
  }

  return Array.from(byId.values());
}

export const RemoteSyncService = __Protect__(
  true,
  class RemoteSyncService {
    constructor(dataDir, siteOrigin = SITE_ORIGIN) {
      this.dataDir = dataDir;
      this.siteOrigin = String(siteOrigin || SITE_ORIGIN).replace(/\/+$/, '');
      this.cachePath = path.join(dataDir, 'remote-catalog-cache.json');
      this.__bundled = buildEntertainmentCatalog();
      this.__catalog = [...this.__bundled];
      this.__etag = '';
      this.__catalogSig = '';
      this.__meta = {
        source: 'bundled',
        catalogVersion: null,
        playerVersion: DEFAULT_PLAYER_VERSION,
        playerEngineUrl: `${this.siteOrigin}/player/player-engine.js`,
        playerCssUrl: `${this.siteOrigin}/player/player-engine.css`,
        lastSyncedAt: null,
        liveCmsCount: 0,
        totalItems: this.__catalog.length,
        lastError: null,
      };
      this.__loadCache();
    }

    __loadCache() {
      try {
        fs.mkdirSync(this.dataDir, { recursive: true });
        if (!fs.existsSync(this.cachePath)) return;
        const parsed = JSON.parse(fs.readFileSync(this.cachePath, 'utf8'));
        if (parsed && Array.isArray(parsed.items) && parsed.items.length > 0) {
          this.__catalog = mergeCatalogLists(parsed.items, this.__bundled, this.siteOrigin);
          this.__meta = {
            ...this.__meta,
            source: 'cached',
            catalogVersion: parsed.catalogVersion || null,
            playerVersion: parsed.playerVersion || DEFAULT_PLAYER_VERSION,
            playerEngineUrl: parsed.playerEngineUrl || `${this.siteOrigin}/player/player-engine.js`,
            playerCssUrl: parsed.playerCssUrl || `${this.siteOrigin}/player/player-engine.css`,
            lastSyncedAt: parsed.syncedAt || parsed.cachedAt || null,
            liveCmsCount: Number(parsed.liveCmsCount || 0),
            totalItems: this.__catalog.length,
            lastError: null,
          };
        }
      } catch {
        // Ignore corrupt cache and stay on bundled catalog
      }
    }

    async __saveCache(rawPayload) {
      try {
        fs.mkdirSync(this.dataDir, { recursive: true });
        await fs.promises.writeFile(
          this.cachePath,
          JSON.stringify({ ...rawPayload, cachedAt: new Date().toISOString() }, null, 2),
          'utf8'
        );
      } catch {
        // Non-fatal cache write failure
      }
    }

    getCatalog() {
      return structuredClone(this.__catalog);
    }

    getStatus() {
      return structuredClone(this.__meta);
    }

    async syncNow() {
      const endpoint = `${this.siteOrigin}/api/media-catalog`;
      const prevPlayerVersion = this.__meta.playerVersion;
      const prevCount = this.__catalog.length;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      try {
        const reqHeaders = { Accept: 'application/json' };
        if (this.__etag) reqHeaders['If-None-Match'] = this.__etag;
        const res = await fetch(endpoint, {
          headers: reqHeaders,
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (res.status === 304) {
          this.__meta.lastSyncedAt = new Date().toISOString();
          return {
            ok: true,
            changed: false,
            status: this.getStatus(),
            catalog: this.getCatalog(),
            playerUpgraded: false,
            addedCount: 0,
          };
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const etag = res.headers?.get?.('etag') || '';
        if (etag) this.__etag = etag;
        const payload = await res.json();
        if (!payload || !Array.isArray(payload.items) || payload.items.length === 0) {
          throw new Error('Remote media catalog returned empty payload');
        }

        const merged = mergeCatalogLists(payload.items, this.__bundled, this.siteOrigin);
        const nextSig = `${merged.length}:${payload.playerVersion || ''}:${merged[0]?.id || ''}:${payload.liveCmsCount || 0}`;
        const changed = nextSig !== this.__catalogSig || this.__meta.source !== 'live';
        this.__catalogSig = nextSig;
        this.__catalog = merged;
        this.__meta = {
          source: 'live',
          catalogVersion: payload.catalogVersion || new Date().toISOString(),
          playerVersion: payload.playerVersion || DEFAULT_PLAYER_VERSION,
          playerEngineUrl: payload.playerEngineUrl || `${this.siteOrigin}/player/player-engine.js`,
          playerCssUrl: payload.playerCssUrl || `${this.siteOrigin}/player/player-engine.css`,
          lastSyncedAt: payload.syncedAt || new Date().toISOString(),
          liveCmsCount: Number(payload.liveCmsCount || 0),
          totalItems: merged.length,
          lastError: null,
        };
        if (changed) await this.__saveCache(payload);
        return {
          ok: true,
          changed,
          status: this.getStatus(),
          catalog: this.getCatalog(),
          playerUpgraded: this.__meta.playerVersion !== prevPlayerVersion,
          addedCount: Math.max(0, merged.length - prevCount),
        };
      } catch (err) {
        clearTimeout(timer);
        this.__meta.lastError = err?.message || 'Sync failed';
        return {
          ok: false,
          error: this.__meta.lastError,
          status: this.getStatus(),
          catalog: this.getCatalog(),
          playerUpgraded: false,
          addedCount: 0,
        };
      }
    }
  },
  { mode: 'fast' }
);
