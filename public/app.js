// Weekly Meeting Agenda AI v2 — หน้าเว็บ (ไม่มีคีย์ รหัส หรือลิงก์ Sheet ในไฟล์นี้)
// ทุกอย่างที่เป็นความลับอยู่ใน /api ฝั่ง server

const $app = document.getElementById('app');
const $toast = document.getElementById('toast');

const CAT = { issue: 'ปัญหา/เรื่องค้าง', decision: 'ช่วยตัดสินใจ', done_work: 'ทำไปแล้ว' };
const CAT_ORDER = ['issue', 'decision', 'done_work'];
const STATUS = { pending: 'รอคุย', done: 'จบแล้ว', cut: 'ตัดออก', carried: 'ยกไปแล้ว' };
const MAX_IMAGES = 5;
const TH_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const TH_DAYS_SHORT = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];

const state = { session: null, week: null, branches: [], data: null };

// ---------------------------------------------------------------- helpers
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v === null || v === undefined) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid === null || kid === undefined || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

function fill(el, ...kids) {
  el.replaceChildren(...kids.flat(Infinity)
    .filter((k) => k !== null && k !== undefined && k !== false)
    .map((k) => (k instanceof Node ? k : document.createTextNode(String(k)))));
}

function mount(...nodes) {
  fill($app, ...nodes);
  window.scrollTo(0, 0);
}

async function api(path, opts = {}) {
  const init = { method: opts.method || 'GET', headers: {}, credentials: 'same-origin' };
  if (opts.body !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(opts.body); }
  const res = await fetch(path, init);
  let data = {};
  try { data = await res.json(); } catch { /* empty */ }
  if (res.status === 401 && !opts.allow401) { state.session = null; go('#/login'); throw new Error(data.error || 'กรุณาเข้าสู่ระบบใหม่'); }
  if (!res.ok) { const e = new Error(data.error || 'ระบบขัดข้อง ลองใหม่อีกครั้ง'); e.status = res.status; throw e; }
  return data;
}

let toastTimer;
function toast(msg, undo) {
  clearTimeout(toastTimer);
  fill($toast, h('span', {}, msg), undo ? h('button', { type: 'button', onclick: () => { $toast.hidden = true; undo(); } }, 'เลิกทำ') : null);
  $toast.hidden = false;
  toastTimer = setTimeout(() => { $toast.hidden = true; }, undo ? 7000 : 3500);
}

function go(hash) {
  if (location.hash === hash) route(); else location.hash = hash;
}

function thDate(ymd, withDay = false) {
  if (!ymd) return '';
  const [y, m, d] = ymd.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `${withDay ? `${TH_DAYS_SHORT[dow]} ` : ''}${d} ${TH_MONTHS[m - 1]}`;
}

function addDays(ymd, n) {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

function bkkTime(iso) {
  const d = new Date(new Date(iso).getTime() + 7 * 3600_000);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}

function timeLeft(iso) {
  const ms = new Date(iso) - Date.now();
  if (ms <= 0) return 'ปิดรับแล้ว';
  const hrs = Math.floor(ms / 3600_000);
  if (hrs >= 24) return `อีก ${Math.floor(hrs / 24)} วัน`;
  if (hrs >= 1) return `อีก ${hrs} ชม.`;
  return `อีก ${Math.max(1, Math.floor(ms / 60000))} นาที`;
}

/** แสดงข้อความที่อาจมี markdown (### ** - 1.) เป็น HTML ที่ปลอดภัย ไม่ใช้ innerHTML */
function rich(text) {
  const wrap = h('div', { class: 'rich' });
  if (!text) return wrap;
  const inline = (line) => {
    const out = [];
    const re = /\*\*(.+?)\*\*|__(.+?)__/g;
    let last = 0; let m;
    while ((m = re.exec(line))) {
      if (m.index > last) out.push(line.slice(last, m.index));
      out.push(h('strong', {}, m[1] || m[2]));
      last = re.lastIndex;
    }
    if (last < line.length) out.push(line.slice(last));
    return out.map((x) => (typeof x === 'string' ? x.replace(/(^|\s)[*_](\S[^*_]*?)[*_](?=\s|$)/g, '$1$2') : x));
  };
  let list = null;
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trimEnd();
    if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) { list = null; continue; }
    const head = line.match(/^\s*#{1,6}\s+(.*)$/);
    const bullet = line.match(/^\s*[-*•]\s+(.*)$/);
    const num = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (head) { list = null; wrap.append(h('h4', {}, inline(head[1]))); continue; }
    if (bullet || num) {
      const tag = bullet ? 'ul' : 'ol';
      if (!list || list.tagName.toLowerCase() !== tag) { list = h(tag); wrap.append(list); }
      list.append(h('li', {}, inline((bullet || num)[1])));
      continue;
    }
    list = null;
    if (line.trim()) wrap.append(h('p', {}, inline(line)));
  }
  return wrap;
}

function busy(btn, on, label) {
  if (!btn) return;
  if (on) { btn.dataset.label = btn.textContent; btn.textContent = label || 'กำลังทำ…'; btn.disabled = true; }
  else { btn.textContent = btn.dataset.label || btn.textContent; btn.disabled = false; }
}

function errorBox() { return h('p', { class: 'err', role: 'alert', hidden: true }); }
function showError(box, e) { box.textContent = e.message || String(e); box.hidden = false; box.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }

function catBadge(it) {
  return [
    it.urgency === 'urgent' ? h('span', { class: 'badge urgent' }, 'ด่วน') : null,
    it.status !== 'pending' ? h('span', { class: `badge ${it.status}` }, STATUS[it.status]) : null,
    it.carried_from ? h('span', { class: 'badge carried' }, 'ยกมา') : null,
  ];
}

function images(urls) {
  if (!urls || !urls.length) return null;
  return h('div', { class: 'row imgs' }, urls.map((u) => h('a', { href: u, target: '_blank', rel: 'noopener' }, h('img', { src: u, alt: 'รูปที่แนบ', loading: 'lazy' }))));
}

// ---------------------------------------------------------------- draft (บันทึกร่างในเครื่อง)
const draftKey = () => `agenda.draft.${state.session?.branch_id}`;
function loadDraft() {
  try { return JSON.parse(localStorage.getItem(draftKey())) || { text: '', images: [], cards: null, questions: [] }; } catch { return { text: '', images: [], cards: null, questions: [] }; }
}
function saveDraft(d) {
  d.savedAt = new Date().toISOString();
  localStorage.setItem(draftKey(), JSON.stringify(d));
  return d;
}
function clearDraft() { localStorage.removeItem(draftKey()); }

// ---------------------------------------------------------------- image upload
async function compress(file) {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.82));
  const buf = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function uploadImage(file) {
  if (!file.type.startsWith('image/')) throw new Error('แนบได้เฉพาะรูปภาพ');
  if (file.size > 20 * 1024 * 1024) throw new Error('รูปใหญ่เกิน 20 MB');
  const data = await compress(file);
  const out = await api('/api/upload', { method: 'POST', body: { type: 'image/jpeg', data } });
  return out.url;
}

