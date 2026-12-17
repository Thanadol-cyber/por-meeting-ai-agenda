import { handler } from '../../lib/http.js';
import { loadItems, loadBranches } from '../../lib/items.js';
import { meetingWeekFor, thaiShortDate } from '../../lib/week.js';
import { pushLine, lineConfigured } from '../../lib/line.js';
import { httpError } from '../../lib/schema.js';

// Vercel Cron ศุกร์ 15:00 เวลาไทย (vercel.json: "0 8 * * 5" เพราะ cron ใช้ UTC)
// เตือนสาขาที่ยังไม่ส่งเรื่องเข้าประชุมเสาร์นี้
export default handler(['GET'], async (req) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.authorization !== `Bearer ${secret}`) throw httpError(401, 'unauthorized');
  if (!lineConfigured()) return { ok: true, skipped: 'LINE not configured' };
  const week = meetingWeekFor();
  const [items, branches] = await Promise.all([loadItems(), loadBranches()]);
  const sent = new Set(items.filter((it) => it.meeting_week === week && !it.carried_from).map((it) => it.branch_id));
  const missing = branches.filter((b) => !sent.has(b.branch_id));
  if (!missing.length) return { ok: true, missing: [] };
  const text = `เตือน: ยังไม่ได้ส่งเรื่องเข้าประชุมเสาร์ ${thaiShortDate(week)}\n${missing.map((b) => `- ${b.name}`).join('\n')}\nปิดรับวันนี้ 18:00`;
  await pushLine(text);
  for (const b of missing) {
    if (b.line_user_id) {
      try { await pushLine(`สาขา ${b.name} ยังไม่ได้ส่งเรื่องเข้าประชุมเสาร์ ${thaiShortDate(week)} ปิดรับวันนี้ 18:00`, b.line_user_id); } catch (e) { console.error(e.message); }
    }
  }
  return { ok: true, missing: missing.map((b) => b.branch_id) };
});
