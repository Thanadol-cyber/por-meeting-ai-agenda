// สร้างแท็บและหัวคอลัมน์ใน Google Sheet ผ่าน Apps Script (ไม่ลบข้อมูลเดิม)
//   APPS_SCRIPT_URL=... SHARED_SECRET=... npm run setup-sheet
// หรือเปิด Apps Script แล้วกด Run ฟังก์ชัน setup ก็ได้ผลเหมือนกัน
import { ensureSheets } from '../lib/sheets.js';

const created = await ensureSheets();
console.log(created.length ? `สร้างแท็บใหม่: ${created.join(', ')}` : 'มีครบทุกแท็บแล้ว');
console.log('หัวคอลัมน์ครบแล้ว');