// ---------------------------------------------------------------- login
async function viewLogin() {
  if (!state.branches.length) {
    try { state.branches = (await api('/api/branches')).branches; } catch (e) { state.branches = []; }
  }
  const err = errorBox();
  const last = localStorage.getItem('agenda.lastBranch') || '';
  const select = h('select', { id: 'branch', required: true },
    h('option', { value: '' }, 'เลือกสาขา'),
    state.branches.map((b) => h('option', { value: b.branch_id, selected: b.branch_id === last }, b.name)));
  const pin = h('input', { id: 'pin', type: 'password', inputmode: 'numeric', autocomplete: 'current-password', maxlength: '6', pattern: '\\d*' });
  const btn = h('button', { class: 'btn primary block', type: 'submit' }, 'เข้าใช้งาน');
  const form = h('form', { class: 'card stack', onsubmit: async (ev) => {
    ev.preventDefault(); err.hidden = true;
    if (!select.value) return showError(err, new Error('กรุณาเลือกสาขา'));
    if (!/^\d{4,6}$/.test(pin.value)) return showError(err, new Error('PIN เป็นตัวเลข 4–6 หลัก'));
    busy(btn, true);
    try {
      await api('/api/login', { method: 'POST', body: { kind: 'branch', branch_id: select.value, pin: pin.value }, allow401: true });
      localStorage.setItem('agenda.lastBranch', select.value);
      await loadSession();
      go('#/branch');
    } catch (e) { showError(err, e); pin.value = ''; } finally { busy(btn, false); }
  } },
  h('label', { class: 'field', for: 'branch' }, 'สาขา', select),
  h('label', { class: 'field', for: 'pin' }, 'PIN ของสาขา', pin),
  h('p', { class: 'sub' }, 'ใส่ครั้งเดียว เครื่องนี้จะจำไว้ 30 วัน'),
  err, btn);

  mount(h('div', { class: 'page' },
    h('div', { class: 'topbar' }, h('h1', {}, 'วาระประชุมประจำสัปดาห์')),
    state.week ? h('div', { class: 'banner' }, h('div', {}, 'ประชุม', h('strong', {}, ` เสาร์ ${thDate(state.week.submit_week)}`)), h('div', { class: 'sub' }, `ปิดรับ ศ. ${bkkTime(state.week.submit_cutoff)} · ${timeLeft(state.week.submit_cutoff)}`)) : null,
    h('div', { style: 'height:12px' }),
    form,
    h('p', { class: 'sub', style: 'text-align:center;margin-top:16px' }, h('a', { href: '#/admin-login' }, 'สำหรับคุณเอ็ม (ผู้บริหาร)'))));
}

function viewAdminLogin() {
  const err = errorBox();
  const pw = h('input', { id: 'pw', type: 'password', autocomplete: 'current-password' });
  const btn = h('button', { class: 'btn primary block', type: 'submit' }, 'เข้าสู่ระบบ');
  mount(h('div', { class: 'page' },
    h('div', { class: 'topbar' }, h('h1', {}, 'หน้าคุณเอ็ม'), h('a', { href: '#/login', class: 'btn small' }, 'กลับ')),
    h('form', { class: 'card stack', onsubmit: async (ev) => {
      ev.preventDefault(); err.hidden = true; busy(btn, true);
      try {
        await api('/api/login', { method: 'POST', body: { kind: 'admin', password: pw.value }, allow401: true });
        await loadSession(); go('#/admin');
      } catch (e) { showError(err, e); pw.value = ''; } finally { busy(btn, false); }
    } }, h('label', { class: 'field', for: 'pw' }, 'รหัสผ่าน', pw), h('p', { class: 'sub' }, 'อยู่ในระบบได้ 12 ชั่วโมง'), err, btn)));
}

async function logout() {
  await api('/api/logout', { method: 'POST' }).catch(() => {});
  state.session = null; state.data = null;
  go('#/login');
}

// ---------------------------------------------------------------- branch: 1 เล่า
function branchHeader(step) {
  const w = state.week;
  return [
    h('div', { class: 'topbar' },
      h('div', {}, h('h1', {}, 'ผู้จัดการส่งเรื่อง'), h('div', { class: 'sub' }, `สาขา ${state.session.branch_name}`)),
      h('button', { class: 'btn small', type: 'button', onclick: logout }, 'เปลี่ยนสาขา')),
    h('div', { class: 'banner' },
      h('div', {}, 'ประชุม', h('strong', {}, ` เสาร์ ${thDate(w.submit_week)}`)),
      h('div', { class: 'sub' }, `ปิดรับ ศ. ${thDate(addDays(w.submit_week, -1))} ${bkkTime(w.submit_cutoff)} · ${timeLeft(w.submit_cutoff)}`)),
    h('div', { class: 'steps', 'aria-label': `ขั้นที่ ${step} จาก 3` }, ['1 เล่า', '2 จัดลงกล่อง', '3 ส่ง'].map((t, i) => h('span', { class: i + 1 === step ? 'on' : '' }, t))),
  ];
}

function carryOverBlock(list, onUpdated) {
  if (!list.length) return null;
  const weeks = [...new Set(list.map((it) => it.carried_from ? addDays(it.meeting_week, -7) : it.meeting_week))].sort();
  return h('section', { class: 'card stack' },
    h('div', {}, h('strong', {}, `ค้างจากเสาร์ ${thDate(weeks[0])}`), h('div', { class: 'sub' }, 'อัปเดตความคืบหน้าก่อนเข้าประชุมได้')),
    list.map((it) => carryItem(it, onUpdated)));
}

function carryItem(it, onUpdated) {
  const box = h('div', { class: 'item' });
  const render = () => {
    fill(box, h('div', { class: 'row spread' },
      h('div', {}, h('div', { class: 'item-title' }, it.title), h('div', { class: 'row' }, catBadge(it), h('span', { class: 'sub' }, CAT[it.category]))),
      h('button', { class: 'btn small', type: 'button', onclick: edit }, 'อัปเดต')));
  };
  const edit = () => {
    const ta = h('textarea', { class: 'small', 'aria-label': 'ความคืบหน้า', placeholder: 'เช่น ช่างเข้ามาดูแล้ว รอของ 3 วัน' });
    const err = errorBox();
    const save = h('button', { class: 'btn small primary', type: 'button', onclick: async () => {
      if (!ta.value.trim()) return;
      busy(save, true);
      try {
        const stamp = `อัปเดต ${thDate(state.week.today)}: ${ta.value.trim()}`;
        const out = await api(`/api/items/${encodeURIComponent(it.item_id)}`, { method: 'PATCH', body: { detail: [it.detail, stamp].filter(Boolean).join('\n'), version: it.version } });
        Object.assign(it, out.item); toast('บันทึกความคืบหน้าแล้ว'); render(); onUpdated?.();
      } catch (e) { showError(err, e); busy(save, false); }
    } }, 'บันทึก');
    fill(box, h('div', { class: 'item-title' }, it.title), it.detail ? rich(it.detail) : null, ta, err,
      h('div', { class: 'row' }, save, h('button', { class: 'btn small', type: 'button', onclick: render }, 'ยกเลิก')));
    ta.focus();
  };
  render();
  return box;
}

