// 화면 ⑥ PDF 출력  #/trip/:tripId/pdf
import * as db from '../db.js';
import { buildTripPdf, estimatePages, PER_PAGE_OPTIONS } from '../pdf.js';
import { shareFile, formatBytes } from '../share.js';
import { formatDate } from '../util.js';
import { html, el, topbar, icons, toast, showError } from '../ui/common.js';

export async function render(ctx) {
  const trip = await db.getTrip(ctx.params.tripId);
  if (!trip) {
    toast('출장을 찾을 수 없습니다');
    ctx.router.replace('/', { force: true });
    return null;
  }
  const [expenses, thumbs, settings] = await Promise.all([
    db.listExpenses(trip.id), db.getTripThumbs(trip.id), db.getSettings(),
  ]);
  const counts = new Map(expenses.map(e => [e.id, thumbs.get(e.id)?.count || 0]));
  const photoCount = [...counts.values()].reduce((a, b) => a + b, 0);

  let perPage = PER_PAGE_OPTIONS.includes(settings.pdfPerPage) ? settings.pdfPerPage : 2;
  let cover = settings.pdfCover !== false;
  let result = null;     // { blob, fileName, pageCount }
  let building = false;

  const root = el(html`<div class="screen">
    ${topbar({ title: 'PDF 출력', back: true })}
    <main class="content">
      <section class="card">
        <div style="font-weight:700;font-size:17px">${trip.name}</div>
        <div class="hint" style="margin:2px 0 0">${formatDate(trip.startDate)} ~ ${formatDate(trip.endDate)}</div>
        <div style="margin-top:10px">영수증 <b>${expenses.length}건</b> · 사진 <b>${photoCount}장</b> · 예상 <b data-slot="pages"></b></div>
      </section>

      ${expenses.length === 0 ? html`<div class="empty"><p>영수증이 없습니다</p></div>` : html`
      <form class="form" style="margin-top:18px" onsubmit="return false">
        <div class="field">
          <label class="lb">한 페이지에 넣을 영수증 사진</label>
          <div class="seg" role="radiogroup">
            ${PER_PAGE_OPTIONS.map(n => html`<button type="button" class="daily" data-per="${n}" role="radio">${n}장</button>`)}
          </div>
        </div>
        <div class="field">
          <label class="check">
            <input type="checkbox" data-slot="cover" ${cover ? 'checked' : ''}>
            <span>표지 포함 <span class="hint">(출장명·기간·구분별 합계)</span></span>
          </label>
        </div>
      </form>
      <button class="btn block" data-act="build">${icons.doc} PDF 만들기</button>
      <p class="hint" data-slot="progress" hidden></p>
      <section class="card result" data-slot="result" hidden></section>`}
    </main>
  </div>`);

  const pagesEl = root.querySelector('[data-slot="pages"]');
  const buildBtn = root.querySelector('[data-act="build"]');
  const progress = root.querySelector('[data-slot="progress"]');
  const resultEl = root.querySelector('[data-slot="result"]');

  function renderOptions() {
    pagesEl.textContent = expenses.length ? `${estimatePages(expenses, counts, perPage, cover)}쪽` : '0쪽';
    root.querySelectorAll('[data-per]').forEach(b => {
      const on = Number(b.dataset.per) === perPage;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', on);
    });
  }

  function invalidate() {
    result = null;
    if (resultEl) resultEl.hidden = true;
    if (buildBtn) buildBtn.hidden = false;
  }

  root.querySelectorAll('[data-per]').forEach(b => b.addEventListener('click', () => {
    if (building) return;
    perPage = Number(b.dataset.per);
    renderOptions();
    invalidate();
    db.saveSettings({ pdfPerPage: perPage }).catch(showError);
  }));
  root.querySelector('[data-slot="cover"]')?.addEventListener('change', e => {
    cover = e.target.checked;
    renderOptions();
    invalidate();
    db.saveSettings({ pdfCover: cover }).catch(showError);
  });

  buildBtn?.addEventListener('click', async () => {
    if (building) return;
    building = true;
    buildBtn.disabled = true;
    root.querySelectorAll('[data-per], [data-slot="cover"]').forEach(x => { x.disabled = true; });
    progress.hidden = false;
    progress.textContent = 'PDF 만드는 중…';
    try {
      result = await buildTripPdf(trip, expenses, id => db.listPhotos(id), { perPage, cover }, (done, total) => {
        progress.textContent = `PDF 만드는 중 ${done} / ${total}`;
      });
      progress.hidden = true;
      buildBtn.hidden = true;
      resultEl.hidden = false;
      resultEl.innerHTML = String(html`
        <div class="result-name">📄 ${result.fileName}</div>
        <div class="hint">${result.pageCount}쪽 · ${formatBytes(result.blob.size)}</div>
        <button class="btn block" data-act="share" style="margin-top:14px">${icons.share} 공유하기</button>
        <button class="link-btn" data-act="rebuild" style="width:100%;margin-top:6px">다시 만들기</button>`);
    } catch (e) {
      progress.hidden = true;
      showError(e);
    } finally {
      building = false;
      buildBtn.disabled = false;
      root.querySelectorAll('[data-per], [data-slot="cover"]').forEach(x => { x.disabled = false; });
    }
  });

  resultEl?.addEventListener('click', async e => {
    if (e.target.closest('[data-act="rebuild"]')) {
      invalidate();
      return;
    }
    const btn = e.target.closest('[data-act="share"]');
    if (!btn || !result) return;
    // 사용자 동작 직후 바로 공유 (iOS 제한)
    try {
      const r = await shareFile(result.blob, result.fileName, 'application/pdf');
      if (r === 'downloaded') toast('PDF 파일을 저장했습니다');
    } catch (err) {
      showError(err);
    }
  });

  if (expenses.length) renderOptions();
  else pagesEl.textContent = '0쪽';

  return {
    el: root,
    isDirty: () => building,
  };
}
