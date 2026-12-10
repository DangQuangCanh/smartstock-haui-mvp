/**
 * SmartStock HAUI Dataset Generator v2.4 (Chuan Oracle/Hoa Sen 3-Segment Category)
 * - Bang danh_muc_category: seg1 (1 so) . seg2 (2 so) . seg3 (2 so) -> ma_loai_hang (VD: 1.01.01)
 * - Bang mat_hang (Item Catalog): ma_hang 8 so tu sinh tu ma_loai_hang = seg1 + seg2 + seg3 + STT(3 so) (VD: 10101001)
 * - Bang lo_hang: Phan biet theo ma_lo (tu sinh hoac nhap tay), ngay_sx, chat_luong (Loại 1/2/Chờ QC), xuat_xu (ND/NK)
 * - Bang vi_tri (Locator): Tach biet hoan toan voi mat_hang & lo_hang de linh hoat cat/chuyen vi tri
 */

const fs = require('fs');
const path = require('path');

function todayYMD() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

function addDays(baseYmd, offset) {
  const [y, m, d] = baseYmd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + offset);
  return dt.getUTCFullYear() + '-' + String(dt.getUTCMonth() + 1).padStart(2, '0') + '-' + String(dt.getUTCDate()).padStart(2, '0');
}

const today = todayYMD();

// 1. 6 Nguoi van hanh
const nguoi_dung = [
  { user_id: 'U01', username: 'canh.dq', password_hash: '123456', ho_ten: 'Đặng Quang Cảnh', vai_tro: 'ADMIN', trang_thai: 'ACTIVE' },
  { user_id: 'U02', username: 'liem.tdh', password_hash: '123456', ho_ten: 'Tô Đức Hồng Liêm', vai_tro: 'ADMIN', trang_thai: 'ACTIVE' },
  { user_id: 'U03', username: 'hoa.tt', password_hash: '123456', ho_ten: 'Thân Thị Hòa', vai_tro: 'MANAGER', trang_thai: 'ACTIVE' },
  { user_id: 'U04', username: 'han.nth', password_hash: '123456', ho_ten: 'Nguyễn Thị Hải Hân', vai_tro: 'KEEPER', trang_thai: 'ACTIVE' },
  { user_id: 'U05', username: 'chi.lk', password_hash: '123456', ho_ten: 'Lê Kim Chi', vai_tro: 'KEEPER', trang_thai: 'ACTIVE' },
  { user_id: 'U06', username: 'bang.nx', password_hash: '123456', ho_ten: 'Nguyễn Xuân Bằng', vai_tro: 'WORKER', trang_thai: 'ACTIVE' }
];

// 2. 3 Kho HAUI
const kho = [
  { kho_id: 'K1', ma_kho: 'K1', ten_kho: 'Kho 1 — Vật tư & Công cụ dụng cụ (CCDC)', che_do_o: 'SINGLE_LOT', tang_so: 2, ke_moi_tang: 20, mo_ta: '2 tầng × 20 khung kệ (1 lô/khung kệ), tách biệt Locator & Item', revision_uuid: 'rev-k1-001', che_do_moi_truong: 'DEMO' },
  { kho_id: 'K2', ma_kho: 'K2', ten_kho: 'Kho 2 — Nguyên liệu Thực phẩm đóng gói / hộp', che_do_o: 'SINGLE_LOT', tang_so: 2, ke_moi_tang: 20, mo_ta: '2 tầng × 20 khung kệ (1 lô/khung kệ), quản lý HSD nghiêm ngặt FEFO/FIFO', revision_uuid: 'rev-k2-001', che_do_moi_truong: 'DEMO' },
  { kho_id: 'K3', ma_kho: 'K3', ten_kho: 'Kho 3 — Vật tư Xây dựng (Dự án nâng cấp kho)', che_do_o: 'MULTI_LOT', tang_so: 1, ke_moi_tang: 10, mo_ta: 'Khu tập kết vật tư phục vụ dự án nâng cấp kho đang khởi công', revision_uuid: 'rev-k3-001', che_do_moi_truong: 'DEMO' }
];

