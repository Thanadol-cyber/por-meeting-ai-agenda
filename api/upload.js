import { handler, body } from '../lib/http.js';
import { requireSession } from '../lib/auth.js';
import { uploadImage } from '../lib/sheets.js';
import { httpError } from '../lib/schema.js';

// รับรูปทีละรูป (หน้าเว็บย่อรูปเหลือ ~1600px ก่อนส่ง) แล้วให้ Apps Script เก็บไว้ใน Google Drive
// ใน Sheet เก็บแค่ URL ไว้เปิดดู (ระบบไม่อ่านข้อความในรูป)
const MAX_BYTES = 3.5 * 1024 * 1024;
const TYPES = ['image/jpeg', 'image/png', 'image/webp'];

export default handler(['POST'], async (req) => {
  const s = requireSession(req, 'branch');
  const b = body(req);
  if (!TYPES.includes(b.type)) throw httpError(400, 'รองรับเฉพาะรูป JPG PNG หรือ WEBP');
  const data = String(b.data || '');
  if (!data || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw httpError(400, 'ไม่พบไฟล์รูป');
  if (Math.floor((data.length * 3) / 4) > MAX_BYTES) throw httpError(413, 'รูปใหญ่เกินไป');
  return { url: await uploadImage({ type: b.type, data, branch_id: s.branch_id }) };
});
