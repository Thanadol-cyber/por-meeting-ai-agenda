// ตัวจำลอง Google Apps Script Web App สำหรับพัฒนาบนเครื่องและเทสต์ (ไม่ต้องมีบัญชี Google หรือคีย์ใดๆ)
// รันไฟล์ apps-script/Code.gs ตัวจริงใน node:vm โดยจำลองบริการที่ Code.gs ใช้:
//   SpreadsheetApp, PropertiesService, ContentService, LockService, DriveApp, Utilities
// และจำลองพฤติกรรม HTTP ของ Web App จริง: POST /exec ตอบ 302 แล้วต้อง GET ตามไปเอาผลลัพธ์
//
//   const gas = await startAppsScriptEmulator({ secret: '...' });
//   process.env.APPS_SCRIPT_URL = gas.url;
import http from 'node:http';
import fs from 'node:fs';
import vm from 'node:vm';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CODE_GS = path.join(root, 'apps-script', 'Code.gs');

const toSigned = (buf) => [...buf].map((b) => (b > 127 ? b - 256 : b));
const fromSigned = (arr) => Buffer.from(arr.map((b) => (b < 0 ? b + 256 : b)));

// ------------------------------------------------------------------ Spreadsheet
class FakeRange {
  constructor(sheet, row, col, rows, cols) {
    if (row < 1 || col < 1 || rows < 1 || cols < 1) throw new Error(`Range out of bounds (${row},${col},${rows},${cols})`);
    Object.assign(this, { sheet, row, col, rows, cols });
  }

  cells(fn) {
    return Array.from({ length: this.rows }, (_, r) => Array.from({ length: this.cols }, (_, c) => fn(this.row + r - 1, this.col + c - 1)));
  }

  getValues() { return this.cells((r, c) => this.sheet.get(r, c)); }

  getDisplayValues() { return this.cells((r, c) => String(this.sheet.get(r, c))); }

  setNumberFormat(fmt) {
    this.cells((r, c) => this.sheet.formats.set(`${r},${c}`, fmt));
    return this;
  }

  setValues(values) {
    if (!Array.isArray(values) || values.length !== this.rows || values.some((v) => !Array.isArray(v) || v.length !== this.cols)) {
      throw new Error(`The number of rows or columns in the data does not match the range (${this.rows}x${this.cols})`);
    }
    values.forEach((rowVals, r) => rowVals.forEach((v, c) => this.sheet.set(this.row + r - 1, this.col + c - 1, v)));
    return this;
  }
}

class FakeSheet {
  constructor(book, name) {
    this.book = book;
    this.name = name;
    this.data = []; // string[][] ตามที่แสดงในชีต
    this.formats = new Map();
    this.frozen = 0;
  }

  getName() { return this.name; }

  setName(n) {
    if (this.book.sheets.has(n)) throw new Error(`A sheet with the name "${n}" already exists`);
    this.book.sheets.delete(this.name);
    this.name = n;
    this.book.sheets.set(n, this);
    return this;
  }

  get(r, c) { return this.data[r]?.[c] ?? ''; }

  /** เลียนแบบชีตจริง: ช่องที่ไม่ได้ตั้งเป็นข้อความ (@) จะถูกแปลงอัตโนมัติ เช่น วันที่ และสูตร */
  set(r, c, v) {
    while (this.data.length <= r) this.data.push([]);
    let s = v === null || v === undefined ? '' : String(v);
    if (this.formats.get(`${r},${c}`) !== '@') {
      const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (m) s = `${Number(m[3])}/${Number(m[2])}/${m[1]}`;
      else if (s.startsWith('=')) s = '#ERROR!';
    }
    this.data[r][c] = s;
  }

  getLastRow() {
    for (let r = this.data.length - 1; r >= 0; r--) if ((this.data[r] || []).some((x) => x !== '' && x !== undefined)) return r + 1;
    return 0;
  }

