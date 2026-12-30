// 데이터 저장소 (IndexedDB). DOM 접근 없음.
//
// 저장소
//   settings : { key, value }
//   trips    : Trip    (인덱스 startDate)
//   expenses : Expense (인덱스 tripId)
//   photos   : Photo   (인덱스 expenseId, tripId) — { id, expenseId, tripId, order, blob, thumb, width, height }
import { newId, now } from './util.js';
import { DEFAULT_LIMITS } from './calc.js';

const DB_VERSION = 1;
const STORES = ['settings', 'trips', 'expenses', 'photos'];

export const DEFAULT_SETTINGS = {
  ...DEFAULT_LIMITS,         // dailyLimit 30000, lodgingLimit 100000, taxiLimit 50000
  lastBackupAt: null,        // 마지막 백업 일시 (ISO)
  backupSnoozeUntil: null,   // 백업 권유 [나중에] 숨김 종료일 (YYYY-MM-DD)
  scanHintShown: false,      // 텍스트 스캔 안내 표시 여부
  pdfPerPage: 2,             // PDF 페이지당 장수
  pdfCover: true,            // PDF 표지 포함
};

let dbName = 'tripbook';
let dbPromise = null;

export class DbError extends Error {
  constructor(code, message, cause) {
    super(message);
    this.code = code;
    this.cause = cause;
  }
}

export function wrapError(e) {
  if (e instanceof DbError) return e;
  if (e && e.name === 'QuotaExceededError') {
    return new DbError('quota', '저장 공간이 부족합니다. 백업 후 지난 출장을 삭제하세요.', e);
  }
  return new DbError('db', '데이터를 저장하거나 불러오지 못했습니다.' + (e && e.message ? ` (${e.message})` : ''), e);
}

/** 사용할 DB 이름 변경 (테스트용) */
export function useDatabase(name) {
  if (dbPromise) dbPromise.then(db => db.close()).catch(() => {});
  dbPromise = null;
  dbName = name;
}

/** DB 삭제 (테스트용) */
export async function deleteDatabase(name = dbName) {
  if (name === dbName && dbPromise) {
    (await dbPromise.catch(() => null))?.close();
    dbPromise = null;
  }
  await new Promise((resolve, reject) => {
    const r = indexedDB.deleteDatabase(name);
    r.onsuccess = () => resolve();
    r.onerror = () => reject(r.error);
    r.onblocked = () => resolve();
  });
}

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) {
      reject(new DbError('unsupported', '이 브라우저에서는 데이터를 저장할 수 없습니다.'));
      return;
    }
    const r = indexedDB.open(dbName, DB_VERSION);
    r.onupgradeneeded = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings', { keyPath: 'key' });
      if (!db.objectStoreNames.contains('trips')) {
        db.createObjectStore('trips', { keyPath: 'id' }).createIndex('startDate', 'startDate');
      }
      if (!db.objectStoreNames.contains('expenses')) {
        db.createObjectStore('expenses', { keyPath: 'id' }).createIndex('tripId', 'tripId');
      }
      if (!db.objectStoreNames.contains('photos')) {
        const s = db.createObjectStore('photos', { keyPath: 'id' });
        s.createIndex('expenseId', 'expenseId');
        s.createIndex('tripId', 'tripId');
      }
    };
    r.onsuccess = () => {
      const db = r.result;
      db.onversionchange = () => { db.close(); dbPromise = null; };
      resolve(db);
    };
    r.onerror = () => reject(new DbError('open', '데이터 저장소를 열 수 없습니다. 사생활 보호 모드라면 해제하세요.', r.error));
    r.onblocked = () => reject(new DbError('blocked', '앱이 다른 창에서 열려 있습니다. 다른 창을 닫고 다시 시도하세요.'));
  });
  dbPromise.catch(() => { dbPromise = null; });
  return dbPromise;
}

/**
 * 트랜잭션 실행. fn(t)은 동기적으로 요청을 만들고, 결과가 필요하면
 * "완료 후 호출할 함수"를 반환한다. 트랜잭션이 끝나야(complete) 결과를 돌려준다.
 */
async function tx(storeNames, mode, fn) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    let t;
    try {
      t = db.transaction(storeNames, mode);
    } catch (e) {
      reject(wrapError(e));
      return;
    }
    let getter;
    t.oncomplete = () => {
      try { resolve(typeof getter === 'function' ? getter() : getter); } catch (e) { reject(wrapError(e)); }
    };
    t.onabort = () => reject(wrapError(t.error || new DOMException('트랜잭션 취소', 'AbortError')));
    try {
      getter = fn(t);
    } catch (e) {
      try { t.abort(); } catch { /* 이미 끝남 */ }
      reject(wrapError(e));
    }
  });
}

// ---------- 설정 ----------
export async function getSettings() {
  const rows = await tx('settings', 'readonly', t => {
    const r = t.objectStore('settings').getAll();
    return () => r.result;
  });
  const s = { ...DEFAULT_SETTINGS };
  for (const row of rows) s[row.key] = row.value;
  return s;
}

/** 일부 필드만 저장 */
export async function saveSettings(patch) {
  await tx('settings', 'readwrite', t => {
    const store = t.objectStore('settings');
    for (const [key, value] of Object.entries(patch)) store.put({ key, value });
  });
}

// ---------- 출장 ----------
export async function listTrips() {
  const list = await tx('trips', 'readonly', t => {
    const r = t.objectStore('trips').getAll();
    return () => r.result;
  });
  return list.sort((a, b) => (a.startDate < b.startDate ? 1 : a.startDate > b.startDate ? -1 : 0));
}

