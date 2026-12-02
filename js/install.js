// 설치(홈 화면 추가) 여부 판단, 영구 저장 요청. DOM 은 다루지 않음 (안내 화면은 ui/installGuide.js)

/** 홈 화면 앱으로 실행 중인지 */
export function isStandalone(win = globalThis) {
  try {
    if (win.navigator?.standalone === true) return true;
    return !!win.matchMedia?.('(display-mode: standalone)').matches;
  } catch {
    return false;
  }
}

/** 'ios' | 'android' | 'other' */
export function platformOf(ua = navigator.userAgent, nav = navigator) {
  if (/iPad|iPhone|iPod/.test(ua)) return 'ios';
  // iPadOS 는 Mac 처럼 보임
  if (/Macintosh/.test(ua) && (nav?.maxTouchPoints || 0) > 1) return 'ios';
  if (/Android/i.test(ua)) return 'android';
  return 'other';
}

/** iOS 에서 홈 화면 추가가 안 되는 앱 내부 브라우저(카카오톡 등)인지 */
export function isInAppBrowser(ua = navigator.userAgent) {
  return /KAKAOTALK|NAVER\(inapp|Instagram|FBAN|FBAV|Line\//i.test(ua);
}

const SKIP_KEY = 'tripbook-install-skip';

/**
 * 설치 안내를 보여줄지. → 'ios' | 'android' | null
 * skipped: 이번 세션에서 [그냥 사용하기]를 눌렀는지
 */
export function installGuideFor({ platform, standalone, skipped }) {
  if (standalone || skipped) return null;
  if (platform === 'ios' || platform === 'android') return platform;
  return null;
}

export function wasSkipped() {
  try { return sessionStorage.getItem(SKIP_KEY) === '1'; } catch { return false; }
}

export function markSkipped() {
  try { sessionStorage.setItem(SKIP_KEY, '1'); } catch { /* 무시 */ }
}

/** 영구 저장 요청 (브라우저가 저장 공간 부족 시 데이터를 지우지 않도록). → 켜짐 여부 */
export async function requestPersist() {
  try {
    if (!navigator.storage?.persist) return false;
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

// Android Chrome 설치 이벤트 보관 (안내 화면의 [앱 설치] 버튼에서 사용)
let deferredPrompt = null;
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault();
    deferredPrompt = e;
    window.dispatchEvent(new Event('tripbook:installable'));
  });
}

export function canPromptInstall() {
  return !!deferredPrompt;
}

/** Android [앱 설치] → 'accepted' | 'dismissed' | 'unavailable' */
export async function promptInstall() {
  if (!deferredPrompt) return 'unavailable';
  const p = deferredPrompt;
  deferredPrompt = null;
  await p.prompt();
  const choice = await p.userChoice;
  return choice?.outcome || 'dismissed';
}
