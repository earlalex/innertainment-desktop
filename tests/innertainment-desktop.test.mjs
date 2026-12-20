import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { buildEntertainmentCatalog, BILLING_PLANS, parseDurationToSeconds, formatWatchTimeHuman } from '../src/core/catalog.mjs';
import { LibraryStore } from '../src/core/library-store.mjs';
import { UpdaterService, compareSemver, pickPlatformAsset } from '../src/services/updater-service.mjs';
import { FirebaseAccountService } from '../src/services/firebase-account-service.mjs';

test('Entertainment catalog & Stripe billing plans expose all Innertainment Media streaming verticals', () => {
  const catalog = buildEntertainmentCatalog();
  assert.ok(catalog.length >= 25, 'Should include Originals, Podcasts, Audio, Live, Full Videos & 21 Shorts');
  assert.ok(catalog.some((x) => x.section === 'originals'));
  assert.ok(catalog.some((x) => x.section === 'podcasts'));
  assert.ok(catalog.some((x) => x.section === 'audio'));
  assert.ok(catalog.some((x) => x.section === 'live'));
  assert.ok(catalog.some((x) => x.section === 'shorts'));

  assert.equal(parseDurationToSeconds('1:04:41'), 3881);
  assert.equal(formatWatchTimeHuman(3900), '1h 5m');

  const allAccess = BILLING_PLANS.find((p) => p.id === 'innertainment-streaming-all-access');
  assert.equal(allAccess.priceCents, 495);
  assert.ok(allAccess.stripePaymentLink.startsWith('https://buy.stripe.com/'));

  const token = BILLING_PLANS.find((p) => p.id === 'individual-watch-token-72h');
  assert.equal(token.priceCents, 195);
});

test('LibraryStore enforces ProtectJS encapsulation, tracks watch progress, Continue Watching, Watchlist & membership access', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'im-desk-lib-'));
  const catalog = buildEntertainmentCatalog();
  const store = new LibraryStore(tmp);

  // ProtectJS WeakMap guard blocks external access to __state
  assert.throws(() => store.__state, ReferenceError);

  // Record 40% watch progress on Ascension Avenue S1|E1
  const p1 = store.recordProgress({
    itemId: 'im-podcast-ascension-s1e1',
    positionSeconds: 1552,
    durationSeconds: 3881,
    deltaSeconds: 120,
  });
  assert.equal(p1.status, 'in_progress');
  assert.equal(p1.percentWatched, 40);

  // Auto-complete at >= 90% on D.F.E.C.T. Prologue
  const p2 = store.recordProgress({
    itemId: 'im-dfect-prologue',
    positionSeconds: 365,
    durationSeconds: 382,
    deltaSeconds: 180,
  });
  assert.equal(p2.status, 'completed');
  assert.equal(p2.percentWatched, 100);

  // Toggle watchlist & verify dashboard personalization
  const dash = store.buildPersonalizedDashboard(catalog);
  assert.equal(dash.stats.completedCount, 1);
  assert.equal(dash.stats.inProgressCount, 1);
  assert.equal(dash.stats.totalWatchSeconds, 300);
  assert.equal(dash.continueWatching.length, 1);
  assert.equal(dash.continueWatching[0].id, 'im-podcast-ascension-s1e1');
  assert.equal(dash.watchedHistory.length, 1);
  assert.equal(dash.watchedHistory[0].id, 'im-dfect-prologue');

  // Membership & 72-Hour Watch Token gating
  const s1e1 = catalog.find((x) => x.id === 'im-dfect-s1e1');
  assert.equal(store.hasActiveAccess(s1e1), false);
  store.unlockWatchToken('im-dfect-s1e1', 72);
  assert.equal(store.hasActiveAccess(s1e1), true);

  store.updateProfile({ displayName: 'Earl', planTier: 'all_access' });
  const vaultCut = catalog.find((x) => x.id === 'im-dfect-directors-cut');
  assert.equal(store.hasActiveAccess(vaultCut), true);

  // Reset progress cleanly
  store.resetProgress('im-dfect-prologue');
  const dashAfter = store.buildPersonalizedDashboard(catalog);
  assert.equal(dashAfter.stats.completedCount, 0);

  fs.rmSync(tmp, { recursive: true, force: true });
});