async function viewCompose() {
  const draft = loadDraft();
  let mine = { items: [], carry_over: [], can_edit: true };
  try { mine = await api('/api/items'); } catch (e) { /* แสดงหน้าได้แม้โหลดไม่สำเร็จ */ }

  const err = errorBox();
  const status = h('p', { class: 'sub', 'aria-live': 'polite' }, draft.savedAt ? `บันทึกร่างแล้ว ${bkkTime(draft.savedAt)} ปิดแอปได้ ข้อความไม่หาย` : '');
  let saveTimer;
  const ta = h('textarea', { id: 'story', placeholder: 'เล่าแบบที่คุยกับคุณเอ็มได้เลย เช่น สัปดาห์นี้ยอดเสาร์อาทิตย์ดีขึ้น แต่ลูกค้ารอคิวนาน ตู้แช่แข็งร้องเตือน 3 รอบ อยากขอซื้อหม้อต้มน้ำซุปใบใหม่ งบ 12,000', value: draft.text, oninput: () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { draft.text = ta.value; saveDraft(draft); status.textContent = `บันทึกร่างแล้ว ${bkkTime(draft.savedAt)} ปิดแอปได้ ข้อความไม่หาย`; }, 600);
  } });

  const thumbs = h('div', { class: 'thumbs' });
  const count = h('span', { class: 'sub' });
  const fileInput = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: async () => {
    err.hidden = true;
    const files = [...fileInput.files].slice(0, MAX_IMAGES - draft.images.length);
    if (fileInput.files.length > files.length) toast(`แนบได้สูงสุด ${MAX_IMAGES} รูป`);
    for (const f of files) {
      const ph = h('div', { class: 'thumb' }, h('span', { class: 'sub', style: 'padding:4px;display:block' }, 'กำลังส่ง…'));
      thumbs.append(ph);
      try { draft.images.push(await uploadImage(f)); saveDraft(draft); } catch (e) { showError(err, e); }
      ph.remove(); renderThumbs();
    }
    fileInput.value = '';
  } });
  const addBtn = h('button', { class: 'btn small', type: 'button', onclick: () => fileInput.click() }, 'แนบรูป');
  function renderThumbs() {
    fill(thumbs, ...draft.images.map((u, i) => h('div', { class: 'thumb' }, h('img', { src: u, alt: `รูปที่ ${i + 1}` }),
      h('button', { type: 'button', 'aria-label': `ลบรูปที่ ${i + 1}`, onclick: () => { draft.images.splice(i, 1); saveDraft(draft); renderThumbs(); } }, '×'))));
    count.textContent = `${draft.images.length} จาก ${MAX_IMAGES} รูป`;
    addBtn.disabled = draft.images.length >= MAX_IMAGES;
  }
  renderThumbs();

  const go2 = h('button', { class: 'btn primary block', type: 'button', onclick: async () => {
    err.hidden = true;
    draft.text = ta.value; saveDraft(draft);
    if (!draft.text.trim() && !draft.images.length) return showError(err, new Error('พิมพ์เล่าเรื่องหรือแนบรูปก่อน'));
    busy(go2, true, 'AI กำลังจัดลงกล่อง…');
    try {
      const out = await api('/api/ai/organize', { method: 'POST', body: { text: draft.text, image_urls: draft.images } });
      if (!out.cards.length) throw new Error('AI ยังแยกเรื่องไม่ได้ ลองเล่าเพิ่มอีกนิด');
      draft.cards = out.cards; draft.questions = out.questions; saveDraft(draft);
      go('#/branch/review');
    } catch (e) { showError(err, e); busy(go2, false); }
  } }, 'ให้ AI จัดลงกล่อง');

  mount(h('div', { class: 'page stack' },
    branchHeader(1),
    mine.items.length ? h('a', { href: '#/branch/sent', class: 'btn block' }, `ดูเรื่องที่ส่งแล้วสัปดาห์นี้ (${mine.items.length})`) : null,
    carryOverBlock(mine.carry_over),
    h('section', { class: 'card stack' },
      h('label', { class: 'field', for: 'story' }, 'สัปดาห์นี้มีอะไรบ้าง', ta),
      h('div', { class: 'row spread' }, h('div', { class: 'row' }, addBtn, count), fileInput),
      thumbs, status),
    draft.cards ? h('a', { href: '#/branch/review', class: 'btn block' }, 'กลับไปดูกล่องที่ AI จัดไว้') : null,
    err,
    h('div', { class: 'sticky-bottom' }, h('div', {}, go2))));
}

