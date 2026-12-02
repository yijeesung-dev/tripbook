// 백업과 복원 (ZIP: data.json + photos/<id>.jpg + thumbs/<id>.jpg)
import * as db from './db.js';
import { createZip, readZip } from './zip.js';
import { today, now, addDays, daysBetween, toDateStr, compactDate } from './util.js';
import { APP_VERSION } from './version.js';

export const BACKUP_FORMAT = 'tripbook-backup';
export const BACKUP_VERSION = 1;
export const REMIND_DAYS = 14;
export const SNOOZE_DAYS = 3;

export class BackupError extends Error {
  constructor(message) {
    super(message);
    this.code = 'backup';
  }
}

export function backupFileName(date = today()) {
  return `tripbook-backup-${compactDate(date)}.zip`;
}

/** 전체 백업 → { blob, fileName, counts } */
export async function createBackup(onProgress = () => {}) {
  const all = await db.exportAll();
  const data = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    appVersion: APP_VERSION,
    exportedAt: now(),
    settings: all.settings,
    trips: all.trips,
    expenses: all.expenses,
    photos: all.photos.map(({ blob, thumb, ...meta }) => meta),
  };
  const entries = [{ name: 'data.json', data: JSON.stringify(data) }];
  for (const p of all.photos) {
    entries.push({ name: `photos/${p.id}.jpg`, data: p.blob });
    entries.push({ name: `thumbs/${p.id}.jpg`, data: p.thumb });
  }
  const blob = await createZip(entries, { onProgress });
  return {
    blob,
    fileName: backupFileName(),
    counts: { trips: all.trips.length, expenses: all.expenses.length, photos: all.photos.length },
  };
}

/** 공유·저장에 성공했을 때 호출 */
export async function markBackedUp() {
  await db.saveSettings({ lastBackupAt: now(), backupSnoozeUntil: null });
}

/**
 * 백업 파일 검사 → 미리보기 { exportedAt, counts, data, files }
 * 문제가 있으면 BackupError
 */
export async function readBackup(file) {
  let files;
  try {
    files = await readZip(file);
  } catch {
    throw new BackupError('tripbook 백업 파일이 아닙니다. ZIP 파일을 선택하세요.');
  }
  const json = files.get('data.json');
  if (!json) throw new BackupError('tripbook 백업 파일이 아닙니다. (data.json 없음)');
  let data;
  try {
    data = JSON.parse(await json.text());
  } catch {
    throw new BackupError('백업 파일이 손상되었습니다. (data.json 읽기 실패)');
  }
  if (data.format !== BACKUP_FORMAT) throw new BackupError('tripbook 백업 파일이 아닙니다.');
  if (!(data.version <= BACKUP_VERSION)) throw new BackupError('더 새로운 버전의 앱에서 만든 백업입니다. 앱을 업데이트한 뒤 복원하세요.');
  for (const k of ['settings', 'trips', 'expenses', 'photos']) {
    if (!Array.isArray(data[k])) throw new BackupError('백업 파일이 손상되었습니다.');
  }

  // 연결 관계와 사진 파일 확인
  const tripIds = new Set(data.trips.map(t => t.id));
  const expIds = new Set(data.expenses.map(e => e.id));
  if (data.trips.some(t => !t.id) || data.expenses.some(e => !e.id || !tripIds.has(e.tripId))) {
    throw new BackupError('백업 파일이 손상되었습니다. (출장·영수증 연결 오류)');
  }
  const missing = data.photos.filter(p => !expIds.has(p.expenseId) || !files.has(`photos/${p.id}.jpg`) || !files.has(`thumbs/${p.id}.jpg`));
  if (missing.length) throw new BackupError(`백업 파일이 손상되었습니다. (사진 ${missing.length}장 누락)`);

  return {
    exportedAt: data.exportedAt,
    counts: { trips: data.trips.length, expenses: data.expenses.length, photos: data.photos.length },
    data,
    files,
  };
}

/** 미리보기로 확인한 백업으로 현재 데이터를 전부 교체 (실패하면 기존 데이터 유지) */
export async function restoreBackup(preview) {
  const { data, files } = preview;
  const photos = [];
  for (const p of data.photos) {
    photos.push({
      ...p,
      blob: await files.get(`photos/${p.id}.jpg`).blob('image/jpeg'),
      thumb: await files.get(`thumbs/${p.id}.jpg`).blob('image/jpeg'),
    });
  }
  // 복원 후에는 "그 백업 시점까지는 백업됨" 상태로 둔다
  const settings = data.settings.filter(r => r.key !== 'lastBackupAt' && r.key !== 'backupSnoozeUntil');
  settings.push({ key: 'lastBackupAt', value: data.exportedAt || now() });
  await db.replaceAll({ settings, trips: data.trips, expenses: data.expenses, photos });
}

/** ISO 시각 → 현지 날짜 'YYYY-MM-DD' */
function isoToLocalDate(iso) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : toDateStr(d);
}

/**
 * 백업 권유 여부. → { remind: boolean, reason: string }
 * hasData: 출장이 하나라도 있는지
 */
export function shouldRemindBackup(settings, trips, todayStr, hasData = trips.length > 0) {
  if (!hasData) return { remind: false, reason: '' };
  if (settings.backupSnoozeUntil && todayStr < settings.backupSnoozeUntil) return { remind: false, reason: '' };
  const last = settings.lastBackupAt ? isoToLocalDate(settings.lastBackupAt) : null;
  if (!last) return { remind: true, reason: '아직 백업한 적이 없습니다.' };
  const days = daysBetween(last, todayStr);
  if (days >= REMIND_DAYS) return { remind: true, reason: `마지막 백업 후 ${days}일이 지났습니다.` };
  const ended = trips.filter(t => t.endDate < todayStr && t.endDate >= last);
  if (ended.length) return { remind: true, reason: `끝난 출장(${ended[0].name}${ended.length > 1 ? ` 외 ${ended.length - 1}건` : ''})이 있습니다.` };
  return { remind: false, reason: '' };
}

/** [나중에] → 3일간 숨김 */
export async function snoozeReminder(todayStr = today()) {
  await db.saveSettings({ backupSnoozeUntil: addDays(todayStr, SNOOZE_DAYS) });
}
