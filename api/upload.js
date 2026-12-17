import crypto from 'node:crypto';
import { put } from '@vercel/blob';
import { handler, body } from '../lib/http.js';
import { requireSession } from '../lib/auth.js';
import { httpError } from '../lib/schema.js';

// รับรูปทีละรูป (หน้าเว็บย่อรูปเหลือ ~1600px ก่อนส่ง) แล้วเก็บใน Vercel Blob ชื่อไฟล์สุ่ม
// ใน Sheet เก็บแค่ URL
const MAX_BYTES = 3.5 * 1024 * 1024;
const TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

export default handler(['POST'], async (req) => {
  const s = requireSession(req, 'branch');
  const b = body(req);
  const ext = TYPES[b.type];
  if (!ext) throw httpError(400, 'รองรับเฉพาะรูป JPG PNG หรือ WEBP');
  const buf = Buffer.from(String(b.data || ''), 'base64');
  if (!buf.length) throw httpError(400, 'ไม่พบไฟล์รูป');
  if (buf.length > MAX_BYTES) throw httpError(413, 'รูปใหญ่เกินไป');
  if (process.env.BLOB_READ_WRITE_TOKEN === 'mock') {
    return { url: `https://example.invalid/mock/${crypto.randomBytes(8).toString('hex')}.${ext}` };
  }
  const name = `agenda/${s.branch_id}/${crypto.randomBytes(12).toString('hex')}.${ext}`;
  const blob = await put(name, buf, { access: 'public', contentType: b.type, addRandomSuffix: true });
  return { url: blob.url };
});
