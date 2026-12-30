// 화면 ③ 출장 상세  #/trip/:tripId
import * as db from '../db.js';
import { summarize, countOutOfRange, CATEGORY_LABEL, tripStatus, STATUS_LABEL } from '../calc.js';
import { formatDate, formatWon, today } from '../util.js';
import { html, el, topbar, icons, toast } from '../ui/common.js';
import { app } from '../app-context.js';

const FILTERS = [['all', '전체'], ['daily', '일비'], ['lodging', '숙박비'], ['taxi', '택시비']];

function limitRow(label, cls, s) {
  const pct = Math.round(s.ratio * 100);
  return html`<div class="sum-row">
    <div class="sum-head">
      <span class="label">${label}</span>
      <span class="value ${s.isOver ? 'over-text' : ''}">${s.isOver ? `${formatWon(s.over)} 초과` : `잔액 ${formatWon(s.remain)}`}</span>
    </div>
    <div class="bar ${cls} ${s.isOver ? 'over' : ''}"><i style="width:${pct}%"></i></div>
    <div class="sum-note">사용 ${formatWon(s.used)} / ${formatWon(s.limit)}</div>
    ${s.perDay != null ? html`<div class="sum-note">1일 한도 ${formatWon(s.perDay)}${s.overDays.length
      ? html` · <span class="over-text">${s.overDays.map(d => `${formatDate(d.date)} ${formatWon(d.over)} 초과`).join(', ')}</span>`
      : ''}</div>` : ''}
  </div>`;
}

export async function render(ctx) {
  const { tripId } = ctx.params;
  const trip = await db.getTrip(tripId);
  if (!trip) {
    toast('출장을 찾을 수 없습니다');
    ctx.router.replace('/', { force: true });
    return null;
  }
  const [expenses, thumbs] = await Promise.all([db.listExpenses(trip.id), db.getTripThumbs(trip.id)]);
  const s = summarize(trip, expenses);
  const outCount = countOutOfRange(trip, expenses);
  const st = tripStatus(trip, today());

  const urls = new Map();
  const thumbUrl = id => {
    const t = thumbs.get(id);
    if (!t?.thumb) return '';
    if (!urls.has(id)) urls.set(id, URL.createObjectURL(t.thumb));
    return urls.get(id);
  };

  const root = el(html`<div class="screen has-bottom">
    ${topbar({
      title: trip.name,
      back: true,
      right: html`<button class="icon-btn" data-go="/trip/${trip.id}/edit" aria-label="출장 수정">${icons.edit}</button>`,
    })}
    <main class="content">
      <section class="card summary">
        <div class="period">${formatDate(trip.startDate)} ~ ${formatDate(trip.endDate)} · ${s.days}일 ${s.nights}박
          <span class="badge ${st}" style="margin-left:6px">${STATUS_LABEL[st]}</span></div>
        ${limitRow('일비', 'daily', s.daily)}
        ${limitRow('숙박비', 'lodging', s.lodging)}
        ${limitRow('택시비', 'taxi', s.taxi)}
        <div class="sum-total"><span class="label">총 사용액</span><span class="value">${formatWon(s.total)}</span></div>
        ${outCount > 0 ? html`<div class="notice">출장 기간 밖 날짜의 영수증이 ${outCount}건 있습니다.</div>` : ''}
      </section>
      ${expenses.length > 0 ? html`<div class="chips" role="tablist">
        ${FILTERS.map(([k, label]) => html`<button class="chip" data-filter="${k}" role="tab">${label}</button>`)}
      </div>` : ''}
      <div data-slot="list"></div>
    </main>
    <div class="bottombar">
      <button class="btn secondary" data-go="/trip/${trip.id}/pdf" ${expenses.length ? '' : 'disabled'}>${icons.doc} PDF</button>
      <button class="btn" data-go="/trip/${trip.id}/expense/new">${icons.plus} 영수증</button>
    </div>
  </div>`);

  const listSlot = root.querySelector('[data-slot="list"]');

  function renderList() {
    const filter = app.detailFilter.get(trip.id) || 'all';
    root.querySelectorAll('[data-filter]').forEach(b => {
      b.classList.toggle('on', b.dataset.filter === filter);
      b.setAttribute('aria-selected', b.dataset.filter === filter);
    });
    if (expenses.length === 0) {
      listSlot.innerHTML = String(html`<div class="empty">
        <div class="big">📷</div>
        <p><b>영수증이 없습니다</b><br>아래 [＋ 영수증] 버튼으로 촬영해서 추가하세요.</p>
      </div>`);
      return;
    }
    const items = filter === 'all' ? expenses : expenses.filter(e => e.category === filter);
    if (items.length === 0) {
      listSlot.innerHTML = String(html`<div class="empty"><p>${CATEGORY_LABEL[filter]} 영수증이 없습니다</p></div>`);
      return;
    }
    // 날짜별 묶음
    const days = [];
    for (const e of items) {
      let d = days[days.length - 1];
      if (!d || d.date !== e.date) days.push(d = { date: e.date, items: [], sum: 0 });
      d.items.push(e);
      d.sum += e.amount;
    }
    listSlot.innerHTML = String(html`${days.map(d => html`
      <div class="day-head"><span>${formatDate(d.date)}</span><span>${formatWon(d.sum)}</span></div>
      <div class="exp-list">
        ${d.items.map(e => {
          const t = thumbs.get(e.id);
          const u = thumbUrl(e.id);
          return html`<div class="exp-item" data-id="${e.id}" role="button">
            <div class="thumb" style="${u ? `background-image:url(${u})` : ''}">${t && t.count > 1 ? html`<span class="cnt">${t.count}</span>` : ''}</div>
            <div class="mid">
              <span class="tag ${e.category}">${CATEGORY_LABEL[e.category]}</span>
              <div class="memo ${e.memo ? '' : 'none'}">${e.memo || '메모 없음'}</div>
            </div>
            <div class="amt">${formatWon(e.amount)}</div>
          </div>`;
        })}
      </div>`)}`);
  }

  root.addEventListener('click', e => {
    const go = e.target.closest('[data-go]');
    if (go && !go.disabled) return ctx.router.go(go.dataset.go);
    const f = e.target.closest('[data-filter]');
    if (f) {
      app.detailFilter.set(trip.id, f.dataset.filter);
      return renderList();
    }
    const item = e.target.closest('.exp-item');
    if (item) ctx.router.go(`/expense/${item.dataset.id}`);
  });

  renderList();

  return {
    el: root,
    cleanup: () => urls.forEach(u => URL.revokeObjectURL(u)),
  };
}
