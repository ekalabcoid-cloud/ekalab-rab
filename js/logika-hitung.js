/* AUTO-GENERATED oleh tools/build_logika.py dari backend/Kode.gs — JANGAN diedit manual. */
'use strict';
function num_(v, d) { var n = Number(String(v === undefined || v === null ? '' : v).replace(/[^0-9.\-]/g, '')); return isNaN(n) || String(v).trim() === '' ? (d || 0) : n; }

function ceilK_(n) { return Math.ceil((Number(n) || 0) / 1000) * 1000; }

function round_(n) { return Math.round(Number(n) || 0); }

function uniq_(a) { var s = {}; return a.filter(function (x) { if (s[x]) return false; s[x] = 1; return true; }); }

function indexMaster_(m) {
  var ix = { par: {}, reg: {}, rp: {}, paket: {}, komp: {}, mat: {} };
  m.parameter.forEach(function (p) { ix.par[String(p.ID_Parameter)] = p; });
  m.regulasi.forEach(function (r) { ix.reg[String(r.ID_Regulasi)] = r; });
  m.paket.forEach(function (p) { ix.paket[String(p.ID_Paket)] = p; });
  m.komponen.forEach(function (k) { ix.komp[String(k.Kode)] = k; });
  m.matriks.forEach(function (k) { ix.mat[String(k.Kode_Matriks)] = k; });
  m.regParam.forEach(function (r) { (ix.rp[r[0]] = ix.rp[r[0]] || {})[r[1]] = { urut: r[2], waktu: r[3], baku: r[4], wajib: r[5] }; });
  return ix;
}

