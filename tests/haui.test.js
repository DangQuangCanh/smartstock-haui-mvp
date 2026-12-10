const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const engine = require('../gas/Code.gs');

const ds = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'haui-dataset.json'), 'utf8'));

const ADMIN = { user_id: 'U01', username: 'canh.dq', ho_ten: 'Đặng Quang Cảnh', vai_tro: 'ADMIN' };
const MANAGER = { user_id: 'U03', username: 'hoa.tt', ho_ten: 'Thân Thị Hòa', vai_tro: 'MANAGER' };
const KEEPER = { user_id: 'U04', username: 'han.nth', ho_ten: 'Nguyễn Thị Hải Hân', vai_tro: 'KEEPER' };
const WORKER = { user_id: 'U06', username: 'bang.nx', ho_ten: 'Nguyễn Xuân Bằng', vai_tro: 'WORKER' };

test('SmartStock HAUI dataset: 19 3-segment categories, 52 8-digit items, 3 warehouses, 90 locators, 6 operators', () => {
  assert.equal(ds.danh_muc_category.length, 19);
  ds.danh_muc_category.forEach((c) => {
    assert.match(c.ma_loai_hang, /^\d\.\d{2}\.\d{2}$/);
    assert.equal(c.ma_loai_hang, `${c.seg1}.${c.seg2}.${c.seg3}`);
  });
  assert.equal(ds.mat_hang.length, 52);
  ds.mat_hang.forEach((m) => {
    assert.match(m.ma_hang, /^\d{8}$/);
    assert.ok(m.ma_loai_hang, 'Item must reference ma_loai_hang');
    assert.equal(m.ma_hang.slice(0, 5), m.ma_loai_hang.replace(/\./g, ''));
  });
  assert.equal(ds.kho.length, 3);
  assert.equal(ds.vi_tri.filter((v) => v.kho_id === 'K1').length, 40);
  assert.equal(ds.vi_tri.filter((v) => v.kho_id === 'K2').length, 40);
  assert.equal(ds.vi_tri.filter((v) => v.kho_id === 'K3').length, 10);
  assert.equal(ds.vi_tri.filter((v) => v.kho_id === 'K3' && v.trang_thai === 'KHOA').length, 2);
  assert.equal(engine.DEFAULT_USERS.length, 6);
});

test('Category 3-segment & 8-digit Item auto-generation (Hoa Sen style)', () => {
  const state = JSON.parse(JSON.stringify(ds));

  // Add new Category 1.06.01
  const rCat = engine.executeAtomicStateOp(state, 'ADD_CATEGORY', {
    tx_id: 'TX-CAT-NEW-1',
    seg1: '1', ten_nhom_1: 'Vật tư & CCDC (Kho 1)',
    seg2: '06', ten_nhom_2: 'Thiết bị đo kiểm',
    seg3: '01', mo_ta: 'Thước cặp & Panme cơ khí'
  }, ADMIN);
  assert.equal(rCat.ok, true);
  assert.equal(rCat.ma_loai_hang, '1.06.01');
  assert.equal(state.danh_muc_category.length, 20);

  // Reject duplicate Category
  assert.throws(() => {
    engine.executeAtomicStateOp(state, 'ADD_CATEGORY', {
      tx_id: 'TX-CAT-DUP',
      seg1: '1', ten_nhom_1: 'Dup',
      seg2: '06', ten_nhom_2: 'Dup',
      seg3: '01', mo_ta: 'Dup'
    }, ADMIN);
  }, /đã tồn tại/);

  // Auto-generate 8-digit item under 1.06.01 -> 10601001
  const rItem = engine.executeAtomicStateOp(state, 'ADD_SKU', {
    tx_id: 'TX-ITEM-AUTO-1',
    ma_loai_hang: '1.06.01',
    ten_hang: 'Thước cặp điện tử Mitutoyo 150mm',
    don_vi_tinh: 'cái',
    gia_von_tham_chieu: 1250000
  }, ADMIN);
  assert.equal(rItem.ok, true);
  assert.equal(rItem.ma_hang, '10601001');

  // Auto-generate next item under 1.01.01 (already has 10101001..10101002 -> 10101003)
  const expectedNext = engine.generateItemCodeFromCategory('1.01.01', state.mat_hang);
  const rItem2 = engine.executeAtomicStateOp(state, 'ADD_SKU', {
    tx_id: 'TX-ITEM-AUTO-2',
    ma_loai_hang: '1.01.01',
    ten_hang: 'Keo dán sắt nhanh 502',
    don_vi_tinh: 'lọ'
  }, ADMIN);
  assert.equal(rItem2.ma_hang, expectedNext);
  assert.match(rItem2.ma_hang, /^10101\d{3}$/);
});