// ---------------------------------------------------------------- branch: 2 จัดลงกล่อง
function viewReview() {
  const draft = loadDraft();
  if (!draft.cards) return go('#/branch');
  const err = errorBox();
  const root = h('div', { class: 'page stack' });
  let openIndex = null;

  const persist = () => saveDraft(draft);

  function cardEditor(c, i) {
    const title = h('input', { type: 'text', value: c.title, 'aria-label': 'หัวข้อ', maxlength: '120', oninput: () => { c.title = title.value; persist(); } });
    const detail = h('textarea', { class: 'small', 'aria-label': 'รายละเอียด', value: c.detail, oninput: () => { c.detail = detail.value; persist(); } });
    return h('div', { class: 'stack', style: 'margin-top:8px' },
      h('label', { class: 'field' }, 'หัวข้อ', title),
      h('label', { class: 'field' }, 'รายละเอียด', detail),
      h('div', { class: 'stack' }, h('span', { class: 'sub' }, 'ย้ายไปช่อง'),
        h('div', { class: 'chips' }, CAT_ORDER.map((k) => h('button', { type: 'button', class: 'chip', 'aria-pressed': String(c.category === k), onclick: () => { c.category = k; persist(); render(); } }, CAT[k])))),
      h('div', { class: 'chips' },
        h('button', { type: 'button', class: 'chip', 'aria-pressed': String(c.urgency === 'urgent'), onclick: () => { c.urgency = c.urgency === 'urgent' ? 'normal' : 'urgent'; persist(); render(); } }, 'ด่วน ขึ้นคุยก่อน')),
      images(c.image_urls),
      h('div', { class: 'row spread' },
        h('button', { type: 'button', class: 'btn small danger', onclick: () => {
          const removed = draft.cards.splice(i, 1)[0]; openIndex = null; persist(); render();
          toast('ลบเรื่องแล้ว', () => { draft.cards.splice(i, 0, removed); persist(); render(); });
        } }, 'ลบเรื่องนี้'),
        h('button', { type: 'button', class: 'btn small', onclick: () => { if (!c.title.trim()) return; openIndex = null; render(); } }, 'เสร็จ')));
  }

  function questionsBlock() {
    if (!draft.questions?.length) return null;
    const inputs = draft.questions.map((q) => h('input', { type: 'text', 'aria-label': q.question, placeholder: 'พิมพ์คำตอบ' }));
    const btn = h('button', { class: 'btn small primary', type: 'button', onclick: async () => {
      const answers = draft.questions.map((q, i) => ({ ...q, answer: inputs[i].value.trim() })).filter((a) => a.answer);
      if (!answers.length) return;
      busy(btn, true, 'AI กำลังปรับ…'); err.hidden = true;
      try {
        const out = await api('/api/ai/followup', { method: 'POST', body: { cards: draft.cards, answers } });
        if (out.cards.length) draft.cards = out.cards;
        draft.questions = out.questions; persist(); render();
        toast('ปรับการ์ดตามคำตอบแล้ว');
      } catch (e) { showError(err, e); busy(btn, false); }
    } }, 'ตอบ');
    return h('section', { class: 'question stack' },
      h('strong', {}, `AI ขอถาม ${draft.questions.length} ข้อ`),
      draft.questions.map((q, i) => h('label', { class: 'field' }, q.question, inputs[i])),
      h('div', { class: 'row' }, btn, h('button', { class: 'btn small ghost', type: 'button', onclick: () => { draft.questions = []; persist(); render(); } }, 'ข้ามคำถาม')));
  }

  function render() {
    const send = h('button', { class: 'btn primary block', type: 'button', disabled: !draft.cards.length, onclick: async () => {
      if (draft.cards.some((c) => !c.title.trim())) return showError(err, new Error('มีเรื่องที่ยังไม่มีหัวข้อ'));
      busy(send, true, 'กำลังส่ง…'); err.hidden = true;
      try {
        await api('/api/items', { method: 'POST', body: { cards: draft.cards } });
        clearDraft();
        go('#/branch/sent');
      } catch (e) { showError(err, e); busy(send, false); }
    } }, `ยืนยันส่ง ${draft.cards.length} เรื่อง`);

    fill(root, 
      ...branchHeader(2),
      h('div', { class: 'row spread' }, h('strong', {}, `AI จัดลงกล่องแล้ว ${draft.cards.length} เรื่อง`),
        h('button', { class: 'btn small', type: 'button', onclick: () => {
          draft.cards.push({ category: 'issue', urgency: 'normal', title: 'เรื่องใหม่', detail: '', image_urls: [] });
          openIndex = draft.cards.length - 1; persist(); render();
        } }, 'เพิ่ม')),
      questionsBlock(),
      CAT_ORDER.map((k) => {
        const list = draft.cards.map((c, i) => [c, i]).filter(([c]) => c.category === k);
        return h('section', { class: `cat ${k}` }, h('h3', {}, `${CAT[k]} · ${list.length}`),
          list.length ? list.map(([c, i]) => h('div', { class: 'item' },
            h('button', { class: 'link', type: 'button', 'aria-expanded': String(openIndex === i), onclick: () => { openIndex = openIndex === i ? null : i; render(); } },
              h('div', { class: 'row' }, c.urgency === 'urgent' ? h('span', { class: 'badge urgent' }, 'ด่วน') : null, h('span', { class: 'item-title' }, c.title || '(ไม่มีหัวข้อ)')),
              openIndex !== i && c.detail ? h('div', { class: 'sub' }, c.detail.slice(0, 120)) : null),
            openIndex === i ? cardEditor(c, i) : null)) : h('p', { class: 'sub', style: 'margin:0' }, 'ไม่มี'));
      }),
      h('p', { class: 'sub' }, 'แตะเรื่องเพื่อแก้หัวข้อ ย้ายช่อง หรือตั้งด่วน'),
      h('a', { href: '#/branch', class: 'btn block' }, 'กลับไปแก้ข้อความ'),
      err,
      h('div', { class: 'sticky-bottom' }, h('div', {}, send)));
  }
  render();
  mount(root);
}

// ---------------------------------------------------------------- branch: 3 ส่งสำเร็จ
async function viewSent() {
  const root = h('div', { class: 'page stack' }, ...branchHeader(3), h('p', { class: 'sub' }, 'กำลังโหลด…'));
  mount(root);
  let data;
  try { data = await api('/api/items'); } catch (e) { root.append(h('p', { class: 'err' }, e.message)); return; }

  const render = () => {
    const groups = CAT_ORDER.map((k) => {
      const list = data.items.filter((it) => it.category === k);
      if (!list.length) return null;
      return h('section', { class: `cat ${k}` }, h('h3', {}, `${CAT[k]} · ${list.length}`), list.map((it) => sentItem(it)));
    });
    fill(root, ...branchHeader(3),
      h('section', { class: 'card' },
        h('strong', {}, data.items.length ? 'กล่องพร้อมเข้าประชุมแล้ว' : 'ยังไม่มีเรื่องที่ส่งสัปดาห์นี้'),
        h('div', {}, `เข้าวาระประชุมเสาร์ ${thDate(data.week)}`),
        h('div', { class: 'sub' }, data.can_edit ? `แก้หรือเพิ่มได้ถึง ศ. ${thDate(addDays(data.week, -1))} ${bkkTime(data.cutoff)}` : 'ปิดรับเรื่องของสัปดาห์นี้แล้ว')),
      groups,
      carryOverBlock(data.carry_over),
      data.can_edit ? h('a', { href: '#/branch', class: 'btn primary block' }, 'เพิ่มเรื่องใหม่') : null);
  };

  function sentItem(it) {
    const box = h('div', { class: 'item' });
    const show = () => fill(box, h('div', { class: 'row spread' },
      h('div', {}, h('div', { class: 'row' }, catBadge(it), h('span', { class: 'item-title' }, it.title)), it.detail ? h('div', { class: 'sub' }, it.detail.slice(0, 140)) : null),
      data.can_edit && it.status === 'pending' ? h('button', { class: 'btn small', type: 'button', onclick: edit }, 'แก้ไข') : null));
    const edit = () => {
      const title = h('input', { type: 'text', value: it.title, 'aria-label': 'หัวข้อ', maxlength: '120' });
      const detail = h('textarea', { class: 'small', value: it.detail, 'aria-label': 'รายละเอียด' });
      let category = it.category; let urgency = it.urgency;
      const err = errorBox();
      const chips = h('div', { class: 'chips' });
      const drawChips = () => fill(chips, 
        ...CAT_ORDER.map((k) => h('button', { type: 'button', class: 'chip', 'aria-pressed': String(category === k), onclick: () => { category = k; drawChips(); } }, CAT[k])),
        h('button', { type: 'button', class: 'chip', 'aria-pressed': String(urgency === 'urgent'), onclick: () => { urgency = urgency === 'urgent' ? 'normal' : 'urgent'; drawChips(); } }, 'ด่วน'));
      drawChips();
      const save = h('button', { class: 'btn small primary', type: 'button', onclick: async () => {
        busy(save, true);
        try {
          const out = await api(`/api/items/${encodeURIComponent(it.item_id)}`, { method: 'PATCH', body: { title: title.value, detail: detail.value, category, urgency, version: it.version } });
          Object.assign(it, out.item); toast('บันทึกแล้ว'); render();
        } catch (e) { showError(err, e); busy(save, false); }
      } }, 'บันทึก');
      const del = h('button', { class: 'btn small danger', type: 'button', onclick: async () => {
        if (!confirm(`ลบ "${it.title}" ออกจากวาระ?`)) return;
        try {
          await api(`/api/items/${encodeURIComponent(it.item_id)}`, { method: 'PATCH', body: { status: 'cut', version: it.version } });
          data.items = data.items.filter((x) => x !== it); toast('ลบเรื่องแล้ว'); render();
        } catch (e) { showError(err, e); }
      } }, 'ลบ');
      fill(box, h('div', { class: 'stack' }, h('label', { class: 'field' }, 'หัวข้อ', title), h('label', { class: 'field' }, 'รายละเอียด', detail), chips, err,
        h('div', { class: 'row spread' }, h('div', { class: 'row' }, save, h('button', { class: 'btn small', type: 'button', onclick: show }, 'ยกเลิก')), del)));
    };
    show();
    return box;
  }
  render();
}

