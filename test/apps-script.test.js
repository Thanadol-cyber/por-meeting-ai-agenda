// ทดสอบ apps-script/Code.gs โดยตรงผ่านตัวจำลอง (ไม่ผ่าน /api)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAppsScript } from '../scripts/apps-script-emulator.mjs';
import { SHEETS } from '../lib/schema.js';

const SECRET = 'gas-test-secret-0123456789abcdef';

function fresh(opts = {}) {
  const gas = createAppsScript({ secret: SECRET, ...opts });
  return gas;
}

test('ทุกคำขอต้องมี SHARED_SECRET ที่ตรง', () => {
  const gas = fresh();
  gas.call('setup');
  for (const secret of [undefined, '', 'nope', SECRET.slice(0, -1), `${SECRET}x`, 123]) {
    assert.deepEqual(gas.post({ action: 'read', sheet: 'Branches', secret }), { ok: false, code: 'unauthorized', error: 'unauthorized' });
  }
  assert.equal(gas.post('not json').code, 'bad_request');
  assert.equal(gas.post({ action: 'read', sheet: 'Branches', secret: SECRET }).ok, true);
});

test('ยังไม่ได้ตั้ง SHARED_SECRET ใน Script Properties หรือสั้นเกินไป ปฏิเสธทุกคำขอ', () => {
  assert.equal(createAppsScript({}).post({ action: 'ping', secret: '' }).code, 'unauthorized');
  assert.equal(createAppsScript({ secret: 'short' }).post({ action: 'ping', secret: 'short' }).code, 'unauthorized');
});

test('setup สร้างทุกแท็บและหัวคอลัมน์ รันซ้ำได้ไม่ซ้ำ', () => {
  const gas = fresh();
  assert.deepEqual(gas.call('setup').created, Object.keys(SHEETS));
  assert.deepEqual(gas.call('setup').created, []);
  for (const [name, cols] of Object.entries(SHEETS)) {
    assert.deepEqual(gas.book.getSheetByName(name).data[0], cols);
    assert.equal(gas.book.getSheetByName(name).frozen, 1);
  }
});

test('ชีตเดิม (ไม่มี help_needed และสลับคอลัมน์) setup เติมคอลัมน์ท้ายตาราง แล้วอ่านเขียนตามชื่อหัวคอลัมน์', () => {
  const gas = fresh();
  const sh = gas.book.insertSheet('Items');
  const oldCols = SHEETS.Items.filter((c) => c !== 'help_needed').reverse();
  sh.getRange(1, 1, 1, oldCols.length).setValues([oldCols]);
  sh.getRange(2, 1, 1, oldCols.length).setNumberFormat('@').setValues([oldCols.map((c) => (c === 'item_id' ? 'old1' : c === 'title' ? 'เรื่องเดิม' : ''))]);
  gas.call('setup');
  assert.equal(sh.data[0].at(-1), 'help_needed');
  assert.equal(sh.data[0].length, SHEETS.Items.length);
  gas.call('append', { sheet: 'Items', rows: [{ item_id: 'new1', title: 'ใหม่', help_needed: 'ขออนุมัติ' }] });
  const rows = gas.call('read', { sheet: 'Items' }).rows;
  assert.deepEqual(rows.map((r) => [r._row, r.item_id, r.title, r.help_needed]), [[2, 'old1', 'เรื่องเดิม', ''], [3, 'new1', 'ใหม่', 'ขออนุมัติ']]);
});

test('ข้อมูลเก็บเป็นข้อความล้วน: วันที่ไม่ถูกแปลง ข้อความขึ้นต้น = ไม่เป็นสูตร', () => {
  const gas = fresh();
  gas.call('setup');
  gas.call('append', { sheet: 'Items', rows: [{ item_id: 'a', meeting_week: '2026-12-19', title: '=IMPORTXML("http://x")', version: 1 }] });
  const [row] = gas.call('read', { sheet: 'Items' }).rows;
  assert.equal(row.meeting_week, '2026-12-19');
  assert.equal(row.title, '=IMPORTXML("http://x")');
  assert.equal(row.version, '1');
  // ตัวจำลองแปลงจริงถ้าไม่ได้ตั้งเป็นข้อความ (ยืนยันว่าเทสต์ข้างบนจับได้)
  gas.book.getSheetByName('Items').set(5, 0, '2026-12-19');
  assert.equal(gas.book.getSheetByName('Items').get(5, 0), '19/12/2026');
});

test('update เขียนเฉพาะคอลัมน์ที่ส่งมา และเช็ก match ก่อนเขียน (ทั้งชุดหรือไม่เขียนเลย)', () => {
  const gas = fresh();
  gas.call('setup');
  gas.call('append', { sheet: 'Items', rows: [{ item_id: 'a', title: 'A', version: 1 }, { item_id: 'b', title: 'B', version: 1 }] });
  gas.call('update', { sheet: 'Items', row: 2, values: { title: 'A2', version: '2' }, match: { item_id: 'a', version: '1' } });
  assert.deepEqual(gas.table('Items').map((r) => [r.item_id, r.title, r.version]), [['a', 'A2', '2'], ['b', 'B', '1']]);
  assert.equal(gas.post({ secret: SECRET, action: 'update', sheet: 'Items', row: 2, values: { title: 'X' }, match: { version: '1' } }).code, 'conflict');
  const many = gas.post({ secret: SECRET, action: 'updateMany', sheet: 'Items', updates: [
    { row: 3, values: { title: 'B2' }, match: { item_id: 'b' } },
    { row: 2, values: { title: 'A3' }, match: { item_id: 'wrong' } },
  ] });
  assert.equal(many.code, 'conflict');
  assert.deepEqual(gas.table('Items').map((r) => r.title), ['A2', 'B'], 'ไม่มีแถวไหนถูกเขียน');
  for (const row of [1, 4, 0, 'x', 2.5]) {
    assert.equal(gas.post({ secret: SECRET, action: 'update', sheet: 'Items', row, values: { title: 'X' } }).code, 'bad_request');
  }
  assert.equal(gas.post({ secret: SECRET, action: 'update', sheet: 'Items', row: 2, values: {}, match: { nope: '1' } }).code, 'bad_request');
});