test('Decoupled Locator-Item-Lot: RECEIVE into any empty slot across warehouses + custom Lot code + cross-warehouse MOVE', () => {
  const state = JSON.parse(JSON.stringify(ds));
  const emptyK2Slot = state.vi_tri.find((v) => v.kho_id === 'K2' && v.trang_thai === 'TRONG');
  const emptyK1Slot = state.vi_tri.find((v) => v.kho_id === 'K1' && v.trang_thai === 'TRONG');
  assert.ok(emptyK2Slot && emptyK1Slot);

  // Place K1 item (10101001) directly into an empty K2 slot with custom Lot code, NSX, quality, origin
  const rRec = engine.executeAtomicStateOp(state, 'RECEIVE', {
    tx_id: 'TX-DEC-REC-1',
    sku_id: '10101001',
    vi_tri_id: emptyK2Slot.vi_tri_id,
    qty: 12,
    ngay_nhap: '2026-12-09',
    ngay_sx: '2026-11-20',
    han_su_dung: '2027-11-20',
    chat_luong: 'Loại 2',
    xuat_xu: 'NK',
    custom_ma_lo: 'LOT-10101001-CUSTOM-Q2'
  }, KEEPER);
  assert.equal(rRec.ok, true);
  assert.equal(rRec.ma_lo, 'LOT-10101001-CUSTOM-Q2');

  const createdLot = state.lo_hang.find((l) => l.ma_lo === 'LOT-10101001-CUSTOM-Q2');
  assert.equal(createdLot.kho_id, 'K2'); // follows actual locator warehouse
  assert.equal(createdLot.vi_tri_id, emptyK2Slot.vi_tri_id);
  assert.equal(createdLot.ngay_sx, '2026-11-20');
  assert.equal(createdLot.chat_luong, 'Loại 2');
  assert.equal(createdLot.xuat_xu, 'NK');

  // Reject duplicate custom_ma_lo
  assert.throws(() => {
    engine.executeAtomicStateOp(state, 'RECEIVE', {
      tx_id: 'TX-DEC-REC-DUP',
      sku_id: '10101001',
      vi_tri_id: emptyK1Slot.vi_tri_id,
      qty: 5,
      custom_ma_lo: 'LOT-10101001-CUSTOM-Q2'
    }, KEEPER);
  }, /đã tồn tại/);

  // Cross-warehouse MOVE: move that lot from K2 slot to K1 empty slot
  const rMove = engine.executeAtomicStateOp(state, 'MOVE', {
    tx_id: 'TX-DEC-MOVE-1',
    ma_lo: 'LOT-10101001-CUSTOM-Q2',
    to_slot: emptyK1Slot.vi_tri_id
  }, KEEPER);
  assert.equal(rMove.ok, true);
  assert.equal(createdLot.kho_id, 'K1');
  assert.equal(createdLot.vi_tri_id, emptyK1Slot.vi_tri_id);
  assert.equal(emptyK2Slot.trang_thai, 'TRONG');
  assert.equal(emptyK1Slot.trang_thai, 'DANG_CHUA');
});

