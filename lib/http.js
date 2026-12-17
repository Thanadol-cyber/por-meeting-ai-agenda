// ตัวช่วยสำหรับ Vercel Functions
import { httpError } from './schema.js';

export function handler(methods, fn) {
  return async (req, res) => {
    try {
      if (!methods.includes(req.method)) throw httpError(405, 'Method not allowed');
      if (req.method !== 'GET') sameOriginGuard(req);
      const out = await fn(req, res);
      if (!res.headersSent) res.status(200).json(out ?? { ok: true });
    } catch (e) {
      const status = e.status || 500;
      if (status >= 500) console.error(e);
      if (!res.headersSent) res.status(status).json({ error: status >= 500 && !e.status ? 'ระบบขัดข้อง ลองใหม่อีกครั้ง' : e.message });
    }
  };
}

/** กัน CSRF: request ที่เปลี่ยนข้อมูลต้องมาจากเว็บเดียวกัน */
function sameOriginGuard(req) {
  const origin = req.headers.origin;
  if (!origin) return; // fetch จาก same-origin บางเบราว์เซอร์ไม่ส่ง origin, Vercel Cron ใช้ GET
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  try {
    if (new URL(origin).host !== host) throw httpError(403, 'ไม่อนุญาต');
  } catch (e) {
    if (e.status) throw e;
    throw httpError(403, 'ไม่อนุญาต');
  }
}

export function body(req) {
  const b = req.body;
  if (!b) return {};
  if (typeof b === 'string') {
    try { return JSON.parse(b); } catch { throw httpError(400, 'ข้อมูลไม่ถูกต้อง'); }
  }
  return b;
}
