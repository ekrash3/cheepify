// Things that must never be committed (the repo is public).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('no Apple Developer team ID in the Xcode project (it lives in the gitignored Signing.local.xcconfig)', () => {
  const p = fs.readFileSync(new URL('../ios/App/App.xcodeproj/project.pbxproj', import.meta.url), 'utf8');
  assert.doesNotMatch(p, /DEVELOPMENT_TEAM = (?!"";)\w+/, 'set the team in ios/App/Signing.local.xcconfig, not in Xcode\'s Signing tab');
});