export async function getTrip(id) {
  return tx('trips', 'readonly', t => {
    const r = t.objectStore('trips').get(id);
    return () => r.result || null;
  });
}

/** 신규면 id·생성시각 부여. 저장된 Trip 반환 */
export async function saveTrip(trip) {
  const ts = now();
  const rec = { ...trip, id: trip.id || newId(), createdAt: trip.createdAt || ts, updatedAt: ts };
  await tx('trips', 'readwrite', t => { t.objectStore('trips').put(rec); });
  return rec;
}

/** 출장 삭제 — 소속 영수증·사진까지 한 트랜잭션으로 */
export async function deleteTrip(id) {
  await tx(['trips', 'expenses', 'photos'], 'readwrite', t => {
    t.objectStore('trips').delete(id);
    const expenses = t.objectStore('expenses');
    const photos = t.objectStore('photos');
    const er = expenses.index('tripId').getAllKeys(id);
    er.onsuccess = () => er.result.forEach(k => expenses.delete(k));
    const pr = photos.index('tripId').getAllKeys(id);
    pr.onsuccess = () => pr.result.forEach(k => photos.delete(k));
  });
}

// ---------- 영수증 ----------
const byDateThenCreated = (a, b) =>
  a.date < b.date ? -1 : a.date > b.date ? 1 :
  (a.createdAt || '') < (b.createdAt || '') ? -1 : (a.createdAt || '') > (b.createdAt || '') ? 1 : 0;

export async function listExpenses(tripId) {
  const list = await tx('expenses', 'readonly', t => {
    const r = t.objectStore('expenses').index('tripId').getAll(tripId);
    return () => r.result;
  });
  return list.sort(byDateThenCreated);
}

export async function getExpense(id) {
  return tx('expenses', 'readonly', t => {
    const r = t.objectStore('expenses').get(id);
    return () => r.result || null;
  });
}

/**
 * 영수증과 사진을 한 트랜잭션으로 저장.
 * photos: 최종 사진 목록(순서대로). 기존 사진은 listPhotos 로 읽은 객체, 새 사진은 { blob, thumb, width, height }.
 * 목록에 없는 기존 사진은 삭제된다. 저장된 Expense 반환.
 */
export async function saveExpense(expense, photos) {
  const ts = now();
  const rec = { ...expense, id: expense.id || newId(), createdAt: expense.createdAt || ts, updatedAt: ts };
  const finalPhotos = photos.map((p, i) => ({
    id: p.id || newId(),
    expenseId: rec.id,
    tripId: rec.tripId,
    order: i,
    blob: p.blob,
    thumb: p.thumb,
    width: p.width,
    height: p.height,
  }));
  const keep = new Set(finalPhotos.map(p => p.id));
  await tx(['expenses', 'photos'], 'readwrite', t => {
    t.objectStore('expenses').put(rec);
    const store = t.objectStore('photos');
    const r = store.index('expenseId').getAllKeys(rec.id);
    r.onsuccess = () => {
      r.result.forEach(k => { if (!keep.has(k)) store.delete(k); });
      finalPhotos.forEach(p => store.put(p));
    };
  });
  return rec;
}

export async function deleteExpense(id) {
  await tx(['expenses', 'photos'], 'readwrite', t => {
    t.objectStore('expenses').delete(id);
    const store = t.objectStore('photos');
    const r = store.index('expenseId').getAllKeys(id);
    r.onsuccess = () => r.result.forEach(k => store.delete(k));
  });
}

// ---------- 사진 ----------
/** 영수증의 사진 목록 (순서대로) */
export async function listPhotos(expenseId) {
  const list = await tx('photos', 'readonly', t => {
    const r = t.objectStore('photos').index('expenseId').getAll(expenseId);
    return () => r.result;
  });
  return list.sort((a, b) => a.order - b.order);
}

/** 출장의 영수증별 첫 썸네일과 사진 수: Map(expenseId → { thumb, count }) */
export async function getTripThumbs(tripId) {
  const list = await tx('photos', 'readonly', t => {
    const r = t.objectStore('photos').index('tripId').getAll(tripId);
    return () => r.result;
  });
  const map = new Map();
  for (const p of list.sort((a, b) => a.order - b.order)) {
    const cur = map.get(p.expenseId);
    if (cur) cur.count += 1;
    else map.set(p.expenseId, { thumb: p.thumb, count: 1 });
  }
  return map;
}

// ---------- 백업 · 복원 ----------
/** 전체 데이터 (사진 Blob 포함) */
export async function exportAll() {
  return tx(STORES, 'readonly', t => {
    const r = {};
    for (const s of STORES) r[s] = t.objectStore(s).getAll();
    return () => Object.fromEntries(STORES.map(s => [s, r[s].result]));
  });
}

/** 기존 데이터를 모두 지우고 교체 (한 트랜잭션, 실패하면 기존 데이터 유지) */
export async function replaceAll(data) {
  await tx(STORES, 'readwrite', t => {
    for (const s of STORES) {
      const store = t.objectStore(s);
      store.clear();
      for (const rec of data[s] || []) store.put(rec);
    }
  });
}

/** 개수 요약 */
export async function counts() {
  return tx(['trips', 'expenses', 'photos'], 'readonly', t => {
    const a = t.objectStore('trips').count();
    const b = t.objectStore('expenses').count();
    const c = t.objectStore('photos').count();
    return () => ({ trips: a.result, expenses: b.result, photos: c.result });
  });
}
