/**
 * SmartStock MVP v2.3 — Cong ty HAUI (Google Apps Script Backend)
 * 8 bang loi: nguoi_dung, kho, vi_tri, mat_hang, lo_hang, phieu_nghiep_vu, giao_dich, ton_kho_hien_tai
 * Fixes included:
 * - BUG-01: Atomic transaction + tx_id idempotency deduplication
 * - BUG-02 & BUG-07: Reject duplicate SKU on ADD, lock SKU code on EDIT, log catalog changes to ledger
 * - BUG-03: Server-side Login authentication + Session token + Server-side RBAC enforcement
 * - BUG-04: DEMO stays strictly in browser sandbox; Google Sheets stores LIVE data only
 * - BUG-06: Clear structured error responses when stock/slot conflicts occur
 */

var TABLES = {
  USERS: 'nguoi_dung',
  CONFIG: 'cau_hinh_he_thong',
  WAREHOUSES: 'kho',
  LOCATORS: 'vi_tri',
  CATEGORIES: 'danh_muc_category',
  CATALOG: 'mat_hang',
  LOTS: 'lo_hang',
  DOCUMENTS: 'phieu_nghiep_vu',
  LEDGER: 'giao_dich',
  STOCK: 'ton_kho_hien_tai'
};

var TABLE_HEADERS = {
  nguoi_dung: ['user_id', 'username', 'password_hash', 'ho_ten', 'vai_tro', 'trang_thai'],
  cau_hinh_he_thong: ['key', 'value'],
  kho: ['kho_id', 'ma_kho', 'ten_kho', 'che_do_o', 'tang_so', 'ke_moi_tang', 'mo_ta', 'revision_uuid', 'che_do_moi_truong'],
  vi_tri: ['vi_tri_id', 'kho_id', 'ma_vi_tri', 'khu', 'ke', 'tang', 'o', 'che_do_o', 'trang_thai', 'ghi_chu'],
  danh_muc_category: ['ma_loai_hang', 'seg1', 'ten_nhom_1', 'seg2', 'ten_nhom_2', 'seg3', 'mo_ta', 'ngay_update'],
  mat_hang: ['sku_id', 'ma_hang', 'ma_loai_hang', 'ten_hang', 'nhom_kho', 'don_vi_tinh', 'quan_ly_hsd', 'ton_toi_thieu', 'nguong_ton_lau_ngay', 'gia_von_tham_chieu', 'quy_cach'],
  lo_hang: ['lo_id', 'ma_lo', 'kho_id', 'sku_id', 'ma_hang', 'ma_loai_hang', 'ten_hang', 'don_vi_tinh', 'vi_tri_id', 'so_lo_ncc', 'ngay_nhap', 'ngay_sx', 'han_su_dung', 'chat_luong', 'xuat_xu', 'so_luong_nhap', 'so_luong_ton', 'trang_thai', 'thong_so_bo_sung'],
  phieu_nghiep_vu: ['so_chung_tu', 'loai_phieu', 'ngay_chung_tu', 'thoi_gian_tao', 'trang_thai', 'nguoi_lap', 'bo_phan_don_vi', 'nguoi_nhan_ban_giao', 'ghi_chu', 'tong_so_luong', 'tong_gia_tri', 'chi_tiet_json', 'ly_do_huy', 'nguoi_huy', 'thoi_gian_huy'],
  giao_dich: ['tx_id', 'phieu_id', 'kho_id', 'loai_gd', 'lo_id', 'sku_id', 'ten_hang', 'vi_tri_tu', 'vi_tri_den', 'so_luong_thay_doi', 'dung_fifo', 'ly_do_lech_fifo', 'tx_goc_id', 'nguoi_thuc_hien', 'thoi_gian_gd'],
  ton_kho_hien_tai: ['kho_id', 'vi_tri_id', 'lo_id', 'sku_id', 'so_luong_ton', 'cap_nhat_luc']
};

var DEFAULT_COMPANY_CONFIG = {
  company_name: 'Công ty HAUI',
  department: 'Bộ phận Kho vận & Quản trị Chuỗi cung ứng',
  address: 'Số 298 Đường Cầu Diễn, Bắc Từ Liêm, Hà Nội',
  logo_url: ''
};

/**
 * Portable SHA-256 hex digest (hoat dong tren ca Google Apps Script & Node.js) — AUD-03 fix
 */
function sha256Hex_(input) {
  var str = String(input == null ? '' : input);
  if (typeof Utilities !== 'undefined' && Utilities.computeDigest) {
    var raw = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, str, Utilities.Charset.UTF_8);
    return raw.map(function (b) {
      var v = (b < 0 ? b + 256 : b).toString(16);
      return v.length === 1 ? '0' + v : v;
    }).join('');
  }
  if (typeof require === 'function') {
    var nodeCrypto = require('crypto');
    return nodeCrypto.createHash('sha256').update(str, 'utf8').digest('hex');
  }
  throw new Error('Không tìm thấy bộ băm SHA-256 trên môi trường hiện tại.');
}

function hashPassword(rawPassword, salt) {
  var s = String(salt || '').trim();
  if (!s) {
    s = (typeof Utilities !== 'undefined' && Utilities.getUuid)
      ? Utilities.getUuid().replace(/-/g, '').slice(0, 12)
      : ('ss' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8));
  }
  return 'sha256$' + s + '$' + sha256Hex_(s + ':' + String(rawPassword || ''));
}

function verifyPassword(rawPassword, storedHash) {
  var stored = String(storedHash || '');
  var raw = String(rawPassword || '');
  if (!stored) return false;
  if (stored.indexOf('sha256$') === 0) {
    var parts = stored.split('$');
    if (parts.length !== 3) return false;
    return sha256Hex_(parts[1] + ':' + raw) === parts[2];
  }
  // Tuong thich nguoc tai khoan cu chua hash -> se tu dong nang cap khi dang nhap thanh cong
  return stored === raw;
}

function sanitizeUsersForClient(users) {
  return (users || []).map(function (u) {
    return {
      user_id: u.user_id,
      username: u.username,
      ho_ten: u.ho_ten,
      vai_tro: u.vai_tro,
      trang_thai: u.trang_thai || 'ACTIVE'
    };
  });
}

var DEFAULT_USERS = [
  { user_id: 'U01', username: 'canh.dq', password_hash: hashPassword('123456', 'ss_canh_dq'), ho_ten: 'Đặng Quang Cảnh', vai_tro: 'ADMIN', trang_thai: 'ACTIVE' },
  { user_id: 'U02', username: 'liem.tdh', password_hash: hashPassword('123456', 'ss_liem_tdh'), ho_ten: 'Tô Đức Hồng Liêm', vai_tro: 'ADMIN', trang_thai: 'ACTIVE' },
  { user_id: 'U03', username: 'hoa.tt', password_hash: hashPassword('123456', 'ss_hoa_tt'), ho_ten: 'Thân Thị Hòa', vai_tro: 'MANAGER', trang_thai: 'ACTIVE' },
  { user_id: 'U04', username: 'han.nth', password_hash: hashPassword('123456', 'ss_han_nth'), ho_ten: 'Nguyễn Thị Hải Hân', vai_tro: 'KEEPER', trang_thai: 'ACTIVE' },
  { user_id: 'U05', username: 'chi.lk', password_hash: hashPassword('123456', 'ss_chi_lk'), ho_ten: 'Lê Kim Chi', vai_tro: 'KEEPER', trang_thai: 'ACTIVE' },
  { user_id: 'U06', username: 'bang.nx', password_hash: hashPassword('123456', 'ss_bang_nx'), ho_ten: 'Nguyễn Xuân Bằng', vai_tro: 'WORKER', trang_thai: 'ACTIVE' }
];