  getLastColumn() {
    let max = 0;
    for (const row of this.data) for (let c = (row || []).length - 1; c >= 0; c--) if (row[c] !== '' && row[c] !== undefined) { max = Math.max(max, c + 1); break; }
    return max;
  }

  getRange(row, col, rows = 1, cols = 1) { return new FakeRange(this, row, col, rows, cols); }

  setFrozenRows(n) { this.frozen = n; return this; }

  copyTo(book) {
    let n = 1;
    while (book.sheets.has(`Copy ${n} of ${this.name}`)) n++;
    const copy = book.insertSheet(`Copy ${n} of ${this.name}`);
    copy.data = this.data.map((r) => [...(r || [])]);
    copy.formats = new Map(this.formats);
    return copy;
  }
}

class FakeSpreadsheet {
  constructor() { this.sheets = new Map(); }

  getSheetByName(n) { return this.sheets.get(n) || null; }

  getSheets() { return [...this.sheets.values()]; }

  insertSheet(n) {
    if (this.sheets.has(n)) throw new Error(`A sheet with the name "${n}" already exists`);
    const sh = new FakeSheet(this, n);
    this.sheets.set(n, sh);
    return sh;
  }
}

// ------------------------------------------------------------------ Drive
class FakeFolder {
  constructor(drive, name) { Object.assign(this, { drive, name, id: `fld_${crypto.randomBytes(6).toString('hex')}`, files: [] }); }

  getId() { return this.id; }

  createFile(blob) {
    const file = { id: `file_${crypto.randomBytes(8).toString('hex')}`, name: blob.name, type: blob.type, bytes: blob.bytes, sharing: null };
    this.files.push(file);
    this.drive.files.set(file.id, file);
    return {
      getId: () => file.id,
      getName: () => file.name,
      setSharing: (access, permission) => {
        if (this.drive.blockSharing) throw new Error('Sharing is disabled by your administrator');
        file.sharing = { access, permission };
      },
    };
  }
}

// ------------------------------------------------------------------ emulator

