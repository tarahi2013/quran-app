'use strict';

// ── State ──────────────────────────────────────────────────────
const STATE = {
  currentPage: 1,    // 1 = Fatiha (الف), 2–604 = pages 1–603
  totalPages: 604,
  fontSize: 28,
  bookmarks: [],
  pageAyahOverrides: {}, // { pageNum: { ayahStart, ayahEnd } } for admin moves
  lastPage: 1,
};

// ── Storage ────────────────────────────────────────────────────
function save() {
  localStorage.setItem('quran_state', JSON.stringify({
    currentPage: STATE.currentPage,
    fontSize: STATE.fontSize,
    bookmarks: STATE.bookmarks,
    pageAyahOverrides: STATE.pageAyahOverrides,
  }));
}

function load() {
  try {
    const d = JSON.parse(localStorage.getItem('quran_state') || '{}');
    if (d.currentPage) STATE.currentPage = d.currentPage;
    if (d.fontSize) STATE.fontSize = d.fontSize;
    if (d.bookmarks) STATE.bookmarks = d.bookmarks;
    if (d.pageAyahOverrides) STATE.pageAyahOverrides = d.pageAyahOverrides;
  } catch(e) {}
}

// ── API: Fetch real Quran text ─────────────────────────────────
const QURAN_API = 'https://api.alquran.cloud/v1';
const CACHE = {};

async function fetchPageVerses(surahId, start, end) {
  const key = `${surahId}_${start}_${end}`;
  if (CACHE[key]) return CACHE[key];
  
  try {
    // Fetch surah edition uthmani
    const url = `${QURAN_API}/surah/${surahId}/quran-uthmani`;
    const r = await fetch(url);
    const json = await r.json();
    if (json.code === 200) {
      const allAyahs = json.data.ayahs;
      const result = allAyahs.filter(a => a.numberInSurah >= start && a.numberInSurah <= end);
      CACHE[key] = result;
      return result;
    }
  } catch(e) {
    console.warn('API fetch failed, using fallback', e);
  }
  return null;
}

async function fetchSurahInfo(surahId) {
  const key = `surah_${surahId}`;
  if (CACHE[key]) return CACHE[key];
  try {
    const r = await fetch(`${QURAN_API}/surah/${surahId}`);
    const j = await r.json();
    if (j.code === 200) { CACHE[key] = j.data; return j.data; }
  } catch(e) {}
  return null;
}

// ── Page Map Lookup ────────────────────────────────────────────
function getPageData(pageNum) {
  // Check user overrides first
  if (STATE.pageAyahOverrides[pageNum]) {
    const ov = STATE.pageAyahOverrides[pageNum];
    const base = QURAN_PAGES_MAP.find(p => p.p === pageNum) || {};
    return { ...base, ...ov };
  }
  const found = QURAN_PAGES_MAP.find(p => p.p === pageNum);
  if (found) return found;
  // Fallback for pages > 346: generate approximate
  return generateApproxPageData(pageNum);
}

function generateApproxPageData(pageNum) {
  // Approximate mapping for high page numbers
  // Last surah starts at page 562-604
  const surahs = QURAN_DATA.surahs;
  for (let i = surahs.length - 1; i >= 0; i--) {
    if (surahs[i].page <= pageNum) {
      const s = surahs[i];
      const pagesInSurah = pageNum - s.page;
      const approxStart = Math.min(1 + pagesInSurah * 10, s.verses);
      return {
        p: pageNum,
        s: s.id,
        aStart: approxStart,
        aEnd: Math.min(approxStart + 12, s.verses),
        label: String(pageNum - 1)
      };
    }
  }
  return { p: pageNum, s: 114, aStart: 1, aEnd: 6, label: String(pageNum - 1) };
}

// ── Page Label ─────────────────────────────────────────────────
function getPageLabel(pageNum) {
  if (pageNum === 1) return 'الف';
  return String(pageNum - 1);
}

// ── Render ─────────────────────────────────────────────────────
let renderAbort = null;

