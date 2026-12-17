import { handler, body } from '../../lib/http.js';
import { requireSession } from '../../lib/auth.js';
import { appendRows, readTable } from '../../lib/sheets.js';
import { loadItems, loadBranches, carryOver, sortAgenda, agendaSummary, toRowObj, newId, strip, weekStats, audit, resetConfirmText } from '../../lib/items.js';
import { meetingWeekFor, currentMeetingWeek, cutoffFor, isValidWeek } from '../../lib/week.js';
import { cleanCards, httpError } from '../../lib/schema.js';

// GET  /api/items?week=YYYY-MM-DD  สาขาเห็นของตัวเอง คุณเอ็มเห็นทุกสาขา
// POST /api/items {cards:[...]}     สาขาบันทึกเรื่องที่กรอกเอง (หมวด หัวข้อ รายละเอียด ต้องการให้ช่วยอะไร ความด่วน)
//                                   server ใส่ meeting_week เอง
export default handler(['GET', 'POST'], async (req) => {
  const s = requireSession(req, ['branch', 'admin']);
  const now = new Date();

  if (req.method === 'POST') {
    if (s.role !== 'branch') throw httpError(403, 'เฉพาะสาขาส่งเรื่องได้');
    const cards = cleanCards(body(req).cards);
    if (!cards.length) throw httpError(400, 'ไม่มีเรื่องให้ส่ง');
    const week = meetingWeekFor(now);
    const iso = now.toISOString();
    const items = cards.map((c) => ({
      item_id: newId('itm'), branch_id: s.branch_id, meeting_week: week, ...c,
      status: 'pending', owner: '', due_date: '', decision: '', carried_from: '',
      created_at: iso, updated_at: iso, version: 1,
    }));
    await appendRows('Items', items.map(toRowObj));
    await audit(`branch:${s.branch_id}`, 'create', items.map((i) => i.item_id).join(','), null, { count: items.length, week });
    return { ok: true, week, cutoff: cutoffFor(week).toISOString(), items };
  }

  const all = await loadItems();
  if (s.role === 'branch') {
    const week = isValidWeek(req.query.week) ? req.query.week : meetingWeekFor(now);
    const mine = all.filter((it) => it.branch_id === s.branch_id);
    return {
      week,
      cutoff: cutoffFor(week).toISOString(),
      can_edit: now < cutoffFor(week),
      items: sortAgenda(mine.filter((it) => it.meeting_week === week && it.status !== 'cut' && !it.carried_from)).map(strip),
      carry_over: carryOver(mine, s.branch_id, week).map(strip),
    };
  }

  // คุณเอ็ม
  const week = isValidWeek(req.query.week) ? req.query.week : currentMeetingWeek(now);
  const [branches, notes, meetings] = await Promise.all([loadBranches(), readTable('Private_Notes'), readTable('Meetings')]);
  const agenda = all.filter((it) => it.meeting_week === week || (it.meeting_week < week && it.status === 'pending'));
  const ids = new Set(agenda.map((it) => it.item_id));
  const meeting = meetings.find((m) => m.meeting_week === week);
  return {
    week,
    cutoff: cutoffFor(week).toISOString(),
    branches: branches.map((b) => ({ branch_id: b.branch_id, name: b.name })),
    items: sortAgenda(agenda).map(strip),
    summary: agendaSummary(agenda, branches),
    notes: notes.filter((n) => ids.has(n.item_id)).map(({ _row, ...n }) => n),
    meeting: meeting ? { status: meeting.status, started_at: meeting.started_at, closed_at: meeting.closed_at, summary_sent_at: meeting.summary_sent_at } : { status: 'not_started' },
    stats: weekStats(all, week),
    reset_confirm: resetConfirmText(week),
  };
});
