// ทดสอบ API ทั้งเส้นผ่านตัวจำลอง Apps Script (รัน apps-script/Code.gs จริง ผ่าน HTTP แบบ 302 เหมือน Google)
// ไม่มี AI ไม่มี Google API key: LINE ใช้แบบจำลอง
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startAppsScriptEmulator } from '../scripts/apps-script-emulator.mjs';

const SECRET = 'test-shared-secret-0123456789abcdef';
process.env.LINE_CHANNEL_ACCESS_TOKEN = 'mock';
process.env.LINE_GROUP_ID = 'g';
process.env.SESSION_SECRET = 'test-secret-0123456789abcdef0123456789';
process.env.CRON_SECRET = 'cron-secret';
process.env.SHARED_SECRET = SECRET;

const { hashSecret } = await import('../lib/auth.js');
const { readTable } = await import('../lib/sheets.js');
const { meetingWeekFor } = await import('../lib/week.js');
process.env.ADMIN_PASSWORD_HASH = hashSecret('adminpw');

let gas;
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

before(async () => {
  gas = await startAppsScriptEmulator({ secret: SECRET });
  process.env.APPS_SCRIPT_URL = gas.url;
  gas.call('setup');
  gas.call('append', { sheet: 'Branches', rows: [{ branch_id: 'mendori', name: 'Mendori Ramen', pin_hash: hashSecret('1234'), active: 'TRUE' }, { branch_id: 'nasan', name: "Salmon's Day หน้าศาล", pin_hash: hashSecret('5678'), active: 'TRUE' }] });
});

after(() => gas.close());

const card = (over = {}) => ({ category: 'issue', title: 'ตู้แช่แข็งร้องเตือน', detail: 'ร้องเตือน 3 รอบในสัปดาห์', help_needed: 'อนุมัติเรียกช่าง', urgency: 'urgent', image_urls: [], ...over });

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

  // ไม่มี API ของ AI แล้ว
  await assert.rejects(import('../api/ai/organize.js'));

  // แนบรูป: เก็บใน Drive ผ่าน Apps Script ได้ URL กลับมา
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').toString('base64');
  const up = await call('upload', { method: 'POST', cookie: bc, body: { type: 'image/png', data: png } });
  assert.equal(up.status, 200);
  assert.match(up.json.url, /^https:\/\/drive\.google\.com\/thumbnail\?id=file_/);
  const [file] = gas.drive.files.values();
  assert.equal(file.sharing.access, 'ANYONE_WITH_LINK');
  assert.ok(file.name.startsWith('mendori_'));
  assert.equal((await call('upload', { method: 'POST', cookie: bc, body: { type: 'application/pdf', data: png } })).status, 400);

  // กรอกเองต้องครบทุกช่อง: หมวด / รายละเอียด / ต้องการให้ช่วยอะไร / ความด่วน
  for (const [bad, msg] of [[{ category: '' }, /เลือกหมวด/], [{ detail: ' ' }, /รายละเอียด/], [{ help_needed: '' }, /ช่วยอะไร/], [{ urgency: 'x' }, /ด่วนแค่ไหน/]]) {
    const r = await call('items/index', { method: 'POST', cookie: bc, body: { cards: [card(), card(bad)] } });
    assert.equal(r.status, 400);
    assert.match(r.json.error, /^เรื่องที่ 2: /);
    assert.match(r.json.error, msg);
  }
  assert.equal((await readTable('Items')).length, 0, 'ส่งไม่ผ่านต้องไม่มีอะไรถูกบันทึก');

  // สาขาส่ง
  const cards = [
    card({ image_urls: [up.json.url] }),
    card({ category: 'decision', title: 'ขอซื้อหม้อต้มน้ำซุป งบ 12,000', detail: 'ใบเดิมรั่ว', help_needed: 'อนุมัติงบ', urgency: 'normal' }),
  ];
  const sent = await call('items/index', { method: 'POST', cookie: bc, body: { cards } });
  assert.equal(sent.status, 200);
  assert.equal(sent.json.week, meetingWeekFor());

  // ข้อมูลลงชีตตามคอลัมน์ วันที่ไม่ถูกชีตแปลงเป็นรูปแบบอื่น
  const raw = gas.table('Items');
  assert.equal(raw[0].meeting_week, sent.json.week);
  assert.equal(raw[0].help_needed, 'อนุมัติเรียกช่าง');
  assert.deepEqual(JSON.parse(raw[0].image_urls), [up.json.url]);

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
  assert.equal(first.urgency, 'urgent', 'เรื่องด่วนมากขึ้นก่อน');
  assert.equal(first.help_needed, 'อนุมัติเรียกช่าง');
  assert.ok(!JSON.stringify(adm.json).includes('scrypt'), 'ไม่ส่ง pin_hash ออกไป');

  // สรุปหน้าคุณเอ็ม: จัดกลุ่มตามหมวด > สาขา ไม่ใช้ AI
  assert.deepEqual(adm.json.summary.map((g) => [g.category, g.count]), [['done_work', 0], ['issue', 1], ['decision', 1]]);
  assert.equal(adm.json.summary[1].branches[0].name, 'Mendori Ramen');
  assert.equal(adm.json.summary[1].urgent, 1);

  // สาขาแก้ "ต้องการให้ช่วยอะไร" เป็นค่าว่างไม่ได้
  assert.equal((await call('items/[id]', { method: 'PATCH', cookie: bc, query: { id: second.item_id }, body: { help_needed: ' ', version: second.version } })).status, 400);

  // ระหว่างอ่านกับเขียน มีคนแก้แถวในชีตไปก่อน → Apps Script ไม่เขียนทับ ได้ 409 และแถวไม่เปลี่ยน
  const { updateRow } = await import('../lib/sheets.js');
  const rowNo = gas.table('Items').findIndex((r) => r.item_id === second.item_id) + 2;
  const beforeRow = gas.table('Items')[rowNo - 2];
  await assert.rejects(updateRow('Items', rowNo, { title: 'ทับ' }, { item_id: second.item_id, version: '99' }), (e) => e.status === 409);
  assert.deepEqual(gas.table('Items')[rowNo - 2], beforeRow);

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
  assert.ok(gas.book.getSheetByName(reset.json.backup), 'มีแท็บสำรองในชีตจริง');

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

