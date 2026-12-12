import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CloudflareAdapter, parseCloudflareProfiles } from './cloudflare.js';

test('Cloudflare profile detection explains adding the current sign-in without exposing implementation details', () => {
  const prompt = new CloudflareAdapter().detectedProfilePrompt('main');
  assert.match(prompt, /active Cloudflare sign-in/);
  assert.match(prompt, /Add it as the "main" profile/);
  assert.doesNotMatch(prompt, /wrangler/i);
});

test('bundled Cloudflare CLI is executable through the adapter', async () => {
  const adapter = new CloudflareAdapter();
  assert.equal(adapter.detect(), true);
  assert.match(await adapter.getVersion() ?? '', /^1\./);
});

test('Cloudflare profile parser reads JSON and omits the built-in default profile', () => {
  const output = JSON.stringify([
    { name: 'default', boundDirectories: [] },
    { name: 'work', boundDirectories: ['C:/projects/work'] },
    { name: 'client-a', boundDirectories: [] },
  ]);
  assert.deepEqual(parseCloudflareProfiles(output), ['client-a', 'work']);
});

test('Cloudflare profile parser rejects invalid or unsafe data', () => {
  assert.deepEqual(parseCloudflareProfiles('not json'), []);
  assert.deepEqual(parseCloudflareProfiles(JSON.stringify([{ name: '../outside' }, { name: 7 }])), []);
});