// ---------------------------------------------------------------- admin
const adminUi = { filter: 'pending', branch: '', week: null, open: null };

async function loadAdmin(week) {
  const q = week ? `?week=${encodeURIComponent(week)}` : '';
  state.data = await api(`/api/items${q}`);
  adminUi.week = state.data.week;
  return state.data;
}

function branchName(id) { return state.data?.branches.find((b) => b.branch_id === id)?.name || id; }

/** เปลี่ยนค่าหัวข้อ อัปเดตรายการทันที แล้วให้เลิกทำได้ */
async function patchItem(it, patch, { message, undoable = true, after } = {}) {
  const before = Object.fromEntries(Object.keys(patch).map((k) => [k, it[k]]));
  const out = await api(`/api/items/${encodeURIComponent(it.item_id)}`, { method: 'PATCH', body: { ...patch, version: it.version } });
  Object.assign(it, out.item);
  after?.();
  if (message) {
    toast(message, undoable ? async () => {
      try { const o = await api(`/api/items/${encodeURIComponent(it.item_id)}`, { method: 'PATCH', body: { ...before, version: it.version } }); Object.assign(it, o.item); after?.(); toast('เลิกทำแล้ว'); } catch (e) { toast(e.message); }
    } : null);
  }
}

function adminActions(it, rerender) {
  const act = (patch, msg) => async (ev) => {
    const b = ev.currentTarget; busy(b, true);
    try { await patchItem(it, patch, { message: msg, after: rerender }); } catch (e) { toast(e.message); if (e.status === 409) { await loadAdmin(adminUi.week); rerender(); } } finally { busy(b, false); }
  };
  if (it.status === 'pending') {
    return h('div', { class: 'row' },
      h('button', { class: 'btn small', type: 'button', onclick: act({ status: 'done' }, `ย้าย “${it.title}” ไปจบแล้ว`) }, 'จบแล้ว'),
      h('button', { class: 'btn small', type: 'button', onclick: act({ status: 'cut' }, `ตัด “${it.title}” ออกแล้ว`) }, 'ตัดออก'),
      h('button', { class: 'btn small', type: 'button', onclick: act({ urgency: it.urgency === 'urgent' ? 'normal' : 'urgent' }, it.urgency === 'urgent' ? 'เอาด่วนออกแล้ว' : 'ตั้งเป็นเรื่องด่วนแล้ว') }, it.urgency === 'urgent' ? 'ไม่ด่วน' : 'ด่วน'));
  }
  if (it.status === 'done' || it.status === 'cut') {
    return h('div', { class: 'row' }, h('button', { class: 'btn small', type: 'button', onclick: act({ status: 'pending' }, `ย้าย “${it.title}” กลับไปรอคุย`) }, 'กลับไปรอคุย'));
  }
  return h('span', { class: 'sub' }, 'ยกไปสัปดาห์หน้าแล้ว');
}

function adminItemDetail(it, rerender) {
  const notes = state.data.notes.filter((n) => n.item_id === it.item_id);
  const noteInput = h('input', { type: 'text', placeholder: 'โน้ตส่วนตัว (เห็นเฉพาะคุณเอ็ม)', 'aria-label': 'โน้ตส่วนตัว' });
  const decision = h('textarea', { class: 'small', 'aria-label': 'ข้อสรุป', value: it.decision || '' });
  const owner = h('input', { type: 'text', 'aria-label': 'ผู้รับผิดชอบ', value: it.owner || '' });
  const due = h('input', { type: 'date', 'aria-label': 'วันกำหนดเสร็จ', value: it.due_date || '' });
  const err = errorBox();
  const editable = it.status !== 'carried';
  return h('div', { class: 'stack', style: 'margin-top:8px' },
    it.detail ? rich(it.detail) : null,
    images(it.image_urls),
    notes.length ? h('div', { class: 'stack' }, h('strong', {}, 'โน้ตส่วนตัว'), notes.map((n) => h('div', { class: 'sub' }, `• ${n.text}`))) : null,
    h('div', { class: 'row' }, noteInput, h('button', { class: 'btn small', type: 'button', onclick: async () => {
      if (!noteInput.value.trim()) return;
      try { const o = await api(`/api/items/${encodeURIComponent(it.item_id)}`, { method: 'PATCH', body: { note: noteInput.value } }); state.data.notes.push(o.note); toast('บันทึกโน้ตแล้ว'); rerender(); } catch (e) { showError(err, e); }
    } }, 'ตอบ')),
    editable ? h('label', { class: 'field' }, 'ข้อสรุป', decision) : (it.decision ? h('div', {}, h('strong', {}, 'ข้อสรุป: '), it.decision) : null),
    editable ? h('div', { class: 'row' }, h('label', { class: 'field', style: 'flex:1' }, 'ใครทำ', owner), h('label', { class: 'field', style: 'flex:1' }, 'เสร็จภายใน', due)) : null,
    editable ? h('button', { class: 'btn small', type: 'button', onclick: async (ev) => {
      const b = ev.currentTarget; busy(b, true);
      try { await patchItem(it, { decision: decision.value, owner: owner.value, due_date: due.value }, { message: 'บันทึกข้อสรุปแล้ว', undoable: false, after: rerender }); } catch (e) { showError(err, e); busy(b, false); }
    } }, 'บันทึกข้อสรุป') : null,
    err);
}

