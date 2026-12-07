/**
 * Anyam Nusa — Code.gs (Google Apps Script backend)
 * Menyimpan pesanan di Google Sheets. Ongkir disepakati: pedagang mengusulkan,
 * pembeli menyetujui. QRIS di versi ini hanya demo, tidak memproses pembayaran.
 *
 * Pemasangan singkat:
 * 1. Buat proyek Apps Script, tempel file ini sebagai Code.gs, dan buat file HTML bernama Index.
 * 2. Jalankan setupAnyamNusa satu kali (beri izin akses Spreadsheet).
 * 3. Project Settings → Script properties → tambah SELLER_PIN (PIN panel pedagang).
 * 4. Deploy → New deployment → Web app. Execute as: Me. Who has access: Anyone.
 */

var SHEET_NAME = 'Pesanan';
var HEADERS = ['id', 'dibuat', 'nama', 'wa', 'mode', 'alamat', 'bayar', 'items',
  'subtotal', 'ongkir', 'disetujui', 'lunas', 'diperbarui', 'catatan'];

// Katalog resmi di server: harga tidak dipercaya dari browser.
var PRODUK = {
  1: ['Tas Anyaman Rotan Bulat', 185000, 8], 2: ['Tas Jinjing Pandan', 95000, 15],
  3: ['Tas Ransel Mendong', 210000, 6], 4: ['Tas Selempang Enceng Gondok', 120000, 12],
  5: ['Tas Belanja Lipat Bambu', 75000, 20], 6: ['Clutch Anyaman Lontar', 110000, 9],
  7: ['Keranjang Piknik Rotan', 230000, 5], 8: ['Gantungan Kunci Mini Tas', 15000, 60],
  9: ['Magnet Kulkas Caping', 12000, 45], 10: ['Miniatur Perahu Pinisi', 85000, 14],
  11: ['Kipas Tangan Anyaman', 25000, 30], 12: ['Boneka Kayu Tradisional', 48000, 18],
  13: ['Tempat Tisu Anyaman', 55000, 22], 14: ['Gelang Anyaman Rotan', 28000, 40],
  15: ['Anting Rotan Bulat', 35000, 25], 16: ['Topi Pandan Lebar', 65000, 16],
  17: ['Bando Anyaman Bambu', 32000, 24], 18: ['Dompet Koin Anyaman', 30000, 35],
  19: ['Tikar Pandan 120x180', 145000, 10], 20: ['Tatakan Gelas Anyaman', 40000, 28],
  21: ['Lampu Gantung Rotan', 195000, 7], 22: ['Nampan Saji Bambu', 70000, 13]
};

/* ---------- Web app ---------- */

function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('Anyam Nusa — Kerajinan Anyaman UMKM')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL); // agar bisa disematkan di Google Sites
}

/** Jalankan sekali dari editor untuk membuat sheet. */
function setupAnyamNusa() {
  var sh = getSheet_();
  Logger.log('Siap: ' + sh.getParent().getUrl());
}

/* ---------- API untuk pembeli (dipanggil via google.script.run) ---------- */

function apiBuatPesanan(data) {
  return withLock_(function () {
    var nama = bersih_(data.nama, 80), wa = normWa_(data.wa);
    var mode = data.mode === 'antar' ? 'antar' : 'ambil';
    var bayar = data.bayar === 'cod' ? 'cod' : 'qris';
    var alamat = bersih_(data.alamat, 300), catatan = bersih_(data.catatan, 300);
    if (!nama) throw new Error('Nama wajib diisi.');
    if (wa.length < 9) throw new Error('Nomor WhatsApp tidak valid.');
    if (mode === 'antar' && !alamat) throw new Error('Alamat pengantaran wajib diisi.');

    var items = [], subtotal = 0;
    (data.items || []).forEach(function (it) {
      var p = PRODUK[Number(it.id)], q = Math.floor(Number(it.qty));
      if (!p || !(q > 0)) throw new Error('Produk tidak valid.');
      if (q > p[2]) throw new Error('Stok ' + p[0] + ' tidak cukup.');
      items.push({ id: Number(it.id), n: p[0], p: p[1], q: q });
      subtotal += p[1] * q;
    });
    if (!items.length) throw new Error('Keranjang kosong.');

    var id = 'AN-' + Math.floor(10000 + Math.random() * 90000);
    var sh = getSheet_();
    while (cariBaris_(sh, id)) id = 'AN-' + Math.floor(10000 + Math.random() * 90000);

    var ambil = mode === 'ambil', now = new Date();
    sh.appendRow([id, now, nama, "'" + wa, mode, alamat, bayar, JSON.stringify(items),
      subtotal, ambil ? 0 : '', ambil, false, now, catatan]);
    return publik_(bacaBaris_(sh, cariBaris_(sh, id)));
  });
}

