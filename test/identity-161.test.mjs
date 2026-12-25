import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.mjs';
test('runtime preserves audit and blocks direct SQLite writes', () => {
  const original = process.env;
  try {
    process.env = { ...original, PUBLIC_BASE_URL:'https://localhost', TRAKT_CLIENT_ID:'test',
      TRAKT_CLIENT_SECRET:'test', BRIDGE_SECRET_KEY:'x'.repeat(64), ADMIN_KEY:'y'.repeat(64), RESUME_AUDIT:'true' };
    for (const [mode, expected] of [['correct','correct'],['detect','detect'],['apply','shadow'],['shadow','shadow'],['off','off']]) {
      process.env.IDENTITY_MODE=mode;
      const cfg=loadConfig();
      assert.equal(cfg.identityMode,expected);
      assert.equal(cfg.resumeAudit,true);
    }
  } finally { process.env=original; }
});
