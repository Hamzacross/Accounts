import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deleteWindowsCredential, readWindowsCredentials, writeWindowsCredential } from './windows-credential.js';

test('Windows Credential Manager fallback round-trips a Go-style generic credential', { skip: process.platform !== 'win32' }, () => {
  const target = `Accounts test:${randomUUID()}`;
  const username = 'accounts-test';
  const token = 'fixture-credential-round-trip';
  try {
    writeWindowsCredential(target, username, token);
    assert.deepEqual(readWindowsCredentials([`missing:${randomUUID()}`, target]), { target, secret: token });
  } finally {
    deleteWindowsCredential(target);
  }
});
