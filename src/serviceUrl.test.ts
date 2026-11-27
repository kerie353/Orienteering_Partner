import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validServiceUrl } from './serviceUrl';

test('personal service may use private Wi-Fi addresses; public services use HTTPS', () => {
  assert.equal(validServiceUrl('http://192.168.31.124:8787'), true);
  assert.equal(validServiceUrl('http://127.0.0.1:8787'), true);
  assert.equal(validServiceUrl('https://example.org'), true);
  assert.equal(validServiceUrl('http://example.org'), false);
  assert.equal(validServiceUrl('https://account:password@example.org'), false);
});
