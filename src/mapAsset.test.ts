import assert from 'node:assert/strict';
import { test } from 'node:test';
import { androidDrawableUri } from './mapAsset';

test('packaged Android map names resolve to a drawable URI that Expo Asset can copy', () => {
  assert.equal(androidDrawableUri('assets_sheet4', 'jpg'), 'file:///android_res/drawable/assets_sheet4.jpg');
  assert.equal(androidDrawableUri('assets_sheet2', 'jpg'), 'file:///android_res/drawable/assets_sheet2.jpg');
});

test('existing file, network, and embedded-resource URIs are already qualified', () => {
  assert.equal(androidDrawableUri('file:///cache/sheet-4.jpg', 'jpg'), undefined);
  assert.equal(androidDrawableUri('http://localhost:8081/sheet-4.jpg', 'jpg'), undefined);
  assert.equal(androidDrawableUri('file:///android_res/drawable/assets_sheet4.jpg', 'jpg'), undefined);
});