// 3. 90 Locator (Tach biet hoan toan khoi ma hang)
const vi_tri = [];
for (let t = 1; t <= 2; t++) {
  for (let k = 1; k <= 20; k++) {
    const kc = 'K' + String(k).padStart(2, '0');
    const id1 = `K1-A-${kc}-T${t}-01`;
    vi_tri.push({ vi_tri_id: id1, kho_id: 'K1', ma_vi_tri: id1, khu: 'A', ke: kc, tang: 'T' + t, o: '01', che_do_o: 'SINGLE_LOT', trang_thai: 'TRONG', ghi_chu: `Kho 1 • Tầng ${t} • Khung kệ ${k}` });
    const id2 = `K2-B-${kc}-T${t}-01`;
    vi_tri.push({ vi_tri_id: id2, kho_id: 'K2', ma_vi_tri: id2, khu: 'B', ke: kc, tang: 'T' + t, o: '01', che_do_o: 'SINGLE_LOT', trang_thai: 'TRONG', ghi_chu: `Kho 2 • Tầng ${t} • Khung kệ ${k}` });
  }
}
for (let b = 1; b <= 10; b++) {
  const bc = 'B' + String(b).padStart(2, '0');
  const id3 = `K3-C-${bc}-T1-01`;
  const locked = b >= 9;
  vi_tri.push({ vi_tri_id: id3, kho_id: 'K3', ma_vi_tri: id3, khu: 'C', ke: bc, tang: 'T1', o: '01', che_do_o: 'MULTI_LOT', trang_thai: locked ? 'KHOA' : 'TRONG', ghi_chu: locked ? 'Đang thi công đổ nền & lắp kệ — Tạm khóa' : `Bãi tập kết dự án nâng cấp • Ô ${b}` });
}

// 4. DANH MUC CATEGORY 3 LOP (seg1.seg2.seg3 -> ma_loai_hang, giong bang Hoa Sen)
const rawCategories = [
  // Nhom 1: Vat tu & CCDC
  ['1', 'Vật tư & Công cụ dụng cụ (CCDC)', '01', 'Hóa chất, Keo & Sơn', '01', 'Keo dán & Silicone công nghiệp'],
  ['1', 'Vật tư & Công cụ dụng cụ (CCDC)', '01', 'Hóa chất, Keo & Sơn', '02', 'Sơn chống gỉ & Dung dịch vệ sinh'],
  ['1', 'Vật tư & Công cụ dụng cụ (CCDC)', '02', 'Dầu mỡ & Phụ tùng bảo trì', '01', 'Dầu thủy lực & Mỡ bôi trơn'],
  ['1', 'Vật tư & Công cụ dụng cụ (CCDC)', '02', 'Dầu mỡ & Phụ tùng bảo trì', '02', 'Vòng bi, Dây curoa & Lọc dầu'],
  ['1', 'Vật tư & Công cụ dụng cụ (CCDC)', '03', 'Vật tư tiêu hao cơ khí', '01', 'Đá cắt, Đá mài & Băng keo'],
  ['1', 'Vật tư & Công cụ dụng cụ (CCDC)', '04', 'Dụng cụ cầm tay & Pin', '01', 'Máy cầm tay, Pin & Cờ lê/Mũi khoan'],
  ['1', 'Vật tư & Công cụ dụng cụ (CCDC)', '05', 'Bảo hộ lao động (PPE)', '01', 'Găng tay, Mũ & Khẩu trang'],
  // Nhom 2: Nguyen lieu Thuc pham dong goi / hop
  ['2', 'Nguyên liệu Thực phẩm đóng gói/hộp', '01', 'Sữa & Chế phẩm sữa', '01', 'Sữa đặc & Sữa tươi tiệt trùng hộp'],
  ['2', 'Nguyên liệu Thực phẩm đóng gói/hộp', '01', 'Sữa & Chế phẩm sữa', '02', 'Bơ, Phô mai & Bột kem béo'],
  ['2', 'Nguyên liệu Thực phẩm đóng gói/hộp', '02', 'Cà phê, Trà & Ca cao', '01', 'Bột ca cao, Cà phê & Trà đóng gói'],
  ['2', 'Nguyên liệu Thực phẩm đóng gói/hộp', '03', 'Bột, Ngũ cốc & Hạt', '01', 'Bột mì, Yến mạch & Bột nở'],
  ['2', 'Nguyên liệu Thực phẩm đóng gói/hộp', '03', 'Bột, Ngũ cốc & Hạt', '02', 'Hạt dinh dưỡng & Đậu đóng hộp'],
  ['2', 'Nguyên liệu Thực phẩm đóng gói/hộp', '04', 'Đường, Dầu & Đồ hộp chế biến', '01', 'Đường, Mật ong & Dầu thực vật'],
  ['2', 'Nguyên liệu Thực phẩm đóng gói/hộp', '04', 'Đường, Dầu & Đồ hộp chế biến', '02', 'Nước cốt dừa, Mứt & Sốt đóng hộp'],
  // Nhom 3: Vat tu Xay dung (Du an nang cap kho)
  ['3', 'Vật tư Xây dựng (Dự án kho)', '01', 'Xi măng, Keo & Hóa chất nền', '01', 'Xi măng & Keo dán gạch'],
  ['3', 'Vật tư Xây dựng (Dự án kho)', '01', 'Xi măng, Keo & Hóa chất nền', '02', 'Sơn Epoxy & Phụ gia chống thấm'],
  ['3', 'Vật tư Xây dựng (Dự án kho)', '02', 'Kết cấu Thép & Tôn mái', '01', 'Thép hình, Thép hộp & Tôn lợp'],
  ['3', 'Vật tư Xây dựng (Dự án kho)', '02', 'Kết cấu Thép & Tôn mái', '02', 'Bulong neo & Ván lót kệ'],
  ['3', 'Vật tư Xây dựng (Dự án kho)', '03', 'Hệ thống Điện & Chiếu sáng kho', '01', 'Đèn LED, Cáp điện & Ống luồn dây']
];

