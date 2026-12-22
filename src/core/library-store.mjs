/**
 * src/core/library-store.mjs
 *
 * ProtectJS v3.1-encapsulated Viewer Personalization & Watch Progress Store:
 *  - Second-by-second playback position, % watched, total watch time, and completion detection
 *  - Continue Watching rail, Watchlist ("To Watch / My List"), Watched History & Favorites
 *  - Active member profile, subscription tier & 72-hour IP-bound Watch Token ledger
 */

import fs from 'node:fs';
import path from 'node:path';
import __Protect__, { createSelfHealingBoundary, plainObject } from '../../vendor/protectjs/protect.esm.min.js';
import { formatDuration, formatWatchTimeHuman } from './catalog.mjs';

const AFFINITY_HALF_LIFE_MS = 14 * 24 * 60 * 60 * 1000;

function decayAffinityScore(entry, now = Date.now()) {
  const score = Number(entry?.score ?? entry ?? 0);
  const ts = Number(entry?.ts || now);
  if (!Number.isFinite(score) || score <= 0) return 0;
  return score * Math.pow(0.5, Math.max(0, now - ts) / AFFINITY_HALF_LIFE_MS);
}

function extractItemTags(item) {
  if (!item || typeof item !== 'object') return [];
  const out = new Set();
  if (item.section) out.add(String(item.section).toLowerCase());
  if (item.mediaType) out.add(String(item.mediaType).toLowerCase());
  if (item.category) out.add(String(item.category).toLowerCase().trim());
  if (item.badge) out.add(String(item.badge).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim());
  if (Array.isArray(item.tags)) item.tags.forEach((t) => { if (t) out.add(String(t).toLowerCase().trim()); });
  return Array.from(out).filter((t) => t && t.length >= 2);
}

const healLibraryState = createSelfHealingBoundary(
  {
    profile: plainObject(),
    progress: plainObject(),
    watchlist: 'Array',
    favorites: 'Array',
    personalization: plainObject(),
  },
  (raw) => {
    const def = buildDefaultState();
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    return {
      ...def,
      ...src,
      profile: { ...def.profile, ...(src.profile && typeof src.profile === 'object' && !Array.isArray(src.profile) ? src.profile : {}) },
      progress: src.progress && typeof src.progress === 'object' && !Array.isArray(src.progress) ? src.progress : {},
      watchlist: Array.isArray(src.watchlist) ? src.watchlist : def.watchlist,
      favorites: Array.isArray(src.favorites) ? src.favorites : def.favorites,
      personalization: {
        ...def.personalization,
        ...(src.personalization && typeof src.personalization === 'object' && !Array.isArray(src.personalization) ? src.personalization : {}),
      },
    };
  },
  { name: 'DesktopLibraryStore', stripProtected: true }
);

function buildDefaultState() {
  return {
    schema: 'innertainment-library/v1',
    profile: {
      displayName: 'Innertainment Member',
      email: '',
      planTier: 'free', // 'free' | 'all_access' | 'ascended_master'
      unlockedTokens: {}, // itemId -> { unlockedAt, expiresAt }
    },
    progress: {}, // itemId -> { positionSeconds, durationSeconds, percentWatched, status, lastWatchedAt, completedAt, playCount, totalTimeWatchedSeconds }
    watchlist: ['im-dfect-prologue', 'im-podcast-ascension-s1e1', 'im-dfect-s1e1'],
    favorites: ['im-audio-kav-automaton'],
    personalization: {
      enabled: true,
      affinities: {},
    },
    updatedAt: new Date().toISOString(),
  };
}