test('BUG-01 fix: duplicate tx_id is rejected idempotently (no double deduction)', () => {
  const state = JSON.parse(JSON.stringify(ds));
  const lot = state.lo_hang[0];
  const initialQty = Number(lot.so_luong_ton);

  const r1 = engine.executeAtomicStateOp(state, 'ISSUE', { tx_id: 'TX-DUP-001', ma_lo: lot.ma_lo, qty: 2 }, KEEPER);
  assert.equal(r1.ok, true);
  assert.equal(state.lo_hang[0].so_luong_ton, initialQty - 2);

  const r2 = engine.executeAtomicStateOp(state, 'ISSUE', { tx_id: 'TX-DUP-001', ma_lo: lot.ma_lo, qty: 2 }, KEEPER);
  assert.equal(r2.idempotent, true);
  assert.equal(state.lo_hang[0].so_luong_ton, initialQty - 2);
});

test('BUG-02 & BUG-07 fix: ADD_SKU rejects duplicate code; EDIT_SKU locks code & logs audit', () => {
  const state = JSON.parse(JSON.stringify(ds));
  assert.throws(() => {
    engine.executeAtomicStateOp(state, 'ADD_SKU', {
      tx_id: 'TX-CAT-1', ma_hang: '10101001', ma_loai_hang: '1.01.01', ten_hang: 'TEST AUDIT trung ma', don_vi_tinh: 'hộp', gia_von_tham_chieu: 500000
    }, ADMIN);
  }, /đã tồn tại/);

  const orig = state.mat_hang.find((m) => m.ma_hang === '10101001');
  assert.notEqual(orig.ten_hang, 'TEST AUDIT trung ma');

  const beforeLedger = state.giao_dich.length;
  engine.executeAtomicStateOp(state, 'EDIT_SKU', {
    tx_id: 'TX-CAT-2', sku_id: '10101001', ma_hang: '99999999', ten_hang: 'Keo Epoxy Updated', don_vi_tinh: 'bộ', gia_von_tham_chieu: 190000
  }, ADMIN);
  const after = state.mat_hang.find((m) => m.sku_id === '10101001');
  assert.equal(after.ma_hang, '10101001'); // locked!
  assert.equal(after.ten_hang, 'Keo Epoxy Updated');
  assert.equal(state.giao_dich.length, beforeLedger + 1);
  assert.equal(state.giao_dich[state.giao_dich.length - 1].loai_gd, 'SUA_SKU');
});

test('BUG-03 fix: Server-side RBAC blocks WORKER/KEEPER from restricted actions', () => {
  const state = JSON.parse(JSON.stringify(ds));
  assert.throws(() => {
    engine.executeAtomicStateOp(state, 'ADJUST', { tx_id: 'TX-A1', ma_lo: state.lo_hang[0].ma_lo, real_qty: 1, reason: 'Test' }, WORKER);
  }, /Từ chối quyền \(403\)/);
  assert.throws(() => {
    engine.executeAtomicStateOp(state, 'ADJUST', { tx_id: 'TX-A2', ma_lo: state.lo_hang[0].ma_lo, real_qty: 1, reason: 'Test' }, KEEPER);
  }, /Từ chối quyền \(403\)/);
  assert.throws(() => {
    engine.executeAtomicStateOp(state, 'ADD_CATEGORY', { tx_id: 'TX-A3', ma_nhom_1: '9', ma_nhom_2: '01', segment3: '01', description: 'Test' }, WORKER);
  }, /Từ chối quyền \(403\)/);
  assert.throws(() => {
    engine.executeAtomicStateOp(state, 'ADD_SKU', { tx_id: 'TX-A4', ma_loai_hang: '1.01.01', ten_hang: 'Test' }, WORKER);
  }, /Từ chối quyền \(403\)/);
  const res = engine.executeAtomicStateOp(state, 'ADJUST', { tx_id: 'TX-A5', ma_lo: state.lo_hang[0].ma_lo, real_qty: 5, reason: 'Kiểm kê' }, MANAGER);
  assert.equal(res.ok, true);
  assert.equal(state.giao_dich[state.giao_dich.length - 1].nguoi_thuc_hien, 'Thân Thị Hòa (MANAGER)');
});