/** Pelacakan: wajib cocok nomor pesanan + nomor WhatsApp checkout. */
function apiLacak(id, wa) {
  var sh = getSheet_(), r = cariBaris_(sh, String(id || '').trim().toUpperCase());
  if (!r) return null;
  var o = bacaBaris_(sh, r);
  if (normWa_(o.wa) !== normWa_(wa)) return null;
  return publik_(o);
}

/** Pembeli menyetujui ongkir dan total akhir yang sudah diusulkan toko. */
function apiSetujuiOngkir(id, wa) {
  return withLock_(function () {
    var sh = getSheet_(), r = cariBaris_(sh, String(id || '').trim().toUpperCase());
    if (!r) throw new Error('Pesanan tidak ditemukan.');
    var o = bacaBaris_(sh, r);
    if (normWa_(o.wa) !== normWa_(wa)) throw new Error('Nomor WhatsApp tidak cocok.');
    if (o.mode !== 'antar') throw new Error('Pesanan ambil di toko tidak memakai ongkir.');
    if (o.ongkir === '' || o.ongkir === null) throw new Error('Toko belum menetapkan ongkir.');
    tulis_(sh, r, { disetujui: true });
    return publik_(bacaBaris_(sh, r));
  });
}

/* ---------- API untuk pedagang (dilindungi SELLER_PIN) ---------- */

function apiDaftarPesanan(pin) {
  cekPin_(pin);
  var sh = getSheet_(), n = sh.getLastRow(), out = [];
  for (var r = n; r >= 2; r--) out.push(publik_(bacaBaris_(sh, r), true));
  return out;
}

/** Ongkir adalah penawaran. Jika sudah disetujui pembeli, tidak bisa diubah. */
function apiTetapkanOngkir(pin, id, ongkir) {
  cekPin_(pin);
  return withLock_(function () {
    var nilai = Math.round(Number(ongkir));
    if (!(nilai >= 0) || nilai > 10000000) throw new Error('Angka ongkir tidak valid.');
    var sh = getSheet_(), r = cariBaris_(sh, String(id).trim().toUpperCase());
    if (!r) throw new Error('Pesanan tidak ditemukan.');
    var o = bacaBaris_(sh, r);
    if (o.mode !== 'antar') throw new Error('Pesanan ini diambil di toko.');
    if (o.disetujui) throw new Error('Ongkir sudah disetujui pembeli dan tidak bisa diubah.');
    tulis_(sh, r, { ongkir: nilai });
    return publik_(bacaBaris_(sh, r), true);
  });
}

/** Verifikasi manual setelah pedagang melihat dana masuk (QRIS resmi toko) atau menerima tunai. */
function apiTandaiLunas(pin, id) {
  cekPin_(pin);
  return withLock_(function () {
    var sh = getSheet_(), r = cariBaris_(sh, String(id).trim().toUpperCase());
    if (!r) throw new Error('Pesanan tidak ditemukan.');
    var o = bacaBaris_(sh, r);
    if (o.mode === 'antar' && !o.disetujui) throw new Error('Pembeli belum menyetujui total akhir.');
    tulis_(sh, r, { lunas: true });
    return publik_(bacaBaris_(sh, r), true);
  });
}

/* ---------- Helper ---------- */