test('UpdaterService compares semver, picks OS installers & verifies SHA-256 across Windows, macOS & Linux', async () => {
  assert.ok(compareSemver('1.1.0', '1.0.0') > 0);
  const assets = [
    { name: 'Innertainment-Media-Setup-1.1.0-win-x64.exe', url: 'https://api.github.com/assets/1', size: 12 },
    { name: 'innertainment-desktop-1.1.0-mac-universal.dmg', url: 'https://api.github.com/assets/2', size: 12 },
    { name: 'innertainment-desktop-1.1.0-linux-x64.AppImage', url: 'https://api.github.com/assets/3', size: 12 },
  ];
  assert.equal(pickPlatformAsset(assets, 'win32').name, 'Innertainment-Media-Setup-1.1.0-win-x64.exe');
  assert.equal(pickPlatformAsset(assets, 'darwin').name, 'innertainment-desktop-1.1.0-mac-universal.dmg');
  assert.equal(pickPlatformAsset(assets, 'linux').name, 'innertainment-desktop-1.1.0-linux-x64.AppImage');

  const payload = Buffer.from('IM_INSTALLER');
  const expectedHash = createHash('sha256').update(payload).digest('hex');
  const updater = new UpdaterService({
    owner: 'earlalex',
    repo: 'innertainment-desktop',
    productName: 'Innertainment Media',
    currentVersion: '1.0.0',
  });

  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.endsWith('/releases/latest')) {
      return new Response(
        JSON.stringify({
          tag_name: 'v1.1.0',
          name: 'Innertainment Media Desktop v1.1.0',
          assets: [...assets, { name: 'SHA256SUMS.txt', url: 'https://api.github.com/assets/99', size: 120 }],
        }),
        { status: 200 }
      );
    }
    if (u.endsWith('/assets/99')) {
      return new Response(
        assets.map((a) => `${expectedHash}  ${a.name}`).join('\n'),
        { status: 200 }
      );
    }
    return new Response(payload, { status: 200, headers: { 'content-length': String(payload.length) } });
  };

  try {
    const chk = await updater.checkForUpdates();
    assert.equal(chk.ok, true);
    assert.equal(chk.updateAvailable, true);
    const dl = await updater.downloadUpdate();
    assert.equal(dl.ok, true);
    assert.equal(dl.verifiedChecksum, true);
    fs.rmSync(dl.filePath, { force: true });
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('FirebaseAccountService signs up, signs in, updates Desktop account details, syncs watch library & isolates tokens', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'im-acct-'));
  const svc = new FirebaseAccountService(tmp, null, 'https://innertainment.media');

  // ProtectJS WeakMap guard blocks direct reading of __session
  assert.throws(() => svc.__session, ReferenceError);

  const storedDoc = {
    fields: {
      id: { stringValue: 'uid_member_1' },
      email: { stringValue: 'viewer@innertainment.media' },
      displayName: { stringValue: 'Ada Viewer' },
      bio: { stringValue: '' },
      favoriteGenre: { stringValue: '' },
      role: { stringValue: 'subscriber' },
      createdAt: { stringValue: '2026-12-19T00:00:00.000Z' },
    },
  };

  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.includes('/api/public-config')) {
      return new Response(JSON.stringify({ firebase: { projectId: 'test-proj', apiKey: 'AIzaTestKey' } }), { status: 200 });
    }
    if (u.includes('accounts:signUp') || u.includes('accounts:signInWithPassword')) {
      return new Response(
        JSON.stringify({
          localId: 'uid_member_1',
          email: 'viewer@innertainment.media',
          displayName: storedDoc.fields.displayName.stringValue,
          idToken: 'mock_id_tok',
          refreshToken: 'mock_ref_tok',
          expiresIn: '3600',
        }),
        { status: 200 }
      );
    }
    if (u.includes('accounts:update')) {
      return new Response(JSON.stringify({ localId: 'uid_member_1' }), { status: 200 });
    }
    if (u.includes('/documents/users/uid_member_1')) {
      if ((opts.method || 'GET') === 'PATCH') {
        const body = JSON.parse(opts.body || '{}');
        Object.assign(storedDoc.fields, body.fields || {});
      }
      return new Response(JSON.stringify(storedDoc), { status: 200 });
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };

  try {
    const up = await svc.signUp({ displayName: 'Ada Viewer', email: 'viewer@innertainment.media', password: 'password123' });
    assert.equal(up.ok, true);
    assert.equal(up.account.displayName, 'Ada Viewer');
    assert.equal(up.account.role, 'subscriber');

    // Update account details on Desktop
    const upd = await svc.updateAccountDetails({
      displayName: 'Ada Cinema',
      bio: 'D.F.E.C.T. fan',
      favoriteGenre: 'Spirit-Fi / D.F.E.C.T.',
    });
    assert.equal(upd.ok, true);
    assert.equal(upd.account.displayName, 'Ada Cinema');
    assert.equal(upd.account.bio, 'D.F.E.C.T. fan');
    assert.equal(upd.account.favoriteGenre, 'Spirit-Fi / D.F.E.C.T.');

    // Sync watch library to cloud
    const synced = await svc.syncWatchLibrary({ progress: { 'im-dfect-prologue': { pct: 50 } }, watchlist: ['im-dfect-s1e1'] });
    assert.equal(synced.ok, true);

    // Sign out clears session cleanly
    svc.signOut();
    assert.equal(svc.getCurrentAccount(), null);
  } finally {
    globalThis.fetch = origFetch;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