async function renderPage(pageNum) {
  if (renderAbort) renderAbort();
  let aborted = false;
  renderAbort = () => { aborted = true; };

  STATE.currentPage = pageNum;
  save();

  // Update UI chrome
  document.getElementById('page-display').textContent = getPageLabel(pageNum);
  document.getElementById('prev-btn').disabled = pageNum <= 1;
  document.getElementById('next-btn').disabled = pageNum >= STATE.totalPages;

  const pct = ((pageNum - 1) / (STATE.totalPages - 1)) * 100;
  document.getElementById('progress-fill').style.width = pct + '%';

  const content = document.getElementById('page-content');
  content.classList.remove('fatiha-page');
  content.innerHTML = '<div class="loading-verse">جاري التحميل...</div>';

  if (pageNum === 1) {
    renderFatiha();
    return;
  }

  const pd = getPageData(pageNum);
  const surah = QURAN_DATA.surahs.find(s => s.id === pd.s) || QURAN_DATA.surahs[0];

  // Update header
  document.getElementById('surah-name').textContent = surah.name;
  document.getElementById('surah-sub').textContent = `${surah.nameEn} • آیات ${pd.aStart}–${pd.aEnd}`;
  
  const juzNum = surah.juz || '';
  document.getElementById('juz-info').textContent = juzNum ? `جزء ${juzNum}` : '';

  // Fetch real verses
  const verses = await fetchPageVerses(pd.s, pd.aStart, pd.aEnd);
  if (aborted) return;

  const html = [];
  
  // Show surah header if starting from verse 1
  if (pd.aStart === 1) {
    const isTawbah = pd.s === 9;
    html.push(`
      <div class="surah-header">
        <div class="surah-header-name">${surah.name}</div>
        <div class="surah-header-info">Surah ${surah.id} • ${surah.nameEn}</div>
        ${!isTawbah ? `<div class="bismillah">بِسْمِ ٱللَّهِ ٱلرَّحْمَـٰنِ ٱلرَّحِيمِ</div>` : ''}
      </div>
    `);
  }

  if (verses && verses.length > 0) {
    for (const v of verses) {
      const isBookmarked = STATE.bookmarks.some(b => b.surah === pd.s && b.verse === v.numberInSurah);
      html.push(`
        <div class="verse-block${isBookmarked ? ' bookmarked' : ''}"
             data-surah="${pd.s}" data-verse="${v.numberInSurah}"
             onclick="selectVerse(this)">
          <div class="verse-text" style="font-size:${STATE.fontSize}px">
            ${v.text}
            <span class="verse-number">${arabicNum(v.numberInSurah)}</span>
          </div>
          <div class="verse-footer">
            <button class="verse-action" onclick="event.stopPropagation(); toggleBookmark(${pd.s}, ${v.numberInSurah}, '${surah.name}', ${pageNum})">
              ${isBookmarked ? '🔖 حذف' : '🔖 حفظ'}
            </button>
            <button class="verse-action" onclick="event.stopPropagation(); copyVerse('${escapeStr(v.text)}')">📋 نسخ</button>
          </div>
        </div>
      `);
    }
  } else {
    // Fallback: show verse reference without API
    html.push(`
      <div class="verse-block">
        <div class="verse-text" style="font-size:${STATE.fontSize}px">
          سورة ${surah.name} — آیات ${pd.aStart} تا ${pd.aEnd}
        </div>
        <div style="text-align:center;margin-top:12px;font-size:13px;color:var(--gold-dim);direction:ltr">
          No internet connection. Connect to load Quran text.
        </div>
      </div>
    `);
  }

  if (aborted) return;
  content.innerHTML = html.join('');
  content.scrollTop = 0;
}