test('BUG-06 fix: Issuing from depleted lot throws clear user-facing error', () => {
  const state = JSON.parse(JSON.stringify(ds));
  const lot = state.lo_hang[0];
  lot.so_luong_ton = 0;
  lot.trang_thai = 'DA_XUAT_HET';
  assert.throws(() => {
    engine.executeAtomicStateOp(state, 'ISSUE', { tx_id: 'TX-DEP-1', ma_lo: lot.ma_lo, qty: 3 }, KEEPER);
  }, /đã hết tồn kho/);
});

test('Slot validation & FEFO/FIFO engine still pass cleanly', () => {
  assert.equal(engine.validateSlotForReceive(ds.vi_tri, ds.lo_hang, 'K1-A-K01-T1-01').ok, false);
  assert.equal(engine.validateSlotForReceive(ds.vi_tri, ds.lo_hang, 'K3-C-B09-T1-01').ok, false);
  assert.equal(engine.validateSlotForReceive(ds.vi_tri, ds.lo_hang, 'K3-C-B01-T1-01').ok, true);
  const ccdcLots = ds.lo_hang.filter((l) => l.sku_id === '10101001');
  const t2 = ccdcLots.find((l) => l.vi_tri_id.includes('-T2-'));
  assert.equal(engine.checkFifoFefo(ds.lo_hang, ds.mat_hang, t2.ma_lo).compliant, false);
});

test('Batch Staging Voucher (CREATE_VOUCHER) + Sequential No + CANCEL_VOUCHER returns stock & preserves audit trail', () => {
  const state = JSON.parse(JSON.stringify(ds));
  // Verify multi-lot dataset: 114 lots total, each active item has 4-5 lots
  assert.equal(state.lo_hang.length, 114);
  const lotsPerItem = {};
  state.lo_hang.forEach((l) => { lotsPerItem[l.sku_id] = (lotsPerItem[l.sku_id] || 0) + 1; });
  Object.values(lotsPerItem).forEach((cnt) => { assert.ok(cnt >= 4 && cnt <= 5); });

  const lot1 = state.lo_hang[0]; // 10101001 oldest lot
  const lot2 = state.lo_hang[5]; // 10101002 oldest lot
  const init1 = Number(lot1.so_luong_ton);
  const init2 = Number(lot2.so_luong_ton);

  // Must require nguoi_nhan_ban_giao
  assert.throws(() => {
    engine.executeAtomicStateOp(state, 'CREATE_VOUCHER', {
      tx_id: 'TX-V-ERR', loai_phieu: 'XUAT', nguoi_nhan_ban_giao: '', items: [{ ma_lo: lot1.ma_lo, qty: 1 }]
    }, KEEPER);
  }, /Người nhận bàn giao/);

  // Create sequential outbound voucher combining 2 lots into 1 voucher number
  const rOut = engine.executeAtomicStateOp(state, 'CREATE_VOUCHER', {
    tx_id: 'TX-V-OUT-1', loai_phieu: 'XUAT', ngay_chung_tu: '2026-12-09',
    bo_phan_don_vi: 'Xưởng Cơ khí HAUI', nguoi_nhan_ban_giao: 'Phạm Văn Nam (Tổ trưởng)',
    ghi_chu: 'Gom xuất đợt sáng',
    items: [
      { ma_lo: lot1.ma_lo, qty: 2 },
      { ma_lo: lot2.ma_lo, qty: 3 }
    ]
  }, KEEPER);
  assert.equal(rOut.ok, true);
  assert.equal(rOut.so_chung_tu, 'PX-202612-0002'); // sequential after seeded PX-202612-0001
  assert.equal(lot1.so_luong_ton, init1 - 2);
  assert.equal(lot2.so_luong_ton, init2 - 3);
  assert.equal(rOut.voucher.trang_thai, 'COMPLETED');

  // WORKER cannot CANCEL_VOUCHER (403)
  assert.throws(() => {
    engine.executeAtomicStateOp(state, 'CANCEL_VOUCHER', {
      tx_id: 'TX-CV-403', so_chung_tu: rOut.so_chung_tu, ly_do_huy: 'Test'
    }, WORKER);
  }, /Từ chối quyền \(403\)/);

  // KEEPER cancels voucher -> stock returns to both lots, voucher stays in list as CANCELLED
  const rCancel = engine.executeAtomicStateOp(state, 'CANCEL_VOUCHER', {
    tx_id: 'TX-CV-1', so_chung_tu: rOut.so_chung_tu, ly_do_huy: 'Xuất nhầm lệnh sản xuất'
  }, KEEPER);
  assert.equal(rCancel.ok, true);
  assert.equal(rCancel.voucher.trang_thai, 'CANCELLED');
  assert.equal(lot1.so_luong_ton, init1);
  assert.equal(lot2.so_luong_ton, init2);

  // Next outbound voucher MUST continue sequentially (0003, never reusing cancelled 0002)
  const rOutNext = engine.executeAtomicStateOp(state, 'CREATE_VOUCHER', {
    tx_id: 'TX-V-OUT-2', loai_phieu: 'XUAT', ngay_chung_tu: '2026-12-09',
    bo_phan_don_vi: 'Xưởng Điện', nguoi_nhan_ban_giao: 'Lê Văn Long',
    items: [{ ma_lo: lot1.ma_lo, qty: 1 }]
  }, KEEPER);
  assert.equal(rOutNext.so_chung_tu, 'PX-202612-0003');

  // Inbound batch voucher (PN-202612-0002) + cancel returns/removes stock cleanly
  const emptySlot = state.vi_tri.find((v) => v.kho_id === 'K1' && v.trang_thai === 'TRONG');
  const rIn = engine.executeAtomicStateOp(state, 'CREATE_VOUCHER', {
    tx_id: 'TX-V-IN-1', loai_phieu: 'NHAP', ngay_chung_tu: '2026-12-09',
    bo_phan_don_vi: 'NCC ABC', nguoi_nhan_ban_giao: 'Nguyễn Thị Hải Hân',
    items: [{ sku_id: '10101001', vi_tri_id: emptySlot.vi_tri_id, qty: 15, chat_luong: 'Loại 1', xuat_xu: 'ND' }]
  }, KEEPER);
  assert.equal(rIn.so_chung_tu, 'PN-202612-0002');
  assert.equal(emptySlot.trang_thai, 'DANG_CHUA');

  const rCancelIn = engine.executeAtomicStateOp(state, 'CANCEL_VOUCHER', {
    tx_id: 'TX-CV-IN-1', so_chung_tu: rIn.so_chung_tu, ly_do_huy: 'Nhập nhầm NCC'
  }, KEEPER);
  assert.equal(rCancelIn.voucher.trang_thai, 'CANCELLED');
  assert.equal(emptySlot.trang_thai, 'TRONG');
});

