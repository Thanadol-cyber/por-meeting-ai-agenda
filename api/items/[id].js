import { handler, body } from '../../lib/http.js';
import { requireSession } from '../../lib/auth.js';
import { updateRow, appendRows } from '../../lib/sheets.js';
import { loadItems, toRowObj, strip, audit, newId } from '../../lib/items.js';
import { meetingWeekFor } from '../../lib/week.js';
import { cleanAdminPatch, cleanBranchPatch, LIMITS, httpError } from '../../lib/schema.js';

// PATCH /api/items/:id  ต้องส่ง version มาด้วยเพื่อกันการเขียนทับกัน (ได้ 409 ถ้ามีคนแก้ก่อน)
// คุณเอ็ม: สถานะ ความด่วน หมวด ข้อสรุป ผู้รับผิดชอบ วันกำหนดเสร็จ และ note (โน้ตส่วนตัว)
// สาขา: แก้หัวข้อ/รายละเอียด/ต้องการให้ช่วยอะไร/หมวด/ความด่วน หรือลบ ของตัวเอง ก่อนปิดรับ
export default handler(['PATCH'], async (req) => {
  const s = requireSession(req, ['branch', 'admin']);
  const id = String(req.query.id || '');
  const b = body(req);
  const items = await loadItems();
  const item = items.find((it) => it.item_id === id);
  if (!item) throw httpError(404, 'ไม่พบหัวข้อนี้');

  let note = null;
  let patch;
  if (s.role === 'admin') {
    patch = cleanAdminPatch(b);
    if (b.note !== undefined && String(b.note).trim()) {
      note = { note_id: newId('note'), item_id: id, text: String(b.note).trim().slice(0, LIMITS.note), created_at: new Date().toISOString() };
    }
    if (item.status === 'carried' && Object.keys(patch).length) throw httpError(409, 'เรื่องนี้ยกไปสัปดาห์หน้าแล้ว แก้ที่สัปดาห์ใหม่');
  } else {
    if (item.branch_id !== s.branch_id) throw httpError(403, 'แก้ได้เฉพาะเรื่องของสาขาตัวเอง');
    if (item.status !== 'pending') throw httpError(409, 'เรื่องนี้คุยในที่ประชุมแล้ว แก้ไม่ได้');
    if (item.meeting_week < meetingWeekFor()) throw httpError(409, 'ปิดรับเรื่องของสัปดาห์นี้แล้ว');
    patch = cleanBranchPatch(b);
  }

  if (!Object.keys(patch).length && !note) throw httpError(400, 'ไม่มีอะไรเปลี่ยน');

  let updated = strip(item);
  if (Object.keys(patch).length) {
    if (Number(b.version) !== item.version) {
      throw Object.assign(httpError(409, 'มีคนแก้เรื่องนี้ไปก่อนแล้ว โหลดข้อมูลล่าสุดแล้ว ลองอีกครั้ง'), {});
    }
    updated = { ...updated, ...patch, updated_at: new Date().toISOString(), version: item.version + 1 };
    // match: ถ้าระหว่างนี้มีคนเขียนแถวนี้ไปก่อน Apps Script จะไม่เขียนทับ (ได้ 409)
    await updateRow('Items', item._row, toRowObj(updated), { item_id: item.item_id, version: String(item.version) });
    const before = Object.fromEntries(Object.keys(patch).map((k) => [k, item[k]]));
    await audit(s.role === 'admin' ? 'admin' : `branch:${s.branch_id}`, 'update', id, before, patch);
  }
  if (note) {
    await appendRows('Private_Notes', [note]);
    await audit('admin', 'note', id, null, { note_id: note.note_id });
  }
  return { ok: true, item: updated, note };
});
