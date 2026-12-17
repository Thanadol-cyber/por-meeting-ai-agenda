import { handler, body } from '../../lib/http.js';
import { requireSession } from '../../lib/auth.js';
import { readTable, appendRows, updateRow } from '../../lib/sheets.js';
import { currentMeetingWeek, isValidWeek } from '../../lib/week.js';
import { audit } from '../../lib/items.js';

// POST /api/meeting {action:'start', week}  คุณเอ็มกดเริ่มประชุม
export default handler(['POST'], async (req) => {
  requireSession(req, 'admin');
  const b = body(req);
  const week = isValidWeek(b.week) ? b.week : currentMeetingWeek();
  const rows = await readTable('Meetings');
  const row = rows.find((m) => m.meeting_week === week);
  const now = new Date().toISOString();
  if (!row) {
    await appendRows('Meetings', [{ meeting_week: week, status: 'in_progress', started_at: now, closed_at: '', summary_sent_at: '' }]);
  } else if (row.status !== 'closed') {
    await updateRow('Meetings', row._row, { ...row, status: 'in_progress', started_at: row.started_at || now });
  }
  await audit('admin', 'meeting_start', '', null, { week });
  return { ok: true, week, status: row?.status === 'closed' ? 'closed' : 'in_progress' };
});