/** สร้าง context ที่รัน Code.gs แล้ว (ไม่เปิด HTTP) */
export function createAppsScript({ secret, properties = {}, codePath = CODE_GS } = {}) {
  const book = new FakeSpreadsheet();
  const drive = { folders: new Map(), files: new Map(), blockSharing: false };
  const props = new Map(Object.entries({ ...(secret ? { SHARED_SECRET: secret } : {}), ...properties }));
  const locks = { held: 0, max: 0 };
  const logs = [];

  const services = {
    SpreadsheetApp: {
      getActiveSpreadsheet: () => book,
      openById: () => book,
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (props.has(k) ? props.get(k) : null),
        setProperty: (k, v) => { props.set(k, String(v)); },
      }),
    },
    ContentService: {
      MimeType: { JSON: 'application/json', TEXT: 'text/plain' },
      createTextOutput: (text) => {
        const out = { text: String(text), mime: 'text/plain' };
        return { setMimeType(m) { out.mime = m; return this; }, getContent: () => out.text, getMimeType: () => out.mime };
      },
    },
    LockService: {
      getScriptLock: () => {
        let mine = false;
        return {
          tryLock: () => { locks.held++; locks.max = Math.max(locks.max, locks.held); mine = true; return true; },
          waitLock: () => { locks.held++; mine = true; },
          releaseLock: () => { if (mine) { locks.held--; mine = false; } },
        };
      },
    },
    DriveApp: {
      Access: { ANYONE_WITH_LINK: 'ANYONE_WITH_LINK', PRIVATE: 'PRIVATE' },
      Permission: { VIEW: 'VIEW', EDIT: 'EDIT' },
      createFolder: (name) => { const f = new FakeFolder(drive, name); drive.folders.set(f.id, f); return f; },
      getFolderById: (id) => { const f = drive.folders.get(id); if (!f) throw new Error('No item with the given ID could be found'); return f; },
    },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256' },
      Charset: { UTF_8: 'utf8' },
      computeDigest: (alg, s) => toSigned(crypto.createHash(alg).update(String(s), 'utf8').digest()),
      base64Decode: (s) => toSigned(Buffer.from(String(s), 'base64')),
      newBlob: (bytes, type, name) => ({ bytes: fromSigned(bytes), type, name }),
    },
    console: {
      log: (...a) => logs.push(['log', a.join(' ')]),
      info: (...a) => logs.push(['info', a.join(' ')]),
      warn: (...a) => logs.push(['warn', a.join(' ')]),
      error: (...a) => logs.push(['error', a.join(' ')]),
    },
  };

  const context = vm.createContext({ ...services });
  vm.runInContext(fs.readFileSync(codePath, 'utf8'), context, { filename: 'Code.gs' });

  /** เรียก doPost เหมือนที่ Google เรียก คืน object JSON ที่ได้ */
  function post(body) {
    const contents = typeof body === 'string' ? body : JSON.stringify(body);
    const out = context.doPost({ postData: { contents, type: 'text/plain', length: contents.length }, parameter: {}, parameters: {} });
    if (out.getMimeType() !== 'application/json') throw new Error('Code.gs ต้องตอบเป็น JSON');
    return JSON.parse(out.getContent());
  }

  /** เรียกด้วย secret ที่ถูกต้อง และโยน error ถ้าไม่ ok */
  function call(action, payload = {}) {
    const out = post({ ...payload, action, secret: props.get('SHARED_SECRET') });
    if (!out.ok) throw Object.assign(new Error(out.error), { code: out.code });
    return out;
  }

  /** ข้อมูลในแท็บเป็น object ตามหัวคอลัมน์ (ไว้ตรวจในเทสต์) */
  function table(name) {
    const sh = book.getSheetByName(name);
    if (!sh) return [];
    const [header = [], ...rows] = sh.data;
    return rows.filter((r) => (r || []).some((x) => x !== '')).map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ''])));
  }

  return { context, book, drive, props, locks, logs, post, call, table };
}

/** เปิด HTTP server ที่ทำตัวเหมือน Web App ที่ Deploy แล้ว คืน { url, close, ...createAppsScript() } */
export async function startAppsScriptEmulator(options = {}) {
  const gas = createAppsScript(options);
  const pending = new Map();
  const stats = { posts: 0, redirects: 0 };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (req.method === 'POST' && url.pathname === '/macros/s/emulator/exec') {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      stats.posts++;
      let reply;
      try {
        reply = JSON.stringify(gas.post(Buffer.concat(chunks).toString('utf8')));
      } catch (e) {
        // สคริปต์พังจริงๆ Google จะตอบหน้า HTML ไม่ใช่ JSON
        res.writeHead(500, { 'Content-Type': 'text/html' });
        res.end(`<html><body>Script error: ${String(e.message).replace(/[<>&]/g, '')}</body></html>`);
        return;
      }
      const key = crypto.randomBytes(8).toString('hex');
      pending.set(key, reply);
      stats.redirects++;
      res.writeHead(302, { Location: `/macros/echo?user_content_key=${key}` });
      res.end();
      return;
    }
    if (req.method === 'GET' && url.pathname === '/macros/echo') {
      const key = url.searchParams.get('user_content_key');
      const body = pending.get(key);
      pending.delete(key);
      if (!body) { res.writeHead(404, { 'Content-Type': 'text/html' }); res.end('<html>not found</html>'); return; }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(body);
      return;
    }
    if (req.method === 'GET' && url.pathname === '/macros/s/emulator/exec') {
      const out = gas.context.doGet({ parameter: {} });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(out.getContent());
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/html' });
    res.end('<html>not found</html>');
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  return {
    ...gas,
    stats,
    url: `http://127.0.0.1:${port}/macros/s/emulator/exec`,
    close: () => new Promise((r) => server.close(r)),
  };
}
