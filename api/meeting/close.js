import { handler, body } from '../../lib/http.js';
import { requireSession } from '../../lib/auth.js';
import { readTable, appendRows, updateRow, updateRows } from '../../lib/sheets.js';
import { currentMeetingWeek, isValidWeek } from '../../lib/week.js';
import { loadItems, loadBranches, planClose, summaryText, weekStats, audit } from '../../lib/items.js';
import { httpError } from '../../lib/schema.js';

// POST /api/meeting/close {week, confirm:true}
// ปิดประชุม: เรื่องที่ยังรอคุยยกไปเสาร์หน้าอัตโนมัติ (สร้างสำเนาใหม่ ใส่ carried_from) แล้วคืนข้อความสรุป
export default handler(['POST'], async (req) => {
  requireSession(req, 'admin');
  const b = body(req);
  if (b.confirm !== true) throw httpError(400, 'กรุณากดยืนยันก่อนปิดประชุม');
  const week = isValidWeek(b.week) ? b.week : currentMeetingWeek();
  const meetings = await readTable('Meetings');
  const row = meetings.find((m) => m.meeting_week === week);
  const now = new Date().toISOString();

  let carried = 0;
  if (row?.status !== 'closed') {
    const items = await loadItems();
    const plan = planClose(items, week, now);
    await updateRows('Items', plan.updates);
    await appendRows('Items', plan.appends);
    carried = plan.appends.length;
    const m = { meeting_week: week, status: 'closed', started_at: row?.started_at || now, closed_at: now, summary_sent_at: row?.summary_sent_at || '' };
    if (row) await updateRow('Meetings', row._row, m); else await appendRows('Meetings', [m]);
    await audit('admin', 'meeting_close', '', null, { week, carried });
  }
  const [items, branches] = await Promise.all([loadItems(), loadBranches()]);
  return { ok: true, week, already_closed: row?.status === 'closed', carried, stats: weekStats(items, week), summary: summaryText(items, week, branches) };
});
