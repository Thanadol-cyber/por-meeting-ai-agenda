import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hashSecret, verifySecret, readToken, setSession, getSession } from '../lib/auth.js';

process.env.SESSION_SECRET = 'test-secret-0123456789abcdef0123456789';

test('hash แล้วตรวจ PIN ได้ และ hash ไม่มีค่าจริง', () => {
  const h = hashSecret('1234');
  assert.ok(!h.includes('1234'));
  assert.equal(verifySecret('1234', h), true);
  assert.equal(verifySecret('1235', h), false);
  assert.equal(verifySecret('1234', ''), false);
});

test('cookie session เซ็นแล้วแก้ไม่ได้', () => {
  const headers = {};
  const res = { setHeader: (k, v) => { headers[k] = v; } };
  setSession(res, { role: 'branch', branch_id: 'mendori' });
  assert.match(headers['Set-Cookie'], /HttpOnly/);
  assert.match(headers['Set-Cookie'], /Max-Age=2592000/);
  const token = headers['Set-Cookie'].split(';')[0].split('=')[1];
  const s = getSession({ headers: { cookie: `agenda_session=${token}` } });
  assert.equal(s.branch_id, 'mendori');
  const [body, mac] = token.split('.');
  const forged = Buffer.from(JSON.stringify({ role: 'admin', exp: Date.now() + 1e6 })).toString('base64url');
  assert.equal(readToken(`${forged}.${mac}`), null);
  assert.equal(readToken(`${body}.x${mac.slice(1)}`), null);
});

test('admin session อยู่ 12 ชั่วโมง', () => {
  const headers = {};
  setSession({ setHeader: (k, v) => { headers[k] = v; } }, { role: 'admin' });
  assert.match(headers['Set-Cookie'], /Max-Age=43200/);
});
