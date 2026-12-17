import { handler, body } from '../lib/http.js';
import { verifySecret, setSession, checkLocked, recordFailure, recordSuccess } from '../lib/auth.js';
import { loadBranches } from '../lib/items.js';
import { httpError } from '../lib/schema.js';

// POST {kind:'branch', branch_id, pin} หรือ {kind:'admin', password}
export default handler(['POST'], async (req, res) => {
  const b = body(req);
  if (b.kind === 'admin') {
    const key = 'admin';
    const row = await checkLocked(key);
    const stored = process.env.ADMIN_PASSWORD_HASH;
    if (!stored) throw httpError(500, 'ยังไม่ได้ตั้งค่า ADMIN_PASSWORD_HASH');
    if (!verifySecret(b.password, stored)) {
      await recordFailure(key, row);
      throw httpError(401, 'รหัสผ่านไม่ถูกต้อง');
    }
    await recordSuccess(key, row);
    setSession(res, { role: 'admin' });
    return { ok: true, role: 'admin' };
  }

  const branches = await loadBranches();
  const branch = branches.find((x) => x.branch_id === b.branch_id);
  if (!branch) throw httpError(400, 'กรุณาเลือกสาขา');
  const key = `branch:${branch.branch_id}`;
  const row = await checkLocked(key);
  if (!/^\d{4,6}$/.test(String(b.pin || '')) || !verifySecret(String(b.pin), branch.pin_hash)) {
    await recordFailure(key, row);
    throw httpError(401, 'PIN ไม่ถูกต้อง');
  }
  await recordSuccess(key, row);
  setSession(res, { role: 'branch', branch_id: branch.branch_id, branch_name: branch.name });
  return { ok: true, role: 'branch', branch_id: branch.branch_id, branch_name: branch.name };
});
