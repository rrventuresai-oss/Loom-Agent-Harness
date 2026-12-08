import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildBasicAuthHeader,
  buildEmailPasswordSecretPayload,
  extractPlainTextFromRawEmail,
  parseEmailPasswordSecret,
  validateEmailPasswordHosts,
} from './emailConnector.ts';
import { decryptVaultSecret, encryptVaultSecret } from './vaultCrypto.ts';

test('buildEmailPasswordSecretPayload builds encrypted IMAP/SMTP envelope and clean masked preview', () => {
  const built = buildEmailPasswordSecretPayload({
    email: 'ops@example.com',
    password: 'super-secret-app-password',
    authMode: 'imap_smtp',
    imapHost: 'imap.gmail.com',
    imapPort: 993,
    smtpHost: 'smtp.gmail.com',
    smtpPort: 465,
    secure: true,
  });

  assert.equal(built.accountHandle, 'ops@example.com');
  assert.equal(built.normalizedBaseUrl, 'imaps://imap.gmail.com:993');
  assert.ok(built.maskedPreview.startsWith('ops@example.com'));
  assert.ok(!built.maskedPreview.includes('super-secret'));

  const encrypted = encryptVaultSecret(built.payloadJson, 'user_123');
  const decrypted = decryptVaultSecret(encrypted, 'user_123');
  const parsed = parseEmailPasswordSecret(decrypted);
  assert.ok(parsed);
  assert.equal(parsed.email, 'ops@example.com');
  assert.equal(parsed.password, 'super-secret-app-password');
  assert.equal(parsed.imapHost, 'imap.gmail.com');
  assert.equal(parsed.smtpPort, 465);
});

test('buildEmailPasswordSecretPayload rejects invalid email or empty password', () => {
  assert.throws(() =>
    buildEmailPasswordSecretPayload({
      email: 'not-an-email',
      password: 'secret',
      authMode: 'basic',
    })
  );
  assert.throws(() =>
    buildEmailPasswordSecretPayload({
      email: 'valid@example.com',
      password: '   ',
      authMode: 'basic',
    })
  );
});

test('buildBasicAuthHeader encodes email:password as RFC 7617 Basic auth', () => {
  const header = buildBasicAuthHeader('alice@example.com', 'p@ss:123');
  assert.equal(header, `Basic ${Buffer.from('alice@example.com:p@ss:123', 'utf8').toString('base64')}`);
});

test('validateEmailPasswordHosts blocks private/loopback IMAP/SMTP hosts and cross-origin loginUrl', async () => {
  const localMail = buildEmailPasswordSecretPayload({
    email: 'a@example.com',
    password: 'pw',
    authMode: 'imap_smtp',
    imapHost: '127.0.0.1',
    imapPort: 993,
  });
  await assert.rejects(() => validateEmailPasswordHosts(localMail.payload));

  const metaMail = buildEmailPasswordSecretPayload({
    email: 'a@example.com',
    password: 'pw',
    authMode: 'imap_smtp',
    smtpHost: '169.254.169.254',
    smtpPort: 465,
  });
  await assert.rejects(() => validateEmailPasswordHosts(metaMail.payload));

  const crossOrigin = buildEmailPasswordSecretPayload({
    email: 'a@example.com',
    password: 'pw',
    authMode: 'json_login',
    baseUrl: 'https://example.com',
    loginUrl: 'https://evil.example.org/login',
  });
  await assert.rejects(() => validateEmailPasswordHosts(crossOrigin.payload, 'https://example.com'));
});

test('extractPlainTextFromRawEmail decodes multipart quoted-printable text/plain cleanly', () => {
  const raw = [
    'From: sender@example.com',
    'Subject: Hello',
    'Content-Type: multipart/alternative; boundary="b123"',
    '',
    '--b123',
    'Content-Type: text/plain; charset="utf-8"',
    'Content-Transfer-Encoding: quoted-printable',
    '',
    'Hello=20World!=0AHere is your report.',
    '--b123',
    'Content-Type: text/html; charset="utf-8"',
    '',
    '<p>Hello World!</p>',
    '--b123--',
  ].join('\r\n');

  const text = extractPlainTextFromRawEmail(raw);
  assert.ok(text.includes('Hello World!'));
  assert.ok(text.includes('Here is your report.'));
});
