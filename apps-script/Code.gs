/**
 * วาระประชุมประจำสัปดาห์: Apps Script Web App สำหรับอ่าน/เขียน Google Sheet แทน Google Sheets API
 *
 * วิธีใช้ (รายละเอียดใน README.md):
 *   1. เปิด Google Sheet > Extensions > Apps Script วางไฟล์นี้แทนโค้ดเดิมทั้งหมด แล้วกดบันทึก
 *   2. Project Settings > Script Properties เพิ่ม SHARED_SECRET (สตริงสุ่มยาวอย่างน้อย 32 ตัว ค่าเดียวกับ env ใน Vercel)
 *   3. เลือกฟังก์ชัน setup แล้วกด Run หนึ่งครั้ง (อนุญาตสิทธิ์ และสร้างแท็บ/หัวคอลัมน์ที่ยังไม่มี)
 *   4. Deploy > New deployment > Web app  Execute as: Me  Who has access: Anyone
 *      แล้วนำ URL ที่ลงท้ายด้วย /exec ไปใส่ env APPS_SCRIPT_URL ใน Vercel
 *
 * ทุกคำขอต้องส่ง secret ที่ตรงกับ SHARED_SECRET ใน Script Properties ไม่ตรงจะไม่อ่านหรือเขียนอะไรเลย
 * คำขอเป็น POST body JSON: { secret, action, ... }  ตอบกลับเป็น JSON { ok: true, ... } หรือ { ok: false, code, error }
 */

// ต้องตรงกับ lib/schema.js (มีเทสต์เช็กให้)
const SHEETS = {
  Branches: ['branch_id', 'name', 'pin_hash', 'line_user_id', 'active'],
  Items: ['item_id', 'branch_id', 'meeting_week', 'category', 'urgency', 'title', 'detail', 'image_urls', 'status', 'owner', 'due_date', 'decision', 'carried_from', 'created_at', 'updated_at', 'version', 'help_needed'],
  Meetings: ['meeting_week', 'status', 'started_at', 'closed_at', 'summary_sent_at'],
  Private_Notes: ['note_id', 'item_id', 'text', 'created_at'],
  Login_Attempts: ['key', 'failed_count', 'first_failed_at', 'locked_until'],
  Audit_Log: ['at', 'actor', 'action', 'item_id', 'before', 'after'],
};

const MAX_CELL = 45000;        // Google Sheets รับได้ 50,000 ตัวอักษรต่อช่อง
const MAX_ROWS_PER_CALL = 500;
const IMAGE_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const MAX_IMAGE_BYTES = 3.5 * 1024 * 1024;
const IMAGE_FOLDER_NAME = 'Meeting Agenda Images';

// ------------------------------------------------------------------ entry points

function doPost(e) {
  let req;
  try {
    req = JSON.parse((e && e.postData && e.postData.contents) || '');
  } catch (err) {
    return reply_({ ok: false, code: 'bad_request', error: 'invalid JSON' });
  }
  if (!req || !checkSecret_(req.secret)) return reply_({ ok: false, code: 'unauthorized', error: 'unauthorized' });
  try {
    return reply_(dispatch_(req));
  } catch (err) {
    const code = (err && err.code) || 'error';
    if (code === 'error') console.error(err && err.stack ? err.stack : err);
    return reply_({ ok: false, code: code, error: String((err && err.message) || err) });
  }
}

function doGet() {
  // เปิด URL ในเบราว์เซอร์จะเห็นแค่ข้อความนี้ ไม่มีข้อมูลใดๆ
  return reply_({ ok: false, code: 'method', error: 'use POST' });
}

/** รันเองจากหน้า Apps Script หนึ่งครั้งหลังวางโค้ด: สร้างแท็บและหัวคอลัมน์ที่ยังไม่มี (ไม่ลบข้อมูลเดิม) */
function setup() {
  const ss = spreadsheet_();
  const created = [];
  Object.keys(SHEETS).forEach((name) => {
    let sh = ss.getSheetByName(name);
    if (!sh) { sh = ss.insertSheet(name); created.push(name); }
    const cols = SHEETS[name];
    const lastCol = sh.getLastColumn();
    const have = lastCol ? sh.getRange(1, 1, 1, lastCol).getDisplayValues()[0].map((h) => String(h).trim()) : [];
    const missing = cols.filter((c) => have.indexOf(c) === -1);
    if (missing.length) {
      // ต่อคอลัมน์ที่ขาดไว้ท้ายหัวตาราง ไม่ย้ายคอลัมน์เดิม
      const start = have.filter((h) => h !== '').length ? lastCol + 1 : 1;
      const header = have.filter((h) => h !== '').length ? missing : cols;
      sh.getRange(1, start, 1, header.length).setNumberFormat('@').setValues([header]);
    }
    sh.setFrozenRows(1);
  });
  return created;
}

