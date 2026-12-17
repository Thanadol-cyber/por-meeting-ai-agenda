import { handler, body } from '../../lib/http.js';
import { requireSession } from '../../lib/auth.js';
import { organize } from '../../lib/gemini.js';
import { todayBkk, meetingWeekFor } from '../../lib/week.js';
import { LIMITS, httpError } from '../../lib/schema.js';

export default handler(['POST'], async (req) => {
  const s = requireSession(req, 'branch');
  const b = body(req);
  const text = String(b.text || '').slice(0, LIMITS.text);
  const imageUrls = (Array.isArray(b.image_urls) ? b.image_urls : []).filter((u) => typeof u === 'string' && u.startsWith('https://')).slice(0, LIMITS.images);
  if (!text.trim() && !imageUrls.length) throw httpError(400, 'พิมพ์เล่าเรื่องหรือแนบรูปก่อน');
  const now = new Date();
  return organize({ text, imageUrls, today: todayBkk(now), week: meetingWeekFor(now), branchName: s.branch_name });
});
