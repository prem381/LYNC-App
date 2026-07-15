#!/usr/bin/env node
/**
 * generate-icons.js
 * Converts assets/icon.svg → icon.icns (macOS) and icon.ico (Windows)
 *
 * Install once:  npm install -D sharp png-to-ico
 * Then run:      node generate-icons.js
 */

const fs   = require('fs');
const path = require('path');
const os   = require('os');

async function main() {
  // ── Load sharp ─────────────────────────────────────────
  let sharp;
  try { sharp = require('sharp'); }
  catch { console.error('❌  sharp not found. Run: npm install -D sharp'); process.exit(1); }

  const src    = path.join(__dirname, 'assets', 'icon.svg');
  const outDir = path.join(__dirname, 'assets');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lync-icons-'));

  // Cleanup helper
  const cleanup = () => { try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {} };

  try {
    // ── Generate PNG sizes ───────────────────────────────
    const icnsSizes = [16, 32, 64, 128, 256, 512, 1024];
    console.log('Generating PNG sizes…');

    const pngPaths = {};
    for (const size of icnsSizes) {
      const p = path.join(tmpDir, `icon_${size}.png`);
      await sharp(src).resize(size, size).png().toFile(p);
      pngPaths[size] = p;
      process.stdout.write(`  ${size}px ✓\n`);
    }

    // ── macOS: .icns via iconutil ────────────────────────
    if (process.platform === 'darwin') {
      const iconsetDir = path.join(tmpDir, 'icon.iconset');
      fs.mkdirSync(iconsetDir);

      // iconutil expects specific filenames
      const iconutilSizes = [16, 32, 128, 256, 512];
      for (const s of iconutilSizes) {
        fs.copyFileSync(pngPaths[s],      path.join(iconsetDir, `icon_${s}x${s}.png`));
        // @2x = next size up
        const s2 = s * 2;
        if (pngPaths[s2]) {
          fs.copyFileSync(pngPaths[s2], path.join(iconsetDir, `icon_${s}x${s}@2x.png`));
        }
      }
      // 512@2x = 1024
      if (pngPaths[1024]) {
        fs.copyFileSync(pngPaths[1024], path.join(iconsetDir, 'icon_512x512@2x.png'));
      }

      const icnsPath = path.join(outDir, 'icon.icns');
      const { execSync } = require('child_process');
      execSync(`iconutil -c icns "${iconsetDir}" -o "${icnsPath}"`, { stdio: 'inherit' });
      console.log(`✅  icon.icns → ${icnsPath}`);
    } else {
      console.log('ℹ️   Skipping .icns (macOS only).');
      console.log('    On a Mac: node generate-icons.js');
    }

    // ── Windows: .ico via png-to-ico ─────────────────────
    let pngToIco;
    try { pngToIco = require('png-to-ico'); }
    catch {
      console.warn('⚠️   png-to-ico not found — skipping .ico.');
      console.warn('    Run: npm install -D png-to-ico  then retry.');
      return;
    }

    // png-to-ico accepts an array of file paths (strings)
    const icoSizes   = [16, 32, 48, 64, 128, 256];
    const icoFiles   = icoSizes.map(s => {
      // Generate exact sizes needed (48 not in icnsSizes, so render it now)
      return path.join(tmpDir, `icon_${s}.png`);
    });

    // Make sure 48 px exists
    if (!fs.existsSync(icoFiles[2])) {
      await sharp(src).resize(48, 48).png().toFile(icoFiles[2]);
    }

    // png-to-ico may be a default export or a named function — handle both
    const toIco   = typeof pngToIco === 'function' ? pngToIco
                  : typeof pngToIco.default === 'function' ? pngToIco.default
                  : null;

    if (!toIco) {
      console.error('❌  png-to-ico loaded but is not a function. Try: npm install -D png-to-ico@latest');
      return;
    }

    const icoData = await toIco(icoFiles);
    const icoPath = path.join(outDir, 'icon.ico');
    fs.writeFileSync(icoPath, icoData);
    console.log(`✅  icon.ico → ${icoPath}`);

  } finally {
    cleanup();
  }

  console.log('\n🎉  Done! Check assets/ for icon.icns and icon.ico');
}

main().catch(e => { console.error('\n❌ Error:', e.message); process.exit(1); });
