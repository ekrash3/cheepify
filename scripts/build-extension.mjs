// Assembles the Chrome extension from the web app plus extension/ files.
// Output: dist/extension/ (load unpacked) and dist/cheepify-extension.zip (store upload).
import { cpSync, rmSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';

const out = 'dist/extension';
rmSync('dist', { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync('app', out, { recursive: true, filter: src => !/(sw\.js|manifest\.webmanifest|kokoro-worker\.js|capacitor\.js)$/.test(src) });
cpSync('extension', out, { recursive: true });
// The side panel doesn't use the web app manifest.
const html = readFileSync(`${out}/index.html`, 'utf8').replace(/\s*<link rel="manifest"[^>]*>/, '');
writeFileSync(`${out}/index.html`, html);
const v = JSON.parse(readFileSync('extension/manifest.json', 'utf8')).version;
try {
  execSync(`cd ${out} && zip -qr ../cheepify-extension-${v}.zip .`);
  console.log(`Built ${out} and dist/cheepify-extension-${v}.zip`);
} catch {
  console.log(`Built ${out} (install "zip" to also produce the .zip)`);
}
