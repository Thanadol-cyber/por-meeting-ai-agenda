// สร้างแท็บและหัวคอลัมน์ใน Google Sheet ตาม lib/schema.js (ไม่ลบข้อมูลเดิม)
//   SHEET_ID=... GOOGLE_SERVICE_ACCOUNT_EMAIL=... GOOGLE_PRIVATE_KEY="..." npm run setup-sheet
import { ensureSheets } from '../lib/sheets.js';

const missing = await ensureSheets();
console.log(missing.length ? `สร้างแท็บใหม่: ${missing.join(', ')}` : 'มีครบทุกแท็บแล้ว');
console.log('เขียนหัวคอลัมน์แถวที่ 1 เรียบร้อย');
