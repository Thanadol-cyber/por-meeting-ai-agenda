// ทดสอบ API ทั้งเส้นด้วยข้อมูลในหน่วยความจำ (SHEET_ID=memory) และ AI/LINE/Blob จำลอง
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

process.env.SHEET_ID = 'memory';
process.env.GEMINI_API_KEY = 'mock';
process.env.LINE_CHANNEL_ACCESS_TOKEN = 'mock';
process.env.LINE_GROUP_ID = 'g';
process.env.BLOB_READ_WRITE_TOKEN = 'mock';
process.env.SESSION_SECRET = 'test-secret-0123456789abcdef0123456789';
process.env.CRON_SECRET = 'cron-secret';

const { hashSecret } = await import('../lib/auth.js');
const { _memoryReset, readTable } = await import('../lib/sheets.js');
const { meetingWeekFor } = await import('../lib/week.js');
process.env.ADMIN_PASSWORD_HASH = hashSecret('adminpw');

const load = async (p) => (await import(`../api/${p}.js`)).default;

async function call(path, { method = 'GET', body, cookie, query = {}, headers = {} } = {}) {
  const fn = await load(path);
  const req = { method, body, query, headers: { host: 'x', ...(cookie ? { cookie } : {}), ...headers } };
  const out = { status: 200, headers: {}, json: null };
  const res = {
    headersSent: false,
    setHeader: (k, v) => { out.headers[k] = v; },
    status(c) { out.status = c; return this; },
    json(o) { out.json = o; this.headersSent = true; return this; },
  };
  await fn(req, res);
  const sc = out.headers['Set-Cookie'];
  out.cookie = sc ? sc.split(';')[0] : null;
  return out;
}

before(() => {
  _memoryReset({ Branches: [{ branch_id: 'mendori', name: 'Mendori Ramen', pin_hash: hashSecret('1234'), active: 'TRUE' }, { branch_id: 'nasan', name: "Salmon's Day หน้าศาล", pin_hash: hashSecret('5678'), active: 'TRUE' }] });
});

