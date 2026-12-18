import { strict as assert } from 'node:assert';
import { test } from 'node:test';

test('password reset submits a recovery code without any bearer access token', async () => {
  process.env.EXPO_PUBLIC_API_URL = 'http://localhost:4100';
  const { api } = await import('../src/api');
  const savedFetch = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = async (url, options) => {
    requests++;
    assert.equal(url, 'http://localhost:4100/auth/reset-password');
    assert.equal(options?.method, 'POST');
    assert.equal(new Headers(options?.headers).has('authorization'), false);
    assert.deepEqual(JSON.parse(String(options?.body)), {
      email: 'test@example.invalid',
      code: '123456',
      password: 'a synthetic password',
    });
    return Response.json({ message: 'Password updated.' });
  };
  try {
    await api.reset('test@example.invalid', '123456', 'a synthetic password');
    assert.equal(requests, 1);
  } finally {
    globalThis.fetch = savedFetch;
  }
});
