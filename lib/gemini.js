// เรียก Gemini จากฝั่ง server เท่านั้น คีย์อยู่ใน GEMINI_API_KEY
import { cleanCards, CATEGORY_LABELS, LIMITS, httpError } from './schema.js';
import { thaiLongDate } from './week.js';

const CARD_SCHEMA = {
  type: 'OBJECT',
  properties: {
    cards: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          category: { type: 'STRING', enum: ['done_work', 'issue', 'decision'] },
          urgency: { type: 'STRING', enum: ['normal', 'urgent'] },
          title: { type: 'STRING' },
          detail: { type: 'STRING' },
          image_indexes: { type: 'ARRAY', items: { type: 'INTEGER' } },
        },
        required: ['category', 'urgency', 'title', 'detail'],
      },
    },
    questions: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: { card_index: { type: 'INTEGER' }, question: { type: 'STRING' } },
        required: ['card_index', 'question'],
      },
    },
  },
  required: ['cards', 'questions'],
};

function rules(today, week, branchName) {
  return [
    'คุณคือผู้ช่วยจัดวาระประชุมประจำสัปดาห์ของร้านอาหาร (Mendori Ramen และ Salmon\'s Day) ตอบเป็นภาษาไทยเท่านั้น',
    `วันนี้คือ ${thaiLongDate(today)} ตามเวลาประเทศไทย ใช้วันนี้ตัดสินว่าเหตุการณ์ใดผ่านไปแล้วหรือยังมาไม่ถึง`,
    `เรื่องเหล่านี้จะเข้าประชุม ${thaiLongDate(week)}`,
    `สาขาที่ส่ง: ${branchName}`,
    'แยกข้อความของผู้จัดการออกเป็นเรื่องย่อย หนึ่งการ์ดต่อหนึ่งเรื่อง และจัดหมวด:',
    `- done_work = ${CATEGORY_LABELS.done_work} (ผลงาน ข่าวดี เรื่องที่จบแล้ว แจ้งให้ทราบ)`,
    `- issue = ${CATEGORY_LABELS.issue} (ปัญหา ของเสีย คนขาด เรื่องที่ยังไม่จบ)`,
    `- decision = ${CATEGORY_LABELS.decision} (ขออนุมัติ ขอซื้อ ขอเลือกทางเลือก)`,
    'urgency = urgent เฉพาะเรื่องที่กระทบลูกค้า ความปลอดภัย อาหาร หรือเงินก้อนใหญ่ทันที นอกนั้น normal',
    'title สั้น ไม่เกิน 60 ตัวอักษร ใช้คำของผู้จัดการเอง เก็บตัวเลข จำนวนเงิน และคำในวงเล็บเหลี่ยม เช่น [TEST] ไว้ตามเดิม',
    'detail สรุปรายละเอียดที่ผู้จัดการให้มาเป็นข้อความธรรมดา ห้ามแต่งข้อมูลที่ไม่มีในข้อความหรือรูป ห้ามใช้ markdown',
    'image_indexes = ลำดับรูป (เริ่ม 0) ที่เกี่ยวกับการ์ดนั้น',
    'questions = ถามต่อเฉพาะเรื่องที่ข้อมูลไม่พอให้ที่ประชุมตัดสินใจ ไม่เกิน 3 ข้อ ถ้าข้อมูลพอให้ส่ง [] ',
  ].join('\n');
}

async function imageParts(urls) {
  const parts = [];
  for (const url of urls.slice(0, LIMITS.images)) {
    try {
      const r = await fetch(url);
      if (!r.ok) continue;
      const type = r.headers.get('content-type') || 'image/jpeg';
      if (!type.startsWith('image/')) continue;
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length > 5 * 1024 * 1024) continue;
      parts.push({ inlineData: { mimeType: type, data: buf.toString('base64') } });
    } catch (e) {
      console.error('image fetch failed', e.message);
    }
  }
  return parts;
}

export async function callGemini(systemText, userParts) {
  if (process.env.GEMINI_API_KEY === 'mock') return mockResponse(userParts);
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw httpError(500, 'ยังไม่ได้ตั้งค่า GEMINI_API_KEY');
  const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemText }] },
      contents: [{ role: 'user', parts: userParts }],
      generationConfig: { responseMimeType: 'application/json', responseSchema: CARD_SCHEMA, temperature: 0.2 },
    }),
  });
  if (!res.ok) {
    console.error('Gemini error', res.status, (await res.text()).slice(0, 500));
    throw httpError(502, res.status === 429 ? 'AI ใช้งานเกินโควตาชั่วคราว ลองใหม่อีกสักครู่' : 'AI ตอบไม่สำเร็จ ลองใหม่อีกครั้ง');
  }
  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
  try {
    return JSON.parse(text);
  } catch {
    throw httpError(502, 'AI ตอบกลับในรูปแบบที่อ่านไม่ได้ ลองใหม่อีกครั้ง');
  }
}

