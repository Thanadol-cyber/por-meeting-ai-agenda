// อ่าน/เขียน Google Sheet ผ่าน Google Apps Script Web App (apps-script/Code.gs)
// ไม่ใช้ Google Sheets API หรือ Service Account  ใช้ env แค่ APPS_SCRIPT_URL และ SHARED_SECRET
// ตอนพัฒนาบนเครื่องและตอนเทสต์ ใช้ตัวจำลอง Apps Script (scripts/apps-script-emulator.mjs) ที่รัน Code.gs จริง
import { SHEETS } from './schema.js';

const TIMEOUT_MS = 30_000;

function env(name) {
  const v = process.env[name];
  if (!v) throw Object.assign(new Error(`ยังไม่ได้ตั้งค่า ${name} ใน Environment Variables`), { status: 500 });
  return v;
}

const ERRORS = {
  unauthorized: [502, 'เชื่อม Google Sheet ไม่ได้: SHARED_SECRET ใน Vercel ไม่ตรงกับ Script Properties'],
  conflict: [409, 'มีคนแก้เรื่องนี้ไปก่อนแล้ว โหลดข้อมูลล่าสุดแล้ว ลองอีกครั้ง'],
  busy: [503, 'ระบบกำลังบันทึกข้อมูลอื่นอยู่ ลองใหม่อีกครั้ง'],
  too_large: [413, 'รูปใหญ่เกินไป'],
};

/** เรียก Apps Script หนึ่งครั้ง คืน JSON ที่ ok แล้ว */
export async function callScript(action, payload = {}) {
  const url = env('APPS_SCRIPT_URL');
  const secret = env('SHARED_SECRET');
  let res;
  try {
    // Apps Script ตอบ 302 ไปที่ script.googleusercontent.com แล้วต้องตามไปด้วย GET (fetch ทำให้เอง)
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ ...payload, action, secret }),
      redirect: 'follow',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    console.error('Apps Script fetch failed', action, e.message);
    throw Object.assign(new Error('เชื่อม Google Sheet ไม่ได้ ลองใหม่อีกครั้ง'), { status: 502 });
  }
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    // ส่วนมากเกิดจาก Deploy ไม่ได้ตั้ง Who has access: Anyone (Google ตอบหน้า login เป็น HTML)
    console.error('Apps Script non-JSON reply', action, res.status, text.slice(0, 200));
    throw Object.assign(new Error('Apps Script ตอบกลับไม่ถูกต้อง ตรวจว่า Deploy เป็น Web app และ Who has access: Anyone'), { status: 502 });
  }
  if (!data || data.ok !== true) {
    const [status, message] = ERRORS[data?.code] || [data?.code === 'bad_request' ? 400 : 502, data?.error || 'อ่านหรือเขียน Google Sheet ไม่สำเร็จ'];
    if (status >= 500) console.error('Apps Script error', action, data?.code, data?.error);
    throw Object.assign(new Error(message), { status, code: data?.code });
  }
  return data;
}

function rowValues(name, obj) {
  const out = {};
  for (const c of SHEETS[name]) {
    if (obj[c] === undefined) continue;
    const v = obj[c];
    out[c] = v === null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  }
  return out;
}

function known(name) {
  if (!SHEETS[name]) throw new Error(`unknown sheet ${name}`);
}

/** อ่านทั้งชีต คืน array ของ object (มี _row = เลขแถวในชีต) */
export async function readTable(name) {
  known(name);
  const out = await callScript('read', { sheet: name });
  return (out.rows || []).map((r) => {
    const o = { _row: r._row };
    for (const c of SHEETS[name]) o[c] = r[c] === undefined || r[c] === null ? '' : String(r[c]);
    return o;
  });
}

export async function appendRows(name, objs) {
  known(name);
  if (!objs.length) return;
  await callScript('append', { sheet: name, rows: objs.map((o) => rowValues(name, o)) });
}

/** เขียนทับแถว (rowNumber จาก _row)  match = ค่าที่ต้องยังตรงอยู่ในชีตก่อนเขียน ไม่ตรงได้ 409 */
export async function updateRow(name, rowNumber, obj, match) {
  known(name);
  await callScript('update', { sheet: name, row: rowNumber, values: rowValues(name, obj), match: match || undefined });
}

/** เขียนหลายแถวในครั้งเดียว: [{row, obj, match}]  ถ้าแถวใดไม่ตรง match จะไม่เขียนเลยทั้งชุด */
export async function updateRows(name, updates) {
  known(name);
  if (!updates.length) return;
  await callScript('updateMany', { sheet: name, updates: updates.map((u) => ({ row: u.row, values: rowValues(name, u.obj), match: u.match || undefined })) });
}

/** สำรองชีตเป็นแท็บใหม่ในไฟล์เดียวกัน (ใช้ก่อน Reset) */
export async function backupSheet(name) {
  known(name);
  return (await callScript('backup', { sheet: name })).name;
}

/** สร้างแท็บและหัวคอลัมน์ที่ยังไม่มี (scripts/setup-sheet.mjs) */
export async function ensureSheets() {
  return (await callScript('setup')).created || [];
}

/** เก็บรูปใน Google Drive ผ่าน Apps Script คืน URL สำหรับแสดงรูป */
export async function uploadImage({ type, data, branch_id }) {
  return (await callScript('uploadImage', { type, data, branch_id })).url;
}

export function parseJsonList(v) {
  if (!v) return [];
  try { const a = JSON.parse(v); return Array.isArray(a) ? a : []; } catch { return []; }
}