const danh_muc_category = rawCategories.map((c) => ({
  ma_loai_hang: `${c[0]}.${c[2]}.${c[4]}`,
  seg1: c[0],
  ten_nhom_1: c[1],
  seg2: c[2],
  ten_nhom_2: c[3],
  seg3: c[4],
  mo_ta: c[5],
  ngay_update: today
}));

// 5. 52 ITEM CATALOG — Ma hang 8 so tu sinh tu ma_loai_hang: seg1 + seg2 + seg3 + STT(3 so)
// [ma_loai_hang, ten_hang, don_vi_tinh, quan_ly_hsd, ton_toi_thieu, nguong_ton_lau_ngay, gia_von_tham_chieu, quy_cach, kho_goi_y]
const rawItems = [
  // Nhom 1 (20 items)
  ['1.01.01', 'Keo Epoxy 2 thành phần chịu lực (1kg)', 'bộ', true, 10, 60, 185000, 'Đóng lon đôi A+B, bảo quản < 30°C', 'K1'],
  ['1.01.01', 'Keo silicone trung tính dán kính/kệ (Thùng 25 tuýp)', 'thùng', true, 5, 45, 1125000, '300ml/tuýp, HSD 12 tháng', 'K1'],
  ['1.01.02', 'Sơn chống gỉ Alkyd màu ghi (Lon 3L)', 'lon', true, 12, 60, 290000, 'Sơn lót kim loại, đóng kín nắp', 'K1'],
  ['1.01.02', 'Dung dịch vệ sinh mạch điện tử (Thùng 12 bình)', 'thùng', true, 5, 60, 960000, '400ml/bình, bay hơi nhanh', 'K1'],
  ['1.01.02', 'Bình xịt chống gỉ RP7 300g (Thùng 12 chai)', 'thùng', true, 6, 90, 780000, 'Bình áp suất, tránh nguồn nhiệt', 'K1'],
  ['1.02.01', 'Dầu thủy lực chống mài mòn VG46 (Can 20L)', 'can', true, 6, 90, 1450000, 'ISO VG46, HSD 24 tháng', 'K1'],
  ['1.02.01', 'Mỡ bôi trơn chịu nhiệt Lithium (Xô 15kg)', 'xô', true, 5, 90, 1280000, 'NLGI 2, -20 đến 130°C', 'K1'],
  ['1.02.02', 'Dây curoa công nghiệp bản B (Bó 10 sợi)', 'bó', true, 5, 90, 520000, 'Cao su EPDM', 'K1'],
  ['1.02.02', 'Vòng bi công nghiệp SKF 6205-2RS (Hộp 10 cái)', 'hộp', true, 8, 120, 890000, 'Mỡ trong vòng bi cần theo dõi tuổi tồn', 'K1'],
  ['1.02.02', 'Lọc dầu thủy lực hồi lưu (Hộp 6 cái)', 'hộp', true, 5, 90, 1140000, '10 micron, bọc nilon hút ẩm', 'K1'],
  ['1.03.01', 'Đá cắt sắt 355mm (Hộp 25 viên)', 'hộp', true, 8, 90, 420000, 'Đá cắt nhựa phenolic — HSD 3 năm', 'K1'],
  ['1.03.01', 'Đá mài góc 100mm (Hộp 50 viên)', 'hộp', true, 10, 90, 310000, '100x6x16mm, bảo quản khô ráo', 'K1'],
  ['1.03.01', 'Băng keo cách điện PVC 3M (Lốc 10 cuộn)', 'lốc', true, 15, 60, 140000, '18mm x 20m, HSD 18 tháng', 'K1'],
  ['1.04.01', 'Pin Lithium-Ion 18V 5.0Ah cho máy khoan', 'viên', true, 8, 75, 950000, 'Sạc bảo dưỡng định kỳ 6 tháng', 'K1'],
  ['1.04.01', 'Máy khoan búa dùng pin 18V (Bộ vali)', 'bộ', false, 4, 120, 2850000, 'Kèm sạc nhanh & 2 mũi khoan', 'K1'],
  ['1.04.01', 'Bộ cờ lê vòng miệng 8–24mm (14 chi tiết)', 'bộ', false, 6, 120, 640000, 'Thép Cr-V chống gỉ', 'K1'],
  ['1.04.01', 'Mũi khoan thép gió HSS 3–13mm (Hộp 19 mũi)', 'hộp', false, 10, 90, 390000, 'Chuẩn DIN 338', 'K1'],
  ['1.05.01', 'Găng tay bảo hộ phủ PU chống cắt (Bịch 50 đôi)', 'bịch', true, 10, 90, 450000, 'Cấp độ chống cắt 5', 'K1'],
  ['1.05.01', 'Mũ bảo hộ công nghiệp có núm vặn (Thùng 20 cái)', 'thùng', true, 4, 120, 1600000, 'Nhựa ABS, khuyến nghị thay sau 3 năm', 'K1'],
  ['1.05.01', 'Khẩu trang lọc bụi mịn N95 (Thùng 20 hộp)', 'thùng', true, 6, 60, 1800000, '20 cái/hộp, HSD 36 tháng', 'K1'],

  // Nhom 2 (20 items)
  ['2.01.01', 'Sữa đặc có đường hộp thiếc 380g (Thùng 48 hộp)', 'thùng', true, 15, 45, 960000, 'Hộp thiếc 380g', 'K2'],
  ['2.01.01', 'Sữa tươi tiệt trùng nguyên kem hộp 1L (Thùng 12 hộp)', 'thùng', true, 20, 30, 384000, 'Hộp giấy Tetra Pak 1L, HSD 6 tháng', 'K2'],
  ['2.01.02', 'Bơ thực vật đóng hộp 800g (Thùng 12 hộp)', 'thùng', true, 10, 30, 660000, 'Hộp nhựa kín < 25°C', 'K2'],
  ['2.01.02', 'Phô mai lát đóng gói 200g (Thùng 24 gói)', 'thùng', true, 10, 25, 1320000, '12 lát/gói, kiểm soát FEFO chặt', 'K2'],
  ['2.01.02', 'Bột kem béo pha chế túi 1kg (Thùng 25 túi)', 'thùng', true, 10, 60, 1625000, 'Non-dairy creamer 32% béo', 'K2'],
  ['2.02.01', 'Bột ca cao nguyên chất đóng hộp 500g (Thùng 24 hộp)', 'thùng', true, 10, 60, 2640000, 'Hộp thiếc nắp kín', 'K2'],
  ['2.02.01', 'Cà phê hòa tan nguyên chất gói 1kg (Thùng 10 gói)', 'thùng', true, 12, 60, 2150000, 'Túi nhôm ghép màng chống ẩm', 'K2'],
  ['2.02.01', 'Bột trà xanh Matcha gói 500g (Thùng 10 gói)', 'thùng', true, 8, 45, 1950000, 'Túi zip bạc cản sáng', 'K2'],
  ['2.02.01', 'Trà đen túi lọc hộp 100 gói (Thùng 24 hộp)', 'thùng', true, 10, 60, 1320000, 'Hộp giấy bọc màng co', 'K2'],
  ['2.03.01', 'Bột mì đa dụng cao cấp túi 1kg (Thùng 20 túi)', 'thùng', true, 20, 45, 440000, 'Protein 11%', 'K2'],
  ['2.03.01', 'Yến mạch cán dẹt hộp 500g (Thùng 20 hộp)', 'thùng', true, 12, 60, 980000, 'Hộp giấy cán màng chống ẩm', 'K2'],
  ['2.03.01', 'Bột nở làm bánh Baking Powder hộp 450g (Thùng 12 hộp)', 'thùng', true, 8, 45, 480000, 'Không chứa nhôm', 'K2'],
  ['2.03.02', 'Hạt điều rang mộc gói hút chân không 500g (Thùng 20 gói)', 'thùng', true, 8, 45, 2900000, 'Size W240, túi PA hút chân không', 'K2'],
  ['2.03.02', 'Đậu đỏ đóng hộp 425g (Thùng 24 hộp)', 'thùng', true, 12, 60, 648000, 'Lon thiếc tiệt trùng', 'K2'],
  ['2.04.01', 'Đường tinh luyện cao cấp gói 1kg (Thùng 20 gói)', 'thùng', true, 25, 60, 480000, 'RE trắng tinh khiết', 'K2'],
  ['2.04.01', 'Dầu ăn thực vật tinh luyện chai 2L (Thùng 6 chai)', 'thùng', true, 15, 60, 590000, 'Chai PET 2L', 'K2'],
  ['2.04.01', 'Mật ong hoa rừng đóng chai 500ml (Thùng 12 chai)', 'thùng', true, 8, 90, 1440000, 'Chai thủy tinh nắp thiếc', 'K2'],
  ['2.04.02', 'Nước cốt dừa đóng lon 400ml (Thùng 24 lon)', 'thùng', true, 15, 45, 576000, 'Lon nắp bật, 18% béo', 'K2'],
  ['2.04.02', 'Mứt dâu tây đóng hũ 450g (Thùng 12 hũ)', 'thùng', true, 10, 45, 720000, 'Hũ thủy tinh hút chân không', 'K2'],
  ['2.04.02', 'Sốt cà chua đóng lon 800g (Thùng 12 lon)', 'thùng', true, 12, 60, 540000, 'Cà chua nghiền nguyên chất', 'K2'],

  // Nhom 3 (12 items)
  ['3.01.01', 'Xi măng PCB40 bao 50kg (Dự án đổ nền kho)', 'bao', true, 50, 30, 92000, 'HSD khuyến nghị 60 ngày tránh vón cục', 'K3'],
  ['3.01.01', 'Keo dán gạch chịu lực bao 25kg', 'bao', true, 25, 45, 165000, 'HSD 12 tháng, kê cao khỏi mặt đất', 'K3'],
  ['3.01.02', 'Sơn Epoxy tự san phẳng sàn kho (Bộ 20kg)', 'bộ', true, 15, 45, 2450000, 'Màu xanh ghi công nghiệp, 2 thành phần', 'K3'],
  ['3.01.02', 'Phụ gia chống thấm sàn Sika Latex (Can 25L)', 'can', true, 8, 45, 1650000, 'HSD 12 tháng', 'K3'],
  ['3.02.01', 'Thép hình I150 làm cột khung kệ (Cây 6m)', 'cây', false, 20, 90, 1680000, 'Thép SS400 tiêu chuẩn JIS', 'K3'],
  ['3.02.01', 'Thép hộp mạ kẽm 50x50x2.0mm (Cây 6m)', 'cây', false, 40, 90, 385000, 'ASTM A500 Grade A', 'K3'],
  ['3.02.01', 'Tôn lạnh mạ màu 9 sóng dày 0.45mm (Tấm 6m)', 'tấm', false, 30, 90, 690000, 'Lợp mái mở rộng nhà kho K3', 'K3'],
  ['3.02.02', 'Bulong neo móng M16x300 mạ kẽm (Hộp 50 bộ)', 'hộp', false, 10, 120, 950000, 'Cấp bền 8.8 kèm ecu & long đen', 'K3'],
  ['3.02.02', 'Tấm ván phủ phim 18mm lót mặt kệ (Tấm 1.22x2.44m)', 'tấm', false, 30, 90, 460000, 'Chống ẩm, chịu tải 500kg/tầng kệ', 'K3'],
  ['3.03.01', 'Đèn LED nhà xưởng Highbay 150W IP65', 'bộ', false, 12, 90, 820000, 'Ánh sáng trắng 6500K', 'K3'],
  ['3.03.01', 'Dây cáp điện đồng Cadivi 3x4mm² (Cuộn 100m)', 'cuộn', false, 6, 120, 3150000, 'Vỏ bọc PVC chống cháy', 'K3'],
  ['3.03.01', 'Ống thép luồn dây điện EMT D25 (Bó 20 cây)', 'bó', false, 8, 120, 1180000, '3.05m/cây, mạ kẽm nhúng nóng', 'K3']
];