function renderFatiha() {
  const content = document.getElementById('page-content');
  content.classList.add('fatiha-page');

  document.getElementById('surah-name').textContent = 'الفاتحة';
  document.getElementById('surah-sub').textContent = 'Al-Fatiha • ٧ آیات';
  document.getElementById('juz-info').textContent = 'جزء ١';

  const verses = [
    { n: 1, t: 'بِسْمِ ٱللَّهِ ٱلرَّحْمَـٰنِ ٱلرَّحِيمِ' },
    { n: 2, t: 'ٱلْحَمْدُ لِلَّهِ رَبِّ ٱلْعَـٰلَمِينَ' },
    { n: 3, t: 'ٱلرَّحْمَـٰنِ ٱلرَّحِيمِ' },
    { n: 4, t: 'مَـٰلِكِ يَوْمِ ٱلدِّينِ' },
    { n: 5, t: 'إِيَّاكَ نَعْبُدُ وَإِيَّاكَ نَسْتَعِينُ' },
    { n: 6, t: 'ٱهْدِنَا ٱلصِّرَٰطَ ٱلْمُسْتَقِيمَ' },
    { n: 7, t: 'صِرَٰطَ ٱلَّذِينَ أَنْعَمْتَ عَلَيْهِمْ غَيْرِ ٱلْمَغْضُوبِ عَلَيْهِمْ وَلَا ٱلضَّآلِّينَ' },
  ];

  content.innerHTML = `
    <div class="fatiha-frame">
      <div class="fatiha-crown">☪</div>
      <div class="fatiha-title">سورة الفاتحة</div>
      <div class="fatiha-subtitle">Al-Fatiha • Surah 1 • 7 verses</div>
      <div class="fatiha-divider"></div>
      ${verses.map(v => `
        <div class="fatiha-verse" style="font-size:${STATE.fontSize}px"
             onclick="toggleBookmark(1, ${v.n}, 'الفاتحة', 1)">
          ${v.t}
          <small style="font-size:14px;color:var(--gold);margin-right:6px">${arabicNum(v.n)}</small>
        </div>
      `).join('')}
    </div>
  `;
}

// ── Verse actions ──────────────────────────────────────────────
function selectVerse(el) {
  document.querySelectorAll('.verse-block.selected').forEach(e => {
    if (e !== el) e.classList.remove('selected');
  });
  el.classList.toggle('selected');
}

function toggleBookmark(surahId, verseNum, surahName, pageNum) {
  const idx = STATE.bookmarks.findIndex(b => b.surah === surahId && b.verse === verseNum);
  if (idx >= 0) {
    STATE.bookmarks.splice(idx, 1);
    showToast('تم حذف العلامة');
  } else {
    STATE.bookmarks.push({ surah: surahId, verse: verseNum, surahName, pageNum, ts: Date.now() });
    showToast('تم حفظ العلامة 🔖');
  }
  save();
  // Refresh current verse block
  const block = document.querySelector(`.verse-block[data-surah="${surahId}"][data-verse="${verseNum}"]`);
  if (block) {
    const isNow = STATE.bookmarks.some(b => b.surah === surahId && b.verse === verseNum);
    block.classList.toggle('bookmarked', isNow);
    const btn = block.querySelector('.verse-action');
    if (btn) btn.textContent = isNow ? '🔖 حذف' : '🔖 حفظ';
  }
}

function copyVerse(text) {
  navigator.clipboard?.writeText(text).then(() => showToast('تم النسخ 📋'));
}

// ── Navigation ─────────────────────────────────────────────────
function goPage(n) {
  n = Math.max(1, Math.min(STATE.totalPages, n));
  if (n === STATE.currentPage) return;
  renderPage(n);
}

function prevPage() { goPage(STATE.currentPage - 1); }
function nextPage() { goPage(STATE.currentPage + 1); }

// ── Page number click → goto dialog ───────────────────────────
function showGotoPage() {
  const label = getPageLabel(STATE.currentPage);
  const input = prompt(`رفتن به صفحه:\n(الف = صفحه اول، ۱ تا ۶۰۳)\nصفحه فعلی: ${label}`, label === 'الف' ? '1' : label);
  if (!input) return;
  const trimmed = input.trim();
  if (trimmed === 'الف' || trimmed === 'ا' || trimmed === '0') {
    goPage(1);
  } else {
    const n = parseInt(trimmed);
    if (!isNaN(n) && n >= 1 && n <= 603) {
      goPage(n + 1); // offset: label 1 = actual page 2
    }
  }
}

