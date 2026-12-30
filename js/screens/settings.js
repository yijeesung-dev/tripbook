// 화면 ⑦ 설정  #/settings
import * as db from '../db.js';
import { MAX_AMOUNT } from '../calc.js';
import { readBackup, restoreBackup } from '../backup.js';
import { formatNumber, parseAmount, formatWon } from '../util.js';
import { formatBytes } from '../share.js';
import { APP_VERSION } from '../version.js';
import { html, el, topbar, confirmDialog, toast, showError, busy } from '../ui/common.js';
import { attachBackupButton } from '../ui/backupFlow.js';
import { app } from '../app-context.js';

function formatDateTime(iso) {
  if (!iso) return '없음';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '없음';
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}.${d.getMonth() + 1}.${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export async function render(ctx) {
  const [settings, counts] = await Promise.all([db.getSettings(), db.counts()]);

  const root = el(html`<div class="screen">
    ${topbar({ title: '설정', back: true })}
    <main class="content">
      <h2 class="section-title">출장비 한도 기본값</h2>
      <form class="card form" data-slot="limits" novalidate>
        <div class="row2">
          <div class="field" data-f="dailyLimit">
            <label class="lb" for="s-daily">일비 (1일)</label>
            <div class="amount-wrap"><input class="input small-amount" id="s-daily" inputmode="numeric" value="${formatNumber(settings.dailyLimit)}"><span class="unit">원</span></div>
          </div>
          <div class="field" data-f="lodgingLimit">
            <label class="lb" for="s-lodging">숙박비 (1박)</label>
            <div class="amount-wrap"><input class="input small-amount" id="s-lodging" inputmode="numeric" value="${formatNumber(settings.lodgingLimit)}"><span class="unit">원</span></div>
          </div>
        </div>
        <div class="row2">
          <div class="field" data-f="taxiLimit">
            <label class="lb" for="s-taxi">택시비 (1일)</label>
            <div class="amount-wrap"><input class="input small-amount" id="s-taxi" inputmode="numeric" value="${formatNumber(settings.taxiLimit)}"><span class="unit">원</span></div>
          </div>
        </div>
        <p class="hint" style="margin-top:-6px">새로 등록하는 출장부터 적용됩니다. 이미 등록한 출장의 한도는 바뀌지 않습니다.</p>
        <button class="btn block" type="submit" style="margin-top:12px">한도 저장</button>
      </form>

      <h2 class="section-title">백업</h2>
      <section class="card">
        <div class="kv"><span>마지막 백업</span><b data-slot="last">${formatDateTime(settings.lastBackupAt)}</b></div>
        <div class="kv"><span>현재 데이터</span><b>출장 ${counts.trips}건 · 영수증 ${counts.expenses}건 · 사진 ${counts.photos}장</b></div>
        <p class="hint">백업 파일(ZIP)을 "파일" 앱이나 메일로 저장해 두세요. 앱을 지우거나 폰을 바꾸면 데이터가 사라집니다.</p>
        <button class="btn block" data-act="backup" style="margin-top:10px" ${counts.trips ? '' : 'disabled'}>백업 파일 만들기</button>
        <p class="hint" data-slot="backup-status" hidden></p>
      </section>

      <h2 class="section-title">복원</h2>
      <section class="card">
        <p class="hint" style="margin-top:0">백업 파일을 선택하면 <b>현재 데이터를 모두 지우고</b> 백업 내용으로 바꿉니다.</p>
        <button class="btn secondary block" data-act="restore">백업 파일 선택</button>
        <input type="file" accept=".zip,application/zip,application/x-zip-compressed" hidden data-slot="restore-file">
      </section>

      <h2 class="section-title">저장 공간</h2>
      <section class="card" data-slot="storage">
        <div class="kv"><span>사용량</span><b data-slot="usage">확인 중…</b></div>
        <div class="kv"><span>영구 저장</span><b data-slot="persist">확인 중…</b></div>
      </section>

      <h2 class="section-title">앱 정보</h2>
      <section class="card">
        <div class="kv"><span>버전</span><b>tripbook ${APP_VERSION}</b></div>
        <button class="btn secondary block" data-act="update" style="margin-top:10px" ${app.checkUpdate ? '' : 'hidden'}>업데이트 확인</button>
      </section>
    </main>
  </div>`);

  // ---------- 한도 ----------
  const form = root.querySelector('[data-slot="limits"]');
  const inputs = { dailyLimit: root.querySelector('#s-daily'), lodgingLimit: root.querySelector('#s-lodging'), taxiLimit: root.querySelector('#s-taxi') };
  let saved = { dailyLimit: settings.dailyLimit, lodgingLimit: settings.lodgingLimit, taxiLimit: settings.taxiLimit };
  const readLimits = () => ({
    dailyLimit: inputs.dailyLimit.value.trim() === '' ? null : parseAmount(inputs.dailyLimit.value),
    lodgingLimit: inputs.lodgingLimit.value.trim() === '' ? null : parseAmount(inputs.lodgingLimit.value),
    taxiLimit: inputs.taxiLimit.value.trim() === '' ? null : parseAmount(inputs.taxiLimit.value),
  });
  for (const input of Object.values(inputs)) {
    input.addEventListener('input', () => {
      const v = parseAmount(input.value);
      if (v != null) input.value = formatNumber(v);
    });
  }
  form.addEventListener('submit', e => {
    e.preventDefault();
    busy(form.querySelector('[type="submit"]'), async () => {
      const v = readLimits();
      root.querySelectorAll('[data-slot="limits"] .err-msg').forEach(x => x.remove());
      root.querySelectorAll('[data-slot="limits"] .field').forEach(x => x.classList.remove('err'));
      let ok = true;
      for (const [k, val] of Object.entries(v)) {
        if (val == null || val < 0 || val > MAX_AMOUNT) {
          ok = false;
          const box = root.querySelector(`.field[data-f="${k}"]`);
          box.classList.add('err');
          box.append(el(html`<p class="err-msg">금액을 확인하세요</p>`));
        }
      }
      if (!ok) return;
      try {
        await db.saveSettings(v);
        saved = v;
        toast(`저장했습니다 (일비 ${formatWon(v.dailyLimit)}, 숙박비 ${formatWon(v.lodgingLimit)}, 택시비 ${formatWon(v.taxiLimit)})`);
      } catch (err) {
        showError(err);
      }
    });
  });

  // ---------- 백업 ----------
  attachBackupButton(
    root.querySelector('[data-act="backup"]'),
    root.querySelector('[data-slot="backup-status"]'),
    async () => {
      const s = await db.getSettings();
      root.querySelector('[data-slot="last"]').textContent = formatDateTime(s.lastBackupAt);
    },
  );

  // ---------- 복원 ----------
  const fileInput = root.querySelector('[data-slot="restore-file"]');
  root.querySelector('[data-act="restore"]').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    fileInput.value = '';
    if (!file) return;
    let preview;
    try {
      preview = await readBackup(file);
    } catch (e) {
      showError(e);
      return;
    }
    const c = preview.counts;
    const ok = await confirmDialog({
      title: '백업으로 복원',
      message: `백업 일시: ${formatDateTime(preview.exportedAt)}\n출장 ${c.trips}건 · 영수증 ${c.expenses}건 · 사진 ${c.photos}장\n\n현재 데이터(출장 ${counts.trips}건, 영수증 ${counts.expenses}건)를 모두 지우고 바꿉니다.`,
      ok: '복원',
      danger: true,
    });
    if (!ok) return;
    try {
      await restoreBackup(preview);
      toast('복원했습니다');
      ctx.router.replace('/', { force: true });
    } catch (e) {
      showError(e);
    }
  });

  // ---------- 저장 공간 ----------
  (async () => {
    const usageEl = root.querySelector('[data-slot="usage"]');
    const persistEl = root.querySelector('[data-slot="persist"]');
    try {
      const est = await navigator.storage?.estimate?.();
      usageEl.textContent = est ? `${formatBytes(est.usage || 0)}${est.quota ? ` / ${formatBytes(est.quota)}` : ''}` : '알 수 없음';
    } catch { usageEl.textContent = '알 수 없음'; }
    try {
      const p = await navigator.storage?.persisted?.();
      persistEl.textContent = p ? '켜짐' : '꺼짐';
    } catch { persistEl.textContent = '알 수 없음'; }
  })();

  // ---------- 업데이트 ----------
  root.querySelector('[data-act="update"]').addEventListener('click', e => busy(e.currentTarget, () => app.checkUpdate?.(true)));

  return {
    el: root,
    isDirty: () => {
      const v = readLimits();
      return v.dailyLimit !== saved.dailyLimit || v.lodgingLimit !== saved.lodgingLimit || v.taxiLimit !== saved.taxiLimit;
    },
  };
}
