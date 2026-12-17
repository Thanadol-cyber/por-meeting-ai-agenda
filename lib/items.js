// ตรรกะของหัวข้อประชุม (pure functions ทดสอบได้ + ตัวช่วยอ่านเขียน)
import crypto from 'node:crypto';
import { readTable, appendRows, parseJsonList } from './sheets.js';
import { CATEGORY_LABELS, CATEGORIES, URGENCY_RANK } from './schema.js';
import { addDays, thaiShortDate } from './week.js';

export function newId(prefix) {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

/** แปลงแถวในชีตเป็น object ที่ส่งให้หน้าเว็บ */
export function toItem(row) {
  return {
    item_id: row.item_id,
    branch_id: row.branch_id,
    meeting_week: row.meeting_week,
    category: row.category,
    urgency: row.urgency || 'normal',
    title: row.title,
    detail: row.detail,
    help_needed: row.help_needed || '',
    image_urls: parseJsonList(row.image_urls),
    status: row.status || 'pending',
    owner: row.owner,
    due_date: row.due_date,
    decision: row.decision,
    carried_from: row.carried_from,
    created_at: row.created_at,
    updated_at: row.updated_at,
    version: Number(row.version || 1),
  };
}

/** แปลงกลับเป็นแถวสำหรับเขียน */
export function toRowObj(item) {
  return { ...item, image_urls: JSON.stringify(item.image_urls || []) };
}

export async function loadBranches() {
  const rows = await readTable('Branches');
  return rows
    .filter((r) => r.branch_id && String(r.active).toLowerCase() !== 'false' && r.active !== '0')
    .map((r) => ({ branch_id: r.branch_id, name: r.name, pin_hash: r.pin_hash, line_user_id: r.line_user_id }));
}

export async function loadItems() {
  const rows = await readTable('Items');
  return rows.filter((r) => r.item_id).map((r) => ({ ...toItem(r), _row: r._row }));
}

/** เรื่องที่ค้างมาของสาขา ณ สัปดาห์ week:
 *  1) เรื่องในสัปดาห์นี้ที่ยกมาจากครั้งก่อน (มี carried_from)
 *  2) เรื่องของสัปดาห์ก่อนๆ ที่ยังรอคุย (กรณีไม่ได้กดปิดประชุม)
 *  นับตาม meeting_week ไม่ใช่วันที่ส่ง */
export function carryOver(items, branchId, week) {
  return items.filter((it) => it.branch_id === branchId && (
    (it.meeting_week === week && it.carried_from && it.status === 'pending') ||
    (it.meeting_week < week && it.status === 'pending')
  ));
}

const rank = (it) => URGENCY_RANK[it.urgency] ?? URGENCY_RANK.normal;

const URGENT_FIRST = (a, b) =>
  rank(a) - rank(b) ||
  (a.carried_from ? 0 : 1) - (b.carried_from ? 0 : 1) ||
  String(a.created_at).localeCompare(String(b.created_at));

export function sortAgenda(items) {
  return [...items].sort(URGENT_FIRST);
}

/** สรุปหน้าคุณเอ็ม (ไม่ใช้ AI): เรื่องที่ยังรอคุย จัดกลุ่มตามหมวด > สาขา เรียงตามความด่วน
 *  สาขาที่มีเรื่องด่วนกว่าขึ้นก่อน ถ้าเท่ากันเรียงตามลำดับสาขาในชีต */
export function agendaSummary(items, branches) {
  const pending = sortAgenda(items.filter((it) => it.status === 'pending'));
  const order = new Map(branches.map((b, i) => [b.branch_id, i]));
  const name = (id) => branches.find((b) => b.branch_id === id)?.name || id;
  return CATEGORIES.map((category) => {
    const inCat = pending.filter((it) => it.category === category);
    const byBranch = new Map();
    for (const it of inCat) {
      if (!byBranch.has(it.branch_id)) byBranch.set(it.branch_id, []);
      byBranch.get(it.branch_id).push(strip(it));
    }
    const groups = [...byBranch.entries()]
      .map(([branch_id, list]) => ({ branch_id, name: name(branch_id), items: list }))
      .sort((a, b) => rank(a.items[0]) - rank(b.items[0]) || (order.get(a.branch_id) ?? 99) - (order.get(b.branch_id) ?? 99));
    return {
      category,
      label: CATEGORY_LABELS[category],
      count: inCat.length,
      urgent: inCat.filter((it) => it.urgency === 'urgent').length,
      branches: groups,
    };
  });
}

/** วางแผนปิดประชุม: เรื่องที่ยังรอคุยในสัปดาห์นี้ (และสัปดาห์ก่อนที่ค้าง) ยกไปเสาร์หน้า */
export function planClose(items, week, nowIso) {
  const next = addDays(week, 7);
  const toCarry = items.filter((it) => it.status === 'pending' && it.meeting_week <= week);
  const updates = toCarry.map((it) => ({
    row: it._row,
    match: { item_id: it.item_id, version: String(it.version) },
    obj: toRowObj({ ...strip(it), status: 'carried', updated_at: nowIso, version: it.version + 1 }),
  }));
  const appends = toCarry.map((it) => toRowObj({
    ...strip(it),
    item_id: newId('itm'),
    meeting_week: next,
    status: 'pending',
    carried_from: it.item_id,
    created_at: nowIso,
    updated_at: nowIso,
    version: 1,
  }));
  return { next, updates, appends };
}

export function strip(it) {
  const { _row, ...rest } = it;
  return rest;
}

/** ตัวเลขสรุปของสัปดาห์ */
export function weekStats(items, week) {
  const inWeek = items.filter((it) => it.meeting_week === week);
  const count = (s) => inWeek.filter((it) => it.status === s).length;
  return { total: inWeek.length, pending: count('pending'), done: count('done'), cut: count('cut'), carried: count('carried') };
}

/** ข้อความสรุปที่จะส่งเข้ากลุ่ม LINE */
export function summaryText(items, week, branches) {
  const name = (id) => branches.find((b) => b.branch_id === id)?.name || id;
  const inWeek = items.filter((it) => it.meeting_week === week);
  const done = inWeek.filter((it) => it.status === 'done');
  const carried = inWeek.filter((it) => it.status === 'carried' || it.status === 'pending');
  const cut = inWeek.filter((it) => it.status === 'cut');
  const lines = [`สรุปประชุม ${thaiShortDate(week)}: สรุปแล้ว ${done.length} · ยกไป ${carried.length} · ตัดออก ${cut.length}`];
  const tasks = done.filter((it) => it.owner || it.decision);
  if (tasks.length) {
    lines.push('', 'งานที่ต้องทำ');
    tasks.forEach((it, i) => {
      const due = it.due_date ? ` ภายใน ${thaiShortDate(it.due_date)}` : '';
      lines.push(`${i + 1}. ${it.title} (${name(it.branch_id)})`);
      if (it.decision) lines.push(`   ข้อสรุป: ${it.decision}`);
      if (it.owner || due) lines.push(`   ${it.owner ? `ผู้รับผิดชอบ: ${it.owner}` : ''}${due}`.trimEnd());
    });
  }
  if (carried.length) {
    lines.push('', `ยกไปเสาร์ ${thaiShortDate(addDays(week, 7))}`);
    carried.forEach((it) => lines.push(`- ${it.title} (${name(it.branch_id)})`));
  }
  return lines.join('\n');
}

export async function audit(actor, action, itemId, before, after) {
  try {
    await appendRows('Audit_Log', [{
      at: new Date().toISOString(), actor, action, item_id: itemId || '',
      before: before ? JSON.stringify(before).slice(0, 4000) : '', after: after ? JSON.stringify(after).slice(0, 4000) : '',
    }]);
  } catch (e) {
    console.error('audit failed', e.message);
  }
}

/** ข้อความที่คุณเอ็มต้องพิมพ์ก่อนล้างวาระ */
export function resetConfirmText(week) {
  return `ล้าง ${thaiShortDate(week)}`;
}

export { CATEGORY_LABELS };