const seqByCat = {};
const mat_hang = rawItems.map((r) => {
  const catCode = r[0];
  seqByCat[catCode] = (seqByCat[catCode] || 0) + 1;
  const itemCode = catCode.replace(/\./g, '') + String(seqByCat[catCode]).padStart(3, '0');
  return {
    sku_id: itemCode,
    ma_hang: itemCode,
    ma_loai_hang: catCode,
    ten_hang: r[1],
    nhom_kho: r[8], // chi la goi y, KHONG khoa cung vao kho/vi tri
    don_vi_tinh: r[2],
    quan_ly_hsd: r[3],
    ton_toi_thieu: r[4],
    nguong_ton_lau_ngay: r[5],
    gia_von_tham_chieu: r[6],
    quy_cach: r[7]
  };
});

// 6. Seed 74 lo_hang voi thuoc tinh Lot phan biet (ngay_sx, chat_luong, xuat_xu)
const lo_hang = [];
const giao_dich = [];
const slotOccupied = {};
const lotSeq = { K1: 1, K2: 1, K3: 1 };

function seedLot(khoId, item, slotId, qty, recOff, expOff, quality, origin, customNote) {
  const recDate = addDays(today, recOff);
  const mfgDate = addDays(recDate, -10);
  const expDate = (expOff !== null && item.quan_ly_hsd) ? addDays(today, expOff) : '';
  const qTag = quality === 'Loại 2' ? 'Q2' : (quality === 'Chờ QC' ? 'QC' : 'Q1');
  const maLo = `LOT-${item.ma_hang}-${recDate.replace(/-/g, '')}-${qTag}-${String(lotSeq[khoId]++).padStart(3, '0')}`;

  lo_hang.push({
    lo_id: maLo,
    ma_lo: maLo,
    kho_id: khoId,
    sku_id: item.sku_id,
    ma_hang: item.ma_hang,
    ma_loai_hang: item.ma_loai_hang,
    ten_hang: item.ten_hang,
    don_vi_tinh: item.don_vi_tinh,
    vi_tri_id: slotId,
    so_lo_ncc: `NCC-${item.ma_hang}-${recDate.slice(5, 7)}`,
    ngay_nhap: recDate,
    ngay_sx: mfgDate,
    han_su_dung: expDate,
    chat_luong: quality || 'Loại 1',
    xuat_xu: origin || 'ND',
    so_luong_nhap: qty,
    so_luong_ton: qty,
    trang_thai: 'CON_TON',
    thong_so_bo_sung: customNote || item.quy_cach
  });
  slotOccupied[slotId] = true;
  giao_dich.push({
    tx_id: 'TX-INIT-' + maLo,
    phieu_id: 'PN-INIT-' + khoId,
    kho_id: khoId,
    loai_gd: 'NHAP',
    lo_id: maLo,
    sku_id: item.sku_id,
    ten_hang: item.ten_hang,
    vi_tri_tu: 'NCC',
    vi_tri_den: slotId,
    so_luong_thay_doi: qty,
    dung_fifo: 'N/A',
    ly_do_lech_fifo: '',
    tx_goc_id: '',
    nguoi_thuc_hien: 'Nguyễn Thị Hải Hân (KEEPER)',
    thoi_gian_gd: new Date(Date.now() + recOff * 86400000).toISOString()
  });
}

