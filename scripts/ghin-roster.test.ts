import { test } from 'node:test';
import assert from 'node:assert/strict';
import { POST } from '../src/app/api/golfers/route';
import { searchGolferByGhin } from '../src/lib/api/ghin';
import { getGhinAuthTokenOrThrow } from '../src/lib/api/auth';

test('rejects malformed IDs before touching the roster', async () => {
  for (const ghinNumber of ['12x345', '00000', '123/456', '12']) {
    const response = await POST(new Request('http://localhost/api/golfers', {
      method: 'POST', body: JSON.stringify({ ghinNumber }),
    }));
    assert.equal(response.status, 400);
  }
});

test('cold login, rejected token, formatted IDs and exact membership matching', async (t) => {
  process.env.GHIN_USERNAME = 'fixture';
  process.env.GHIN_PASSWORD = 'fixture';
  let logins = 0;
  let requests = 0;
  let failLogin = false;
  const inactive = { ghin_number: '012345', first_name: 'Test', status: 'Inactive' };
  const active = { golfer_id: 12345, first_name: 'Test', last_name: 'Golfer', status: 'Active' };
  let golfers: object[] = [{ ghin: '99999' }, inactive, active];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url.endsWith('/golfer_login.json')) {
      logins++;
      if (failLogin) return new Response(null, { status: 503 });
      return Response.json({ golfer_user_token: 'fixture-' + logins });
    }
    const query = new URL(url).searchParams;
    assert.equal(query.get('golfer_id'), '12345');
    assert.equal(query.has('status'), false);
    requests++;
    if (requests === 1 || failLogin) return new Response(null, { status: 401 });
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer fixture-2');
    return Response.json({ golfers });
  });

  await Promise.all([getGhinAuthTokenOrThrow(), getGhinAuthTokenOrThrow()]);
  assert.equal(logins, 1);
  const result = await searchGolferByGhin(' 0012-3 45 ');
  assert.equal(logins, 2);
  assert.equal(requests, 2);
  assert.equal(result.ghinNumber, '12345');
  assert.equal(result.fullName, 'Test Golfer');
  golfers = [inactive];
  assert.equal((await searchGolferByGhin('12345')).status, 'Inactive');
  golfers = [{ ghin: '99999' }];
  await assert.rejects(searchGolferByGhin('12345'), /No golfer found/);
  failLogin = true;
  await assert.rejects(searchGolferByGhin('12345'), { code: 'AUTH_FAILED' });
  await assert.rejects(searchGolferByGhin('12345'), { code: 'AUTH_FAILED' });
  assert.equal(logins, 3);
});
