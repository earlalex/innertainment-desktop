/**
 * src/services/firebase-account-service.mjs
 *
 * Native Firebase Authentication & Cloud Firestore Account Service for Innertainment Media Desktop.
 *  - Uses Firebase Identity Toolkit REST API + Cloud Firestore REST API (zero file:// domain issues!)
 *  - Encrypts refresh tokens & session credentials inside Electron safeStorage (DPAPI / Keychain)
 *  - Shares the exact same Firebase Auth & Firestore `users/{uid}` profile as innertainment.media & /mobile/
 *  - Supports Sign Up, Sign In, Password Reset, Session Restore, Account Detail Updates & Cloud Watch Sync
 */

import fs from 'node:fs';
import path from 'node:path';
import __Protect__ from '../../vendor/protectjs/protect.esm.js';
import { SITE_ORIGIN } from '../core/catalog.mjs';

const IDKIT_BASE = 'https://identitytoolkit.googleapis.com/v1';
const SECURE_TOKEN_URL = 'https://securetoken.googleapis.com/v1/token';

function toFsValue(val) {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((v) => toFsValue(v)) } };
  }
  if (typeof val === 'object') {
    const fields = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) fields[k] = toFsValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function fromFsValue(v) {
  if (!v || typeof v !== 'object') return null;
  if ('stringValue' in v) return v.stringValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('nullValue' in v) return null;
  if ('timestampValue' in v) return v.timestampValue;
  if ('arrayValue' in v) return (v.arrayValue?.values || []).map(fromFsValue);
  if ('mapValue' in v) {
    const out = {};
    for (const [k, fv] of Object.entries(v.mapValue?.fields || {})) {
      out[k] = fromFsValue(fv);
    }
    return out;
  }
  return null;
}

function fromFsDoc(docJson) {
  const out = {};
  for (const [k, v] of Object.entries(docJson?.fields || {})) {
    out[k] = fromFsValue(v);
  }
  return out;
}

export function formatIdentityError(codeOrMsg) {
  const c = String(codeOrMsg || '').toUpperCase();
  const map = {
    EMAIL_EXISTS: 'An account with this email already exists. Try signing in instead.',
    INVALID_EMAIL: 'Please enter a valid email address.',
    WEAK_PASSWORD: 'Password must be at least 6 characters long.',
    EMAIL_NOT_FOUND: 'No account found with that email. Create a free account first.',
    INVALID_PASSWORD: 'Incorrect password. Please try again or use Forgot Password.',
    INVALID_LOGIN_CREDENTIALS: 'Invalid email or password. Please check your credentials.',
    TOO_MANY_ATTEMPTS_TRY_LATER: 'Too many attempts — wait a minute and try again.',
    USER_DISABLED: 'This account has been disabled.',
  };
  for (const [k, msg] of Object.entries(map)) {
    if (c.includes(k)) return msg;
  }
  return String(codeOrMsg || 'Authentication error. Please try again.');
}

