// 설치 안내 화면 (iPhone Safari 탭 / Android 브라우저로 열었을 때)
import { html, el, icons } from './common.js';
import { canPromptInstall, promptInstall, markSkipped, isInAppBrowser } from '../install.js';

const step = (n, body) => html`<li class="step"><span class="no">${n}</span><div>${body}</div></li>`;

/** 안내 화면을 그리고, [그냥 사용하기]를 누르면 resolve */
export function showInstallGuide(root, platform) {
  return new Promise(resolve => {
    const inApp = isInAppBrowser();
    const ios = platform === 'ios';
    const view = el(html`<div class="screen install-guide">
      <main class="content">
        <div class="ig-head">
          <img src="icons/icon-180.png" alt="" width="72" height="72">
          <h1>tripbook 설치하기</h1>
          <p>홈 화면에 추가하면 인터넷 없이도 앱처럼 쓸 수 있습니다.</p>
        </div>
        ${inApp ? html`<div class="notice">지금은 다른 앱 안의 브라우저로 열려 있어 설치할 수 없습니다.<br>
          오른쪽 위 메뉴에서 <b>${ios ? 'Safari로 열기' : '다른 브라우저로 열기'}</b>를 누르세요.</div>` : ''}
        ${ios ? html`<ol class="steps">
          ${step(1, html`화면 아래(또는 위)의 <b>공유 버튼</b> <span class="ig-icon">${icons.share}</span> 을 누릅니다.`)}
          ${step(2, html`목록에서 <b>홈 화면에 추가</b>를 누릅니다.`)}
          ${step(3, html`홈 화면에 생긴 <b>tripbook</b> 아이콘으로 실행합니다.`)}
        </ol>` : html`
        <button class="btn block" data-act="install" ${canPromptInstall() ? '' : 'hidden'}>${icons.plus} 앱 설치</button>
        <ol class="steps" data-slot="android-steps">
          ${step(1, html`브라우저 오른쪽 위 <b>메뉴(⋮)</b>를 누릅니다.`)}
          ${step(2, html`<b>앱 설치</b> 또는 <b>홈 화면에 추가</b>를 누릅니다.`)}
          ${step(3, html`홈 화면의 <b>tripbook</b> 아이콘으로 실행합니다.`)}
        </ol>`}
        <div class="notice">⚠️ 브라우저 탭과 홈 화면 앱은 <b>데이터가 따로 저장</b>됩니다. 영수증은 꼭 홈 화면 아이콘으로 실행해서 입력하세요.</div>
        <button class="link-btn ig-skip" data-act="skip">설치하지 않고 그냥 사용하기</button>
      </main>
    </div>`);

    const installBtn = view.querySelector('[data-act="install"]');
    const onInstallable = () => { if (installBtn) installBtn.hidden = false; };
    window.addEventListener('tripbook:installable', onInstallable);
    installBtn?.addEventListener('click', async () => {
      const r = await promptInstall();
      if (r === 'accepted') installBtn.textContent = '설치되었습니다. 홈 화면의 아이콘으로 실행하세요.';
    });
    view.querySelector('[data-act="skip"]').addEventListener('click', () => {
      window.removeEventListener('tripbook:installable', onInstallable);
      markSkipped();
      resolve();
    });
    root.replaceChildren(view);
  });
}
