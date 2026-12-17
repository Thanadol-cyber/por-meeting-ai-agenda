// ใช้สร้าง hash ของ PIN สาขา หรือรหัสคุณเอ็ม
//   npm run hash -- 1234
// แล้วนำค่าที่ได้ไปใส่ช่อง pin_hash ในชีต Branches หรือ ADMIN_PASSWORD_HASH ใน Vercel
import { hashSecret } from '../lib/auth.js';

const secret = process.argv[2];
if (!secret) {
  console.error('ใช้: npm run hash -- <PIN หรือรหัสผ่าน>');
  process.exit(1);
}
console.log(hashSecret(secret));