function getSheet_() {
  var props = PropertiesService.getScriptProperties();
  var ssId = props.getProperty('SHEET_ID'), ss;
  if (ssId) {
    ss = SpreadsheetApp.openById(ssId);
  } else {
    ss = SpreadsheetApp.create('Anyam Nusa — Pesanan');
    props.setProperty('SHEET_ID', ss.getId());
  }
  var sh = ss.getSheetByName(SHEET_NAME) || ss.insertSheet(SHEET_NAME);
  // Migrasi otomatis: tambahkan kolom yang belum ada tanpa menghapus data lama.
  var lastCol = Math.max(sh.getLastColumn(), 1);
  var have = sh.getRange(1, 1, 1, lastCol).getValues()[0];
  HEADERS.forEach(function (h) {
    if (have.indexOf(h) === -1) {
      var col = have[0] === '' && sh.getLastRow() === 0 ? 1 : sh.getLastColumn() + 1;
      sh.getRange(1, col).setValue(h);
      have = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
    }
  });
  sh.setFrozenRows(1);
  sh.getRange('D:D').setNumberFormat('@'); // nomor WA tetap teks
  return sh;
}

function headerMap_(sh) {
  var row = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0], m = {};
  row.forEach(function (h, i) { m[h] = i + 1; });
  return m;
}

function cariBaris_(sh, id) {
  var n = sh.getLastRow();
  if (n < 2) return 0;
  var col = headerMap_(sh).id;
  var vals = sh.getRange(2, col, n - 1, 1).getValues();
  for (var i = 0; i < vals.length; i++) if (String(vals[i][0]) === id) return i + 2;
  return 0;
}

function bacaBaris_(sh, r) {
  var m = headerMap_(sh), row = sh.getRange(r, 1, 1, sh.getLastColumn()).getValues()[0], o = {};
  Object.keys(m).forEach(function (k) { o[k] = row[m[k] - 1]; });
  o.wa = String(o.wa || '').replace(/^'/, '');
  o.items = safeJson_(o.items);
  o.subtotal = Number(o.subtotal) || 0;
  o.disetujui = o.disetujui === true || o.disetujui === 'TRUE';
  o.lunas = o.lunas === true || o.lunas === 'TRUE';
  return o;
}

function tulis_(sh, r, patch) {
  var m = headerMap_(sh);
  Object.keys(patch).forEach(function (k) { sh.getRange(r, m[k]).setValue(patch[k]); });
  sh.getRange(r, m.diperbarui).setValue(new Date());
}

/** Bentuk data yang aman dikirim ke browser. Nomor WA disamarkan kecuali untuk pedagang. */
function publik_(o, untukPedagang) {
  var ongkir = (o.ongkir === '' || o.ongkir === null) ? null : Number(o.ongkir);
  var final_ = o.mode === 'ambil' || o.disetujui;
  var status;
  if (o.mode === 'ambil') status = o.lunas ? 'Lunas, siap diambil' : 'Siap diproses';
  else if (ongkir === null) status = 'Menunggu ongkir';
  else if (!o.disetujui) status = 'Menunggu persetujuan pembeli';
  else status = o.lunas ? 'Lunas, siap diantar' : 'Disetujui, siap dibayar';
  var out = {
    id: o.id, mode: o.mode, alamat: o.alamat, bayar: o.bayar, items: o.items,
    subtotal: o.subtotal, ongkir: ongkir, disetujui: o.disetujui, lunas: o.lunas,
    catatan: o.catatan || '', status: status, totalAkhir: final_ ? o.subtotal + (ongkir || 0) : null
  };
  if (untukPedagang) { out.nama = o.nama; out.wa = o.wa; }
  return out;
}

function cekPin_(pin) {
  var benar = PropertiesService.getScriptProperties().getProperty('SELLER_PIN');
  if (!benar) throw new Error('SELLER_PIN belum diatur di Script properties.');
  if (String(pin) !== String(benar)) throw new Error('PIN pedagang salah.');
}

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { return fn(); } finally { lock.releaseLock(); }
}

function normWa_(s) { return String(s || '').replace(/\D/g, '').replace(/^62/, '0'); }
function bersih_(s, max) { return String(s || '').replace(/[<>]/g, '').trim().substring(0, max); }
function safeJson_(s) { try { return JSON.parse(s) || []; } catch (e) { return []; } }
