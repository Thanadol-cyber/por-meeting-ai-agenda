import { handler } from '../lib/http.js';
import { loadBranches } from '../lib/items.js';

// รายชื่อสาขาสำหรับหน้าเข้าสู่ระบบ (ไม่มี PIN หรือ hash)
export default handler(['GET'], async () => {
  const branches = await loadBranches();
  return { branches: branches.map((b) => ({ branch_id: b.branch_id, name: b.name })) };
});
