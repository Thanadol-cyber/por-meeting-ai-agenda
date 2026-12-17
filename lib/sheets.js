// เชื่อม Google Sheets ด้วย Service Account (REST API + JWT ที่เซ็นด้วย node:crypto ไม่ต้องลงไลบรารีเพิ่ม)
// ตั้ง SHEET_ID=memory เพื่อใช้ข้อมูลในหน่วยความจำตอนพัฒนาบนเครื่อง (scripts/dev-server.mjs)
import crypto from 'node:crypto';
import { SHEETS } from './schema.js';

const SCOPE = 'https://www.googleapis.com/auth/spreadsheets';
const API = 'https://sheets.googleapis.com/v4/spreadsheets';

let cachedToken = null;

function env(name) {
  const v = process.env[name];
  if (!v) throw Object.assign(new Error(`ยังไม่ได้ตั้งค่า ${name} ใน Environment Variables`), { status: 500 });
  return v;
}

function b64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
}

async function accessToken() {
  if (cachedToken && cachedToken.exp > Date.now() + 60_000) return cachedToken.token;
  const email = env('GOOGLE_SERVICE_ACCOUNT_EMAIL');
  const key = env('GOOGLE_PRIVATE_KEY').replace(/\\n/g, '\n');
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64url(JSON.stringify({ iss: email, scope: SCOPE, aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }));
  const sig = b64url(crypto.sign('RSA-SHA256', Buffer.from(`${header}.${claim}`), key));
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${header}.${claim}.${sig}` }),
  });
  if (!res.ok) throw Object.assign(new Error('เชื่อม Google Sheets ไม่ได้ (ตรวจ Service Account)'), { status: 502 });
  const data = await res.json();
  cachedToken = { token: data.access_token, exp: Date.now() + data.expires_in * 1000 };
  return cachedToken.token;
}

async function gapi(path, init = {}) {
  const token = await accessToken();
  const res = await fetch(`${API}/${env('SHEET_ID')}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
  if (!res.ok) {
    const text = await res.text();
    console.error('Sheets API error', res.status, text.slice(0, 500));
    throw Object.assign(new Error('อ่านหรือเขียน Google Sheets ไม่สำเร็จ'), { status: 502 });
  }
  return res.json();
}

function colLetter(n) {
  let s = '';
  for (n += 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

function toRow(name, obj) {
  return SHEETS[name].map((c) => {
    const v = obj[c];
    if (v === undefined || v === null) return '';
    if (Array.isArray(v) || typeof v === 'object') return JSON.stringify(v);
    return String(v);
  });
}

function fromRow(name, values, rowNumber) {
  const o = { _row: rowNumber };
  SHEETS[name].forEach((c, i) => { o[c] = values[i] ?? ''; });
  return o;
}

// ---------------- in-memory backend (dev / tests) ----------------
const memory = globalThis.__agendaMemory || (globalThis.__agendaMemory = { tables: {} });
const isMemory = () => process.env.SHEET_ID === 'memory';

function memTable(name) {
  if (!memory.tables[name]) memory.tables[name] = [];
  return memory.tables[name];
}

export function _memoryReset(seed = {}) {
  memory.tables = {};
  for (const [name, rows] of Object.entries(seed)) memory.tables[name] = rows.map((r) => toRow(name, r));
}

// ---------------- public API ----------------

/** อ่านทั้งชีต คืน array ของ object (มี _row = เลขแถวในชีต) */
export async function readTable(name) {
  if (!SHEETS[name]) throw new Error(`unknown sheet ${name}`);
  if (isMemory()) return memTable(name).map((v, i) => fromRow(name, v, i + 2));
  const last = colLetter(SHEETS[name].length - 1);
  const data = await gapi(`/values/${encodeURIComponent(`${name}!A2:${last}`)}?valueRenderOption=UNFORMATTED_VALUE`);
  return (data.values || []).map((v, i) => fromRow(name, v.map((x) => (x === null || x === undefined ? '' : String(x))), i + 2));
}

export async function appendRows(name, objs) {
  if (!objs.length) return;
  if (isMemory()) { objs.forEach((o) => memTable(name).push(toRow(name, o))); return; }
  const last = colLetter(SHEETS[name].length - 1);
  await gapi(`/values/${encodeURIComponent(`${name}!A1:${last}`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, {
    method: 'POST',
    body: JSON.stringify({ values: objs.map((o) => toRow(name, o)) }),
  });
}

/** เขียนทับทั้งแถว (rowNumber จาก _row) */
export async function updateRow(name, rowNumber, obj) {
  if (isMemory()) { memTable(name)[rowNumber - 2] = toRow(name, obj); return; }
  const last = colLetter(SHEETS[name].length - 1);
  await gapi(`/values/${encodeURIComponent(`${name}!A${rowNumber}:${last}${rowNumber}`)}?valueInputOption=RAW`, {
    method: 'PUT',
    body: JSON.stringify({ values: [toRow(name, obj)] }),
  });
}

/** เขียนหลายแถวในครั้งเดียว: [{row, obj}] */
export async function updateRows(name, updates) {
  if (!updates.length) return;
  if (isMemory()) { updates.forEach((u) => { memTable(name)[u.row - 2] = toRow(name, u.obj); }); return; }
  const last = colLetter(SHEETS[name].length - 1);
  await gapi('/values:batchUpdate', {
    method: 'POST',
    body: JSON.stringify({
      valueInputOption: 'RAW',
      data: updates.map((u) => ({ range: `${name}!A${u.row}:${last}${u.row}`, values: [toRow(name, u.obj)] })),
    }),
  });
}

/** สำรองชีตเป็นแท็บใหม่ในไฟล์เดียวกัน (ใช้ก่อน Reset) */
export async function backupSheet(name) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 13);
  const newName = `${name}_backup_${stamp}`;
  if (isMemory()) { memory.tables[newName] = memTable(name).map((r) => [...r]); return newName; }
  const meta = await gapi('?fields=sheets.properties');
  const sheet = meta.sheets.find((s) => s.properties.title === name);
  if (!sheet) throw Object.assign(new Error(`ไม่พบชีต ${name}`), { status: 500 });
  await gapi(':batchUpdate', {
    method: 'POST',
    body: JSON.stringify({ requests: [{ duplicateSheet: { sourceSheetId: sheet.properties.sheetId, newSheetName: newName } }] }),
  });
  return newName;
}

/** สร้างชีตและหัวคอลัมน์ที่ยังไม่มี (scripts/setup-sheet.mjs) */
export async function ensureSheets() {
  if (isMemory()) return [];
  const meta = await gapi('?fields=sheets.properties');
  const have = new Set(meta.sheets.map((s) => s.properties.title));
  const missing = Object.keys(SHEETS).filter((n) => !have.has(n));
  if (missing.length) {
    await gapi(':batchUpdate', { method: 'POST', body: JSON.stringify({ requests: missing.map((title) => ({ addSheet: { properties: { title } } })) }) });
  }
  await gapi('/values:batchUpdate', {
    method: 'POST',
    body: JSON.stringify({
      valueInputOption: 'RAW',
      data: Object.entries(SHEETS).map(([n, cols]) => ({ range: `${n}!A1:${colLetter(cols.length - 1)}1`, values: [cols] })),
    }),
  });
  return missing;
}

export function parseJsonList(v) {
  if (!v) return [];
  try { const a = JSON.parse(v); return Array.isArray(a) ? a : []; } catch { return []; }
}
