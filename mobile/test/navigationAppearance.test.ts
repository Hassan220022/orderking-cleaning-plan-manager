import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shouldUseNativeGlass } from '../src/navigationAppearance.js';

test('native glass requires iOS, both native checks, and transparent UI enabled', () => {
  assert.equal(shouldUseNativeGlass('ios', true, true, false), true);

  for (const platform of ['android', 'web', 'tvos']) {
    assert.equal(shouldUseNativeGlass(platform, true, true, false), false);
  }

  assert.equal(shouldUseNativeGlass('ios', false, true, false), false);
  assert.equal(shouldUseNativeGlass('ios', true, false, false), false);
  assert.equal(shouldUseNativeGlass('ios', true, true, true), false);
  assert.equal(shouldUseNativeGlass('ios', true, true, undefined), false);
});
