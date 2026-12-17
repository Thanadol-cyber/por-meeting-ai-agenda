import { handler, body } from '../../lib/http.js';
import { requireSession } from '../../lib/auth.js';
import { readTable, updateRow, appendRows } from '../../lib/sheets.js';
import { currentMeetingWeek, isValidWeek } from '../../lib/week.js';
import { loadItems, loadBranches, summaryText, audit } from '../../lib/items.js';
import { pushLine, lineConfigured } from '../../lib/line.js';
import { httpError } from '../../lib/schema.js';

// GET  ?week=  ดูข้อความก่อนส่ง
// POST {week, confirm:true}  ส่งสรุปเข้ากลุ่ม LINE (หลังคุณเอ็มกดยืนยันเท่านั้น)
export default handler(['GET', 'POST'], async (req) => {
  requireSession(req, 'admin');
  const b = req.method === 'POST' ? body(req) : req.query;
  const week = isValidWeek(b.week) ? b.week : currentMeetingWeek();
  const [items, branches, meetings] = await Promise.all([loadItems(), loadBranches(), readTable('Meetings')]);
  const text = summaryText(items, week, branches);
  const row = meetings.find((m) => m.meeting_week === week);
  if (req.method === 'GET') return { week, text, line_ready: lineConfigured(), sent_at: row?.summary_sent_at || null };

  if (b.confirm !== true) throw httpError(400, 'กรุณากดยืนยันก่อนส่ง');
  if (row?.summary_sent_at && b.resend !== true) throw httpError(409, 'ส่งสรุปสัปดาห์นี้ไปแล้ว');
  await pushLine(text);
  const now = new Date().toISOString();
  if (row) await updateRow('Meetings', row._row, { ...row, summary_sent_at: now });
  else await appendRows('Meetings', [{ meeting_week: week, status: 'closed', started_at: '', closed_at: '', summary_sent_at: now }]);
  await audit('admin', 'summary_sent', '', null, { week });
  return { ok: true, sent_at: now };
});
