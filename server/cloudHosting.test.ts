import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { getAccessPolicy, isSingleTenantLocked } from './auth.ts';
import {
  loadEncryptedRuntimeState,
  saveEncryptedRuntimeState,
  stripEphemeralOAuthTokens,
} from './runtimeStateStore.ts';
import { deriveTelegramWebhookSecret } from './telegramBridge.ts';

test('getAccessPolicy respects single email, comma-separated list, wildcard, and default fallback', () => {
  const prevSingle = process.env.ALLOWED_EMAIL;
  const prevMulti = process.env.ALLOWED_EMAILS;

  try {
    delete process.env.ALLOWED_EMAIL;
    delete process.env.ALLOWED_EMAILS;
    const def = getAccessPolicy();
    assert.equal(def.mode, 'allowlist');
    assert.equal(def.emails.length, 1);
    assert.equal(isSingleTenantLocked(), true);

    process.env.ALLOWED_EMAIL = 'Alice@Acme.com';
    const single = getAccessPolicy();
    assert.equal(single.mode, 'allowlist');
    assert.deepEqual(single.emails, ['alice@acme.com']);

    process.env.ALLOWED_EMAILS = 'bob@example.com, CAROL@example.com , bob@example.com';
    const multi = getAccessPolicy();
    assert.equal(multi.mode, 'allowlist');
    assert.deepEqual(multi.emails, ['bob@example.com', 'carol@example.com']);

    process.env.ALLOWED_EMAILS = '*';
    const open = getAccessPolicy();
    assert.equal(open.mode, 'any_verified');
    assert.equal(isSingleTenantLocked(), false);
  } finally {
    if (prevSingle === undefined) delete process.env.ALLOWED_EMAIL;
    else process.env.ALLOWED_EMAIL = prevSingle;
    if (prevMulti === undefined) delete process.env.ALLOWED_EMAILS;
    else process.env.ALLOWED_EMAILS = prevMulti;
  }
});

test('deriveTelegramWebhookSecret is deterministic across restarts and distinct per bridge', () => {
  const prevSecret = process.env.TELEGRAM_WEBHOOK_SECRET;
  try {
    process.env.TELEGRAM_WEBHOOK_SECRET = 'test-cloud-run-webhook-secret-123456';
    const a1 = deriveTelegramWebhookSecret('bridge_alpha', 'uid_1');
    const a2 = deriveTelegramWebhookSecret('bridge_alpha', 'uid_1');
    const b1 = deriveTelegramWebhookSecret('bridge_beta', 'uid_1');

    assert.equal(a1, a2);
    assert.notEqual(a1, b1);
    assert.match(a1, /^[A-Za-z0-9_-]{32,128}$/);
  } finally {
    if (prevSecret === undefined) delete process.env.TELEGRAM_WEBHOOK_SECRET;
    else process.env.TELEGRAM_WEBHOOK_SECRET = prevSecret;
  }
});

test('runtimeStateStore encrypts state on disk, strips ephemeral OAuth tokens, and blocks traversal filenames', () => {
  const prevDir = process.env.LOOM_DATA_DIR;
  const prevKey = process.env.VAULT_ENCRYPTION_KEY;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'loom-runtime-test-'));

  try {
    process.env.LOOM_DATA_DIR = tmpDir;
    process.env.VAULT_ENCRYPTION_KEY = 'unit-test-persistent-vault-encryption-key-001';

    const secretBotToken = '123456789:SUPER_SECRET_BOT_TOKEN_DO_NOT_LEAK';
    const payload = {
      botToken: secretBotToken,
      context: stripEphemeralOAuthTokens({
        defaultModel: 'gpt-4o',
        googleWorkspaceConnections: [{ accessToken: 'ya29.ephemeral-secret' }],
      }),
    };

    const saved = saveEncryptedRuntimeState('unit-test-state.enc.json', payload);
    assert.equal(saved, true);

    const rawOnDisk = fs.readFileSync(path.join(tmpDir, 'unit-test-state.enc.json'), 'utf8');
    assert.equal(rawOnDisk.includes(secretBotToken), false);
    assert.equal(rawOnDisk.includes('ya29.ephemeral-secret'), false);

    const restored = loadEncryptedRuntimeState<typeof payload>('unit-test-state.enc.json');
    assert.ok(restored);
    assert.equal(restored.botToken, secretBotToken);
    assert.deepEqual(restored.context.googleWorkspaceConnections, []);

    // Path traversal filename must fail safely (returns false / null without writing outside dir)
    const badSave = saveEncryptedRuntimeState('../escape.json', { bad: true });
    assert.equal(badSave, false);
  } finally {
    if (prevDir === undefined) delete process.env.LOOM_DATA_DIR;
    else process.env.LOOM_DATA_DIR = prevDir;
    if (prevKey === undefined) delete process.env.VAULT_ENCRYPTION_KEY;
    else process.env.VAULT_ENCRYPTION_KEY = prevKey;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