test('อ่านเขียนได้เฉพาะแท็บของระบบ และ action ที่รู้จัก', () => {
  const gas = fresh();
  gas.call('setup');
  const backup = gas.call('backup', { sheet: 'Items' }).name;
  assert.match(backup, /^Items_backup_\d{8}T\d{4}$/);
  assert.match(gas.call('backup', { sheet: 'Items' }).name, /_2$/, 'สำรองซ้ำในนาทีเดียวกันไม่ชนชื่อ');
  for (const sheet of [backup, 'Sheet1', '__proto__', 'constructor', undefined]) {
    assert.equal(gas.post({ secret: SECRET, action: 'read', sheet }).code, 'bad_request', String(sheet));
  }
  assert.equal(gas.post({ secret: SECRET, action: 'deleteEverything' }).code, 'bad_request');
  assert.equal(gas.post({ secret: SECRET, action: 'append', sheet: 'Items', rows: 'x' }).code, 'bad_request');
  assert.equal(gas.post({ secret: SECRET, action: 'append', sheet: 'Items', rows: Array(501).fill({}) }).code, 'bad_request');
});

test('ยังไม่ได้รัน setup บอกให้รัน', () => {
  const gas = fresh();
  const out = gas.post({ secret: SECRET, action: 'read', sheet: 'Items' });
  assert.equal(out.code, 'missing_sheet');
  assert.match(out.error, /setup/);
});

test('ข้อความยาวเกินช่องของชีตถูกตัด', () => {
  const gas = fresh();
  gas.call('setup');
  gas.call('append', { sheet: 'Audit_Log', rows: [{ at: 'x', before: 'ก'.repeat(60000) }] });
  assert.equal(gas.table('Audit_Log')[0].before.length, 45000);
});

test('แนบรูป: เก็บใน Drive โฟลเดอร์เดียว ตั้งแชร์แบบมีลิงก์ ตรวจชนิดและขนาด', () => {
  const gas = fresh();
  const data = Buffer.from('hello').toString('base64');
  const a = gas.call('uploadImage', { type: 'image/jpeg', data, branch_id: 'mendori/../x' }).url;
  const b = gas.call('uploadImage', { type: 'image/webp', data }).url;
  assert.match(a, /^https:\/\/drive\.google\.com\/thumbnail\?id=file_[0-9a-f]+&sz=w1600$/);
  assert.equal(gas.drive.folders.size, 1, 'ใช้โฟลเดอร์เดิมซ้ำ');
  assert.equal(gas.props.get('IMAGE_FOLDER_ID'), [...gas.drive.folders.keys()][0]);
  const files = [...gas.drive.files.values()];
  assert.equal(files[0].name.startsWith('mendorix_'), true, 'ชื่อไฟล์ไม่มีอักขระแปลก');
  assert.equal(files[0].bytes.toString(), 'hello');
  assert.ok(files.every((f) => f.sharing?.access === 'ANYONE_WITH_LINK' && f.sharing.permission === 'VIEW'));
  assert.notEqual(a, b);
  assert.equal(gas.post({ secret: SECRET, action: 'uploadImage', type: 'text/html', data }).code, 'bad_request');
  assert.equal(gas.post({ secret: SECRET, action: 'uploadImage', type: 'image/png', data: '' }).code, 'bad_request');
  const big = Buffer.alloc(3.6 * 1024 * 1024).toString('base64');
  assert.equal(gas.post({ secret: SECRET, action: 'uploadImage', type: 'image/png', data: big }).code, 'too_large');
});

test('แนบรูปได้แม้ Workspace ปิดการแชร์ลิงก์ (บันทึกคำเตือนไว้)', () => {
  const gas = fresh();
  gas.drive.blockSharing = true;
  assert.ok(gas.call('uploadImage', { type: 'image/png', data: 'aGk=' }).url);
  assert.ok(gas.logs.some(([level]) => level === 'warn'));
});

test('IMAGE_FOLDER_ID ที่ใช้ไม่ได้ สร้างโฟลเดอร์ใหม่ให้', () => {
  const gas = fresh({ properties: { IMAGE_FOLDER_ID: 'deleted' } });
  gas.call('uploadImage', { type: 'image/png', data: 'aGk=' });
  assert.notEqual(gas.props.get('IMAGE_FOLDER_ID'), 'deleted');
});

test('เปิด URL ด้วย GET ไม่เห็นข้อมูล', () => {
  const gas = fresh();
  gas.call('setup');
  assert.deepEqual(JSON.parse(gas.context.doGet({}).getContent()), { ok: false, code: 'method', error: 'use POST' });
});

test('ล็อกทุกครั้งที่เขียน และปล่อยล็อกเสมอแม้เกิดข้อผิดพลาด', () => {
  const gas = fresh();
  gas.call('setup');
  gas.post({ secret: SECRET, action: 'update', sheet: 'Items', row: 9, values: {} });
  gas.call('append', { sheet: 'Items', rows: [{ item_id: 'a' }] });
  assert.equal(gas.locks.held, 0);
  assert.equal(gas.locks.max, 1);
});