test('MUC #1, #2, #3, #4: Unified PN/PX numbering, Warehouse Config, Bulk Excel Import with row errors & RESET_LIVE_SEED', () => {
  const state = JSON.parse(JSON.stringify(ds));

  // MUC #3: Single ISSUE uses unified sequential PX-YYYYMM-xxxx (NOT timestamp!)
  const rSingleOut = engine.executeAtomicStateOp(state, 'ISSUE', {
    tx_id: 'TX-UNIF-OUT-1', ma_lo: state.lo_hang[0].ma_lo, qty: 1
  }, WORKER);
  assert.match(rSingleOut.so_chung_tu, /^PX-\d{6}-\d{4}$/);
  assert.equal(rSingleOut.so_chung_tu, 'PX-202612-0002');
  assert.ok(state.phieu_nghiep_vu.some((v) => v.so_chung_tu === 'PX-202612-0002'));

  // MUC #2: ADMIN adds new warehouse K4 and bulk-generates 6 locators (3 racks x 2 tiers)
  assert.throws(() => {
    engine.executeAtomicStateOp(state, 'MANAGE_WAREHOUSE', { sub_action: 'ADD_WAREHOUSE', kho_id: 'K4', ten_kho: 'Kho 4' }, KEEPER);
  }, /Từ chối quyền \(403\)/);
  engine.executeAtomicStateOp(state, 'MANAGE_WAREHOUSE', {
    tx_id: 'TX-WH-K4', sub_action: 'ADD_WAREHOUSE', kho_id: 'K4', ten_kho: 'Kho 4 — Thành phẩm', che_do_o: 'SINGLE_LOT'
  }, ADMIN);
  assert.equal(state.kho.length, 4);

  const rLocs = engine.executeAtomicStateOp(state, 'MANAGE_WAREHOUSE', {
    tx_id: 'TX-LOC-K4', sub_action: 'BULK_ADD_LOCATORS',
    kho_id: 'K4', khu: 'D', prefix_ke: 'K', from_ke: 1, to_ke: 3, so_tang: 2, so_o: 1
  }, ADMIN);
  assert.equal(rLocs.added, 6);
  assert.ok(state.vi_tri.some((v) => v.vi_tri_id === 'K4-D-K01-T1-01'));

  // MUC #1: BULK_IMPORT detects duplicate SKU & reports row error; skip_errors imports valid rows
  const rImp = engine.executeAtomicStateOp(state, 'BULK_IMPORT', {
    tx_id: 'TX-IMP-SKU', import_type: 'CATALOG', skip_errors: true,
    rows: [
      { _row: 2, ma_hang: '10101001', ma_loai_hang: '1.01.01', ten_hang: 'Trùng mã' },
      { _row: 3, ma_hang: '', ma_loai_hang: '1.01.01', ten_hang: 'Keo công nghiệp mới nhập Excel', don_vi_tinh: 'hộp', gia_von_tham_chieu: 220000 }
    ]
  }, KEEPER);
  assert.equal(rImp.imported, 1);
  assert.equal(rImp.skipped_errors.length, 1);
  assert.match(rImp.skipped_errors[0], /Dòng 2: Trùng mã hàng/);

  // MUC #4: RESET_LIVE_SEED requires ADMIN & exact confirmation
  assert.throws(() => {
    engine.executeAtomicStateOp(state, 'RESET_LIVE_SEED', { confirm: 'WRONG', seed_data: ds }, ADMIN);
  }, /LAM SACH LIVE/);
  const rReset = engine.executeAtomicStateOp(state, 'RESET_LIVE_SEED', { confirm: 'LAM SACH LIVE', seed_data: ds }, ADMIN);
  assert.equal(rReset.ok, true);
  assert.equal(state.kho.length, 3);
  assert.equal(state.mat_hang.length, 52);
});

