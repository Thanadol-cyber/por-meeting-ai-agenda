import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carryOver, planClose, summaryText, sortAgenda } from '../lib/items.js';
import { cleanCards, cleanAdminPatch } from '../lib/schema.js';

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
});

test('เรื่องด่วนขึ้นก่อน', () => {
  const s = sortAgenda([{ ...base, item_id: 'n', urgency: 'normal' }, { ...base, item_id: 'u', urgency: 'urgent' }]);
  assert.equal(s[0].item_id, 'u');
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

test('การ์ดจาก AI ถูกตรวจรูปแบบ', () => {
  const cards = cleanCards([{ category: 'weird', urgency: 'x', title: '  [TEST] หัวข้อ ', detail: 'ok', image_urls: ['javascript:alert(1)', 'https://a/b.jpg'] }, { title: '' }]);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].category, 'issue');
  assert.equal(cards[0].urgency, 'normal');
  assert.equal(cards[0].title, '[TEST] หัวข้อ');
  assert.deepEqual(cards[0].image_urls, ['https://a/b.jpg']);
});

test('คุณเอ็มตั้งสถานะ carried เองไม่ได้', () => {
  assert.throws(() => cleanAdminPatch({ status: 'carried' }));
  assert.deepEqual(cleanAdminPatch({ status: 'done', owner: 'A' }), { status: 'done', owner: 'A' });
});