function doGet() {
  return HtmlService.createTemplateFromFile('Index')
    .evaluate()
    .setTitle('SmartStock — Quản trị Kho theo Lô (HAUI)')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, maximum-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/**
 * JSON API endpoint cho frontend HTTPS truc tiep (GitHub Pages / Vercel / Mobile Camera)
 * Dung text/plain POST (simple CORS request) de tranh preflight OPTIONS tren Google Apps Script
 */
function doPost(e) {
  var out;
  try {
    var raw = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    var body = JSON.parse(raw);
    var api = String(body.api || '').toLowerCase();
    if (api === 'login') {
      out = loginUser(body.username, body.password);
    } else if (api === 'state') {
      out = { ok: true, data: getAppState(body.token) };
    } else if (api === 'tx') {
      out = executeTransaction(body.token, body.action, body.payload || {});
    } else {
      out = { ok: false, error: 'Endpoint API không hợp lệ: ' + api };
    }
  } catch (err) {
    out = { ok: false, error: (err && err.message) ? err.message : String(err) };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

// ============================================================
// PURE ENGINE (Shared & Testable in Node.js)
// ============================================================

function formatDateYMD(val) {
  if (!val) return '';
  if (typeof val === 'string') {
    var s = val.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    var p = new Date(s);
    if (isNaN(p.getTime())) return '';
    val = p;
  }
  if (Object.prototype.toString.call(val) === '[object Date]' && !isNaN(val.getTime())) {
    return val.getFullYear() + '-' + ('0' + (val.getMonth() + 1)).slice(-2) + '-' + ('0' + val.getDate()).slice(-2);
  }
  return '';
}

function daysBetweenYMD(fromYmd, toYmd) {
  if (!fromYmd || !toYmd) return null;
  var a = fromYmd.split('-'), b = toYmd.split('-');
  if (a.length !== 3 || b.length !== 3) return null;
  return Math.round((Date.UTC(+b[0], +b[1] - 1, +b[2]) - Date.UTC(+a[0], +a[1] - 1, +a[2])) / 86400000);
}

function normalizeLot(raw) {
  var s = String(raw == null ? '' : raw).trim();
  if (s.toUpperCase().indexOf('LOT:') === 0) s = s.slice(4).trim();
  s = s.replace(/^[@+]+/, '').trim();
  return s;
}

function normalizeFifoFlag(val) {
  if (val === true) return 'TRUE';
  if (val === false) return 'FALSE';
  var u = String(val == null ? '' : val).trim().toUpperCase();
  if (u === 'TRUE') return 'TRUE';
  if (u === 'FALSE') return 'FALSE';
  return 'N/A';
}

/**
 * Sinh Ma hang 8 chu so tu Ma loai hang 3 lop (VD: 1.01.01 -> 10101001, 10101002...)
 */
function generateItemCodeFromCategory(maLoaiHang, existingItems) {
  var prefix = String(maLoaiHang || '').replace(/\./g, '').trim();
  if (!prefix) return '';
  var maxSeq = 0;
  (existingItems || []).forEach(function (m) {
    var code = String(m.ma_hang || '');
    if (code.indexOf(prefix) === 0 && code.length === prefix.length + 3) {
      var n = parseInt(code.slice(prefix.length), 10);
      if (!isNaN(n) && n > maxSeq) maxSeq = n;
    }
  });
  return prefix + ('000' + (maxSeq + 1)).slice(-3);
}

/**
 * Tu dong sinh ma Lot theo Ma hang + Ngay nhap + Chat luong: LOT-<MA_HANG>-YYYYMMDD-Q1-001
 */
function generateLotCode(maHangOrKho, ngayNhapYmd, existingLots, chatLuong) {
  var datePart = (formatDateYMD(ngayNhapYmd) || formatDateYMD(new Date())).replace(/-/g, '');
  var qTag = chatLuong === 'Loại 2' ? 'Q2' : (chatLuong === 'Chờ QC' ? 'QC' : 'Q1');
  var prefix = 'LOT-' + String(maHangOrKho || 'ITEM').toUpperCase() + '-' + datePart + '-' + qTag + '-';
  var maxSeq = 0;
  (existingLots || []).forEach(function (l) {
    var code = String(l.ma_lo || '');
    if (code.indexOf(prefix) === 0) {
      var n = parseInt(code.slice(prefix.length), 10);
      if (!isNaN(n) && n > maxSeq) maxSeq = n;
    }
  });
  return prefix + ('000' + (maxSeq + 1)).slice(-3);
}

function validateSlotForReceive(locators, lots, targetSlotId) {
  var slot = null;
  for (var i = 0; i < locators.length; i++) {
    if (String(locators[i].vi_tri_id) === String(targetSlotId)) {
      slot = locators[i];
      break;
    }
  }
  if (!slot) return { ok: false, message: 'Không tìm thấy vị trí ' + targetSlotId };
  if (slot.trang_thai === 'KHOA' || slot.trang_thai === 'NGUNG_DUNG') {
    return { ok: false, message: 'Vị trí ' + slot.ma_vi_tri + ' đang ở trạng thái ' + slot.trang_thai + ' (' + (slot.ghi_chu || 'không thể cất hàng') + ').' };
  }
  var activeInSlot = lots.filter(function (l) {
    return String(l.vi_tri_id) === String(targetSlotId) && Number(l.so_luong_ton) > 0 && l.trang_thai === 'CON_TON';
  });
  if (slot.che_do_o === 'SINGLE_LOT' && activeInSlot.length > 0) {
    return {
      ok: false,
      message: 'Khung kệ ' + slot.ma_vi_tri + ' (chế độ 1 Lô / 1 Khung kệ) đang chứa lô ' + activeInSlot[0].ma_lo + '. Hãy chọn khung kệ trống khác.'
    };
  }
  return { ok: true, slot: slot };
}

function checkFifoFefo(lots, catalog, targetMaLo) {
  var normId = normalizeLot(targetMaLo);
  var target = null;
  for (var i = 0; i < lots.length; i++) {
    if (String(lots[i].ma_lo) === normId) { target = lots[i]; break; }
  }
  if (!target) {
    return { compliant: false, mode: 'FIFO', recommendedLot: null, olderLots: [], message: 'Không tìm thấy mã lô ' + normId };
  }
  var sku = null;
  for (var j = 0; j < catalog.length; j++) {
    if (String(catalog[j].sku_id) === String(target.sku_id)) { sku = catalog[j]; break; }
  }
  var useFefo = Boolean(sku && (sku.quan_ly_hsd === true || String(sku.quan_ly_hsd).toUpperCase() === 'TRUE'));
  var mode = useFefo ? 'FEFO/FIFO' : 'FIFO';

  var candidates = lots.filter(function (l) {
    return String(l.sku_id) === String(target.sku_id) &&
      String(l.kho_id) === String(target.kho_id) &&
      Number(l.so_luong_ton) > 0 &&
      l.trang_thai === 'CON_TON';
  });

  function sortKey(l) {
    var rec = formatDateYMD(l.ngay_nhap) || '9999-12-31';
    if (useFefo) {
      var exp = formatDateYMD(l.han_su_dung) || '9999-12-31';
      return exp + '|' + rec;
    }
    return rec;
  }

  candidates.sort(function (a, b) {
    var ka = sortKey(a), kb = sortKey(b);
    if (ka < kb) return -1;
    if (ka > kb) return 1;
    return String(a.ma_lo).localeCompare(String(b.ma_lo));
  });

  var targetKey = sortKey(target);
  var olderLots = candidates.filter(function (l) {
    return l.ma_lo !== target.ma_lo && sortKey(l) < targetKey;
  });

  if (olderLots.length > 0) {
    var recLot = olderLots[0];
    return {
      compliant: false, mode: mode, recommendedLot: recLot, olderLots: olderLots,
      message: 'Cảnh báo xuất lệch ' + mode + '! Đang còn lô ưu tiên hơn: ' + recLot.ma_lo +
        ' tại ' + recLot.vi_tri_id + ' (Nhập: ' + formatDateYMD(recLot.ngay_nhap) +
        (recLot.han_su_dung ? ', HSD: ' + formatDateYMD(recLot.han_su_dung) : '') +
        ', Tồn: ' + recLot.so_luong_ton + ' ' + recLot.don_vi_tinh + ').'
    };
  }
  return {
    compliant: true, mode: mode, recommendedLot: target, olderLots: [],
    message: 'Đúng thứ tự ' + mode + ' — đây là lô ưu tiên xuất đầu tiên của mã ' + target.ma_hang + '.'
  };
}

function canCancelWrongReceive(ledger, maLo) {
  return !ledger.some(function (t) {
    return String(t.lo_id) === String(maLo) && (t.loai_gd === 'XUAT' || t.loai_gd === 'CHUYEN_VI_TRI');
  });
}

function generateSequentialVoucherNo(loaiPhieu, ngayYmd, existingVouchers) {
  var prefix = String(loaiPhieu).toUpperCase() === 'NHAP' ? 'PN' : 'PX';
  var ymd = formatDateYMD(ngayYmd) || formatDateYMD(new Date());
  var ym = ymd.replace(/-/g, '').slice(0, 6);
  var base = prefix + '-' + ym + '-';
  var maxSeq = 0;
  (existingVouchers || []).forEach(function (v) {
    var code = String(v.so_chung_tu || '');
    if (code.indexOf(base) === 0) {
      var n = parseInt(code.slice(base.length), 10);
      if (!isNaN(n) && n > maxSeq) maxSeq = n;
    }
  });
  return base + ('0000' + (maxSeq + 1)).slice(-4);
}

/**
 * Kiem tra phan quyen RBAC phia may chu (BUG-03 fix).
 */
function assertRolePermission(user, action) {
  if (!user || !user.vai_tro) {
    throw new Error('Phiên đăng nhập không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.');
  }
  var role = String(user.vai_tro).toUpperCase();
  if (action === 'ADJUST' && role !== 'ADMIN' && role !== 'MANAGER') {
    throw new Error('Từ chối quyền (403): Chỉ MANAGER hoặc ADMIN mới được duyệt điều chỉnh kiểm kê.');
  }
  if ((action === 'ADD_CATEGORY' || action === 'ADD_SKU' || action === 'EDIT_SKU' || action === 'CANCEL_WRONG_RECEIVE' || action === 'CANCEL_VOUCHER' || action === 'BULK_IMPORT') && role === 'WORKER') {
    throw new Error('Từ chối quyền (403): Vai trò WORKER không được phép thực hiện thao tác ' + action + '.');
  }
  if ((action === 'CUTOVER_LIVE' || action === 'MANAGE_WAREHOUSE' || action === 'RESET_LIVE_SEED' ||
       action === 'USER_UPSERT' || action === 'USER_TOGGLE_ACTIVE' || action === 'USER_RESET_PASSWORD' ||
       action === 'UPDATE_COMPANY_CONFIG' || action === 'BACKUP_NOW') && role !== 'ADMIN') {
    throw new Error('Từ chối quyền (403): Chỉ ADMIN mới được phép thực hiện thao tác ' + action + '.');
  }
}

/**
 * Kiem tra chong ghi trung tx_id cho ca giao dich le (=== txId) va gom phieu / huy phieu (txId + '-1', '-2'...) — AUD-01 fix
 */
function isTxIdRecorded(state, txId) {
  if (!txId) return false;
  var prefix = txId + '-';
  return (state.giao_dich || []).some(function (t) {
    var tid = String(t.tx_id || '');
    return tid === txId || tid.indexOf(prefix) === 0;
  });
}

/**
 * Xu ly giao dich nguyen tu (BUG-01, BUG-02, BUG-03, BUG-06, BUG-07, AUD-01, AUD-03, AUD-05, AUD-08).
 */
function executeAtomicStateOp(state, action, payload, authUser) {
  assertRolePermission(authUser, action);

  var txId = payload && payload.tx_id ? String(payload.tx_id).trim() : '';
  if (isTxIdRecorded(state, txId)) {
    return { ok: true, idempotent: true, message: 'Giao dịch đã được ghi nhận trước đó (chống ghi trùng).', state: state };
  }

  var nowIso = new Date().toISOString();
  var operator = authUser.ho_ten + ' (' + authUser.vai_tro + ')';

  if (action === 'RECEIVE') {
    var slotCheck = validateSlotForReceive(state.vi_tri, state.lo_hang, payload.vi_tri_id);
    if (!slotCheck.ok) throw new Error(slotCheck.message);
    var sku = state.mat_hang.filter(function (m) { return m.sku_id === payload.sku_id; })[0];
    if (!sku) throw new Error('Không tìm thấy mã hàng ' + payload.sku_id);
    var qty = Number(payload.qty);
    if (!(qty > 0)) throw new Error('Số lượng nhập phải lớn hơn 0.');
    var recDate = formatDateYMD(payload.ngay_nhap) || formatDateYMD(new Date());
    var mfgDate = formatDateYMD(payload.ngay_sx) || recDate;
    var quality = String(payload.chat_luong || 'Loại 1').trim();
    var origin = String(payload.xuat_xu || 'ND').trim();
    var targetKhoId = slotCheck.slot.kho_id; // Tach biet Locator: lay kho theo vi tri thuc te!

    var customLot = payload.custom_ma_lo ? normalizeLot(payload.custom_ma_lo) : '';
    var maLo = customLot || generateLotCode(sku.ma_hang, recDate, state.lo_hang, quality);
    if (state.lo_hang.some(function (l) { return String(l.ma_lo).toUpperCase() === maLo.toUpperCase(); })) {
      throw new Error('Mã Lot "' + maLo + '" đã tồn tại trong hệ thống! Vui lòng nhập mã Lot khác hoặc để hệ thống tự sinh.');
    }

    if (!state.phieu_nghiep_vu) state.phieu_nghiep_vu = [];
    var pnNo = generateSequentialVoucherNo('NHAP', recDate, state.phieu_nghiep_vu);
    var unitPriceIn = Number(sku.gia_von_tham_chieu) || 0;
    var hsdFinal = sku.quan_ly_hsd ? formatDateYMD(payload.han_su_dung) : '';

    state.lo_hang.push({
      lo_id: maLo, ma_lo: maLo, kho_id: targetKhoId, sku_id: sku.sku_id, ma_hang: sku.ma_hang,
      ma_loai_hang: sku.ma_loai_hang || '',
      ten_hang: sku.ten_hang, don_vi_tinh: sku.don_vi_tinh, vi_tri_id: payload.vi_tri_id,
      so_lo_ncc: String(payload.so_lo_ncc || ''), ngay_nhap: recDate, ngay_sx: mfgDate,
      han_su_dung: hsdFinal, chat_luong: quality, xuat_xu: origin,
      so_luong_nhap: qty, so_luong_ton: qty, trang_thai: 'CON_TON',
      thong_so_bo_sung: String(payload.thong_so_bo_sung || sku.quy_cach || '')
    });
    slotCheck.slot.trang_thai = 'DANG_CHUA';
    var inDetail = [{
      ma_lo: maLo, sku_id: sku.sku_id, ma_hang: sku.ma_hang, ten_hang: sku.ten_hang,
      don_vi_tinh: sku.don_vi_tinh, kho_id: targetKhoId, vi_tri_id: payload.vi_tri_id,
      so_luong: qty, don_gia: unitPriceIn, thanh_tien: qty * unitPriceIn,
      ngay_sx: mfgDate, han_su_dung: hsdFinal, chat_luong: quality, xuat_xu: origin,
      dung_fifo: 'N/A', ly_do_lech_fifo: ''
    }];
    state.phieu_nghiep_vu.push({
      so_chung_tu: pnNo, loai_phieu: 'NHAP', ngay_chung_tu: recDate, thoi_gian_tao: nowIso,
      trang_thai: 'COMPLETED', nguoi_lap: operator,
      bo_phan_don_vi: String(payload.so_lo_ncc || 'Nhà cung cấp / Nhập nhanh'),
      nguoi_nhan_ban_giao: authUser.ho_ten, ghi_chu: String(payload.thong_so_bo_sung || 'Nhập nhanh 1 lô'),
      tong_so_luong: qty, tong_gia_tri: qty * unitPriceIn,
      chi_tiet: inDetail, chi_tiet_json: JSON.stringify(inDetail),
      ly_do_huy: '', nguoi_huy: '', thoi_gian_huy: ''
    });
    state.giao_dich.push({
      tx_id: txId || ('TX-IN-' + Date.now()), phieu_id: pnNo,
      kho_id: targetKhoId, loai_gd: 'NHAP', lo_id: maLo, sku_id: sku.sku_id, ten_hang: sku.ten_hang,
      vi_tri_tu: 'NCC', vi_tri_den: payload.vi_tri_id, so_luong_thay_doi: qty,
      dung_fifo: 'N/A', ly_do_lech_fifo: quality + ' • ' + origin + (mfgDate ? ' • NSX ' + mfgDate : ''),
      tx_goc_id: '', nguoi_thuc_hien: operator, thoi_gian_gd: nowIso
    });
    return { ok: true, ma_lo: maLo, so_chung_tu: pnNo, state: state };
  }

  if (action === 'ISSUE') {
    var lot = state.lo_hang.filter(function (l) { return l.ma_lo === payload.ma_lo; })[0];
    if (!lot || lot.trang_thai !== 'CON_TON' || Number(lot.so_luong_ton) <= 0) {
      throw new Error('Lô ' + payload.ma_lo + ' đã hết tồn kho hoặc không khả dụng. Hệ thống sẽ tự động đồng bộ lại tồn kho mới nhất.');
    }
    var outQty = Number(payload.qty);
    if (!(outQty > 0)) throw new Error('Số lượng xuất phải lớn hơn 0.');
    if (outQty > Number(lot.so_luong_ton)) {
      throw new Error('Không đủ tồn kho: lô ' + lot.ma_lo + ' hiện chỉ còn ' + lot.so_luong_ton + ' ' + lot.don_vi_tinh + ' (yêu cầu xuất ' + outQty + '). Vui lòng đồng bộ lại.');
    }
    var fifo = checkFifoFefo(state.lo_hang, state.mat_hang, lot.ma_lo);
    var reason = String(payload.ly_do_lech_fifo || '').trim();
    if (!fifo.compliant && !reason) throw new Error('Bắt buộc nhập lý do xuất lệch ' + fifo.mode + '.');
    if (!state.phieu_nghiep_vu) state.phieu_nghiep_vu = [];
    var outDate = formatDateYMD(new Date());
    var pxNo = generateSequentialVoucherNo('XUAT', outDate, state.phieu_nghiep_vu);
    var skuOut = (state.mat_hang || []).filter(function (m) { return m.sku_id === lot.sku_id; })[0] || {};
    var unitPriceOut = Number(skuOut.gia_von_tham_chieu) || 0;

    lot.so_luong_ton = Number(lot.so_luong_ton) - outQty;
    if (lot.so_luong_ton <= 0) {
      lot.trang_thai = 'DA_XUAT_HET';
      var stillHas = state.lo_hang.some(function (l) { return l.vi_tri_id === lot.vi_tri_id && l.trang_thai === 'CON_TON' && Number(l.so_luong_ton) > 0; });
      if (!stillHas) {
        state.vi_tri.forEach(function (v) { if (v.vi_tri_id === lot.vi_tri_id && v.trang_thai !== 'KHOA') v.trang_thai = 'TRONG'; });
      }
    }
    var outDetail = [{
      ma_lo: lot.ma_lo, sku_id: lot.sku_id, ma_hang: lot.ma_hang, ten_hang: lot.ten_hang,
      don_vi_tinh: lot.don_vi_tinh, kho_id: lot.kho_id, vi_tri_id: lot.vi_tri_id,
      so_luong: outQty, don_gia: unitPriceOut, thanh_tien: outQty * unitPriceOut,
      ngay_sx: lot.ngay_sx || '', han_su_dung: lot.han_su_dung || '',
      chat_luong: lot.chat_luong || 'Loại 1', xuat_xu: lot.xuat_xu || 'ND',
      dung_fifo: fifo.compliant ? 'TRUE' : 'FALSE', ly_do_lech_fifo: fifo.compliant ? '' : reason
    }];
    state.phieu_nghiep_vu.push({
      so_chung_tu: pxNo, loai_phieu: 'XUAT', ngay_chung_tu: outDate, thoi_gian_tao: nowIso,
      trang_thai: 'COMPLETED', nguoi_lap: operator,
      bo_phan_don_vi: String(payload.vi_tri_den || 'XUAT_SAN_XUAT'),
      nguoi_nhan_ban_giao: String(payload.nguoi_nhan_ban_giao || payload.vi_tri_den || 'Bộ phận nhận'),
      ghi_chu: fifo.compliant ? 'Xuất nhanh 1 lô' : ('Xuất nhanh lệch FIFO: ' + reason),
      tong_so_luong: outQty, tong_gia_tri: outQty * unitPriceOut,
      chi_tiet: outDetail, chi_tiet_json: JSON.stringify(outDetail),
      ly_do_huy: '', nguoi_huy: '', thoi_gian_huy: ''
    });
    state.giao_dich.push({
      tx_id: txId || ('TX-OUT-' + Date.now()), phieu_id: pxNo,
      kho_id: lot.kho_id, loai_gd: 'XUAT', lo_id: lot.ma_lo, sku_id: lot.sku_id, ten_hang: lot.ten_hang,
      vi_tri_tu: lot.vi_tri_id, vi_tri_den: String(payload.vi_tri_den || 'XUAT_SAN_XUAT'),
      so_luong_thay_doi: -outQty, dung_fifo: fifo.compliant ? 'TRUE' : 'FALSE',
      ly_do_lech_fifo: fifo.compliant ? '' : reason, tx_goc_id: '', nguoi_thuc_hien: operator, thoi_gian_gd: nowIso
    });
    return { ok: true, fifo: fifo, so_chung_tu: pxNo, state: state };
  }

  if (action === 'MOVE') {
    var mLot = state.lo_hang.filter(function (l) { return l.ma_lo === payload.ma_lo; })[0];
    if (!mLot || mLot.trang_thai !== 'CON_TON') throw new Error('Lô ' + payload.ma_lo + ' không tồn tại hoặc đã xuất hết.');
    var destCheck = validateSlotForReceive(state.vi_tri, state.lo_hang, payload.to_slot);
    if (!destCheck.ok) throw new Error(destCheck.message);
    var oldSlot = mLot.vi_tri_id;
    mLot.vi_tri_id = payload.to_slot;
    mLot.kho_id = destCheck.slot.kho_id; // Linh hoat chuyen vi tri ke ca sang kho khac!
    destCheck.slot.trang_thai = 'DANG_CHUA';
    var oldStill = state.lo_hang.some(function (l) { return l.vi_tri_id === oldSlot && l.trang_thai === 'CON_TON' && Number(l.so_luong_ton) > 0; });
    if (!oldStill) {
      state.vi_tri.forEach(function (v) { if (v.vi_tri_id === oldSlot && v.trang_thai !== 'KHOA') v.trang_thai = 'TRONG'; });
    }
    state.giao_dich.push({
      tx_id: txId || ('TX-MV-' + Date.now()), phieu_id: payload.phieu_id || ('PC-' + Date.now()),
      kho_id: mLot.kho_id, loai_gd: 'CHUYEN_VI_TRI', lo_id: mLot.ma_lo, sku_id: mLot.sku_id, ten_hang: mLot.ten_hang,
      vi_tri_tu: oldSlot, vi_tri_den: payload.to_slot, so_luong_thay_doi: 0,
      dung_fifo: 'N/A', ly_do_lech_fifo: String(payload.reason || ''), tx_goc_id: '', nguoi_thuc_hien: operator, thoi_gian_gd: nowIso
    });
    return { ok: true, state: state };
  }

  if (action === 'CANCEL_WRONG_RECEIVE') {
    var cLot = state.lo_hang.filter(function (l) { return l.ma_lo === payload.ma_lo; })[0];
    if (!cLot || cLot.trang_thai !== 'CON_TON') throw new Error('Lô không ở trạng thái CON_TON.');
    if (!canCancelWrongReceive(state.giao_dich, cLot.ma_lo)) {
      throw new Error('Không thể hủy vì lô đã phát sinh giao dịch xuất hoặc chuyển vị trí.');
    }
    var oldQty = Number(cLot.so_luong_ton);
    cLot.so_luong_ton = 0;
    cLot.trang_thai = 'DA_HUY';
    var cStill = state.lo_hang.some(function (l) { return l.vi_tri_id === cLot.vi_tri_id && l.trang_thai === 'CON_TON' && Number(l.so_luong_ton) > 0; });
    if (!cStill) {
      state.vi_tri.forEach(function (v) { if (v.vi_tri_id === cLot.vi_tri_id && v.trang_thai !== 'KHOA') v.trang_thai = 'TRONG'; });
    }
    state.giao_dich.push({
      tx_id: txId || ('TX-CAN-' + Date.now()), phieu_id: payload.phieu_id || ('PH-' + Date.now()),
      kho_id: cLot.kho_id, loai_gd: 'HUY_NHAP_SAI', lo_id: cLot.ma_lo, sku_id: cLot.sku_id, ten_hang: cLot.ten_hang,
      vi_tri_tu: cLot.vi_tri_id, vi_tri_den: 'HUY_NHAP_SAI', so_luong_thay_doi: -oldQty,
      dung_fifo: 'N/A', ly_do_lech_fifo: String(payload.reason || 'Hủy nhập sai'), tx_goc_id: 'TX-INIT-' + cLot.ma_lo,
      nguoi_thuc_hien: operator, thoi_gian_gd: nowIso
    });
    return { ok: true, state: state };
  }

  if (action === 'ADJUST') {
    var aLot = state.lo_hang.filter(function (l) { return l.ma_lo === payload.ma_lo; })[0];
    if (!aLot) throw new Error('Không tìm thấy lô ' + payload.ma_lo);
    var realQty = Number(payload.real_qty);
    if (isNaN(realQty) || realQty < 0) throw new Error('Số lượng kiểm kê không hợp lệ.');
    var diff = realQty - Number(aLot.so_luong_ton);
    if (diff === 0) throw new Error('Tồn thực tế khớp hệ thống.');
    aLot.so_luong_ton = realQty;
    if (realQty <= 0) aLot.trang_thai = 'DA_XUAT_HET';
    state.giao_dich.push({
      tx_id: txId || ('TX-ADJ-' + Date.now()), phieu_id: payload.phieu_id || ('KK-' + Date.now()),
      kho_id: aLot.kho_id, loai_gd: 'DIEU_CHINH', lo_id: aLot.ma_lo, sku_id: aLot.sku_id, ten_hang: aLot.ten_hang,
      vi_tri_tu: aLot.vi_tri_id, vi_tri_den: aLot.vi_tri_id, so_luong_thay_doi: diff,
      dung_fifo: 'N/A', ly_do_lech_fifo: String(payload.reason || ''), tx_goc_id: '',
      nguoi_thuc_hien: operator, thoi_gian_gd: nowIso
    });
    return { ok: true, state: state };
  }

  // ADD_CATEGORY: 3-segment Category (seg1.seg2.seg3 -> ma_loai_hang)
  if (action === 'ADD_CATEGORY') {
    var s1 = String(payload.seg1 || '').trim();
    var s2 = ('00' + String(payload.seg2 || '').trim()).slice(-2);
    var s3 = ('00' + String(payload.seg3 || '').trim()).slice(-2);
    if (!/^\d$/.test(s1) || !/^\d{2}$/.test(s2) || !/^\d{2}$/.test(s3)) {
      throw new Error('Mã nhóm 1 phải gồm 1 chữ số, Mã nhóm 2 và Segment 3 gồm 2 chữ số (VD: 1, 06, 01).');
    }
    var catCode = s1 + '.' + s2 + '.' + s3;
    if (!state.danh_muc_category) state.danh_muc_category = [];
    if (state.danh_muc_category.some(function (c) { return c.ma_loai_hang === catCode; })) {
      throw new Error('Mã loại hàng "' + catCode + '" đã tồn tại trong Danh mục Category!');
    }
    var catObj = {
      ma_loai_hang: catCode,
      seg1: s1, ten_nhom_1: String(payload.ten_nhom_1 || '').trim(),
      seg2: s2, ten_nhom_2: String(payload.ten_nhom_2 || '').trim(),
      seg3: s3, mo_ta: String(payload.mo_ta || '').trim(),
      ngay_update: formatDateYMD(new Date())
    };
    state.danh_muc_category.push(catObj);
    state.giao_dich.push({
      tx_id: txId || ('TX-CAT-' + Date.now()), phieu_id: 'CAT-NEW', kho_id: 'ALL',
      loai_gd: 'THEM_CATEGORY', lo_id: catCode, sku_id: catCode, ten_hang: catObj.mo_ta || catObj.ten_nhom_2,
      vi_tri_tu: 'CATEGORY', vi_tri_den: catCode, so_luong_thay_doi: 0,
      dung_fifo: 'N/A', ly_do_lech_fifo: 'Thêm mã loại hàng ' + catCode + ' (' + catObj.ten_nhom_1 + ' > ' + catObj.ten_nhom_2 + ')',
      tx_goc_id: '', nguoi_thuc_hien: operator, thoi_gian_gd: nowIso
    });
    return { ok: true, ma_loai_hang: catCode, state: state };
  }

  // BUG-02 & BUG-07 fix + Auto 8-digit Item Code from ma_loai_hang
  if (action === 'ADD_SKU') {
    var catCodeIn = String(payload.ma_loai_hang || '').trim();
    var newCode = String(payload.ma_hang || '').trim().toUpperCase();
    if (!newCode && catCodeIn) {
      newCode = generateItemCodeFromCategory(catCodeIn, state.mat_hang);
    }
    var newName = String(payload.ten_hang || '').trim();
    if (!newCode || !newName) throw new Error('Vui lòng chọn Mã loại hàng (Category) và nhập Tên hàng.');
    var dup = state.mat_hang.some(function (m) { return String(m.ma_hang).toUpperCase() === newCode; });
    if (dup) {
      throw new Error('Mã SKU "' + newCode + '" đã tồn tại trong Catalog! Không cho phép thêm trùng để tránh ghi đè dữ liệu cũ. Hãy dùng chức năng "Sửa".');
    }
    var newItem = {
      sku_id: newCode, ma_hang: newCode, ma_loai_hang: catCodeIn, ten_hang: newName,
      nhom_kho: payload.nhom_kho || 'K1',
      don_vi_tinh: String(payload.don_vi_tinh || 'cái').trim(),
      quan_ly_hsd: Boolean(payload.quan_ly_hsd),
      ton_toi_thieu: Number(payload.ton_toi_thieu) || 0,
      nguong_ton_lau_ngay: Number(payload.nguong_ton_lau_ngay) || 60,
      gia_von_tham_chieu: Number(payload.gia_von_tham_chieu) || 0,
      quy_cach: String(payload.quy_cach || '').trim()
    };
    state.mat_hang.push(newItem);
    state.giao_dich.push({
      tx_id: txId || ('TX-SKU-ADD-' + Date.now()), phieu_id: 'CAT-ADD', kho_id: newItem.nhom_kho,
      loai_gd: 'THEM_SKU', lo_id: newCode, sku_id: newCode, ten_hang: newName,
      vi_tri_tu: 'CATALOG', vi_tri_den: catCodeIn || newItem.nhom_kho, so_luong_thay_doi: 0,
      dung_fifo: 'N/A', ly_do_lech_fifo: 'Thêm mới SKU (' + catCodeIn + '): ĐVT=' + newItem.don_vi_tinh + ', Giá vốn=' + newItem.gia_von_tham_chieu,
      tx_goc_id: '', nguoi_thuc_hien: operator, thoi_gian_gd: nowIso
    });
    return { ok: true, ma_hang: newCode, state: state };
  }

  if (action === 'EDIT_SKU') {
    var editCode = String(payload.sku_id || '').trim().toUpperCase();
    var idx = -1;
    for (var k = 0; k < state.mat_hang.length; k++) {
      if (String(state.mat_hang[k].sku_id).toUpperCase() === editCode) { idx = k; break; }
    }
    if (idx < 0) throw new Error('Không tìm thấy mã SKU "' + editCode + '" để cập nhật.');
    var prev = state.mat_hang[idx];
    var updated = {
      sku_id: prev.sku_id,
      ma_hang: prev.ma_hang, // Locked (BUG-07)
      ma_loai_hang: prev.ma_loai_hang || payload.ma_loai_hang || '',
      ten_hang: String(payload.ten_hang || prev.ten_hang).trim(),
      nhom_kho: payload.nhom_kho || prev.nhom_kho,
      don_vi_tinh: String(payload.don_vi_tinh || prev.don_vi_tinh).trim(),
      quan_ly_hsd: Boolean(payload.quan_ly_hsd),
      ton_toi_thieu: Number(payload.ton_toi_thieu) || 0,
      nguong_ton_lau_ngay: Number(payload.nguong_ton_lau_ngay) || 60,
      gia_von_tham_chieu: Number(payload.gia_von_tham_chieu) || 0,
      quy_cach: String(payload.quy_cach || '').trim()
    };
    state.mat_hang[idx] = updated;
    state.giao_dich.push({
      tx_id: txId || ('TX-SKU-EDIT-' + Date.now()), phieu_id: 'CAT-EDIT', kho_id: updated.nhom_kho,
      loai_gd: 'SUA_SKU', lo_id: updated.ma_hang, sku_id: updated.sku_id, ten_hang: updated.ten_hang,
      vi_tri_tu: 'CATALOG', vi_tri_den: updated.ma_loai_hang || updated.nhom_kho, so_luong_thay_doi: 0,
      dung_fifo: 'N/A', ly_do_lech_fifo: 'Sửa SKU: [' + prev.ten_hang + ' / ' + prev.gia_von_tham_chieu + '] -> [' + updated.ten_hang + ' / ' + updated.gia_von_tham_chieu + ']',
      tx_goc_id: '', nguoi_thuc_hien: operator, thoi_gian_gd: nowIso
    });
    return { ok: true, state: state };
  }

  // CREATE_VOUCHER: Batch Staging (Soan hang gom chung 1 so chung tu lien tuc PN/PX)
  if (action === 'CREATE_VOUCHER') {
    var vType = String(payload.loai_phieu || '').toUpperCase();
    if (vType !== 'NHAP' && vType !== 'XUAT') throw new Error('Loại phiếu phải là NHAP hoặc XUAT.');
    var recipient = String(payload.nguoi_nhan_ban_giao || '').trim();
    if (!recipient) throw new Error('Vui lòng nhập họ tên Người nhận bàn giao (bắt buộc trên phiếu).');
    var items = Array.isArray(payload.items) ? payload.items : [];
    if (!items.length) throw new Error('Danh sách soạn hàng đang trống. Vui lòng thêm ít nhất 1 dòng hàng.');
    if (!state.phieu_nghiep_vu) state.phieu_nghiep_vu = [];

    var vDate = formatDateYMD(payload.ngay_chung_tu) || formatDateYMD(new Date());
    var soChungTu = generateSequentialVoucherNo(vType, vDate, state.phieu_nghiep_vu);
    var dept = String(payload.bo_phan_don_vi || '').trim() || (vType === 'NHAP' ? 'Nhà cung cấp / Bộ phận Mua hàng' : 'Bộ phận Sản xuất / Sử dụng');
    var note = String(payload.ghi_chu || '').trim();

    var skuById = {};
    (state.mat_hang || []).forEach(function (m) { skuById[m.sku_id] = m; });

    if (vType === 'XUAT') {
      var plannedOutByLot = {};
      for (var i = 0; i < items.length; i++) {
        var line = items[i];
        var lotObj = state.lo_hang.filter(function (l) { return l.ma_lo === line.ma_lo; })[0];
        if (!lotObj || lotObj.trang_thai !== 'CON_TON' || Number(lotObj.so_luong_ton) <= 0) {
          throw new Error('Dòng ' + (i + 1) + ': Lô ' + line.ma_lo + ' đã hết tồn hoặc không khả dụng.');
        }
        var qOut = Number(line.qty);
        if (!(qOut > 0)) throw new Error('Dòng ' + (i + 1) + ': Số lượng xuất phải lớn hơn 0.');
        plannedOutByLot[lotObj.ma_lo] = (plannedOutByLot[lotObj.ma_lo] || 0) + qOut;
        if (plannedOutByLot[lotObj.ma_lo] > Number(lotObj.so_luong_ton)) {
          throw new Error('Dòng ' + (i + 1) + ': Tổng số lượng soạn cho lô ' + lotObj.ma_lo + ' (' + plannedOutByLot[lotObj.ma_lo] + ') vượt quá tồn thực tế (' + lotObj.so_luong_ton + ').');
        }
        var fCheck = checkFifoFefo(state.lo_hang, state.mat_hang, lotObj.ma_lo);
        if (!fCheck.compliant && !String(line.ly_do_lech_fifo || '').trim()) {
          throw new Error('Dòng ' + (i + 1) + ': Lô ' + lotObj.ma_lo + ' xuất lệch ' + fCheck.mode + ', bắt buộc nhập lý do.');
        }
      }
    } else {
      var usedSingleSlots = {};
      var usedLotCodes = {};
      for (var j = 0; j < items.length; j++) {
        var rLine = items[j];
        var sChk = validateSlotForReceive(state.vi_tri, state.lo_hang, rLine.vi_tri_id);
        if (!sChk.ok) throw new Error('Dòng ' + (j + 1) + ': ' + sChk.message);
        if (sChk.slot.che_do_o === 'SINGLE_LOT') {
          if (usedSingleSlots[rLine.vi_tri_id]) {
            throw new Error('Dòng ' + (j + 1) + ': Ô kệ ' + rLine.vi_tri_id + ' là SINGLE_LOT, không thể soạn 2 lô cùng vào 1 kệ.');
          }
          usedSingleSlots[rLine.vi_tri_id] = true;
        }
        if (!skuById[rLine.sku_id]) throw new Error('Dòng ' + (j + 1) + ': Không tìm thấy mã hàng ' + rLine.sku_id);
        if (!(Number(rLine.qty) > 0)) throw new Error('Dòng ' + (j + 1) + ': Số lượng nhập phải lớn hơn 0.');
        var cLotCode = rLine.custom_ma_lo ? normalizeLot(rLine.custom_ma_lo) : '';
        if (cLotCode) {
          var upCode = cLotCode.toUpperCase();
          if (usedLotCodes[upCode] || state.lo_hang.some(function (l) { return String(l.ma_lo).toUpperCase() === upCode; })) {
            throw new Error('Dòng ' + (j + 1) + ': Mã Lot "' + cLotCode + '" bị trùng.');
          }
          usedLotCodes[upCode] = true;
        }
      }
    }

    var details = [];
    var totalQty = 0;
    var totalVal = 0;

    for (var idx = 0; idx < items.length; idx++) {
      var it = items[idx];
      var lineTxId = (txId || ('TX-V-' + Date.now())) + '-' + (idx + 1);
      if (vType === 'XUAT') {
        var tLot = state.lo_hang.filter(function (l) { return l.ma_lo === it.ma_lo; })[0];
        var qX = Number(it.qty);
        var fifoX = checkFifoFefo(state.lo_hang, state.mat_hang, tLot.ma_lo);
        var skuX = skuById[tLot.sku_id] || {};
        var unitPriceX = Number(skuX.gia_von_tham_chieu) || 0;
        var lineValX = qX * unitPriceX;

        tLot.so_luong_ton = Number(tLot.so_luong_ton) - qX;
        if (tLot.so_luong_ton <= 0) {
          tLot.so_luong_ton = 0;
          tLot.trang_thai = 'DA_XUAT_HET';
          var stillInSlot = state.lo_hang.some(function (l) { return l.vi_tri_id === tLot.vi_tri_id && l.trang_thai === 'CON_TON' && Number(l.so_luong_ton) > 0; });
          if (!stillInSlot) {
            state.vi_tri.forEach(function (v) { if (v.vi_tri_id === tLot.vi_tri_id && v.trang_thai !== 'KHOA') v.trang_thai = 'TRONG'; });
          }
        }
        state.giao_dich.push({
          tx_id: lineTxId, phieu_id: soChungTu, kho_id: tLot.kho_id, loai_gd: 'XUAT',
          lo_id: tLot.ma_lo, sku_id: tLot.sku_id, ten_hang: tLot.ten_hang,
          vi_tri_tu: tLot.vi_tri_id, vi_tri_den: dept + ' (' + recipient + ')', so_luong_thay_doi: -qX,
          dung_fifo: fifoX.compliant ? 'TRUE' : 'FALSE', ly_do_lech_fifo: String(it.ly_do_lech_fifo || '').trim(),
          tx_goc_id: '', nguoi_thuc_hien: operator, thoi_gian_gd: nowIso
        });
        details.push({
          ma_lo: tLot.ma_lo, sku_id: tLot.sku_id, ma_hang: tLot.ma_hang, ten_hang: tLot.ten_hang,
          don_vi_tinh: tLot.don_vi_tinh, kho_id: tLot.kho_id, vi_tri_id: tLot.vi_tri_id,
          so_luong: qX, don_gia: unitPriceX, thanh_tien: lineValX,
          ngay_sx: tLot.ngay_sx || '', han_su_dung: tLot.han_su_dung || '',
          chat_luong: tLot.chat_luong || 'Loại 1', xuat_xu: tLot.xuat_xu || 'ND',
          dung_fifo: fifoX.compliant ? 'TRUE' : 'FALSE', ly_do_lech_fifo: String(it.ly_do_lech_fifo || '').trim()
        });
        totalQty += qX;
        totalVal += lineValX;
      } else {
        var skuN = skuById[it.sku_id];
        var slotN = state.vi_tri.filter(function (v) { return v.vi_tri_id === it.vi_tri_id; })[0];
        var qN = Number(it.qty);
        var mfgN = formatDateYMD(it.ngay_sx) || vDate;
        var qualN = String(it.chat_luong || 'Loại 1').trim();
        var origN = String(it.xuat_xu || 'ND').trim();
        var hsdN = skuN.quan_ly_hsd ? formatDateYMD(it.han_su_dung) : '';
        var customN = it.custom_ma_lo ? normalizeLot(it.custom_ma_lo) : '';
        var maLoN = customN || generateLotCode(skuN.ma_hang, vDate, state.lo_hang, qualN);
        var unitPriceN = Number(skuN.gia_von_tham_chieu) || 0;
        var lineValN = qN * unitPriceN;

        state.lo_hang.push({
          lo_id: maLoN, ma_lo: maLoN, kho_id: slotN.kho_id, sku_id: skuN.sku_id, ma_hang: skuN.ma_hang,
          ma_loai_hang: skuN.ma_loai_hang || '', ten_hang: skuN.ten_hang, don_vi_tinh: skuN.don_vi_tinh,
          vi_tri_id: slotN.vi_tri_id, so_lo_ncc: String(it.so_lo_ncc || ''), ngay_nhap: vDate,
          ngay_sx: mfgN, han_su_dung: hsdN, chat_luong: qualN, xuat_xu: origN,
          so_luong_nhap: qN, so_luong_ton: qN, trang_thai: 'CON_TON',
          thong_so_bo_sung: String(it.thong_so_bo_sung || skuN.quy_cach || '')
        });
        slotN.trang_thai = 'DANG_CHUA';
        state.giao_dich.push({
          tx_id: lineTxId, phieu_id: soChungTu, kho_id: slotN.kho_id, loai_gd: 'NHAP',
          lo_id: maLoN, sku_id: skuN.sku_id, ten_hang: skuN.ten_hang,
          vi_tri_tu: dept, vi_tri_den: slotN.vi_tri_id, so_luong_thay_doi: qN,
          dung_fifo: 'N/A', ly_do_lech_fifo: qualN + ' • ' + origN + ' • Nhận: ' + recipient,
          tx_goc_id: '', nguoi_thuc_hien: operator, thoi_gian_gd: nowIso
        });
        details.push({
          ma_lo: maLoN, sku_id: skuN.sku_id, ma_hang: skuN.ma_hang, ten_hang: skuN.ten_hang,
          don_vi_tinh: skuN.don_vi_tinh, kho_id: slotN.kho_id, vi_tri_id: slotN.vi_tri_id,
          so_luong: qN, don_gia: unitPriceN, thanh_tien: lineValN,
          ngay_sx: mfgN, han_su_dung: hsdN, chat_luong: qualN, xuat_xu: origN,
          dung_fifo: 'N/A', ly_do_lech_fifo: ''
        });
        totalQty += qN;
        totalVal += lineValN;
      }
    }

    var voucherObj = {
      so_chung_tu: soChungTu, loai_phieu: vType, ngay_chung_tu: vDate, thoi_gian_tao: nowIso,
      trang_thai: 'COMPLETED', nguoi_lap: operator, bo_phan_don_vi: dept,
      nguoi_nhan_ban_giao: recipient, ghi_chu: note,
      tong_so_luong: totalQty, tong_gia_tri: totalVal,
      chi_tiet: details, chi_tiet_json: JSON.stringify(details),
      ly_do_huy: '', nguoi_huy: '', thoi_gian_huy: ''
    };
    state.phieu_nghiep_vu.push(voucherObj);
    return { ok: true, so_chung_tu: soChungTu, voucher: voucherObj, state: state };
  }

  // CANCEL_VOUCHER: Huy phieu tra lai kho, giu nguyen luu vet & chuyen trang thai CANCELLED
  if (action === 'CANCEL_VOUCHER') {
    var targetNo = String(payload.so_chung_tu || '').trim();
    var cancelReason = String(payload.ly_do_huy || '').trim();
    if (!cancelReason) throw new Error('Vui lòng nhập lý do hủy phiếu.');
    var vouchers = state.phieu_nghiep_vu || [];
    var vObj = vouchers.filter(function (v) { return v.so_chung_tu === targetNo; })[0];
    if (!vObj) throw new Error('Không tìm thấy chứng từ "' + targetNo + '".');
    if (vObj.trang_thai === 'CANCELLED') throw new Error('Chứng từ "' + targetNo + '" đã ở trạng thái CANCELLED trước đó.');

    var lines = Array.isArray(vObj.chi_tiet) ? vObj.chi_tiet : (vObj.chi_tiet_json ? JSON.parse(vObj.chi_tiet_json) : []);
    if (vObj.loai_phieu === 'NHAP') {
      for (var ci = 0; ci < lines.length; ci++) {
        var ln = lines[ci];
        var lRec = state.lo_hang.filter(function (l) { return l.ma_lo === ln.ma_lo; })[0];
        if (!lRec || Number(lRec.so_luong_ton) < Number(ln.so_luong)) {
          throw new Error('Không thể hủy phiếu nhập ' + targetNo + ': Lô ' + ln.ma_lo + ' đã được xuất bớt (còn ' + (lRec ? lRec.so_luong_ton : 0) + ' < ' + ln.so_luong + ').');
        }
      }
      for (var ri = 0; ri < lines.length; ri++) {
        var rln = lines[ri];
        var lotR = state.lo_hang.filter(function (l) { return l.ma_lo === rln.ma_lo; })[0];
        lotR.so_luong_ton = Number(lotR.so_luong_ton) - Number(rln.so_luong);
        if (lotR.so_luong_ton <= 0) {
          lotR.so_luong_ton = 0;
          lotR.trang_thai = 'DA_HUY';
          var stillR = state.lo_hang.some(function (l) { return l.vi_tri_id === lotR.vi_tri_id && l.trang_thai === 'CON_TON' && Number(l.so_luong_ton) > 0; });
          if (!stillR) {
            state.vi_tri.forEach(function (v) { if (v.vi_tri_id === lotR.vi_tri_id && v.trang_thai !== 'KHOA') v.trang_thai = 'TRONG'; });
          }
        }
        state.giao_dich.push({
          tx_id: (txId || ('TX-CV-' + Date.now())) + '-' + (ri + 1), phieu_id: targetNo,
          kho_id: lotR.kho_id, loai_gd: 'HUY_PHIEU_NHAP', lo_id: lotR.ma_lo, sku_id: lotR.sku_id, ten_hang: lotR.ten_hang,
          vi_tri_tu: lotR.vi_tri_id, vi_tri_den: 'CANCELLED', so_luong_thay_doi: -Number(rln.so_luong),
          dung_fifo: 'N/A', ly_do_lech_fifo: 'Hủy phiếu nhập ' + targetNo + ': ' + cancelReason,
          tx_goc_id: targetNo, nguoi_thuc_hien: operator, thoi_gian_gd: nowIso
        });
      }
    } else {
      for (var xi = 0; xi < lines.length; xi++) {
        var xln = lines[xi];
        var lotX = state.lo_hang.filter(function (l) { return l.ma_lo === xln.ma_lo; })[0];
        if (!lotX) throw new Error('Không tìm thấy lô gốc ' + xln.ma_lo + ' để hoàn trả tồn kho.');
        lotX.so_luong_ton = Number(lotX.so_luong_ton) + Number(xln.so_luong);
        lotX.trang_thai = 'CON_TON';
        state.vi_tri.forEach(function (v) { if (v.vi_tri_id === lotX.vi_tri_id && v.trang_thai !== 'KHOA') v.trang_thai = 'DANG_CHUA'; });
        state.giao_dich.push({
          tx_id: (txId || ('TX-CV-' + Date.now())) + '-' + (xi + 1), phieu_id: targetNo,
          kho_id: lotX.kho_id, loai_gd: 'HOAN_TRA_HUY_PHIEU', lo_id: lotX.ma_lo, sku_id: lotX.sku_id, ten_hang: lotX.ten_hang,
          vi_tri_tu: 'CANCELLED (' + vObj.nguoi_nhan_ban_giao + ')', vi_tri_den: lotX.vi_tri_id, so_luong_thay_doi: Number(xln.so_luong),
          dung_fifo: 'N/A', ly_do_lech_fifo: 'Hủy phiếu xuất ' + targetNo + ' hoàn trả kho: ' + cancelReason,
          tx_goc_id: targetNo, nguoi_thuc_hien: operator, thoi_gian_gd: nowIso
        });
      }
    }

    vObj.trang_thai = 'CANCELLED';
    vObj.ly_do_huy = cancelReason;
    vObj.nguoi_huy = operator;
    vObj.thoi_gian_huy = nowIso;
    return { ok: true, so_chung_tu: targetNo, voucher: vObj, state: state };
  }

  // MANAGE_WAREHOUSE: Khai bao Kho, sinh hang loat Vi tri (Khu-Ke-Tang-O), Khoa/Mo vi tri (ADMIN)
  if (action === 'MANAGE_WAREHOUSE') {
    var sub = String(payload.sub_action || '').toUpperCase();
    if (sub === 'ADD_WAREHOUSE') {
      var whCode = String(payload.kho_id || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
      var whName = String(payload.ten_kho || '').trim();
      if (!whCode || !whName) throw new Error('Vui lòng nhập Mã kho và Tên kho.');
      if ((state.kho || []).some(function (k) { return String(k.kho_id).toUpperCase() === whCode; })) {
        throw new Error('Mã kho "' + whCode + '" đã tồn tại.');
      }
      var modeO = payload.che_do_o === 'MULTI_LOT' ? 'MULTI_LOT' : 'SINGLE_LOT';
      state.kho.push({
        kho_id: whCode, ma_kho: whCode, ten_kho: whName, che_do_o: modeO,
        tang_so: Number(payload.tang_so) || 1, ke_moi_tang: Number(payload.ke_moi_tang) || 10,
        mo_ta: String(payload.mo_ta || '').trim(), revision_uuid: 'REV-' + Date.now(), che_do_moi_truong: state.mode || 'LIVE'
      });
      state.giao_dich.push({
        tx_id: txId || ('TX-WH-' + Date.now()), phieu_id: 'WH-CFG', kho_id: whCode, loai_gd: 'CAU_HINH_KHO',
        lo_id: whCode, sku_id: whCode, ten_hang: whName, vi_tri_tu: 'CONFIG', vi_tri_den: whCode,
        so_luong_thay_doi: 0, dung_fifo: 'N/A', ly_do_lech_fifo: 'Tạo kho mới (' + modeO + ')',
        tx_goc_id: '', nguoi_thuc_hien: operator, thoi_gian_gd: nowIso
      });
      return { ok: true, state: state };
    }
    if (sub === 'BULK_ADD_LOCATORS') {
      var kId = String(payload.kho_id || '').trim().toUpperCase();
      var whObj = (state.kho || []).filter(function (k) { return k.kho_id === kId; })[0];
      if (!whObj) throw new Error('Không tìm thấy kho ' + kId);
      var khu = String(payload.khu || 'A').trim().toUpperCase();
      var prefixKe = String(payload.prefix_ke || 'K').trim().toUpperCase();
      var fromKe = Math.max(1, Number(payload.from_ke) || 1);
      var toKe = Math.max(fromKe, Number(payload.to_ke) || fromKe);
      var numTang = Math.max(1, Math.min(10, Number(payload.so_tang) || 1));
      var numO = Math.max(1, Math.min(20, Number(payload.so_o) || 1));
      var modeSlot = payload.che_do_o === 'MULTI_LOT' ? 'MULTI_LOT' : (payload.che_do_o === 'SINGLE_LOT' ? 'SINGLE_LOT' : whObj.che_do_o);
      var existingMap = {};
      (state.vi_tri || []).forEach(function (v) { existingMap[String(v.vi_tri_id).toUpperCase()] = true; });
      var added = 0;
      for (var t = 1; t <= numTang; t++) {
        for (var ke = fromKe; ke <= toKe; ke++) {
          for (var o = 1; o <= numO; o++) {
            var keStr = prefixKe + ('00' + ke).slice(-2);
            var tStr = 'T' + t;
            var oStr = ('00' + o).slice(-2);
            var locCode = kId + '-' + khu + '-' + keStr + '-' + tStr + '-' + oStr;
            if (existingMap[locCode.toUpperCase()]) continue;
            existingMap[locCode.toUpperCase()] = true;
            state.vi_tri.push({
              vi_tri_id: locCode, kho_id: kId, ma_vi_tri: locCode, khu: khu, ke: keStr, tang: tStr, o: oStr,
              che_do_o: modeSlot, trang_thai: 'TRONG', ghi_chu: whObj.ten_kho + ' • Khu ' + khu + ' • ' + keStr + ' • ' + tStr
            });
            added++;
          }
        }
      }
      if (!added) throw new Error('Tất cả các mã vị trí trong dải này đã tồn tại.');
      state.giao_dich.push({
        tx_id: txId || ('TX-LOC-' + Date.now()), phieu_id: 'WH-CFG', kho_id: kId, loai_gd: 'CAU_HINH_KHO',
        lo_id: kId + '-' + khu, sku_id: kId, ten_hang: 'Sinh ' + added + ' vị trí mới', vi_tri_tu: 'CONFIG', vi_tri_den: kId,
        so_luong_thay_doi: 0, dung_fifo: 'N/A', ly_do_lech_fifo: 'Sinh hàng loạt ' + added + ' locator khu ' + khu,
        tx_goc_id: '', nguoi_thuc_hien: operator, thoi_gian_gd: nowIso
      });
      return { ok: true, added: added, state: state };
    }
    if (sub === 'TOGGLE_LOCK_LOCATOR') {
      var lId = String(payload.vi_tri_id || '').trim();
      var slotObj = (state.vi_tri || []).filter(function (v) { return v.vi_tri_id === lId; })[0];
      if (!slotObj) throw new Error('Không tìm thấy vị trí ' + lId);
      var hasStock = (state.lo_hang || []).some(function (l) { return l.vi_tri_id === lId && l.trang_thai === 'CON_TON' && Number(l.so_luong_ton) > 0; });
      if (slotObj.trang_thai !== 'KHOA' && hasStock) throw new Error('Vị trí ' + lId + ' đang chứa hàng, hãy chuyển hàng ra trước khi khóa.');
      slotObj.trang_thai = slotObj.trang_thai === 'KHOA' ? 'TRONG' : 'KHOA';
      return { ok: true, state: state };
    }
    throw new Error('Thao tác cấu hình kho không hợp lệ.');
  }

  // BULK_IMPORT: Nhap hang loat tu Excel (CATEGORIES, LOCATORS, CATALOG, LOTS) — kiem tra trung ma & bao loi tung dong
  if (action === 'BULK_IMPORT') {
    var impType = String(payload.import_type || '').toUpperCase();
    var rowsIn = Array.isArray(payload.rows) ? payload.rows : [];
    if (!rowsIn.length) throw new Error('Không có dòng dữ liệu nào để nhập.');
    var errors = [];
    var imported = 0;

    if (impType === 'CATEGORIES') {
      if (!state.danh_muc_category) state.danh_muc_category = [];
      var catSeen = {};
      state.danh_muc_category.forEach(function (c) { catSeen[c.ma_loai_hang] = true; });
      var toAddCats = [];
      rowsIn.forEach(function (r, idx) {
        var rowNum = r._row || (idx + 2);
        var s1 = String(r.seg1 || '').trim();
        var s2 = ('00' + String(r.seg2 || '').trim()).slice(-2);
        var s3 = ('00' + String(r.seg3 || '').trim()).slice(-2);
        var code = s1 + '.' + s2 + '.' + s3;
        if (!/^\d$/.test(s1) || !/^\d{2}$/.test(s2) || !/^\d{2}$/.test(s3)) { errors.push('Dòng ' + rowNum + ': Mã 3 lớp không hợp lệ (' + code + ').'); return; }
        if (catSeen[code]) { errors.push('Dòng ' + rowNum + ': Trùng mã loại hàng "' + code + '".'); return; }
        if (!String(r.ten_nhom_1 || '').trim() || !String(r.ten_nhom_2 || '').trim()) { errors.push('Dòng ' + rowNum + ': Thiếu Tên nhóm 1 hoặc Tên nhóm 2.'); return; }
        catSeen[code] = true;
        toAddCats.push({ ma_loai_hang: code, seg1: s1, ten_nhom_1: String(r.ten_nhom_1).trim(), seg2: s2, ten_nhom_2: String(r.ten_nhom_2).trim(), seg3: s3, mo_ta: String(r.mo_ta || r.ten_nhom_2).trim(), ngay_update: formatDateYMD(new Date()) });
      });
      if (errors.length && !payload.skip_errors) throw new Error('Phát hiện ' + errors.length + ' dòng lỗi:\n' + errors.slice(0, 8).join('\n'));
      toAddCats.forEach(function (c) { state.danh_muc_category.push(c); imported++; });
    } else if (impType === 'LOCATORS') {
      var whMap = {};
      (state.kho || []).forEach(function (w) { whMap[w.kho_id] = w; });
      var locSeen = {};
      (state.vi_tri || []).forEach(function (v) { locSeen[String(v.vi_tri_id).toUpperCase()] = true; });
      var toAddLocs = [];
      rowsIn.forEach(function (r, idx) {
        var rowNum = r._row || (idx + 2);
        var kId = String(r.kho_id || '').trim().toUpperCase();
        var maVt = String(r.ma_vi_tri || r.vi_tri_id || '').trim().toUpperCase();
        if (!kId || !maVt) { errors.push('Dòng ' + rowNum + ': Thiếu mã kho hoặc mã vị trí.'); return; }
        if (!whMap[kId]) { errors.push('Dòng ' + rowNum + ': Kho "' + kId + '" chưa được khai báo.'); return; }
        if (locSeen[maVt]) { errors.push('Dòng ' + rowNum + ': Trùng mã vị trí "' + maVt + '".'); return; }
        locSeen[maVt] = true;
        toAddLocs.push({
          vi_tri_id: maVt, kho_id: kId, ma_vi_tri: maVt,
          khu: String(r.khu || 'A').trim(), ke: String(r.ke || 'K01').trim(), tang: String(r.tang || 'T1').trim(), o: String(r.o || '01').trim(),
          che_do_o: String(r.che_do_o || whMap[kId].che_do_o || 'SINGLE_LOT').toUpperCase() === 'MULTI_LOT' ? 'MULTI_LOT' : 'SINGLE_LOT',
          trang_thai: String(r.trang_thai || 'TRONG').toUpperCase() === 'KHOA' ? 'KHOA' : 'TRONG',
          ghi_chu: String(r.ghi_chu || (whMap[kId].ten_kho + ' • ' + maVt)).trim()
        });
      });
      if (errors.length && !payload.skip_errors) throw new Error('Phát hiện ' + errors.length + ' dòng lỗi:\n' + errors.slice(0, 8).join('\n'));
      toAddLocs.forEach(function (v) { state.vi_tri.push(v); imported++; });
    } else if (impType === 'CATALOG') {
      var skuSeen = {};
      (state.mat_hang || []).forEach(function (m) { skuSeen[String(m.ma_hang).toUpperCase()] = true; });
      var toAddSkus = [];
      rowsIn.forEach(function (r, idx) {
        var rowNum = r._row || (idx + 2);
        var catCode = String(r.ma_loai_hang || '').trim();
        var name = String(r.ten_hang || '').trim();
        if (!name) { errors.push('Dòng ' + rowNum + ': Thiếu Tên hàng hóa.'); return; }
        var code = String(r.ma_hang || '').trim().toUpperCase();
        if (!code && catCode) code = generateItemCodeFromCategory(catCode, (state.mat_hang || []).concat(toAddSkus));
        if (!code) { errors.push('Dòng ' + rowNum + ': Thiếu Mã hàng hoặc Mã loại hàng để tự sinh.'); return; }
        if (skuSeen[code]) { errors.push('Dòng ' + rowNum + ': Trùng mã hàng "' + code + '".'); return; }
        skuSeen[code] = true;
        var hsdFlag = String(r.quan_ly_hsd || '').toLowerCase();
        toAddSkus.push({
          sku_id: code, ma_hang: code, ma_loai_hang: catCode, ten_hang: name,
          nhom_kho: String(r.nhom_kho || 'K1').trim().toUpperCase(),
          don_vi_tinh: String(r.don_vi_tinh || 'cái').trim(),
          quan_ly_hsd: (hsdFlag === 'true' || hsdFlag === '1' || hsdFlag === 'có' || hsdFlag === 'co' || hsdFlag === 'yes'),
          ton_toi_thieu: Number(r.ton_toi_thieu) || 10,
          nguong_ton_lau_ngay: Number(r.nguong_ton_lau_ngay) || 60,
          gia_von_tham_chieu: Number(r.gia_von_tham_chieu) || 0,
          quy_cach: String(r.quy_cach || '').trim()
        });
      });
      if (errors.length && !payload.skip_errors) throw new Error('Phát hiện ' + errors.length + ' dòng lỗi:\n' + errors.slice(0, 8).join('\n'));
      toAddSkus.forEach(function (m) { state.mat_hang.push(m); imported++; });
    } else if (impType === 'LOTS') {
      var skuByCode = {};
      (state.mat_hang || []).forEach(function (m) { skuByCode[String(m.ma_hang).toUpperCase()] = m; });
      var slotById = {};
      (state.vi_tri || []).forEach(function (v) { slotById[String(v.vi_tri_id).toUpperCase()] = v; });
      var lotSeen = {};
      (state.lo_hang || []).forEach(function (l) { lotSeen[String(l.ma_lo).toUpperCase()] = true; });
      var usedSingle = {};
      (state.lo_hang || []).forEach(function (l) { if (l.trang_thai === 'CON_TON' && Number(l.so_luong_ton) > 0) usedSingle[String(l.vi_tri_id).toUpperCase()] = true; });

      var toAddLots = [];
      var recDateDef = formatDateYMD(new Date());
      rowsIn.forEach(function (r, idx) {
        var rowNum = r._row || (idx + 2);
        var skuCode = String(r.ma_hang || r.sku_id || '').trim().toUpperCase();
        var slotCode = String(r.vi_tri_id || r.ma_vi_tri || '').trim().toUpperCase();
        var qty = Number(r.so_luong || r.so_luong_ton || 0);
        var skuObj = skuByCode[skuCode];
        var slotObj = slotById[slotCode];
        if (!skuObj) { errors.push('Dòng ' + rowNum + ': Không tìm thấy mã hàng "' + skuCode + '" trong Catalog.'); return; }
        if (!slotObj) { errors.push('Dòng ' + rowNum + ': Vị trí "' + slotCode + '" không tồn tại.'); return; }
        if (slotObj.trang_thai === 'KHOA') { errors.push('Dòng ' + rowNum + ': Vị trí "' + slotCode + '" đang khóa thi công.'); return; }
        if (slotObj.che_do_o === 'SINGLE_LOT' && usedSingle[slotCode]) { errors.push('Dòng ' + rowNum + ': Kệ "' + slotCode + '" là SINGLE_LOT và đã có hàng.'); return; }
        if (!(qty > 0)) { errors.push('Dòng ' + rowNum + ': Số lượng phải lớn hơn 0.'); return; }
        var nDate = formatDateYMD(r.ngay_nhap) || recDateDef;
        var qual = String(r.chat_luong || 'Loại 1').trim();
        var maLo = String(r.ma_lo || '').trim() || generateLotCode(skuObj.ma_hang, nDate, (state.lo_hang || []).concat(toAddLots), qual);
        if (lotSeen[maLo.toUpperCase()]) { errors.push('Dòng ' + rowNum + ': Trùng mã Lot "' + maLo + '".'); return; }
        lotSeen[maLo.toUpperCase()] = true;
        if (slotObj.che_do_o === 'SINGLE_LOT') usedSingle[slotCode] = true;
        toAddLots.push({
          lo_id: maLo, ma_lo: maLo, kho_id: slotObj.kho_id, sku_id: skuObj.sku_id, ma_hang: skuObj.ma_hang,
          ma_loai_hang: skuObj.ma_loai_hang || '', ten_hang: skuObj.ten_hang, don_vi_tinh: skuObj.don_vi_tinh,
          vi_tri_id: slotObj.vi_tri_id, so_lo_ncc: String(r.so_lo_ncc || 'IMPORT-EXCEL'),
          ngay_nhap: nDate, ngay_sx: formatDateYMD(r.ngay_sx) || nDate,
          han_su_dung: skuObj.quan_ly_hsd ? formatDateYMD(r.han_su_dung) : '',
          chat_luong: qual, xuat_xu: String(r.xuat_xu || 'ND').trim(),
          so_luong_nhap: qty, so_luong_ton: qty, trang_thai: 'CON_TON', thong_so_bo_sung: String(r.ghi_chu || 'Nhập tồn đầu kỳ từ Excel')
        });
      });
      if (errors.length && !payload.skip_errors) throw new Error('Phát hiện ' + errors.length + ' dòng lỗi:\n' + errors.slice(0, 8).join('\n'));
      if (toAddLots.length) {
        if (!state.phieu_nghiep_vu) state.phieu_nghiep_vu = [];
        var pnImp = generateSequentialVoucherNo('NHAP', recDateDef, state.phieu_nghiep_vu);
        var impDetails = [], totQ = 0, totV = 0;
        toAddLots.forEach(function (lt, k) {
          state.lo_hang.push(lt);
          slotById[lt.vi_tri_id.toUpperCase()].trang_thai = 'DANG_CHUA';
          var uPrice = Number(skuByCode[lt.ma_hang.toUpperCase()].gia_von_tham_chieu) || 0;
          totQ += lt.so_luong_ton; totV += lt.so_luong_ton * uPrice;
          impDetails.push({
            ma_lo: lt.ma_lo, sku_id: lt.sku_id, ma_hang: lt.ma_hang, ten_hang: lt.ten_hang, don_vi_tinh: lt.don_vi_tinh,
            kho_id: lt.kho_id, vi_tri_id: lt.vi_tri_id, so_luong: lt.so_luong_ton, don_gia: uPrice, thanh_tien: lt.so_luong_ton * uPrice,
            ngay_sx: lt.ngay_sx, han_su_dung: lt.han_su_dung, chat_luong: lt.chat_luong, xuat_xu: lt.xuat_xu, dung_fifo: 'N/A', ly_do_lech_fifo: ''
          });
          state.giao_dich.push({
            tx_id: (txId || ('TX-IMP-' + Date.now())) + '-' + (k + 1), phieu_id: pnImp, kho_id: lt.kho_id, loai_gd: 'NHAP',
            lo_id: lt.ma_lo, sku_id: lt.sku_id, ten_hang: lt.ten_hang, vi_tri_tu: 'IMPORT_EXCEL', vi_tri_den: lt.vi_tri_id,
            so_luong_thay_doi: lt.so_luong_ton, dung_fifo: 'N/A', ly_do_lech_fifo: 'Nhập tồn đầu kỳ từ Excel',
            tx_goc_id: '', nguoi_thuc_hien: operator, thoi_gian_gd: nowIso
          });
          imported++;
        });
        state.phieu_nghiep_vu.push({
          so_chung_tu: pnImp, loai_phieu: 'NHAP', ngay_chung_tu: recDateDef, thoi_gian_tao: nowIso,
          trang_thai: 'COMPLETED', nguoi_lap: operator, bo_phan_don_vi: 'Nhập tồn đầu kỳ từ Excel',
          nguoi_nhan_ban_giao: authUser.ho_ten, ghi_chu: 'Import hàng loạt ' + imported + ' lô từ Excel',
          tong_so_luong: totQ, tong_gia_tri: totV, chi_tiet: impDetails, chi_tiet_json: JSON.stringify(impDetails),
          ly_do_huy: '', nguoi_huy: '', thoi_gian_huy: ''
        });
      }
    } else {
      throw new Error('Loại dữ liệu import không hợp lệ: ' + impType);
    }

    if (impType !== 'LOTS' && imported > 0) {
      state.giao_dich.push({
        tx_id: txId || ('TX-IMP-' + Date.now()), phieu_id: 'IMPORT-XLS', kho_id: 'ALL', loai_gd: 'IMPORT_EXCEL',
        lo_id: impType, sku_id: impType, ten_hang: 'Import ' + imported + ' dòng ' + impType,
        vi_tri_tu: 'EXCEL', vi_tri_den: impType, so_luong_thay_doi: 0, dung_fifo: 'N/A',
        ly_do_lech_fifo: 'Nhập hàng loạt ' + imported + ' dòng (' + errors.length + ' dòng bỏ qua)',
        tx_goc_id: '', nguoi_thuc_hien: operator, thoi_gian_gd: nowIso
      });
    }
    return { ok: true, imported: imported, skipped_errors: errors, state: state };
  }

  // USER_UPSERT: Them moi hoac sua thong tin tai khoan (Chi ADMIN) — AUD-08
  if (action === 'USER_UPSERT') {
    if (!Array.isArray(state.nguoi_dung) || !state.nguoi_dung.length) {
      state.nguoi_dung = DEFAULT_USERS.map(function (u) { return Object.assign({}, u); });
    }
    var uName = String(payload.username || '').trim().toLowerCase();
    var hoTen = String(payload.ho_ten || '').trim();
    var vaiTro = String(payload.vai_tro || 'WORKER').trim().toUpperCase();
    var validRoles = { ADMIN: 1, MANAGER: 1, KEEPER: 1, WORKER: 1 };
    if (!uName || !/^[a-z0-9._-]{3,32}$/.test(uName)) {
      throw new Error('Tên đăng nhập chỉ gồm chữ thường, số, dấu chấm/gạch (3-32 ký tự).');
    }
    if (!hoTen) throw new Error('Vui lòng nhập Họ và tên người dùng.');
    if (!validRoles[vaiTro]) throw new Error('Vai trò không hợp lệ: ' + vaiTro);

    var existingU = state.nguoi_dung.filter(function (u) { return String(u.username).toLowerCase() === uName; })[0];
    if (payload.mode === 'EDIT') {
      if (!existingU) throw new Error('Không tìm thấy tài khoản "' + uName + '".');
      existingU.ho_ten = hoTen;
      existingU.vai_tro = vaiTro;
      if (payload.trang_thai) existingU.trang_thai = payload.trang_thai === 'LOCKED' ? 'LOCKED' : 'ACTIVE';
      state.giao_dich.push({
        tx_id: txId || ('TX-USR-' + Date.now()), phieu_id: 'ADMIN-USR', kho_id: 'ALL', loai_gd: 'QUAN_TRI_USER',
        lo_id: uName, sku_id: vaiTro, ten_hang: hoTen, vi_tri_tu: 'USERS', vi_tri_den: existingU.trang_thai,
        so_luong_thay_doi: 0, dung_fifo: 'N/A', ly_do_lech_fifo: 'Cập nhật tài khoản ' + uName + ' (' + vaiTro + ')',
        tx_goc_id: '', nguoi_thuc_hien: operator, thoi_gian_gd: nowIso
      });
      return { ok: true, message: 'Đã cập nhật tài khoản ' + uName, state: state };
    } else {
      if (existingU) throw new Error('Tên đăng nhập "' + uName + '" đã tồn tại!');
      var initPwd = String(payload.password || '');
      if (initPwd.length < 6) throw new Error('Mật khẩu khởi tạo phải có ít nhất 6 ký tự.');
      var nextNum = state.nguoi_dung.length + 1;
      var newUid = 'U' + ('00' + nextNum).slice(-2);
      while (state.nguoi_dung.some(function (u) { return u.user_id === newUid; })) {
        nextNum++;
        newUid = 'U' + ('00' + nextNum).slice(-2);
      }
      state.nguoi_dung.push({
        user_id: newUid, username: uName, password_hash: hashPassword(initPwd),
        ho_ten: hoTen, vai_tro: vaiTro, trang_thai: 'ACTIVE'
      });
      state.giao_dich.push({
        tx_id: txId || ('TX-USR-' + Date.now()), phieu_id: 'ADMIN-USR', kho_id: 'ALL', loai_gd: 'QUAN_TRI_USER',
        lo_id: uName, sku_id: vaiTro, ten_hang: hoTen, vi_tri_tu: 'USERS', vi_tri_den: 'ACTIVE',
        so_luong_thay_doi: 0, dung_fifo: 'N/A', ly_do_lech_fifo: 'Thêm mới tài khoản ' + uName + ' (' + vaiTro + ')',
        tx_goc_id: '', nguoi_thuc_hien: operator, thoi_gian_gd: nowIso
      });
      return { ok: true, message: 'Đã tạo tài khoản ' + uName, state: state };
    }
  }

  // USER_TOGGLE_ACTIVE: Khoa / Mo khoa tai khoan (Chi ADMIN) — AUD-08
  if (action === 'USER_TOGGLE_ACTIVE') {
    if (!Array.isArray(state.nguoi_dung) || !state.nguoi_dung.length) {
      state.nguoi_dung = DEFAULT_USERS.map(function (u) { return Object.assign({}, u); });
    }
    var tUser = String(payload.username || '').trim().toLowerCase();
    if (tUser === String(authUser.username || '').toLowerCase()) {
      throw new Error('Không thể tự khóa tài khoản đang đăng nhập.');
    }
    var uObj = state.nguoi_dung.filter(function (u) { return String(u.username).toLowerCase() === tUser; })[0];
    if (!uObj) throw new Error('Không tìm thấy tài khoản "' + tUser + '".');
    uObj.trang_thai = (uObj.trang_thai === 'LOCKED') ? 'ACTIVE' : 'LOCKED';
    state.giao_dich.push({
      tx_id: txId || ('TX-USR-' + Date.now()), phieu_id: 'ADMIN-USR', kho_id: 'ALL', loai_gd: 'QUAN_TRI_USER',
      lo_id: tUser, sku_id: uObj.vai_tro, ten_hang: uObj.ho_ten, vi_tri_tu: 'USERS', vi_tri_den: uObj.trang_thai,
      so_luong_thay_doi: 0, dung_fifo: 'N/A', ly_do_lech_fifo: (uObj.trang_thai === 'LOCKED' ? 'Khóa' : 'Mở khóa') + ' tài khoản ' + tUser,
      tx_goc_id: '', nguoi_thuc_hien: operator, thoi_gian_gd: nowIso
    });
    return { ok: true, message: 'Đã chuyển trạng thái ' + tUser + ' → ' + uObj.trang_thai, state: state };
  }

  // USER_RESET_PASSWORD: ADMIN dat lai mat khau cho nhan vien — AUD-03 & AUD-08
  if (action === 'USER_RESET_PASSWORD') {
    if (!Array.isArray(state.nguoi_dung) || !state.nguoi_dung.length) {
      state.nguoi_dung = DEFAULT_USERS.map(function (u) { return Object.assign({}, u); });
    }
    var rUser = String(payload.username || '').trim().toLowerCase();
    var newP = String(payload.new_password || '');
    if (newP.length < 6) throw new Error('Mật khẩu mới phải có ít nhất 6 ký tự.');
    var rObj = state.nguoi_dung.filter(function (u) { return String(u.username).toLowerCase() === rUser; })[0];
    if (!rObj) throw new Error('Không tìm thấy tài khoản "' + rUser + '".');
    rObj.password_hash = hashPassword(newP);
    state.giao_dich.push({
      tx_id: txId || ('TX-PWD-' + Date.now()), phieu_id: 'ADMIN-PWD', kho_id: 'ALL', loai_gd: 'QUAN_TRI_USER',
      lo_id: rUser, sku_id: rObj.vai_tro, ten_hang: rObj.ho_ten, vi_tri_tu: 'USERS', vi_tri_den: 'RESET_PWD',
      so_luong_thay_doi: 0, dung_fifo: 'N/A', ly_do_lech_fifo: 'ADMIN đặt lại mật khẩu cho ' + rUser,
      tx_goc_id: '', nguoi_thuc_hien: operator, thoi_gian_gd: nowIso
    });
    return { ok: true, message: 'Đã đặt lại mật khẩu cho tài khoản ' + rUser, state: state };
  }

  // CHANGE_PASSWORD: Nguoi dung tu doi mat khau cua minh — AUD-03 & AUD-08
  if (action === 'CHANGE_PASSWORD') {
    if (!Array.isArray(state.nguoi_dung) || !state.nguoi_dung.length) {
      state.nguoi_dung = DEFAULT_USERS.map(function (u) { return Object.assign({}, u); });
    }
    var me = state.nguoi_dung.filter(function (u) { return String(u.username).toLowerCase() === String(authUser.username).toLowerCase(); })[0];
    if (!me) throw new Error('Không tìm thấy tài khoản hiện tại.');
    if (!verifyPassword(payload.old_password, me.password_hash)) {
      throw new Error('Mật khẩu hiện tại không đúng.');
    }
    var np = String(payload.new_password || '');
    if (np.length < 6) throw new Error('Mật khẩu mới phải có ít nhất 6 ký tự.');
    if (np === String(payload.old_password || '')) throw new Error('Mật khẩu mới phải khác mật khẩu hiện tại.');
    me.password_hash = hashPassword(np);
    state.giao_dich.push({
      tx_id: txId || ('TX-PWD-' + Date.now()), phieu_id: 'SELF-PWD', kho_id: 'ALL', loai_gd: 'DOI_MAT_KHAU',
      lo_id: me.username, sku_id: me.vai_tro, ten_hang: me.ho_ten, vi_tri_tu: 'USERS', vi_tri_den: 'PWD_UPDATED',
      so_luong_thay_doi: 0, dung_fifo: 'N/A', ly_do_lech_fifo: 'Người dùng tự đổi mật khẩu',
      tx_goc_id: '', nguoi_thuc_hien: operator, thoi_gian_gd: nowIso
    });
    return { ok: true, message: 'Đã đổi mật khẩu thành công!', state: state };
  }

  // UPDATE_COMPANY_CONFIG: Cau hinh Ten cong ty / Bo phan / Dia chi / Logo (Chi ADMIN) — AUD-05
  if (action === 'UPDATE_COMPANY_CONFIG') {
    var cName = String(payload.company_name || '').trim();
    if (!cName) throw new Error('Tên công ty không được để trống.');
    state.company_config = {
      company_name: cName,
      department: String(payload.department || '').trim() || DEFAULT_COMPANY_CONFIG.department,
      address: String(payload.address || '').trim(),
      logo_url: String(payload.logo_url || '').trim()
    };
    state.company = cName;
    state.giao_dich.push({
      tx_id: txId || ('TX-CFG-' + Date.now()), phieu_id: 'ADMIN-CFG', kho_id: 'ALL', loai_gd: 'CAU_HINH_HE_THONG',
      lo_id: 'COMPANY', sku_id: 'CONFIG', ten_hang: cName, vi_tri_tu: 'CONFIG', vi_tri_den: 'UPDATED',
      so_luong_thay_doi: 0, dung_fifo: 'N/A', ly_do_lech_fifo: 'Cập nhật thông tin công ty: ' + cName,
      tx_goc_id: '', nguoi_thuc_hien: operator, thoi_gian_gd: nowIso
    });
    return { ok: true, message: 'Đã lưu cấu hình thông tin công ty.', state: state };
  }

  // RESET_LIVE_SEED: Lam sach du lieu cu/rac o LIVE va nap bo chuan ma 8 so moi (Chi ADMIN)
  if (action === 'RESET_LIVE_SEED') {
    if (String(payload.confirm || '').trim() !== 'LAM SACH LIVE') {
      throw new Error('Vui lòng xác nhận đúng chuỗi "LAM SACH LIVE".');
    }
    var seed = payload.seed_data;
    if (!seed || !Array.isArray(seed.mat_hang) || !Array.isArray(seed.vi_tri)) {
      throw new Error('Thiếu dữ liệu chuẩn mã 8 số để khởi tạo lại LIVE.');
    }
    state.kho = seed.kho || [];
    state.vi_tri = seed.vi_tri || [];
    state.danh_muc_category = seed.danh_muc_category || [];
    state.mat_hang = seed.mat_hang || [];
    state.lo_hang = seed.lo_hang || [];
    state.phieu_nghiep_vu = seed.phieu_nghiep_vu || [];
    state.giao_dich = seed.giao_dich || [];
    return { ok: true, message: 'Đã làm sạch và đồng bộ chuẩn mã 8 số mới lên LIVE.', state: state };
  }

  throw new Error('Action không hợp lệ: ' + action);
}

// ============================================================
// GOOGLE SHEETS PERSISTENCE & SESSION AUTH (GAS)
// ============================================================

function getOrCreateTable_(name) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    var h = TABLE_HEADERS[name];
    sh.getRange(1, 1, 1, h.length).setValues([h]).setFontWeight('bold').setBackground('#083970').setFontColor('#FFFFFF');
    sh.setFrozenRows(1);
  }
  return sh;
}

function readTable_(name) {
  var sh = getOrCreateTable_(name);
  var lr = sh.getLastRow(), lc = sh.getLastColumn();
  if (lr < 2 || lc < 1) return [];
  var vals = sh.getRange(1, 1, lr, lc).getValues();
  var headers = vals[0].map(function (h) { return String(h).trim(); });
  var out = [];
  for (var r = 1; r < vals.length; r++) {
    if (vals[r].every(function (c) { return c === '' || c === null; })) continue;
    var obj = {};
    for (var c = 0; c < headers.length; c++) {
      var v = vals[r][c];
      if (Object.prototype.toString.call(v) === '[object Date]') {
        v = (headers[c] === 'thoi_gian_gd' || headers[c] === 'thoi_gian' || headers[c] === 'cap_nhat_luc') ? v.toISOString() : formatDateYMD(v);
      }
      obj[headers[c]] = v;
    }
    out.push(obj);
  }
  return out;
}

function writeTableAll_(name, rows) {
  var sh = getOrCreateTable_(name);
  var h = TABLE_HEADERS[name];
  var prevLastRow = sh.getLastRow();
  var prevLastCol = Math.max(sh.getLastColumn(), h.length);
  var textCols = { ma_lo: 1, lo_id: 1, ma_loai_hang: 1, seg1: 1, seg2: 1, seg3: 1, ma_hang: 1, sku_id: 1, so_chung_tu: 1, phieu_id: 1, password_hash: 1, value: 1 };
  var vals = (rows || []).map(function (obj) {
    return h.map(function (k) {
      var v = obj[k] !== undefined && obj[k] !== null ? obj[k] : '';
      if (textCols[k] && v !== '') return "'" + String(v).replace(/^'/, '');
      return v;
    });
  });

  // AUD-02 fix: Ghi de truc tiep truoc, KHONG goi clearContents() toan bang truoc khi ghi
  sh.getRange(1, 1, 1, h.length).setValues([h]).setFontWeight('bold').setBackground('#083970').setFontColor('#FFFFFF');
  sh.setFrozenRows(1);
  if (vals.length) {
    sh.getRange(2, 1, vals.length, h.length).setValues(vals);
  }
  var newLastRow = 1 + vals.length;
  if (prevLastRow > newLastRow) {
    sh.getRange(newLastRow + 1, 1, prevLastRow - newLastRow, prevLastCol).clearContent();
  }
}

/**
 * AUD-02 fix: Append-only thuc thu cho bang giao_dich (So cai bat bien) — chi noi them dong moi, khong xoa bang cu
 */
function appendNewLedgerRows_(rows) {
  var sh = getOrCreateTable_(TABLES.LEDGER);
  var h = TABLE_HEADERS[TABLES.LEDGER];
  var lr = sh.getLastRow();
  var existingIds = {};
  if (lr >= 2) {
    var idCol = sh.getRange(2, 1, lr - 1, 1).getValues();
    for (var i = 0; i < idCol.length; i++) {
      var tid = String(idCol[i][0] || '').trim();
      if (tid) existingIds[tid] = true;
    }
  }
  var textCols = { ma_lo: 1, lo_id: 1, sku_id: 1, phieu_id: 1, tx_id: 1 };
  var newRows = (rows || []).filter(function (r) {
    var tid = String(r.tx_id || '').trim();
    return tid && !existingIds[tid];
  });
  if (!newRows.length) return 0;
  var vals = newRows.map(function (obj) {
    return h.map(function (k) {
      var v = obj[k] !== undefined && obj[k] !== null ? obj[k] : '';
      if (textCols[k] && v !== '') return "'" + String(v).replace(/^'/, '');
      return v;
    });
  });
  sh.getRange(Math.max(2, lr + 1), 1, vals.length, h.length).setValues(vals);
  return vals.length;
}

/**
 * AUD-02 & AUD-08: Sao luu tu dong file Google Sheet sang thu muc Google Drive "SmartStock_Backups"
 */
function backupSpreadsheetToDrive() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var folderName = 'SmartStock_Backups';
  var folders = DriveApp.getFoldersByName(folderName);
  var folder = folders.hasNext() ? folders.next() : DriveApp.createFolder(folderName);
  var ts = Utilities.formatDate(new Date(), Session.getScriptTimeZone() || 'Asia/Ho_Chi_Minh', 'yyyyMMdd_HHmmss');
  var copyName = ss.getName() + '_BACKUP_' + ts;
  var file = DriveApp.getFileById(ss.getId()).makeCopy(copyName, folder);
  return { file_name: copyName, file_id: file.getId(), url: file.getUrl(), folder: folderName };
}

function setupDailyBackupTrigger() {
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === 'backupSpreadsheetToDrive') {
      ScriptApp.deleteTrigger(triggers[i]);
    }
  }
  ScriptApp.newTrigger('backupSpreadsheetToDrive').timeBased().everyDays(1).atHour(2).create();
  return { ok: true, message: 'Đã kích hoạt lịch sao lưu tự động hàng đêm lúc 02:00.' };
}

function readCompanyConfig_() {
  var rows = readTable_(TABLES.CONFIG);
  var cfg = Object.assign({}, DEFAULT_COMPANY_CONFIG);
  rows.forEach(function (r) {
    var k = String(r.key || '').trim();
    if (k && cfg.hasOwnProperty(k)) cfg[k] = String(r.value || '').replace(/^'/, '');
  });
  return cfg;
}

function writeCompanyConfig_(cfg) {
  var c = Object.assign({}, DEFAULT_COMPANY_CONFIG, cfg || {});
  var rows = Object.keys(DEFAULT_COMPANY_CONFIG).map(function (k) {
    return { key: k, value: c[k] || '' };
  });
  writeTableAll_(TABLES.CONFIG, rows);
}

function loginUser(username, password) {
  var uName = String(username || '').trim().toLowerCase();
  var pwd = String(password || '');
  var users = readTable_(TABLES.USERS);
  if (!users.length) {
    users = DEFAULT_USERS.map(function (u) { return Object.assign({}, u); });
    writeTableAll_(TABLES.USERS, users);
  }
  var found = users.filter(function (u) {
    return String(u.username).toLowerCase() === uName &&
      verifyPassword(pwd, u.password_hash) &&
      String(u.trang_thai || 'ACTIVE') === 'ACTIVE';
  })[0];
  if (!found) throw new Error('Sai tên đăng nhập, mật khẩu hoặc tài khoản đã bị khóa.');

  // Tu dong nang cap mat khau plaintext cu sang SHA-256 + salt (AUD-03)
  if (String(found.password_hash || '').indexOf('sha256$') !== 0) {
    found.password_hash = hashPassword(pwd);
    writeTableAll_(TABLES.USERS, users);
  }

  var token = Utilities.getUuid();
  var sessionObj = { user_id: found.user_id, username: found.username, ho_ten: found.ho_ten, vai_tro: found.vai_tro };
  CacheService.getScriptCache().put('SS_SESS_' + token, JSON.stringify(sessionObj), 21600);
  return { ok: true, token: token, user: sessionObj };
}

function verifySession_(token) {
  if (!token) throw new Error('Chưa đăng nhập. Vui lòng đăng nhập để thực hiện thao tác.');
  var raw = CacheService.getScriptCache().get('SS_SESS_' + token);
  if (!raw) throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
  return JSON.parse(raw);
}

function getAppState(token) {
  var user = verifySession_(token);
  var warehouses = readTable_(TABLES.WAREHOUSES);
  var locators = readTable_(TABLES.LOCATORS);
  var categories = readTable_(TABLES.CATEGORIES);
  var catalog = readTable_(TABLES.CATALOG);
  var lots = readTable_(TABLES.LOTS);
  var vouchers = readTable_(TABLES.DOCUMENTS);
  var ledger = readTable_(TABLES.LEDGER);

  categories.forEach(function (cat) {
    cat.seg1 = String(cat.seg1 || '').replace(/^'/, '');
    cat.seg2 = ('00' + String(cat.seg2 || '').replace(/^'/, '')).slice(-2);
    cat.seg3 = ('00' + String(cat.seg3 || '').replace(/^'/, '')).slice(-2);
    var rawCode = String(cat.ma_loai_hang || '').replace(/^'/, '');
    cat.ma_loai_hang = /^\d\.\d{2}\.\d{2}$/.test(rawCode) ? rawCode : (cat.seg1 + '.' + cat.seg2 + '.' + cat.seg3);
  });

  vouchers.forEach(function (v) {
    v.so_chung_tu = String(v.so_chung_tu || '').replace(/^'/, '');
    v.tong_so_luong = Number(v.tong_so_luong) || 0;
    v.tong_gia_tri = Number(v.tong_gia_tri) || 0;
    try { v.chi_tiet = v.chi_tiet_json ? JSON.parse(v.chi_tiet_json) : []; } catch (e) { v.chi_tiet = []; }
  });

  catalog.forEach(function (c) {
    c.sku_id = String(c.sku_id || '').replace(/^'/, '');
    c.ma_hang = String(c.ma_hang || c.sku_id).replace(/^'/, '');
    c.ma_loai_hang = String(c.ma_loai_hang || '').replace(/^'/, '');
    if (!/^\d\.\d{2}\.\d{2}$/.test(c.ma_loai_hang) && /^\d{8}$/.test(c.ma_hang)) {
      c.ma_loai_hang = c.ma_hang.slice(0, 1) + '.' + c.ma_hang.slice(1, 3) + '.' + c.ma_hang.slice(3, 5);
    }
    c.quan_ly_hsd = (c.quan_ly_hsd === true || String(c.quan_ly_hsd).toUpperCase() === 'TRUE');
    c.ton_toi_thieu = Number(c.ton_toi_thieu) || 0;
    c.nguong_ton_lau_ngay = Number(c.nguong_ton_lau_ngay) || 60;
    c.gia_von_tham_chieu = Number(c.gia_von_tham_chieu) || 0;
  });
  lots.forEach(function (l) {
    l.ma_lo = String(l.ma_lo || '').replace(/^'/, '');
    l.lo_id = String(l.lo_id || l.ma_lo).replace(/^'/, '');
    l.sku_id = String(l.sku_id || '').replace(/^'/, '');
    l.ma_hang = String(l.ma_hang || l.sku_id).replace(/^'/, '');
    l.ma_loai_hang = String(l.ma_loai_hang || '').replace(/^'/, '');
    if (!/^\d\.\d{2}\.\d{2}$/.test(l.ma_loai_hang) && /^\d{8}$/.test(l.ma_hang)) {
      l.ma_loai_hang = l.ma_hang.slice(0, 1) + '.' + l.ma_hang.slice(1, 3) + '.' + l.ma_hang.slice(3, 5);
    }
    l.so_luong_nhap = Number(l.so_luong_nhap) || 0;
    l.so_luong_ton = Number(l.so_luong_ton) || 0;
  });
  ledger.forEach(function (t) {
    t.lo_id = String(t.lo_id || '').replace(/^'/, '');
    t.phieu_id = String(t.phieu_id || '').replace(/^'/, '');
    t.sku_id = String(t.sku_id || '').replace(/^'/, '');
    t.so_luong_thay_doi = Number(t.so_luong_thay_doi) || 0;
    t.dung_fifo = normalizeFifoFlag(t.dung_fifo);
  });

  var companyCfg = readCompanyConfig_();
  var usersRaw = readTable_(TABLES.USERS);
  if (!usersRaw.length) usersRaw = DEFAULT_USERS;

  return {
    company: companyCfg.company_name || 'Công ty HAUI',
    company_config: companyCfg,
    mode: 'LIVE',
    server_today: formatDateYMD(new Date()),
    user: user,
    nguoi_dung: sanitizeUsersForClient(usersRaw),
    kho: warehouses,
    vi_tri: locators,
    danh_muc_category: categories,
    mat_hang: catalog,
    lo_hang: lots,
    phieu_nghiep_vu: vouchers,
    giao_dich: ledger
  };
}

function executeTransaction(token, action, payload) {
  var user = verifySession_(token);
  if (action === 'BACKUP_NOW') {
    assertRolePermission(user, 'BACKUP_NOW');
    var bInfo = backupSpreadsheetToDrive();
    if (payload && payload.enable_daily_trigger) {
      setupDailyBackupTrigger();
    }
    return { ok: true, backup: bInfo, message: 'Đã sao lưu Google Sheet: ' + bInfo.file_name, data: getAppState(token) };
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(30000); // AUD-06: Tang nguong cho lock len 30s
  try {
    var state = getAppState(token);
    // Nap du nguoi_dung (gom password_hash) cho cac thao tac quan tri user / doi mat khau
    if (action === 'USER_UPSERT' || action === 'USER_TOGGLE_ACTIVE' || action === 'USER_RESET_PASSWORD' || action === 'CHANGE_PASSWORD') {
      state.nguoi_dung = readTable_(TABLES.USERS);
      if (!state.nguoi_dung.length) state.nguoi_dung = DEFAULT_USERS.map(function (u) { return Object.assign({}, u); });
    }
    var res = executeAtomicStateOp(state, action, payload, user);
    if (!res.idempotent) {
      saveFullState_(res.state, action);
    }
    return {
      ok: true,
      idempotent: Boolean(res.idempotent),
      message: res.message || null,
      ma_lo: res.ma_lo || null,
      ma_hang: res.ma_hang || null,
      ma_loai_hang: res.ma_loai_hang || null,
      so_chung_tu: res.so_chung_tu || null,
      voucher: res.voucher || null,
      imported: res.imported || 0,
      added: res.added || 0,
      skipped_errors: res.skipped_errors || [],
      data: getAppState(token)
    };
  } finally {
    lock.releaseLock();
  }
}

function saveFullState_(db, action) {
  var all = !action || action === 'RESET_LIVE_SEED' || action === 'BULK_IMPORT';
  var isStockOp = action === 'RECEIVE' || action === 'ISSUE' || action === 'MOVE' || action === 'CREATE_VOUCHER' || action === 'CANCEL_VOUCHER' || action === 'CANCEL_WRONG_RECEIVE' || action === 'ADJUST';
  var isUserOp = action === 'USER_UPSERT' || action === 'USER_TOGGLE_ACTIVE' || action === 'USER_RESET_PASSWORD' || action === 'CHANGE_PASSWORD';
  if (isUserOp) {
    writeTableAll_(TABLES.USERS, db.nguoi_dung || []);
  }
  if (action === 'UPDATE_COMPANY_CONFIG') {
    writeCompanyConfig_(db.company_config);
  }
  if (all || action === 'MANAGE_WAREHOUSE') {
    writeTableAll_(TABLES.WAREHOUSES, db.kho || []);
    writeTableAll_(TABLES.LOCATORS, db.vi_tri || []);
  } else if (isStockOp) {
    writeTableAll_(TABLES.LOCATORS, db.vi_tri || []);
  }
  if (all || action === 'ADD_CATEGORY') {
    writeTableAll_(TABLES.CATEGORIES, db.danh_muc_category || []);
  }
  if (all || action === 'ADD_SKU' || action === 'EDIT_SKU') {
    writeTableAll_(TABLES.CATALOG, db.mat_hang || []);
  }
  if (all || isStockOp) {
    writeTableAll_(TABLES.LOTS, db.lo_hang || []);
    writeTableAll_(TABLES.DOCUMENTS, (db.phieu_nghiep_vu || []).map(function (v) {
      var copy = Object.assign({}, v);
      if (!copy.chi_tiet_json && Array.isArray(copy.chi_tiet)) copy.chi_tiet_json = JSON.stringify(copy.chi_tiet);
      return copy;
    }));
    var stockRows = (db.lo_hang || []).filter(function (l) { return Number(l.so_luong_ton) > 0 && l.trang_thai === 'CON_TON'; }).map(function (l) {
      return { kho_id: l.kho_id, vi_tri_id: l.vi_tri_id, lo_id: l.ma_lo, sku_id: l.sku_id, so_luong_ton: Number(l.so_luong_ton), cap_nhat_luc: new Date().toISOString() };
    });
    writeTableAll_(TABLES.STOCK, stockRows);
  }
  // AUD-02: Chi ghi de toan bang giao_dich khi RESET_LIVE_SEED; con lai dung append-only thuc thu!
  if (action === 'RESET_LIVE_SEED') {
    writeTableAll_(TABLES.LEDGER, db.giao_dich || []);
  } else {
    appendNewLedgerRows_(db.giao_dich || []);
  }
}

// Node.js test & local server export
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    DEFAULT_USERS: DEFAULT_USERS,
    DEFAULT_COMPANY_CONFIG: DEFAULT_COMPANY_CONFIG,
    hashPassword: hashPassword,
    verifyPassword: verifyPassword,
    sanitizeUsersForClient: sanitizeUsersForClient,
    isTxIdRecorded: isTxIdRecorded,
    formatDateYMD: formatDateYMD,
    daysBetweenYMD: daysBetweenYMD,
    normalizeLot: normalizeLot,
    normalizeFifoFlag: normalizeFifoFlag,
    generateItemCodeFromCategory: generateItemCodeFromCategory,
    generateLotCode: generateLotCode,
    generateSequentialVoucherNo: generateSequentialVoucherNo,
    validateSlotForReceive: validateSlotForReceive,
    checkFifoFefo: checkFifoFefo,
    canCancelWrongReceive: canCancelWrongReceive,
    assertRolePermission: assertRolePermission,
    executeAtomicStateOp: executeAtomicStateOp
  };
}