test('AUD-01 fix: Idempotency blocks duplicate CREATE_VOUCHER and CANCEL_VOUCHER with same tx_id', () => {
  const state = JSON.parse(JSON.stringify(ds));
  const lot1 = state.lo_hang[0];
  const initQty = Number(lot1.so_luong_ton);

  const v1 = engine.executeAtomicStateOp(state, 'CREATE_VOUCHER', {
    tx_id: 'TX-AUD01-BATCH', loai_phieu: 'XUAT', ngay_chung_tu: '2026-12-09',
    bo_phan_don_vi: 'Xưởng A', nguoi_nhan_ban_giao: 'Nguyễn Văn A',
    items: [{ ma_lo: lot1.ma_lo, qty: 2 }]
  }, KEEPER);
  assert.equal(v1.ok, true);
  assert.equal(Boolean(v1.idempotent), false);
  assert.equal(lot1.so_luong_ton, initQty - 2);

  // Retry exact same tx_id -> MUST be idempotent and NOT deduct stock a second time!
  const v2 = engine.executeAtomicStateOp(state, 'CREATE_VOUCHER', {
    tx_id: 'TX-AUD01-BATCH', loai_phieu: 'XUAT', ngay_chung_tu: '2026-12-09',
    bo_phan_don_vi: 'Xưởng A', nguoi_nhan_ban_giao: 'Nguyễn Văn A',
    items: [{ ma_lo: lot1.ma_lo, qty: 2 }]
  }, KEEPER);
  assert.equal(v2.ok, true);
  assert.equal(v2.idempotent, true);
  assert.equal(lot1.so_luong_ton, initQty - 2);

  // Cancel voucher twice with same tx_id -> second call MUST be idempotent and NOT double-refund!
  const c1 = engine.executeAtomicStateOp(state, 'CANCEL_VOUCHER', {
    tx_id: 'TX-AUD01-CANCEL', so_chung_tu: v1.so_chung_tu, ly_do_huy: 'Hủy thử'
  }, KEEPER);
  assert.equal(c1.ok, true);
  assert.equal(Boolean(c1.idempotent), false);
  assert.equal(lot1.so_luong_ton, initQty);

  const c2 = engine.executeAtomicStateOp(state, 'CANCEL_VOUCHER', {
    tx_id: 'TX-AUD01-CANCEL', so_chung_tu: v1.so_chung_tu, ly_do_huy: 'Hủy thử'
  }, KEEPER);
  assert.equal(c2.ok, true);
  assert.equal(c2.idempotent, true);
  assert.equal(lot1.so_luong_ton, initQty);
});

