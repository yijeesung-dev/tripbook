// 화면 ① 출장 목록  #/
import * as db from '../db.js';
import { summarize, sortTrips, tripStatus, STATUS_LABEL } from '../calc.js';
import { today, formatDate, formatWon } from '../util.js';
import { html, el, topbar, icons } from '../ui/common.js';
import { app } from '../app-context.js';

export async function render(ctx) {
  const trips = await db.listTrips();
  const t0 = today();
  const sorted = sortTrips(trips, t0);
  const sums = await Promise.all(sorted.map(async t => summarize(t, await db.listExpenses(t.id))));
  const banner = await app.backupBanner?.();

  const cards = sorted.map((t, i) => {
    const s = sums[i];
    const st = tripStatus(t, t0);
    return html`<div class="card tap trip-card" data-id="${t.id}">
      <div class="row1">
        <div class="name">${t.name}</div>
        <span class="badge ${st}">${STATUS_LABEL[st]}</span>
      </div>
      <div class="period">${formatDate(t.startDate)} ~ ${formatDate(t.endDate)} · ${s.days}일 ${s.nights}박 · ${s.count}건</div>
      <div class="total">${formatWon(s.total)}${s.isOver ? html`<span class="over-dot" title="한도 초과"></span>` : ''}</div>
    </div>`;
  });

  const root = el(html`<div class="screen has-bottom">
    ${topbar({
      title: 'tripbook',
      brand: true,
      right: html`<button class="icon-btn" data-go="/settings" aria-label="설정">${icons.gear}</button>`,
    })}
    <main class="content">
      <div data-slot="banner"></div>
      ${trips.length === 0
        ? html`<div class="empty">
            <div class="big">🧾</div>
            <p><b>첫 출장을 등록하세요</b><br>출장별로 영수증을 모아 한도와 사용액을 관리합니다.</p>
          </div>`
        : cards}
    </main>
    <div class="bottombar">
      <button class="btn" data-go="/trip/new">${icons.plus} 새 출장</button>
    </div>
  </div>`);

  if (banner) root.querySelector('[data-slot="banner"]').append(banner);

  root.addEventListener('click', e => {
    const go = e.target.closest('[data-go]');
    if (go) return ctx.router.go(go.dataset.go);
    const card = e.target.closest('.trip-card');
    if (card) ctx.router.go(`/trip/${card.dataset.id}`);
  });

  return { el: root };
}
