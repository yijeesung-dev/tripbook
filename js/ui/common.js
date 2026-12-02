// 화면 공통 부품: HTML 템플릿, 아이콘, 상단 바, 토스트, 대화상자, 오류 표시
import { escapeHtml } from '../util.js';

// ---------- HTML 템플릿 (값은 자동 이스케이프) ----------
class Raw {
  constructor(s) { this.s = s; }
  toString() { return this.s; }
}
/** 이스케이프하지 않을 HTML */
export const raw = s => new Raw(String(s));

function renderValue(v) {
  if (v == null || v === false) return '';
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(renderValue).join('');
  return escapeHtml(v);
}

/** html`<b>${값}</b>` — 값은 이스케이프되고 결과는 Raw */
export function html(strings, ...values) {
  let out = strings[0];
  for (let i = 0; i < values.length; i++) out += renderValue(values[i]) + strings[i + 1];
  return new Raw(out);
}

/** HTML 문자열 → 요소 (최상위 요소 1개) */
export function el(markup) {
  const t = document.createElement('template');
  t.innerHTML = String(markup).trim();
  return t.content.firstElementChild;
}

// ---------- 아이콘 ----------
const svg = d => raw(`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`);
export const icons = {
  back: svg('<path d="M15 5l-7 7 7 7"/>'),
  gear: svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
  edit: svg('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  camera: svg('<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/>'),
  doc: svg('<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h8"/>'),
  close: svg('<path d="M18 6L6 18M6 6l12 12"/>'),
  share: svg('<path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><path d="M16 6l-4-4-4 4M12 2v13"/>'),
};

// ---------- 상단 바 ----------
/**
 * topbar({ title, back: true, right: html`...`, brand: false })
 * 뒤로 버튼은 data-act="back" — 라우터가 처리
 */
export function topbar({ title, back = false, right = '', brand = false }) {
  return html`<header class="topbar">
    ${back ? html`<button class="icon-btn" data-act="back" aria-label="뒤로">${icons.back}</button>` : ''}
    <h1 class="${brand ? 'brand' : ''}">${title}</h1>
    ${right}
  </header>`;
}

// ---------- 토스트 ----------
function toastRoot() {
  let r = document.getElementById('toast-root');
  if (!r) {
    r = document.createElement('div');
    r.id = 'toast-root';
    r.setAttribute('role', 'status');
    r.setAttribute('aria-live', 'polite');
    document.body.append(r);
  }
  return r;
}

export function toast(message, { type = 'info', duration = 2200 } = {}) {
  const t = document.createElement('div');
  t.className = 'toast' + (type === 'error' ? ' error' : '');
  t.textContent = message;
  toastRoot().append(t);
  setTimeout(() => t.remove(), duration);
}

// ---------- 대화상자 ----------
/** 확인 창. 확인 → true, 취소 → false */
export function confirmDialog({ title = '', message = '', ok = '확인', cancel = '취소', danger = false } = {}) {
  return new Promise(resolve => {
    const back = el(html`<div class="dialog-backdrop" role="dialog" aria-modal="true">
      <div class="dialog">
        ${title ? html`<h2>${title}</h2>` : ''}
        <p>${message}</p>
        <div class="actions">
          ${cancel ? html`<button class="btn secondary" data-r="0">${cancel}</button>` : ''}
          <button class="btn ${danger ? 'danger-fill' : ''}" data-r="1">${ok}</button>
        </div>
      </div>
    </div>`);
    const done = v => {
      back.remove();
      document.removeEventListener('keydown', onKey);
      resolve(v);
    };
    const onKey = e => { if (e.key === 'Escape') done(false); };
    back.addEventListener('click', e => {
      const b = e.target.closest('[data-r]');
      if (b) done(b.dataset.r === '1');
      else if (e.target === back && cancel) done(false);
    });
    document.addEventListener('keydown', onKey);
    document.body.append(back);
    back.querySelector('[data-r="1"]').focus();
  });
}

/** 알림 창 (확인 버튼만) */
export function alertDialog({ title = '', message = '', ok = '확인' } = {}) {
  return confirmDialog({ title, message, ok, cancel: '' });
}

// ---------- 오류 ----------
export function errorMessage(e) {
  if (!e) return '알 수 없는 오류가 발생했습니다.';
  return e.message || String(e);
}

/** 오류 표시: 저장 공간 부족은 대화상자, 나머지는 토스트 */
export function showError(e) {
  console.error(e);
  if (e && e.code === 'quota') {
    alertDialog({ title: '저장 공간 부족', message: errorMessage(e) });
  } else {
    toast(errorMessage(e), { type: 'error', duration: 3500 });
  }
}

/** 전체 화면 오류 (앱을 사용할 수 없을 때) */
export function fatalScreen(root, title, message) {
  root.innerHTML = String(html`<div class="fatal">
    <div style="font-size:48px">⚠️</div>
    <h1>${title}</h1>
    <p>${message}</p>
    <button class="btn" onclick="location.reload()">다시 시도</button>
  </div>`);
}

/** 버튼 연타 방지: 실행 중에는 비활성화 */
export async function busy(button, fn) {
  if (button.disabled) return;
  button.disabled = true;
  try {
    return await fn();
  } finally {
    button.disabled = false;
  }
}
