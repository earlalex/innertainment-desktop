/**
 * scripts/after-pack.cjs — Embeds the app's custom icon.ico and version metadata
 * directly into the Windows .exe via rcedit BEFORE NSIS packages the installer.
 * Avoids winCodeSign symlink issues while ensuring Desktop, Start Menu, Taskbar,
 * and Explorer shortcuts display the true app logo instead of Electron's default icon.
 */

const path = require('node:path');
const fs = require('node:fs');
const { rcedit } = require('rcedit');

module.exports = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return;

  const pkg = context.packager.appInfo;
  const projectDir = context.packager.projectDir;
  const productName = context.packager.appInfo.productName;
  const exePath = path.join(context.appOutDir, `${productName}.exe`);
  const icoPath = path.join(projectDir, 'assets', 'icon.ico');

  if (!fs.existsSync(exePath)) {
    console.warn(`[afterPack] Executable not found at ${exePath}, skipping icon stamp.`);
    return;
  }
  if (!fs.existsSync(icoPath)) {
    console.warn(`[afterPack] Icon not found at ${icoPath}, skipping icon stamp.`);
    return;
  }

  const version = String(pkg.version || '1.0.0').split('-')[0];
  console.log(`[afterPack] Embedding custom logo (${path.basename(icoPath)}) & v${version} metadata into ${path.basename(exePath)}...`);

  await rcedit(exePath, {
    icon: icoPath,
    'file-version': version,
    'product-version': version,
    'version-string': {
      CompanyName: 'Innertainment Media / Earl Alexander',
      FileDescription: productName,
      ProductName: productName,
      OriginalFilename: `${productName}.exe`,
      InternalName: productName,
    },
  });

  console.log(`[afterPack] Successfully stamped ${path.basename(exePath)} with custom app logo!`);
};
