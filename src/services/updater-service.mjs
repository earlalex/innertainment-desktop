/**
 * src/services/updater-service.mjs
 *
 * Native In-App Auto-Updater for Foundation Desktop Apps (Manager & Studio).
 *  - Checks GitHub Releases API (supports both public & private repos via Vault/env/gh token)
 *  - Matches exact OS installer asset (Windows NSIS Setup .exe, macOS .dmg, Linux .AppImage)
 *  - Streams download with live progress + SHA-256 verification against SHA256SUMS.txt
 *  - On Windows: runs silent in-place NSIS upgrade (/S) and cleanly relaunches the updated app
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import __Protect__ from '../../vendor/protectjs/protect.esm.js';

export function normalizeSemver(raw) {
  const clean = String(raw || '0.0.0').trim().replace(/^v/i, '');
  const [core, pre = ''] = clean.split('-');
  const nums = core.split('.').map((n) => Number.parseInt(n, 10) || 0);
  while (nums.length < 3) nums.push(0);
  return { major: nums[0], minor: nums[1], patch: nums[2], pre };
}

export function compareSemver(a, b) {
  const va = normalizeSemver(a);
  const vb = normalizeSemver(b);
  if (va.major !== vb.major) return va.major - vb.major;
  if (va.minor !== vb.minor) return va.minor - vb.minor;
  if (va.patch !== vb.patch) return va.patch - vb.patch;
  if (va.pre && !vb.pre) return -1;
  if (!va.pre && vb.pre) return 1;
  return va.pre.localeCompare(vb.pre);
}

export function pickPlatformAsset(assets = [], platform = process.platform) {
  const list = Array.isArray(assets) ? assets : [];
  if (platform === 'win32') {
    return (
      list.find((a) => /setup.*\.exe$/i.test(a.name || '')) ||
      list.find((a) => /\.exe$/i.test(a.name || '') && !/portable/i.test(a.name || '')) ||
      list.find((a) => /\.exe$/i.test(a.name || '')) ||
      null
    );
  }
  if (platform === 'darwin') {
    return (
      list.find((a) => /\.dmg$/i.test(a.name || '')) ||
      list.find((a) => /\.zip$/i.test(a.name || '')) ||
      null
    );
  }
  return (
    list.find((a) => /\.AppImage$/i.test(a.name || '')) ||
    list.find((a) => /\.deb$/i.test(a.name || '')) ||
    null
  );
}

function tryGhCliToken() {
  try {
    const out = execFileSync('gh', ['auth', 'token'], {
      encoding: 'utf8',
      timeout: 3000,
      stdio: ['ignore', 'pipe', 'ignore'],
      shell: process.platform === 'win32',
    });
    return String(out || '').trim();
  } catch {
    return '';
  }
}

export const UpdaterService = __Protect__(
  true,
  class UpdaterService {
    constructor({
      owner = 'earlalex',
      repo,
      productName,
      currentVersion,
      getGithubToken = null,
      execPath = process.execPath,
    }) {
      this.owner = owner;
      this.repo = repo;
      this.productName = productName;
      this.currentVersion = String(currentVersion || '1.0.0').replace(/^v/i, '');
      this.execPath = execPath;
      this.__getGithubToken = typeof getGithubToken === 'function' ? getGithubToken : () => '';
      this.__lastCheck = null;
      this.__cachedAsset = null;
      this.__cachedChecksumsAsset = null;
    }

    __resolveToken() {
      const fromVault = String(this.__getGithubToken() || '').trim();
      if (fromVault) return fromVault;
      const fromEnv = String(process.env.FOUNDATION_GITHUB_TOKEN || process.env.GH_TOKEN || process.env.GITHUB_TOKEN || '').trim();
      if (fromEnv) return fromEnv;
      return tryGhCliToken();
    }

    __githubHeaders(token, accept = 'application/vnd.github+json') {
      const h = {
        Accept: accept,
        'User-Agent': `${this.repo}/${this.currentVersion}`,
        'X-GitHub-Api-Version': '2022-11-28',
      };
      if (token) h.Authorization = `Bearer ${token}`;
      return h;
    }

    getStatus() {
      return {
        productName: this.productName,
        repo: `${this.owner}/${this.repo}`,
        currentVersion: this.currentVersion,
        lastCheck: this.__lastCheck,
      };
    }

    async checkForUpdates() {
      const token = this.__resolveToken();
      const url = `https://api.github.com/repos/${this.owner}/${this.repo}/releases/latest`;
      const res = await fetch(url, { headers: this.__githubHeaders(token) });

      if (res.status === 404) {
        const result = {
          ok: true,
          updateAvailable: false,
          currentVersion: this.currentVersion,
          latestVersion: this.currentVersion,
          message: token
            ? 'No GitHub releases published yet for this repository.'
            : 'No public release found (add FOUNDATION_GITHUB_TOKEN in Vault for private releases).',
          checkedAt: new Date().toISOString(),
        };
        this.__lastCheck = result;
        return result;
      }

      if (!res.ok) {
        const text = await res.text().catch(() => '');
        return {
          ok: false,
          currentVersion: this.currentVersion,
          error: `GitHub Releases check failed (HTTP ${res.status}): ${text.slice(0, 180)}`,
        };
      }

      const rel = await res.json();
      const latestTag = String(rel.tag_name || '').trim();
      const latestVersion = latestTag.replace(/^v/i, '') || this.currentVersion;
      const updateAvailable = compareSemver(latestVersion, this.currentVersion) > 0;
      const assets = Array.isArray(rel.assets) ? rel.assets : [];
      const installerAsset = pickPlatformAsset(assets, process.platform);
      const checksumsAsset = assets.find((a) => /^SHA256SUMS\.txt$/i.test(a.name || '')) || null;

      this.__cachedAsset = installerAsset;
      this.__cachedChecksumsAsset = checksumsAsset;

      const result = {
        ok: true,
        updateAvailable,
        currentVersion: this.currentVersion,
        latestVersion,
        tagName: latestTag,
        releaseName: rel.name || `${this.productName} ${latestTag}`,
        releaseNotes: String(rel.body || '').slice(0, 1200),
        releaseUrl: rel.html_url || `https://github.com/${this.owner}/${this.repo}/releases`,
        publishedAt: rel.published_at || null,
        installerReady: Boolean(installerAsset),
        assetName: installerAsset?.name || null,
        assetSize: installerAsset?.size || 0,
        checkedAt: new Date().toISOString(),
      };
      this.__lastCheck = result;
      return result;
    }

    async __fetchAssetResponse(asset, token) {
      // GitHub private release assets require fetching asset.url with Accept: application/octet-stream
      // and following the S3 redirect WITHOUT forwarding the GitHub Authorization header.
      const apiUrl = asset.url || asset.browser_download_url;
      const first = await fetch(apiUrl, {
        headers: this.__githubHeaders(token, 'application/octet-stream'),
        redirect: 'manual',
      });
      if (first.status >= 300 && first.status < 400) {
        const loc = first.headers.get('location');
        if (!loc) throw new Error('Release asset redirect missing Location header.');
        return fetch(loc);
      }
      return first;
    }

    async __fetchExpectedSha256(assetName, token) {
      if (!this.__cachedChecksumsAsset) return '';
      try {
        const res = await this.__fetchAssetResponse(this.__cachedChecksumsAsset, token);
        if (!res.ok) return '';
        const txt = await res.text();
        for (const line of txt.split(/\r?\n/)) {
          const m = line.trim().match(/^([a-f0-9]{64})\s+\*?(.+)$/i);
          if (m && path.basename(m[2].trim()) === assetName) {
            return m[1].toLowerCase();
          }
        }
      } catch {
        // non-fatal if checksums unavailable
      }
      return '';
    }

    async downloadUpdate(onProgress = null) {
      if (!this.__cachedAsset) {
        const chk = await this.checkForUpdates();
        if (!chk.ok) return chk;
        if (!this.__cachedAsset) {
          return {
            ok: false,
            error: `No ${process.platform} installer asset is attached to release ${chk.tagName || 'latest'} yet. (CI may still be building — retry in a couple minutes.)`,
          };
        }
      }

      const asset = this.__cachedAsset;
      const token = this.__resolveToken();
      const destDir = path.join(os.tmpdir(), 'foundation-updates', this.repo);
      fs.mkdirSync(destDir, { recursive: true });
      const destPath = path.join(destDir, path.basename(asset.name));

      const res = await this.__fetchAssetResponse(asset, token);
      if (!res.ok) {
        return { ok: false, error: `Failed to download ${asset.name} (HTTP ${res.status})` };
      }

      const totalBytes = Number(res.headers.get('content-length') || asset.size || 0);
      const hash = crypto.createHash('sha256');
      const ws = fs.createWriteStream(destPath);
      let downloadedBytes = 0;

      const reader = res.body?.getReader ? res.body.getReader() : null;
      if (reader) {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          const buf = Buffer.from(value);
          hash.update(buf);
          ws.write(buf);
          downloadedBytes += buf.length;
          if (typeof onProgress === 'function') {
            const percent = totalBytes > 0 ? Math.min(100, Math.round((downloadedBytes / totalBytes) * 100)) : 0;
            onProgress({ phase: 'downloading', assetName: asset.name, downloadedBytes, totalBytes, percent });
          }
        }
      } else {
        const ab = await res.arrayBuffer();
        const buf = Buffer.from(ab);
        hash.update(buf);
        ws.write(buf);
        downloadedBytes = buf.length;
      }

      await new Promise((resolve, reject) => {
        ws.on('finish', resolve);
        ws.on('error', reject);
        ws.end();
      });

      const actualSha256 = hash.digest('hex').toLowerCase();
      const expectedSha256 = await this.__fetchExpectedSha256(asset.name, token);
      if (expectedSha256 && actualSha256 !== expectedSha256) {
        try { fs.rmSync(destPath, { force: true }); } catch { /* ignore */ }
        return {
          ok: false,
          error: `SHA-256 verification failed for ${asset.name}. Download aborted for safety.`,
        };
      }

      if (typeof onProgress === 'function') {
        onProgress({ phase: 'verified', assetName: asset.name, downloadedBytes, totalBytes: downloadedBytes, percent: 100 });
      }

      return {
        ok: true,
        filePath: destPath,
        assetName: asset.name,
        sha256: actualSha256,
        verifiedChecksum: Boolean(expectedSha256),
      };
    }

    /**
     * Launches the downloaded installer and triggers app quit on Windows for a clean
     * silent in-place upgrade + automatic relaunch of the updated version.
     */
    launchDownloadedInstaller(installerPath, { onQuit, openExternalPath } = {}) {
      if (!installerPath || !fs.existsSync(installerPath)) {
        return { ok: false, error: 'Downloaded installer file not found.' };
      }

      if (process.platform === 'win32') {
        const installedExe = path.join(
          process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
          'Programs',
          this.productName,
          `${this.productName}.exe`
        );
        const relaunchTarget = fs.existsSync(installedExe) ? installedExe : this.execPath;
        const helperCmd = path.join(os.tmpdir(), `upgrade-${this.repo}-${Date.now()}.cmd`);
        const script = [
          '@echo off',
          'timeout /t 2 /nobreak >nul',
          `"${installerPath}" /S`,
          `if exist "${relaunchTarget}" start "" "${relaunchTarget}"`,
          `del "%~f0" >nul 2>&1`,
        ].join('\r\n');
        fs.writeFileSync(helperCmd, script, 'utf8');

        const child = spawn('cmd.exe', ['/c', helperCmd], {
          detached: true,
          stdio: 'ignore',
          windowsHide: true,
        });
        child.unref();

        if (typeof onQuit === 'function') {
          setTimeout(() => onQuit(), 350);
        }
        return { ok: true, mode: 'windows-silent-upgrade', restarting: true };
      }

      if (typeof openExternalPath === 'function') {
        openExternalPath(installerPath);
      }
      return { ok: true, mode: 'external-installer', filePath: installerPath, restarting: false };
    }
  },
  { mode: 'fast' }
);