// Seed K1: 6 core CCDC items x 5 lots each = 30 lots (T1 K01..K20 + T2 K01..K10), leaving 10 empty T2 racks for MOVE testing!
const k1Items = mat_hang.filter((m) => m.nhom_kho === 'K1');
const k1SlotsOrder = [
  ...Array.from({ length: 20 }, (_, i) => `K1-A-K${String(i + 1).padStart(2, '0')}-T1-01`),
  ...Array.from({ length: 10 }, (_, i) => `K1-A-K${String(i + 1).padStart(2, '0')}-T2-01`)
];
const qualCycle = ['Loại 1', 'Loại 1', 'Loại 2', 'Loại 1', 'Chờ QC'];
const origCycle = ['ND', 'NK', 'ND', 'NK', 'ND'];
let k1SlotPtr = 0;
for (let itemIdx = 0; itemIdx < 6; itemIdx++) {
  const item = k1Items[itemIdx];
  for (let lotNo = 0; lotNo < 5; lotNo++) {
    // Put lotNo 0..2 on T1 and lotNo 3..4 spread so item 0 has lots on both T1 (oldest) and T2 (newer)
    const slotId = lotNo < 3
      ? `K1-A-K${String(itemIdx * 3 + lotNo + 1).padStart(2, '0')}-T1-01`
      : (itemIdx < 5 ? `K1-A-K${String(itemIdx * 2 + (lotNo - 3) + 1).padStart(2, '0')}-T2-01` : k1SlotsOrder[18 + (lotNo - 3)]);
    let recOff = -(85 - lotNo * 18) + itemIdx * 2;
    if (itemIdx === 0 && lotNo === 0) recOff = -85;
    let expOff = item.quan_ly_hsd ? (lotNo === 0 && itemIdx === 0 ? 5 : (lotNo === 0 && itemIdx === 2 ? -4 : 18 + lotNo * 42)) : null;
    const qty = 8 + lotNo * 4 + itemIdx * 2;
    seedLot('K1', item, slotId, qty, recOff, expOff, qualCycle[lotNo], origCycle[(itemIdx + lotNo) % 5], `Lô đợt ${lotNo + 1} (${slotId.includes('-T2-') ? 'Tầng 2' : 'Tầng 1'})`);
    k1SlotPtr++;
  }
}

