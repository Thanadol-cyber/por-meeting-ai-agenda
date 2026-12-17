// ส่งข้อความเข้า LINE ผ่าน Messaging API (push message)
import { httpError } from './schema.js';

export function lineConfigured() {
  return Boolean(process.env.LINE_CHANNEL_ACCESS_TOKEN && process.env.LINE_GROUP_ID);
}

export async function pushLine(text, to = process.env.LINE_GROUP_ID) {
  const token = process.env.LINE_CHANNEL_ACCESS_TOKEN;
  if (!token || !to) throw httpError(500, 'ยังไม่ได้ตั้งค่า LINE_CHANNEL_ACCESS_TOKEN หรือ LINE_GROUP_ID');
  if (token === 'mock') { console.log('[LINE mock]', to, text); return; }
  const res = await fetch('https://api.line.me/v2/bot/message/push', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ to, messages: [{ type: 'text', text: text.slice(0, 4900) }] }),
  });
  if (!res.ok) {
    console.error('LINE error', res.status, (await res.text()).slice(0, 300));
    throw httpError(502, 'ส่งข้อความเข้า LINE ไม่สำเร็จ');
  }
}
