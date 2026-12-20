#!/usr/bin/env node
/**
 * scripts/release.mjs — Automated Release & Installer Builder
 * Keeps project version, tests, local Windows installer(s), local PC install,
 * git release tags, and GitHub Release installers in 100% lockstep.
 *
 * Usage:
 *   node scripts/release.mjs                         # Test + rebuild Windows Setup & Portable for current version
 *   node scripts/release.mjs --bump patch --install  # Bump patch, test, build installers, silent-install on this PC
 *   node scripts/release.mjs --bump minor --publish  # Bump minor, test, build, commit, tag vX.Y.Z, push -> triggers GitHub Release installers
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

function run(cmd, args, opts = {}) {
  console.log(`\n> ${cmd} ${args.join(' ')}`);
  execFileSync(cmd, args, {
    cwd: ROOT,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    ...opts,
  });
}

function parseArgs(argv) {
  const out = {
    bump: '',
    install: false,
    publish: false,
    nsisOnly: false,
    skipSync: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--bump' && argv[i + 1]) out.bump = argv[++i];
    else if (a.startsWith('--bump=')) out.bump = a.slice('--bump='.length);
    else if (a === '--install') out.install = true;
    else if (a === '--publish') out.publish = true;
    else if (a === '--nsis-only') out.nsisOnly = true;
    else if (a === '--skip-sync') out.skipSync = true;
  }
  return out;
}

function computeNextVersion(current, bump) {
  if (!bump) return current;
  if (/^\d+\.\d+\.\d+(-[a-z0-9.-]+)?$/i.test(bump)) return bump;
  const parts = current.split('-')[0].split('.').map((n) => Number(n) || 0);
  while (parts.length < 3) parts.push(0);
  if (bump === 'major') return `${parts[0] + 1}.0.0`;
  if (bump === 'minor') return `${parts[0]}.${parts[1] + 1}.0`;
  if (bump === 'patch') return `${parts[0]}.${parts[1]}.${parts[2] + 1}`;
  throw new Error(`Invalid --bump value "${bump}". Use patch, minor, major, or X.Y.Z`);
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const pkgPath = path.join(ROOT, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));

  const nextVersion = computeNextVersion(pkg.version, args.bump);
  if (nextVersion !== pkg.version) {
    pkg.version = nextVersion;
    fs.writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');
    console.log(`[release] Bumped ${pkg.name} -> v${nextVersion}`);
  } else {
    console.log(`[release] Building ${pkg.name} v${pkg.version}`);
  }

  // 1. Optional shared ecosystem sync (if Foundation Core is present locally)
  const syncScript = path.join(ROOT, 'scripts', 'sync-ecosystem.mjs');
  if (!args.skipSync && fs.existsSync(syncScript)) {
    try {
      run('node', [syncScript, '--auto']);
    } catch {
      console.log('[release] Skipping local ecosystem sync (sibling repo unavailable).');
    }
  }

  // 2. Run unit test suite before packaging any installer
  run('npm', ['test']);

  // 3. Build fresh Windows installer(s) matching package.json version
  if (process.platform === 'win32') {
    if (args.nsisOnly) {
      run('npx', ['electron-builder', '--win', 'nsis']);
    } else {
      run('npm', ['run', 'dist:win']);
    }
  } else if (process.platform === 'darwin') {
    run('npm', ['run', 'dist:mac']);
  } else {
    run('npm', ['run', 'dist:linux']);
  }

  // 4. Optional silent install on this Windows PC
  if (args.install && process.platform === 'win32') {
    const releaseDir = path.join(ROOT, 'release');
    const setupPattern = pkg.build?.nsis?.artifactName
      ? pkg.build.nsis.artifactName
          .replace('${version}', pkg.version)
          .replace('${arch}', 'x64')
          .replace('${ext}', 'exe')
      : null;
    const setupExe = setupPattern ? path.join(releaseDir, setupPattern) : null;
    if (!setupExe || !fs.existsSync(setupExe)) {
      throw new Error(`Expected NSIS installer not found at ${setupExe}`);
    }
    console.log(`[release] Running silent install: ${setupExe} /S`);
    run(setupExe, ['/S']);
    console.log(`[release] Installed ${pkg.build?.productName || pkg.name} v${pkg.version} cleanly!`);
  }

  // 5. Optional git commit + v<version> tag push (triggers GitHub Actions Release installer build & upload)
  if (args.publish) {
    const tag = `v${pkg.version}`;
    run('git', ['add', 'package.json']);
    try {
      run('git', ['commit', '-m', `release: ${tag}`]);
    } catch {
      console.log('[release] No package.json changes to commit; continuing to tag.');
    }
    run('git', ['tag', '-f', tag]);
    run('git', ['push', 'origin', 'main']);
    run('git', ['push', 'origin', tag, '--force']);
    console.log(`[release] Pushed tag ${tag} — GitHub Actions is now building & attaching Windows/macOS/Linux installers to Release ${tag}!`);
  }
}

main();