// Seed K2: 6 core Food items x 5 lots each = 30 lots (T1 K01..K20 + T2 K01..K10), leaving 10 empty T2 racks for MOVE testing!
const k2Items = mat_hang.filter((m) => m.nhom_kho === 'K2');
for (let itemIdx = 0; itemIdx < 6; itemIdx++) {
  const item = k2Items[itemIdx];
  for (let lotNo = 0; lotNo < 5; lotNo++) {
    const slotId = lotNo < 3
      ? `K2-B-K${String(itemIdx * 3 + lotNo + 1).padStart(2, '0')}-T1-01`
      : (itemIdx < 5 ? `K2-B-K${String(itemIdx * 2 + (lotNo - 3) + 1).padStart(2, '0')}-T2-01` : `K2-B-K${String(19 + (lotNo - 3)).padStart(2, '0')}-T1-01`);
    const recOff = -(55 - lotNo * 11) + itemIdx;
    let expOff = 12 + lotNo * 35;
    if (itemIdx === 1 && lotNo === 0) expOff = 4;
    else if (itemIdx === 2 && lotNo === 0) expOff = -2;
    else if (itemIdx === 3 && lotNo === 0) expOff = 6;
    const qty = 12 + lotNo * 5 + itemIdx;
    seedLot('K2', item, slotId, qty, recOff, expOff, qualCycle[lotNo], origCycle[(itemIdx + lotNo) % 5], `Lô thực phẩm đợt ${lotNo + 1}`);
  }
}

