// Service Worker 등록과 새 버전 알림
//  - 새 버전이 설치되면 대기 상태로 두고 배너로 알림 → [업데이트]를 누르면 적용 후 새로고침
//  - 사용 중에 화면이 갑자기 바뀌지 않도록 자동 새로고침하지 않음
import { html, el, toast, confirmDialog } from './ui/common.js';

const CHECK_INTERVAL = 60 * 60 * 1000; // 앱으로 돌아올 때 최대 1시간에 한 번 확인

let registration = null;
let applying = false;
let lastCheck = 0;
let bannerEl = null;

/**
 * 등록. isDirty(): 작성 중인지 (업데이트 전에 확인)
 * 반환: checkUpdate(manual) 함수 (설정 화면의 [업데이트 확인])
 */
export async function initUpdates({ isDirty = () => false } = {}) {
  if (!('serviceWorker' in navigator)) return null;
  try {
    registration = await navigator.serviceWorker.register('./sw.js');
  } catch (e) {
    console.warn('Service Worker 등록 실패', e);
    return null;
  }

  // 업데이트를 적용할 때만 새로고침 (최초 설치 때 clients.claim 으로 바뀌는 것은 무시)
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (applying) location.reload();
  });

  const watch = worker => {
    worker?.addEventListener('statechange', () => {
      if (worker.state === 'installed' && navigator.serviceWorker.controller) showBanner(isDirty);
    });
  };
  if (registration.waiting && navigator.serviceWorker.controller) showBanner(isDirty);
  watch(registration.installing);
  registration.addEventListener('updatefound', () => watch(registration.installing));

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - lastCheck > CHECK_INTERVAL) checkUpdate(false);
  });
  lastCheck = Date.now();
  return checkUpdate;
}

/** 새 버전 확인. manual: 결과를 알려줌 */
export async function checkUpdate(manual = false) {
  if (!registration) {
    if (manual) toast('이 브라우저에서는 업데이트 확인을 할 수 없습니다');
    return false;
  }
  lastCheck = Date.now();
  try {
    await registration.update();
  } catch {
    if (manual) toast('인터넷에 연결되어 있지 않아 확인할 수 없습니다', { type: 'error' });
    return false;
  }
  // 설치 중이면 끝날 때까지 잠깐 기다림
  const w = registration.installing;
  if (w) {
    await new Promise(resolve => {
      const done = () => { if (w.state !== 'installing') resolve(); };
      w.addEventListener('statechange', done);
      setTimeout(resolve, 10000);
    });
  }
  const has = !!registration.waiting;
  if (manual && !has) toast('최신 버전입니다');
  return has;
}

function showBanner(isDirty) {
  if (bannerEl) return;
  bannerEl = el(html`<div class="update-banner" role="status">
    <span>새 버전이 있습니다</span>
    <button class="btn small" data-act="apply">업데이트</button>
  </div>`);
  bannerEl.querySelector('[data-act="apply"]').addEventListener('click', async () => {
    if (isDirty() && !await confirmDialog({
      title: '업데이트',
      message: '작성 중인 내용이 사라집니다.\n지금 업데이트할까요?',
      ok: '업데이트',
      danger: true,
    })) return;
    applyUpdate();
  });
  document.body.append(bannerEl);
}

export function applyUpdate() {
  const w = registration?.waiting;
  if (!w) {
    location.reload();
    return;
  }
  applying = true;
  w.postMessage('SKIP_WAITING');
}
