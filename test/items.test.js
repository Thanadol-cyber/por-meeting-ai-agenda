import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carryOver, planClose, summaryText, sortAgenda, agendaSummary } from '../lib/items.js';
import { cleanCards, cleanAdminPatch, SHEETS } from '../lib/schema.js';
import fs from 'node:fs';

const base = { branch_id: 'mendori', category: 'issue', urgency: 'normal', detail: '', image_urls: [], owner: '', due_date: '', decision: '', carried_from: '', created_at: '2026-12-10T00:00:00Z', version: 1 };

test('เรื่องค้างนับตามสัปดาห์ประชุม ไม่ใช่วันส่ง (บั๊กข้อ 5)', () => {
  const items = [
    { ...base, item_id: 'a', meeting_week: '2026-12-19', title: 'ส่งสัปดาห์นี้', status: 'pending' },
    { ...base, item_id: 'b', meeting_week: '2026-12-19', title: 'ยกมา', status: 'pending', carried_from: 'old' },
    { ...base, item_id: 'c', meeting_week: '2026-12-12', title: 'ไม่ได้ปิดประชุม', status: 'pending' },
    { ...base, item_id: 'd', meeting_week: '2026-12-12', title: 'จบแล้ว', status: 'done' },
  ];
  assert.deepEqual(carryOver(items, 'mendori', '2026-12-19').map((i) => i.item_id).sort(), ['b', 'c']);
});

test('ปิดประชุม: เรื่องที่ยังไม่จบยกไปเสาร์หน้าพร้อม carried_from', () => {
  const items = [
    { ...base, _row: 2, item_id: 'a', meeting_week: '2026-12-19', title: 'A', status: 'pending' },
    { ...base, _row: 3, item_id: 'b', meeting_week: '2026-12-19', title: 'B', status: 'done' },
    { ...base, _row: 4, item_id: 'c', meeting_week: '2026-12-26', title: 'สัปดาห์หน้า', status: 'pending' },
  ];
  const plan = planClose(items, '2026-12-19', '2026-12-19T10:00:00Z');
  assert.equal(plan.next, '2026-12-26');
  assert.equal(plan.updates.length, 1);
  assert.equal(plan.updates[0].row, 2);
  assert.equal(plan.updates[0].obj.status, 'carried');
  assert.equal(plan.appends.length, 1);
  assert.equal(plan.appends[0].carried_from, 'a');
  assert.equal(plan.appends[0].meeting_week, '2026-12-26');
  assert.equal(plan.appends[0].status, 'pending');
  assert.deepEqual(plan.updates[0].match, { item_id: 'a', version: '1' });
});

test('เรียงตามความด่วน: ด่วนมาก > ด่วน > ไม่ด่วน', () => {
  const s = sortAgenda([{ ...base, item_id: 'n', urgency: 'normal' }, { ...base, item_id: 's', urgency: 'soon' }, { ...base, item_id: 'u', urgency: 'urgent' }, { ...base, item_id: 'x', urgency: '' }]);
  assert.deepEqual(s.map((i) => i.item_id), ['u', 's', 'n', 'x']);
});

test('สรุปหน้าคุณเอ็ม: จัดกลุ่มตามหมวดและสาขา เรียงตามความด่วน เฉพาะเรื่องที่รอคุย', () => {
  const branches = [{ branch_id: 'a', name: 'A' }, { branch_id: 'b', name: 'B' }];
  const items = [
    { ...base, item_id: '1', branch_id: 'a', category: 'issue', urgency: 'normal', status: 'pending' },
    { ...base, item_id: '2', branch_id: 'b', category: 'issue', urgency: 'urgent', status: 'pending' },
    { ...base, item_id: '3', branch_id: 'a', category: 'issue', urgency: 'soon', status: 'pending' },
    { ...base, item_id: '4', branch_id: 'a', category: 'decision', urgency: 'urgent', status: 'done' },
    { ...base, item_id: '5', branch_id: 'a', category: 'done_work', urgency: 'normal', status: 'pending', _row: 9 },
  ];
  const sum = agendaSummary(items, branches);
  assert.deepEqual(sum.map((g) => [g.category, g.count]), [['done_work', 1], ['issue', 3], ['decision', 0]]);
  const issue = sum[1];
  assert.deepEqual(issue.branches.map((g) => g.name), ['B', 'A'], 'สาขาที่มีเรื่องด่วนมากขึ้นก่อน');
  assert.deepEqual(issue.branches[1].items.map((i) => i.item_id), ['3', '1']);
  assert.equal(issue.urgent, 1);
  assert.equal(sum[0].branches[0].items[0]._row, undefined);
});