// Seed K3: All 12 Construction items x 4-5 lots each = 54 lots across 8 active bays B01..B08 (B09..B10 locked)
const k3Items = mat_hang.filter((m) => m.nhom_kho === 'K3');
k3Items.forEach((item, idx) => {
  const numLots = idx < 6 ? 5 : 4;
  for (let lotNo = 0; lotNo < numLots; lotNo++) {
    const bayNum = ((idx + lotNo) % 8) + 1;
    const sl = `K3-C-B0${bayNum}-T1-01`;
    const recOff = -(68 - lotNo * 14) + (idx % 4);
    const expOff = item.quan_ly_hsd ? (lotNo === 0 && idx === 0 ? 14 : 25 + lotNo * 38) : null;
    const qty = (idx === 0 ? 40 : 15) + lotNo * 10 + idx;
    seedLot('K3', item, sl, qty, recOff, expOff, qualCycle[lotNo], origCycle[(idx + lotNo) % 5], `Vật tư dự án nâng cấp — Lô đợt ${lotNo + 1}`);
  }
});

vi_tri.forEach((v) => { if (v.trang_thai !== 'KHOA' && slotOccupied[v.vi_tri_id]) v.trang_thai = 'DANG_CHUA'; });

const todayYmd = today;
const ymNow = todayYmd.replace(/-/g, '').slice(0, 6);
const pnNo1 = `PN-${ymNow}-0001`;
const pxNo1 = `PX-${ymNow}-0001`;
const skuMapSeed = {};
mat_hang.forEach((m) => { skuMapSeed[m.sku_id] = m; });

const pnDetail1 = [lo_hang[0], lo_hang[1]].map((l) => {
  const unitP = Number((skuMapSeed[l.sku_id] || {}).gia_von_tham_chieu) || 0;
  return {
    ma_lo: l.ma_lo, sku_id: l.sku_id, ma_hang: l.ma_hang, ten_hang: l.ten_hang,
    don_vi_tinh: l.don_vi_tinh, kho_id: l.kho_id, vi_tri_id: l.vi_tri_id,
    so_luong: l.so_luong_nhap, don_gia: unitP, thanh_tien: l.so_luong_nhap * unitP,
    ngay_sx: l.ngay_sx, han_su_dung: l.han_su_dung, chat_luong: l.chat_luong, xuat_xu: l.xuat_xu,
    dung_fifo: 'N/A', ly_do_lech_fifo: ''
  };
});

const pxDetail1 = [
  { lot: lo_hang[0], qty: 4, fifo: 'TRUE', reason: '' },
  { lot: lo_hang[51], qty: 3, fifo: 'FALSE', reason: 'Lô cũ ở Tầng 1 đang bị vướng pallet bảo trì lối đi' }
].map((x) => {
  const unitP = Number((skuMapSeed[x.lot.sku_id] || {}).gia_von_tham_chieu) || 0;
  return {
    ma_lo: x.lot.ma_lo, sku_id: x.lot.sku_id, ma_hang: x.lot.ma_hang, ten_hang: x.lot.ten_hang,
    don_vi_tinh: x.lot.don_vi_tinh, kho_id: x.lot.kho_id, vi_tri_id: x.lot.vi_tri_id,
    so_luong: x.qty, don_gia: unitP, thanh_tien: x.qty * unitP,
    ngay_sx: x.lot.ngay_sx, han_su_dung: x.lot.han_su_dung, chat_luong: x.lot.chat_luong, xuat_xu: x.lot.xuat_xu,
    dung_fifo: x.fifo, ly_do_lech_fifo: x.reason
  };
});