test('SHARED_SECRET ไม่ตรง: ไม่อ่านไม่เขียนอะไร และไม่บอกค่าลับ', async () => {
  const good = process.env.SHARED_SECRET;
  process.env.SHARED_SECRET = 'wrong-secret-0123456789abcdef';
  try {
    const r = await call('branches');
    assert.equal(r.status, 502);
    assert.match(r.json.error, /SHARED_SECRET/);
    assert.ok(!JSON.stringify(r.json).includes(good));
    const login = await call('login', { method: 'POST', body: { branch_id: 'mendori', pin: '1234' } });
    assert.equal(login.status, 502);
    assert.equal(login.cookie, null);
  } finally {
    process.env.SHARED_SECRET = good;
  }
});

test('ไม่ได้ตั้ง APPS_SCRIPT_URL บอกชัดว่าขาด env ตัวไหน', async () => {
  const url = process.env.APPS_SCRIPT_URL;
  delete process.env.APPS_SCRIPT_URL;
  try {
    const r = await call('branches');
    assert.equal(r.status, 500);
    assert.match(r.json.error, /APPS_SCRIPT_URL/);
  } finally {
    process.env.APPS_SCRIPT_URL = url;
  }
});

test('Apps Script ที่ไม่ได้เปิด Anyone (ตอบ HTML) ได้ข้อความแนะนำ', async () => {
  const url = process.env.APPS_SCRIPT_URL;
  process.env.APPS_SCRIPT_URL = url.replace('/exec', '/nope');
  try {
    const r = await call('branches');
    assert.equal(r.status, 502);
    assert.match(r.json.error, /Who has access: Anyone/);
  } finally {
    process.env.APPS_SCRIPT_URL = url;
  }
});

test('ทุกคำขอไปที่ Apps Script ผ่าน redirect แบบเดียวกับ Google', () => {
  assert.ok(gas.stats.posts > 10);
  assert.equal(gas.stats.posts, gas.stats.redirects);
});