function normalize(out, imageUrls) {
  const rawCards = Array.isArray(out?.cards) ? out.cards : [];
  const cards = cleanCards(rawCards.map((c) => ({
    ...c,
    image_urls: Array.isArray(c.image_indexes) ? c.image_indexes.map((i) => imageUrls[i]).filter(Boolean) : c.image_urls,
  })));
  // รูปที่ AI ไม่ได้ผูกกับการ์ดไหน ให้ติดไปกับการ์ดแรก จะได้ไม่หาย
  const used = new Set(cards.flatMap((c) => c.image_urls));
  const left = imageUrls.filter((u) => !used.has(u));
  if (left.length && cards[0]) cards[0].image_urls = [...cards[0].image_urls, ...left].slice(0, LIMITS.images);
  const questions = (Array.isArray(out?.questions) ? out.questions : [])
    .filter((q) => q && typeof q.question === 'string' && q.question.trim())
    .slice(0, 3)
    .map((q) => ({ card_index: Number.isInteger(q.card_index) && q.card_index >= 0 && q.card_index < cards.length ? q.card_index : null, question: q.question.trim().slice(0, 300) }));
  return { cards, questions };
}

export async function organize({ text, imageUrls, today, week, branchName }) {
  const parts = [{ text: `ข้อความจากผู้จัดการ:\n${text || '(ไม่มีข้อความ ดูจากรูป)'}` }, ...(await imageParts(imageUrls))];
  const out = await callGemini(rules(today, week, branchName), parts);
  return normalize(out, imageUrls);
}

export async function followup({ cards, answers, today, week, branchName }) {
  const imageUrls = [...new Set(cards.flatMap((c) => c.image_urls || []))];
  const payload = {
    cards: cards.map((c) => ({ ...c, image_indexes: (c.image_urls || []).map((u) => imageUrls.indexOf(u)), image_urls: undefined })),
    answers,
  };
  const text = [
    'นี่คือการ์ดเดิมและคำตอบของผู้จัดการต่อคำถามของคุณ ปรับการ์ดให้รวมข้อมูลใหม่',
    'คงจำนวนและลำดับการ์ดเดิมไว้ ยกเว้นคำตอบบอกชัดว่าเป็นเรื่องใหม่ ถามต่อได้อีกเฉพาะที่ยังไม่พอจริงๆ',
    JSON.stringify(payload),
  ].join('\n');
  const out = await callGemini(rules(today, week, branchName), [{ text }]);
  return normalize(out, imageUrls);
}

// ใช้ตอนพัฒนาบนเครื่องโดยไม่เรียก Gemini จริง (GEMINI_API_KEY=mock)
function mockResponse(parts) {
  const text = parts.map((p) => p.text || '').join('\n');
  if (text.includes('"answers"')) {
    const payload = JSON.parse(text.slice(text.indexOf('{')));
    const byCard = new Map();
    for (const a of payload.answers) byCard.set(a.card_index ?? 0, [...(byCard.get(a.card_index ?? 0) || []), a.answer]);
    return { cards: payload.cards.map((c, i) => ({ ...c, detail: byCard.has(i) ? `${c.detail} (อัปเดต: ${byCard.get(i).join(', ')})`.trim() : c.detail, image_indexes: c.image_indexes })), questions: [] };
  }
  const body = text.replace(/^ข้อความจากผู้จัดการ:\n/, '');
  const pieces = body.split(/\n+|(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
  return {
    cards: pieces.map((p, i) => ({ category: /ขอ|อนุมัติ|ซื้อ/.test(p) ? 'decision' : /เสีย|รั่ว|ขาด|ปัญหา|เตือน/.test(p) ? 'issue' : 'done_work', urgency: /ด่วน|เตือน/.test(p) ? 'urgent' : 'normal', title: p.slice(0, 60), detail: p, image_indexes: i === 0 ? [0, 1, 2, 3, 4] : [] })),
    questions: pieces.length ? [{ card_index: 0, question: 'เรื่องนี้เรียกช่างหรือแจ้งใครแล้วหรือยัง' }] : [],
  };
}
