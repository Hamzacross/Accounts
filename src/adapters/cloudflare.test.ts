import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseWranglerProfiles } from './cloudflare.js';

test('Wrangler profile parser extracts names and ignores headings, bindings, and paths', () => {
  const output = `Wrangler authentication profiles\n\nProfiles\n  ● work  /projects/work\n  ○ client-a  /projects/client-a\n  default\n`;
  assert.deepEqual(parseWranglerProfiles(output), ['client-a', 'default', 'work']);
});

test('Wrangler profile parser strips ANSI codes and rejects unsafe names', () => {
  const output = '\u001b[32m  ✔ valid_name\u001b[0m\n  ../outside\n  no profiles found';
  assert.deepEqual(parseWranglerProfiles(output), ['valid_name']);
});
