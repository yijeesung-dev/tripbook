// 화면 ② 출장 등록·수정  #/trip/new , #/trip/:tripId/edit
import * as db from '../db.js';
import { tripDays, defaultNights, validateTrip, countOutOfRange, taxiLimitOf } from '../calc.js';
import { today, isDateStr, formatWon, formatDate, daysBetween, addDays } from '../util.js';
import { html, el, topbar, confirmDialog, toast, showError, busy } from '../ui/common.js';
import { pickDateRange } from '../ui/rangePicker.js';

export async function render(ctx) {
  const { tripId } = ctx.params;
  const isNew = !tripId;
  let trip;
  let limits;
  let expenseCount = 0;

  if (isNew) {
    const s = await db.getSettings();
    const t = today();
    trip = { name: '', startDate: t, endDate: t, nights: 0, memo: '' };
    limits = { dailyLimit: s.dailyLimit, lodgingLimit: s.lodgingLimit, taxiLimit: s.taxiLimit };
  } else {
    trip = await db.getTrip(tripId);
    if (!trip) {
      toast('출장을 찾을 수 없습니다');
      ctx.router.replace('/', { force: true });
      return null;
    }
    limits = { dailyLimit: trip.dailyLimit, lodgingLimit: trip.lodgingLimit, taxiLimit: taxiLimitOf(trip) };
    expenseCount = (await db.listExpenses(trip.id)).length;
  }

  // 박수를 직접 바꿨는지 (바꿨으면 날짜 변경 시 자동 계산하지 않음)
  let nightsManual = !isNew && trip.nights !== defaultNights(trip.startDate, trip.endDate);

  const root = el(html`<div class="screen">
    ${topbar({ title: isNew ? '새 출장' : '출장 수정', back: true })}
    <main class="content">
      <form class="form" novalidate>
        <div class="field" data-f="name">
          <label class="lb" for="f-name">출장명</label>
          <input class="input" id="f-name" name="name" maxlength="30" placeholder="예: 부산 출장" autocomplete="off" value="${trip.name}">
        </div>
        <div class="row2">
          <div class="field" data-f="startDate">
            <label class="lb" for="f-start-btn">시작일</label>
            <button type="button" class="input date-btn" id="f-start-btn" data-pick="start"></button>
            <input id="f-start" name="startDate" type="date" hidden value="${trip.startDate}">
          </div>
          <div class="field" data-f="endDate">
            <label class="lb" for="f-end-btn">종료일</label>
            <button type="button" class="input date-btn" id="f-end-btn" data-pick="end"></button>
            <input id="f-end" name="endDate" type="date" hidden min="${trip.startDate}" value="${trip.endDate}">
          </div>
        </div>
        <div class="field" data-f="nights">
          <label class="lb" for="f-nights">숙박 일수</label>
          <div class="stepper">
            <button type="button" class="btn secondary" data-step="-1" aria-label="숙박 일수 줄이기">−</button>
            <input class="input" id="f-nights" name="nights" type="number" inputmode="numeric" min="0" value="${trip.nights}">
            <button type="button" class="btn secondary" data-step="1" aria-label="숙박 일수 늘리기">＋</button>
            <button type="button" class="link-btn" data-act="auto-nights" hidden>자동 계산</button>
          </div>
        </div>
        <div class="preview" data-slot="preview"></div>
        <div class="field" data-f="memo">
          <label class="lb" for="f-memo">메모 (선택)</label>
          <textarea class="textarea" id="f-memo" name="memo" maxlength="500">${trip.memo || ''}</textarea>
        </div>
        <button class="btn block" type="submit">${isNew ? '등록' : '저장'}</button>
        ${isNew ? '' : html`<div class="danger-zone">
          <button type="button" class="btn danger block" data-act="delete">출장 삭제</button>
        </div>`}
      </form>
    </main>
  </div>`);

  const form = root.querySelector('form');
  const f = {
    name: form.elements.name,
    startDate: form.elements.startDate,
    endDate: form.elements.endDate,
    nights: form.elements.nights,
    memo: form.elements.memo,
  };
  const autoBtn = root.querySelector('[data-act="auto-nights"]');
  const preview = root.querySelector('[data-slot="preview"]');

  const read = () => ({
    name: f.name.value.trim(),
    startDate: f.startDate.value,
    endDate: f.endDate.value,
    nights: f.nights.value === '' ? NaN : Number(f.nights.value),
    memo: f.memo.value.trim(),
  });
  const snapshot = () => JSON.stringify(read());
  const initial = snapshot();

  function updatePreview() {
    const v = read();
    autoBtn.hidden = !nightsManual;
    if (!isDateStr(v.startDate) || !isDateStr(v.endDate) || tripDays(v.startDate, v.endDate) < 1) {
      preview.innerHTML = String(html`<span class="hint">기간을 확인하세요</span>`);
      return;
    }
    const days = tripDays(v.startDate, v.endDate);
    const nights = Number.isInteger(v.nights) && v.nights >= 0 ? v.nights : 0;
    preview.innerHTML = String(html`<b>${days}일 ${nights}박</b>
      <div class="lim">일비 한도 ${formatWon(limits.dailyLimit * days)} (1일 ${formatWon(limits.dailyLimit)})</div>
      <div class="lim">숙박비 한도 ${formatWon(limits.lodgingLimit * nights)} (1박 ${formatWon(limits.lodgingLimit)})</div>
      <div class="lim">택시비 한도 1일 ${formatWon(limits.taxiLimit)} (하루 단위, 다른 날로 넘길 수 없음)</div>
      ${isNew ? '' : html`<div class="hint">출장 한도 단가는 등록할 때의 설정값으로 고정됩니다</div>`}`);
  }

  // 박수를 직접 바꾸지 않았으면 날짜에 맞춰 자동 계산
  function syncNights() {
    if (nightsManual) return;
    const r = read();
    if (isDateStr(r.startDate) && isDateStr(r.endDate) && tripDays(r.startDate, r.endDate) >= 1) {
      f.nights.value = defaultNights(r.startDate, r.endDate);
    }
  }

  // 날짜를 고르는 중 (iPhone Safari 는 change 대신 input 만 보내는 경우가 있음)
  function onDatesInput() {
    syncNights();
    updatePreview();
  }

  // 날짜 선택 완료
  function onDatesChanged() {
    const v = read();
    // 종료일이 시작일보다 빠르면 종료일을 시작일로 맞춤
    if (isDateStr(v.startDate) && isDateStr(v.endDate) && v.endDate < v.startDate) {
      f.endDate.value = v.startDate;
    }
    syncNights();
    updatePreview();
  }

  // 시작일을 바꾸면 종료일을 같은 기간(일수)만큼 따라 옮김 (새 출장은 당일 → 종료일 = 시작일)
  let prevStart = f.startDate.value;
  function onStartMoved() {
    const start = f.startDate.value;
    if (!isDateStr(start) || start === prevStart) return;
    const end = f.endDate.value;
    if (isDateStr(prevStart) && isDateStr(end)) {
      f.endDate.value = addDays(start, Math.max(0, daysBetween(prevStart, end)));
    } else if (!isDateStr(end) || end < start) {
      f.endDate.value = start;
    }
    f.endDate.min = start;
    prevStart = start;
  }
  for (const type of ['input', 'change', 'blur']) f.startDate.addEventListener(type, onStartMoved);

  // 날짜 버튼 → 기간 선택 달력 (시작일을 누르면 이어서 종료일 고르기)
  const dateBtns = { start: root.querySelector('#f-start-btn'), end: root.querySelector('#f-end-btn') };
  function showDates() {
    dateBtns.start.textContent = formatDate(f.startDate.value) || '선택';
    dateBtns.end.textContent = formatDate(f.endDate.value) || '선택';
  }
  const setDate = (input, value) => {
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  for (const [step, btn] of Object.entries(dateBtns)) {
    btn.addEventListener('click', async () => {
      const r = await pickDateRange({ start: f.startDate.value, end: f.endDate.value, step });
      if (!r) return;
      setDate(f.startDate, r.start);   // 시작일 먼저 (종료일이 따라 움직임) → 고른 종료일로 덮어씀
      setDate(f.endDate, r.end);
    });
  }
  for (const input of [f.startDate, f.endDate]) {
    input.addEventListener('input', showDates);
    input.addEventListener('change', showDates);
  }
  showDates();

  for (const input of [f.startDate, f.endDate]) {
    input.addEventListener('input', onDatesInput);
    input.addEventListener('change', onDatesChanged);
    input.addEventListener('blur', onDatesChanged);
  }
  f.nights.addEventListener('input', () => { nightsManual = true; updatePreview(); });
  root.querySelectorAll('[data-step]').forEach(b => b.addEventListener('click', () => {
    const cur = Number(f.nights.value) || 0;
    f.nights.value = Math.max(0, cur + Number(b.dataset.step));
    nightsManual = true;
    updatePreview();
  }));
  autoBtn.addEventListener('click', () => {
    nightsManual = false;
    onDatesChanged();
  });

  function showErrors(errors) {
    root.querySelectorAll('.field').forEach(x => {
      x.classList.remove('err');
      x.querySelector('.err-msg')?.remove();
    });
    for (const [k, msg] of Object.entries(errors)) {
      const box = root.querySelector(`.field[data-f="${k}"]`);
      if (!box) continue;
      box.classList.add('err');
      box.append(el(html`<p class="err-msg">${msg}</p>`));
    }
    const first = Object.keys(errors)[0];
    if (first) f[first]?.focus();
  }

  form.addEventListener('submit', e => {
    e.preventDefault();
    busy(form.querySelector('[type="submit"]'), save);
  });

  async function save() {
    syncNights(); // 날짜 이벤트를 놓쳤어도 저장 직전에 박수 맞춤
    const v = read();
    const check = validateTrip(v);
    showErrors(check.errors);
    if (!check.ok) return;
    for (const w of check.warnings) {
      if (!await confirmDialog({ title: '확인', message: `${w}\n그래도 저장할까요?`, ok: '저장' })) return;
    }
    const rec = isNew
      ? { ...v, ...limits }
      : { ...trip, ...v };
    if (!isNew) {
      const out = countOutOfRange(rec, await db.listExpenses(trip.id));
      if (out > 0 && !await confirmDialog({
        title: '기간 밖 영수증',
        message: `바뀐 기간 밖에 있는 영수증이 ${out}건 있습니다.\n그래도 저장할까요?`,
        ok: '저장',
      })) return;
    }
    try {
      const saved = await db.saveTrip(rec);
      toast(isNew ? '출장을 등록했습니다' : '저장했습니다');
      if (isNew) ctx.router.replace(`/trip/${saved.id}`, { force: true });
      else ctx.router.leaveTo(`/trip/${saved.id}`, { force: true });
    } catch (err) {
      showError(err);
    }
  }

  root.querySelector('[data-act="delete"]')?.addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: '출장 삭제',
      message: expenseCount > 0
        ? `"${trip.name}" 출장을 삭제합니다.\n영수증 ${expenseCount}건도 함께 삭제되며 되돌릴 수 없습니다.`
        : `"${trip.name}" 출장을 삭제합니다.`,
      ok: '삭제',
      danger: true,
    });
    if (!ok) return;
    try {
      await db.deleteTrip(trip.id);
      toast('출장을 삭제했습니다');
      ctx.router.replace('/', { force: true });
    } catch (err) {
      showError(err);
    }
  });

  updatePreview();

  return {
    el: root,
    isDirty: () => snapshot() !== initial,
    mounted: () => { if (isNew) f.name.focus(); },
  };
}