async function viewAdmin() {
  const root = h('div', { class: 'page wide stack' }, h('p', { class: 'sub' }, 'กำลังโหลด…'));
  mount(root);
  try { await loadAdmin(adminUi.week); } catch (e) { fill(root, h('p', { class: 'err' }, e.message)); return; }

  const render = () => {
    const d = state.data;
    const week = d.week;
    const inWeek = d.items.filter((it) => it.meeting_week === week);
    const stale = d.items.filter((it) => it.meeting_week < week);
    const isCarry = (it) => it.carried_from || it.meeting_week < week;
    const counts = {
      pending: d.items.filter((it) => it.status === 'pending').length,
      carry: d.items.filter((it) => it.status === 'pending' && isCarry(it)).length,
      done: inWeek.filter((it) => it.status === 'done').length,
      cut: inWeek.filter((it) => it.status === 'cut').length,
      all: d.items.length,
    };
    const tabs = [['pending', `รอคุย ${counts.pending}`], ['carry', `ค้าง ${counts.carry}`], ['done', `จบแล้ว ${counts.done}`], ['cut', `ตัดออก ${counts.cut}`], ['all', 'ทั้งหมด']];
    const match = (it) => (adminUi.branch ? it.branch_id === adminUi.branch : true) && (
      adminUi.filter === 'all' ? true :
      adminUi.filter === 'carry' ? it.status === 'pending' && isCarry(it) :
      it.status === adminUi.filter);
    const list = d.items.filter(match);
    const carried = list.filter(isCarry);
    const fresh = list.filter((it) => !isCarry(it));

    const boxes = d.branches.map((b) => {
      const mine = inWeek.filter((it) => it.branch_id === b.branch_id && it.status !== 'cut' && !it.carried_from);
      const c = (k) => mine.filter((it) => it.category === k).length;
      return h('button', { type: 'button', class: 'box', style: 'text-align:left;cursor:pointer', 'aria-pressed': String(adminUi.branch === b.branch_id), onclick: () => { adminUi.branch = adminUi.branch === b.branch_id ? '' : b.branch_id; render(); } },
        h('div', { class: 'item-title' }, b.name),
        mine.length ? h('div', { class: 'sub' }, `${mine.length} เรื่อง`) : h('div', { class: 'sub' }, h('span', { class: 'badge old' }, 'ยังไม่ส่ง')),
        h('div', { class: 'bars' }, h('span', { class: 'd' }, c('done_work')), h('span', { class: 'i' }, c('issue')), h('span', { class: 'c' }, c('decision'))));
    });

    const itemRow = (it) => {
      const age = isCarry(it) ? Math.round((new Date(`${week}T00:00:00Z`) - new Date(`${it.carried_from ? addDays(it.meeting_week, -7) : it.meeting_week}T00:00:00Z`)) / 86400000) : 0;
      const open = adminUi.open === it.item_id;
      return h('div', { class: 'item' },
        h('button', { class: 'link', type: 'button', 'aria-expanded': String(open), onclick: () => { adminUi.open = open ? null : it.item_id; render(); } },
          h('div', { class: 'item-title' }, it.title),
          h('div', { class: 'row sub' }, branchName(it.branch_id), '·', CAT[it.category], catBadge(it), age ? h('span', { class: 'badge old' }, `ค้าง ${age} วัน`) : null)),
        open ? adminItemDetail(it, render) : null,
        h('div', { style: 'margin-top:8px' }, adminActions(it, render)));
    };

    fill(root, 
      h('div', { class: 'topbar' },
        h('div', {}, h('h1', {}, 'หน้าคุณเอ็ม'), h('div', { class: 'sub' }, `ประชุมเสาร์ ${thDate(week)}${d.meeting.status === 'closed' ? ' · ปิดประชุมแล้ว' : d.meeting.status === 'in_progress' ? ' · กำลังประชุม' : ''}`)),
        h('div', { class: 'row' },
          h('button', { class: 'btn small', type: 'button', 'aria-label': 'สัปดาห์ก่อน', onclick: async () => { adminUi.week = addDays(week, -7); viewAdmin(); } }, '‹'),
          h('button', { class: 'btn small', type: 'button', 'aria-label': 'สัปดาห์ถัดไป', onclick: async () => { adminUi.week = addDays(week, 7); viewAdmin(); } }, '›'),
          h('button', { class: 'btn small', type: 'button', onclick: logout }, 'ออก'))),
      h('div', { class: 'row spread' }, h('strong', {}, `กล่องของ ${d.branches.length} สาขา`), h('span', { class: 'sub' }, 'เขียว ทำไปแล้ว · ส้ม ปัญหา · เหลือง ตัดสินใจ')),
      h('div', { class: 'boxes' }, boxes),
      h('div', { class: 'row' },
        d.meeting.status !== 'closed' ? h('a', { class: 'btn primary', href: '#/admin/meeting', onclick: () => api('/api/meeting', { method: 'POST', body: { action: 'start', week } }).catch(() => {}) }, d.meeting.status === 'in_progress' ? 'กลับเข้าโหมดประชุม' : 'เริ่มประชุม') : null,
        h('a', { class: 'btn', href: '#/screen' }, 'จอประชุม'),
        h('a', { class: 'btn', href: '#/admin/close' }, d.meeting.status === 'closed' ? 'สรุปประชุม' : 'ปิดประชุม'),
        h('button', { class: 'btn', type: 'button', onclick: async () => { await loadAdmin(week); render(); toast('โหลดข้อมูลล่าสุดแล้ว'); } }, 'รีเฟรช')),
      h('div', { class: 'tabs', role: 'tablist' }, tabs.map(([k, label]) => h('button', { type: 'button', role: 'tab', class: 'chip', 'aria-pressed': String(adminUi.filter === k), 'aria-selected': String(adminUi.filter === k), onclick: () => { adminUi.filter = k; render(); } }, label))),
      adminUi.branch ? h('div', { class: 'row' }, h('span', { class: 'sub' }, `เฉพาะ ${branchName(adminUi.branch)}`), h('button', { class: 'btn small ghost', type: 'button', onclick: () => { adminUi.branch = ''; render(); } }, 'ดูทุกสาขา')) : null,
      carried.length ? h('section', { class: 'stack' }, h('strong', {}, stale.length ? 'เรื่องค้างจากสัปดาห์ก่อน' : `ค้างจากเสาร์ ${thDate(addDays(week, -7))}`), carried.map(itemRow)) : null,
      fresh.length ? h('section', { class: 'stack' }, h('strong', {}, 'ส่งเข้ามาสัปดาห์นี้'), fresh.map(itemRow)) : null,
      !list.length ? h('p', { class: 'card muted' }, 'ไม่มีหัวข้อในมุมมองนี้') : null,
      h('details', { class: 'card' }, h('summary', {}, 'ล้างวาระสัปดาห์นี้'), resetBlock(week)));
  };
  render();
}

function resetBlock(week) {
  const expected = state.data.reset_confirm;
  const input = h('input', { type: 'text', 'aria-label': 'พิมพ์ยืนยัน', placeholder: expected });
  const err = errorBox();
  const btn = h('button', { class: 'btn small danger', type: 'button', onclick: async () => {
    err.hidden = true;
    if (input.value.trim() !== expected) return showError(err, new Error(`พิมพ์ "${expected}" ให้ตรงก่อน`));
    busy(btn, true);
    try {
      const out = await api('/api/admin/reset', { method: 'POST', body: { week, confirm_text: input.value.trim() } });
      toast(`ตัดออก ${out.count} เรื่อง สำรองไว้ที่แท็บ ${out.backup}`); viewAdmin();
    } catch (e) { showError(err, e); busy(btn, false); }
  } }, 'ล้างวาระ');
  return h('div', { class: 'stack' },
    h('p', { class: 'sub' }, `หัวข้อที่ยังรอคุยของเสาร์ ${thDate(week)} จะถูกตั้งเป็น "ตัดออก" ระบบสำรองชีต Items เป็นแท็บใหม่ก่อนทุกครั้ง ย้อนกลับได้ทีละเรื่อง`),
    h('label', { class: 'field' }, `พิมพ์ "${expected}" เพื่อยืนยัน`, input), err, btn);
}

// ---------------------------------------------------------------- admin: โหมดประชุม
const deferredKey = () => `agenda.deferred.${adminUi.week}`;
const getDeferred = () => { try { return new Set(JSON.parse(sessionStorage.getItem(deferredKey())) || []); } catch { return new Set(); } };
const setDeferred = (s) => sessionStorage.setItem(deferredKey(), JSON.stringify([...s]));

function agendaOrder(items) {
  // ด่วนก่อน แล้วเรื่องค้าง แล้วตามลำดับที่ส่ง (server เรียงให้แล้ว) ไม่รวมเรื่องที่ตัดออก
  return items.filter((it) => it.status !== 'cut' && it.status !== 'carried');
}

