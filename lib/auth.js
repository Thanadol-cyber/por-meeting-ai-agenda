// PIN/รหัสผ่านเก็บแบบ hash (scrypt) และ session เป็น cookie httpOnly ที่เซ็นด้วย HMAC
import crypto from 'node:crypto';
import { readTable, appendRows, updateRow } from './sheets.js';
import { httpError } from './schema.js';

export const BRANCH_SESSION_DAYS = 30;
export const ADMIN_SESSION_HOURS = 12;
const COOKIE = 'agenda_session';
const MAX_FAILS = 5;
const WINDOW_MS = 15 * 60 * 1000;

// ---------- hash ----------
export function hashSecret(secret) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(secret), salt, 32);
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export function verifySecret(secret, stored) {
  if (!stored || typeof stored !== 'string') return false;
  const [kind, saltB64, hashB64] = stored.split('$');
  if (kind !== 'scrypt' || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, 'base64');
  const actual = crypto.scryptSync(String(secret ?? ''), Buffer.from(saltB64, 'base64'), expected.length);
  return crypto.timingSafeEqual(expected, actual);
}

// ---------- session cookie ----------
function secret() {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) throw httpError(500, 'ยังไม่ได้ตั้งค่า SESSION_SECRET (ยาวอย่างน้อย 32 ตัวอักษร)');
  return s;
}

function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const mac = crypto.createHmac('sha256', secret()).update(body).digest('base64url');
  return `${body}.${mac}`;
}

export function readToken(token) {
  if (!token || !token.includes('.')) return null;
  const [body, mac] = token.split('.');
  const expected = crypto.createHmac('sha256', secret()).update(body).digest('base64url');
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString());
    if (!p.exp || p.exp < Date.now()) return null;
    return p;
  } catch {
    return null;
  }
}

function cookieHeader(value, maxAgeSec) {
  const secure = process.env.NODE_ENV === 'development' || process.env.COOKIE_INSECURE === '1' ? '' : '; Secure';
  return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure}`;
}

export function setSession(res, payload) {
  const ms = payload.role === 'admin' ? ADMIN_SESSION_HOURS * 3600_000 : BRANCH_SESSION_DAYS * 86400_000;
  const token = sign({ ...payload, exp: Date.now() + ms });
  res.setHeader('Set-Cookie', cookieHeader(token, Math.floor(ms / 1000)));
}

export function clearSession(res) {
  res.setHeader('Set-Cookie', cookieHeader('', 0));
}

export function getSession(req) {
  const raw = req.headers.cookie || '';
  const m = raw.split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`));
  if (!m) return null;
  return readToken(m.slice(COOKIE.length + 1));
}

/** roles: 'branch' | 'admin' | ['branch','admin'] */
export function requireSession(req, roles) {
  const s = getSession(req);
  const allowed = Array.isArray(roles) ? roles : [roles];
  if (!s) throw httpError(401, 'กรุณาเข้าสู่ระบบใหม่');
  if (!allowed.includes(s.role)) throw httpError(403, 'ไม่มีสิทธิ์ทำรายการนี้');
  return s;
}

// ---------- จำกัดการลองผิด (นับในชีต Login_Attempts เพราะ serverless ไม่จำค่าข้ามการเรียก) ----------
export async function checkLocked(key, now = Date.now()) {
  const rows = await readTable('Login_Attempts');
  const row = rows.find((r) => r.key === key);
  if (row && row.locked_until && Date.parse(row.locked_until) > now) {
    const mins = Math.ceil((Date.parse(row.locked_until) - now) / 60000);
    throw httpError(429, `ใส่ผิดหลายครั้ง ลองใหม่ได้ในอีก ${mins} นาที`);
  }
  return row;
}

export async function recordFailure(key, row, now = Date.now()) {
  const iso = new Date(now).toISOString();
  if (!row) {
    await appendRows('Login_Attempts', [{ key, failed_count: 1, first_failed_at: iso, locked_until: '' }]);
    return;
  }
  const windowStart = Date.parse(row.first_failed_at || 0);
  let count = Number(row.failed_count || 0);
  let first = row.first_failed_at;
  if (!windowStart || now - windowStart > WINDOW_MS) { count = 0; first = iso; }
  count += 1;
  const locked = count >= MAX_FAILS ? new Date(now + WINDOW_MS).toISOString() : '';
  await updateRow('Login_Attempts', row._row, { key, failed_count: count, first_failed_at: first, locked_until: locked });
}

export async function recordSuccess(key, row) {
  if (row && (Number(row.failed_count) > 0 || row.locked_until)) {
    await updateRow('Login_Attempts', row._row, { key, failed_count: 0, first_failed_at: '', locked_until: '' });
  }
}