// ------------------------------------------------------------------ dispatch

function dispatch_(req) {
  switch (req.action) {
    case 'ping':
      return { ok: true };
    case 'read':
      return { ok: true, rows: readRows_(req.sheet) };
    case 'append':
      return withLock_(() => ({ ok: true, count: appendRows_(req.sheet, req.rows) }));
    case 'update':
      return withLock_(() => { updateRows_(req.sheet, [{ row: req.row, values: req.values, match: req.match }]); return { ok: true }; });
    case 'updateMany':
      return withLock_(() => { updateRows_(req.sheet, req.updates); return { ok: true }; });
    case 'backup':
      return withLock_(() => ({ ok: true, name: backup_(req.sheet) }));
    case 'setup':
      return withLock_(() => ({ ok: true, created: setup() }));
    case 'uploadImage':
      return { ok: true, url: uploadImage_(req) };
    default:
      throw fail_('bad_request', 'unknown action');
  }
}

// ------------------------------------------------------------------ helpers

function reply_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function fail_(code, message) {
  const e = new Error(message);
  e.code = code;
  return e;
}

/** เทียบ secret แบบเวลาคงที่ (เทียบ digest แทนสตริงตรงๆ) */
function checkSecret_(given) {
  const expected = PropertiesService.getScriptProperties().getProperty('SHARED_SECRET');
  if (!expected || expected.length < 16 || typeof given !== 'string' || !given) return false;
  const alg = Utilities.DigestAlgorithm.SHA_256;
  const a = Utilities.computeDigest(alg, given, Utilities.Charset.UTF_8);
  const b = Utilities.computeDigest(alg, expected, Utilities.Charset.UTF_8);
  let diff = a.length ^ b.length;
  for (let i = 0; i < a.length && i < b.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw fail_('busy', 'ระบบกำลังบันทึกข้อมูลอื่นอยู่ ลองใหม่อีกครั้ง');
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

function spreadsheet_() {
  const id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  return id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
}

/** อนุญาตเฉพาะแท็บที่ระบบรู้จัก (อ่านแท็บสำรองหรือแท็บอื่นไม่ได้) */
function sheet_(name) {
  if (typeof name !== 'string' || !Object.prototype.hasOwnProperty.call(SHEETS, name)) throw fail_('bad_request', 'unknown sheet');
  const sh = spreadsheet_().getSheetByName(name);
  if (!sh) throw fail_('missing_sheet', `ไม่พบแท็บ ${name} ให้รันฟังก์ชัน setup ใน Apps Script ก่อน`);
  return sh;
}

/** ตำแหน่งคอลัมน์ตามหัวตาราง (แถว 1) ไม่ขึ้นกับลำดับคอลัมน์ในชีต */
function columns_(sh, name) {
  const lastCol = sh.getLastColumn();
  const header = lastCol ? sh.getRange(1, 1, 1, lastCol).getDisplayValues()[0].map((h) => String(h).trim()) : [];
  const index = {};
  SHEETS[name].forEach((c) => {
    const i = header.indexOf(c);
    if (i === -1) throw fail_('missing_column', `แท็บ ${name} ไม่มีคอลัมน์ ${c} ให้รันฟังก์ชัน setup ใน Apps Script`);
    index[c] = i;
  });
  return { index: index, width: lastCol };
}

function cell_(v) {
  if (v === undefined || v === null) return '';
  const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
  return s.length > MAX_CELL ? s.slice(0, MAX_CELL) : s;
}

function readRows_(name) {
  const sh = sheet_(name);
  const cols = columns_(sh, name);
  const lastRow = sh.getLastRow();
  if (lastRow < 2) return [];
  // getDisplayValues ได้ข้อความตามที่เห็นในชีตเสมอ (ไม่แปลงเป็น Date/ตัวเลข)
  const values = sh.getRange(2, 1, lastRow - 1, cols.width).getDisplayValues();
  return values.map((v, i) => {
    const o = { _row: i + 2 };
    SHEETS[name].forEach((c) => { o[c] = v[cols.index[c]]; });
    return o;
  });
}

function appendRows_(name, rows) {
  if (!Array.isArray(rows)) throw fail_('bad_request', 'rows must be an array');
  if (!rows.length) return 0;
  if (rows.length > MAX_ROWS_PER_CALL) throw fail_('bad_request', 'too many rows');
  const sh = sheet_(name);
  const cols = columns_(sh, name);
  const data = rows.map((r) => {
    const arr = [];
    for (let i = 0; i < cols.width; i++) arr.push('');
    SHEETS[name].forEach((c) => { arr[cols.index[c]] = cell_(r && r[c]); });
    return arr;
  });
  // ตั้งเป็นข้อความล้วน (@) ก่อนเขียน กันชีตแปลงวันที่/ตัวเลข และกันข้อความที่ขึ้นต้นด้วย = กลายเป็นสูตร
  sh.getRange(sh.getLastRow() + 1, 1, data.length, cols.width).setNumberFormat('@').setValues(data);
  return data.length;
}

/** updates: [{ row, values, match }]  match = ค่าที่ต้องตรงก่อนเขียน (เช่น item_id, version) ไม่ตรงทั้งชุดจะไม่เขียนเลย */
function updateRows_(name, updates) {
  if (!Array.isArray(updates)) throw fail_('bad_request', 'updates must be an array');
  if (!updates.length) return;
  if (updates.length > MAX_ROWS_PER_CALL) throw fail_('bad_request', 'too many rows');
  const sh = sheet_(name);
  const cols = columns_(sh, name);
  const lastRow = sh.getLastRow();
  const planned = updates.map((u) => {
    const row = Number(u && u.row);
    if (!Number.isInteger(row) || row < 2 || row > lastRow) throw fail_('bad_request', 'invalid row');
    const range = sh.getRange(row, 1, 1, cols.width);
    const current = range.getDisplayValues()[0];
    const match = (u && u.match) || {};
    Object.keys(match).forEach((k) => {
      if (!Object.prototype.hasOwnProperty.call(cols.index, k)) throw fail_('bad_request', 'invalid match column');
      if (String(current[cols.index[k]]) !== String(match[k])) throw fail_('conflict', 'ข้อมูลในแถวนี้ถูกแก้ไปก่อนแล้ว');
    });
    const next = current.slice();
    const values = (u && u.values) || {};
    SHEETS[name].forEach((c) => {
      if (Object.prototype.hasOwnProperty.call(values, c)) next[cols.index[c]] = cell_(values[c]);
    });
    return { range: range, next: next };
  });
  // ตรวจผ่านทุกแถวแล้วจึงเขียน
  planned.forEach((p) => { p.range.setNumberFormat('@').setValues([p.next]); });
}

/** สำรองแท็บเป็นแท็บใหม่ในไฟล์เดียวกัน (ใช้ก่อนล้างวาระ) */
function backup_(name) {
  const sh = sheet_(name);
  const ss = spreadsheet_();
  const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 13);
  let newName = `${name}_backup_${stamp}`;
  for (let n = 2; ss.getSheetByName(newName); n++) newName = `${name}_backup_${stamp}_${n}`;
  sh.copyTo(ss).setName(newName);
  return newName;
}

// ------------------------------------------------------------------ รูปแนบ (เก็บใน Google Drive ของเจ้าของสคริปต์)

function imageFolder_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('IMAGE_FOLDER_ID');
  if (id) {
    try { return DriveApp.getFolderById(id); } catch (err) { console.warn('IMAGE_FOLDER_ID ใช้ไม่ได้ สร้างโฟลเดอร์ใหม่'); }
  }
  return withLock_(() => {
    const again = props.getProperty('IMAGE_FOLDER_ID');
    if (again && again !== id) return DriveApp.getFolderById(again);
    const folder = DriveApp.createFolder(IMAGE_FOLDER_NAME);
    props.setProperty('IMAGE_FOLDER_ID', folder.getId());
    return folder;
  });
}