test('สรุปสำหรับ LINE มีตัวเลขและงานที่ต้องทำ', () => {
  const items = [
    { ...base, item_id: 'a', meeting_week: '2026-12-19', title: 'เช็กคอมเพรสเซอร์', status: 'done', owner: 'ผจก. Mendori', due_date: '2026-12-21', decision: 'ให้ช่างเช็ก' },
    { ...base, item_id: 'b', meeting_week: '2026-12-19', title: 'ปั๊มน้ำรั่ว', status: 'carried' },
    { ...base, item_id: 'c', meeting_week: '2026-12-19', title: 'x', status: 'cut' },
  ];
  const t = summaryText(items, '2026-12-19', [{ branch_id: 'mendori', name: 'Mendori Ramen' }]);
  assert.match(t, /สรุปประชุม 19 ธ.ค.: สรุปแล้ว 1 · ยกไป 1 · ตัดออก 1/);
  assert.match(t, /ผู้รับผิดชอบ: ผจก. Mendori ภายใน 21 ธ.ค./);
  assert.match(t, /ยกไปเสาร์ 26 ธ.ค./);
});

test('เรื่องที่กรอกเองถูกตรวจครบทุกช่อง', () => {
  const ok = { category: 'issue', urgency: 'soon', title: '  [TEST] หัวข้อ ', detail: 'ok', help_needed: 'อนุมัติ', image_urls: ['javascript:alert(1)', 'https://a/b.jpg'] };
  const [c] = cleanCards([ok]);
  assert.equal(c.title, '[TEST] หัวข้อ');
  assert.equal(c.help_needed, 'อนุมัติ');
  assert.deepEqual(c.image_urls, ['https://a/b.jpg']);
  assert.throws(() => cleanCards([{ ...ok, category: 'weird' }]), /เลือกหมวด/);
  assert.throws(() => cleanCards([ok, { ...ok, title: '' }]), /เรื่องที่ 2: ใส่หัวข้อ/);
  assert.throws(() => cleanCards([{ ...ok, detail: '' }]), /รายละเอียด/);
  assert.throws(() => cleanCards([{ ...ok, help_needed: '' }]), /ช่วยอะไร/);
  assert.throws(() => cleanCards([{ ...ok, urgency: undefined }]), /ด่วนแค่ไหน/);
  assert.throws(() => cleanCards(Array(21).fill(ok)), /ไม่เกิน 20/);
});

test('Code.gs ใช้ชื่อแท็บและคอลัมน์ตรงกับ lib/schema.js', () => {
  const src = fs.readFileSync(new URL('../apps-script/Code.gs', import.meta.url), 'utf8');
  const block = src.slice(src.indexOf('const SHEETS = {'), src.indexOf('};', src.indexOf('const SHEETS = {')) + 2);
  const gs = Function(`${block.replace('const SHEETS =', 'return')}`)();
  assert.deepEqual(gs, SHEETS);
});

test('คุณเอ็มตั้งสถานะ carried เองไม่ได้', () => {
  assert.throws(() => cleanAdminPatch({ status: 'carried' }));
  assert.deepEqual(cleanAdminPatch({ status: 'done', owner: 'A' }), { status: 'done', owner: 'A' });
});
