// 화면 ④ 영수증 입력·수정  #/trip/:tripId/expense/new , #/expense/:expenseId/edit
import * as db from '../db.js';
import { CATEGORIES, CATEGORY_LABEL, validateExpense, isInTrip } from '../calc.js';
import { today, formatNumber, parseAmount, amountCandidates } from '../util.js';
import { processPhotos } from '../photo.js';
import { html, el, topbar, icons, confirmDialog, toast, showError, busy } from '../ui/common.js';

const MEMO_PLACEHOLDER = {
  daily: '예: 김밥천국 점심',
  lodging: '예: OO호텔',
  taxi: '예: 부산역 → 호텔',
};

export async function render(ctx) {
  const { tripId: tripIdParam, expenseId } = ctx.params;
  const isNew = !expenseId;
  let expense, trip, photos;

  if (isNew) {
    trip = await db.getTrip(tripIdParam);
    if (!trip) {
      toast('출장을 찾을 수 없습니다');
      ctx.router.replace('/', { force: true });
      return null;
    }
    const t = today();
    expense = { tripId: trip.id, date: isInTrip(t, trip) ? t : trip.startDate, category: 'daily', amount: null, memo: '' };
    photos = [];
  } else {
    expense = await db.getExpense(expenseId);
    if (!expense) {
      toast('영수증을 찾을 수 없습니다');
      ctx.router.replace('/', { force: true });
      return null;
    }
    trip = await db.getTrip(expense.tripId);
    photos = await db.listPhotos(expense.id);
  }
  const settings = await db.getSettings();

  // 상태
  let category = expense.category;
  let processing = false;
  let savedCount = 0;
  const urls = new Map(); // 사진 객체 → 썸네일 URL

  const root = el(html`<div class="screen">
    ${topbar({ title: isNew ? '영수증 추가' : '영수증 수정', back: true })}
    <main class="content">
      <form class="form" novalidate>
        <div class="field" data-f="photos">
          <div class="photo-grid" data-slot="photos"></div>
          <p class="hint" data-slot="photo-status" hidden></p>
        </div>

        <div class="field" data-f="category">
          <label class="lb">구분</label>
          <div class="seg" role="radiogroup">
            ${CATEGORIES.map(c => html`<button type="button" class="${c}" data-cat="${c}" role="radio">${CATEGORY_LABEL[c]}</button>`)}
          </div>
        </div>

        <div class="field" data-f="amount">
          <label class="lb" for="f-amount">금액</label>
          <div class="amount-wrap">
            <input class="input" id="f-amount" name="amount" inputmode="numeric" autocomplete="off" enterkeyhint="done"
              placeholder="0" value="${expense.amount != null ? formatNumber(expense.amount) : ''}">
            <span class="unit">원</span>
          </div>
          <p class="hint" data-slot="amount-hint" hidden></p>
          ${isNew && !settings.scanHintShown ? html`<div class="notice scan-hint" data-slot="scan-hint">
            <b>💡 텍스트 스캔</b><br>
            금액칸을 길게 누르고 <b>텍스트 스캔</b>을 고르면 영수증의 금액을 카메라로 바로 입력할 수 있습니다.
            <div style="text-align:right"><button type="button" class="link-btn" data-act="hide-scan-hint">알겠습니다</button></div>
          </div>` : ''}
        </div>

        <div class="field" data-f="date">
          <label class="lb" for="f-date">날짜</label>
          <input class="input" id="f-date" name="date" type="date" value="${expense.date}">
          <p class="hint" data-slot="date-hint" hidden></p>
        </div>

        <div class="field" data-f="memo">
          <label class="lb" for="f-memo">메모 (선택)</label>
          <input class="input" id="f-memo" name="memo" maxlength="100" autocomplete="off" value="${expense.memo || ''}">
        </div>

        <button class="btn block" type="submit" data-act="save">저장</button>
        ${isNew ? html`<button class="btn secondary block" type="button" data-act="save-next" style="margin-top:10px">저장 후 계속 입력</button>` : ''}
      </form>
    </main>
    <input type="file" accept="image/*" multiple hidden data-slot="file">
  </div>`);

  const form = root.querySelector('form');
  const f = { amount: form.elements.amount, date: form.elements.date, memo: form.elements.memo };
  const fileInput = root.querySelector('[data-slot="file"]');
  const photoSlot = root.querySelector('[data-slot="photos"]');
  const photoStatus = root.querySelector('[data-slot="photo-status"]');
  const amountHint = root.querySelector('[data-slot="amount-hint"]');
  const dateHint = root.querySelector('[data-slot="date-hint"]');
  const saveButtons = [...root.querySelectorAll('[data-act="save"], [data-act="save-next"]')];

  // ---------- 사진 ----------
  const thumbUrl = p => {
    if (!urls.has(p)) urls.set(p, URL.createObjectURL(p.thumb));
    return urls.get(p);
  };
  function renderPhotos() {
    photoSlot.innerHTML = String(html`
      ${photos.map((p, i) => html`<div class="photo-cell" style="background-image:url(${thumbUrl(p)})">
        <button type="button" class="photo-del" data-del="${i}" aria-label="사진 ${i + 1} 삭제">${icons.close}</button>
        ${photos.length > 1 ? html`<span class="photo-no">${i + 1}</span>` : ''}
      </div>`)}
      <button type="button" class="photo-add" data-act="add-photo" ${processing ? 'disabled' : ''}>
        ${icons.camera}<span>${photos.length ? '사진 추가' : '영수증 촬영'}</span>
      </button>`);
  }
  function setProcessing(on, text = '') {
    processing = on;
    saveButtons.forEach(b => { b.disabled = on; });
    photoStatus.hidden = !text;
    photoStatus.textContent = text;
    renderPhotos();
  }

  photoSlot.addEventListener('click', e => {
    const del = e.target.closest('[data-del]');
    if (del) {
      const [p] = photos.splice(Number(del.dataset.del), 1);
      if (urls.has(p)) { URL.revokeObjectURL(urls.get(p)); urls.delete(p); }
      renderPhotos();
      return;
    }
    if (e.target.closest('[data-act="add-photo"]') && !processing) fileInput.click();
  });

  fileInput.addEventListener('change', async () => {
    const files = [...fileInput.files];
    fileInput.value = '';
    if (!files.length) return;
    setProcessing(true, `사진 처리 중 (0/${files.length})`);
    const { photos: added, errors } = await processPhotos(files, (done, total) => {
      photoStatus.textContent = `사진 처리 중 (${Math.min(done + 1, total)}/${total})`;
    });
    photos.push(...added);
    setProcessing(false);
    clearError('photos');
    if (errors.length) toast(errors[0].message + (errors.length > 1 ? ` (${errors.length}장)` : ''), { type: 'error', duration: 3500 });
  });

  // ---------- 구분 ----------
  function renderCategory() {
    root.querySelectorAll('[data-cat]').forEach(b => {
      const on = b.dataset.cat === category;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', on);
    });
    f.memo.placeholder = MEMO_PLACEHOLDER[category];
  }
  root.querySelectorAll('[data-cat]').forEach(b => b.addEventListener('click', () => {
    category = b.dataset.cat;
    renderCategory();
  }));

  // ---------- 금액 (키보드 텍스트 스캔 대응) ----------
  function setAmount(v) {
    const formatted = formatNumber(v);
    if (formatted !== f.amount.value) {
      f.amount.value = formatted;
      f.amount.setSelectionRange?.(formatted.length, formatted.length);
    }
    amountHint.hidden = true;
    amountHint.replaceChildren();
    clearError('amount');
  }

  f.amount.addEventListener('input', () => {
    const raw = f.amount.value;
    if (raw.trim() === '') { amountHint.hidden = true; return; }
    const v = parseAmount(raw);
    if (v != null) {
      setAmount(v);
      return;
    }
    // 숫자가 여러 개 (텍스트 스캔으로 여러 줄이 들어온 경우) → 후보를 버튼으로 보여줌
    const cands = amountCandidates(raw).filter(n => n > 0).sort((a, b) => b - a).slice(0, 6);
    amountHint.hidden = false;
    if (cands.length > 1) {
      amountHint.innerHTML = String(html`숫자가 여러 개입니다. 금액을 고르세요:
        <span class="amount-cands">${cands.map(n => html`<button type="button" class="chip" data-amount="${n}">${formatNumber(n)}</button>`)}</span>`);
    } else {
      amountHint.textContent = '숫자를 입력하세요.';
    }
  });
  amountHint.addEventListener('click', e => {
    const b = e.target.closest('[data-amount]');
    if (b) setAmount(Number(b.dataset.amount));
  });

  root.querySelector('[data-act="hide-scan-hint"]')?.addEventListener('click', async () => {
    root.querySelector('[data-slot="scan-hint"]')?.remove();
    try { await db.saveSettings({ scanHintShown: true }); } catch (e) { showError(e); }
  });

  // ---------- 날짜 ----------
  function renderDateHint() {
    const out = trip && f.date.value && !isInTrip(f.date.value, trip);
    dateHint.hidden = !out;
    dateHint.textContent = out ? '출장 기간 밖의 날짜입니다' : '';
  }
  // iPhone Safari 는 change 대신 input 만 보내는 경우가 있어 둘 다 처리
  f.date.addEventListener('input', renderDateHint);
  f.date.addEventListener('change', renderDateHint);

  // ---------- 저장 ----------
  const read = () => ({
    category,
    amount: f.amount.value.trim() === '' ? null : parseAmount(f.amount.value),
    date: f.date.value,
    memo: f.memo.value.trim(),
  });
  const snapshot = () => JSON.stringify({ ...read(), photos: photos.map(p => p.id || 'new') });
  let initial = snapshot();

  function clearError(k) {
    const box = root.querySelector(`.field[data-f="${k}"]`);
    box?.classList.remove('err');
    box?.querySelector('.err-msg')?.remove();
  }
  function showErrors(errors) {
    for (const k of ['photos', 'category', 'amount', 'date']) clearError(k);
    for (const [k, msg] of Object.entries(errors)) {
      const box = root.querySelector(`.field[data-f="${k}"]`);
      if (!box) continue;
      box.classList.add('err');
      box.append(el(html`<p class="err-msg">${msg}</p>`));
    }
    const first = root.querySelector('.field.err');
    first?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  async function save(next) {
    if (processing) return;
    const v = read();
    const check = validateExpense(v, trip, photos.length);
    showErrors(check.errors);
    if (!check.ok) return;
    for (const w of check.warnings) {
      if (!await confirmDialog({ title: '확인', message: `${w}\n그래도 저장할까요?`, ok: '저장' })) return;
    }
    try {
      const saved = await db.saveExpense({ ...expense, ...v }, photos);
      savedCount += 1;
      if (next) {
        // 구분·날짜 유지, 사진·금액·메모 초기화
        toast(`저장했습니다 (${savedCount}건째)`);
        urls.forEach(u => URL.revokeObjectURL(u));
        urls.clear();
        photos = [];
        f.amount.value = '';
        f.memo.value = '';
        amountHint.hidden = true;
        renderPhotos();
        initial = snapshot();
        window.scrollTo(0, 0);
      } else {
        toast('저장했습니다');
        if (isNew) ctx.router.leaveTo(`/trip/${trip.id}`, { force: true });
        else ctx.router.leaveTo(`/expense/${saved.id}`, { force: true });
      }
    } catch (e) {
      showError(e);
    }
  }

  form.addEventListener('submit', e => {
    e.preventDefault();
    busy(form.querySelector('[data-act="save"]'), () => save(false));
  });
  root.querySelector('[data-act="save-next"]')?.addEventListener('click', e => busy(e.currentTarget, () => save(true)));

  renderPhotos();
  renderCategory();
  renderDateHint();

  return {
    el: root,
    isDirty: () => processing || snapshot() !== initial,
    cleanup: () => urls.forEach(u => URL.revokeObjectURL(u)),
  };
}
