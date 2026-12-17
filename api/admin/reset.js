import { handler, body } from '../../lib/http.js';
import { requireSession } from '../../lib/auth.js';
import { backupSheet, updateRows } from '../../lib/sheets.js';
import { currentMeetingWeek, isValidWeek } from '../../lib/week.js';
import { loadItems, toRowObj, strip, audit, resetConfirmText } from '../../lib/items.js';
import { httpError } from '../../lib/schema.js';

// POST {week, confirm_text}  ล้างวาระของสัปดาห์ (ตั้งสถานะเป็น "ตัดออก" ไม่ลบแถวจริง)
// ต้องพิมพ์ยืนยันให้ตรง และสำรองชีต Items เป็นแท็บใหม่ก่อนทุกครั้ง
export default handler(['POST'], async (req) => {
  requireSession(req, 'admin');
  const b = body(req);
  const week = isValidWeek(b.week) ? b.week : currentMeetingWeek();
  if (String(b.confirm_text || '').trim() !== resetConfirmText(week)) {
    throw httpError(400, `พิมพ์ "${resetConfirmText(week)}" เพื่อยืนยัน`);
  }
  const backup = await backupSheet('Items');
  const items = await loadItems();
  const now = new Date().toISOString();
  const targets = items.filter((it) => it.meeting_week === week && it.status === 'pending');
  await updateRows('Items', targets.map((it) => ({ row: it._row, match: { item_id: it.item_id, version: String(it.version) }, obj: toRowObj({ ...strip(it), status: 'cut', updated_at: now, version: it.version + 1 }) })));
  await audit('admin', 'reset_week', '', null, { week, count: targets.length, backup });
  return { ok: true, week, count: targets.length, backup };
});
