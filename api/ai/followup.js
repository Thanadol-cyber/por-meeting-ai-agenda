import { handler, body } from '../../lib/http.js';
import { requireSession } from '../../lib/auth.js';
import { followup } from '../../lib/gemini.js';
import { todayBkk, meetingWeekFor } from '../../lib/week.js';
import { cleanCards, httpError } from '../../lib/schema.js';

export default handler(['POST'], async (req) => {
  const s = requireSession(req, 'branch');
  const b = body(req);
  const cards = cleanCards(b.cards);
  if (!cards.length) throw httpError(400, 'ไม่มีการ์ดให้ปรับ');
  const answers = (Array.isArray(b.answers) ? b.answers : [])
    .filter((a) => a && String(a.answer || '').trim())
    .slice(0, 5)
    .map((a) => ({ question: String(a.question || '').slice(0, 300), answer: String(a.answer).slice(0, 1000), card_index: a.card_index ?? null }));
  if (!answers.length) throw httpError(400, 'พิมพ์คำตอบก่อน');
  const now = new Date();
  return followup({ cards, answers, today: todayBkk(now), week: meetingWeekFor(now), branchName: s.branch_name });
});