function calcQuote_(q, m, cfg) {
  var ix = indexMaster_(m);
  var pph = (q.PPh_Persen !== undefined && q.PPh_Persen !== '' ? Number(q.PPh_Persen) : Number(cfg.PPH_PERSEN)) / 100;
  var ppnR = Number(cfg.PPN_PERSEN) / 100;
  var mMin = Number(cfg.MARGIN_MIN) / 100, mT2 = Number(cfg.MARGIN_TIER2) / 100, mTarget = Number(cfg.MARGIN_TARGET || 50) / 100;
  var lain = (q.lain || []).filter(function (l) { return l && (Number(l.Nilai) || 0) !== 0; });
  var feePct = 0;
  if (q.lain && q.lain.length) lain.forEach(function (l) { if (l.Tipe === 'Persen') feePct += Number(l.Nilai) / 100; });
  else feePct = Number(cfg.FEE_DEFAULT_PERSEN || 0) / 100;
  var denomMin = (1 - pph) * (1 - mMin - feePct);
  var denomTarget = (1 - pph) * (1 - mTarget - feePct);

  var sections = [], warnings = [], hppKosong = [], unverified = [];
  var subtotal = 0, material = 0, operasional = 0, rabMat = [], rabOps = [];

  (q.sections || []).forEach(function (sec, si) {
    var so = { kode: sec.kode || String.fromCharCode(65 + si), judul: sec.judul || '', items: [], subtotal: 0 };
    (sec.items || []).forEach(function (it) {
      var o = JSON.parse(JSON.stringify(it));
      o.Qty = Number(o.Qty) || 0; o.Frek = Number(o.Frek) || 0; o.Harga_Satuan = round_(o.Harga_Satuan);
      o.Ditanggung = (o.Ditanggung === true || o.Ditanggung === 'Y');
      var hpp = 0, std = 0, params = [];
      if (o.Tipe === 'Pengujian') {
        var rp = ix.rp[String(o.ID_Regulasi)] || {};
        var reg = ix.reg[String(o.ID_Regulasi)] || {};
        o.Regulasi_Judul = reg.Judul_Regulasi || o.Regulasi_Judul || '';
        o.Regulasi_Sheet = reg.Nama_Sheet_LHU || o.Regulasi_Sheet || '';
        var snap = {};
        (o.paramsSnapshot || []).forEach(function (x) { snap[x.id] = x; });
        (o.params || []).forEach(function (pp) {
          var id = String(pp.id || pp);
          var pm = ix.par[id], sn = snap[id] || {}, r = rp[id] || {};
          var po = pm ? {
            id: id, nama: pm.Nama_Parameter, satuan: pm.Satuan, metode: pm.Metode_Analisis, akr: pm.Terakreditasi === 'Y', ins: pm.Insitu === 'Y',
            pel: pm.Pelaksana || '', lab: pm.Lab_Subkon || '', hpp: Number(pm.HPP) || 0, harga: Number(pm.Harga_Standar) || 0,
            usulan: pm.Aktif === 'Usulan', baku: r.baku !== undefined ? r.baku : (pp.baku || sn.baku || ''), waktu: r.waktu || sn.waktu || '', wajib: r.wajib || 'Opsional', urut: r.urut || 999
          } : sn;
          if (!po || !po.id) return;
          if (pp.dipilih === false) { po.dipilih = false; params.push(po); return; }
          po.dipilih = true;
          hpp += Number(po.hpp) || 0; std += Number(po.harga) || 0;
          if (!(Number(po.hpp) > 0)) hppKosong.push(po.nama);
          if (po.usulan) unverified.push(po.nama);
          params.push(po);
        });
        params.sort(function (a, b) { return (a.urut || 999) - (b.urut || 999); });
        o.params = params;
        delete o.paramsSnapshot;
        if (!params.filter(function (x) { return x.dipilih; }).length) warnings.push('Item "' + (o.Deskripsi || '-') + '" belum memiliki parameter.');
      } else if (o.Tipe === 'Paket') {
        var pk = ix.paket[String(o.ID_Paket)] || {};
        hpp = Number(o.HPP_Manual) >= 0 && o.HPP_Manual !== undefined && o.HPP_Manual !== '' ? Number(o.HPP_Manual) : (Number(pk.HPP) || 0);
        std = Number(pk.Harga_Standar) || 0;
        if (!(hpp > 0)) hppKosong.push(o.Deskripsi || pk.Nama_Paket || 'Paket');
      } else { // Operasional
        var kp = ix.komp[String(o.Kode_Komponen)] || {};
        hpp = o.HPP_Manual !== undefined && o.HPP_Manual !== '' && o.HPP_Manual !== null ? Number(o.HPP_Manual) : (Number(kp.Tarif_HPP) || 0);
        std = Number(kp.Harga_Jual_Standar) || 0;
      }
      o.HPP_Satuan = round_(hpp);
      o.Harga_Rekomendasi = std > 0 ? round_(std) : (hpp > 0 && denomTarget > 0 ? ceilK_(hpp / denomTarget) : 0);
      o.Harga_Batas_Bawah = hpp > 0 && denomMin > 0 ? ceilK_(hpp / denomMin) : 0;
      var n = o.Qty * o.Frek;
      o.Harga_Total = o.Ditanggung ? 0 : round_(n * o.Harga_Satuan);
      o.Margin_Item_Persen = (!o.Ditanggung && o.Harga_Satuan > 0) ? Math.round((1 - feePct - hpp / (o.Harga_Satuan * (1 - pph))) * 10000) / 100 : '';
      o.Di_Bawah_Batas = !o.Ditanggung && o.Harga_Batas_Bawah > 0 && o.Harga_Satuan < o.Harga_Batas_Bawah;
      so.subtotal += o.Harga_Total;
      var line = { Uraian: o.Deskripsi + (o.Lokasi_Titik ? ' (' + o.Lokasi_Titik + ')' : ''), Vol: o.Qty, Stn: o.Satuan_Qty || '', Qty: o.Frek, Stn2: o.Satuan_Frek || '', Harga_Satuan: o.HPP_Satuan, Jumlah: round_(n * hpp), Sumber: 'Otomatis' };
      if (o.Tipe === 'Operasional') { if (!o.Ditanggung) { operasional += line.Jumlah; rabOps.push(line); } }
      else { material += line.Jumlah; rabMat.push(line); }
      so.items.push(o);
    });
    subtotal += so.subtotal;
    sections.push(so);
  });

  (q.biayaInternal || []).forEach(function (b) {
    var j = round_((Number(b.Vol) || 0) * (Number(b.Qty) || 1) * (Number(b.Harga_Satuan) || 0));
    if (!j) return;
    operasional += j;
    rabOps.push({ Uraian: b.Uraian, Vol: Number(b.Vol) || 0, Stn: b.Stn || '', Qty: Number(b.Qty) || 1, Stn2: b.Stn2 || '', Harga_Satuan: Number(b.Harga_Satuan) || 0, Jumlah: j, Sumber: 'Manual' });
  });

  var diskon = num_(q.Diskon_Nominal) > 0 ? round_(q.Diskon_Nominal) : round_(subtotal * num_(q.Diskon_Persen) / 100);
  var setelah = subtotal - diskon, dpp, ppn, total;
  if (q.Status_PPN === 'Sudah Termasuk') { total = setelah; dpp = round_(total / (1 + ppnR)); ppn = total - dpp; }
  else if (q.Status_PPN === 'Non PPN') { dpp = setelah; ppn = 0; total = dpp; }
  else { dpp = setelah; ppn = round_(dpp * ppnR); total = dpp + ppn; }
  var pphN = round_(dpp * pph), pb = dpp - pphN;

  var lainTotal = 0, rabLain = [];
  lain.forEach(function (l) {
    var j = l.Tipe === 'Persen' ? round_(pb * Number(l.Nilai) / 100) : round_(l.Nilai);
    lainTotal += j;
    rabLain.push({ Uraian: l.Uraian, Vol: '', Stn: '', Qty: '', Stn2: '', Harga_Satuan: '', Jumlah: j, Persen: l.Tipe === 'Persen' ? Number(l.Nilai) : '', Sumber: 'Manual' });
  });
  var pengeluaran = material + operasional + lainTotal;
  var laba = pb - pengeluaran;
  var margin = pb > 0 ? Math.round(laba / pb * 10000) / 100 : 0;
  var tier = 0;
  if (pb > 0) tier = margin >= mMin * 100 - 1e-9 ? 0 : (margin >= mT2 * 100 - 1e-9 ? 1 : 2);

  if (hppKosong.length) warnings.push('HPP belum diisi untuk: ' + uniq_(hppKosong).slice(0, 10).join(', ') + (uniq_(hppKosong).length > 10 ? ', dll.' : '') + '. Margin bisa terlihat lebih tinggi dari sebenarnya.');
  if (unverified.length) warnings.push('Parameter belum terverifikasi Manajer Teknis: ' + uniq_(unverified).join(', ') + '.');

  return {
    sections: sections,
    totals: { Subtotal: subtotal, Diskon: diskon, DPP: dpp, PPN: ppn, Total: total, PPh: pphN, PPh_Persen: pph * 100, Penerimaan_Bersih: pb, Material: material, Operasional: operasional, Lain_Lain: lainTotal, Pengeluaran: pengeluaran, Laba: laba, Margin: margin, Tier: tier, Fee_Persen: feePct * 100 },
    rab: { material: rabMat, operasional: rabOps, lain: rabLain },
    warnings: warnings, hppKosong: uniq_(hppKosong), unverified: uniq_(unverified)
  };
}
