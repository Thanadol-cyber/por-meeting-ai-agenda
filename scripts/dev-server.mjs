// เซิร์ฟเวอร์สำหรับลองบนเครื่อง เลียนแบบ Vercel Functions แบบง่าย
//   npm run dev   แล้วเปิด http://localhost:3000
// ค่าเริ่มต้นใช้ข้อมูลในหน่วยความจำ + AI จำลอง (ไม่ต้องมีคีย์จริง)
// PIN ทดสอบทุกสาขา = 1234 รหัสคุณเอ็ม = admin1234 (ใช้เฉพาะบนเครื่องนี้)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.env.NODE_ENV ||= 'development';
process.env.SHEET_ID ||= 'memory';
process.env.GEMINI_API_KEY ||= 'mock';
process.env.BLOB_READ_WRITE_TOKEN ||= 'mock';
process.env.LINE_CHANNEL_ACCESS_TOKEN ||= 'mock';
process.env.LINE_GROUP_ID ||= 'mock-group';
process.env.SESSION_SECRET ||= 'dev-only-session-secret-0123456789abcdef';

const { hashSecret } = await import('../lib/auth.js');
const { _memoryReset } = await import('../lib/sheets.js');
process.env.ADMIN_PASSWORD_HASH ||= hashSecret('admin1234');
if (process.env.SHEET_ID === 'memory') {
  const pin = hashSecret('1234');
  _memoryReset({
    Branches: [
      { branch_id: 'mendori', name: 'Mendori Ramen', pin_hash: pin, active: 'TRUE' },
      { branch_id: 'sd-nasan', name: "Salmon's Day หน้าศาล", pin_hash: pin, active: 'TRUE' },
      { branch_id: 'sd-bansushi', name: "Salmon's Day บ้านซูชิ", pin_hash: pin, active: 'TRUE' },
      { branch_id: 'sdp-bangsaen', name: "Salmon's Day Plus บางแสน", pin_hash: pin, active: 'TRUE' },
    ],
  });
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };

function resolveApi(pathname) {
  const parts = pathname.replace(/^\/api\/?/, '').split('/').filter(Boolean);
  let dir = path.join(root, 'api');
  const query = {};
  for (let i = 0; i < parts.length; i++) {
    const last = i === parts.length - 1;
    const p = parts[i];
    if (last && fs.existsSync(path.join(dir, `${p}.js`))) return { file: path.join(dir, `${p}.js`), query };
    if (fs.existsSync(path.join(dir, p)) && fs.statSync(path.join(dir, p)).isDirectory()) {
      dir = path.join(dir, p);
      if (last && fs.existsSync(path.join(dir, 'index.js'))) return { file: path.join(dir, 'index.js'), query };
      continue;
    }
    const dyn = fs.readdirSync(dir).find((f) => /^\[.+\]\.js$/.test(f));
    if (last && dyn) { query[dyn.slice(1, -4)] = decodeURIComponent(p); return { file: path.join(dir, dyn), query }; }
    return null;
  }
  return null;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (o) => { res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.end(JSON.stringify(o)); return res; };
  if (url.pathname.startsWith('/api/')) {
    const r = resolveApi(url.pathname);
    if (!r) return res.status(404).json({ error: 'not found' });
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks).toString();
    req.query = { ...Object.fromEntries(url.searchParams), ...r.query };
    req.body = raw && (req.headers['content-type'] || '').includes('json') ? JSON.parse(raw) : raw || undefined;
    const mod = await import(pathToFileURL(r.file).href);
    return mod.default(req, res);
  }
  let file = path.join(root, 'public', url.pathname === '/' ? 'index.html' : url.pathname);
  if (!file.startsWith(path.join(root, 'public')) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(root, 'public', 'index.html');
  res.setHeader('Content-Type', TYPES[path.extname(file)] || 'application/octet-stream');
  fs.createReadStream(file).pipe(res);
});

const port = Number(process.env.PORT || 3000);
server.listen(port, () => console.log(`dev server http://localhost:${port}`));
