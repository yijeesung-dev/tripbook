// 앱 시작점: DB 열기, 라우터 연결
import { openDB, useDatabase } from './db.js';
import { Router } from './router.js';
import { fatalScreen } from './ui/common.js';
import { backupBanner } from './ui/backupFlow.js';
import { app } from './app-context.js';
import { initUpdates } from './update.js';
import { installGuideFor, platformOf, isStandalone, wasSkipped, requestPersist } from './install.js';
import { showInstallGuide } from './ui/installGuide.js';
import * as tripList from './screens/tripList.js';
import * as tripForm from './screens/tripForm.js';
import * as tripDetail from './screens/tripDetail.js';
import * as expenseForm from './screens/expenseForm.js';
import * as expenseView from './screens/expenseView.js';
import * as pdfScreen from './screens/pdfScreen.js';
import * as settings from './screens/settings.js';

const routes = [
  { path: '/', screen: tripList, parent: null },
  { path: '/settings', screen: settings, parent: () => '/' },
  { path: '/trip/new', screen: tripForm, parent: () => '/' },
  { path: '/trip/:tripId', screen: tripDetail, parent: () => '/' },
  { path: '/trip/:tripId/edit', screen: tripForm, parent: p => `/trip/${p.tripId}` },
  { path: '/trip/:tripId/expense/new', screen: expenseForm, parent: p => `/trip/${p.tripId}` },
  { path: '/trip/:tripId/pdf', screen: pdfScreen, parent: p => `/trip/${p.tripId}` },
  // 영수증 화면의 상위 경로는 화면에서 출장 id 를 알아낸 뒤 setParent 로 지정
  { path: '/expense/:expenseId', screen: expenseView, parent: () => '/' },
  { path: '/expense/:expenseId/edit', screen: expenseForm, parent: p => `/expense/${p.expenseId}` },
];

async function main() {
  const root = document.getElementById('app');
  const params = new URLSearchParams(location.search);
  // 자동 테스트용: 별도 DB 사용, Service Worker·설치 안내 끔
  const testMode = params.has('db');
  if (testMode) useDatabase(params.get('db'));

  let router = null;
  if (!testMode && !params.has('nosw')) {
    // 설치 안내 화면이 떠 있는 동안에도 앱 파일을 미리 저장해 둠
    initUpdates({ isDirty: () => !!router?.current?.view?.isDirty?.() })
      .then(check => { app.checkUpdate = check; })
      .catch(e => console.warn(e));
  }

  // 설치 안내 (iPhone Safari 탭 / Android 브라우저). ?installGuide=ios|android 로 강제 표시(테스트용)
  const guide = params.get('installGuide') || (testMode ? null : installGuideFor({
    platform: platformOf(),
    standalone: isStandalone(),
    skipped: wasSkipped(),
  }));
  if (guide) await showInstallGuide(root, guide);

  try {
    await openDB();
  } catch (e) {
    fatalScreen(root, '데이터 저장소를 열 수 없습니다', e.message);
    return;
  }
  if (!testMode) requestPersist();

  app.backupBanner = backupBanner;

  router = new Router(root, routes);
  window.__tripbook = { router }; // 디버그·테스트용
  await router.start();
}

main();