function uploadImage_(req) {
  const ext = IMAGE_TYPES[req.type];
  if (!ext) throw fail_('bad_request', 'รองรับเฉพาะรูป JPG PNG หรือ WEBP');
  if (typeof req.data !== 'string' || !req.data) throw fail_('bad_request', 'ไม่พบไฟล์รูป');
  const bytes = Utilities.base64Decode(req.data);
  if (!bytes.length) throw fail_('bad_request', 'ไม่พบไฟล์รูป');
  if (bytes.length > MAX_IMAGE_BYTES) throw fail_('too_large', 'รูปใหญ่เกินไป');
  const prefix = String(req.branch_id || 'branch').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || 'branch';
  const name = `${prefix}_${new Date().toISOString().replace(/[-:.]/g, '')}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const file = imageFolder_().createFile(Utilities.newBlob(bytes, req.type, name));
  try {
    // ให้หน้าเว็บแสดงรูปได้: ใครมีลิงก์ก็ดูได้ (ลิงก์สุ่ม เดาไม่ได้)
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  } catch (err) {
    console.warn('ตั้งค่าแชร์รูปไม่ได้ (Google Workspace อาจปิดการแชร์ลิงก์)', err);
  }
  return `https://drive.google.com/thumbnail?id=${file.getId()}&sz=w1600`;
}