export const LibraryStore = __Protect__(
  true,
  class LibraryStore {
    constructor(dataDir) {
      this.dataDir = dataDir;
      this.filePath = path.join(dataDir, 'viewer-library.json');
      this.__state = buildDefaultState();
      this.__load();
    }

    __load() {
      fs.mkdirSync(this.dataDir, { recursive: true });
      if (fs.existsSync(this.filePath)) {
        try {
          const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
          const def = buildDefaultState();
          const healed = healLibraryState(parsed);
          this.__state = {
            ...def,
            ...healed,
            profile: { ...def.profile, ...(healed.profile || {}) },
            progress: healed.progress || {},
            watchlist: Array.isArray(healed.watchlist) ? healed.watchlist : def.watchlist,
            favorites: Array.isArray(healed.favorites) ? healed.favorites : def.favorites,
            personalization: {
              ...def.personalization,
              ...(healed.personalization && typeof healed.personalization === 'object' ? healed.personalization : {}),
            },
          };
        } catch {
          this.__state = buildDefaultState();
        }
      } else {
        this.__save(true);
      }
    }

    __save(immediate = false) {
      this.__state.updatedAt = new Date().toISOString();
      const serialized = JSON.stringify(this.__state, null, 2);
      if (immediate) {
        fs.writeFileSync(this.filePath, serialized, 'utf8');
        return;
      }
      // Non-blocking async persistence so playback progress ticks never stall the Electron main thread
      fs.promises.writeFile(this.filePath, serialized, 'utf8').catch(() => {});
    }

    getState() {
      return structuredClone(this.__state);
    }

    getProfile() {
      return structuredClone(this.__state.profile);
    }

    updateProfile(patch = {}) {
      const p = this.__state.profile;
      if (typeof patch.displayName === 'string' && patch.displayName.trim()) {
        p.displayName = patch.displayName.trim();
      }
      if (typeof patch.email === 'string') {
        p.email = patch.email.trim();
      }
      if (['free', 'all_access', 'ascended_master'].includes(patch.planTier)) {
        p.planTier = patch.planTier;
      }
      this.__save();
      return this.getProfile();
    }

    unlockWatchToken(itemId, hours = 72) {
      if (!itemId) return { ok: false, error: 'Missing itemId' };
      const now = Date.now();
      const expiresAt = new Date(now + Math.max(1, Number(hours) || 72) * 3600 * 1000).toISOString();
      this.__state.profile.unlockedTokens[itemId] = {
        unlockedAt: new Date(now).toISOString(),
        expiresAt,
      };
      this.__save();
      return { ok: true, itemId, expiresAt };
    }

    hasActiveAccess(item) {
      if (!item || item.access === 'free') return true;
      const tier = this.__state.profile.planTier;
      if (tier === 'ascended_master' || tier === 'all_access') return true;
      const tok = this.__state.profile.unlockedTokens?.[item.id];
      if (tok && Date.parse(tok.expiresAt) > Date.now()) return true;
      return false;
    }

    recordProgress({ itemId, positionSeconds = 0, durationSeconds = 0, deltaSeconds = 0 }) {
      if (!itemId) return null;
      const prev = this.__state.progress[itemId] || {
        positionSeconds: 0,
        durationSeconds: 0,
        percentWatched: 0,
        status: 'unwatched',
        lastWatchedAt: null,
        completedAt: null,
        playCount: 0,
        totalTimeWatchedSeconds: 0,
      };

      const dur = Math.max(0, Number(durationSeconds) || prev.durationSeconds || 0);
      const pos = Math.max(0, Math.min(dur || Number.MAX_SAFE_INTEGER, Number(positionSeconds) || 0));
      const delta = Math.max(0, Math.min(300, Number(deltaSeconds) || 0));
      const pct = dur > 0 ? Math.min(100, Math.round((pos / dur) * 100)) : prev.percentWatched;
      const nowIso = new Date().toISOString();

      const completedNow = dur > 0 && (pct >= 90 || (dur - pos) <= 10);
      const nextStatus = completedNow ? 'completed' : pos > 0 || prev.status === 'in_progress' ? 'in_progress' : 'unwatched';

      const next = {
        positionSeconds: completedNow ? dur : Math.round(pos),
        durationSeconds: Math.round(dur),
        percentWatched: completedNow ? 100 : pct,
        status: nextStatus,
        lastWatchedAt: nowIso,
        completedAt: completedNow ? prev.completedAt || nowIso : prev.completedAt,
        playCount: prev.playCount === 0 ? 1 : prev.playCount,
        totalTimeWatchedSeconds: Math.round((prev.totalTimeWatchedSeconds || 0) + delta),
      };

      this.__state.progress[itemId] = next;
      this.__save();
      return structuredClone(next);
    }

    markCompleted(itemId, durationSeconds = 0) {
      if (!itemId) return null;
      const prev = this.__state.progress[itemId] || {};
      const dur = Math.max(0, Number(durationSeconds) || prev.durationSeconds || 60);
      const nowIso = new Date().toISOString();
      const added = Math.max(0, dur - (prev.positionSeconds || 0));
      const next = {
        positionSeconds: dur,
        durationSeconds: dur,
        percentWatched: 100,
        status: 'completed',
        lastWatchedAt: nowIso,
        completedAt: nowIso,
        playCount: (prev.playCount || 0) + 1,
        totalTimeWatchedSeconds: Math.round((prev.totalTimeWatchedSeconds || 0) + added),
      };
      this.__state.progress[itemId] = next;
      this.__save();
      return structuredClone(next);
    }

    resetProgress(itemId) {
      if (!itemId) return false;
      delete this.__state.progress[itemId];
      this.__save();
      return true;
    }

    toggleWatchlist(itemId) {
      if (!itemId) return { inWatchlist: false, watchlist: [...this.__state.watchlist] };
      const idx = this.__state.watchlist.indexOf(itemId);
      let inWatchlist = false;
      if (idx >= 0) {
        this.__state.watchlist.splice(idx, 1);
      } else {
        this.__state.watchlist.unshift(itemId);
        inWatchlist = true;
      }
      this.__save();
      return { inWatchlist, watchlist: [...this.__state.watchlist] };
    }

    toggleFavorite(itemId) {
      if (!itemId) return { isFavorite: false, favorites: [...this.__state.favorites] };
      const idx = this.__state.favorites.indexOf(itemId);
      let isFavorite = false;
      if (idx >= 0) {
        this.__state.favorites.splice(idx, 1);
      } else {
        this.__state.favorites.unshift(itemId);
        isFavorite = true;
      }
      this.__save();
      return { isFavorite, favorites: [...this.__state.favorites] };
    }

    recordAffinitySignal(item, weight = 1.5) {
      const pers = this.__state.personalization || (this.__state.personalization = { enabled: true, affinities: {} });
      if (pers.enabled === false) return structuredClone(pers);
      const now = Date.now();
      const aff = pers.affinities && typeof pers.affinities === 'object' ? pers.affinities : {};
      for (const tag of extractItemTags(item)) {
        const cur = decayAffinityScore(aff[tag], now);
        aff[tag] = { score: Math.min(100, Number((cur + Number(weight || 1)).toFixed(2))), ts: now };
      }
      const trimmed = Object.entries(aff)
        .map(([k, v]) => [k, { score: Number(decayAffinityScore(v, now).toFixed(2)), ts: now }])
        .filter(([, v]) => v.score >= 0.1)
        .sort((a, b) => b[1].score - a[1].score)
        .slice(0, 24);
      pers.affinities = Object.fromEntries(trimmed);
      this.__save();
      return structuredClone(pers);
    }

    setPersonalizationEnabled(enabled) {
      const pers = this.__state.personalization || (this.__state.personalization = { enabled: true, affinities: {} });
      pers.enabled = Boolean(enabled);
      this.__save();
      return structuredClone(pers);
    }

    resetPersonalization() {
      const pers = this.__state.personalization || { enabled: true, affinities: {} };
      this.__state.personalization = { enabled: pers.enabled !== false, affinities: {} };
      this.__save();
      return structuredClone(this.__state.personalization);
    }

    mergeCloudWatchLibrary(cloudLib) {
      if (!cloudLib || typeof cloudLib !== 'object') return false;
      let changed = false;
      if (cloudLib.progress && typeof cloudLib.progress === 'object') {
        for (const [id, cp] of Object.entries(cloudLib.progress)) {
          const lp = this.__state.progress[id];
          const cloudPos = Number(cp.positionSeconds ?? cp.pos ?? 0);
          const cloudDur = Number(cp.durationSeconds ?? cp.dur ?? 60);
          const cloudPct = Number(cp.percentWatched ?? cp.pct ?? 0);
          const cloudTs = Number(cp.updatedAt || Date.parse(cp.lastWatchedAt || 0) || 0);
          const localTs = lp ? Date.parse(lp.lastWatchedAt || 0) : 0;
          if (!lp || cloudTs > localTs || cloudPct > (lp.percentWatched || 0)) {
            this.__state.progress[id] = {
              positionSeconds: Math.round(cloudPos),
              durationSeconds: Math.round(cloudDur),
              percentWatched: Math.min(100, Math.round(cloudPct)),
              status: cp.status || (cloudPct >= 90 ? 'completed' : cloudPos > 0 ? 'in_progress' : 'unwatched'),
              lastWatchedAt: cp.lastWatchedAt || new Date(cloudTs || Date.now()).toISOString(),
              completedAt: cp.completedAt || (cloudPct >= 90 ? new Date().toISOString() : null),
              playCount: Number(cp.playCount || 1),
              totalTimeWatchedSeconds: Number(cp.totalTimeWatchedSeconds ?? cp.total ?? cloudPos),
            };
            changed = true;
          }
        }
      }
      if (Array.isArray(cloudLib.watchlist)) {
        const merged = Array.from(new Set([...cloudLib.watchlist, ...this.__state.watchlist]));
        if (merged.length !== this.__state.watchlist.length) {
          this.__state.watchlist = merged;
          changed = true;
        }
      }
      if (Array.isArray(cloudLib.favorites)) {
        const merged = Array.from(new Set([...cloudLib.favorites, ...this.__state.favorites]));
        if (merged.length !== this.__state.favorites.length) {
          this.__state.favorites = merged;
          changed = true;
        }
      }
      if (changed) this.__save();
      return changed;
    }

    buildPersonalizedDashboard(catalogItems = []) {
      const byId = new Map(catalogItems.map((it) => [it.id, it]));
      const watchSet = new Set(this.__state.watchlist);
      const favSet = new Set(this.__state.favorites);

      let totalWatchSeconds = 0;
      let completedCount = 0;
      let inProgressCount = 0;

      const enriched = catalogItems.map((item) => {
        const p = this.__state.progress[item.id] || null;
        const dur = p?.durationSeconds || item.durationSeconds || 0;
        const pos = p?.positionSeconds || 0;
        const pct = p?.percentWatched || 0;
        const status = p?.status || 'unwatched';
        if (p?.totalTimeWatchedSeconds) totalWatchSeconds += p.totalTimeWatchedSeconds;
        if (status === 'completed') completedCount++;
        else if (status === 'in_progress' && pct > 0) inProgressCount++;

        const remainingSeconds = Math.max(0, dur - pos);
        return {
          ...item,
          hasAccess: this.hasActiveAccess(item),
          inWatchlist: watchSet.has(item.id),
          isFavorite: favSet.has(item.id),
          watchProgress: {
            positionSeconds: pos,
            durationSeconds: dur,
            percentWatched: pct,
            status,
            remainingSeconds,
            remainingFormatted: remainingSeconds > 0 ? `${formatWatchTimeHuman(remainingSeconds)} left` : 'Completed',
            resumeLabel: pos > 0 ? formatDuration(pos) : '0:00',
            lastWatchedAt: p?.lastWatchedAt || null,
            completedAt: p?.completedAt || null,
            totalTimeWatchedSeconds: p?.totalTimeWatchedSeconds || 0,
          },
        };
      });

      const continueWatching = enriched
        .filter((it) => it.watchProgress.status === 'in_progress' && it.watchProgress.percentWatched > 0)
        .sort((a, b) => Date.parse(b.watchProgress.lastWatchedAt || 0) - Date.parse(a.watchProgress.lastWatchedAt || 0));

      const watchedHistory = enriched
        .filter((it) => it.watchProgress.status === 'completed')
        .sort(
          (a, b) =>
            Date.parse(b.watchProgress.completedAt || b.watchProgress.lastWatchedAt || 0) -
            Date.parse(a.watchProgress.completedAt || a.watchProgress.lastWatchedAt || 0)
        );

      const toWatch = this.__state.watchlist
        .map((id) => enriched.find((x) => x.id === id))
        .filter(Boolean);

      const totalCatalogCount = catalogItems.length;
      const overallCompletionPercent =
        totalCatalogCount > 0 ? Math.round((completedCount / totalCatalogCount) * 100) : 0;

      // Zero-stress on-device affinity ranking (14-day exponential decay, 0 server calls)
      const pers = this.__state.personalization || { enabled: true, affinities: {} };
      const now = Date.now();
      const aff = pers.affinities && typeof pers.affinities === 'object' ? pers.affinities : {};
      const topTopics = pers.enabled !== false
        ? Object.entries(aff)
            .map(([key, val]) => ({ key, score: Number(decayAffinityScore(val, now).toFixed(2)) }))
            .filter((x) => x.score >= 0.2)
            .sort((a, b) => b.score - a.score)
            .slice(0, 8)
        : [];
      const recommendedForYou = pers.enabled !== false && topTopics.length > 0
        ? enriched
            .filter((it) => it.watchProgress.status !== 'completed')
            .map((it) => {
              let score = 0;
              for (const tag of extractItemTags(it)) score += decayAffinityScore(aff[tag], now);
              if (it.inWatchlist) score += 1.5;
              return { it, score };
            })
            .filter((x) => x.score > 0.25)
            .sort((a, b) => b.score - a.score)
            .slice(0, 10)
            .map((x) => x.it)
        : [];

      return {
        profile: this.getProfile(),
        personalization: {
          enabled: pers.enabled !== false,
          topTopics,
        },
        stats: {
          totalWatchSeconds,
          totalWatchFormatted: formatWatchTimeHuman(totalWatchSeconds),
          completedCount,
          inProgressCount,
          watchlistCount: toWatch.length,
          unwatchedCount: Math.max(0, totalCatalogCount - completedCount - inProgressCount),
          totalCatalogCount,
          overallCompletionPercent,
        },
        recommendedForYou,
        continueWatching,
        toWatch,
        watchedHistory,
        items: enriched,
      };
    }
  },
  { mode: 'fast' }
);