function currentItem(items) {
  const deferred = getDeferred();
  const list = agendaOrder(items);
  return list.find((it) => it.status === 'pending' && !deferred.has(it.item_id)) || null;
}

async function viewMeeting() {
  const root = h('div', { class: 'page stack' }, h('p', { class: 'sub' }, 'กำลังโหลด…'));
  mount(root);
  try { await loadAdmin(adminUi.week); } catch (e) { fill(root, h('p', { class: 'err' }, e.message)); return; }

  const render = () => {
    const d = state.data;
    const list = agendaOrder(d.items);
    const deferred = getDeferred();
    const cur = currentItem(d.items);
    const idx = cur ? list.indexOf(cur) : list.length;
    const resolved = (it) => it.status !== 'pending' || deferred.has(it.item_id);
    const next = cur ? list.slice(idx + 1).find((it) => !resolved(it)) || list.find((it) => !resolved(it) && it !== cur) : null;

    const head = [
      h('div', { class: 'topbar' }, h('div', {}, h('h1', {}, 'โหมดประชุม'), h('div', { class: 'sub' }, `ประชุมเสาร์ ${thDate(d.week)}`)), h('a', { class: 'btn small', href: '#/admin' }, 'กลับ')),
      h('div', { class: 'row spread' }, h('strong', {}, cur ? `เรื่องที่ ${idx + 1} จาก ${list.length}` : `คุยครบ ${list.length} เรื่อง`), h('span', { class: 'sub' }, 'ช่องที่ว่างคือเรื่องที่สรุปแล้ว · เรื่องด่วนขึ้นก่อน')),
      h('div', { class: 'progress', 'aria-hidden': 'true' }, list.map((it) => h('span', { class: it === cur ? 'now' : resolved(it) ? 'closed' : '' }))),
    ];
    if (!cur) {
      fill(root, ...head, h('section', { class: 'card stack' }, h('strong', {}, 'คุยครบทุกเรื่องแล้ว'),
        deferred.size ? h('p', { class: 'sub' }, `${deferred.size} เรื่องจะยกไปเสาร์หน้าเมื่อปิดประชุม`) : null,
        h('a', { class: 'btn primary', href: '#/admin/close' }, 'ไปหน้าปิดประชุม'),
        deferred.size ? h('button', { class: 'btn', type: 'button', onclick: () => { setDeferred(new Set()); render(); } }, 'ย้อนกลับไปคุยเรื่องที่ข้ามไว้') : null));
      return;
    }
    const decision = h('textarea', { class: 'small', 'aria-label': 'ข้อสรุป', value: cur.decision || '' });
    const owner = h('input', { type: 'text', 'aria-label': 'ใครทำ', value: cur.owner || '' });
    const due = h('input', { type: 'date', 'aria-label': 'เสร็จภายใน', value: cur.due_date || '' });
    const err = errorBox();
    const notes = d.notes.filter((n) => n.item_id === cur.item_id);
    const doneBtn = h('button', { class: 'btn primary', type: 'button', onclick: async () => {
      busy(doneBtn, true); err.hidden = true;
      try { await patchItem(cur, { status: 'done', decision: decision.value, owner: owner.value, due_date: due.value }, { message: `สรุป “${cur.title}” แล้ว`, after: render }); }
      catch (e) { showError(err, e); busy(doneBtn, false); if (e.status === 409) { await loadAdmin(adminUi.week); render(); } }
    } }, 'สรุปแล้ว ถัดไป');

    fill(root, ...head,
      h('section', { class: `cat ${cur.category} stack` },
        h('div', { class: 'row' }, catBadge(cur), h('span', {}, CAT[cur.category]), h('span', { class: 'sub' }, branchName(cur.branch_id))),
        h('h2', { style: 'margin:0;font-size:24px' }, cur.title),
        cur.detail ? h('div', { class: 'card' }, rich(cur.detail)) : null,
        images(cur.image_urls),
        notes.length ? h('div', { class: 'card sub' }, notes.map((n) => h('div', {}, `โน้ต: ${n.text}`))) : null),
      h('section', { class: 'card stack' },
        h('label', { class: 'field' }, 'ข้อสรุป', decision),
        h('div', { class: 'row' }, h('label', { class: 'field', style: 'flex:1' }, 'ใครทำ', owner), h('label', { class: 'field', style: 'flex:1' }, 'เสร็จภายใน', due)),
        err,
        h('div', { class: 'row spread' },
          h('div', { class: 'row' },
            h('button', { class: 'btn', type: 'button', onclick: () => { const s = getDeferred(); s.add(cur.item_id); setDeferred(s); toast(`ข้าม “${cur.title}” ไว้ยกไปเสาร์หน้า`, () => { const t = getDeferred(); t.delete(cur.item_id); setDeferred(t); render(); }); render(); } }, 'ยกไปเสาร์หน้า'),
            h('button', { class: 'btn', type: 'button', onclick: async (ev) => { const b = ev.currentTarget; busy(b, true); try { await patchItem(cur, { status: 'cut' }, { message: `ตัด “${cur.title}” ออกแล้ว`, after: render }); } catch (e) { showError(err, e); busy(b, false); } } }, 'ตัดออก')),
          doneBtn)),
      next ? h('p', { class: 'sub' }, h('strong', {}, 'ถัดไป: '), next.title, ` · ${branchName(next.branch_id)}`) : null);
  };
  render();
}

