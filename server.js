/**
 * SmartStock Local Server (HAUI MVP v2.3)
 * - Runs locally on http://localhost:8766
 * - Real server-side Login, Session Token, RBAC, Atomic tx_id deduplication (reusing gas/Code.gs engine)
 * - Strict separation: LIVE writes to data/live-db.json; DEMO stays strictly in browser localStorage
 * - Serves /mobile-simulator.html for direct mobile viewport testing
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const engine = require('./gas/Code.gs');

const PORT = 8766;
const BASE_DIR = __dirname;
const LIVE_DB_PATH = path.join(BASE_DIR, 'data', 'live-db.json');
const BACKUP_DIR = path.join(BASE_DIR, 'data', 'backups');
const SEED_PATH = path.join(BASE_DIR, 'data', 'haui-dataset.json');

// AUD-04 fix: Whitelist chi cho phep phuc vu file frontend cong khai, chan hoan toan /data/*, /gas/*, /tests/*
const PUBLIC_FILES = new Set([
  'preview.html',
  'mobile-simulator.html',
  'qr-test-sheet.html',
  'logo-dark.svg',
  'logo-ngang.svg',
  'parallax3.jpg',
  'parallax6.jpg'
]);

const sessions = new Map();

function loadLiveDb() {
  if (!fs.existsSync(LIVE_DB_PATH)) {
    const seed = JSON.parse(fs.readFileSync(SEED_PATH, 'utf8'));
    seed.mode = 'LIVE';
    seed.kho.forEach((k) => { k.che_do_moi_truong = 'LIVE'; });
    seed.nguoi_dung = engine.DEFAULT_USERS.map((u) => Object.assign({}, u));
    seed.company_config = Object.assign({}, engine.DEFAULT_COMPANY_CONFIG);
    fs.writeFileSync(LIVE_DB_PATH, JSON.stringify(seed, null, 2), 'utf8');
  }
  const db = JSON.parse(fs.readFileSync(LIVE_DB_PATH, 'utf8'));
  db.mode = 'LIVE';
  db.server_today = engine.formatDateYMD(new Date());
  if (!Array.isArray(db.nguoi_dung) || !db.nguoi_dung.length) {
    db.nguoi_dung = engine.DEFAULT_USERS.map((u) => Object.assign({}, u));
  }
  if (!db.company_config) {
    db.company_config = Object.assign({}, engine.DEFAULT_COMPANY_CONFIG);
  }
  db.company = db.company_config.company_name || db.company || 'Công ty HAUI';
  return db;
}

function sanitizeStateForClient(db, user) {
  return {
    ...db,
    nguoi_dung: engine.sanitizeUsersForClient(db.nguoi_dung),
    user
  };
}

function createLocalBackup(db) {
  if (!fs.existsSync(BACKUP_DIR)) fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const ts = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const fileName = `live-db-backup-${ts}.json`;
  const fullPath = path.join(BACKUP_DIR, fileName);
  fs.writeFileSync(fullPath, JSON.stringify(db, null, 2), 'utf8');
  return { file_name: fileName, folder: 'data/backups' };
}

function saveLiveDb(db) {
  fs.writeFileSync(LIVE_DB_PATH, JSON.stringify(db, null, 2), 'utf8');
}

function sendJson(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => { data += chunk; });
    req.on('end', () => {
      try { resolve(data ? JSON.parse(data) : {}); }
      catch (e) { reject(new Error('JSON không hợp lệ')); }
    });
    req.on('error', reject);
  });
}

function getAuthUser(req) {
  const token = req.headers['x-auth-token'];
  if (!token || !sessions.has(token)) return null;
  return sessions.get(token);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.csv': 'text/csv; charset=utf-8'
};

const server = http.createServer(async (req, res) => {
  const urlPath = req.url.split('?')[0];

  // API: Login (AUD-03 & AUD-08: Doc nguoi dung tu DB, kiem tra SHA-256 + salt)
  if (req.method === 'POST' && urlPath === '/api/login') {
    try {
      const body = await readBody(req);
      const uName = String(body.username || '').trim().toLowerCase();
      const pwd = String(body.password || '');
      const db = loadLiveDb();
      const found = db.nguoi_dung.find(
        (u) => String(u.username).toLowerCase() === uName &&
          engine.verifyPassword(pwd, u.password_hash) &&
          String(u.trang_thai || 'ACTIVE') === 'ACTIVE'
      );
      if (!found) return sendJson(res, 401, { error: 'Sai tên đăng nhập, mật khẩu hoặc tài khoản đã bị khóa.' });
      if (String(found.password_hash || '').indexOf('sha256$') !== 0) {
        found.password_hash = engine.hashPassword(pwd);
        saveLiveDb(db);
      }
      const token = crypto.randomUUID();
      const userObj = { user_id: found.user_id, username: found.username, ho_ten: found.ho_ten, vai_tro: found.vai_tro };
      sessions.set(token, userObj);
      return sendJson(res, 200, { ok: true, token, user: userObj });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  // API: Get LIVE state
  if (req.method === 'GET' && urlPath === '/api/state') {
    const user = getAuthUser(req);
    if (!user) return sendJson(res, 401, { error: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.' });
    const db = loadLiveDb();
    return sendJson(res, 200, sanitizeStateForClient(db, user));
  }

  // API: Atomic Transaction (LIVE)
  if (req.method === 'POST' && urlPath === '/api/tx') {
    const user = getAuthUser(req);
    if (!user) return sendJson(res, 401, { error: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.' });
    try {
      const body = await readBody(req);
      const db = loadLiveDb();
      if (body.action === 'BACKUP_NOW') {
        engine.assertRolePermission(user, 'BACKUP_NOW');
        const bInfo = createLocalBackup(db);
        return sendJson(res, 200, {
          ok: true,
          backup: bInfo,
          message: 'Đã sao lưu dữ liệu LIVE: ' + bInfo.file_name,
          data: sanitizeStateForClient(db, user)
        });
      }
      const result = engine.executeAtomicStateOp(db, body.action, body.payload || {}, user);
      if (!result.idempotent) {
        saveLiveDb(result.state);
      }
      const fresh = loadLiveDb();
      return sendJson(res, 200, {
        ok: true,
        idempotent: Boolean(result.idempotent),
        message: result.message || null,
        ma_lo: result.ma_lo || null,
        ma_hang: result.ma_hang || null,
        ma_loai_hang: result.ma_loai_hang || null,
        so_chung_tu: result.so_chung_tu || null,
        voucher: result.voucher || null,
        imported: result.imported || 0,
        added: result.added || 0,
        skipped_errors: result.skipped_errors || [],
        data: sanitizeStateForClient(fresh, user)
      });
    } catch (err) {
      const status = /Từ chối quyền \(403\)/.test(err.message) ? 403 : 400;
      return sendJson(res, status, { error: err.message });
    }
  }

  // Static files — AUD-04 fix: Whitelist chi cho phep cac file frontend cong khai
  const relPath = urlPath === '/' ? 'preview.html' : urlPath.replace(/^\/+/, '');
  if (!PUBLIC_FILES.has(relPath)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('403 Forbidden: Không được phép truy cập trực tiếp tệp nội bộ.');
  }
  const filePath = path.join(BASE_DIR, relPath);
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Not found: ' + relPath);
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    res.end(data);
  });
});

server.listen(PORT, () => {
  console.log(`SmartStock Local Server running at http://localhost:${PORT}`);
  console.log(`Mobile Device Simulator at http://localhost:${PORT}/mobile-simulator.html`);
});
