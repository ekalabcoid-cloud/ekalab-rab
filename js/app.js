/* =========================================================================
 * EKALAB PENAWARAN & RAB — Frontend statis (GitHub Pages) v2 — REST API ke Google Apps Script
 * ======================================================================= */
const S = { token: '', user: null, perms: {}, settings: {}, master: null, idx: null, view: 'dashboard', charts: {} };
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const esc = (s) => String(s === undefined || s === null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const rp = (n) => { n = Math.round(Number(n) || 0); return (n < 0 ? '-' : '') + 'Rp ' + String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.'); };
const nf = (n) => String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const pnum = (v) => { const n = Number(String(v === undefined || v === null ? '' : v).replace(/\./g, '').replace(/,/g, '.').replace(/[^0-9.\-]/g, '')); return isNaN(n) ? 0 : n; };
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const uid = () => 'IT-' + Math.random().toString(36).slice(2, 10).toUpperCase();
const KATEGORI = { '01': 'Monling', '02': 'Konsultan', '03': 'CEMS', '04': 'SPARING', '05': 'IPAL', '06': 'Kalibrasi' };
const ALASAN = ['Harga kompetitor', 'Pelanggan repeat/VIP', 'Volume/proyek besar', 'Proyek strategis/pembuka pasar', 'Kontrak berkala jangka panjang', 'Lainnya'];
const LOST = ['Harga', 'Kompetitor', 'Batal anggaran', 'Tidak ada respon', 'Lainnya'];

/* =========================================================================
 * LAPISAN JARINGAN & DATA (gas-pro-api + gas-scale-turbo2)
 *  - POST text/plain (tanpa preflight CORS), batas waktu 45 dtk
 *  - BACA: cache SWR 30 dtk, dedupe, digabung per tik menjadi 1 `batch`, diulang otomatis bila jaringan putus
 *  - TULIS: tidak pernah diulang saat jaringan putus; setelah tulis semua cache wajib ambil baru
 *  - Token diperbarui diam-diam (tokenBaru), cache disimpan per pengguna di sessionStorage
 * ======================================================================= */
const CFG = window.CONFIG || {};
const BACA = new Set(['app.publicInfo', 'app.bootstrap', 'master.bundle', 'master.table', 'master.regParams', 'crm.customers', 'quote.list', 'quote.get', 'quote.calc', 'approval.list', 'approval.detail', 'report.summary', 'admin.settings', 'admin.testCrm', 'admin.log', 'admin.lhuPreview', 'admin.migrasiScan', 'admin.localUsersList']);
const TANPA_CACHE = new Set(['quote.calc', 'crm.customers', 'admin.testCrm', 'admin.lhuPreview', 'admin.migrasiScan', 'admin.log', 'admin.settings', 'admin.localUsersList']);
const TULIS_TANPA_INVALIDASI = new Set(['notif.kuras', 'auth.logout']);
const jeda = (ms) => new Promise((ok) => setTimeout(ok, ms));
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
function hashData(d) { const s = JSON.stringify(d); let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return h; }
function kunciStabil(o) { if (o === null || typeof o !== 'object') return JSON.stringify(o); if (Array.isArray(o)) return '[' + o.map(kunciStabil).join(',') + ']'; return '{' + Object.keys(o).sort().map((k) => JSON.stringify(k) + ':' + kunciStabil(o[k])).join(',') + '}'; }
class ApiError extends Error { constructor(code, message) { super(message || 'Terjadi kesalahan.'); this.code = code || 'SERVER'; } }

let _loading = 0;
function loading(on) { _loading += on ? 1 : -1; if (_loading < 0) _loading = 0; const el = $('#topbar-loader'); if (el) el.classList.toggle('hidden', _loading === 0); }

const API = {
  lastMs: 0, versiServer: '',
  async panggil(action, payload, o = {}) {
    if (!CFG.GAS_API_URL || /XXXX/.test(CFG.GAS_API_URL)) throw new ApiError('CONFIG', 'URL backend belum diisi. Buka js/config.js dan isi GAS_API_URL dengan URL /exec dari Apps Script.');
    const tok = S.token, req = { action, token: tok, payload: payload || {} };
    if (o.sesudah) req.payload._sesudah = o.sesudah;
    if (!o.silent) loading(true);
    try {
      const res = await this._kirim(req, o, 0);
      if (res.tokenBaru) Sesi.simpanToken(res.tokenBaru);
      if (res.ms != null) this.lastMs = res.ms;
      if (res.v) this.versiServer = res.v;
      if (res.nq > 0) kurasNotif();
      if (!res.ok) {
        const er = res.error || {};
        if (er.code === 'AUTH_REQUIRED' && action !== 'auth.login' && S.token === tok) Sesi.berakhir(er.message);   // respons lama dari sesi sebelumnya diabaikan
        throw new ApiError(er.code, er.message);
      }
      if (!BACA.has(action) && action !== 'batch' && !TULIS_TANPA_INVALIDASI.has(action)) Data.setelahTulis(o.sesudah, res.sesudah);
      return o.lengkap ? res : res.data;
    } finally { if (!o.silent) loading(false); }
  },
  async _kirim(req, o, coba) {
    const ctrl = new AbortController();
    const batas = setTimeout(() => ctrl.abort(), o.batasMs || 45000);
    const bolehUlang = BACA.has(req.action) || req.action === 'batch';
    try {
      const r = await fetch(CFG.GAS_API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(req), redirect: 'follow', signal: ctrl.signal });
      clearTimeout(batas);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const t = await r.text();
      let res; try { res = JSON.parse(t); } catch (e) { throw new ApiError('CONFIG', 'Respons server bukan JSON. Periksa URL /exec dan akses deploy "Anyone".'); }
      if (!res.ok && res.error && res.error.code === 'SERVER_BUSY' && coba < 2) { await jeda(700 * (coba + 1)); return this._kirim(req, o, coba + 1); }
      return res;
    } catch (err) {
      clearTimeout(batas);
      if (err instanceof ApiError) throw err;
      if (bolehUlang && coba < 2) { await jeda(600 * (coba + 1)); return this._kirim(req, o, coba + 1); }
      throw new ApiError('JARINGAN', err && err.name === 'AbortError' ? 'Server tidak merespons (batas waktu). Coba lagi.' : 'Tidak dapat terhubung ke server. Periksa koneksi internet.');
    }
  },
  hangatkan(lingkup) {
    try {
      if (!CFG.GAS_API_URL || /XXXX/.test(CFG.GAS_API_URL)) return;
      const k = 'warm_' + lingkup, t = +sessionStorage.getItem(k) || 0;
      if (Date.now() - t < 240000) return;
      sessionStorage.setItem(k, Date.now());
      fetch(CFG.GAS_API_URL + '?w=' + lingkup, { mode: 'no-cors' }).catch(() => {});
    } catch (e) {}
  }
};
const kurasNotif = debounce(() => { API.panggil('notif.kuras', {}, { silent: true }).catch(() => {}); }, 600);

const Data = {
  c: {}, inflight: {}, epoch: 0, dipakai: {}, antre: null, SEGAR: 30000,
  kunci(a, p) { return a + '|' + kunciStabil(p || {}); },
  /* BACA: cache seketika + segarkan di latar bila basi. Setelah TULIS: wajib ambil baru. */
  ambil(a, p, o = {}) {
    if (TANPA_CACHE.has(a)) return this._antre(a, p || {}, !!o.silent);
    const k = this.kunci(a, p), e = this.c[k], segar = o.ttl == null ? this.SEGAR : o.ttl;
    this.dipakai[k] = 1;
    if (e && !o.paksa && !e.tulis) {
      const basi = e.basi || Date.now() - e.t > segar;
      if (basi && o.swr === false) return this._jaringan(a, p, k, false, o.silent);
      if (basi) this._jaringan(a, p, k, true, true);
      return Promise.resolve(e.d);
    }
    return this._jaringan(a, p, k, false, o.silent);
  },
  _jaringan(a, p, k, latar, silent) {
    const ep = this.epoch;
    if (this.inflight[k]) return this.inflight[k];
    const pr = this._antre(a, p || {}, silent).then((d) => {
      delete this.inflight[k];
      if (ep !== this.epoch && latar) return d;
      const lama = this.c[k], h = hashData(d);
      this.c[k] = { d, t: Date.now(), h };
      this.simpanSesi();
      if (latar && lama && lama.h !== h && this.dipakai[k]) Router.segarkanDiam();
      return d;
    }, (er) => { delete this.inflight[k]; if (latar) return null; throw er; });
    this.inflight[k] = pr;
    return pr;
  },
  /* Penggabung: semua baca pada tik yang sama → 1 panggilan `batch` (maks. 10) */
  _antre(a, p, silent) {
    return new Promise((ok, gagal) => {
      if (!this.antre) { this.antre = []; setTimeout(() => this._kirimAntre(), 0); }
      this.antre.push({ a, p, ok, gagal, silent });
    });
  },
  _kirimAntre() {
    const q = this.antre, tok = S.token; this.antre = null;
    while (q && q.length) {
      const paket = q.splice(0, 10);
      if (paket.length === 1) { const j = paket[0]; API.panggil(j.a, j.p, { silent: j.silent }).then(j.ok, j.gagal); continue; }
      API.panggil('batch', { calls: paket.map((j) => ({ action: j.a, payload: j.p })) }, { silent: paket.every((j) => j.silent) })
        .then((hasil) => paket.forEach((j, i) => {
          const r = hasil[i] || {};
          if (r.tokenBaru) Sesi.simpanToken(r.tokenBaru);
          if (r.ok) j.ok(r.data);
          else { if (r.error && r.error.code === 'AUTH_REQUIRED' && S.token === tok) Sesi.berakhir(r.error.message); j.gagal(new ApiError((r.error || {}).code, (r.error || {}).message)); }
        }), (er) => paket.forEach((j) => j.gagal(er)));
    }
  },
  /* TULIS: semua cache ditandai wajib-ambil-baru; hasil _sesudah langsung mengisi cache */
  setelahTulis(minta, hasil) {
    this.epoch++;
    Object.values(this.c).forEach((e) => { e.basi = true; e.tulis = true; });
    this.isiSesudah(minta, hasil);
  },
  isiSesudah(minta, hasil) {
    (hasil || []).forEach((r, i) => { const q = minta && minta[i]; if (r && r.ok && q) this.c[this.kunci(q[0], q[1])] = { d: r.data, t: Date.now(), h: hashData(r.data) }; });
    this.simpanSesi();
  },
  hapusSemua() { this.c = {}; this.inflight = {}; this.epoch++; try { Object.keys(sessionStorage).filter((k) => /^(swr_|boot_)/.test(k)).forEach((k) => sessionStorage.removeItem(k)); } catch (e) {} },
  /* Ambil lebih dulu: saat idle, atau segera saat kursor/jari mendekati menu */
  prefetch(daftar, segera) {
    const f = () => daftar.forEach(([a, p]) => { const k = this.kunci(a, p); const e = this.c[k]; if ((!e || e.basi || Date.now() - e.t > this.SEGAR) && !this.inflight[k]) this._jaringan(a, p || {}, k, !!e, true).catch(() => {}); });
    if (segera) f(); else if (window.requestIdleCallback) requestIdleCallback(f, { timeout: 2500 }); else setTimeout(f, 900);
  },
  /* F5 tidak memulai dari nol: 30 entri terbaru disimpan per pengguna di sessionStorage (ditandai basi saat dipulihkan) */
  simpanSesi: debounce(() => { try { const o = {}; Object.keys(Data.c).sort((a, b) => Data.c[b].t - Data.c[a].t).slice(0, 30).forEach((k) => (o[k] = Data.c[k])); sessionStorage.setItem('swr_' + Sesi.uid(), JSON.stringify(o)); } catch (e) {} }, 1200),
  pulihkanSesi() { try { const o = JSON.parse(sessionStorage.getItem('swr_' + Sesi.uid()) || '{}'); Object.keys(o).forEach((k) => { o[k].basi = true; Data.c[k] = o[k]; }); } catch (e) {} }
};

/** call(): satu pintu untuk semua halaman. Baca → lapisan data (cache/batch); tulis → langsung ke server. */
function call(action, payload, opt = {}) {
  if (BACA.has(action)) return Data.ambil(action, payload || {}, opt);
  return API.panggil(action, payload || {}, opt);
}

/** Pustaka berat dimuat hanya saat dibutuhkan. */
const PUSTAKA = { chart: 'vendor/chart.umd.min.js', xlsx: 'https://cdn.sheetjs.com/xlsx-0.20.2/package/dist/xlsx.full.min.js' };
const _pustaka = {};
function muatPustaka(n) {
  if (n === 'chart' && window.Chart) return Promise.resolve();
  if (n === 'xlsx' && window.XLSX) return Promise.resolve();
  if (!_pustaka[n]) _pustaka[n] = new Promise((ok, gagal) => { const s = document.createElement('script'); s.src = PUSTAKA[n]; s.async = true; s.onload = ok; s.onerror = () => { delete _pustaka[n]; gagal(new Error('Gagal memuat pustaka ' + n + '. Periksa koneksi.')); }; document.head.appendChild(s); });
  return _pustaka[n];
}

function toast(msg, type = 'ok', ms = 3500) {
  const d = document.createElement('div');
  d.className = 'toast ' + type; d.textContent = msg;
  $('#toast-root').appendChild(d);
  setTimeout(() => d.remove(), ms);
}
const fail = (e) => toast(e.message || String(e), 'err', 6000);

/* ---------- modal ---------- */
function modal(title, bodyHtml, { size = 'max-w-2xl', footer = '', onOpen } = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'modal-bg';
  wrap.innerHTML = `<div class="modal-box glass ${size} shadow-2xl">
    <div class="flex items-center justify-between px-5 py-3 border-b border-slate-200/70 dark:border-slate-700/70"><h3 class="font-semibold">${title}</h3><button class="btn-ghost text-lg leading-none" data-x>×</button></div>
    <div class="modal-body p-5">${bodyHtml}</div>
    ${footer ? `<div class="px-5 py-3 border-t border-slate-200/70 dark:border-slate-700/70 flex flex-wrap justify-end gap-2">${footer}</div>` : ''}</div>`;
  const close = () => wrap.remove();
  wrap.addEventListener('click', (e) => { if (e.target === wrap || e.target.hasAttribute('data-x')) close(); });
  $('#modal-root').appendChild(wrap);
  if (onOpen) onOpen(wrap, close);
  return { el: wrap, close };
}
function confirmBox(title, text, okLabel = 'Ya, lanjutkan', cls = 'btn-primary') {
  return new Promise((res) => {
    const m = modal(title, `<p class="text-sm">${text}</p>`, { size: 'max-w-md', footer: `<button class="btn" data-x>Batal</button><button class="${cls}" id="cf-ok">${okLabel}</button>` });
    m.el.addEventListener('click', (e) => { if (e.target.hasAttribute('data-x') || e.target === m.el) res(false); });
    $('#cf-ok', m.el).onclick = () => { m.close(); res(true); };
  });
}
function promptBox(title, fields, okLabel = 'Simpan') {
  // fields: [{id,label,type,value,options,required,placeholder}]
  return new Promise((res) => {
    const html = fields.map((f) => `<div class="mb-3"><label class="lbl">${esc(f.label)}${f.required ? ' *' : ''}</label>${
      f.type === 'select' ? `<select class="inp" id="pf-${f.id}">${f.options.map((o) => `<option ${o === f.value ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>` :
      f.type === 'textarea' ? `<textarea class="inp" id="pf-${f.id}" placeholder="${esc(f.placeholder || '')}">${esc(f.value || '')}</textarea>` :
      f.type === 'file' ? `<input type="file" class="inp" id="pf-${f.id}" accept="${esc(f.accept || '*/*')}">` :
      `<input class="inp" id="pf-${f.id}" type="${f.type || 'text'}" value="${esc(f.value || '')}" placeholder="${esc(f.placeholder || '')}">`}${f.hint ? `<p class="text-[11px] text-slate-500 mt-1">${f.hint}</p>` : ''}</div>`).join('');
    const m = modal(title, html, { size: 'max-w-lg', footer: `<button class="btn" data-x>Batal</button><button class="btn-primary" id="pf-ok">${okLabel}</button>` });
    m.el.addEventListener('click', (e) => { if (e.target.hasAttribute('data-x') || e.target === m.el) res(null); });
    $('#pf-ok', m.el).onclick = async () => {
      const out = {};
      for (const f of fields) {
        const el = $('#pf-' + f.id, m.el);
        if (f.type === 'file') { out[f.id] = el.files[0] ? await fileToB64(el.files[0]) : null; continue; }
        out[f.id] = el.value.trim();
        if (f.required && !out[f.id]) { toast(f.label + ' wajib diisi.', 'warn'); return; }
        if (f.min && out[f.id].length < f.min) { toast(f.label + ' minimal ' + f.min + ' karakter.', 'warn'); return; }
      }
      m.close(); res(out);
    };
  });
}
function fileToB64(file) {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res({ name: file.name, type: file.type, data: r.result }); r.onerror = rej; r.readAsDataURL(file); });
}
function pdfPreview(fileName, base64, url) {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const blobUrl = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  modal('Pratinjau: ' + esc(fileName), `<iframe src="${blobUrl}" class="w-full rounded-lg bg-white" style="height:70vh"></iframe>`, {
    size: 'max-w-5xl',
    footer: `${url ? `<a class="btn" href="${url}" target="_blank" rel="noopener">Buka di Drive</a>` : ''}<a class="btn-primary" href="${blobUrl}" download="${esc(fileName)}">Unduh PDF</a><button class="btn" data-x>Tutup</button>`
  });
}
async function exportXlsx(rows, name, sheet = 'Data') {
  try { await muatPustaka('xlsx'); } catch (e) { return fail(e); }
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheet.slice(0, 30));
  XLSX.writeFile(wb, name.replace(/[\\/:*?"<>|]/g, ' ') + '.xlsx');
}
const statusBadge = (s) => `<span class="badge st-${esc(String(s || 'Draft').split(' ')[0])}">${esc(s || 'Draft')}</span>`;
const mClass = (m) => { if (m === '' || m === undefined || m === null) return 'n'; m = Number(m); return m >= S.settings.MARGIN_MIN ? 'g' : m >= S.settings.MARGIN_TIER2 ? 'y' : 'r'; };
const mBadge = (m) => m === '' || m === undefined || m === null ? '<span class="text-slate-400">-</span>' : `<span class="inline-flex items-center gap-1 font-semibold m-${{ g: 'green', y: 'yellow', r: 'red', n: '' }[mClass(m)]}"><span class="mdot ${mClass(m)}"></span>${Number(m).toFixed(1)}%</span>`;

/* ---------- tema ---------- */
function applyTheme(t) { document.documentElement.classList.toggle('dark', t === 'dark'); $('#btn-theme').textContent = t === 'dark' ? '☀️' : '🌙'; localStorage.setItem('ek_theme', t); }
applyTheme(localStorage.getItem('ek_theme') || 'light');
$('#btn-theme').onclick = () => applyTheme(document.documentElement.classList.contains('dark') ? 'light' : 'dark');
/* =========================================================================
 * SESI, BOOT, ROUTER, PREFETCH
 *  - Login → shell + dashboard dalam 1 panggilan (_sesudah)
 *  - F5 dengan sesi aktif → tampil seketika dari boot tersimpan, disegarkan diam-diam
 * ======================================================================= */
const Sesi = {
  uid() { return S.user ? S.user.email : 'anon'; },
  simpanToken(t) { S.token = t; try { localStorage.setItem('ek_token', t); } catch (e) {} },
  simpan(t) { this.simpanToken(t); },
  hapus() { Data.hapusSemua(); S.token = ''; try { localStorage.removeItem('ek_token'); localStorage.removeItem('ek_uid'); } catch (e) {} },
  simpanBoot(b) { try { localStorage.setItem('ek_uid', b.user.email); sessionStorage.setItem('boot_' + b.user.email, JSON.stringify(b)); } catch (e) {} },
  bootTersimpan() { try { const u = localStorage.getItem('ek_uid'); return u ? JSON.parse(sessionStorage.getItem('boot_' + u) || 'null') : null; } catch (e) { return null; } },
  berakhir(msg) { if (!S.token) return; this.hapus(); toast(msg || 'Sesi berakhir. Silakan login kembali.', 'warn', 6000); showLogin(); }
};

async function boot() {
  API.hangatkan('app');
  S.token = localStorage.getItem('ek_token') || '';
  const sso = new URLSearchParams(location.search).get('sso');
  if (sso) {
    history.replaceState(null, '', location.pathname + location.hash);
    showLogin();
    const msg = $('#login-sso-msg'); msg.classList.remove('hidden'); msg.innerHTML = '<span class="spinner"></span> Masuk otomatis dari CRM...';
    try { await masuk(() => API.panggil('auth.sso', { token: sso }, { lengkap: true, sesudah: sesudahLogin() })); return; }
    catch (e) { msg.innerHTML = `<span class="text-red-600">${esc(e.message)}</span>`; }
  }
  const lama = S.token && Sesi.bootTersimpan();
  if (lama) {                                                       // 0 menunggu
    terapkanBoot(lama, true);
    Data.pulihkanSesi();
    tampilkanApp();
    call('app.bootstrap', {}, { paksa: true, silent: true }).then((b) => {   // ikut batch yang sama dengan penyegaran halaman aktif
      if (hashData(b) !== hashData(lama)) { terapkanBoot(b); buildNav(); markNav(); }
    }).catch((er) => { if (er.code === 'AUTH_REQUIRED') Sesi.berakhir(er.message); });
    return;
  }
  if (S.token) {
    try { const b = await call('app.bootstrap', {}, { paksa: true }); terapkanBoot(b); tampilkanApp(); return; }
    catch (e) { if (e.code !== 'JARINGAN') Sesi.hapus(); else return showLogin(e.message); }
  }
  showLogin();
  call('app.publicInfo', {}, { silent: true }).then((info) => { if (info.logo) $('#login-logo').innerHTML = `<img src="${info.logo}" class="h-14 object-contain">`; }).catch(() => {});
}
function showLogin(pesan) {
  $('#screen-login').classList.remove('hidden'); $('#screen-app').classList.add('hidden');
  const ps = $('#login-pass'); if (ps) ps.value = '';
  if (pesan) { const m = $('#login-sso-msg'); m.classList.remove('hidden'); m.innerHTML = `<span class="text-red-600">${esc(pesan)}</span>`; }
  if (!CFG.GAS_API_URL || /XXXX/.test(CFG.GAS_API_URL)) { const m = $('#login-sso-msg'); m.classList.remove('hidden'); m.innerHTML = '<span class="text-amber-700">⚠ URL backend belum diisi di <b>js/config.js</b>.</span>'; }
}
/** Data yang dibutuhkan halaman pertama, diminta bersama login (1 panggilan). */
function sesudahLogin() { return [['app.bootstrap', {}]].concat(VIEW_MUAT.dashboard()); }
async function masuk(fn) {
  Data.hapusSemua();
  const minta = sesudahLogin();
  const res = await fn();
  Sesi.simpan(res.data.token);
  const b = res.sesudah && res.sesudah[0];
  if (!b || !b.ok) { const bb = await call('app.bootstrap', {}, { paksa: true }); terapkanBoot(bb); }
  else { terapkanBoot(b.data); Data.isiSesudah(minta, res.sesudah); }
  tampilkanApp(true);
}
$('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = e.submitter || $('#login-form button'); btn.disabled = true; const t0 = btn.innerHTML; btn.innerHTML = '<span class="spinner !w-4 !h-4 !border-white/40 !border-t-white"></span> Masuk…';
  try { await masuk(() => API.panggil('auth.login', { email: $('#login-email').value, password: $('#login-pass').value }, { lengkap: true, sesudah: sesudahLogin() })); }
  catch (err) { fail(err); }
  finally { btn.disabled = false; btn.innerHTML = t0; }
});
$('#login-email').addEventListener('focus', () => API.hangatkan('login'), { once: true });
function logout(silent) {
  if (S.token && !silent) API.panggil('auth.logout', {}, { silent: true }).catch(() => {});
  Sesi.hapus(); S.user = null;
  if (!silent) toast('Anda telah keluar.', 'info');
  showLogin();
}
$('#btn-logout').onclick = () => logout(false);

function terapkanBoot(b, dariSimpanan) {
  Object.assign(S, { user: b.user, perms: b.perms, settings: b.settings, master: b.master, pending: b.pendingApprovals, logo: b.logo });
  buildIndex();
  if (!dariSimpanan) Sesi.simpanBoot(b);
  $('#me-name').textContent = b.user.name;
  $('#me-role').textContent = b.user.roles.join(', ') + (b.user.cabang ? ' · ' + b.user.cabang : '');
  $('#me-ava').textContent = (b.user.name || '?').trim().charAt(0).toUpperCase();
  if (b.logo) $('#side-logo').innerHTML = `<img src="${b.logo}" alt="logo">`;
  if (b.settings.CRM_URL) { const a = $('#btn-back-crm'); a.href = b.settings.CRM_URL; a.classList.remove('hidden'); }
  const nb = $('#top-new'); if (nb) nb.classList.toggle('hidden', !b.perms.canQuote);
}
function tampilkanApp(keDashboard) {
  $('#screen-login').classList.add('hidden'); $('#screen-app').classList.remove('hidden');
  buildNav();
  nav(keDashboard ? 'dashboard' : (location.hash.replace('#', '') || 'dashboard'));   // login baru → dashboard (datanya sudah ikut login)
  // Ambil lebih dulu menu teratas milik peran ini saat browser senggang
  Data.prefetch(MENU.filter((m) => m.show() && VIEW_MUAT[m.id]).slice(0, 5).reduce((a, m) => a.concat(VIEW_MUAT[m.id]()), []));
  if (window.requestIdleCallback) requestIdleCallback(() => muatPustaka('chart').catch(() => {}), { timeout: 3000 });
}

function buildIndex() {
  const m = S.master, ix = { par: {}, reg: {}, rp: {}, paket: {}, komp: {}, mat: {} };
  m.parameter.forEach((p) => (ix.par[p.ID_Parameter] = p));
  m.regulasi.forEach((r) => (ix.reg[r.ID_Regulasi] = r));
  m.paket.forEach((p) => (ix.paket[p.ID_Paket] = p));
  m.komponen.forEach((k) => (ix.komp[k.Kode] = k));
  m.matriks.forEach((k) => (ix.mat[k.Kode_Matriks] = k));
  m.regParam.forEach((r) => { (ix.rp[r[0]] = ix.rp[r[0]] || []).push({ id: r[1], urut: r[2], waktu: r[3], baku: r[4], wajib: r[5] }); });
  Object.values(ix.rp).forEach((a) => a.sort((x, y) => x.urut - y.urut));
  S.idx = ix;
}
async function reloadMaster() { S.master = await call('master.bundle', {}, { silent: true }); buildIndex(); }

/* ---------- ikon garis (SVG inline, tanpa CDN) ---------- */
const IKON = {
  home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  coin: '<circle cx="12" cy="12" r="9"/><path d="M14.8 9.2c-.5-.8-1.5-1.3-2.8-1.3-1.7 0-2.8.8-2.8 2s1 1.7 2.8 2.1 2.8.9 2.8 2.1-1.1 2-2.8 2c-1.3 0-2.4-.5-2.9-1.4M12 6.5v1.4M12 16.1v1.4"/>',
  file: '<path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z"/><path d="M14 3v5h5M9 13h6M9 17h6"/>',
  check: '<path d="M9 12l2 2 4-4"/><rect x="3" y="3" width="18" height="18" rx="4"/>',
  db: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v6c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 11v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6"/>',
  chart: '<path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 5-6"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.6 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.6-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'
};
const ico = (n, cls = 'w-5 h-5') => `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${IKON[n] || ''}</svg>`;

/* ---------- navigasi ---------- */
const MENU = [
  { id: 'dashboard', ico: 'home', label: 'Dashboard', grup: 'MENU UTAMA', show: () => true },
  { id: 'editor', ico: 'plus', label: 'Buat Penawaran', grup: 'MENU UTAMA', show: () => S.perms.canQuote },
  { id: 'riwayat', ico: 'file', label: 'Riwayat Penawaran', grup: 'MENU UTAMA', show: () => true },
  { id: 'approval', ico: 'check', label: 'Antrean Approval', grup: 'MENU UTAMA', show: () => true, badge: () => S.pending },
  { id: 'biaya', ico: 'coin', label: 'Isi Biaya (HPP)', grup: 'DATA & LAPORAN', show: () => S.perms.seeHpp },
  { id: 'master', ico: 'db', label: 'Master Data', grup: 'DATA & LAPORAN', show: () => true },
  { id: 'laporan', ico: 'chart', label: 'Laporan', grup: 'DATA & LAPORAN', show: () => true },
  { id: 'admin', ico: 'gear', label: 'Superadmin', grup: 'DATA & LAPORAN', show: () => S.perms.superadmin }
];
/** Data tiap halaman, kuncinya SAMA PERSIS dengan yang dipakai saat render → prefetch langsung terpakai. */
const awalBulan = () => { const d = new Date(), f = new Date(d.getFullYear(), d.getMonth(), 1); return new Date(f - f.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const VIEW_MUAT = {
  dashboard: () => [['report.summary', { dari: awalBulan() }], ['quote.list', { limit: 8 }]],
  riwayat: () => [['quote.list', paramRiwayat(false)]],
  approval: () => [['approval.list', paramApproval()]],
  master: () => [['master.table', { table: S.mg.table }]],
  laporan: () => [['report.summary', paramLaporan()]]
};
function buildNav() {
  let grup = '';
  $('#side-nav').innerHTML = MENU.filter((m) => m.show()).map((m) => {
    const b = m.badge ? m.badge() : 0;
    const head = m.grup !== grup ? `<div class="nav-grup side-text">${(grup = m.grup)}</div>` : '';
    return `${head}<a class="nav-item" href="#${m.id}" data-nav="${m.id}">${ico(m.ico)}<span class="side-text">${m.label}</span>${b ? `<span class="nav-badge">${b}</span>` : ''}</a>`;
  }).join('');
  $$('#side-nav [data-nav]').forEach((a) => (a.onclick = (e) => { e.preventDefault(); if (a.dataset.nav === 'editor') openEditor(null); else nav(a.dataset.nav); closeSide(); }));
}
function markNav() { $$('#side-nav [data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === S.view)); }
const RENDER = () => ({ dashboard: renderDashboard, riwayat: renderRiwayat, approval: renderApproval, master: renderMaster, biaya: () => renderBiaya(), laporan: renderLaporan, admin: renderAdmin, editor: () => { if (!S.q) openEditor(null); } });
function nav(view) {
  if (!MENU.some((m) => m.id === view && m.show())) view = 'dashboard';
  const ganti = S.view !== view;
  S.view = view; Data.dipakai = {};
  $$('.view').forEach((v) => v.classList.add('hidden'));
  const el = $('#view-' + view); el.classList.remove('hidden');
  el.classList.remove('masuk'); void el.offsetWidth; el.classList.add('masuk');
  markNav();
  $('#page-title').textContent = (MENU.find((m) => m.id === view) || {}).label || '';
  if (location.hash !== '#' + view) history.replaceState(null, '', '#' + view);
  if (ganti) window.scrollTo(0, 0);
  const r = RENDER()[view];
  if (r) r();
}
/** Router: data latar berubah → gambar ulang halaman yang sedang dibuka tanpa kedip & posisi gulir tetap. */
const AUTO_SEGAR = new Set(['dashboard', 'riwayat', 'approval', 'laporan']);
const Router = {
  segarkanDiam: debounce(() => {
    if (!S.user || !AUTO_SEGAR.has(S.view)) return;
    const v = $('#view-' + S.view), act = document.activeElement;
    if ($('#modal-root').children.length || (act && v.contains(act) && /INPUT|TEXTAREA|SELECT/.test(act.tagName))) return;
    const y = window.scrollY;
    const r = RENDER()[S.view];
    if (r) Promise.resolve(r()).then(() => window.scrollTo(0, y));
  }, 120)
};
/* Prefetch berdasarkan niat: kursor/jari/fokus mendekati menu atau baris penawaran → ambil segera */
const _niat = {};
['mouseover', 'touchstart', 'focusin'].forEach((ev) => document.addEventListener(ev, (e) => {
  const t = e.target.closest && e.target.closest('[data-nav],[data-open]');
  if (!t || !S.user) return;
  const id = t.dataset.nav ? 'v:' + t.dataset.nav : 'q:' + t.dataset.open;
  if (Date.now() - (_niat[id] || 0) < 20000) return;
  _niat[id] = Date.now();
  if (t.dataset.nav && VIEW_MUAT[t.dataset.nav]) Data.prefetch(VIEW_MUAT[t.dataset.nav](), true);
  if (t.dataset.open) Data.prefetch([['quote.get', { id: t.dataset.open }]], true);
}, { passive: true }));

const closeSide = () => { $('#sidebar').classList.remove('open'); $('#side-backdrop').classList.add('hidden'); };
$('#btn-menu').onclick = () => { $('#sidebar').classList.add('open'); $('#side-backdrop').classList.remove('hidden'); };
$('#side-backdrop').onclick = closeSide;
$('#btn-collapse').onclick = () => { if (window.innerWidth < 1024) return $('#btn-menu').onclick(); document.body.classList.toggle('mini'); localStorage.setItem('ek_mini', document.body.classList.contains('mini') ? '1' : ''); };
if (localStorage.getItem('ek_mini')) document.body.classList.add('mini');
$('#top-new').onclick = () => openEditor(null);
window.addEventListener('scroll', () => $('#btn-top').classList.toggle('hidden', window.scrollY < 400), { passive: true });
$('#btn-top').onclick = () => window.scrollTo({ top: 0, behavior: 'smooth' });
window.addEventListener('hashchange', () => { const v = location.hash.replace('#', ''); if (S.user && v && v !== S.view) { if (v === 'editor') openEditor(null); else nav(v); } });

async function refreshPending() {
  if (!S.perms.canApprove) return;
  try { const l = await call('approval.list', { status: 'Menunggu' }, { silent: true }); S.pending = l.filter((a) => a.Bisa_Putuskan).length; buildNav(); $$('#side-nav [data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === S.view)); } catch (e) {}
}

/* ---------- DASHBOARD ---------- */
async function renderDashboard() {
  const el = $('#view-dashboard');
  const d = new Date();
  const jam = d.getHours();
  const sapa = jam < 11 ? 'Semangat Pagi' : jam < 15 ? 'Semangat Siang' : jam < 18 ? 'Semangat Sore' : 'Selamat Malam';
  el.innerHTML = `<div class="hero mb-5"><span class="hero-pill">EKALAB PENAWARAN &amp; RAB</span>
    <h1 class="text-2xl sm:text-4xl font-extrabold mt-3 tracking-tight">${sapa}, <span class="text-emerald-400">${esc((S.user.name || '').split(' ')[0])}</span>! 👋</h1>
    <p class="mt-2 text-blue-100 max-w-2xl text-sm sm:text-base">Susun penawaran dengan harga seragam, pantau margin, dan pastikan parameter sesuai LHU sejak permintaan pertama.</p>
    <div class="mt-4 flex flex-wrap gap-2">${S.perms.canQuote ? '<button class="hero-btn" id="dash-new">＋ Buat Penawaran</button>' : ''}<button class="hero-btn ghost" id="dash-hist">Riwayat Penawaran</button></div></div>
    <div id="dash-alerts"></div>
    <div id="dash-kpi" class="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mb-5">${'<div class="kpi h-28 skeleton"></div>'.repeat(4)}</div>
    <div class="grid lg:grid-cols-3 gap-4"><div class="card p-4 lg:col-span-2"><h3 class="font-semibold text-sm mb-2">Status Penawaran Bulan Ini</h3><div style="height:240px"><canvas id="ch-status"></canvas></div></div>
    <div class="card p-4"><h3 class="font-semibold text-sm mb-2">💡 Insight Otomatis</h3><div id="dash-insight" class="text-sm space-y-2 text-slate-600 dark:text-slate-300"><div class="skeleton h-4"></div><div class="skeleton h-4 w-2/3"></div></div></div></div>
    <div class="card p-4 mt-4"><div class="flex items-center justify-between mb-2"><h3 class="font-semibold text-sm">Penawaran Terakhir</h3><a class="text-xs text-brand-600 cursor-pointer" id="dash-more">Lihat semua →</a></div><div id="dash-recent"></div></div>`;
  if ($('#dash-new')) $('#dash-new').onclick = () => openEditor(null);
  $('#dash-hist').onclick = () => nav('riwayat');
  $('#dash-more').onclick = () => nav('riwayat');
  try {
    const [r, list] = await Promise.all(VIEW_MUAT.dashboard().map(([a, p]) => call(a, p, { silent: true })));
    if (S.view !== 'dashboard') return;
    const k = r.kpi;
    $('#dash-kpi').innerHTML = [
      ['Penawaran bulan ini', nf(k.jumlah), '📄'], ['Nilai DPP', rp(k.nilaiDPP), '💰'],
      ['Rata-rata margin', `<span class="m-${{ g: 'green', y: 'yellow', r: 'red', n: '' }[mClass(k.rataMargin)]}">${k.rataMargin.toFixed(1)}%</span>`, '📈'], ['Nilai Deal', rp(k.nilaiDeal), '🎉']
    ].map(([a, b, i], n) => `<div class="kpi ${n === 0 ? 'kpi-green' : n === 1 ? 'kpi-blue' : ''}"><div class="kpi-lbl">${i} ${a}</div><div class="kpi-val">${b}</div></div>`).join('');
    const alerts = [];
    if (S.perms.canApprove && S.pending) alerts.push(`<div class="card p-3 mb-3 border-amber-300 bg-amber-50 dark:bg-amber-900/20 flex items-center gap-3 text-sm">⏳ Ada <b>${S.pending}</b> permintaan approval menunggu keputusan Anda. <button class="btn-warn ml-auto" onclick="nav('approval')">Buka Antrean</button></div>`);
    const draftsBelow = list.filter((x) => x.Status === 'Draft' && Number(x.Approval_Tier_Perlu) > 0 && x.Sales_Email === S.user.email);
    if (draftsBelow.length) alerts.push(`<div class="card p-3 mb-3 text-sm bg-rose-50 dark:bg-rose-900/20">⚠️ ${draftsBelow.length} draft Anda masih di bawah margin minimal dan belum diajukan approval.</div>`);
    $('#dash-alerts').innerHTML = alerts.join('');
    const st = k.perStatus, labels = Object.keys(st);
    drawChart('ch-status', { type: 'bar', data: { labels, datasets: [{ data: labels.map((l) => st[l]), backgroundColor: labels.map((l) => ({ Draft: '#94a3b8', Terkirim: '#3b82f6', Deal: '#16a34a', Lost: '#dc2626', 'Menunggu Approval': '#f59e0b', Disetujui: '#14b8a6' }[l] || '#2563eb')), borderRadius: 6 }] }, options: { plugins: { legend: { display: false } }, maintainAspectRatio: false, scales: { y: { beginAtZero: true, ticks: { precision: 0 } } } } });
    const ins = [];
    if (!k.jumlah) ins.push('Belum ada penawaran bulan ini. Mulai dari tombol <b>Buat Penawaran</b>.');
    else {
      ins.push(`Rata-rata margin tertimbang <b>${k.rataMargin.toFixed(1)}%</b> ${k.rataMargin >= S.settings.MARGIN_MIN ? '— sudah di atas batas ' + S.settings.MARGIN_MIN + '%. 👍' : '— <span class="m-red">di bawah batas ' + S.settings.MARGIN_MIN + '%</span>, cek penawaran berdiskon.'}`);
      if (k.bawahBatas) ins.push(`<b>${k.bawahBatas}</b> penawaran (${Math.round(k.bawahBatas / k.jumlah * 100)}%) di bawah margin minimal.`);
      const deal = st.Deal || 0, lost = st.Lost || 0, sent = st.Terkirim || 0;
      if (deal + lost + sent) ins.push(`Win rate bulan ini <b>${Math.round(deal / (deal + lost + sent) * 100)}%</b> (${deal} deal dari ${deal + lost + sent} penawaran keluar).`);
      if (r.topParam[0]) ins.push(`Parameter paling sering ditawarkan: <b>${esc(r.topParam[0].parameter)}</b> (${nf(r.topParam[0].titik)} titik).`);
      const topAl = Object.entries(r.alasan).sort((a, b) => b[1] - a[1])[0];
      if (topAl) ins.push(`Alasan approval terbanyak: <b>${esc(topAl[0])}</b>.`);
    }
    $('#dash-insight').innerHTML = ins.map((x) => `<p>• ${x}</p>`).join('');
    $('#dash-recent').innerHTML = quoteTable(list.slice(0, 8), true);
    bindQuoteTable($('#dash-recent'));
  } catch (e) { fail(e); }
}
async function drawChart(id, cfg) {
  try { await muatPustaka('chart'); } catch (e) { return; }
  if (S.charts[id]) S.charts[id].destroy();
  const c = document.getElementById(id);
  if (!c) return;
  cfg.options = Object.assign({ animation: { duration: 250 } }, cfg.options || {});
  S.charts[id] = new Chart(c, cfg);
}

/* =========================================================================
 * EDITOR PENAWARAN (wizard 4 langkah + panel ringkasan langsung)
 * ======================================================================= */
const PEMBUKA = {
  '01': 'Menanggapi permintaan penawaran untuk pengujian lingkungan, bersama ini kami sampaikan penawaran harga sesuai dengan peraturan dan regulasi yang berlaku sebagai berikut:',
  '03': 'Berdasarkan informasi yang kami dapatkan, perusahaan Bapak/Ibu sedang ada kebutuhan Audit CEMS. Bersama ini, perkenankan kami untuk menyampaikan penawaran harga terkait hal tersebut:',
  '06': 'Berdasarkan informasi yang kami dapatkan, perusahaan Bapak/Ibu sedang membutuhkan Jasa Kalibrasi. Bersama ini, perkenankan kami untuk menyampaikan penawaran harga sebagai berikut:'
};
const PERIHAL = { '01': 'Penawaran Pengambilan dan Analisa Laboratorium', '02': 'Penawaran Jasa Konsultan', '03': 'Penawaran Harga Audit CEMS', '04': 'Penawaran Harga SPARING', '05': 'Penawaran Harga IPAL', '06': 'Penawaran Jasa Kalibrasi dan Sertifikasi' };

function defaultKetentuan(kat) {
  return S.master.ketentuan.filter((k) => k.Default === 'Y' && (k.Kategori_CRM === 'ALL' || String(k.Kategori_CRM) === String(kat)))
    .sort((a, b) => Number(a.Urutan) - Number(b.Urutan)).map((k) => k.Teks);
}
function newQuote() {
  const bln = new Date().toLocaleDateString('id-ID', { month: 'long', year: 'numeric' });
  return {
    ID_Draft: '', Nomor_QL: '', Tanggal: today(), Kategori_CRM: '01', Kode_Cabang: S.user.cabang || '', Nama_Pelanggan: '', ID_Customer_CRM: '', Alamat: '', Kepada_Yth: 'Pimpinan',
    Nama_Konsultan: '', lokasi: [], Perihal: PERIHAL['01'], Paragraf_Pembuka: PEMBUKA['01'], ketentuan: defaultKetentuan('01'), Diskon_Persen: 0, Diskon_Nominal: 0, Status_PPN: 'Belum Termasuk',
    sections: [{ kode: 'A', judul: 'Pengambilan Sampel dan Analisa Laboratorium', items: [] }], biayaInternal: [],
    lain: S.perms.seeHpp ? S.master.komponen.filter((k) => k.Kelompok === 'Lain-lain' && k.Aktif !== 'N').map((k) => ({ Uraian: k.Nama, Tipe: k.Tipe || 'Nominal', Nilai: 0 })) : [],
    variabel: { masa_berlaku: S.settings.MASA_BERLAKU_HARI, lama_analisa: S.settings.LAMA_ANALISA_HARI, periode_sampling: bln, termin: '100% Pembayaran setelah Hasil Analisa diterima.', hp_sales: '' },
    Lokasi_Pekerjaan: '', Mulai: '', Selesai: '', Status: 'Draft'
  };
}

async function openEditor(id) {
  S.step = 1; S.dirty = false;
  if (!id) { S.q = newQuote(); S.qMeta = { canEdit: true, locked: false, approvals: [] }; S.calc = null; nav('editor'); renderEditor(); scheduleCalc(0); return; }
  try {
    const r = await call('quote.get', { id }, { swr: false });
    S.q = r.quote; S.q.variabel = S.q.variabel || {}; S.qMeta = { canEdit: r.canEdit, locked: r.locked, approvals: r.approvals, header: r.header }; S.calc = r.calc;
    S.step = r.locked ? 4 : 2;
    nav('editor'); renderEditor();
  } catch (e) { fail(e); }
}

function renderEditor() {
  const q = S.q, ro = !S.qMeta.canEdit;
  const steps = ['Pelanggan & Header', 'Item Pekerjaan', 'Ketentuan', 'Ringkasan & RAB'];
  $('#view-editor').innerHTML = `
  <div class="flex flex-wrap items-center gap-2 mb-3">
    <div><div class="text-xs text-slate-500">${q.ID_Draft ? esc(q.ID_Draft) + (q.Revisi_Ke ? ' · Revisi ' + q.Revisi_Ke : '') : 'Penawaran baru'}</div>
    <div class="font-semibold">${esc(q.Nomor_QL || 'Nomor QL belum diisi')} ${statusBadge(q.Status)}</div></div>
    <div class="ml-auto text-xs text-slate-500" id="ed-savestate"></div>
  </div>
  ${q.Catatan_Status ? `<div class="card p-3 mb-3 text-sm bg-amber-50 dark:bg-amber-900/20">ℹ️ ${esc(q.Catatan_Status)}</div>` : ''}
  ${ro ? `<div class="card p-3 mb-3 text-sm bg-sky-50 dark:bg-sky-900/20">🔒 Penawaran ini ${S.qMeta.locked ? 'berstatus ' + esc(q.Status) + ' dan terkunci. Gunakan <b>Buat Revisi</b> untuk mengubah.' : 'hanya bisa dilihat.'}</div>` : ''}
  <div class="card p-3 mb-3 flex gap-4 overflow-x-auto no-print">${steps.map((s, i) => `<div class="step ${S.step === i + 1 ? 'active' : S.step > i + 1 ? 'done' : ''}" data-step="${i + 1}"><span class="dot">${S.step > i + 1 ? '✓' : i + 1}</span><span class="whitespace-nowrap">${s}</span></div>`).join('<div class="text-slate-300">›</div>')}</div>
  <div class="grid xl:grid-cols-[1fr_340px] gap-4 items-start">
    <div id="ed-body" class="${ro ? 'pointer-events-auto' : ''}"></div>
    <aside id="sum-panel" class="card p-4 xl:sticky xl:top-20"></aside>
  </div>
  <div class="h-4"></div>
  <div id="ed-actions" class="card p-3 mt-3 flex flex-wrap gap-2 no-print"></div>`;
  $$('#view-editor [data-step]').forEach((s) => (s.onclick = () => { S.step = Number(s.dataset.step); renderEditor(); }));
  [renderStep1, renderStep2, renderStep3, renderStep4][S.step - 1]();
  if (ro) $$('#ed-body input, #ed-body select, #ed-body textarea, #ed-body button.edit-only').forEach((el) => (el.disabled = true));
  renderSummary(); renderActions();
}

/* ---------- Langkah 1 ---------- */
function renderStep1() {
  const q = S.q;
  $('#ed-body').innerHTML = `<div class="card p-4 space-y-3">
    <div class="grid sm:grid-cols-3 gap-3">
      <div><label class="lbl">Kategori layanan (CRM)</label><select class="inp" data-h="Kategori_CRM">${Object.entries(KATEGORI).map(([k, v]) => `<option value="${k}" ${String(q.Kategori_CRM) === k ? 'selected' : ''}>${k} - ${v}</option>`).join('')}</select></div>
      <div><label class="lbl">Tanggal</label><input type="date" class="inp" data-h="Tanggal" value="${esc(q.Tanggal)}"></div>
      <div><label class="lbl">Kode cabang</label><input class="inp" data-h="Kode_Cabang" value="${esc(q.Kode_Cabang)}" ${S.perms.national ? '' : 'readonly'}></div>
    </div>
    <div class="relative"><label class="lbl">Nama pelanggan * <span class="font-normal text-slate-400">(ketik untuk mencari dari CRM)</span></label>
      <input class="inp" id="cust-inp" data-h="Nama_Pelanggan" value="${esc(q.Nama_Pelanggan)}" autocomplete="off" placeholder="PT ...">
      <div id="cust-dd" class="hidden absolute z-30 mt-1 w-full card max-h-64 overflow-auto"></div>
      <div id="cust-flag" class="text-[11px] mt-1 ${q.ID_Customer_CRM ? 'text-green-600' : 'text-amber-600'}">${q.Nama_Pelanggan ? (q.ID_Customer_CRM ? '✓ Terhubung dengan data CRM' : '⚠ Belum di CRM (diketik manual)') : ''}</div></div>
    <div class="grid sm:grid-cols-2 gap-3">
      <div><label class="lbl">Kepada Yth (jabatan / nama)</label><input class="inp" data-h="Kepada_Yth" value="${esc(q.Kepada_Yth)}"></div>
      <div><label class="lbl">Konsultan perantara (opsional)</label><input class="inp" data-h="Nama_Konsultan" value="${esc(q.Nama_Konsultan)}"></div>
    </div>
    <div><label class="lbl">Alamat</label><textarea class="inp" data-h="Alamat" rows="2">${esc(q.Alamat)}</textarea></div>
    <div><label class="lbl">Lokasi / perusahaan end-user / cerobong (opsional, satu per baris)</label><textarea class="inp" id="lokasi-inp" rows="2" placeholder="PT ABC (CAF 3 HAPL)">${esc((q.lokasi || []).join('\n'))}</textarea></div>
    <div><label class="lbl">Perihal</label><input class="inp" data-h="Perihal" value="${esc(q.Perihal)}"></div>
    <div><label class="lbl">Paragraf pembuka</label><textarea class="inp" data-h="Paragraf_Pembuka" rows="3">${esc(q.Paragraf_Pembuka)}</textarea></div>
    <div class="flex justify-end"><button class="btn-primary" onclick="S.step=2;renderEditor()">Lanjut: Item Pekerjaan →</button></div></div>`;
  const inp = $('#cust-inp'), dd = $('#cust-dd');
  let t;
  inp.addEventListener('input', () => {
    S.q.ID_Customer_CRM = ''; $('#cust-flag').textContent = '⚠ Belum di CRM (diketik manual)'; $('#cust-flag').className = 'text-[11px] mt-1 text-amber-600';
    clearTimeout(t);
    if (inp.value.trim().length < 2) { dd.classList.add('hidden'); return; }
    t = setTimeout(async () => {
      try {
        const list = await call('crm.customers', { q: inp.value.trim() }, { silent: true });
        if (!list.length) { dd.classList.add('hidden'); return; }
        dd.innerHTML = list.map((c, i) => `<div class="px-3 py-2 hover:bg-blue-50 dark:hover:bg-slate-800 cursor-pointer text-sm" data-c="${i}"><div class="font-medium">${esc(c.nama)}</div><div class="text-[11px] text-slate-500">${esc(c.tipe)} · ${esc(c.kota || c.alamat)} ${c.konsultan ? '· 🤝 ' + esc(c.konsultan) : ''}</div></div>`).join('');
        dd.classList.remove('hidden');
        $$('[data-c]', dd).forEach((d) => (d.onclick = () => {
          const c = list[d.dataset.c];
          Object.assign(S.q, { Nama_Pelanggan: c.nama, ID_Customer_CRM: c.id || c.nama, Alamat: c.alamat || S.q.Alamat, Nama_Konsultan: c.konsultan || S.q.Nama_Konsultan, Kepada_Yth: c.cp ? 'Bapak/Ibu ' + c.cp : S.q.Kepada_Yth });
          markDirty(); renderStep1();
        }));
      } catch (e) {}
    }, 350);
  });
  inp.addEventListener('blur', () => setTimeout(() => dd.classList.add('hidden'), 250));
  $('#lokasi-inp').addEventListener('input', (e) => { S.q.lokasi = e.target.value.split('\n').map((x) => x.trim()).filter(Boolean); markDirty(); });
}

/* ---------- Langkah 2: item ---------- */
function matriksOptions(sel) {
  return '<option value="">— Matriks —</option>' + S.master.matriks.filter((m) => m.Aktif !== 'N').map((m) => `<option value="${esc(m.Kode_Matriks)}" ${m.Kode_Matriks === sel ? 'selected' : ''}>${esc(m.Kode_Matriks)} · ${esc(m.Nama_Matriks)}</option>`).join('');
}
function regulasiOptions(mat, sel) {
  const list = S.master.regulasi.filter((r) => r.Aktif !== 'N' && (!mat || r.Kode_Matriks === mat));
  return '<option value="">— Pilih regulasi —</option>' + list.map((r) => `<option value="${esc(r.ID_Regulasi)}" ${r.ID_Regulasi === sel ? 'selected' : ''}>${esc(r.Nama_Sheet_LHU)}${r.Status_Impor && r.Status_Impor !== 'OK' ? ' (perlu dilengkapi)' : ''}</option>`).join('');
}
function renderStep2() {
  const q = S.q;
  $('#ed-body').innerHTML = q.sections.map((s, si) => `<div class="card p-4 mb-4">
      <div class="flex flex-wrap items-center gap-2 mb-3">
        <input class="inp inp-sm !w-14 text-center font-bold" data-sec="${si}" data-sf="kode" value="${esc(s.kode)}">
        <input class="inp inp-sm flex-1 min-w-[180px] font-semibold" data-sec="${si}" data-sf="judul" value="${esc(s.judul)}" placeholder="Judul bagian (mis. Semester 1)">
        <button class="btn text-xs edit-only" onclick="dupSection(${si})" title="Duplikat bagian untuk periode berikutnya">⧉ Duplikat</button>
        ${q.sections.length > 1 ? `<button class="btn text-xs text-red-600 edit-only" onclick="delSection(${si})">Hapus</button>` : ''}
      </div>
      <div class="space-y-3">${s.items.map((it, ii) => itemCard(it, si, ii)).join('') || '<p class="text-sm text-slate-500">Belum ada item.</p>'}</div>
      <div class="flex flex-wrap gap-2 mt-3">
        <button class="btn text-xs edit-only" onclick="addItem(${si},'Pengujian')">+ Pengujian (matriks/regulasi)</button>
        <button class="btn text-xs edit-only" onclick="addItem(${si},'Paket')">+ Paket jasa</button>
        <button class="btn text-xs edit-only" onclick="addItem(${si},'Operasional')">+ Biaya operasional</button>
      </div></div>`).join('') + `
    <div class="flex flex-wrap gap-2 justify-between"><button class="btn edit-only" onclick="addSection()">+ Tambah bagian (A/B/C…)</button>
    <div class="flex gap-2"><button class="btn" onclick="S.step=1;renderEditor()">← Kembali</button><button class="btn-primary" onclick="S.step=3;renderEditor()">Lanjut: Ketentuan →</button></div></div>`;
  bindEditorInputs();
  applyCalcToItems();
}
function itemCard(it, si, ii) {
  const id = `${si}-${ii}`, ro = !S.qMeta.canEdit;
  const head = `<div class="flex items-center gap-2 mb-2"><span class="text-xs font-semibold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800">${ii + 1}. ${esc(it.Tipe)}</span>
    ${it.Status_Approval_Item === 'Ditolak' ? '<span class="badge st-Ditolak">Ditolak approver — perbaiki harga</span>' : ''}
    <div class="ml-auto flex gap-1">${ii > 0 ? `<button class="btn-ghost text-xs edit-only" onclick="moveItem(${si},${ii},-1)">↑</button>` : ''}<button class="btn-ghost text-xs edit-only" onclick="dupItem(${si},${ii})">⧉</button><button class="btn-ghost text-xs text-red-600 edit-only" onclick="delItem(${si},${ii})">✕</button></div></div>`;
  const qtyRow = `<div class="grid grid-cols-4 gap-2 mt-2">
      <div><label class="lbl">Qty</label><input class="inp inp-sm" type="number" min="0" step="any" data-s="${si}" data-i="${ii}" data-f="Qty" value="${esc(it.Qty)}"></div>
      <div><label class="lbl">Satuan</label><input class="inp inp-sm" data-s="${si}" data-i="${ii}" data-f="Satuan_Qty" value="${esc(it.Satuan_Qty)}"></div>
      <div><label class="lbl">Frek</label><input class="inp inp-sm" type="number" min="0" step="any" data-s="${si}" data-i="${ii}" data-f="Frek" value="${esc(it.Frek)}"></div>
      <div><label class="lbl">Satuan</label><input class="inp inp-sm" data-s="${si}" data-i="${ii}" data-f="Satuan_Frek" value="${esc(it.Satuan_Frek)}"></div></div>`;
  const harga = `<div class="grid sm:grid-cols-[1fr_auto] gap-2 mt-2 items-end">
      <div><label class="lbl">Harga satuan (Rp)</label><input class="inp font-semibold num" inputmode="numeric" data-s="${si}" data-i="${ii}" data-f="Harga_Satuan" value="${nf(it.Harga_Satuan)}" ${it.Ditanggung ? 'disabled' : ''}></div>
      <div class="text-right"><div class="text-[11px] text-slate-500">Harga total</div><div class="font-bold" id="tot-${id}">${rp((it.Ditanggung ? 0 : 1) * pnum(it.Qty) * pnum(it.Frek) * pnum(it.Harga_Satuan))}</div></div></div>
    <div id="chip-${id}" class="mt-2 text-[11px] flex flex-wrap gap-x-3 gap-y-1 text-slate-500"></div>`;
  let body = '';
  if (it.Tipe === 'Pengujian') {
    const reg = S.idx.reg[it.ID_Regulasi];
    body = `<div class="grid sm:grid-cols-2 gap-2">
        <div><label class="lbl">Matriks (kode LHU)</label><select class="inp inp-sm" data-s="${si}" data-i="${ii}" data-f="Kode_Matriks">${matriksOptions(it.Kode_Matriks)}</select></div>
        <div><label class="lbl">Regulasi</label><select class="inp inp-sm" data-s="${si}" data-i="${ii}" data-f="ID_Regulasi">${regulasiOptions(it.Kode_Matriks, it.ID_Regulasi)}</select></div></div>
      ${reg ? `<div class="text-[11px] text-slate-500 mt-1">📜 ${esc(reg.Judul_Regulasi)}</div>` : ''}
      <div class="grid sm:grid-cols-2 gap-2 mt-2">
        <div><label class="lbl">Deskripsi pekerjaan</label><input class="inp inp-sm" data-s="${si}" data-i="${ii}" data-f="Deskripsi" value="${esc(it.Deskripsi)}" placeholder="mis. Air Limbah Domestik"></div>
        <div><label class="lbl">Lokasi titik / cerobong (opsional)</label><input class="inp inp-sm" data-s="${si}" data-i="${ii}" data-f="Lokasi_Titik" value="${esc(it.Lokasi_Titik)}"></div></div>
      ${qtyRow}${harga}
      <details class="mt-2" ${it.ID_Regulasi && !it.params.length ? 'open' : ''}><summary class="text-xs font-semibold cursor-pointer text-brand-700 dark:text-brand-100">Parameter (${(it.params || []).filter((p) => p.dipilih !== false).length} dipilih dari ${(it.params || []).length})</summary>
        <div class="mt-2 max-h-72 overflow-auto rounded-lg border border-slate-200 dark:border-slate-700 p-1">${paramList(it, si, ii)}</div>
        <div class="flex flex-wrap gap-2 mt-2"><button class="btn text-xs edit-only" onclick="addParamSearch(${si},${ii})">+ Tambah parameter lain</button><button class="btn text-xs edit-only" onclick="proposeParam(${si},${ii})">💡 Usulkan parameter baru</button>
        <button class="btn text-xs edit-only" onclick="toggleAllParams(${si},${ii},true)">Pilih semua</button><button class="btn text-xs edit-only" onclick="toggleAllParams(${si},${ii},false)">Kosongkan</button></div></details>`;
  } else if (it.Tipe === 'Paket') {
    body = `<div><label class="lbl">Paket jasa</label><select class="inp inp-sm" data-s="${si}" data-i="${ii}" data-f="ID_Paket"><option value="">— Pilih paket —</option>${S.master.paket.filter((p) => p.Aktif !== 'N').map((p) => `<option value="${esc(p.ID_Paket)}" ${p.ID_Paket === it.ID_Paket ? 'selected' : ''}>${esc(KATEGORI[p.Kategori_CRM] || p.Kategori_CRM)} · ${esc(p.Nama_Paket)}</option>`).join('')}</select></div>
      <div class="mt-2"><label class="lbl">Deskripsi pekerjaan</label><input class="inp inp-sm" data-s="${si}" data-i="${ii}" data-f="Deskripsi" value="${esc(it.Deskripsi)}"></div>
      <div class="mt-2"><label class="lbl">Keterangan teknis (dicetak di bawah deskripsi)</label><textarea class="inp inp-sm" rows="3" data-s="${si}" data-i="${ii}" data-f="Deskripsi_Panjang">${esc(it.Deskripsi_Panjang)}</textarea></div>
      ${S.perms.seeHpp ? `<div class="mt-2 grid grid-cols-2 gap-2"><div><label class="lbl">HPP satuan khusus (kosongkan = dari master)</label><input class="inp inp-sm num" data-s="${si}" data-i="${ii}" data-f="HPP_Manual" value="${it.HPP_Manual === undefined || it.HPP_Manual === '' || it.HPP_Manual === null ? '' : nf(it.HPP_Manual)}"></div></div>` : ''}
      ${qtyRow}${harga}`;
  } else {
    body = `<div class="grid sm:grid-cols-2 gap-2"><div><label class="lbl">Komponen biaya</label><select class="inp inp-sm" data-s="${si}" data-i="${ii}" data-f="Kode_Komponen"><option value="">— Pilih —</option>${S.master.komponen.filter((k) => k.Kelompok === 'Operasional' && k.Aktif !== 'N').map((k) => `<option value="${esc(k.Kode)}" ${k.Kode === it.Kode_Komponen ? 'selected' : ''}>${esc(k.Nama)}</option>`).join('')}</select></div>
      <div><label class="lbl">Deskripsi</label><input class="inp inp-sm" data-s="${si}" data-i="${ii}" data-f="Deskripsi" value="${esc(it.Deskripsi)}"></div></div>
      <label class="inline-flex items-center gap-2 text-xs mt-2"><input type="checkbox" data-s="${si}" data-i="${ii}" data-f="Ditanggung" ${it.Ditanggung ? 'checked' : ''}> Ditanggung pelanggan (dicetak tanpa harga)</label>
      ${qtyRow}${harga}`;
  }
  body += `<div class="mt-2"><input class="inp inp-sm text-xs" data-s="${si}" data-i="${ii}" data-f="Catatan_Item" value="${esc(it.Catatan_Item)}" placeholder="Catatan item (opsional, dicetak miring)"></div>`;
  return `<div class="item-card ${it.Status_Approval_Item === 'Ditolak' ? 'rejected' : ''}" id="card-${id}">${head}${body}</div>`;
}
function paramInfo(p) {
  const m = S.idx.par[p.id] || {};
  const snap = (p.snap || {});
  return { nama: m.Nama_Parameter || snap.nama || p.id, satuan: m.Satuan || snap.satuan || '', akr: (m.Terakreditasi || (snap.akr ? 'Y' : '')) === 'Y', ins: (m.Insitu || (snap.ins ? 'Y' : '')) === 'Y', pel: m.Pelaksana || snap.pel || '', lab: m.Lab_Subkon || snap.lab || '', usulan: m.Aktif === 'Usulan', harga: Number(m.Harga_Standar) || 0, hpp: m.HPP };
}
function paramList(it, si, ii) {
  if (!it.params || !it.params.length) return '<p class="text-xs text-slate-500 p-2">Pilih regulasi untuk mengisi parameter otomatis.</p>';
  const rp0 = {};
  (S.idx.rp[it.ID_Regulasi] || []).forEach((r) => (rp0[r.id] = r));
  return it.params.map((p, pi) => {
    const inf = paramInfo(p), r = rp0[p.id] || {};
    return `<label class="param-row"><input type="checkbox" class="mt-0.5" data-s="${si}" data-i="${ii}" data-p="${pi}" ${p.dipilih !== false ? 'checked' : ''}>
      <div class="flex-1"><div>${esc(inf.nama)} <span class="text-slate-400">${esc(inf.satuan)}</span> ${inf.akr ? '<span class="tag text-green-600">Akreditasi</span>' : ''} ${inf.ins ? '<span class="tag text-sky-600">Insitu</span>' : ''} ${String(inf.pel).toLowerCase() === 'subkon' ? `<span class="tag text-purple-600">Subkon${inf.lab ? ': ' + esc(inf.lab) : ''}</span>` : ''} ${inf.usulan ? '<span class="tag text-amber-600">Belum terverifikasi</span>' : ''}</div>
      ${r.baku ? `<div class="text-[11px] text-slate-500">Baku mutu: ${esc(r.baku)}</div>` : ''}</div>
      <div class="text-[11px] text-slate-500 whitespace-nowrap">${inf.harga ? nf(inf.harga) : '<span class="text-amber-600">harga -</span>'}${S.perms.seeHpp ? ` · HPP ${inf.hpp ? nf(inf.hpp) : '<span class="text-red-500">-</span>'}` : ''}</div></label>`;
  }).join('');
}

function bindEditorInputs() {
  const body = $('#ed-body');
  body.oninput = body.onchange = (e) => {
    const t = e.target;
    if (t.dataset.sec !== undefined) { S.q.sections[t.dataset.sec][t.dataset.sf] = t.value; markDirty(); return; }
    if (t.dataset.s === undefined) return;
    const it = S.q.sections[t.dataset.s].items[t.dataset.i];
    if (t.dataset.p !== undefined) { it.params[t.dataset.p].dipilih = t.checked; markDirty(); refreshItemHeader(t.dataset.s, t.dataset.i); scheduleCalc(); return; }
    const f = t.dataset.f;
    if (e.type === 'input' && (t.tagName === 'SELECT' || t.type === 'checkbox')) return;
    if (f === 'Harga_Satuan' || f === 'HPP_Manual') {
      const raw = t.value; const n = pnum(raw);
      it[f] = f === 'HPP_Manual' && raw.trim() === '' ? '' : n;
      if (e.type === 'change') t.value = raw.trim() === '' && f === 'HPP_Manual' ? '' : nf(n);
    } else if (f === 'Ditanggung') it.Ditanggung = t.checked;
    else it[f] = (f === 'Qty' || f === 'Frek') ? pnum(t.value) : t.value;
    if (f === 'Kode_Matriks') { it.ID_Regulasi = ''; it.params = []; const m = S.idx.mat[it.Kode_Matriks]; if (m && !it.Deskripsi) it.Deskripsi = m.Nama_Matriks; rerenderItem(t.dataset.s, t.dataset.i); }
    if (f === 'ID_Regulasi') { applyRegulasi(it); rerenderItem(t.dataset.s, t.dataset.i); }
    if (f === 'ID_Paket') { const p = S.idx.paket[it.ID_Paket] || {}; Object.assign(it, { Deskripsi: p.Nama_Paket || '', Deskripsi_Panjang: p.Deskripsi_Default || '', Satuan_Qty: p.Satuan || 'Paket', Satuan_Frek: 'Kali', Harga_Satuan: Number(p.Harga_Standar) || 0 }); rerenderItem(t.dataset.s, t.dataset.i); }
    if (f === 'Kode_Komponen') { const k = S.idx.komp[it.Kode_Komponen] || {}; Object.assign(it, { Deskripsi: k.Nama || '', Satuan_Qty: k.Satuan_1 || '', Satuan_Frek: k.Satuan_2 || '', Harga_Satuan: Number(k.Harga_Jual_Standar) || 0 }); rerenderItem(t.dataset.s, t.dataset.i); }
    if (f === 'Ditanggung') rerenderItem(t.dataset.s, t.dataset.i);
    const tot = $(`#tot-${t.dataset.s}-${t.dataset.i}`);
    if (tot) tot.textContent = rp((it.Ditanggung ? 0 : 1) * pnum(it.Qty) * pnum(it.Frek) * pnum(it.Harga_Satuan));
    markDirty(); renderSummaryLocal(); scheduleCalc();
  };
}
function applyRegulasi(it) {
  const list = S.idx.rp[it.ID_Regulasi] || [];
  it.params = list.map((r) => ({ id: r.id, dipilih: r.wajib !== 'Opsional' }));
  const reg = S.idx.reg[it.ID_Regulasi];
  if (reg && !it.Kode_Matriks) it.Kode_Matriks = reg.Kode_Matriks;
  if (!it.Deskripsi) { const m = S.idx.mat[it.Kode_Matriks]; it.Deskripsi = m ? m.Nama_Matriks : ''; }
  const std = it.params.filter((p) => p.dipilih).reduce((a, p) => a + (Number((S.idx.par[p.id] || {}).Harga_Standar) || 0), 0);
  if (std > 0) it.Harga_Satuan = std;
  if (reg && reg.Status_Impor && reg.Status_Impor !== 'OK') toast('Regulasi ini belum punya daftar parameter lengkap. Tambahkan parameter manual atau minta Manajer Teknis melengkapinya.', 'warn', 6000);
}
function rerenderItem(si, ii) {
  const el = $(`#card-${si}-${ii}`);
  if (!el) return;
  const tmp = document.createElement('div');
  tmp.innerHTML = itemCard(S.q.sections[si].items[ii], Number(si), Number(ii));
  el.replaceWith(tmp.firstElementChild);
  applyCalcToItems();
}
function refreshItemHeader(si, ii) {
  const it = S.q.sections[si].items[ii];
  const sum = $(`#card-${si}-${ii} details summary`);
  if (sum) sum.textContent = `Parameter (${it.params.filter((p) => p.dipilih !== false).length} dipilih dari ${it.params.length})`;
}
function blankItem(tipe) {
  if (tipe === 'Pengujian') return { ID_Item: uid(), Tipe: tipe, Kode_Matriks: '', ID_Regulasi: '', Deskripsi: '', Lokasi_Titik: '', Qty: 1, Satuan_Qty: 'Titik', Frek: 1, Satuan_Frek: 'Kali', Harga_Satuan: 0, params: [], Catatan_Item: '' };
  if (tipe === 'Paket') return { ID_Item: uid(), Tipe: tipe, ID_Paket: '', Deskripsi: '', Deskripsi_Panjang: '', Qty: 1, Satuan_Qty: 'Paket', Frek: 1, Satuan_Frek: 'Kali', Harga_Satuan: 0, Catatan_Item: '' };
  return { ID_Item: uid(), Tipe: 'Operasional', Kode_Komponen: '', Deskripsi: '', Qty: 1, Satuan_Qty: 'Hari', Frek: 1, Satuan_Frek: 'Orang', Harga_Satuan: 0, Ditanggung: false, Catatan_Item: '' };
}
function addItem(si, tipe) { S.q.sections[si].items.push(blankItem(tipe)); markDirty(); renderStep2(); renderSummaryLocal(); }
function delItem(si, ii) { S.q.sections[si].items.splice(ii, 1); markDirty(); renderStep2(); scheduleCalc(); }
function dupItem(si, ii) { const c = JSON.parse(JSON.stringify(S.q.sections[si].items[ii])); c.ID_Item = uid(); c.Status_Approval_Item = ''; S.q.sections[si].items.splice(ii + 1, 0, c); markDirty(); renderStep2(); scheduleCalc(); }
function moveItem(si, ii, d) { const a = S.q.sections[si].items; [a[ii + d], a[ii]] = [a[ii], a[ii + d]]; markDirty(); renderStep2(); }
function addSection() { const n = S.q.sections.length; S.q.sections.push({ kode: String.fromCharCode(65 + n), judul: '', items: [] }); markDirty(); renderStep2(); }
function dupSection(si) {
  const c = JSON.parse(JSON.stringify(S.q.sections[si]));
  c.kode = String.fromCharCode(65 + S.q.sections.length); c.judul = c.judul ? c.judul + ' (periode berikutnya)' : '';
  c.items.forEach((it) => { it.ID_Item = uid(); it.Status_Approval_Item = ''; });
  S.q.sections.push(c); markDirty(); renderStep2(); scheduleCalc();
}
async function delSection(si) { if (await confirmBox('Hapus bagian', 'Hapus bagian ' + esc(S.q.sections[si].kode) + ' beserta itemnya?', 'Hapus', 'btn-danger')) { S.q.sections.splice(si, 1); markDirty(); renderStep2(); scheduleCalc(); } }
function toggleAllParams(si, ii, on) { S.q.sections[si].items[ii].params.forEach((p) => (p.dipilih = on)); markDirty(); rerenderItem(si, ii); scheduleCalc(); }
function addParamSearch(si, ii) {
  const it = S.q.sections[si].items[ii];
  const have = new Set(it.params.map((p) => p.id));
  const m = modal('Tambah parameter', `<input class="inp mb-3" id="ps-q" placeholder="Cari nama parameter / metode..."><div id="ps-list" class="max-h-[55vh] overflow-auto"></div>`, { size: 'max-w-xl', footer: '<button class="btn" data-x>Selesai</button>' });
  const draw = () => {
    const q = $('#ps-q', m.el).value.toLowerCase();
    const list = S.master.parameter.filter((p) => p.Aktif !== 'N' && !have.has(p.ID_Parameter) && (!q || (p.Nama_Parameter + ' ' + p.Metode_Analisis).toLowerCase().includes(q))).slice(0, 80);
    $('#ps-list', m.el).innerHTML = list.map((p) => `<div class="flex items-center gap-2 py-1.5 border-b border-slate-100 dark:border-slate-800 text-sm"><div class="flex-1">${esc(p.Nama_Parameter)} <span class="text-[11px] text-slate-500">${esc(p.Satuan)} · ${esc(p.Metode_Analisis)}</span></div><button class="btn text-xs" data-add="${esc(p.ID_Parameter)}">Tambah</button></div>`).join('') || '<p class="text-sm text-slate-500">Tidak ditemukan. Gunakan "Usulkan parameter baru".</p>';
    $$('[data-add]', m.el).forEach((b) => (b.onclick = () => { it.params.push({ id: b.dataset.add, dipilih: true }); have.add(b.dataset.add); b.closest('div').remove(); markDirty(); rerenderItem(si, ii); scheduleCalc(); }));
  };
  $('#ps-q', m.el).oninput = draw; draw();
}
async function proposeParam(si, ii) {
  const it = S.q.sections[si].items[ii];
  const reg = S.idx.reg[it.ID_Regulasi];
  const r = await promptBox('Usulkan parameter baru', [
    { id: 'Nama_Parameter', label: 'Nama parameter', required: true }, { id: 'Satuan', label: 'Satuan' }, { id: 'Metode', label: 'Metode (jika tahu)' },
    { id: 'Alasan', label: 'Alasan / permintaan klien', type: 'textarea', hint: 'Parameter bisa langsung dipakai di draft, tetapi penawaran tidak bisa dikirim sebelum diverifikasi Manajer Teknis.' }
  ], 'Kirim usulan');
  if (!r) return;
  try {
    r.Regulasi_Terkait = reg ? reg.Nama_Sheet_LHU : '';
    const res = await call('master.proposeParam', r);
    await reloadMaster();
    it.params.push({ id: res.ID_Parameter, dipilih: true });
    markDirty(); rerenderItem(si, ii); scheduleCalc();
    toast('Usulan terkirim ke Manajer Teknis.');
  } catch (e) { fail(e); }
}

/* ---------- Langkah 3: ketentuan ---------- */
function renderStep3() {
  const q = S.q, v = q.variabel || (q.variabel = {});
  const vf = (k, label, ph = '') => `<div><label class="lbl">${label}</label><input class="inp inp-sm" data-v="${k}" value="${esc(v[k])}" placeholder="${ph}"></div>`;
  $('#ed-body').innerHTML = `<div class="card p-4 mb-4"><h3 class="font-semibold text-sm mb-3">Isian variabel ketentuan</h3>
    <div class="grid sm:grid-cols-3 gap-3">${vf('masa_berlaku', 'Masa berlaku (hari) {masa_berlaku}')}${vf('periode_sampling', 'Periode sampling {periode_sampling}', 'Desember 2026')}${vf('lama_analisa', 'Lama analisa (hari kerja) {lama_analisa}')}
    ${vf('hp_sales', 'No. HP sales {hp_sales}', '08xx')}${vf('lampiran', 'Lamp (di kop surat)', '-')}<div><label class="lbl">Status PPN</label><select class="inp inp-sm" data-h="Status_PPN">${['Belum Termasuk', 'Sudah Termasuk', 'Non PPN'].map((s) => `<option ${q.Status_PPN === s ? 'selected' : ''}>${s}</option>`).join('')}</select></div></div>
    <div class="mt-3"><label class="lbl">Termin pembayaran {termin}</label><textarea class="inp inp-sm" rows="2" data-v="termin">${esc(v.termin)}</textarea></div></div>
    <div class="card p-4"><div class="flex items-center justify-between mb-2"><h3 class="font-semibold text-sm">Ketentuan (urut sesuai cetakan)</h3><div class="flex gap-2"><button class="btn text-xs edit-only" onclick="resetKetentuan()">↺ Ambil default kategori</button><button class="btn text-xs edit-only" onclick="addKetentuan()">+ Tambah</button></div></div>
    <div id="ket-list" class="space-y-2">${(q.ketentuan || []).map((k, i) => `<div class="flex gap-2 items-start"><span class="text-xs font-bold mt-2 w-5">${i + 1}.</span><textarea class="inp inp-sm flex-1" rows="2" data-k="${i}">${esc(k)}</textarea>
      <div class="flex flex-col gap-1">${i > 0 ? `<button class="btn-ghost text-xs edit-only" onclick="moveKet(${i},-1)">↑</button>` : ''}<button class="btn-ghost text-xs text-red-600 edit-only" onclick="delKet(${i})">✕</button></div></div>`).join('')}</div>
    <p class="text-[11px] text-slate-500 mt-2">Variabel seperti {rekening} dan {kontak_marketing} diisi otomatis dari Pengaturan saat PDF dibuat.</p></div>
    <div class="flex justify-end gap-2 mt-3"><button class="btn" onclick="S.step=2;renderEditor()">← Kembali</button><button class="btn-primary" onclick="S.step=4;renderEditor()">Lanjut: Ringkasan →</button></div>`;
  $('#ed-body').oninput = $('#ed-body').onchange = (e) => {
    const t = e.target;
    if (t.dataset.v) S.q.variabel[t.dataset.v] = t.value;
    else if (t.dataset.k !== undefined) S.q.ketentuan[t.dataset.k] = t.value;
    else return;
    markDirty();
  };
}
function resetKetentuan() { S.q.ketentuan = defaultKetentuan(S.q.Kategori_CRM); markDirty(); renderStep3(); }
function addKetentuan() { S.q.ketentuan.push(''); markDirty(); renderStep3(); }
function delKet(i) { S.q.ketentuan.splice(i, 1); markDirty(); renderStep3(); }
function moveKet(i, d) { const a = S.q.ketentuan; [a[i + d], a[i]] = [a[i], a[i + d]]; markDirty(); renderStep3(); }

/* ---------- Langkah 4: ringkasan & RAB ---------- */
function renderStep4() {
  const q = S.q, c = S.calc, t = c ? c.totals : null;
  const rabRow = (r, i, kind) => `<tr><td>${esc(r.Uraian)}</td><td class="num">${r.Vol === '' ? '' : esc(r.Vol)} ${esc(r.Stn)}</td><td class="num">${r.Qty === '' ? '' : esc(r.Qty)} ${esc(r.Stn2)}</td><td class="num">${r.Harga_Satuan === '' ? (r.Persen !== '' && r.Persen !== undefined ? r.Persen + '%' : '') : nf(r.Harga_Satuan)}</td><td class="num">${nf(r.Jumlah)}</td></tr>`;
  const biEdit = (q.biayaInternal || []).map((b, i) => `<tr><td><input class="grid-inp" data-b="${i}" data-bf="Uraian" value="${esc(b.Uraian)}" list="komp-list"></td><td><input class="grid-inp num" data-b="${i}" data-bf="Vol" value="${esc(b.Vol)}"></td><td><input class="grid-inp" data-b="${i}" data-bf="Stn" value="${esc(b.Stn)}"></td><td><input class="grid-inp num" data-b="${i}" data-bf="Qty" value="${esc(b.Qty)}"></td><td><input class="grid-inp" data-b="${i}" data-bf="Stn2" value="${esc(b.Stn2)}"></td><td><input class="grid-inp num" data-b="${i}" data-bf="Harga_Satuan" value="${nf(b.Harga_Satuan)}"></td><td class="num">${nf(pnum(b.Vol) * (pnum(b.Qty) || 1) * pnum(b.Harga_Satuan))}</td><td><button class="btn-ghost text-red-600 edit-only" onclick="S.q.biayaInternal.splice(${i},1);markDirty();scheduleCalc(0);renderStep4()">✕</button></td></tr>`).join('');
  const lainEdit = (q.lain || []).map((l, i) => `<tr><td><input class="grid-inp" data-l="${i}" data-lf="Uraian" value="${esc(l.Uraian)}"></td><td><select class="grid-inp" data-l="${i}" data-lf="Tipe"><option ${l.Tipe === 'Nominal' ? 'selected' : ''}>Nominal</option><option ${l.Tipe === 'Persen' ? 'selected' : ''}>Persen</option></select></td><td><input class="grid-inp num" data-l="${i}" data-lf="Nilai" value="${l.Tipe === 'Persen' ? esc(l.Nilai) : nf(l.Nilai)}"></td><td><button class="btn-ghost text-red-600 edit-only" onclick="S.q.lain.splice(${i},1);markDirty();scheduleCalc(0);renderStep4()">✕</button></td></tr>`).join('');
  $('#ed-body').innerHTML = `
  <div class="card p-4 mb-4"><h3 class="font-semibold text-sm mb-3">Diskon</h3><div class="grid grid-cols-2 gap-3">
    <div><label class="lbl">Diskon (%)</label><input class="inp" data-h="Diskon_Persen" type="number" step="any" value="${esc(q.Diskon_Persen || 0)}"></div>
    <div><label class="lbl">atau Diskon nominal (Rp)</label><input class="inp num" data-h="Diskon_Nominal" value="${nf(q.Diskon_Nominal || 0)}"></div></div>
    <p class="text-[11px] text-slate-500 mt-1">Jika diskon nominal diisi, diskon persen diabaikan.</p></div>
  <div class="card p-4 mb-4"><h3 class="font-semibold text-sm mb-1">Rencana Anggaran Biaya (RAB)</h3>
    <p class="text-[11px] text-slate-500 mb-3">Material (biaya analisa) dan biaya operasional yang dijual dihitung otomatis dari item. Tambahkan biaya operasional internal yang tidak ditagihkan ke klien (perdiem, bensin, tol, dll.).</p>
    <div class="grid sm:grid-cols-3 gap-3 mb-3"><div><label class="lbl">Lokasi pekerjaan</label><input class="inp inp-sm" data-h="Lokasi_Pekerjaan" value="${esc(q.Lokasi_Pekerjaan)}"></div><div><label class="lbl">Mulai</label><input type="date" class="inp inp-sm" data-h="Mulai" value="${esc(q.Mulai)}"></div><div><label class="lbl">Selesai</label><input type="date" class="inp inp-sm" data-h="Selesai" value="${esc(q.Selesai)}"></div></div>
    ${S.perms.seeHpp && c && c.rab.material ? `<div class="text-xs font-semibold mt-2 mb-1">I. Material / Biaya Analisa</div><div class="tbl-wrap !max-h-60 border border-slate-200 dark:border-slate-700"><table class="tbl"><tr><th>Uraian</th><th>Vol</th><th>Qty</th><th>HPP Satuan</th><th>Jumlah</th></tr>${c.rab.material.map(rabRow).join('') || '<tr><td colspan="5" class="text-slate-500">-</td></tr>'}</table></div>
      <div class="text-xs font-semibold mt-3 mb-1">II. Operasional (otomatis dari item)</div><div class="tbl-wrap !max-h-48 border border-slate-200 dark:border-slate-700"><table class="tbl"><tr><th>Uraian</th><th>Vol</th><th>Qty</th><th>Tarif</th><th>Jumlah</th></tr>${c.rab.operasional.filter((r) => r.Sumber !== 'Manual').map(rabRow).join('') || '<tr><td colspan="5" class="text-slate-500">-</td></tr>'}</table></div>` : ''}
    <div class="text-xs font-semibold mt-3 mb-1">Biaya operasional internal (tidak ditagihkan)</div>
    <datalist id="komp-list">${S.master.komponen.filter((k) => k.Kelompok === 'Operasional').map((k) => `<option value="${esc(k.Nama)}">`).join('')}</datalist>
    <div class="tbl-wrap border border-slate-200 dark:border-slate-700"><table class="tbl"><tr><th>Uraian</th><th>Vol</th><th>Stn</th><th>Qty</th><th>Stn</th><th>Harga Satuan</th><th>Jumlah</th><th></th></tr>${biEdit || '<tr><td colspan="8" class="text-slate-500 text-xs">Belum ada.</td></tr>'}</table></div>
    <button class="btn text-xs mt-2 edit-only" onclick="addBiaya()">+ Tambah biaya internal</button>
    ${S.perms.seeHpp ? `<div class="text-xs font-semibold mt-4 mb-1">III. Lain-lain (fee) — persen dihitung dari Penerimaan Bersih</div><div class="tbl-wrap border border-slate-200 dark:border-slate-700"><table class="tbl"><tr><th>Uraian</th><th>Tipe</th><th>Nilai</th><th></th></tr>${lainEdit}</table></div><button class="btn text-xs mt-2 edit-only" onclick="S.q.lain.push({Uraian:'',Tipe:'Nominal',Nilai:0});renderStep4()">+ Tambah</button>` : ''}
  </div>
  ${(S.qMeta.approvals || []).length ? `<div class="card p-4 mb-4"><h3 class="font-semibold text-sm mb-2">Riwayat approval</h3>${S.qMeta.approvals.map((a) => `<div class="text-xs border-b border-slate-100 dark:border-slate-800 py-2">${statusBadge(a.Status)} <b>Tingkat ${a.Tingkat}</b> · margin ${a.Margin_Diminta}% · ${esc(a.Kategori_Alasan)}: ${esc(a.Alasan_Detail)}<br><span class="text-slate-500">${esc(a.Tanggal_Ajukan)} · ${esc(a.Approver || '')} ${a.Catatan_Approver ? '· "' + esc(a.Catatan_Approver) + '"' : ''}</span></div>`).join('')}</div>` : ''}
  <div class="flex justify-start"><button class="btn" onclick="S.step=3;renderEditor()">← Kembali</button></div>`;
  $('#ed-body').oninput = $('#ed-body').onchange = (e) => {
    const t2 = e.target;
    if (t2.dataset.b !== undefined) { const b = S.q.biayaInternal[t2.dataset.b]; b[t2.dataset.bf] = ['Vol', 'Qty', 'Harga_Satuan'].includes(t2.dataset.bf) ? pnum(t2.value) : t2.value; if (t2.dataset.bf === 'Uraian') { const k = S.master.komponen.find((x) => x.Nama === t2.value); if (k && e.type === 'change') { Object.assign(b, { Stn: k.Satuan_1, Stn2: k.Satuan_2, Harga_Satuan: Number(k.Tarif_HPP) || b.Harga_Satuan || 0 }); renderStep4(); } } }
    else if (t2.dataset.l !== undefined) { const l = S.q.lain[t2.dataset.l]; l[t2.dataset.lf] = t2.dataset.lf === 'Nilai' ? (l.Tipe === 'Persen' ? Number(String(t2.value).replace(',', '.')) || 0 : pnum(t2.value)) : t2.value; }
    else return;
    markDirty(); scheduleCalc();
  };
}
function addBiaya() { S.q.biayaInternal = S.q.biayaInternal || []; S.q.biayaInternal.push({ Uraian: '', Vol: 1, Stn: '', Qty: 1, Stn2: '', Harga_Satuan: 0 }); markDirty(); renderStep4(); }

/* header fields (data-h) di semua langkah */
document.addEventListener('change', (e) => {
  const t = e.target;
  if (!t.dataset || t.dataset.h === undefined || !S.q || S.view !== 'editor') return;
  const f = t.dataset.h;
  let v = t.value;
  if (f === 'Diskon_Nominal') { v = pnum(v); t.value = nf(v); }
  if (f === 'Diskon_Persen') v = Number(v) || 0;
  S.q[f] = v;
  if (f === 'Kategori_CRM') {
    if (!S.q.ID_Draft || confirm('Ganti perihal, paragraf pembuka, dan ketentuan sesuai kategori baru?')) {
      S.q.Perihal = PERIHAL[v] || S.q.Perihal; S.q.Paragraf_Pembuka = PEMBUKA[v] || PEMBUKA['01']; S.q.ketentuan = defaultKetentuan(v);
      renderStep1();
    }
  }
  markDirty();
  if (['Diskon_Persen', 'Diskon_Nominal', 'Status_PPN'].includes(f)) scheduleCalc(0);
});
document.addEventListener('input', (e) => {
  const t = e.target;
  if (!t.dataset || t.dataset.h === undefined || !S.q || S.view !== 'editor' || t.tagName === 'SELECT') return;
  if (['Diskon_Persen', 'Diskon_Nominal'].includes(t.dataset.h)) return;
  S.q[t.dataset.h] = t.value; markDirty();
});

/* ---------- kalkulasi (server, debounce) ---------- */
let _calcT, _calcSeq = 0;
/** Hitung lokal (logika-hitung.js = salinan persis calcQuote_ server). Peran ber-HPP: 0 panggilan server.
 *  Sales (tanpa HPP): total tampil seketika, margin/batas bawah dari server (debounce). */
function hitungLokal() {
  if (!window.calcQuote_ || !S.q) return null;
  try {
    const cfg = { MARGIN_MIN: S.settings.MARGIN_MIN, MARGIN_TIER2: S.settings.MARGIN_TIER2, MARGIN_TARGET: S.settings.MARGIN_TARGET || 50, PPN_PERSEN: S.settings.PPN_PERSEN, PPH_PERSEN: S.settings.PPH_PERSEN, FEE_DEFAULT_PERSEN: S.settings.FEE_DEFAULT_PERSEN || 0 };
    return calcQuote_(JSON.parse(JSON.stringify(S.q)), S.master, cfg);
  } catch (e) { return null; }
}
function scheduleCalc(ms = 700) {
  clearTimeout(_calcT);
  const lok = hitungLokal();
  if (lok && S.perms.seeHpp) {                       // instan, tanpa server
    _calcSeq++; S.calc = lok; renderSummary(); applyCalcToItems();
    if (S.step === 4 && !document.activeElement.closest('#ed-body')) renderStep4();
    return;
  }
  if (lok && S.calc) {                               // Sales: perbarui total seketika, margin menyusul
    const t = S.calc.totals, l = lok.totals;
    ['Subtotal', 'Diskon', 'DPP', 'PPN', 'Total', 'PPh', 'Penerimaan_Bersih'].forEach((k) => { if (l[k] !== undefined) t[k] = l[k]; });
    renderSummary();
  }
  _calcT = setTimeout(async () => {
    const seq = ++_calcSeq;
    const box = $('#sum-calc-state'); if (box) box.innerHTML = '<span class="spinner !w-3 !h-3"></span> menghitung…';
    try {
      const c = await call('quote.calc', { quote: S.q }, { silent: true });
      if (seq !== _calcSeq) return;
      S.calc = c; renderSummary(); applyCalcToItems();
      if (S.step === 4 && !document.activeElement.closest('#ed-body')) renderStep4();
    } catch (e) { if (box) box.textContent = ''; }
  }, S.perms.seeHpp ? ms : Math.min(ms, 450));
}
function applyCalcToItems() {
  if (!S.calc) return;
  S.calc.sections.forEach((s, si) => s.items.forEach((it, ii) => {
    const chip = $(`#chip-${si}-${ii}`), card = $(`#card-${si}-${ii}`);
    if (!chip) return;
    const parts = [];
    if (it.Harga_Batas_Bawah) parts.push(`Batas bawah <b>${nf(it.Harga_Batas_Bawah)}</b>`);
    if (it.Harga_Rekomendasi) parts.push(`Rekomendasi <b>${nf(it.Harga_Rekomendasi)}</b> <a class="text-brand-600 cursor-pointer edit-only" onclick="useRec(${si},${ii},${it.Harga_Rekomendasi})">pakai</a>`);
    if (it.Margin_Item_Persen !== '' && it.Margin_Item_Persen !== undefined) parts.push(`Margin item ${mBadge(it.Margin_Item_Persen)}`);
    if (S.perms.seeHpp && it.HPP_Satuan !== undefined) parts.push(`HPP ${it.HPP_Satuan ? nf(it.HPP_Satuan) : '<span class="text-red-500">belum diisi</span>'}`);
    chip.innerHTML = parts.join('<span class="text-slate-300">|</span>');
    if (card) card.classList.toggle('below', !!it.Di_Bawah_Batas);
  }));
}
function useRec(si, ii, v) { S.q.sections[si].items[ii].Harga_Satuan = v; markDirty(); rerenderItem(si, ii); renderSummaryLocal(); scheduleCalc(0); }

function localSubtotal() { let s = 0; S.q.sections.forEach((sec) => sec.items.forEach((it) => { if (!it.Ditanggung) s += pnum(it.Qty) * pnum(it.Frek) * pnum(it.Harga_Satuan); })); return s; }
function renderSummaryLocal() { const el = $('#sum-sub'); if (el) el.textContent = rp(localSubtotal()); }
function renderSummary() {
  const el = $('#sum-panel'); if (!el) return;
  const c = S.calc, t = c ? c.totals : null;
  const tierTxt = !t ? '' : t.Tier === 0 ? `<div class="text-xs m-green">✓ Margin memenuhi batas ${S.settings.MARGIN_MIN}%. Tidak perlu approval.</div>` : t.Tier === 1 ? `<div class="text-xs m-yellow">⚠ Perlu approval tingkat 1 (SPV / Kepala Cabang).</div>` : `<div class="text-xs m-red">⛔ Perlu approval tingkat 2 (Manajer Sales / Direktur).</div>`;
  const kosong = !t || !(+t.Subtotal);
  el.innerHTML = `<button type="button" class="sum-head w-full flex items-center gap-2 text-left" onclick="$('#sum-panel').classList.toggle('buka')"><h3 class="font-semibold text-sm">Ringkasan</h3><span id="sum-calc-state" class="text-[11px] text-slate-500"></span><span class="ml-auto xl:hidden text-sm font-semibold ${kosong ? 'text-slate-400' : 'm-' + { g: 'green', y: 'yellow', r: 'red', n: '' }[mClass(t.Margin)]}">${kosong ? 'belum ada item' : Number(t.Margin).toFixed(1) + '% · ' + rp(t.Total)}</span><span class="sum-caret xl:hidden text-slate-400">▴</span></button>
    <div class="mt-3 text-center">${t ? `<div class="text-[11px] text-slate-500">Margin (Laba ÷ Penerimaan Bersih)</div><div class="text-3xl font-bold ${kosong ? 'text-slate-300' : 'm-' + { g: 'green', y: 'yellow', r: 'red', n: '' }[mClass(t.Margin)]}">${kosong ? '—' : Number(t.Margin).toFixed(2) + '%'}</div>` : '<div class="skeleton h-10"></div>'}</div>
    <div class="mt-2">${kosong ? '<div class="text-xs text-slate-500">Tambahkan item pengujian untuk melihat margin.</div>' : tierTxt}</div>
    <table class="w-full text-sm mt-3"><tbody>
      <tr><td class="py-0.5 text-slate-500">Subtotal</td><td class="num" id="sum-sub">${rp(t ? t.Subtotal : localSubtotal())}</td></tr>
      ${t && t.Diskon ? `<tr><td class="text-slate-500">Diskon</td><td class="num">(${rp(t.Diskon)})</td></tr>` : ''}
      ${t ? `<tr><td class="text-slate-500">DPP</td><td class="num font-semibold">${rp(t.DPP)}</td></tr><tr><td class="text-slate-500">PPN</td><td class="num">${rp(t.PPN)}</td></tr>
      <tr><td class="font-semibold">Total</td><td class="num font-bold">${rp(t.Total)}</td></tr>
      <tr><td colspan="2"><hr class="my-2 border-slate-200 dark:border-slate-700"></td></tr>
      <tr><td class="text-slate-500">PPh ${t.PPh_Persen}%</td><td class="num">(${rp(t.PPh)})</td></tr>
      <tr><td class="text-slate-500">Penerimaan bersih</td><td class="num">${rp(t.Penerimaan_Bersih)}</td></tr>
      ${t.Material !== undefined ? `<tr><td class="text-slate-500">Material (HPP)</td><td class="num">${rp(t.Material)}</td></tr>` : ''}
      <tr><td class="text-slate-500">Operasional</td><td class="num">${rp(t.Operasional)}</td></tr>
      ${t.Lain_Lain !== undefined ? `<tr><td class="text-slate-500">Lain-lain</td><td class="num">${rp(t.Lain_Lain)}</td></tr><tr><td class="font-semibold">Laba</td><td class="num font-semibold">${rp(t.Laba)}</td></tr>` : ''}` : ''}
    </tbody></table>
    ${c && c.warnings.length ? `<div class="mt-3 space-y-1">${c.warnings.map((w) => `<div class="text-[11px] p-2 rounded-lg bg-amber-50 dark:bg-amber-900/20 text-amber-800 dark:text-amber-200">⚠ ${esc(w)}</div>`).join('')}</div>` : ''}`;
}

/* ---------- aksi ---------- */
function markDirty() { S.dirty = true; const s = $('#ed-savestate'); if (s) s.textContent = '● Perubahan belum disimpan'; }
function renderActions() {
  const q = S.q, m = S.qMeta, t = S.calc ? S.calc.totals : null;
  const b = [];
  if (m.canEdit) b.push('<button class="btn-primary" onclick="saveQuote()">💾 Simpan</button>');
  if (m.canEdit && q.ID_Draft && ['Draft'].includes(q.Status) && t && t.Tier > 0) b.push('<button class="btn-warn" onclick="askApproval()">📝 Ajukan Approval</button>');
  if (m.canEdit && q.ID_Draft && ['Draft', 'Disetujui'].includes(q.Status)) b.push('<button class="btn" onclick="markSent()">📤 Tandai Terkirim</button>');
  if (q.ID_Draft && q.Status === 'Terkirim') b.push('<button class="btn-success" onclick="markDeal()">🎉 Deal</button>');
  if (q.ID_Draft && ['Terkirim', 'Draft', 'Disetujui'].includes(q.Status)) b.push('<button class="btn text-red-600" onclick="markLost()">Lost</button>');
  if (q.ID_Draft && m.locked && !['Digantikan', 'Deal'].includes(q.Status)) b.push('<button class="btn" onclick="reviseQuote()">✏️ Buat Revisi</button>');
  if (q.ID_Draft && q.Status === 'Deal') b.push('<button class="btn" onclick="realisasi()">🔁 Hitung Ulang Realisasi (BAS)</button>');
  if (q.ID_Draft && S.perms.canQuote) b.push('<button class="btn" onclick="dupQuote()">⧉ Duplikat</button>');
  if (q.ID_Draft) {
    b.push('<span class="flex-1"></span>');
    b.push(`<button class="btn" onclick="makePdf('penawaran')">📄 PDF Penawaran</button>`);
    b.push(`<button class="btn" onclick="makePdf('scope')">🧪 QL Tanpa Nominal</button>`);
    if (S.perms.seeHpp) b.push(`<button class="btn" onclick="makePdf('rab')">📑 PDF RAB</button>`);
  }
  if (S.perms.seeHpp && S.calc) b.push(`<button class="btn" onclick="exportRab()">⬇ RAB Excel</button>`);
  $('#ed-actions').innerHTML = b.join('');
}
async function saveQuote(silent) {
  try {
    const res = await call('quote.save', { quote: S.q }, { silent: !!silent, sesudah: VIEW_MUAT.riwayat().concat(VIEW_MUAT.dashboard()) });
    const fresh = !S.q.ID_Draft;
    S.q.ID_Draft = res.ID_Draft; S.q.Status = res.Status; S.q.Catatan_Status = res.Catatan_Status; S.calc = res.calc; S.dirty = false;
    if (!silent) toast('Tersimpan: ' + res.ID_Draft);
    if (fresh || !silent) { const r = res.full || await call('quote.get', { id: res.ID_Draft }, { silent: true, paksa: true }); S.q = r.quote; S.q.variabel = S.q.variabel || {}; S.qMeta = { canEdit: r.canEdit, locked: r.locked, approvals: r.approvals, header: r.header }; S.calc = r.calc; renderEditor(); }
    else { const s = $('#ed-savestate'); if (s) s.textContent = '✓ Tersimpan otomatis ' + new Date().toLocaleTimeString('id-ID').slice(0, 5); }
    return true;
  } catch (e) { if (!silent) fail(e); return false; }
}
setInterval(() => { if (S.view === 'editor' && S.dirty && S.q && S.q.ID_Draft && S.q.Status === 'Draft' && S.qMeta.canEdit) saveQuote(true); }, 30000);
async function ensureSaved() { if (S.dirty || !S.q.ID_Draft) return saveQuote(); return true; }
async function askApproval() {
  if (!(await ensureSaved())) return;
  const t = S.calc.totals;
  const r = await promptBox(`Ajukan approval (margin ${t.Margin}%, tingkat ${t.Tier})`, [
    { id: 'kategori', label: 'Kategori alasan', type: 'select', options: ALASAN, value: ALASAN[0], required: true },
    { id: 'alasan', label: 'Alasan detail', type: 'textarea', required: true, min: 20, placeholder: 'Jelaskan kondisi negosiasi, harga kompetitor, potensi repeat order, dll.' },
    { id: 'file', label: 'Lampiran (opsional)', type: 'file', accept: 'image/*,application/pdf' }
  ], 'Ajukan');
  if (!r) return;
  try { await call('quote.submitApproval', { id: S.q.ID_Draft, kategori: r.kategori, alasan: r.alasan, file: r.file }); toast('Approval diajukan.'); openEditor(S.q.ID_Draft); }
  catch (e) { fail(e); }
}
async function markSent() {
  if (!(await ensureSaved())) return;
  const r = await promptBox('Tandai Terkirim', [{ id: 'ql', label: 'Nomor QL dari CRM', value: S.q.Nomor_QL, required: true, placeholder: 'QL.01.PST.0007.XII.2026', hint: 'Ambil nomor di menu Penawaran (QL) CRM, lalu tempel di sini.' }], 'Tandai Terkirim');
  if (!r) return;
  try { await call('quote.setStatus', { id: S.q.ID_Draft, status: 'Terkirim', Nomor_QL: r.ql }); toast('Ditandai Terkirim.'); openEditor(S.q.ID_Draft); }
  catch (e) { fail(e); }
}
async function markDeal() {
  if (!(await confirmBox('Tandai Deal', 'Aplikasi akan menerbitkan PDF Penawaran dan QL Tanpa Nominal untuk diunggah ke CRM. Lanjutkan?', 'Ya, Deal', 'btn-success'))) return;
  try { const r = await call('quote.setStatus', { id: S.q.ID_Draft, status: 'Deal' }); showCrmCard(r.crm); openEditor(S.q.ID_Draft); }
  catch (e) { fail(e); }
}
function showCrmCard(c) {
  const row = (k, v) => `<tr><td class="text-slate-500 pr-3 py-1">${k}</td><td class="font-medium">${esc(v)}</td><td><button class="btn-ghost text-xs" onclick="navigator.clipboard.writeText('${esc(String(v)).replace(/'/g, "\\'")}');toast('Disalin','info',1200)">Salin</button></td></tr>`;
  modal('🎉 Salin ke CRM', `<p class="text-sm mb-3">Unggah kedua berkas berikut di modal <b>Deal</b> CRM (Slot 0 dan Slot 3), lalu salin nilainya.</p>
    <table class="text-sm w-full">${row('Nomor QL', c.Nomor_QL)}${row('Kategori', c.Kategori_CRM + ' - ' + (KATEGORI[c.Kategori_CRM] || ''))}${row('Kode cabang', c.Kode_Cabang)}${row('Nilai DPP', c.Nilai_DPP)}${row('Status PPN', c.Status_PPN + ' 11%')}${row('Nilai total', c.Nilai_Total)}</table>
    <div class="grid sm:grid-cols-2 gap-2 mt-4"><a class="btn text-center" href="${c.Link_PDF}" target="_blank" rel="noopener">📄 Slot 0: PDF Penawaran</a><a class="btn text-center" href="${c.Link_QL_Tanpa_Nominal}" target="_blank" rel="noopener">🧪 Slot 3: QL Tanpa Nominal</a></div>`, { size: 'max-w-lg', footer: '<button class="btn-primary" data-x>Selesai</button>' });
}
async function markLost() {
  const r = await promptBox('Tandai Lost', [{ id: 'alasan', label: 'Alasan', type: 'select', options: LOST, value: LOST[0] }, { id: 'ket', label: 'Keterangan', type: 'textarea' }], 'Simpan');
  if (!r) return;
  try { await call('quote.setStatus', { id: S.q.ID_Draft, status: 'Lost', alasan: r.alasan + (r.ket ? ': ' + r.ket : '') }); toast('Ditandai Lost.', 'info'); openEditor(S.q.ID_Draft); }
  catch (e) { fail(e); }
}
async function reviseQuote() {
  if (!(await confirmBox('Buat revisi', 'Penawaran ini akan berstatus Digantikan dan revisi baru dibuat sebagai Draft. Lanjutkan?'))) return;
  try { const r = await call('quote.revise', { id: S.q.ID_Draft }); toast('Revisi dibuat: ' + r.ID_Draft); openEditor(r.ID_Draft); } catch (e) { fail(e); }
}
async function dupQuote() {
  try { const r = await call('quote.duplicate', { id: S.q.ID_Draft }); toast('Duplikat dibuat: ' + r.ID_Draft); openEditor(r.ID_Draft); } catch (e) { fail(e); }
}
async function makePdf(jenis) {
  if (S.qMeta.canEdit && !(await ensureSaved())) return;
  try { const r = await call('quote.pdf', { id: S.q.ID_Draft, jenis }); pdfPreview(r.fileName, r.base64, r.url); } catch (e) { fail(e); }
}
function exportRab() {
  const c = S.calc, t = c.totals, rows = [];
  const push = (k, r) => rows.push({ Kelompok: k, Uraian: r.Uraian, Vol: r.Vol, Stn: r.Stn, Qty: r.Qty, Stn2: r.Stn2, Harga_Satuan: r.Harga_Satuan, Jumlah: r.Jumlah });
  (c.rab.material || []).forEach((r) => push('I Material', r)); (c.rab.operasional || []).forEach((r) => push('II Operasional', r)); (c.rab.lain || []).forEach((r) => push('III Lain-lain', r));
  rows.push({}, { Uraian: 'Nilai Invoice', Jumlah: t.Total }, { Uraian: 'DPP', Jumlah: t.DPP }, { Uraian: 'PPh', Jumlah: t.PPh }, { Uraian: 'Penerimaan Bersih', Jumlah: t.Penerimaan_Bersih }, { Uraian: 'Total Pengeluaran', Jumlah: t.Pengeluaran }, { Uraian: 'Laba', Jumlah: t.Laba }, { Uraian: 'Margin %', Jumlah: t.Margin });
  exportXlsx(rows, 'RAB - ' + (S.q.Nomor_QL || S.q.ID_Draft || 'draft'), 'RAB');
}

async function realisasi() {
  const items = [];
  S.q.sections.forEach((s) => s.items.forEach((it) => { if (it.Tipe !== 'Operasional') items.push({ s, it }); }));
  const m = modal('Hitung ulang realisasi (titik BAS)', `<p class="text-xs text-slate-500 mb-3">Isi jumlah titik aktual sesuai BAS lapangan. Hasilnya untuk disalin ke fitur <b>Sesuaikan Titik (BAS)</b> di CRM.</p>
    <table class="tbl"><tr><th>Item</th><th class="num">Qty awal</th><th class="num">Qty realisasi</th></tr>${items.map(({ s, it }) => `<tr><td>${esc(s.kode)}. ${esc(it.Deskripsi)}</td><td class="num">${esc(it.Qty)}</td><td><input class="grid-inp num" data-rq="${esc(it.ID_Item)}" value="${esc(it.Qty)}"></td></tr>`).join('')}</table><div id="rq-res" class="mt-3"></div>`,
    { size: 'max-w-2xl', footer: '<button class="btn" id="rq-calc">Hitung</button><button class="btn-primary" id="rq-save">Simpan sebagai RAB Realisasi</button><button class="btn" data-x>Tutup</button>' });
  const run = async (simpan) => {
    const qty = {}; $$('[data-rq]', m.el).forEach((i) => (qty[i.dataset.rq] = pnum(i.value)));
    try {
      const r = await call('quote.realisasi', { id: S.q.ID_Draft, qty, simpan });
      $('#rq-res', m.el).innerHTML = `<table class="text-sm w-full"><tr><td></td><td class="num font-semibold">Awal</td><td class="num font-semibold">Realisasi</td></tr>
        <tr><td>DPP</td><td class="num line-through text-slate-400">${rp(r.awal.DPP)}</td><td class="num font-bold">${rp(r.realisasi.DPP)}</td></tr><tr><td>Total (${esc(r.Status_PPN)})</td><td class="num">${rp(r.awal.Total)}</td><td class="num">${rp(r.realisasi.Total)}</td></tr>
        <tr><td>Margin</td><td class="num">${mBadge(r.awal.Margin)}</td><td class="num">${mBadge(r.realisasi.Margin)}</td></tr></table><p class="text-xs mt-2">Selisih DPP: <b>${rp(r.selisihDPP)}</b>${simpan ? ' · RAB Realisasi tersimpan.' : ''}</p>`;
      if (simpan) toast('RAB Realisasi tersimpan.');
    } catch (e) { fail(e); }
  };
  $('#rq-calc', m.el).onclick = () => run(false);
  $('#rq-save', m.el).onclick = () => run(true);
}

/* =========================================================================
 * RIWAYAT PENAWARAN
 * ======================================================================= */
function quoteTable(list, compact) {
  if (!list.length) return '<p class="text-sm text-slate-500 p-3">Belum ada data.</p>';
  return `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Tanggal</th><th>No. QL / Draft</th><th>Pelanggan</th>${compact ? '' : '<th>Kategori</th><th>Sales</th>'}<th class="num">DPP</th><th>Margin</th><th>Status</th>${compact ? '' : '<th></th>'}</tr></thead><tbody>
    ${list.map((r) => `<tr class="cursor-pointer" data-open="${esc(r.ID_Draft)}"><td class="whitespace-nowrap">${esc(r.Tanggal)}</td>
      <td><div class="font-medium">${esc(r.Nomor_QL || '—')}</div><div class="text-[11px] text-slate-500">${esc(r.ID_Draft)}${r.Revisi_Ke ? ' · R' + r.Revisi_Ke : ''}</div></td>
      <td><div>${esc(r.Nama_Pelanggan)}</div>${r.Nama_Konsultan ? `<div class="text-[11px] text-slate-500">🤝 ${esc(r.Nama_Konsultan)}</div>` : ''}</td>
      ${compact ? '' : `<td>${esc(KATEGORI[r.Kategori_CRM] || r.Kategori_CRM)}</td><td><div>${esc(r.Sales_Nama)}</div><div class="text-[11px] text-slate-500">${esc(r.Kode_Cabang)}</div></td>`}
      <td class="num">${nf(r.DPP)}</td><td>${mBadge(r.Margin_Persen)}${r.HPP_Kosong === 'Y' ? ' <span title="Ada HPP kosong" class="text-amber-500">⚠</span>' : ''}</td><td>${statusBadge(r.Status)}</td>
      ${compact ? '' : `<td class="whitespace-nowrap no-print"><button class="btn-ghost text-xs" data-dup="${esc(r.ID_Draft)}" title="Duplikat">⧉</button></td>`}</tr>`).join('')}</tbody></table></div>`;
}
function bindQuoteTable(root) {
  $$('[data-open]', root).forEach((tr) => (tr.onclick = (e) => { if (e.target.closest('[data-dup]')) return; openEditor(tr.dataset.open); }));
  $$('[data-dup]', root).forEach((b) => (b.onclick = async () => { try { const r = await call('quote.duplicate', { id: b.dataset.dup }); toast('Duplikat: ' + r.ID_Draft); openEditor(r.ID_Draft); } catch (e) { fail(e); } }));
}
S.rf = { status: 'Semua', q: '', dari: '', sampai: '', cabang: '', margin: '' };
function paramRiwayat(deep) { return Object.assign({}, S.rf, { deep: !!deep }); }
async function renderRiwayat() {
  const f = S.rf;
  const pills = ['Semua', 'Draft', 'Menunggu Approval', 'Disetujui', 'Terkirim', 'Deal', 'Lost'];
  $('#view-riwayat').innerHTML = `<div class="card p-3 mb-3 sticky-filter no-print">
    <div class="flex gap-2 overflow-x-auto pb-2">${pills.map((p) => `<button class="pill ${f.status === p ? 'on' : ''}" data-pill="${p}">${p}</button>`).join('')}</div>
    <div class="grid grid-cols-2 sm:grid-cols-6 gap-2">
      <input class="inp inp-sm col-span-2" id="rf-q" placeholder="Cari no. QL, pelanggan, konsultan, parameter..." value="${esc(f.q)}">
      <input type="date" class="inp inp-sm" id="rf-dari" value="${esc(f.dari)}" title="Dari tanggal"><input type="date" class="inp inp-sm" id="rf-sampai" value="${esc(f.sampai)}" title="Sampai tanggal">
      ${S.perms.national ? `<input class="inp inp-sm" id="rf-cabang" placeholder="Kode cabang" value="${esc(f.cabang)}">` : '<span></span>'}
      <select class="inp inp-sm" id="rf-margin"><option value="">Semua margin</option><option value="bawah" ${f.margin === 'bawah' ? 'selected' : ''}>Di bawah ${S.settings.MARGIN_MIN}%</option></select>
    </div><div class="flex gap-2 mt-2"><button class="btn-primary text-xs" id="rf-go">Cari</button><label class="text-xs inline-flex items-center gap-1"><input type="checkbox" id="rf-deep"> cari juga di parameter/regulasi</label><button class="btn text-xs ml-auto" id="rf-xls">⬇ Excel</button></div></div>
    <div class="card p-2" id="rf-res"><div class="skeleton h-40"></div></div>`;
  $$('[data-pill]').forEach((p) => (p.onclick = () => { f.status = p.dataset.pill; renderRiwayat(); }));
  const go = async () => {
    Object.assign(f, { q: $('#rf-q').value.trim(), dari: $('#rf-dari').value, sampai: $('#rf-sampai').value, cabang: $('#rf-cabang') ? $('#rf-cabang').value.trim() : '', margin: $('#rf-margin').value });
    try {
      const list = await call('quote.list', paramRiwayat($('#rf-deep').checked));
      if (S.view !== 'riwayat') return;
      S.rlist = list;
      $('#rf-res').innerHTML = `<div class="text-xs text-slate-500 px-2 py-1">${list.length} penawaran · Total DPP ${rp(list.reduce((a, b) => a + Number(b.DPP || 0), 0))}</div>` + quoteTable(list);
      bindQuoteTable($('#rf-res'));
    } catch (e) { fail(e); }
  };
  $('#rf-go').onclick = go; $('#rf-q').onkeydown = (e) => { if (e.key === 'Enter') go(); };
  $('#rf-xls').onclick = () => exportXlsx((S.rlist || []).map((r) => ({ Tanggal: r.Tanggal, Nomor_QL: r.Nomor_QL, ID_Draft: r.ID_Draft, Pelanggan: r.Nama_Pelanggan, Konsultan: r.Nama_Konsultan, Kategori: KATEGORI[r.Kategori_CRM] || r.Kategori_CRM, Sales: r.Sales_Nama, Cabang: r.Kode_Cabang, DPP: Number(r.DPP), Total: Number(r.Total), Margin: Number(r.Margin_Persen), Status: r.Status })), 'Riwayat Penawaran');
  go();
}

/* =========================================================================
 * ANTREAN APPROVAL (checkbox per baris + Pilih Semua, setujui/tolak massal,
 * detail dengan keputusan per item)
 * ======================================================================= */
S.af = { tab: 'Menunggu' };
function tabApproval() { return S.perms.canApprove ? ['Menunggu', 'Riwayat', 'Pengajuan Saya'] : ['Pengajuan Saya']; }
function paramApproval() { if (!tabApproval().includes(S.af.tab)) S.af.tab = tabApproval()[0]; return S.af.tab === 'Menunggu' ? { status: 'Menunggu' } : S.af.tab === 'Riwayat' ? { status: 'Semua' } : { status: 'Semua', mine: true }; }
async function renderApproval() {
  const tabs = tabApproval();
  if (!tabs.includes(S.af.tab)) S.af.tab = tabs[0];
  $('#view-approval').innerHTML = `<div class="card p-3 mb-3 flex flex-wrap gap-2 items-center sticky-filter">${tabs.map((t) => `<button class="pill ${S.af.tab === t ? 'on' : ''}" data-tab="${t}">${t}</button>`).join('')}
    <span class="flex-1"></span>${S.af.tab === 'Menunggu' ? `<button class="btn-success" id="ap-ok" disabled>✓ Setujui terpilih</button><button class="btn-danger" id="ap-no" disabled>✕ Tolak terpilih</button>` : ''}</div>
    <div class="card p-2" id="ap-res"><div class="skeleton h-40"></div></div>`;
  $$('[data-tab]').forEach((b) => (b.onclick = () => { S.af.tab = b.dataset.tab; renderApproval(); }));
  try {
    let list = await call('approval.list', paramApproval());
    if (S.view !== 'approval') return;
    if (S.af.tab === 'Riwayat') list = list.filter((a) => a.Status !== 'Menunggu');
    if (S.af.tab === 'Menunggu') { S.pending = list.filter((a) => a.Bisa_Putuskan).length; buildNav(); $$('#side-nav [data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === 'approval')); }
    S.alist = list;
    const sel = S.af.tab === 'Menunggu';
    $('#ap-res').innerHTML = !list.length ? '<p class="text-sm text-slate-500 p-4">Tidak ada data.</p>' : `<div class="tbl-wrap"><table class="tbl"><thead><tr>${sel ? '<th><input type="checkbox" id="ap-all" title="Pilih semua"></th>' : ''}<th>Diajukan</th><th>Penawaran</th><th>Sales</th><th class="num">DPP</th><th>Margin</th><th>Tingkat</th><th>Alasan</th><th>Status</th><th></th></tr></thead><tbody>
      ${list.map((a) => `<tr>${sel ? `<td>${a.Bisa_Putuskan ? `<input type="checkbox" class="ap-chk" value="${esc(a.ID_Approval)}">` : ''}</td>` : ''}
        <td class="whitespace-nowrap text-xs">${esc(a.Tanggal_Ajukan)}</td><td><div class="font-medium">${esc(a.Nama_Pelanggan)}</div><div class="text-[11px] text-slate-500">${esc(a.Nomor_QL || a.ID_Draft)} · ${esc(a.Kode_Cabang)}</div></td>
        <td>${esc(a.Sales_Nama)}</td><td class="num">${nf(a.Harga_Diminta)}</td><td>${mBadge(a.Margin_Diminta)}</td><td class="text-center">${esc(a.Tingkat)}</td>
        <td class="max-w-[260px]"><div class="text-xs font-semibold">${esc(a.Kategori_Alasan)}</div><div class="text-[11px] text-slate-500 line-clamp-2">${esc(a.Alasan_Detail)}</div>${a.Lampiran_URL ? `<a class="text-[11px] text-brand-600" href="${esc(a.Lampiran_URL)}" target="_blank" rel="noopener">📎 Lampiran</a>` : ''}</td>
        <td>${statusBadge(a.Status)}${a.Catatan_Approver ? `<div class="text-[11px] text-slate-500 mt-1">"${esc(a.Catatan_Approver)}"</div>` : ''}</td>
        <td><button class="btn text-xs" data-det="${esc(a.ID_Approval)}">Detail</button></td></tr>`).join('')}</tbody></table></div>`;
    if (sel) {
      const upd = () => { const n = $$('.ap-chk:checked').length; $('#ap-ok').disabled = $('#ap-no').disabled = !n; $('#ap-ok').textContent = `✓ Setujui terpilih (${n})`; $('#ap-no').textContent = `✕ Tolak terpilih (${n})`; };
      const all = $('#ap-all');
      if (all) all.onchange = () => { $$('.ap-chk').forEach((c) => (c.checked = all.checked)); upd(); };
      $$('.ap-chk').forEach((c) => (c.onchange = upd));
      $('#ap-ok').onclick = () => bulkDecide('approve');
      $('#ap-no').onclick = () => bulkDecide('reject');
    }
    $$('[data-det]').forEach((b) => (b.onclick = () => approvalDetail(b.dataset.det)));
  } catch (e) { fail(e); }
}
async function bulkDecide(decision) {
  const ids = $$('.ap-chk:checked').map((c) => c.value);
  if (!ids.length) return;
  let note = '';
  if (decision === 'reject') {
    const r = await promptBox(`Tolak ${ids.length} permintaan`, [{ id: 'note', label: 'Catatan penolakan (berlaku untuk semua yang dipilih)', type: 'textarea', required: true, min: 5 }], 'Tolak');
    if (!r) return; note = r.note;
  } else {
    const r = await promptBox(`Setujui ${ids.length} permintaan`, [{ id: 'note', label: 'Catatan (opsional)', type: 'textarea' }], 'Setujui');
    if (!r) return; note = r.note;
  }
  try { const res = await call('approval.decide', { ids, decision, note }); toast(`${res.done} diproses${res.skipped ? ', ' + res.skipped + ' dilewati' : ''}.`); renderApproval(); }
  catch (e) { fail(e); }
}
async function approvalDetail(id) {
  try {
    const r = await call('approval.detail', { id });
    const a = r.approval, d = r.detail, t = d.calc.totals;
    const rows = [];
    d.calc.sections.forEach((s) => s.items.forEach((it) => rows.push({ s, it })));
    const canItem = r.bisaPutuskan;
    const body = `<div class="grid sm:grid-cols-4 gap-2 mb-3 text-sm">
        <div class="card p-3"><div class="text-[11px] text-slate-500">Pelanggan</div><div class="font-semibold">${esc(d.quote.Nama_Pelanggan)}</div></div>
        <div class="card p-3"><div class="text-[11px] text-slate-500">DPP</div><div class="font-semibold">${rp(t.DPP)}</div></div>
        <div class="card p-3"><div class="text-[11px] text-slate-500">Margin sekarang</div><div class="font-semibold">${mBadge(t.Margin)}</div></div>
        <div class="card p-3"><div class="text-[11px] text-slate-500">Tingkat</div><div class="font-semibold">${esc(a.Tingkat)}</div></div></div>
      <div class="card p-3 mb-3 text-sm"><b>${esc(a.Kategori_Alasan)}</b><br>${esc(a.Alasan_Detail)}${a.Lampiran_URL ? `<br><a class="text-brand-600" href="${esc(a.Lampiran_URL)}" target="_blank" rel="noopener">📎 Lihat lampiran</a>` : ''}<div class="text-[11px] text-slate-500 mt-1">Diajukan ${esc(a.Tanggal_Ajukan)} oleh ${esc(a.Pemohon)}</div></div>
      <div class="tbl-wrap"><table class="tbl"><thead><tr>${canItem ? '<th>Setujui</th>' : ''}<th>Item</th><th class="num">Qty×Frek</th><th class="num">Harga</th><th class="num">Batas bawah</th>${S.perms.seeHpp ? '<th class="num">HPP</th>' : ''}<th>Margin item</th></tr></thead><tbody>
      ${rows.map(({ s, it }) => `<tr class="${it.Di_Bawah_Batas ? 'bg-amber-50 dark:bg-amber-900/10' : ''}">${canItem ? `<td>${it.Di_Bawah_Batas ? `<input type="checkbox" class="it-chk" value="${esc(it.ID_Item)}" checked>` : '<span class="text-green-600 text-xs">OK</span>'}</td>` : ''}
        <td><div class="font-medium">${esc(s.kode)}. ${esc(it.Deskripsi)}</div><div class="text-[11px] text-slate-500">${esc(it.Regulasi_Judul || it.Tipe)}</div></td><td class="num">${esc(it.Qty)}×${esc(it.Frek)}</td><td class="num">${nf(it.Harga_Satuan)}</td><td class="num">${nf(it.Harga_Batas_Bawah)}</td>${S.perms.seeHpp ? `<td class="num">${nf(it.HPP_Satuan)}</td>` : ''}<td>${mBadge(it.Margin_Item_Persen)}</td></tr>`).join('')}</tbody></table></div>
      ${canItem ? '<p class="text-[11px] text-slate-500 mt-2">Item kuning di bawah batas bawah. Hapus centang untuk menolak item tertentu saja; item yang ditolak kembali ke sales untuk diperbaiki.</p><div class="mt-3"><label class="lbl">Catatan</label><textarea class="inp" id="ad-note" placeholder="Wajib diisi bila ada yang ditolak"></textarea></div>' : ''}`;
    const m = modal('Detail approval ' + esc(d.quote.Nomor_QL || d.quote.ID_Draft), body, {
      size: 'max-w-4xl',
      footer: `<button class="btn" onclick="openEditor('${esc(d.quote.ID_Draft)}');document.querySelector('.modal-bg').remove()">Buka penawaran</button>${canItem ? '<button class="btn-danger" id="ad-rej">Tolak semua</button><button class="btn-success" id="ad-ok">Simpan keputusan</button>' : '<button class="btn" data-x>Tutup</button>'}`
    });
    if (canItem) {
      $('#ad-ok', m.el).onclick = async () => {
        const dec = {};
        $$('.it-chk', m.el).forEach((c) => (dec[c.value] = c.checked ? 'approve' : 'reject'));
        const note = $('#ad-note', m.el).value.trim();
        try {
          const res = Object.keys(dec).length ? await call('approval.decide', { ids: [id], itemDecisions: dec, note }) : await call('approval.decide', { ids: [id], decision: 'approve', note });
          m.close(); toast(res.done ? 'Keputusan disimpan.' : 'Tidak ada yang diproses.'); renderApproval();
        } catch (e) { fail(e); }
      };
      $('#ad-rej', m.el).onclick = async () => {
        const note = $('#ad-note', m.el).value.trim();
        try { await call('approval.decide', { ids: [id], decision: 'reject', note }); m.close(); toast('Ditolak.', 'info'); renderApproval(); } catch (e) { fail(e); }
      };
    }
  } catch (e) { fail(e); }
}

/* =========================================================================
 * MASTER DATA (grid editor generik + fitur khusus parameter)
 * ======================================================================= */
const MASTER_TABS = [
  ['M_Parameter', 'Parameter & HPP'], ['M_Regulasi', 'Regulasi'], ['M_Matriks', 'Matriks'], ['M_Paket_Jasa', 'Paket Jasa'],
  ['M_Komponen_Biaya', 'Komponen Biaya'], ['M_Ketentuan', 'Ketentuan'], ['M_Lab_Subkon', 'Lab Subkon'], ['Usulan_Parameter', 'Usulan Parameter']
];
const HIDE_COLS = ['Kunci_Impor'];
const RO_COLS = ['Diperbarui_Oleh', 'Diperbarui_Pada', 'Sumber', 'Status_Impor'];
const SELECT_COLS = { Aktif: ['Y', 'N', 'Usulan'], Terakreditasi: ['Y', 'N'], Insitu: ['Y', 'N'], Pelaksana: ['Internal', 'Subkon', ''], Kelompok: ['Operasional', 'Lain-lain'], Tipe: ['Nominal', 'Persen'], Default: ['Y', 'N'], Wilayah: ['Nasional', 'Provinsi', 'Kawasan', 'Pertek'] };
const NUM_COLS = ['HPP', 'Harga_Standar', 'Tarif_HPP', 'Harga_Jual_Standar'];
S.mg = { table: 'M_Parameter', page: 0, f: {} };

async function renderMaster(table) {
  if (table) { S.mg.table = table; S.mg.page = 0; S.mg.f = {}; }
  const el = $('#view-master');
  el.innerHTML = `<div class="card p-3 mb-3 flex gap-2 overflow-x-auto sticky-filter">${MASTER_TABS.map(([k, v]) => `<button class="pill ${S.mg.table === k ? 'on' : ''}" data-mt="${k}">${v}</button>`).join('')}</div><div id="mg-body"><div class="card p-4"><div class="skeleton h-40"></div></div></div>`;
  $$('[data-mt]').forEach((b) => (b.onclick = () => renderMaster(b.dataset.mt)));
  try {
    const r = await call('master.table', { table: S.mg.table });
    if (S.view !== 'master') return;
    if (Array.isArray(r)) { S.mg.data = { headers: Object.keys(r[0] || { ID: '', Nama_Parameter: '', Status: '' }), key: 'ID', rows: r, canEdit: false }; }
    else S.mg.data = r;
    S.mg.data.rows.forEach((x, i) => (x._i = i));
    S.mg.dirty = new Set();
    drawGrid();
  } catch (e) { fail(e); }
}
function filteredRows() {
  const d = S.mg.data, f = S.mg.f, q = (f.q || '').toLowerCase();
  return d.rows.filter((r) => {
    if (q && !Object.values(r).join(' ').toLowerCase().includes(q)) return false;
    if (S.mg.table === 'M_Parameter') {
      if (f.hpp && Number(r.HPP) > 0) return false;
      if (f.harga && Number(r.Harga_Standar) > 0) return false;
      if (f.pel && r.Pelaksana !== f.pel) return false;
      if (f.usulan && r.Aktif !== 'Usulan') return false;
    }
    if (S.mg.table === 'M_Regulasi' && f.mat && r.Kode_Matriks !== f.mat) return false;
    return true;
  });
}
function drawGrid() {
  const d = S.mg.data, t = S.mg.table, f = S.mg.f, edit = d.canEdit;
  const cols = d.headers.filter((h) => !HIDE_COLS.includes(h) && (h !== 'HPP' || S.perms.seeHpp) && (h !== 'Tarif_HPP' || S.perms.seeHpp));
  const rows = filteredRows(), per = 100, pages = Math.max(1, Math.ceil(rows.length / per));
  if (S.mg.page >= pages) S.mg.page = 0;
  const pageRows = rows.slice(S.mg.page * per, S.mg.page * per + per);
  const extraF = t === 'M_Parameter' ? `<label class="text-xs inline-flex items-center gap-1"><input type="checkbox" data-ff="hpp" ${f.hpp ? 'checked' : ''}> HPP kosong</label><label class="text-xs inline-flex items-center gap-1"><input type="checkbox" data-ff="harga" ${f.harga ? 'checked' : ''}> Harga kosong</label><label class="text-xs inline-flex items-center gap-1"><input type="checkbox" data-ff="usulan" ${f.usulan ? 'checked' : ''}> Usulan</label>
      <select class="inp inp-sm !w-32" data-ff="pel"><option value="">Semua pelaksana</option><option ${f.pel === 'Internal' ? 'selected' : ''}>Internal</option><option ${f.pel === 'Subkon' ? 'selected' : ''}>Subkon</option></select>` :
    t === 'M_Regulasi' ? `<select class="inp inp-sm !w-40" data-ff="mat"><option value="">Semua matriks</option>${S.master.matriks.map((m) => `<option ${f.mat === m.Kode_Matriks ? 'selected' : ''}>${esc(m.Kode_Matriks)}</option>`).join('')}</select>` : '';
  const isUsulan = t === 'Usulan_Parameter';
  $('#mg-body').innerHTML = `<div class="card p-3 mb-3 flex flex-wrap gap-2 items-center">
      <input class="inp inp-sm !w-64" id="mg-q" placeholder="Cari..." value="${esc(f.q || '')}">${extraF}
      <span class="text-xs text-slate-500">${rows.length} baris</span><span class="flex-1"></span>
      ${edit && !isUsulan ? '<button class="btn text-xs" id="mg-add">+ Baris</button>' : ''}
      ${t === 'M_Parameter' && (S.perms.masterTeknis || S.perms.masterHarga) ? '<button class="btn text-xs" id="mg-bulk">% Kenaikan massal</button>' : ''}
      <button class="btn text-xs" id="mg-xls">⬇ Excel</button>${edit && !isUsulan ? '<label class="btn text-xs cursor-pointer">⬆ Impor Excel<input type="file" id="mg-imp" accept=".xlsx,.xls,.csv" class="hidden"></label>' : ''}
      ${edit && !isUsulan ? `<button class="btn-primary text-xs" id="mg-save" ${S.mg.dirty.size ? '' : 'disabled'}>💾 Simpan (${S.mg.dirty.size})</button>` : ''}</div>
    ${!edit ? '<div class="text-xs text-slate-500 mb-2">Mode lihat saja. Perubahan hanya oleh peran yang berwenang.</div>' : ''}
    <div class="card p-1"><div class="tbl-wrap"><table class="tbl"><thead><tr>${t === 'M_Regulasi' ? '<th></th>' : ''}${isUsulan && S.perms.masterTeknis ? '<th></th>' : ''}${cols.map((c) => `<th>${esc(c.replace(/_/g, ' '))}</th>`).join('')}</tr></thead><tbody>
    ${pageRows.map((r) => `<tr data-ri="${r._i}" class="${S.mg.dirty.has(r._i) ? 'dirty' : ''}">${t === 'M_Regulasi' ? `<td><button class="btn text-xs whitespace-nowrap" data-rp="${esc(r.ID_Regulasi)}">Parameter</button></td>` : ''}
      ${isUsulan && S.perms.masterTeknis ? `<td>${r.Status === 'Menunggu' ? `<button class="btn-primary text-xs" data-ver="${esc(r.ID)}">Verifikasi</button>` : ''}</td>` : ''}
      ${cols.map((c) => gridCell(r, c, edit && !isUsulan && !RO_COLS.includes(c) && c !== d.key || (edit && c === d.key && !r[d.key]))).join('')}</tr>`).join('')}</tbody></table></div>
    ${pages > 1 ? `<div class="flex justify-center gap-2 p-2">${Array.from({ length: pages }, (_, i) => `<button class="pill ${i === S.mg.page ? 'on' : ''}" data-pg="${i}">${i + 1}</button>`).join('')}</div>` : ''}</div>`;
  const q = $('#mg-q'); let tq;
  q.oninput = () => { clearTimeout(tq); tq = setTimeout(() => { S.mg.f.q = q.value; S.mg.page = 0; drawGrid(); $('#mg-q').focus(); $('#mg-q').setSelectionRange(99, 99); }, 300); };
  $$('[data-ff]').forEach((x) => (x.onchange = () => { S.mg.f[x.dataset.ff] = x.type === 'checkbox' ? x.checked : x.value; S.mg.page = 0; drawGrid(); }));
  $$('[data-pg]').forEach((b) => (b.onclick = () => { S.mg.page = Number(b.dataset.pg); drawGrid(); }));
  $$('[data-rp]').forEach((b) => (b.onclick = () => regParamEditor(b.dataset.rp)));
  $$('[data-ver]').forEach((b) => (b.onclick = () => verifyUsulan(b.dataset.ver)));
  if ($('#mg-add')) $('#mg-add').onclick = () => { const o = { _i: d.rows.length }; d.headers.forEach((h) => (o[h] = '')); if ('Aktif' in o) o.Aktif = 'Y'; d.rows.unshift(o); S.mg.dirty.add(o._i); S.mg.f = {}; S.mg.page = 0; drawGrid(); };
  if ($('#mg-save')) $('#mg-save').onclick = saveGrid;
  if ($('#mg-bulk')) $('#mg-bulk').onclick = bulkAdjust;
  $('#mg-xls').onclick = () => exportXlsx(filteredRows().map((r) => { const o = {}; cols.forEach((c) => (o[c] = r[c])); return o; }), t, t);
  if ($('#mg-imp')) $('#mg-imp').onchange = (e) => importGrid(e.target.files[0]);
  $('#mg-body').oninput = $('#mg-body').onchange = (e) => {
    const inp = e.target; if (!inp.dataset.c) return;
    const tr = inp.closest('tr'), r = d.rows.find((x) => x._i === Number(tr.dataset.ri));
    r[inp.dataset.c] = NUM_COLS.includes(inp.dataset.c) ? (inp.value.trim() === '' ? '' : pnum(inp.value)) : inp.value;
    if (e.type === 'change' && NUM_COLS.includes(inp.dataset.c) && inp.value.trim() !== '') inp.value = nf(r[inp.dataset.c]);
    S.mg.dirty.add(r._i); tr.classList.add('dirty');
    const sb = $('#mg-save'); if (sb) { sb.disabled = false; sb.textContent = `💾 Simpan (${S.mg.dirty.size})`; }
  };
}
function gridCell(r, c, editable) {
  const v = r[c] === undefined || r[c] === null ? '' : r[c];
  if (!editable) return `<td class="${NUM_COLS.includes(c) ? 'num' : ''} ${c === 'Teks' || c === 'Judul_Regulasi' || c === 'Deskripsi_Default' ? 'min-w-[260px]' : ''}">${NUM_COLS.includes(c) && v !== '' ? nf(v) : esc(v)}</td>`;
  if (SELECT_COLS[c]) return `<td><select class="grid-inp" data-c="${c}">${(SELECT_COLS[c].includes(String(v)) ? SELECT_COLS[c] : [String(v)].concat(SELECT_COLS[c])).map((o) => `<option ${String(v) === o ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select></td>`;
  if (c === 'Teks' || c === 'Judul_Regulasi' || c === 'Deskripsi_Default') return `<td class="min-w-[280px]"><textarea class="grid-inp" rows="2" data-c="${c}">${esc(v)}</textarea></td>`;
  return `<td><input class="grid-inp ${NUM_COLS.includes(c) ? 'num' : ''}" data-c="${c}" value="${NUM_COLS.includes(c) && v !== '' ? nf(v) : esc(v)}"></td>`;
}
async function saveGrid() {
  const d = S.mg.data;
  const rows = d.rows.filter((r) => S.mg.dirty.has(r._i)).map((r) => { const o = {}; d.headers.forEach((h) => (o[h] = r[h])); return o; });
  try { const res = await call('master.save', { table: S.mg.table, rows }); toast(`Tersimpan: ${res.updated} diperbarui, ${res.inserted} baru.`); await reloadMaster(); renderMaster(); }
  catch (e) { fail(e); }
}
async function importGrid(file) {
  if (!file) return;
  const d = S.mg.data;
  const buf = await file.arrayBuffer();
  try { await muatPustaka('xlsx'); } catch (e) { return fail(e); }
  const wb = XLSX.read(buf);
  const json = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' });
  const by = {}; d.rows.forEach((r) => (by[String(r[d.key])] = r));
  let up = 0, nw = 0;
  json.forEach((j) => {
    const k = String(j[d.key] || '');
    let r = k && by[k];
    if (!r) { r = { _i: d.rows.length }; d.headers.forEach((h) => (r[h] = '')); d.rows.push(r); nw++; } else up++;
    d.headers.forEach((h) => { if (j[h] !== undefined && h !== '_i') r[h] = j[h]; });
    S.mg.dirty.add(r._i);
  });
  toast(`Dibaca ${json.length} baris (${up} cocok, ${nw} baru). Periksa lalu klik Simpan.`, 'info', 6000);
  drawGrid();
}
async function bulkAdjust() {
  const opts = []; if (S.perms.masterTeknis) opts.push('HPP'); if (S.perms.masterHarga) opts.push('Harga_Standar');
  const ids = filteredRows().map((r) => r.ID_Parameter).filter(Boolean);
  const r = await promptBox(`Kenaikan massal (${ids.length} parameter sesuai filter)`, [{ id: 'field', label: 'Kolom', type: 'select', options: opts, value: opts[0] }, { id: 'persen', label: 'Kenaikan (%) — gunakan minus untuk penurunan', type: 'number', required: true, hint: 'Hanya baris yang sudah memiliki nilai yang diubah. Dibulatkan ke atas per Rp 500.' }], 'Terapkan');
  if (!r) return;
  try { const res = await call('master.bulkAdjust', { field: r.field, persen: Number(r.persen), ids }); toast(res.updated + ' parameter diperbarui.'); await reloadMaster(); renderMaster(); } catch (e) { fail(e); }
}
async function regParamEditor(regId) {
  const reg = S.idx.reg[regId] || {};
  let rows = await call('master.regParams', { id: regId });
  const can = S.perms.masterTeknis;
  const m = modal('Parameter regulasi: ' + esc(reg.Nama_Sheet_LHU || regId), '<div id="rpe"></div>', { size: 'max-w-4xl', footer: `${can ? '<button class="btn" id="rpe-add">+ Tambah parameter</button><button class="btn-primary" id="rpe-save">Simpan</button>' : ''}<button class="btn" data-x>Tutup</button>` });
  const draw = () => {
    $('#rpe', m.el).innerHTML = `<p class="text-xs text-slate-500 mb-2">${esc(reg.Judul_Regulasi || '')}</p><div class="tbl-wrap"><table class="tbl"><tr><th>#</th><th>Parameter</th><th>Satuan</th><th>Waktu</th><th>Baku mutu</th><th>Wajib</th>${can ? '<th></th>' : ''}</tr>
      ${rows.map((r, i) => `<tr><td>${i + 1}</td><td>${esc(r.Nama_Parameter)}</td><td>${esc(r.Satuan)}</td><td><input class="grid-inp" data-i="${i}" data-k="Waktu_Pengukuran" value="${esc(r.Waktu_Pengukuran)}" ${can ? '' : 'disabled'}></td><td><input class="grid-inp" data-i="${i}" data-k="Baku_Mutu" value="${esc(r.Baku_Mutu)}" ${can ? '' : 'disabled'}></td>
      <td><select class="grid-inp" data-i="${i}" data-k="Wajib" ${can ? '' : 'disabled'}><option ${r.Wajib !== 'Opsional' ? 'selected' : ''}>Y</option><option ${r.Wajib === 'Opsional' ? 'selected' : ''}>Opsional</option></select></td>${can ? `<td><button class="btn-ghost text-red-600" data-del="${i}">✕</button>${i ? `<button class="btn-ghost" data-up="${i}">↑</button>` : ''}</td>` : ''}</tr>`).join('')}</table></div>`;
    $$('[data-k]', m.el).forEach((x) => (x.onchange = () => (rows[x.dataset.i][x.dataset.k] = x.value)));
    $$('[data-del]', m.el).forEach((b) => (b.onclick = () => { rows.splice(Number(b.dataset.del), 1); draw(); }));
    $$('[data-up]', m.el).forEach((b) => (b.onclick = () => { const i = Number(b.dataset.up); [rows[i - 1], rows[i]] = [rows[i], rows[i - 1]]; draw(); }));
  };
  draw();
  if (can) {
    $('#rpe-add', m.el).onclick = async () => {
      const r = await promptBox('Tambah parameter ke regulasi', [{ id: 'q', label: 'Nama parameter (persis seperti di master)', required: true }, { id: 'baku', label: 'Baku mutu' }], 'Tambah');
      if (!r) return;
      const p = S.master.parameter.find((x) => x.Nama_Parameter.toLowerCase() === r.q.toLowerCase()) || S.master.parameter.find((x) => x.Nama_Parameter.toLowerCase().includes(r.q.toLowerCase()));
      if (!p) return toast('Parameter tidak ditemukan di master. Tambahkan dulu di tab Parameter & HPP.', 'warn', 5000);
      rows.push({ ID_Parameter: p.ID_Parameter, Nama_Parameter: p.Nama_Parameter, Satuan: p.Satuan, Baku_Mutu: r.baku, Wajib: 'Y', Waktu_Pengukuran: '' }); draw();
    };
    $('#rpe-save', m.el).onclick = async () => { try { await call('master.saveRegParams', { id: regId, rows }); await reloadMaster(); toast('Parameter regulasi disimpan.'); m.close(); } catch (e) { fail(e); } };
  }
}
async function verifyUsulan(id) {
  const u = S.mg.data.rows.find((r) => r.ID === id);
  const r = await promptBox('Verifikasi usulan: ' + esc(u.Nama_Parameter), [
    { id: 'status', label: 'Keputusan', type: 'select', options: ['Disetujui', 'Ditolak'], value: 'Disetujui' },
    { id: 'Nama_Parameter', label: 'Nama parameter (baku)', value: u.Nama_Parameter, required: true }, { id: 'Satuan', label: 'Satuan', value: u.Satuan }, { id: 'Metode_Analisis', label: 'Metode analisis', value: u.Metode },
    { id: 'Pelaksana', label: 'Pelaksana', type: 'select', options: ['Internal', 'Subkon'], value: 'Internal' }, { id: 'Lab_Subkon', label: 'Lab subkon (jika subkon)' },
    { id: 'Terakreditasi', label: 'Terakreditasi', type: 'select', options: ['N', 'Y'], value: 'N' }, { id: 'HPP', label: 'HPP per sampel (Rp)', type: 'number' }, { id: 'catatan', label: 'Catatan teknis', type: 'textarea' }
  ], 'Simpan');
  if (!r) return;
  const param = { Nama_Parameter: r.Nama_Parameter, Satuan: r.Satuan, Metode_Analisis: r.Metode_Analisis, Pelaksana: r.Pelaksana, Lab_Subkon: r.Lab_Subkon, Terakreditasi: r.Terakreditasi, HPP: r.HPP ? Number(r.HPP) : '' };
  try { await call('master.verifyParam', { ID: id, status: r.status, catatan: r.catatan, param }); toast('Usulan diverifikasi.'); await reloadMaster(); renderMaster(); } catch (e) { fail(e); }
}

/* =========================================================================
 * LAPORAN
 * ======================================================================= */
S.lf = {};
function paramLaporan() { const f = S.lf; if (!f.dari) { const d = new Date(); f.dari = d.getFullYear() + '-01-01'; f.sampai = today(); } return { dari: f.dari, sampai: f.sampai, cabang: f.cabang || '' }; }
async function renderLaporan() {
  const f = S.lf;
  paramLaporan();
  const el = $('#view-laporan');
  el.innerHTML = `<div class="card p-3 mb-3 flex flex-wrap gap-2 items-end sticky-filter no-print">
    <div><label class="lbl">Dari</label><input type="date" class="inp inp-sm" id="lf-dari" value="${esc(f.dari)}"></div><div><label class="lbl">Sampai</label><input type="date" class="inp inp-sm" id="lf-sampai" value="${esc(f.sampai)}"></div>
    ${S.perms.national ? `<div><label class="lbl">Cabang</label><input class="inp inp-sm !w-28" id="lf-cabang" value="${esc(f.cabang || '')}"></div>` : ''}
    <button class="btn-primary text-xs" id="lf-go">Tampilkan</button><span class="flex-1"></span><button class="btn text-xs" onclick="window.print()">🖨 Cetak / PDF</button></div>
    <div id="lap-body"><div class="card p-4"><div class="skeleton h-40"></div></div></div>`;
  $('#lf-go').onclick = () => { f.dari = $('#lf-dari').value; f.sampai = $('#lf-sampai').value; f.cabang = $('#lf-cabang') ? $('#lf-cabang').value.trim() : ''; renderLaporan(); };
  try {
    const r = await call('report.summary', paramLaporan());
    if (S.view !== 'laporan') return;
    S.lap = r;
    const k = r.kpi;
    const tbl = (id, title, cols, rows) => `<div class="card p-4 mb-4"><div class="flex items-center justify-between mb-2"><h3 class="font-semibold text-sm">${title}</h3><button class="btn text-xs no-print" data-xl="${id}">⬇ Excel</button></div>
      <div class="tbl-wrap"><table class="tbl"><thead><tr>${cols.map((c) => `<th class="${c[2] || ''}">${c[1]}</th>`).join('')}</tr></thead><tbody>${rows.length ? rows.map((x) => `<tr>${cols.map((c) => `<td class="${c[2] || ''}">${c[3] ? c[3](x[c[0]], x) : esc(x[c[0]])}</td>`).join('')}</tr>`).join('') : `<tr><td colspan="${cols.length}" class="text-slate-500">Tidak ada data.</td></tr>`}</tbody></table></div></div>`;
    $('#lap-body').innerHTML = `
      <div class="grid grid-cols-2 lg:grid-cols-5 gap-3 mb-4">${[['Jumlah penawaran', nf(k.jumlah)], ['Nilai DPP', rp(k.nilaiDPP)], ['Nilai deal', rp(k.nilaiDeal)], ['Rata-rata margin', k.rataMargin.toFixed(1) + '%'], ['Di bawah ' + r.marginMin + '%', nf(k.bawahBatas)]].map(([a, b]) => `<div class="card p-4"><div class="text-xs text-slate-500">${a}</div><div class="text-lg font-bold mt-1">${b}</div></div>`).join('')}</div>
      <div class="grid lg:grid-cols-2 gap-4 mb-4"><div class="card p-4"><h3 class="font-semibold text-sm mb-2">Margin & nilai per sales</h3><div style="height:260px"><canvas id="ch-sales"></canvas></div></div>
      <div class="card p-4"><h3 class="font-semibold text-sm mb-2">Kategori alasan approval</h3><div style="height:260px"><canvas id="ch-alasan"></canvas></div></div></div>
      ${tbl('sales', 'Laporan margin per sales / cabang', [['sales', 'Sales'], ['cabang', 'Cabang'], ['jumlah', 'Jumlah', 'num'], ['dpp', 'Nilai DPP', 'num', nf], ['rataMargin', 'Rata margin', '', mBadge], ['bawahBatas', 'Di bawah batas', 'num'], ['deal', 'Deal', 'num'], ['dealDpp', 'DPP deal', 'num', nf], ['winRate', 'Win rate', 'num', (v) => v + '%']], r.perSales)}
      ${tbl('bawah', 'Penawaran di bawah margin ' + r.marginMin + '%', [['Tanggal', 'Tanggal'], ['Nomor_QL', 'No. QL', '', (v, x) => esc(v || x.ID_Draft)], ['Nama_Pelanggan', 'Pelanggan'], ['Sales_Nama', 'Sales'], ['DPP', 'DPP', 'num', nf], ['Margin', 'Margin', '', mBadge], ['Kategori_Alasan', 'Kategori alasan'], ['Alasan_Detail', 'Alasan'], ['Status_Approval', 'Approval', '', statusBadge], ['Approver', 'Approver'], ['Status', 'Hasil', '', statusBadge]], r.bawahBatas)}
      <div class="grid lg:grid-cols-2 gap-4 mb-4"><div class="card p-4"><h3 class="font-semibold text-sm mb-2">Parameter terpopuler (titik)</h3><div style="height:${Math.max(240, r.topParam.slice(0, 15).length * 22)}px"><canvas id="ch-param"></canvas></div></div>
      <div class="card p-4"><h3 class="font-semibold text-sm mb-2">Regulasi terpopuler</h3><div class="tbl-wrap !max-h-[360px]"><table class="tbl"><tr><th>Regulasi</th><th class="num">Item</th><th class="num">Titik</th><th class="num">Nilai</th></tr>${r.topReg.map((x) => `<tr><td>${esc(x.regulasi)}</td><td class="num">${x.item}</td><td class="num">${nf(x.titik)}</td><td class="num">${nf(x.nilai)}</td></tr>`).join('')}</table></div></div></div>
      ${tbl('subkon', 'Rekap parameter subkon', [['lab', 'Lab subkon'], ['parameter', 'Parameter'], ['titik', 'Titik ditawarkan', 'num'], ['titikDeal', 'Titik deal', 'num']].concat(S.perms.seeHpp ? [['biayaDeal', 'Estimasi biaya subkon (deal)', 'num', nf]] : []), r.subkon)}`;
    $$('[data-xl]').forEach((b) => (b.onclick = () => { const m = { sales: r.perSales, bawah: r.bawahBatas, subkon: r.subkon }; exportXlsx(m[b.dataset.xl], 'Laporan ' + b.dataset.xl + ' ' + f.dari + ' sd ' + f.sampai); }));
    const ps = r.perSales.slice(0, 15);
    drawChart('ch-sales', { data: { labels: ps.map((x) => x.sales), datasets: [{ type: 'bar', label: 'Nilai DPP (juta)', data: ps.map((x) => Math.round(x.dpp / 1e5) / 10), backgroundColor: '#60a5fa', yAxisID: 'y', borderRadius: 6 }, { type: 'line', label: 'Rata margin %', data: ps.map((x) => x.rataMargin), borderColor: '#1d4ed8', backgroundColor: '#1d4ed8', yAxisID: 'y1' }] }, options: { maintainAspectRatio: false, scales: { y: { beginAtZero: true, position: 'left' }, y1: { beginAtZero: true, position: 'right', grid: { drawOnChartArea: false } } } } });
    const al = Object.entries(r.alasan);
    drawChart('ch-alasan', { type: 'doughnut', data: { labels: al.map((x) => x[0]), datasets: [{ data: al.map((x) => x[1]), backgroundColor: ['#2563eb', '#f59e0b', '#16a34a', '#8b5cf6', '#ef4444', '#64748b'] }] }, options: { maintainAspectRatio: false, plugins: { legend: { position: 'right' } } } });
    const tp = r.topParam.slice(0, 15);
    drawChart('ch-param', { type: 'bar', data: { labels: tp.map((x) => x.parameter.length > 34 ? x.parameter.slice(0, 32) + '…' : x.parameter), datasets: [{ data: tp.map((x) => x.titik), backgroundColor: '#2563eb', borderRadius: 4 }] }, options: { indexAxis: 'y', maintainAspectRatio: false, plugins: { legend: { display: false } } } });
  } catch (e) { fail(e); }
}

/* =========================================================================
 * SUPERADMIN
 * ======================================================================= */
async function renderAdmin() {
  const el = $('#view-admin');
  el.innerHTML = `<div class="grid lg:grid-cols-2 gap-4">
    <div class="card p-4"><h3 class="font-semibold mb-2">Logo Ekalab</h3><div class="flex items-center gap-3"><div id="ad-logo" class="w-24 h-16 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-xs text-slate-400">Belum ada</div>
      <label class="btn cursor-pointer">Unggah logo<input type="file" id="ad-logo-f" accept="image/*" class="hidden"></label></div><p class="text-[11px] text-slate-500 mt-2">PNG/JPG/SVG maks 1 MB. Tampil di header aplikasi dan kop PDF.</p></div>
    <div class="card p-4"><h3 class="font-semibold mb-2">Koneksi CRM</h3><p class="text-xs text-slate-500 mb-2">Akun dan data pelanggan dibaca dari spreadsheet CRM (hanya baca).</p><button class="btn" id="ad-test">Uji koneksi CRM</button><pre id="ad-test-res" class="text-xs mt-2 whitespace-pre-wrap"></pre></div>
    <div class="card p-4 lg:col-span-2"><h3 class="font-semibold mb-1">Impor Master LHU</h3><p class="text-xs text-slate-500 mb-3">Unggah file Master LHU (.xlsx) ke Google Drive, buka, lalu <b>File → Simpan sebagai Google Spreadsheet</b>. Tempel link Google Sheet-nya di sini. Impor ulang aman: HPP, harga, dan lab subkon yang sudah diisi tidak ditimpa.</p>
      <div class="flex flex-wrap gap-2"><input class="inp flex-1 min-w-[260px]" id="lhu-src" placeholder="https://docs.google.com/spreadsheets/d/..."><button class="btn" id="lhu-prev">1. Pratinjau</button><button class="btn-primary" id="lhu-commit" disabled>2. Simpan ke master</button></div><div id="lhu-res" class="mt-3"></div></div>
    <div class="card p-4 lg:col-span-2"><div class="flex items-center justify-between mb-2"><h3 class="font-semibold">Pengaturan</h3><button class="btn-primary text-xs" id="set-save">💾 Simpan pengaturan</button></div><div id="set-list"><div class="skeleton h-40"></div></div></div>
    <div class="card p-4"><h3 class="font-semibold mb-1">Kecepatan &amp; cache</h3><p class="text-xs text-slate-500 mb-2">Data disimpan sementara agar aplikasi cepat. Bila Anda mengedit spreadsheet secara langsung, klik tombol ini agar perubahan langsung terlihat.</p><button class="btn" id="ad-cache">⟳ Segarkan data</button> <span class="text-[11px] text-slate-500" id="ad-ms"></span></div>
    <div class="card p-4"><h3 class="font-semibold mb-1">Migrasi data dari spreadsheet lain</h3><p class="text-xs text-slate-500 mb-2">Spreadsheet sumber hanya dibaca. Pindai dulu untuk melihat jumlah baris yang akan ditambah/diubah. Aman diulang (tidak membuat data ganda); HPP & harga yang sudah diisi tidak ditimpa.</p>
      <div class="flex flex-wrap gap-2"><input class="inp flex-1 min-w-[220px]" id="mg-src" placeholder="Link spreadsheet lama"><button class="btn" id="mg-scan">1. Pindai</button><button class="btn-primary" id="mg-run" disabled>2. Jalankan</button></div><div id="mg-res" class="mt-2"></div></div>
    <div class="card p-4"><div class="flex items-center justify-between mb-2"><h3 class="font-semibold">Akun lokal</h3><button class="btn text-xs" id="lu-add">+ Akun</button></div><p class="text-[11px] text-slate-500 mb-2">Untuk pengguna di luar CRM. Akun CRM selalu diutamakan. Akun darurat Superadmin ada di Script Properties (lihat panduan).</p><div id="lu-list"></div></div>
    <div class="card p-4"><div class="flex items-center justify-between mb-2"><h3 class="font-semibold">Audit log</h3><button class="btn text-xs" id="log-load">Muat</button></div><div id="log-list" class="tbl-wrap !max-h-[360px]"></div></div></div>`;
  call('app.publicInfo', {}, { silent: true }).then((i) => { if (i.logo) $('#ad-logo').innerHTML = `<img src="${i.logo}" class="max-h-16 max-w-24 object-contain">`; });
  $('#ad-logo-f').onchange = async (e) => { const f = e.target.files[0]; if (!f) return; try { const b = await fileToB64(f); const r = await call('admin.uploadLogo', b); $('#ad-logo').innerHTML = `<img src="${r.logo}" class="max-h-16 max-w-24 object-contain">`; $('#side-logo').innerHTML = `<img src="${r.logo}">`; toast('Logo diperbarui.'); } catch (er) { fail(er); } };
  $('#ad-test').onclick = async () => { try { const r = await call('admin.testCrm'); $('#ad-test-res').textContent = JSON.stringify(r, null, 2); toast('Koneksi CRM berhasil.'); } catch (e) { $('#ad-test-res').textContent = e.message; fail(e); } };
  $('#lhu-prev').onclick = async () => {
    try {
      const r = await call('admin.lhuPreview', { source: $('#lhu-src').value.trim() });
      $('#lhu-res').innerHTML = `<div class="grid grid-cols-2 sm:grid-cols-4 gap-2 text-sm mb-2">${[['Regulasi', r.regulasi + ' (' + r.regulasiBaru + ' baru)'], ['Baris parameter', r.barisParameter], ['Parameter unik', r.parameterUnik + ' (' + r.parameterBaru + ' baru)'], ['Subkon / Akreditasi', r.subkon + ' / ' + r.akreditasi]].map(([a, b]) => `<div class="card p-3"><div class="text-[11px] text-slate-500">${a}</div><div class="font-semibold">${b}</div></div>`).join('')}</div>
        ${r.perluManual.length ? `<div class="text-xs p-2 rounded-lg bg-amber-50 dark:bg-amber-900/20 mb-2">⚠ Sheet tanpa tabel parameter standar (dibuat sebagai regulasi, parameter diisi manual): ${r.perluManual.map(esc).join(', ')}</div>` : ''}
        <div class="tbl-wrap !max-h-72"><table class="tbl"><tr><th>Sheet</th><th>Kode</th><th>Matriks</th><th class="num">Parameter</th><th>Judul regulasi</th></tr>${r.daftar.map((x) => `<tr><td>${esc(x.sheet)}</td><td>${esc(x.kode)}</td><td>${esc(x.matriks)}</td><td class="num">${x.jumlah}</td><td class="text-xs">${esc(x.judul)}</td></tr>`).join('')}</table></div>`;
      $('#lhu-commit').disabled = false;
    } catch (e) { fail(e); }
  };
  $('#lhu-commit').onclick = async () => {
    if (!(await confirmBox('Simpan ke master', 'Data regulasi & parameter akan ditulis ke master. HPP/harga yang sudah ada tidak ditimpa. Lanjutkan?'))) return;
    try { const r = await call('admin.lhuCommit', { source: $('#lhu-src').value.trim() }); toast(`Impor selesai: ${r.regulasi} regulasi, ${r.parameterDitulis} parameter, ${r.relasi} relasi.`, 'ok', 7000); await reloadMaster(); $('#lhu-commit').disabled = true; } catch (e) { fail(e); }
  };
  try {
    const rows = await call('admin.settings');
    S.setRows = rows;
    $('#set-list').innerHTML = `<div class="tbl-wrap"><table class="tbl"><tr><th>Kunci</th><th>Nilai</th><th>Keterangan</th></tr>${rows.map((r, i) => `<tr><td class="font-mono text-xs whitespace-nowrap">${esc(r.Key)}</td><td class="min-w-[280px]">${r._readonly ? `<span class="font-mono text-xs text-slate-500">${esc(r.Value) || '(belum ada)'}</span>` : r.Key === 'LOGO_FILE_ID' ? `<span class="text-xs text-slate-500">${esc(r.Value) || '(unggah lewat kotak Logo)'}</span>` : `<textarea class="grid-inp" rows="${String(r.Value).includes('\n') ? 3 : 1}" data-si="${i}">${esc(r.Value)}</textarea>`}</td><td class="text-xs text-slate-500">${esc(r.Keterangan)}</td></tr>`).join('')}</table></div>`;
    $$('[data-si]').forEach((t) => (t.oninput = () => { S.setRows[t.dataset.si].Value = t.value; S.setRows[t.dataset.si]._d = 1; }));
    $('#set-save').onclick = async () => { const ch = S.setRows.filter((r) => r._d).map((r) => ({ Key: r.Key, Value: r.Value })); if (!ch.length) return toast('Tidak ada perubahan.', 'info'); try { await call('admin.saveSettings', { rows: ch }); toast('Pengaturan disimpan. Muat ulang aplikasi agar semua berlaku.'); } catch (e) { fail(e); } };
  } catch (e) { fail(e); }
  const drawLU = (list) => { $('#lu-list').innerHTML = `<table class="tbl"><tr><th>Nama</th><th>Email</th><th>Peran</th><th>Cabang</th><th>Status</th></tr>${list.map((u) => `<tr><td>${esc(u.Name)}</td><td>${esc(u.Email)}</td><td>${esc(u.Role)}</td><td>${esc(u.Cabang)}</td><td>${esc(u.Status)}</td></tr>`).join('')}</table>`; };
  call('admin.localUsersList', {}, { silent: true }).then(drawLU).catch(() => {});
  $('#lu-add').onclick = async () => {
    const r = await promptBox('Akun lokal', [{ id: 'Name', label: 'Nama', required: true }, { id: 'Email', label: 'Email', required: true, type: 'email' }, { id: 'Password', label: 'Password (kosongkan bila tidak diubah)', type: 'password' }, { id: 'Role', label: 'Peran (pisahkan koma)', value: 'SALES' }, { id: 'Cabang', label: 'Cabang', value: 'PST' }, { id: 'Status', label: 'Status', type: 'select', options: ['AKTIF', 'NONAKTIF'], value: 'AKTIF' }]);
    if (!r) return;
    try { drawLU(await call('admin.localUsers', { save: r })); toast('Akun disimpan.'); } catch (e) { fail(e); }
  };
  $('#ad-ms').textContent = API.lastMs ? 'Waktu proses server terakhir: ' + API.lastMs + ' ms · API v' + API.versiServer : '';
  $('#ad-cache').onclick = async () => { try { await call('admin.clearCache'); Data.hapusSemua(); await reloadMaster(); toast('Data disegarkan dari spreadsheet.'); } catch (e) { fail(e); } };
  const migTabel = (r) => `<div class="text-xs mb-1">Sumber: <b>${esc(r.sumber)}</b> ${r.dijalankan ? '· <span class="m-green">sudah dijalankan</span>' : '· pratinjau'}</div><div class="tbl-wrap !max-h-60"><table class="tbl"><tr><th>Sheet</th><th class="num">Sumber</th><th class="num">Tambah</th><th class="num">Ubah</th><th class="num">Lewati</th></tr>${r.hasil.map((x) => x.ada ? `<tr><td>${esc(x.sheet)}</td><td class="num">${x.sumber}</td><td class="num">${x.tambah}</td><td class="num">${x.ubah}</td><td class="num">${x.lewati}</td></tr>` : `<tr><td>${esc(x.sheet)}</td><td colspan="4" class="text-slate-400">tidak ada di sumber</td></tr>`).join('')}</table></div>`;
  $('#mg-scan').onclick = async () => { try { const r = await call('admin.migrasiScan', { source: $('#mg-src').value.trim() }); $('#mg-res').innerHTML = migTabel(r); $('#mg-run').disabled = false; } catch (e) { fail(e); } };
  $('#mg-run').onclick = async () => { if (!(await confirmBox('Jalankan migrasi', 'Data dari spreadsheet sumber akan ditambahkan/diperbarui. Spreadsheet sumber tidak diubah. Lanjutkan?'))) return; try { const r = await call('admin.migrasiRun', { source: $('#mg-src').value.trim() }); $('#mg-res').innerHTML = migTabel(r); $('#mg-run').disabled = true; await reloadMaster(); toast('Migrasi selesai.'); } catch (e) { fail(e); } };
  $('#log-load').onclick = async () => { try { const l = await call('admin.log', { limit: 300 }); $('#log-list').innerHTML = `<table class="tbl"><tr><th>Waktu</th><th>Email</th><th>Aksi</th><th>Objek</th></tr>${l.map((x) => `<tr title="${esc(x.Detail)}"><td class="text-xs whitespace-nowrap">${esc(x.Timestamp)}</td><td class="text-xs">${esc(x.Email)}</td><td class="text-xs">${esc(x.Aksi)}</td><td class="text-xs">${esc(x.Objek)}</td></tr>`).join('')}</table>`; } catch (e) { fail(e); } };
}

/* ---------- mulai ---------- */
window.addEventListener('beforeunload', (e) => { if (S.dirty && S.view === 'editor') { e.preventDefault(); e.returnValue = ''; } });
/* =========================================================================
 * ISI BIAYA CEPAT — parameter, paket jasa, komponen biaya sudah terdaftar
 * (dari impor Master LHU); pengguna cukup mengetik angka biayanya.
 *  - Filter "Belum diisi", cari, filter matriks LHU
 *  - Enter / ↓ pindah ke baris berikutnya, ↑ ke atas
 *  - Tempel (Ctrl+V) satu kolom dari Excel → terisi ke bawah otomatis
 *  - Unduh template Excel (daftar sudah lengkap) → isi kolom biaya → unggah
 *  - Simpan hanya mengirim kolom biaya yang berubah (1 panggilan)
 * ======================================================================= */
const BIAYA_TAB = {
  M_Parameter: { label: 'Parameter uji', key: 'ID_Parameter', nama: 'Nama_Parameter', info: ['Satuan', 'Metode_Analisis', 'Pelaksana'], kolom: [['HPP', 'HPP (biaya)', () => S.perms.masterTeknis], ['Harga_Standar', 'Harga jual standar', () => S.perms.masterHarga]] },
  M_Paket_Jasa: { label: 'Paket jasa', key: 'ID_Paket', nama: 'Nama_Paket', info: ['Kategori_CRM', 'Satuan'], kolom: [['HPP', 'HPP (biaya)', () => S.perms.masterTeknis || /MANAGER_SALES|DIREKTUR/.test((S.user.roles || []).join(','))], ['Harga_Standar', 'Harga jual standar', () => S.perms.masterHarga]] },
  M_Komponen_Biaya: { label: 'Komponen biaya (operasional)', key: 'Kode', nama: 'Nama', info: ['Kelompok', 'Satuan_1', 'Tipe'], kolom: [['Tarif_HPP', 'Tarif biaya', (d) => d.canEdit], ['Harga_Jual_Standar', 'Harga jual standar', (d) => d.canEdit]] }
};
S.by = { table: 'M_Parameter', f: { kosong: true, q: '', mat: '' }, ubah: {}, data: null };
VIEW_MUAT.biaya = () => [['master.table', { table: S.by.table }]];

/** Matriks LHU tempat sebuah parameter dipakai (dari tautan regulasi-parameter). */
function matriksParameter() {
  if (S.idx._matPar) return S.idx._matPar;
  const m = {};
  Object.keys(S.idx.rp).forEach((idReg) => {
    const reg = S.idx.reg[idReg]; if (!reg) return;
    S.idx.rp[idReg].forEach((x) => { (m[x.id] = m[x.id] || new Set()).add(reg.Kode_Matriks); });
  });
  Object.keys(m).forEach((k) => (m[k] = [...m[k]].filter(Boolean).sort()));
  return (S.idx._matPar = m);
}
function kolomBiaya() { const t = BIAYA_TAB[S.by.table]; return t.kolom.filter(([, , boleh]) => boleh(S.by.data || {})); }
function nilaiBiaya(r, c) { const u = S.by.ubah[r[BIAYA_TAB[S.by.table].key]]; return u && c in u ? u[c] : r[c]; }
function barisBiaya() {
  const t = BIAYA_TAB[S.by.table], f = S.by.f, q = f.q.toLowerCase(), kol = t.kolom.map((k) => k[0]), mp = S.by.table === 'M_Parameter' ? matriksParameter() : null;
  return (S.by.data ? S.by.data.rows : []).filter((r) => {
    if (r.Aktif === 'N') return false;
    if (f.kosong && kol.every((c) => Number(nilaiBiaya(r, c)) > 0) && !S.by.ubah[r[t.key]]) return false;
    if (f.mat && !(mp[r[t.key]] || []).includes(f.mat)) return false;
    if (q && !(String(r[t.nama]) + ' ' + t.info.map((i) => r[i]).join(' ') + ' ' + r[t.key]).toLowerCase().includes(q)) return false;
    return true;
  });
}

async function renderBiaya(tabel) {
  if (tabel && tabel !== S.by.table) { if (Object.keys(S.by.ubah).length && !(await confirmBox('Pindah tab', 'Ada perubahan yang belum disimpan. Buang perubahan?'))) return; S.by.table = tabel; S.by.ubah = {}; S.by.f.mat = ''; }
  const el = $('#view-biaya');
  el.innerHTML = `<div class="card p-4 mb-3 bg-gradient-to-r from-blue-50 to-emerald-50 dark:from-slate-900 dark:to-slate-900">
      <div class="font-semibold">💰 Isi biaya cepat</div>
      <div class="text-xs text-slate-600 dark:text-slate-400 mt-1">Daftar parameter sudah lengkap dari Master LHU. Anda cukup <b>mengetik angka biayanya</b>. Tekan <b>Enter</b> untuk turun ke baris berikutnya, atau <b>tempel satu kolom dari Excel</b> (Ctrl+V) dan angka akan terisi ke bawah otomatis.</div></div>
    <div class="card p-3 mb-3 flex gap-2 overflow-x-auto">${Object.entries(BIAYA_TAB).map(([k, v]) => `<button class="pill ${S.by.table === k ? 'on' : ''}" data-bt="${k}">${v.label}</button>`).join('')}</div>
    <div id="by-body"><div class="card p-4"><div class="skeleton h-40"></div></div></div>`;
  $$('[data-bt]').forEach((b) => (b.onclick = () => renderBiaya(b.dataset.bt)));
  try {
    const d = await call('master.table', { table: S.by.table });
    if (S.view !== 'biaya') return;
    S.by.data = d;
    gambarBiaya();
  } catch (e) { fail(e); }
}

function gambarBiaya(fokus) {
  const t = BIAYA_TAB[S.by.table], d = S.by.data, f = S.by.f, kol = kolomBiaya(), semua = d.rows.filter((r) => r.Aktif !== 'N');
  const kolUtama = t.kolom[0][0], terisi = semua.filter((r) => Number(nilaiBiaya(r, kolUtama)) > 0).length;
  const rows = barisBiaya(), tampil = rows.slice(0, 400), nUbah = Object.keys(S.by.ubah).length, mp = S.by.table === 'M_Parameter' ? matriksParameter() : null;
  const persen = semua.length ? Math.round((terisi / semua.length) * 100) : 0;
  $('#by-body').innerHTML = `<div class="card p-3 mb-3">
      <div class="flex flex-wrap items-center gap-2">
        <input class="inp inp-sm !w-60" id="by-q" placeholder="Cari nama / satuan / metode..." value="${esc(f.q)}">
        ${mp ? `<select class="inp inp-sm !w-44" id="by-mat"><option value="">Semua matriks</option>${S.master.matriks.map((m) => `<option value="${esc(m.Kode_Matriks)}" ${f.mat === m.Kode_Matriks ? 'selected' : ''}>${esc(m.Kode_Matriks)} · ${esc(m.Nama_Matriks)}</option>`).join('')}</select>` : ''}
        <label class="text-xs inline-flex items-center gap-1.5 px-2"><input type="checkbox" id="by-kosong" ${f.kosong ? 'checked' : ''}> Hanya yang belum diisi</label>
        <span class="flex-1"></span>
        <button class="btn text-xs" id="by-tpl">⬇ Unduh template Excel</button>
        ${kol.length ? '<label class="btn text-xs cursor-pointer">⬆ Unggah template terisi<input type="file" id="by-imp" accept=".xlsx,.xls,.csv" class="hidden"></label>' : ''}
      </div>
      <div class="mt-3 flex items-center gap-3"><div class="flex-1 h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden"><div class="h-full bg-emerald-500 transition-all" style="width:${persen}%"></div></div>
        <div class="text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap"><b>${terisi}</b> dari ${semua.length} sudah ada ${esc(t.kolom[0][1].split(' (')[0])} (${persen}%)</div></div>
    </div>
    ${!kol.length ? '<div class="text-xs text-amber-700 mb-2">Peran Anda hanya bisa melihat. Pengisian biaya oleh Manajer Teknis / peran master harga.</div>' : ''}
    <div class="card p-1"><div class="tbl-wrap !max-h-[62vh]"><table class="tbl" id="by-tbl"><thead><tr><th class="w-10">#</th><th>Nama</th>${t.info.map((i) => `<th>${esc(i.replace(/_/g, ' '))}</th>`).join('')}${mp ? '<th>Matriks</th>' : ''}${t.kolom.map(([c, l]) => `<th class="num min-w-[150px]">${esc(l)}</th>`).join('')}</tr></thead><tbody>
    ${tampil.length ? tampil.map((r, i) => { const id = r[t.key]; return `<tr data-id="${esc(id)}" class="${S.by.ubah[id] ? 'dirty' : ''}"><td class="text-slate-400">${i + 1}</td><td class="font-medium">${esc(r[t.nama])}<div class="text-[10px] text-slate-400">${esc(id)}</div></td>${t.info.map((c) => `<td class="text-xs">${esc(r[c])}</td>`).join('')}${mp ? `<td class="text-[10px]">${(mp[id] || []).map((m) => `<span class="tag text-slate-500 mr-0.5">${esc(m)}</span>`).join('')}</td>` : ''}
      ${t.kolom.map(([c]) => { const v = nilaiBiaya(r, c), bisa = kol.some((k) => k[0] === c); return bisa ? `<td class="!py-1"><input class="grid-inp num by-inp ${Number(v) > 0 ? '' : 'bg-amber-50 dark:bg-amber-900/20'}" inputmode="numeric" data-c="${c}" data-r="${i}" value="${v !== '' && v != null && Number(v) !== 0 ? nf(v) : ''}" placeholder="0"></td>` : `<td class="num text-slate-500">${v ? nf(v) : '—'}</td>`; }).join('')}</tr>`; }).join('')
      : `<tr><td colspan="9" class="text-center text-sm text-slate-500 py-10">${!semua.length ? (S.by.table === 'M_Parameter' ? '📥 Daftar parameter masih kosong karena <b>Master LHU belum diimpor</b>.<br>Buka <b>Superadmin → Impor Master LHU</b>, tempel link Google Sheet Master LHU, klik <b>1. Pratinjau</b> lalu <b>2. Simpan ke master</b>.' : 'Belum ada data di tabel ini.') : f.kosong ? '🎉 Semua sudah terisi. Hapus centang "Hanya yang belum diisi" untuk melihat semua.' : 'Tidak ada data yang cocok.'}</td></tr>`}
    </tbody></table></div>${rows.length > tampil.length ? `<div class="text-xs text-center text-slate-500 p-2">Menampilkan 400 dari ${rows.length}. Persempit dengan pencarian atau filter matriks.</div>` : ''}</div>
    <div id="by-bar" class="${nUbah ? '' : 'hidden'} sticky bottom-3 mt-3 z-20"><div class="card p-3 flex items-center gap-3 shadow-lg border-emerald-200"><span class="text-sm"><b id="by-n">${nUbah}</b> biaya diubah, belum disimpan</span><span class="flex-1"></span><button class="btn text-xs" id="by-batal">Batal</button><button class="btn-green" id="by-save">💾 Simpan semua</button></div></div>`;

  let tq; $('#by-q').oninput = (e) => { clearTimeout(tq); tq = setTimeout(() => { S.by.f.q = e.target.value; gambarBiaya('#by-q'); }, 250); };
  if ($('#by-mat')) $('#by-mat').onchange = (e) => { S.by.f.mat = e.target.value; gambarBiaya(); };
  $('#by-kosong').onchange = (e) => { S.by.f.kosong = e.target.checked; gambarBiaya(); };
  $('#by-tpl').onclick = unduhTemplateBiaya;
  if ($('#by-imp')) $('#by-imp').onchange = (e) => unggahTemplateBiaya(e.target.files[0]);
  if ($('#by-save')) $('#by-save').onclick = simpanBiaya;
  if ($('#by-batal')) $('#by-batal').onclick = () => { S.by.ubah = {}; gambarBiaya(); };
  const tb = $('#by-tbl');
  tb.oninput = (e) => { if (e.target.classList.contains('by-inp')) catatBiaya(e.target); };
  tb.onchange = (e) => { const x = e.target; if (x.classList.contains('by-inp') && x.value.trim() !== '') x.value = nf(pnum(x.value)); };
  tb.onkeydown = (e) => {
    const x = e.target; if (!x.classList.contains('by-inp')) return;
    const arah = e.key === 'Enter' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    if (!arah) return;
    e.preventDefault();
    const n = tb.querySelector(`.by-inp[data-c="${x.dataset.c}"][data-r="${Number(x.dataset.r) + arah}"]`);
    if (n) { n.focus(); n.select(); }
  };
  tb.onpaste = (e) => {
    const x = e.target; if (!x.classList.contains('by-inp')) return;
    const teks = (e.clipboardData || window.clipboardData).getData('text');
    if (!/[\n\t]/.test(teks.trim())) return;                                   // satu angka: tempel biasa
    e.preventDefault();
    const baris = teks.replace(/\r/g, '').replace(/\n$/, '').split('\n'), kolom = kol.map((k) => k[0]), c0 = kolom.indexOf(x.dataset.c);
    let n = 0;
    baris.forEach((b, i) => b.split('\t').forEach((sel, j) => {
      const c = kolom[c0 + j]; if (!c) return;
      const inp = tb.querySelector(`.by-inp[data-c="${c}"][data-r="${Number(x.dataset.r) + i}"]`); if (!inp) return;
      inp.value = sel.trim() === '' ? '' : nf(pnum(sel)); catatBiaya(inp); n++;
    }));
    toast(`${n} sel terisi dari tempelan. Periksa lalu klik Simpan semua.`, 'info');
  };
  if (fokus) { const q = $(fokus); if (q) { q.focus(); q.setSelectionRange(99, 99); } }
}

function catatBiaya(inp) {
  const t = BIAYA_TAB[S.by.table], tr = inp.closest('tr'), id = tr.dataset.id, c = inp.dataset.c;
  const r = S.by.data.rows.find((x) => String(x[t.key]) === id); if (!r) return;
  const v = inp.value.trim() === '' ? '' : pnum(inp.value);
  const u = S.by.ubah[id] = S.by.ubah[id] || {};
  if (String(v) === String(r[c] === undefined ? '' : r[c]) || (Number(v) === Number(r[c]) && v !== '')) delete u[c]; else u[c] = v;
  if (!Object.keys(u).length) delete S.by.ubah[id];
  tr.classList.toggle('dirty', !!S.by.ubah[id]);
  inp.classList.toggle('bg-amber-50', !(Number(v) > 0));
  const n = Object.keys(S.by.ubah).length; $('#by-n').textContent = n; $('#by-bar').classList.toggle('hidden', !n);
}

async function simpanBiaya() {
  const t = BIAYA_TAB[S.by.table], ids = Object.keys(S.by.ubah);
  if (!ids.length) return;
  const rows = ids.map((id) => Object.assign({ [t.key]: id }, S.by.ubah[id]));
  const btn = $('#by-save'); btn.disabled = true; btn.innerHTML = '<span class="spinner !w-4 !h-4 !border-white/40 !border-t-white"></span> Menyimpan...';
  try {
    const res = await call('master.save', { table: S.by.table, rows }, { sesudah: [['master.table', { table: S.by.table }], ['app.bootstrap', {}]] });
    S.by.ubah = {};
    toast(`Tersimpan: ${res.updated} biaya diperbarui.`);
    const b = Data.c[Data.kunci('app.bootstrap', {})]; if (b) { S.master = b.d.master; buildIndex(); }
    S.by.data = await call('master.table', { table: S.by.table });
    gambarBiaya();
  } catch (e) { fail(e); btn.disabled = false; btn.textContent = '💾 Simpan semua'; }
}

async function unduhTemplateBiaya() {
  const t = BIAYA_TAB[S.by.table], mp = S.by.table === 'M_Parameter' ? matriksParameter() : null;
  const rows = barisBiaya().map((r) => {
    const o = { [t.key]: r[t.key], Nama: r[t.nama] };
    t.info.forEach((i) => (o[i] = r[i]));
    if (mp) o.Matriks = (mp[r[t.key]] || []).join(', ');
    t.kolom.forEach(([c]) => { const v = nilaiBiaya(r, c); o[c] = Number(v) > 0 ? Number(v) : ''; });
    return o;
  });
  await exportXlsx(rows, 'Template_Biaya_' + t.label.split(' ')[0] + '_' + new Date().toISOString().slice(0, 10), 'Isi Biaya');
  toast('Isi hanya kolom biaya (angka saja), jangan ubah kolom pertama. Lalu klik "Unggah template terisi".', 'info', 7000);
}

async function unggahTemplateBiaya(file) {
  if (!file) return;
  const t = BIAYA_TAB[S.by.table], kol = kolomBiaya().map((k) => k[0]);
  try { await muatPustaka('xlsx'); } catch (e) { return fail(e); }
  const wb = XLSX.read(await file.arrayBuffer());
  const json = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' });
  const byId = {}, byNama = {};
  S.by.data.rows.forEach((r) => { byId[String(r[t.key])] = r; byNama[(String(r[t.nama]) + '|' + String(r.Satuan || r.Satuan_1 || '')).toLowerCase()] = r; });
  let cocok = 0, ubah = 0; const tak = [];
  json.forEach((j) => {
    const r = byId[String(j[t.key] || '').trim()] || byNama[(String(j.Nama || j[t.nama] || '') + '|' + String(j.Satuan || j.Satuan_1 || '')).toLowerCase()];
    if (!r) { if (j.Nama || j[t.key]) tak.push(j.Nama || j[t.key]); return; }
    cocok++;
    kol.forEach((c) => {
      if (j[c] === undefined || String(j[c]).trim() === '') return;                 // sel kosong = tidak diubah
      const v = typeof j[c] === 'number' ? j[c] : pnum(j[c]);
      if (Number(v) === Number(r[c])) return;
      const id = String(r[t.key]); (S.by.ubah[id] = S.by.ubah[id] || {})[c] = v; ubah++;
    });
  });
  S.by.f.kosong = false; S.by.f.q = '';
  gambarBiaya();
  toast(`${cocok} baris cocok, ${ubah} biaya berubah${tak.length ? `, ${tak.length} tidak dikenali (${tak.slice(0, 3).join(', ')}${tak.length > 3 ? ', …' : ''})` : ''}. Periksa yang berwarna kuning lalu klik Simpan semua.`, tak.length ? 'warn' : 'info', 9000);
}

let _aktif = Date.now();
['pointerdown', 'keydown'].forEach((ev) => document.addEventListener(ev, () => (_aktif = Date.now()), { passive: true }));
(function poll() { setTimeout(() => { if (S.user && document.visibilityState === 'visible') refreshPending(); poll(); }, Date.now() - _aktif > 120000 ? 180000 : 60000); })();
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && S.user) API.hangatkan('kembali'); });
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
boot();
