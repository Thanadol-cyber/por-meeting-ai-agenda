import { handler } from '../lib/http.js';
import { getSession } from '../lib/auth.js';
import { weekInfo } from '../lib/week.js';

export default handler(['GET'], async (req) => {
  const s = getSession(req);
  return {
    session: s ? { role: s.role, branch_id: s.branch_id || null, branch_name: s.branch_name || null, exp: s.exp } : null,
    week: weekInfo(),
  };
});
