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
          <div class="photo-preview" data-slot="preview" hidden>
            <img data-slot="preview-img" alt="선택한 영수증 사진 (금액을 길게 눌러 복사)">
            <p class="hint preview-tip">💡 사진 속 <b>금액을 길게 눌러 선택</b>하면 화면 아래에 <b>[금액 넣기]</b> 버튼이 나옵니다. 안 나오면 <b>복사</b> 후 금액칸 옆 <b>📋 붙여넣기</b>를 누르세요.</p>
          </div>
        </div>

        <div class="field" data-f="category">
          <label class="lb">구분</label>
          <div class="seg" role="radiogroup">
            ${CATEGORIES.map(c => html`<button type="button" class="${c}" data-cat="${c}" role="radio">${CATEGORY_LABEL[c]}</button>`)}
          </div>
        </div>

        <div class="field" data-f="amount">
          <label class="lb" for="f-amount">금액</label>
          <div class="amount-row">
            <div class="amount-wrap">
              <input class="input" id="f-amount" name="amount" inputmode="numeric" autocomplete="off" enterkeyhint="done"
                placeholder="0" value="${expense.amount != null ? formatNumber(expense.amount) : ''}">
              <span class="unit">원</span>
            </div>
            <button type="button" class="btn secondary paste-btn" data-act="paste-amount" aria-label="복사한 금액 붙여넣기">📋<span>붙여넣기</span></button>
          </div>
          <p class="hint" data-slot="amount-hint" hidden></p>
          ${isNew && !settings.scanHintShown ? html`<div class="notice scan-hint" data-slot="scan-hint">
            <b>💡 금액 쉽게 넣기</b><br>
            ① 사진을 찍은 뒤 위 큰 사진에서 <b>금액을 길게 눌러 선택</b> → 화면 아래 <b>[금액 넣기]</b><br>
            ② 또는 금액칸을 길게 누르고 <b>텍스트 스캔</b>으로 영수증 금액을 비추기<br>
            글자로 들어와도(예: 2만3천원, ₩12,000) 숫자로 바뀝니다.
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
  const previewBox = root.querySelector('[data-slot="preview"]');
  const previewImg = root.querySelector('[data-slot="preview-img"]');
  const fullUrls = new Map(); // 사진 객체 → 원본(1600px) URL (크게 보기용)
  let selected = null;        // 크게 보는 사진

  const thumbUrl = p => {
    if (!urls.has(p)) urls.set(p, URL.createObjectURL(p.thumb));
    return urls.get(p);
  };
  const fullUrl = p => {
    if (!fullUrls.has(p)) fullUrls.set(p, URL.createObjectURL(p.blob));
    return fullUrls.get(p);
  };
  function forgetPhoto(p) {
    for (const m of [urls, fullUrls]) {
      if (m.has(p)) { URL.revokeObjectURL(m.get(p)); m.delete(p); }
    }
  }

  // 큰 미리보기: 사진 속 금액을 길게 눌러(라이브 텍스트) 복사할 수 있게 원본 크기 <img> 로 표시
  function renderPreview() {
    if (!photos.length) {
      selected = null;
      previewBox.hidden = true;
      previewImg.removeAttribute('src');
      return;
    }
    if (!photos.includes(selected)) selected = photos[0];
    const u = fullUrl(selected);
    if (previewImg.getAttribute('src') !== u) previewImg.src = u;
    previewBox.hidden = false;
  }

  function renderPhotos() {
    photoSlot.innerHTML = String(html`
      ${photos.map((p, i) => html`<div class="photo-cell ${p === selected ? 'selected' : ''}" data-sel="${i}"
          style="background-image:url(${thumbUrl(p)})" role="button" aria-label="사진 ${i + 1} 크게 보기">
        <button type="button" class="photo-del" data-del="${i}" aria-label="사진 ${i + 1} 삭제">${icons.close}</button>
        ${photos.length > 1 ? html`<span class="photo-no">${i + 1}</span>` : ''}
      </div>`)}
      <button type="button" class="photo-add" data-act="add-photo" ${processing ? 'disabled' : ''}>
        ${icons.camera}<span>${photos.length ? '사진 추가' : '영수증 촬영'}</span>
      </button>`);
  }
  function refreshPhotos() {
    renderPreview();  // 선택 사진 먼저 정함
    renderPhotos();
  }
  function setProcessing(on, text = '') {
    processing = on;
    saveButtons.forEach(b => { b.disabled = on; });
    photoStatus.hidden = !text;
    photoStatus.textContent = text;
    refreshPhotos();
  }

  photoSlot.addEventListener('click', e => {
    const del = e.target.closest('[data-del]');
    if (del) {
      const [p] = photos.splice(Number(del.dataset.del), 1);
      forgetPhoto(p);
      refreshPhotos();
      return;
    }
    if (e.target.closest('[data-act="add-photo"]')) {
      if (!processing) fileInput.click();
      return;
    }
    const cell = e.target.closest('[data-sel]');
    if (cell) {
      selected = photos[Number(cell.dataset.sel)];
      refreshPhotos();
    }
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
    if (added.length) selected = added[0]; // 방금 찍은 사진을 크게 보여줌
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

  /**
   * 들어온 글자(입력·텍스트 스캔·붙여넣기)를 금액 숫자로 변환.
   * 한글 금액('2만3천원'), 잘못 인식된 글자('12,O00'), ₩·원·쉼표가 섞여도 숫자로 바꾼다.
   * 반환: 금액을 정했으면 true
   */
  function applyAmountText(raw) {
    const v = parseAmount(raw);
    if (v != null) {
      setAmount(v);
      return true;
    }
    // 숫자가 여러 개 (여러 줄이 함께 들어온 경우) → 후보를 버튼으로 보여줌
    const cands = amountCandidates(raw).filter(n => n > 0).sort((a, b) => b - a).slice(0, 6);
    amountHint.hidden = false;
    if (cands.length > 1) {
      amountHint.innerHTML = String(html`숫자가 여러 개입니다. 금액을 고르세요:
        <span class="amount-cands">${cands.map(n => html`<button type="button" class="chip" data-amount="${n}">${formatNumber(n)}</button>`)}</span>`);
    } else {
      amountHint.textContent = '금액(숫자)을 찾지 못했습니다. 숫자를 입력하세요.';
    }
    return false;
  }

  f.amount.addEventListener('input', () => {
    if (f.amount.value.trim() === '') { amountHint.hidden = true; return; }
    applyAmountText(f.amount.value);
  });
  // iPhone 에서 붙여넣기 후 input 이벤트가 안 오는 경우 대비: 칸을 벗어나거나 값이 바뀌면 다시 숫자로 정리
  // (예: 라이브 텍스트가 20,000 을 '20.000' 으로 읽어 그대로 들어간 경우 → 20,000)
  const normalizeAmountField = () => {
    const raw = f.amount.value;
    if (raw.trim() === '') return;
    const v = parseAmount(raw);
    if (v != null && formatNumber(v) !== raw) setAmount(v);
  };
  f.amount.addEventListener('change', normalizeAmountField);
  f.amount.addEventListener('blur', normalizeAmountField);

  // 붙여넣기: 기존 값과 섞이지 않게 붙여넣은 글자만 변환해서 금액칸을 바꿈
  f.amount.addEventListener('paste', e => {
    const text = e.clipboardData?.getData('text');
    if (text == null || text === '') return;
    e.preventDefault();
    if (applyAmountText(text)) toast(`금액 ${formatNumber(parseAmount(text))}원을 넣었습니다`);
  });

  // [📋 붙여넣기] 버튼: 길게 눌러 붙여넣기가 잘 안 될 때. 복사해 둔 글자를 읽어 숫자로 변환
  root.querySelector('[data-act="paste-amount"]').addEventListener('click', async () => {
    if (!navigator.clipboard?.readText) {
      toast('이 기기에서는 버튼으로 붙여넣기를 할 수 없습니다. 사진 속 금액을 길게 눌러 선택하면 아래에 [넣기] 버튼이 나옵니다.', { type: 'error', duration: 5000 });
      return;
    }
    let text = null;
    // iPhone 은 "붙여넣기" 확인 말풍선이 뜨고, 그걸 눌러야 읽힘 → 늦어지면 안내
    const waitTip = setTimeout(() => toast('버튼 근처에 뜬 "붙여넣기" 말풍선을 눌러 주세요', { duration: 4000 }), 1200);
    try {
      text = await navigator.clipboard.readText();
    } catch {
      text = null;
    } finally {
      clearTimeout(waitTip);
    }
    if (text == null) {
      toast('복사한 글자를 읽지 못했습니다. 사진 속 금액을 길게 눌러 선택하면 아래에 [넣기] 버튼이 나옵니다.', { type: 'error', duration: 5000 });
      return;
    }
    if (text.trim() === '') {
      toast('복사한 글자가 없습니다. 사진 속 금액을 길게 눌러 먼저 복사하세요.', { type: 'error', duration: 3500 });
      return;
    }
    if (applyAmountText(text)) toast(`금액 ${formatNumber(parseAmount(text))}원을 넣었습니다`);
  });
  amountHint.addEventListener('click', e => {
    const b = e.target.closest('[data-amount]');
    if (b) setAmount(Number(b.dataset.amount));
  });

  // ---------- 사진에서 선택한 글자 → 바로 넣기 (복사·붙여넣기 없이) ----------
  // 사진 속 금액을 길게 눌러 선택(라이브 텍스트)하면 화면 아래에 [금액 넣기] 막대를 띄운다.
  const pickBar = el(html`<div class="pick-bar" role="region" aria-label="선택한 금액 넣기" hidden>
    <span class="pick-main">
      <span class="pick-label">선택한 금액 <span class="pick-raw" data-slot="pick-raw"></span></span>
      <span class="pick-btns" data-slot="pick-btns"></span>
    </span>
    <button type="button" class="pick-close" data-act="pick-close" aria-label="닫기">${icons.close}</button>
  </div>`);
  root.append(pickBar);
  const pickBtns = pickBar.querySelector('[data-slot="pick-btns"]');
  const pickRaw = pickBar.querySelector('[data-slot="pick-raw"]');

  function hidePick() {
    pickBar.hidden = true;
    pickBtns.replaceChildren();
  }

  function onSelectionChange() {
    const sel = document.getSelection();
    const text = sel ? sel.toString().trim() : '';
    if (!text) return; // 선택이 풀려도 막대는 그대로 (버튼을 누르는 순간 선택이 풀리므로)
    // 입력칸·버튼 등 화면의 다른 글자를 고른 경우는 무시 (사진 안 또는 알 수 없는 곳만)
    const node = sel.anchorNode;
    const inScreen = node && root.contains(node);
    if (inScreen && !previewBox.contains(node)) return;
    const cands = amountCandidates(text).filter(n => n > 0).sort((a, b) => b - a).slice(0, 3);
    if (!cands.length) return;
    pickBtns.innerHTML = String(html`${cands.map(n => html`<button type="button" class="btn small" data-pick="${n}">${formatNumber(n)}원 넣기</button>`)}`);
    // 실제로 인식한 글자 (줄바꿈은 ⏎ 로 보이게, 너무 길면 줄임)
    const shown = text.replace(/\s*\n\s*/g, ' ⏎ ').replace(/[^\S\n]+/g, ' ');
    pickRaw.textContent = `(인식: "${shown.length > 30 ? shown.slice(0, 30) + '…' : shown}")`;
    pickBar.hidden = false;
  }
  document.addEventListener('selectionchange', onSelectionChange);

  pickBar.addEventListener('click', e => {
    if (e.target.closest('[data-act="pick-close"]')) return hidePick();
    const b = e.target.closest('[data-pick]');
    if (!b) return;
    const v = Number(b.dataset.pick);
    setAmount(v);
    hidePick();
    document.getSelection()?.removeAllRanges();
    f.amount.scrollIntoView({ block: 'center', behavior: 'smooth' });
    toast(`금액 ${formatNumber(v)}원을 넣었습니다`);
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
        photos.forEach(forgetPhoto);
        photos = [];
        f.amount.value = '';
        f.memo.value = '';
        amountHint.hidden = true;
        refreshPhotos();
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

  refreshPhotos();
  renderCategory();
  renderDateHint();

  return {
    el: root,
    isDirty: () => processing || snapshot() !== initial,
    cleanup: () => {
      document.removeEventListener('selectionchange', onSelectionChange);
      [...urls.values(), ...fullUrls.values()].forEach(u => URL.revokeObjectURL(u));
    },
  };
}