// ---------------------------------------------------------------- admin: ปิดประชุม
async function viewClose() {
  const root = h('div', { class: 'page stack' }, h('p', { class: 'sub' }, 'กำลังโหลด…'));
  mount(root);
  try { await loadAdmin(adminUi.week); } catch (e) { fill(root, h('p', { class: 'err' }, e.message)); return; }
  const d = state.data;
  const week = d.week;
  const err = errorBox();
  const inWeek = d.items.filter((it) => it.meeting_week === week || it.meeting_week < week);
  const done = inWeek.filter((it) => it.status === 'done');
  const willCarry = inWeek.filter((it) => it.status === 'pending' || it.status === 'carried');
  const cut = inWeek.filter((it) => it.status === 'cut' && it.meeting_week === week);
  const closed = d.meeting.status === 'closed';

  const preview = h('pre', { class: 'card', style: 'white-space:pre-wrap;font-family:inherit;margin:0' }, 'กำลังโหลดข้อความ…');
  let summaryInfo = null;
  const loadPreview = async () => {
    try { summaryInfo = await api(`/api/notify/summary?week=${week}`); preview.textContent = summaryInfo.text; lineArea(); } catch (e) { preview.textContent = e.message; }
  };
  const lineBox = h('div', { class: 'stack' });
  const lineArea = () => {
    if (!closed) { fill(lineBox, h('p', { class: 'sub' }, 'ปิดประชุมก่อน แล้วจึงส่งสรุปเข้ากลุ่ม LINE')); return; }
    if (!summaryInfo?.line_ready) { fill(lineBox, h('p', { class: 'sub' }, 'ยังไม่ได้ตั้งค่า LINE คัดลอกข้อความด้านบนไปส่งเองได้')); return; }
    const send = h('button', { class: 'btn primary block', type: 'button', onclick: async () => {
      if (!confirm('ส่งสรุปนี้เข้ากลุ่ม LINE ผู้จัดการ?')) return;
      busy(send, true);
      try { await api('/api/notify/summary', { method: 'POST', body: { week, confirm: true, resend: Boolean(summaryInfo.sent_at) } }); toast('ส่งสรุปเข้ากลุ่ม LINE แล้ว'); viewClose(); } catch (e) { showError(err, e); busy(send, false); }
    } }, summaryInfo.sent_at ? `ส่งแล้วเมื่อ ${bkkTime(summaryInfo.sent_at)} ส่งอีกครั้ง` : 'ส่งสรุปเข้ากลุ่ม LINE');
    fill(lineBox, send);
  };

  const closeBtn = h('button', { class: 'btn primary block', type: 'button', onclick: async () => {
    if (!confirm(`ปิดประชุมเสาร์ ${thDate(week)}? เรื่องที่ยังไม่จบ ${willCarry.length} เรื่องจะยกไปเสาร์ ${thDate(addDays(week, 7))}`)) return;
    busy(closeBtn, true);
    try { await api('/api/meeting/close', { method: 'POST', body: { week, confirm: true } }); sessionStorage.removeItem(deferredKey()); toast('ปิดประชุมแล้ว'); viewClose(); } catch (e) { showError(err, e); busy(closeBtn, false); }
  } }, `ปิดประชุมและยก ${willCarry.length} เรื่องไปเสาร์หน้า`);

  fill(root, 
    h('div', { class: 'topbar' }, h('div', {}, h('h1', {}, 'ปิดประชุม'), h('div', { class: 'sub' }, `ประชุมเสาร์ ${thDate(week)}`)), h('a', { class: 'btn small', href: '#/admin' }, 'กลับ')),
    h('section', { class: 'card' }, h('strong', {}, `คุยครบ ${done.length + willCarry.length + cut.length} เรื่อง`),
      h('div', { class: 'row' }, h('span', { class: 'badge done' }, `${done.length} สรุปแล้ว`), h('span', { class: 'badge carried' }, `${willCarry.length} ยกไปเสาร์หน้า`), h('span', { class: 'badge cut' }, `${cut.length} ตัดออก`))),
    h('section', { class: 'stack' }, h('strong', {}, 'งานที่ต้องทำ'),
      done.length ? done.map((it) => h('div', { class: 'item' }, h('div', { class: 'item-title' }, it.title),
        it.decision ? h('div', {}, it.decision) : null,
        h('div', { class: 'row sub' }, branchName(it.branch_id), it.owner ? `· ${it.owner}` : h('span', { class: 'badge old' }, 'ยังไม่มีเจ้าของ'), it.due_date ? `· ภายใน ${thDate(it.due_date, true)}` : null))) : h('p', { class: 'sub' }, 'ยังไม่มีเรื่องที่สรุปแล้ว')),
    willCarry.length ? h('section', { class: 'stack' }, h('strong', {}, `ยกไปกล่องเสาร์ ${thDate(addDays(week, 7))}`),
      willCarry.map((it) => h('div', { class: 'item' }, h('div', { class: 'item-title' }, it.title), h('div', { class: 'sub' }, branchName(it.branch_id))))) : null,
    closed ? h('p', { class: 'card' }, 'ปิดประชุมแล้ว เรื่องที่ไม่จบยกไปเสาร์หน้าเรียบร้อย') : closeBtn,
    h('section', { class: 'stack' }, h('strong', {}, 'ข้อความที่จะส่งเข้ากลุ่ม LINE'), preview, lineBox),
    err);
  lineArea();
  loadPreview();
}

// ---------------------------------------------------------------- จอประชุม (ทีวี/แชร์จอ)
let screenTimer;
async function viewScreen() {
  clearInterval(screenTimer);
  const root = h('div', { class: 'screen' }, h('p', {}, 'กำลังโหลด…'));
  mount(root);
  const draw = async () => {
    try { await loadAdmin(adminUi.week); } catch (e) { fill(root, h('p', {}, e.message)); return; }
    const d = state.data;
    const list = agendaOrder(d.items);
    const cur = currentItem(d.items);
    const idx = cur ? list.indexOf(cur) : -1;
    fill(root, 
      h('section', { class: 'panel' }, h('div', { class: 'sub', style: 'color:var(--on-ink-muted)' }, `ประชุมเสาร์ ${thDate(d.week)}`), h('h3', {}, 'วาระทั้งหมด'),
        h('ol', {}, list.map((it) => h('li', { class: it === cur ? 'now' : '' }, `${it.title} · ${branchName(it.branch_id).replace("Salmon's Day ", '')}${it.status === 'done' ? ' ✓' : ''}`)))),
      h('section', { class: 'panel' },
        cur ? [
          h('div', { class: 'big', style: 'color:var(--on-ink-muted)' }, `เรื่องที่ ${idx + 1} จาก ${list.length} · ${CAT[cur.category]} · ${branchName(cur.branch_id)}`),
          cur.urgency === 'urgent' ? h('span', { class: 'badge urgent' }, 'ด่วน') : null,
          h('h2', {}, cur.title),
          h('div', { class: 'big' }, rich(cur.detail)),
          images(cur.image_urls),
        ] : h('h2', {}, 'คุยครบทุกเรื่องแล้ว')),
      h('section', { class: 'panel big' }, h('h3', {}, 'ข้อสรุป'), cur?.decision ? rich(cur.decision) : h('p', { style: 'color:var(--on-ink-muted)' }, '—'),
        h('h3', {}, 'ใครทำ'), h('p', {}, cur?.owner || '—'), h('h3', {}, 'เสร็จภายใน'), h('p', {}, cur?.due_date ? thDate(cur.due_date, true) : '—'),
        h('a', { href: '#/admin', style: 'color:var(--on-ink-muted)' }, 'ออกจากจอประชุม')));
  };
  await draw();
  screenTimer = setInterval(() => { if (location.hash === '#/screen') draw(); else clearInterval(screenTimer); }, 5000);
}

// ---------------------------------------------------------------- routing
async function loadSession() {
  const out = await api('/api/session');
  state.session = out.session;
  state.week = out.week;
}

async function route() {
  const hash = location.hash || '#/';
  if (!hash.startsWith('#/screen')) clearInterval(screenTimer);
  try {
    if (!state.week) await loadSession();
  } catch (e) {
    mount(h('div', { class: 'page' }, h('p', { class: 'err' }, e.message), h('button', { class: 'btn', onclick: () => location.reload() }, 'ลองใหม่')));
    return;
  }
  const s = state.session;
  if (hash === '#/admin-login') return s?.role === 'admin' ? go('#/admin') : viewAdminLogin();
  if (!s) return viewLogin();
  if (s.role === 'branch') {
    if (hash === '#/branch/review') return viewReview();
    if (hash === '#/branch/sent') return viewSent();
    if (hash !== '#/branch') return go('#/branch');
    return viewCompose();
  }
  if (hash === '#/admin/meeting') return viewMeeting();
  if (hash === '#/admin/close') return viewClose();
  if (hash === '#/screen') return viewScreen();
  if (hash !== '#/admin') return go('#/admin');
  return viewAdmin();
}

window.addEventListener('hashchange', route);
route();