// ── Swipe gesture ──────────────────────────────────────────────
let touchStartX = 0, touchStartY = 0;

document.addEventListener('touchstart', e => {
  touchStartX = e.touches[0].clientX;
  touchStartY = e.touches[0].clientY;
}, { passive: true });

document.addEventListener('touchend', e => {
  const dx = e.changedTouches[0].clientX - touchStartX;
  const dy = e.changedTouches[0].clientY - touchStartY;
  if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) {
    // RTL: swipe right = previous (older), swipe left = next (newer)
    if (dx > 0) prevPage();
    else nextPage();
  }
}, { passive: true });

// ── Search ─────────────────────────────────────────────────────
function openSearch() {
  document.getElementById('search-modal').classList.add('open');
  setTimeout(() => document.getElementById('search-input').focus(), 300);
  renderSearchResults('');
}

function closeSearch() {
  document.getElementById('search-modal').classList.remove('open');
}

function renderSearchResults(query) {
  const list = document.getElementById('search-list');
  const q = query.toLowerCase().trim();
  const results = q
    ? QURAN_DATA.surahs.filter(s =>
        s.name.includes(query) ||
        s.nameEn.toLowerCase().includes(q) ||
        String(s.id).includes(q)
      )
    : QURAN_DATA.surahs;

  list.innerHTML = results.map(s => `
    <div class="search-result" onclick="goToSurah(${s.id}); closeSearch();">
      <div class="search-result-name">
        <span style="color:var(--gold-dim);font-size:14px;margin-left:8px">${arabicNum(s.id)}</span>
        ${s.name}
      </div>
      <div class="search-result-num">صفحه ${s.page === 1 ? 'الف' : s.page - 1}</div>
    </div>
  `).join('');
}

function goToSurah(surahId) {
  const s = QURAN_DATA.surahs.find(x => x.id === surahId);
  if (s) goPage(s.page);
}

// ── Bookmarks ──────────────────────────────────────────────────
function openBookmarks() {
  document.getElementById('bookmark-modal').classList.add('open');
  renderBookmarks();
}

function closeBookmarks() {
  document.getElementById('bookmark-modal').classList.remove('open');
}

function renderBookmarks() {
  const list = document.getElementById('bookmark-list');
  if (STATE.bookmarks.length === 0) {
    list.innerHTML = `
      <div class="empty-state">
        <div class="icon">🔖</div>
        <p>هنوز هیچ بوکمارکی ذخیره نشده<br><small>روی آیه‌ای بزنید و 🔖 را انتخاب کنید</small></p>
      </div>`;
    return;
  }
  list.innerHTML = STATE.bookmarks
    .sort((a, b) => b.ts - a.ts)
    .map(b => `
      <div class="bookmark-item">
        <div class="bookmark-info" onclick="goPage(${b.pageNum}); closeBookmarks();">
          <div class="bookmark-title">${b.surahName} آیه ${arabicNum(b.verse)}</div>
          <div class="bookmark-sub">صفحه ${getPageLabel(b.pageNum)}</div>
        </div>
        <button class="bookmark-del" onclick="removeBookmark(${b.surah}, ${b.verse})">✕</button>
      </div>
    `).join('');
}

function removeBookmark(surahId, verseNum) {
  STATE.bookmarks = STATE.bookmarks.filter(b => !(b.surah === surahId && b.verse === verseNum));
  save();
  renderBookmarks();
  showToast('حذف شد');
}

// ── Admin Panel ────────────────────────────────────────────────
function openAdmin() {
  document.getElementById('admin-modal').classList.add('open');
  renderAdminPage();
}

function closeAdmin() {
  document.getElementById('admin-modal').classList.remove('open');
}