test('AUD-03, AUD-05, AUD-08 fix: SHA-256 password hashing, User Management, Change Password & Company Branding', () => {
  // Default users must be hashed (never plaintext '123456')
  engine.DEFAULT_USERS.forEach((u) => {
    assert.ok(u.password_hash.startsWith('sha256$'), 'Password must be SHA-256 hashed');
    assert.equal(engine.verifyPassword('123456', u.password_hash), true);
    assert.equal(engine.verifyPassword('wrongpwd', u.password_hash), false);
  });

  const state = JSON.parse(JSON.stringify(ds));
  state.nguoi_dung = engine.DEFAULT_USERS.map((u) => Object.assign({}, u));

  // Non-ADMIN blocked from USER_UPSERT and UPDATE_COMPANY_CONFIG
  assert.throws(() => {
    engine.executeAtomicStateOp(state, 'USER_UPSERT', { mode: 'ADD', username: 'nam.nv', ho_ten: 'Nam', vai_tro: 'WORKER', password: 'secret123' }, KEEPER);
  }, /Từ chối quyền \(403\)/);
  assert.throws(() => {
    engine.executeAtomicStateOp(state, 'UPDATE_COMPANY_CONFIG', { company_name: 'Xưởng ABC' }, MANAGER);
  }, /Từ chối quyền \(403\)/);

  // ADMIN adds new user -> password hashed, sanitized for client
  engine.executeAtomicStateOp(state, 'USER_UPSERT', {
    tx_id: 'TX-U1', mode: 'ADD', username: 'nam.nv', ho_ten: 'Nguyễn Văn Nam', vai_tro: 'KEEPER', password: 'secret123'
  }, ADMIN);
  const newU = state.nguoi_dung.find((u) => u.username === 'nam.nv');
  assert.ok(newU && newU.password_hash.startsWith('sha256$'));
  assert.equal(engine.verifyPassword('secret123', newU.password_hash), true);
  assert.equal(engine.sanitizeUsersForClient(state.nguoi_dung)[0].password_hash, undefined);

  // User changes own password
  engine.executeAtomicStateOp(state, 'CHANGE_PASSWORD', {
    tx_id: 'TX-U2', old_password: 'secret123', new_password: 'newSecret456'
  }, newU);
  assert.equal(engine.verifyPassword('newSecret456', newU.password_hash), true);
  assert.equal(engine.verifyPassword('secret123', newU.password_hash), false);

  // ADMIN locks user
  engine.executeAtomicStateOp(state, 'USER_TOGGLE_ACTIVE', { tx_id: 'TX-U3', username: 'nam.nv' }, ADMIN);
  assert.equal(newU.trang_thai, 'LOCKED');

  // ADMIN updates company branding
  engine.executeAtomicStateOp(state, 'UPDATE_COMPANY_CONFIG', {
    tx_id: 'TX-CFG1', company_name: 'Công ty TNHH Cơ khí Minh Phát', department: 'Kho Vật tư', address: 'Hà Nội', logo_url: ''
  }, ADMIN);
  assert.equal(state.company_config.company_name, 'Công ty TNHH Cơ khí Minh Phát');
  assert.equal(state.company, 'Công ty TNHH Cơ khí Minh Phát');
});
