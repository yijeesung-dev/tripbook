// 화면 ⑤ 영수증 보기  #/expense/:expenseId
import * as db from '../db.js';
import { CATEGORY_LABEL, isInTrip } from '../calc.js';
import { formatDateLong, formatWon } from '../util.js';
import { html, el, topbar, icons, confirmDialog, toast, showError, busy } from '../ui/common.js';

export async function render(ctx) {
  const expense = await db.getExpense(ctx.params.expenseId);
  if (!expense) {
    toast('영수증을 찾을 수 없습니다');
    ctx.router.replace('/', { force: true });
    return null;
  }
  const [trip, photos] = await Promise.all([db.getTrip(expense.tripId), db.listPhotos(expense.id)]);
  ctx.setParent(`/trip/${expense.tripId}`);

  const urls = photos.map(p => URL.createObjectURL(p.blob));
  const out = trip && !isInTrip(expense.date, trip);

  const root = el(html`<div class="screen has-bottom">
    ${topbar({ title: trip ? trip.name : '영수증', back: true })}
    <main class="content">
      <div class="viewer" data-slot="viewer">
        ${urls.map((u, i) => html`<div class="slide" data-zoom="${i}">
          <img src="${u}" alt="영수증 사진 ${i + 1}">
        </div>`)}
      </div>
      ${urls.length > 1 ? html`<div class="pager" data-slot="pager">1 / ${urls.length}</div>` : ''}
      <section class="card info-list">
        <div class="info-row"><span class="k">금액</span><span class="v amount">${formatWon(expense.amount)}</span></div>
        <div class="info-row"><span class="k">구분</span><span class="v"><span class="tag ${expense.category}">${CATEGORY_LABEL[expense.category]}</span></span></div>
        <div class="info-row"><span class="k">날짜</span><span class="v">${formatDateLong(expense.date)}${out ? html`<div class="hint">출장 기간 밖</div>` : ''}</span></div>
        <div class="info-row"><span class="k">메모</span><span class="v">${expense.memo || '-'}</span></div>
      </section>
    </main>
    <div class="bottombar">
      <button class="btn danger" data-act="delete">삭제</button>
      <button class="btn" data-act="edit">${icons.edit} 수정</button>
    </div>
  </div>`);

  // 여러 장일 때 쪽 번호
  const viewer = root.querySelector('[data-slot="viewer"]');
  const pager = root.querySelector('[data-slot="pager"]');
  viewer.addEventListener('scroll', () => {
    if (!pager) return;
    const i = Math.round(viewer.scrollLeft / Math.max(1, viewer.clientWidth));
    pager.textContent = `${Math.min(urls.length, i + 1)} / ${urls.length}`;
  }, { passive: true });

  // 크게 보기: 탭하면 전체 화면, 다시 탭하면 확대/축소
  let zoomEl = null;
  function closeZoom() {
    zoomEl?.remove();
    zoomEl = null;
  }
  viewer.addEventListener('click', e => {
    const s = e.target.closest('[data-zoom]');
    if (!s) return;
    zoomEl = el(html`<div class="zoom" role="dialog" aria-label="영수증 크게 보기">
      <img src="${urls[Number(s.dataset.zoom)]}" alt="영수증 사진">
      <button class="close" aria-label="닫기">${icons.close}</button>
      <div class="tip">사진을 탭하면 확대 / 축소</div>
    </div>`);
    zoomEl.querySelector('.close').addEventListener('click', closeZoom);
    zoomEl.querySelector('img').addEventListener('click', ev => ev.currentTarget.classList.toggle('big'));
    document.body.append(zoomEl);
  });

  root.querySelector('[data-act="edit"]').addEventListener('click', () => ctx.router.go(`/expense/${expense.id}/edit`));
  root.querySelector('[data-act="delete"]').addEventListener('click', e => busy(e.currentTarget, async () => {
    const ok = await confirmDialog({
      title: '영수증 삭제',
      message: `${CATEGORY_LABEL[expense.category]} ${formatWon(expense.amount)} 영수증을 삭제합니다.\n되돌릴 수 없습니다.`,
      ok: '삭제',
      danger: true,
    });
    if (!ok) return;
    try {
      await db.deleteExpense(expense.id);
      toast('삭제했습니다');
      ctx.router.leaveTo(`/trip/${expense.tripId}`, { force: true });
    } catch (err) {
      showError(err);
    }
  }));

  return {
    el: root,
    cleanup: () => {
      closeZoom();
      urls.forEach(u => URL.revokeObjectURL(u));
    },
  };
}
