// 백업 만들기 → 공유하기 (2단계 버튼). 배너와 설정 화면에서 함께 사용
import { createBackup, markBackedUp, shouldRemindBackup, snoozeReminder } from '../backup.js';
import { shareFile, formatBytes } from '../share.js';
import * as db from '../db.js';
import { today } from '../util.js';
import { html, el, toast, showError } from './common.js';

/**
 * 버튼 하나로 "백업 파일 만들기" → "공유하기" 흐름을 처리.
 * button: 누를 버튼, status: 진행 상황을 보여줄 요소, onDone: 백업(공유/저장) 완료 시
 */
export function attachBackupButton(button, status, onDone = () => {}) {
  let result = null;
  let working = false;
  const label = button.innerHTML;

  button.addEventListener('click', async () => {
    if (working) return;
    if (!result) {
      working = true;
      button.disabled = true;
      status.hidden = false;
      status.textContent = '백업 파일 만드는 중…';
      try {
        result = await createBackup((d, t) => { status.textContent = `백업 파일 만드는 중 ${d} / ${t}`; });
        status.textContent = `${result.fileName} · ${formatBytes(result.blob.size)} · 출장 ${result.counts.trips}건, 영수증 ${result.counts.expenses}건`;
        button.textContent = '공유하기 (파일에 저장)';
      } catch (e) {
        status.hidden = true;
        showError(e);
      } finally {
        working = false;
        button.disabled = false;
      }
      return;
    }
    // 사용자 동작 직후 바로 공유 (iOS 제한)
    try {
      const r = await shareFile(result.blob, result.fileName, 'application/zip');
      if (r === 'cancelled') return;
      await markBackedUp();
      toast('백업했습니다');
      result = null;
      button.innerHTML = label;
      onDone();
    } catch (e) {
      showError(e);
    }
  });
}

/** 출장 목록 상단 백업 권유 배너 (필요 없으면 null) */
export async function backupBanner() {
  const [settings, trips] = await Promise.all([db.getSettings(), db.listTrips()]);
  const r = shouldRemindBackup(settings, trips, today());
  if (!r.remind) return null;
  const box = el(html`<div class="notice backup-banner" role="region" aria-label="백업 권유">
    <b>💾 백업해 두세요</b><br>${r.reason} 앱을 지우거나 폰을 바꾸면 영수증이 사라집니다.
    <div class="banner-actions">
      <button class="btn small" data-act="backup">지금 백업</button>
      <button class="link-btn" data-act="later">나중에</button>
    </div>
    <p class="hint" data-slot="status" hidden></p>
  </div>`);
  attachBackupButton(box.querySelector('[data-act="backup"]'), box.querySelector('[data-slot="status"]'), () => box.remove());
  box.querySelector('[data-act="later"]').addEventListener('click', async () => {
    box.remove();
    try { await snoozeReminder(); } catch (e) { showError(e); }
  });
  return box;
}