test('ทั้งเส้น: สาขาส่ง → คุณเอ็มสรุป → ปิดประชุม → ยกเรื่องค้าง', async () => {
  const branches = await call('branches');
  assert.deepEqual(branches.json.branches.map((b) => b.branch_id), ['mendori', 'nasan']);
  assert.ok(!JSON.stringify(branches.json).includes('scrypt'));

  // ไม่มี session
  assert.equal((await call('items/index')).status, 401);

  // PIN ผิด / ถูก
  assert.equal((await call('login', { method: 'POST', body: { branch_id: 'mendori', pin: '0000' } })).status, 401);
  const login = await call('login', { method: 'POST', body: { branch_id: 'mendori', pin: '1234' } });
  assert.equal(login.status, 200);
  const bc = login.cookie;

  // AI จัดการ์ด
  const org = await call('ai/organize', { method: 'POST', cookie: bc, body: { text: 'ตู้แช่แข็งร้องเตือน 3 รอบ\nขอซื้อหม้อต้มน้ำซุป งบ 12,000', image_urls: [] } });
  assert.equal(org.status, 200);
  assert.equal(org.json.cards.length, 2);

  // สาขาส่ง
  const sent = await call('items/index', { method: 'POST', cookie: bc, body: { cards: org.json.cards } });
  assert.equal(sent.status, 200);
  assert.equal(sent.json.week, meetingWeekFor());

  const mine = await call('items/index', { cookie: bc });
  assert.equal(mine.json.items.length, 2);

  // สาขาแก้ของสาขาอื่นไม่ได้ และเปลี่ยนสถานะเป็นจบแล้วไม่ได้
  const id = mine.json.items[0].item_id;
  const bad = await call('items/[id]', { method: 'PATCH', cookie: bc, query: { id }, body: { status: 'done', version: 1 } });
  assert.equal(bad.status, 400);

  // สาขาเข้าหน้าคุณเอ็มไม่ได้
  assert.equal((await call('meeting/close', { method: 'POST', cookie: bc, body: { confirm: true } })).status, 403);

  // คุณเอ็ม
  const al = await call('login', { method: 'POST', body: { kind: 'admin', password: 'adminpw' } });
  const ac = al.cookie;
  const week = sent.json.week;
  const adm = await call('items/index', { cookie: ac, query: { week } });
  assert.equal(adm.json.items.length, 2);
  const [first, second] = adm.json.items;

  const done = await call('items/[id]', { method: 'PATCH', cookie: ac, query: { id: first.item_id }, body: { status: 'done', decision: 'ให้ช่างเช็ก', owner: 'ผจก.', due_date: '2026-12-21', version: first.version } });
  assert.equal(done.status, 200);
  assert.equal(done.json.item.status, 'done');
  assert.equal(done.json.item.version, first.version + 1);

  // version เก่า → 409 กันเขียนทับกัน
  const stale = await call('items/[id]', { method: 'PATCH', cookie: ac, query: { id: first.item_id }, body: { status: 'pending', version: first.version } });
  assert.equal(stale.status, 409);

  // โน้ตส่วนตัว สาขาไม่เห็น
  await call('items/[id]', { method: 'PATCH', cookie: ac, query: { id: second.item_id }, body: { note: 'ลับ' } });
  const mine2 = await call('items/index', { cookie: bc });
  assert.ok(!JSON.stringify(mine2.json).includes('ลับ'));

  // ปิดประชุมต้องยืนยัน
  assert.equal((await call('meeting/close', { method: 'POST', cookie: ac, body: { week } })).status, 400);
  const close = await call('meeting/close', { method: 'POST', cookie: ac, body: { week, confirm: true } });
  assert.equal(close.status, 200);
  assert.equal(close.json.carried, 1);
  // ปิดซ้ำไม่ยกซ้ำ
  const again = await call('meeting/close', { method: 'POST', cookie: ac, body: { week, confirm: true } });
  assert.equal(again.json.already_closed, true);
  const rows = await readTable('Items');
  assert.equal(rows.length, 3);

  // สัปดาห์หน้า สาขาเห็นเรื่องค้าง
  const next = new Date(`${week}T00:00:00Z`); next.setUTCDate(next.getUTCDate() + 7);
  const nextWeek = next.toISOString().slice(0, 10);
  const mineNext = await call('items/index', { cookie: bc, query: { week: nextWeek } });
  assert.equal(mineNext.json.carry_over.length, 1);
  assert.equal(mineNext.json.carry_over[0].carried_from, second.item_id);

  // ส่ง LINE ต้องยืนยัน
  assert.equal((await call('notify/summary', { method: 'POST', cookie: ac, body: { week } })).status, 400);
  const line = await call('notify/summary', { method: 'POST', cookie: ac, body: { week, confirm: true } });
  assert.equal(line.status, 200);
  assert.equal((await call('notify/summary', { method: 'POST', cookie: ac, body: { week, confirm: true } })).status, 409);

  // Reset ต้องพิมพ์ยืนยัน และสำรองก่อน
  assert.equal((await call('admin/reset', { method: 'POST', cookie: ac, body: { week: nextWeek, confirm_text: 'ok' } })).status, 400);
  const confirmText = (await call('items/index', { cookie: ac, query: { week: nextWeek } })).json.reset_confirm;
  const reset = await call('admin/reset', { method: 'POST', cookie: ac, body: { week: nextWeek, confirm_text: confirmText } });
  assert.equal(reset.status, 200);
  assert.equal(reset.json.count, 1);
  assert.match(reset.json.backup, /^Items_backup_/);

  // Audit log มีบันทึก
  assert.ok((await readTable('Audit_Log')).length >= 5);
});

test('PIN ผิด 5 ครั้งถูกล็อก 15 นาที', async () => {
  for (let i = 0; i < 5; i++) await call('login', { method: 'POST', body: { branch_id: 'nasan', pin: '0000' } });
  const locked = await call('login', { method: 'POST', body: { branch_id: 'nasan', pin: '5678' } });
  assert.equal(locked.status, 429);
});

test('cron ต้องมี CRON_SECRET', async () => {
  assert.equal((await call('cron/remind')).status, 401);
  const ok = await call('cron/remind', { headers: { authorization: 'Bearer cron-secret' } });
  assert.equal(ok.status, 200);
});

test('POST จากเว็บอื่นถูกปฏิเสธ', async () => {
  const r = await call('login', { method: 'POST', body: { branch_id: 'mendori', pin: '1234' }, headers: { origin: 'https://evil.example' } });
  assert.equal(r.status, 403);
});
