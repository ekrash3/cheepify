// Things that must never be committed (the repo is public).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('no Apple Developer team ID in the Xcode project (it lives in the gitignored Signing.local.xcconfig)', () => {
  const p = fs.readFileSync(new URL('../ios/App/App.xcodeproj/project.pbxproj', import.meta.url), 'utf8');
  assert.doesNotMatch(p, /DEVELOPMENT_TEAM = (?!"";)\w+/, 'set the team in ios/App/Signing.local.xcconfig, not in Xcode\'s Signing tab');
});

const read = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');

test('App Store basics: one version everywhere, privacy manifest bundled, opaque icon', () => {
  const v = JSON.parse(read('package.json')).version, proj = read('ios/App/App.xcodeproj/project.pbxproj');
  assert.deepEqual([...new Set(proj.match(/MARKETING_VERSION = [^;]+/g))], ['MARKETING_VERSION = ' + v]);
  assert.equal(JSON.parse(read('extension/manifest.json')).version, v);
  assert.match(proj, /PrivacyInfo\.xcprivacy in Resources/);
  assert.ok(fs.existsSync(new URL('../ios/App/App/PrivacyInfo.xcprivacy', import.meta.url)));
  const png = fs.readFileSync(new URL('../ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png', import.meta.url));
  assert.equal(png[25], 2, 'the App Store rejects icons with transparency (PNG color type must be 2, RGB)');
});

test('PDF.js never evaluates code from a PDF (CVE-2024-4367)', () => {
  assert.match(read('app/js/importers.js'), /isEvalSupported: false/);
});

test('every id in the page is used once', () => {
  const ids = [...read('app/index.html').matchAll(/ id="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(ids.filter((x, i) => ids.indexOf(x) !== i), []);
});