const phieu_nghiep_vu = [
  {
    so_chung_tu: pnNo1, loai_phieu: 'NHAP', ngay_chung_tu: addDays(today, -2),
    thoi_gian_tao: new Date(Date.now() - 86400000 * 2).toISOString(),
    trang_thai: 'COMPLETED', nguoi_lap: 'Nguyễn Thị Hải Hân (KEEPER)',
    bo_phan_don_vi: 'Công ty TNHH Vật tư Công nghiệp Miền Bắc',
    nguoi_nhan_ban_giao: 'Lê Kim Chi (Thủ kho K1)',
    ghi_chu: 'Nhập vật tư bảo trì định kỳ Quý IV',
    tong_so_luong: pnDetail1.reduce((s, d) => s + d.so_luong, 0),
    tong_gia_tri: pnDetail1.reduce((s, d) => s + d.thanh_tien, 0),
    chi_tiet: pnDetail1, chi_tiet_json: JSON.stringify(pnDetail1),
    ly_do_huy: '', nguoi_huy: '', thoi_gian_huy: ''
  },
  {
    so_chung_tu: pxNo1, loai_phieu: 'XUAT', ngay_chung_tu: addDays(today, -1),
    thoi_gian_tao: new Date(Date.now() - 43200000).toISOString(),
    trang_thai: 'COMPLETED', nguoi_lap: 'Nguyễn Xuân Bằng (WORKER)',
    bo_phan_don_vi: 'Xưởng Cơ khí & Bếp ăn nội bộ HAUI',
    nguoi_nhan_ban_giao: 'Trần Văn Minh (Tổ trưởng Sản xuất)',
    ghi_chu: 'Xuất gom vật tư & thực phẩm theo lệnh sản xuất tuần 49',
    tong_so_luong: pxDetail1.reduce((s, d) => s + d.so_luong, 0),
    tong_gia_tri: pxDetail1.reduce((s, d) => s + d.thanh_tien, 0),
    chi_tiet: pxDetail1, chi_tiet_json: JSON.stringify(pxDetail1),
    ly_do_huy: '', nguoi_huy: '', thoi_gian_huy: ''
  }
];

// Sample outbound ledger linked to PX-YYYYMM-0001
giao_dich.push(
  {
    tx_id: 'TX-OUT-DEMO-001', phieu_id: pxNo1, kho_id: 'K1', loai_gd: 'XUAT',
    lo_id: lo_hang[0].ma_lo, sku_id: lo_hang[0].sku_id, ten_hang: lo_hang[0].ten_hang,
    vi_tri_tu: lo_hang[0].vi_tri_id, vi_tri_den: 'Xưởng Cơ khí (Trần Văn Minh)', so_luong_thay_doi: -4,
    dung_fifo: 'TRUE', ly_do_lech_fifo: '', tx_goc_id: '',
    nguoi_thuc_hien: 'Nguyễn Xuân Bằng (WORKER)', thoi_gian_gd: new Date(Date.now() - 86400000 * 2).toISOString()
  },
  {
    tx_id: 'TX-OUT-DEMO-002', phieu_id: pxNo1, kho_id: 'K2', loai_gd: 'XUAT',
    lo_id: lo_hang[51].ma_lo, sku_id: lo_hang[51].sku_id, ten_hang: lo_hang[51].ten_hang,
    vi_tri_tu: lo_hang[51].vi_tri_id, vi_tri_den: 'Bếp ăn nội bộ (Trần Văn Minh)', so_luong_thay_doi: -3,
    dung_fifo: 'FALSE', ly_do_lech_fifo: 'Lô cũ ở Tầng 1 đang bị vướng pallet bảo trì lối đi', tx_goc_id: '',
    nguoi_thuc_hien: 'Nguyễn Xuân Bằng (WORKER)', thoi_gian_gd: new Date(Date.now() - 43200000).toISOString()
  }
);

const dataset = {
  company: 'Công ty HAUI',
  mode: 'DEMO',
  nguoi_dung,
  kho,
  vi_tri,
  danh_muc_category,
  mat_hang,
  lo_hang,
  phieu_nghiep_vu,
  giao_dich
};

const dataDir = path.join(__dirname, 'data');
if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
fs.writeFileSync(path.join(dataDir, 'haui-dataset.json'), JSON.stringify(dataset, null, 2), 'utf8');

function toCsv(headers, rows) {
  const esc = (v) => { const s = String(v == null ? '' : v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  return '\uFEFF' + [headers.join(','), ...rows.map((r) => headers.map((h) => esc(r[h])).join(','))].join('\n');
}

fs.writeFileSync(path.join(dataDir, 'haui-category.csv'), toCsv(['seg1', 'ten_nhom_1', 'seg2', 'ten_nhom_2', 'seg3', 'mo_ta', 'ma_loai_hang', 'ngay_update'], danh_muc_category), 'utf8');
fs.writeFileSync(path.join(dataDir, 'haui-catalog-sku.csv'), toCsv(['ma_hang', 'ma_loai_hang', 'ten_hang', 'don_vi_tinh', 'quan_ly_hsd', 'ton_toi_thieu', 'nguong_ton_lau_ngay', 'gia_von_tham_chieu', 'quy_cach'], mat_hang), 'utf8');
fs.writeFileSync(path.join(dataDir, 'haui-lots.csv'), toCsv(['ma_lo', 'ma_hang', 'ma_loai_hang', 'ten_hang', 'kho_id', 'vi_tri_id', 'ngay_nhap', 'ngay_sx', 'han_su_dung', 'chat_luong', 'xuat_xu', 'so_luong_ton'], lo_hang), 'utf8');

console.log(`SmartStock HAUI v2.4 ready: ${danh_muc_category.length} categories, ${mat_hang.length} 8-digit items, ${vi_tri.length} decoupled locators, ${lo_hang.length} lots.`);
