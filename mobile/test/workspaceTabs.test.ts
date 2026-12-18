import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isWorkspaceTab, workspaceTabs } from '../src/workspaceTabs.js';

test('workspace navigator exposes only named staff destinations', () => {
  const ids = workspaceTabs.map((tab) => tab.id);
  assert.deepEqual(ids, ['rooms', 'scan', 'history', 'profile']);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(ids.every(isWorkspaceTab), true);
  assert.equal(isWorkspaceTab('bogus'), false);
});