export const FirebaseAccountService = __Protect__(
  true,
  class FirebaseAccountService {
    constructor(dataDir, safeStorageBridge = null, siteOrigin = SITE_ORIGIN) {
      this.dataDir = dataDir;
      this.siteOrigin = siteOrigin;
      this.sessionFile = path.join(dataDir, 'auth-session.enc.json');
      this.__safeStorage = safeStorageBridge;
      this.__fbConfig = null;
      this.__session = null; // { uid, email, idToken, refreshToken, expiresAt, account }
      this.__loadSessionFromDisk();
    }

    __encrypt(str) {
      if (this.__safeStorage?.isEncryptionAvailable?.()) {
        return { enc: 'safeStorage', data: this.__safeStorage.encryptString(str).toString('base64') };
      }
      return { enc: 'plain-test', data: Buffer.from(str, 'utf8').toString('base64') };
    }

    __decrypt(env) {
      if (!env?.data) return '';
      if (env.enc === 'safeStorage' && this.__safeStorage?.isEncryptionAvailable?.()) {
        return this.__safeStorage.decryptString(Buffer.from(env.data, 'base64'));
      }
      return Buffer.from(env.data, 'base64').toString('utf8');
    }

    __loadSessionFromDisk() {
      fs.mkdirSync(this.dataDir, { recursive: true });
      if (!fs.existsSync(this.sessionFile)) return;
      try {
        const raw = JSON.parse(fs.readFileSync(this.sessionFile, 'utf8'));
        const decrypted = this.__decrypt(raw);
        if (decrypted) this.__session = JSON.parse(decrypted);
      } catch {
        this.__session = null;
      }
    }

    __persistSession() {
      if (!this.__session) {
        if (fs.existsSync(this.sessionFile)) fs.rmSync(this.sessionFile, { force: true });
        return;
      }
      const envelope = this.__encrypt(JSON.stringify(this.__session));
      fs.writeFileSync(this.sessionFile, JSON.stringify(envelope, null, 2), 'utf8');
    }

    async __ensureFirebaseConfig() {
      if (this.__fbConfig?.apiKey && this.__fbConfig?.projectId) return this.__fbConfig;
      const res = await fetch(`${this.siteOrigin}/api/public-config`);
      if (!res.ok) throw new Error(`Unable to fetch live Firebase config (HTTP ${res.status})`);
      const cfg = await res.json();
      if (!cfg?.firebase?.apiKey || !cfg?.firebase?.projectId) {
        throw new Error('Innertainment Media Firebase Auth is not configured.');
      }
      this.__fbConfig = cfg.firebase;
      return this.__fbConfig;
    }

    async getIdToken() {
      return this.__ensureFreshIdToken();
    }

    async __ensureFreshIdToken() {
      if (!this.__session?.refreshToken) return '';
      if (this.__session.idToken && Date.now() < (this.__session.expiresAt || 0) - 60_000) {
        return this.__session.idToken;
      }
      const fb = await this.__ensureFirebaseConfig();
      const res = await fetch(`${SECURE_TOKEN_URL}?key=${encodeURIComponent(fb.apiKey)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: this.__session.refreshToken,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.id_token) {
        this.__session = null;
        this.__persistSession();
        return '';
      }
      this.__session.idToken = data.id_token;
      this.__session.refreshToken = data.refresh_token || this.__session.refreshToken;
      this.__session.expiresAt = Date.now() + (Number(data.expires_in) || 3600) * 1000;
      this.__persistSession();
      return this.__session.idToken;
    }

    __firestoreUserUrl(projectId, uid) {
      return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/users/${encodeURIComponent(uid)}`;
    }

    async __fetchFirestoreAccount(uid, idToken, fallbackEmail = '', fallbackName = '') {
      const fb = await this.__ensureFirebaseConfig();
      const url = this.__firestoreUserUrl(fb.projectId, uid);
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      if (res.ok) {
        const doc = fromFsDoc(await res.json());
        const planTier =
          doc.planTier ||
          (doc.subscriptionActive || doc.role === 'member' || doc.role === 'admin' ? 'all_access' : 'free');
        return {
          uid,
          email: doc.email || fallbackEmail,
          displayName: doc.displayName || fallbackName || (fallbackEmail ? fallbackEmail.split('@')[0] : 'Member'),
          bio: doc.bio || '',
          favoriteGenre: doc.favoriteGenre || '',
          photoURL: doc.photoURL || '',
          role: doc.role || 'subscriber',
          planTier,
          subscriptionActive: Boolean(doc.subscriptionActive),
          createdAt: doc.createdAt || '',
          updatedAt: doc.updatedAt || '',
          watchLibrary: doc.watchLibrary || null,
        };
      }
      return {
        uid,
        email: fallbackEmail,
        displayName: fallbackName || (fallbackEmail ? fallbackEmail.split('@')[0] : 'Member'),
        bio: '',
        favoriteGenre: '',
        photoURL: '',
        role: 'subscriber',
        planTier: 'free',
        subscriptionActive: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        watchLibrary: null,
      };
    }

    async __patchFirestoreUser(uid, idToken, fieldsObj) {
      const fb = await this.__ensureFirebaseConfig();
      const keys = Object.keys(fieldsObj).filter((k) => fieldsObj[k] !== undefined);
      const qs = keys.map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join('&');
      const url = `${this.__firestoreUserUrl(fb.projectId, uid)}?${qs}`;
      const fsFields = {};
      for (const k of keys) fsFields[k] = toFsValue(fieldsObj[k]);

      const res = await fetch(url, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ fields: fsFields }),
      });
      if (!res.ok) {
        const txt = await res.text().catch(() => '');
        throw new Error(`Could not save account profile to cloud (HTTP ${res.status}): ${txt.slice(0, 140)}`);
      }
      return fromFsDoc(await res.json());
    }

    getCurrentAccount() {
      if (!this.__session?.uid) return null;
      return structuredClone(this.__session.account || null);
    }

    async restoreSession() {
      if (!this.__session?.refreshToken) return { authenticated: false, account: null };
      try {
        const idToken = await this.__ensureFreshIdToken();
        if (!idToken) return { authenticated: false, account: null };
        const account = await this.__fetchFirestoreAccount(
          this.__session.uid,
          idToken,
          this.__session.email,
          this.__session.account?.displayName || ''
        );
        this.__session.account = account;
        this.__persistSession();
        return { authenticated: true, account: structuredClone(account) };
      } catch {
        return { authenticated: Boolean(this.__session?.account), account: this.getCurrentAccount() };
      }
    }

    async signUp({ displayName = '', email, password }) {
      const fb = await this.__ensureFirebaseConfig();
      const cleanEmail = String(email || '').trim();
      const cleanName = String(displayName || '').trim() || cleanEmail.split('@')[0] || 'Member';
      if (!cleanEmail || !password || String(password).length < 6) {
        return { ok: false, error: 'Enter a valid email and a password of at least 6 characters.' };
      }

      const res = await fetch(`${IDKIT_BASE}/accounts:signUp?key=${encodeURIComponent(fb.apiKey)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleanEmail, password, returnSecureToken: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.idToken) {
        return { ok: false, error: formatIdentityError(data?.error?.message) };
      }

      // Set Firebase Auth displayName
      await fetch(`${IDKIT_BASE}/accounts:update?key=${encodeURIComponent(fb.apiKey)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: data.idToken, displayName: cleanName, returnSecureToken: false }),
      }).catch(() => {});

      const nowIso = new Date().toISOString();
      // Create safe subscriber profile in Firestore (matches firestore.rules)
      await this.__patchFirestoreUser(data.localId, data.idToken, {
        id: data.localId,
        userId: data.localId,
        email: data.email || cleanEmail,
        displayName: cleanName,
        role: 'subscriber',
        createdAt: nowIso,
        updatedAt: nowIso,
      }).catch(() => {});

      const account = await this.__fetchFirestoreAccount(data.localId, data.idToken, data.email || cleanEmail, cleanName);
      this.__session = {
        uid: data.localId,
        email: data.email || cleanEmail,
        idToken: data.idToken,
        refreshToken: data.refreshToken,
        expiresAt: Date.now() + (Number(data.expiresIn) || 3600) * 1000,
        account,
      };
      this.__persistSession();
      return { ok: true, account: structuredClone(account) };
    }

    async signIn({ email, password }) {
      const fb = await this.__ensureFirebaseConfig();
      const cleanEmail = String(email || '').trim();
      if (!cleanEmail || !password) {
        return { ok: false, error: 'Enter both your email and password.' };
      }

      const res = await fetch(`${IDKIT_BASE}/accounts:signInWithPassword?key=${encodeURIComponent(fb.apiKey)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleanEmail, password, returnSecureToken: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.idToken) {
        return { ok: false, error: formatIdentityError(data?.error?.message) };
      }

      const account = await this.__fetchFirestoreAccount(
        data.localId,
        data.idToken,
        data.email || cleanEmail,
        data.displayName || ''
      );
      this.__session = {
        uid: data.localId,
        email: data.email || cleanEmail,
        idToken: data.idToken,
        refreshToken: data.refreshToken,
        expiresAt: Date.now() + (Number(data.expiresIn) || 3600) * 1000,
        account,
      };
      this.__persistSession();
      return { ok: true, account: structuredClone(account) };
    }

    async updateAccountDetails({ displayName, bio, favoriteGenre, photoURL }) {
      if (!this.__session?.uid) return { ok: false, error: 'Sign in first to update your account details.' };
      const fb = await this.__ensureFirebaseConfig();
      const idToken = await this.__ensureFreshIdToken();
      if (!idToken) return { ok: false, error: 'Session expired. Please sign in again.' };

      const cleanName = String(displayName || '').trim() || this.__session.account?.displayName || 'Member';
      const cleanPhoto = typeof photoURL === 'string' ? photoURL.trim() : this.__session.account?.photoURL || '';
      const cleanBio = typeof bio === 'string' ? bio.trim() : this.__session.account?.bio || '';
      const cleanGenre = typeof favoriteGenre === 'string' ? favoriteGenre.trim() : this.__session.account?.favoriteGenre || '';

      // Update Firebase Auth profile
      const authPayload = { idToken, displayName: cleanName, returnSecureToken: false };
      if (cleanPhoto) authPayload.photoUrl = cleanPhoto;
      await fetch(`${IDKIT_BASE}/accounts:update?key=${encodeURIComponent(fb.apiKey)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(authPayload),
      });

      // Update Firestore user document (strictly non-privileged fields)
      await this.__patchFirestoreUser(this.__session.uid, idToken, {
        id: this.__session.uid,
        userId: this.__session.uid,
        email: this.__session.email,
        displayName: cleanName,
        bio: cleanBio,
        favoriteGenre: cleanGenre,
        photoURL: cleanPhoto,
        updatedAt: new Date().toISOString(),
      });

      const refreshed = await this.__fetchFirestoreAccount(this.__session.uid, idToken, this.__session.email, cleanName);
      this.__session.account = refreshed;
      this.__persistSession();
      return { ok: true, account: structuredClone(refreshed) };
    }

    async syncWatchLibrary(libraryState) {
      if (!this.__session?.uid) return { ok: false, skipped: true };
      try {
        const idToken = await this.__ensureFreshIdToken();
        if (!idToken) return { ok: false, skipped: true };
        await this.__patchFirestoreUser(this.__session.uid, idToken, {
          id: this.__session.uid,
          userId: this.__session.uid,
          email: this.__session.email,
          watchLibrary: {
            progress: libraryState?.progress || {},
            watchlist: libraryState?.watchlist || [],
            favorites: libraryState?.favorites || [],
            updatedAt: new Date().toISOString(),
          },
          updatedAt: new Date().toISOString(),
        });
        return { ok: true };
      } catch (err) {
        return { ok: false, error: err.message };
      }
    }

    async sendPasswordReset(email) {
      const fb = await this.__ensureFirebaseConfig();
      const targetEmail = String(email || this.__session?.email || '').trim();
      if (!targetEmail) return { ok: false, error: 'Enter your email address first.' };
      const res = await fetch(`${IDKIT_BASE}/accounts:sendOobCode?key=${encodeURIComponent(fb.apiKey)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestType: 'PASSWORD_RESET', email: targetEmail }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return { ok: false, error: formatIdentityError(data?.error?.message) };
      return { ok: true, email: targetEmail };
    }

    signOut() {
      this.__session = null;
      this.__persistSession();
      return { ok: true };
    }
  },
  { mode: 'fast' }
);