function renderAdminPage() {
  const pd = getPageData(STATE.currentPage);
  document.getElementById('admin-page-label').textContent = getPageLabel(STATE.currentPage);
  document.getElementById('admin-surah-in').value = pd.s || '';
  document.getElementById('admin-start-in').value = pd.aStart || '';
  document.getElementById('admin-end-in').value = pd.aEnd || '';
  document.getElementById('admin-font-slider').value = STATE.fontSize;
  document.getElementById('admin-font-val').textContent = STATE.fontSize + 'px';
}

function applyAdminPageOverride() {
  const surah = parseInt(document.getElementById('admin-surah-in').value);
  const start = parseInt(document.getElementById('admin-start-in').value);
  const end = parseInt(document.getElementById('admin-end-in').value);
  if (isNaN(surah) || isNaN(start) || isNaN(end)) {
    showToast('مقادیر نامعتبر'); return;
  }
  if (surah < 1 || surah > 114 || start < 1 || end < start) {
    showToast('خطا در مقادیر'); return;
  }
  STATE.pageAyahOverrides[STATE.currentPage] = { s: surah, aStart: start, aEnd: end };
  save();
  showToast('تغییرات ذخیره شد ✓');
  closeAdmin();
  renderPage(STATE.currentPage);
}

function resetPageOverride() {
  delete STATE.pageAyahOverrides[STATE.currentPage];
  save();
  showToast('بازگشت به پیش‌فرض');
  renderAdminPage();
  renderPage(STATE.currentPage);
}

function applyFontSize(val) {
  STATE.fontSize = parseInt(val);
  document.getElementById('admin-font-val').textContent = val + 'px';
  document.querySelectorAll('.verse-text, .fatiha-verse').forEach(el => {
    el.style.fontSize = val + 'px';
  });
  save();
}

// ── Jump to page ───────────────────────────────────────────────
function openGoto() {
  document.getElementById('goto-modal').classList.add('open');
  const inp = document.getElementById('goto-input');
  const lbl = getPageLabel(STATE.currentPage);
  inp.value = lbl === 'الف' ? '' : lbl;
  setTimeout(() => inp.focus(), 300);
}

function closeGoto() { document.getElementById('goto-modal').classList.remove('open'); }

function submitGoto() {
  const v = document.getElementById('goto-input').value.trim();
  if (v === 'الف' || v === 'ا' || v === '0') { goPage(1); closeGoto(); return; }
  const n = parseInt(v);
  if (!isNaN(n) && n >= 1 && n <= 603) {
    goPage(n + 1);
    closeGoto();
  } else {
    showToast('شماره صفحه باید بین ۱ تا ۶۰۳ باشد');
  }
}

// ── Toast ──────────────────────────────────────────────────────
let toastTimer;
function showToast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
}

// ── Helpers ────────────────────────────────────────────────────
function arabicNum(n) {
  return String(n).replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[d]);
}

function escapeStr(s) {
  return s.replace(/'/g, "\\'").replace(/"/g, '&quot;');
}

// ── Keyboard ───────────────────────────────────────────────────
document.addEventListener('keydown', e => {
  if (document.querySelector('.modal-overlay.open')) {
    if (e.key === 'Escape') document.querySelectorAll('.modal-overlay.open').forEach(m => m.classList.remove('open'));
    return;
  }
  if (e.key === 'ArrowRight' || e.key === 'ArrowUp') prevPage();
  if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') nextPage();
  if (e.key === 'g' || e.key === 'G') openGoto();
});

// ── Close modal on overlay click ───────────────────────────────
document.querySelectorAll('.modal-overlay').forEach(overlay => {
  overlay.addEventListener('click', e => {
    if (e.target === overlay) overlay.classList.remove('open');
  });
});

// ── Service Worker ─────────────────────────────────────────────
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

// ── Init ───────────────────────────────────────────────────────
load();
document.getElementById('admin-font-slider')?.addEventListener('input', function() {
  applyFontSize(this.value);
});
document.getElementById('search-input')?.addEventListener('input', function() {
  renderSearchResults(this.value);
});
document.getElementById('goto-input')?.addEventListener('keydown', function(e) {
  if (e.key === 'Enter') submitGoto();
});

renderPage(STATE.currentPage);
