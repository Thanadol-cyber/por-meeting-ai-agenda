// การคำนวณสัปดาห์ประชุม ทำที่ server เท่านั้น ใช้เวลาไทย (UTC+7, ไม่มี DST)
// meeting_week = วันเสาร์ที่ประชุม (YYYY-MM-DD)
// ปิดรับเรื่อง: ศุกร์ 18:00 ก่อนวันเสาร์นั้น ส่งหลังเวลานี้ให้ไปเสาร์ถัดไป

const BKK_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
export const CUTOFF_HOUR = 18; // ศุกร์ 18:00

/** วันที่และเวลาไทยเป็นตัวเลข (ใช้ getUTC* กับเวลาที่เลื่อนแล้ว) */
function bkkParts(date) {
  const d = new Date(date.getTime() + BKK_OFFSET_MS);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth(), day: d.getUTCDate(), dow: d.getUTCDay(), hour: d.getUTCHours(), minute: d.getUTCMinutes() };
}

function ymd(y, m, d) {
  const dt = new Date(Date.UTC(y, m, d));
  return dt.toISOString().slice(0, 10);
}

export function addDays(week, n) {
  const [y, m, d] = week.split('-').map(Number);
  return ymd(y, m - 1, d + n);
}

/** วันที่วันนี้ตามเวลาไทย YYYY-MM-DD */
export function todayBkk(now = new Date()) {
  const p = bkkParts(now);
  return ymd(p.y, p.m, p.day);
}

/** เวลาปิดรับของสัปดาห์ประชุมนั้น (Date ในรูป UTC) = ศุกร์ก่อนหน้า 18:00 เวลาไทย */
export function cutoffFor(week) {
  const [y, m, d] = week.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d - 1, CUTOFF_HOUR) - BKK_OFFSET_MS);
}

/** สัปดาห์ประชุมที่เรื่องที่ส่ง ณ เวลา now จะเข้าไป */
export function meetingWeekFor(now = new Date()) {
  const p = bkkParts(now);
  const daysToSat = (6 - p.dow + 7) % 7; // เสาร์ = 6, ถ้าวันนี้เสาร์ = 0
  let week = ymd(p.y, p.m, p.day + daysToSat);
  if (now.getTime() >= cutoffFor(week).getTime()) week = addDays(week, 7);
  return week;
}

/** สัปดาห์ประชุมที่ "กำลังประชุม" หรือเพิ่งจะประชุม: ถ้าวันนี้เป็นเสาร์ คือวันนี้ ไม่งั้นคือเสาร์ถัดไป
 *  ใช้กับหน้าคุณเอ็ม (หลังปิดรับเย็นศุกร์ ยังต้องเห็นวาระของเสาร์พรุ่งนี้) */
export function currentMeetingWeek(now = new Date()) {
  const p = bkkParts(now);
  const daysToSat = (6 - p.dow + 7) % 7;
  return ymd(p.y, p.m, p.day + daysToSat);
}

export function isValidWeek(week) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(week || '')) return false;
  const [y, m, d] = week.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCDay() === 6 && dt.toISOString().slice(0, 10) === week;
}

const TH_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const TH_DAYS = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];

/** "วันพฤหัสบดีที่ 17 ธ.ค. 2569" สำหรับใส่ใน prompt ของ AI */
export function thaiLongDate(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `วัน${TH_DAYS[dow]}ที่ ${d} ${TH_MONTHS[m - 1]} ${y + 543} (${dateStr})`;
}

export function thaiShortDate(dateStr) {
  const [, m, d] = dateStr.split('-').map(Number);
  return `${d} ${TH_MONTHS[m - 1]}`;
}

/** ข้อมูลสัปดาห์สำหรับส่งให้หน้าเว็บ */
export function weekInfo(now = new Date()) {
  const submitWeek = meetingWeekFor(now);
  return {
    today: todayBkk(now),
    submit_week: submitWeek,
    submit_cutoff: cutoffFor(submitWeek).toISOString(),
    meeting_week: currentMeetingWeek(now),
    now: now.toISOString(),
  };
}
