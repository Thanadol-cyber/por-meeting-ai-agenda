// รายชื่อชีตและคอลัมน์ใน Google Sheets + ค่าที่อนุญาต

export const SHEETS = {
  Branches: ['branch_id', 'name', 'pin_hash', 'line_user_id', 'active'],
  Items: ['item_id', 'branch_id', 'meeting_week', 'category', 'urgency', 'title', 'detail', 'image_urls', 'status', 'owner', 'due_date', 'decision', 'carried_from', 'created_at', 'updated_at', 'version', 'help_needed'],
  Meetings: ['meeting_week', 'status', 'started_at', 'closed_at', 'summary_sent_at'],
  Private_Notes: ['note_id', 'item_id', 'text', 'created_at'],
  Login_Attempts: ['key', 'failed_count', 'first_failed_at', 'locked_until'],
  Audit_Log: ['at', 'actor', 'action', 'item_id', 'before', 'after'],
};

export const CATEGORIES = ['done_work', 'issue', 'decision'];
export const CATEGORY_LABELS = { done_work: 'ทำไปแล้ว', issue: 'ปัญหา/เรื่องค้าง', decision: 'ช่วยตัดสินใจ' };
// ความด่วน: urgent = ด่วนมาก, soon = ด่วน, normal = ไม่ด่วน (ข้อมูลเดิมมีแค่ urgent/normal ยังใช้ได้)
export const URGENCIES = ['urgent', 'soon', 'normal'];
export const URGENCY_LABELS = { urgent: 'ด่วนมาก', soon: 'ด่วน', normal: 'ไม่ด่วน' };
export const URGENCY_RANK = { urgent: 0, soon: 1, normal: 2 };
export const STATUSES = ['pending', 'done', 'cut', 'carried'];

export const LIMITS = { title: 120, detail: 2000, help: 1000, decision: 1000, owner: 80, note: 1000, images: 5, text: 6000 };

const MAX_IMAGE_URL = 500;

function str(v, max) {
  if (v === undefined || v === null) return '';
  return String(v).replace(/\s+$/g, '').slice(0, max);
}

function cleanImages(list) {
  return Array.isArray(list)
    ? list.filter((u) => typeof u === 'string' && /^https:\/\//.test(u) && u.length <= MAX_IMAGE_URL).slice(0, LIMITS.images)
    : [];
}

/** ตรวจเรื่องที่ผู้จัดการกรอกเอง ต้องมีหมวด หัวข้อ รายละเอียด ต้องการให้ช่วยอะไร และความด่วน
 *  ผิดตรงไหนโยน 400 พร้อมบอกว่าเรื่องที่เท่าไร ช่องไหน */
export function cleanCard(c, index = 0) {
  const where = `เรื่องที่ ${index + 1}`;
  if (!c || typeof c !== 'object') throw httpError(400, `${where}: ข้อมูลไม่ถูกต้อง`);
  if (!CATEGORIES.includes(c.category)) throw httpError(400, `${where}: เลือกหมวด`);
  const title = str(c.title, LIMITS.title).trim();
  if (!title) throw httpError(400, `${where}: ใส่หัวข้อ`);
  const detail = str(c.detail, LIMITS.detail).trim();
  if (!detail) throw httpError(400, `${where}: ใส่รายละเอียด`);
  const help_needed = str(c.help_needed, LIMITS.help).trim();
  if (!help_needed) throw httpError(400, `${where}: บอกว่าต้องการให้ช่วยอะไร`);
  if (!URGENCIES.includes(c.urgency)) throw httpError(400, `${where}: เลือกว่าด่วนแค่ไหน`);
  return { category: c.category, urgency: c.urgency, title, detail, help_needed, image_urls: cleanImages(c.image_urls) };
}

export function cleanCards(list) {
  if (!Array.isArray(list)) return [];
  if (list.length > 20) throw httpError(400, 'ส่งได้ครั้งละไม่เกิน 20 เรื่อง');
  return list.map((c, i) => cleanCard(c, i));
}

/** ฟิลด์ที่คุณเอ็มแก้ได้ */
export function cleanAdminPatch(body) {
  const out = {};
  if (body.status !== undefined) {
    if (!['pending', 'done', 'cut'].includes(body.status)) throw httpError(400, 'สถานะไม่ถูกต้อง');
    out.status = body.status;
  }
  if (body.urgency !== undefined) {
    if (!URGENCIES.includes(body.urgency)) throw httpError(400, 'ความด่วนไม่ถูกต้อง');
    out.urgency = body.urgency;
  }
  if (body.category !== undefined) {
    if (!CATEGORIES.includes(body.category)) throw httpError(400, 'หมวดไม่ถูกต้อง');
    out.category = body.category;
  }
  if (body.title !== undefined) {
    const t = str(body.title, LIMITS.title).trim();
    if (!t) throw httpError(400, 'หัวข้อว่างไม่ได้');
    out.title = t;
  }
  if (body.detail !== undefined) out.detail = str(body.detail, LIMITS.detail);
  if (body.help_needed !== undefined) out.help_needed = str(body.help_needed, LIMITS.help);
  if (body.decision !== undefined) out.decision = str(body.decision, LIMITS.decision);
  if (body.owner !== undefined) out.owner = str(body.owner, LIMITS.owner);
  if (body.due_date !== undefined) {
    if (body.due_date && !/^\d{4}-\d{2}-\d{2}$/.test(body.due_date)) throw httpError(400, 'วันที่ไม่ถูกต้อง');
    out.due_date = body.due_date || '';
  }
  return out;
}

/** ฟิลด์ที่สาขาแก้ได้ (เฉพาะเรื่องของตัวเอง ก่อนปิดรับ) */
export function cleanBranchPatch(body) {
  const out = {};
  if (body.title !== undefined) {
    const t = str(body.title, LIMITS.title).trim();
    if (!t) throw httpError(400, 'หัวข้อว่างไม่ได้');
    out.title = t;
  }
  if (body.detail !== undefined) {
    const d = str(body.detail, LIMITS.detail).trim();
    if (!d) throw httpError(400, 'รายละเอียดว่างไม่ได้');
    out.detail = d;
  }
  if (body.help_needed !== undefined) {
    const t = str(body.help_needed, LIMITS.help).trim();
    if (!t) throw httpError(400, 'บอกว่าต้องการให้ช่วยอะไร');
    out.help_needed = t;
  }
  if (body.category !== undefined) {
    if (!CATEGORIES.includes(body.category)) throw httpError(400, 'หมวดไม่ถูกต้อง');
    out.category = body.category;
  }
  if (body.urgency !== undefined) {
    if (!URGENCIES.includes(body.urgency)) throw httpError(400, 'ความด่วนไม่ถูกต้อง');
    out.urgency = body.urgency;
  }
  if (body.status !== undefined) {
    if (body.status !== 'cut') throw httpError(400, 'สาขาลบเรื่องได้อย่างเดียว');
    out.status = 'cut';
  }
  return out;
}

export function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}
