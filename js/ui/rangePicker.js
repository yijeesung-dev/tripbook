// 기간 선택 달력 (아래에서 올라오는 시트). 시작일을 누르고 이어서 종료일을 누르면 끝.
//   pickDateRange({ start, end, step }) → Promise<{ start, end } | null>
//   step: 'start'(시작일부터 고르기) | 'end'(시작일은 두고 종료일 고르기)
import { html, el } from './common.js';
import { isDateStr, addDays, today, formatDate } from '../util.js';

const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
const pad2 = n => String(n).padStart(2, '0');
const monthOf = s => s.slice(0, 7);                       // 'YYYY-MM'
function shiftMonth(ym, n) {
  const [y, m] = ym.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${t.getUTCFullYear()}-${pad2(t.getUTCMonth() + 1)}`;
}

export function pickDateRange({ start, end, step = 'start' } = {}) {
  return new Promise(resolve => {
    const t = today();
    let s = isDateStr(start) ? start : t;
    let e = isDateStr(end) && end >= s ? end : s;
    let phase = step === 'end' ? 'end' : 'start';
    let month = monthOf(phase === 'end' ? e : s);
    let closing = false;

    const back = el(html`<div class="sheet-backdrop" role="dialog" aria-modal="true" aria-label="출장 기간 선택">
      <div class="sheet range-picker">
        <div class="rp-sel">
          <button type="button" class="rp-part" data-part="start"><small>시작일</small><b data-slot="s"></b></button>
          <span class="rp-arrow">→</span>
          <button type="button" class="rp-part" data-part="end"><small>종료일</small><b data-slot="e"></b></button>
        </div>
        <p class="rp-guide" data-slot="guide"></p>
        <div class="rp-nav">
          <button type="button" class="icon-btn" data-nav="-1" aria-label="이전 달">‹</button>
          <b data-slot="month"></b>
          <button type="button" class="icon-btn" data-nav="1" aria-label="다음 달">›</button>
        </div>
        <div class="rp-week">${WEEK.map(w => html`<span>${w}</span>`)}</div>
        <div class="rp-grid" data-slot="grid"></div>
        <div class="actions">
          <button type="button" class="btn secondary" data-r="cancel">취소</button>
          <button type="button" class="btn" data-r="ok">완료</button>
        </div>
      </div>
    </div>`);
    const $ = sel => back.querySelector(sel);

    function draw() {
      $('[data-slot="s"]').textContent = formatDate(s);
      $('[data-slot="e"]').textContent = formatDate(e);
      $('[data-part="start"]').classList.toggle('on', phase === 'start');
      $('[data-part="end"]').classList.toggle('on', phase === 'end');
      $('[data-slot="guide"]').textContent = phase === 'start'
        ? '시작일을 누르세요'
        : '종료일을 누르세요 (당일 출장은 시작일을 한 번 더)';
      const [y, m] = month.split('-').map(Number);
      $('[data-slot="month"]').textContent = `${y}년 ${m}월`;

      const first = `${month}-01`;
      const lead = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
      const daysIn = new Date(Date.UTC(y, m, 0)).getUTCDate();
      const cells = [];
      for (let i = 0; i < lead; i++) cells.push(html`<span></span>`);
      for (let d = 0; d < daysIn; d++) {
        const ds = addDays(first, d);
        const col = (lead + d) % 7;
        const cls = [
          'rp-day',
          col === 0 ? 'sun' : col === 6 ? 'sat' : '',
          ds === t ? 'today' : '',
          ds >= s && ds <= e ? 'in' : '',
          ds === s ? 'start' : '',
          ds === e ? 'end' : '',
          phase === 'end' && ds < s ? 'before' : '',
        ].filter(Boolean).join(' ');
        cells.push(html`<button type="button" class="${cls}" data-date="${ds}" aria-label="${formatDate(ds)}">${d + 1}</button>`);
      }
      $('[data-slot="grid"]').innerHTML = cells.map(String).join('');
    }

    const done = v => {
      if (closing) return;
      closing = true;
      back.remove();
      document.removeEventListener('keydown', onKey);
      resolve(v);
    };
    const onKey = ev => { if (ev.key === 'Escape') done(null); };

    function pick(ds) {
      if (phase === 'start' || ds < s) {
        s = ds;
        e = ds;
        phase = 'end';
        draw();
        return;
      }
      e = ds;
      draw();
      closing = true;                                  // 고른 기간을 잠깐 보여 주고 닫기
      setTimeout(() => { closing = false; done({ start: s, end: e }); }, 250);
    }

    back.addEventListener('click', ev => {
      if (closing) return;
      const day = ev.target.closest('[data-date]');
      if (day) return pick(day.dataset.date);
      const nav = ev.target.closest('[data-nav]');
      if (nav) { month = shiftMonth(month, Number(nav.dataset.nav)); return draw(); }
      const part = ev.target.closest('[data-part]');
      if (part) {
        phase = part.dataset.part;
        month = monthOf(phase === 'end' ? e : s);
        return draw();
      }
      const r = ev.target.closest('[data-r]');
      if (r) return done(r.dataset.r === 'ok' ? { start: s, end: e } : null);
      if (ev.target === back) done(null);
    });
    document.addEventListener('keydown', onKey);
    draw();
    document.body.append(back);
  });
}
