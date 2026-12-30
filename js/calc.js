// 계산과 검증 (순수 함수). DOM·DB 접근 없음.
import { daysBetween, isDateStr } from './util.js';

export const CATEGORIES = ['daily', 'lodging', 'taxi'];
export const CATEGORY_LABEL = { daily: '일비', lodging: '숙박비', taxi: '택시비' };
export const DEFAULT_LIMITS = { dailyLimit: 30000, lodgingLimit: 100000, taxiLimit: 50000 };
export const MAX_AMOUNT = 10_000_000;
export const MAX_TRIP_DAYS_WARN = 60;

// ---------- 일수 · 한도 ----------
/** 출장 일수 = 종료일 − 시작일 + 1 (시작일·종료일 포함) */
export function tripDays(startDate, endDate) {
  return daysBetween(startDate, endDate) + 1;
}

/** 기본 숙박 일수 = 일수 − 1 (최소 0) */
export function defaultNights(startDate, endDate) {
  return Math.max(0, tripDays(startDate, endDate) - 1);
}

/** 출장 전체 한도 */
export function tripLimits(trip) {
  const days = tripDays(trip.startDate, trip.endDate);
  return {
    days,
    nights: trip.nights,
    daily: trip.dailyLimit * days,
    lodging: trip.lodgingLimit * trip.nights,
    taxi: taxiLimitOf(trip) * days,
  };
}

/** 택시비 1일 한도 (택시비 한도 도입 전에 등록한 출장은 기본값) */
export function taxiLimitOf(trip) {
  return Number.isInteger(trip.taxiLimit) ? trip.taxiLimit : DEFAULT_LIMITS.taxiLimit;
}

/** 날짜가 출장 기간 안인지 ('YYYY-MM-DD' 문자열 비교) */
export function isInTrip(date, trip) {
  return date >= trip.startDate && date <= trip.endDate;
}

/** 'upcoming'(예정) / 'ongoing'(진행중) / 'done'(종료) */
export function tripStatus(trip, today) {
  if (today < trip.startDate) return 'upcoming';
  if (today > trip.endDate) return 'done';
  return 'ongoing';
}

export const STATUS_LABEL = { upcoming: '예정', ongoing: '진행중', done: '종료' };

// ---------- 합계 ----------
function limited(used, count, limit) {
  const over = Math.max(0, used - limit);
  return {
    used, count, limit,
    remain: limit - used,
    over,
    ratio: limit > 0 ? Math.min(1, used / limit) : (used > 0 ? 1 : 0),
    isOver: over > 0,
  };
}

/**
 * 택시비: 하루 단위로 비교 (그날 합계가 1일 한도를 넘은 금액이 초과, 다른 날 남은 한도로 메우지 않음).
 * limit 는 출장 전체 한도(1일 한도 × 일수), overDays 는 초과한 날 [{ date, used, over }].
 */
function taxiSummary(trip, expenses, used, count, limit) {
  const perDay = taxiLimitOf(trip);
  const byDate = new Map();
  for (const e of expenses) {
    if (e.category === 'taxi') byDate.set(e.date, (byDate.get(e.date) || 0) + e.amount);
  }
  const overDays = [...byDate]
    .filter(([, v]) => v > perDay)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([date, v]) => ({ date, used: v, over: v - perDay }));
  const over = overDays.reduce((a, d) => a + d.over, 0);
  return {
    used, count, limit, perDay, overDays,
    remain: limit - used,
    over,
    ratio: limit > 0 ? Math.min(1, used / limit) : (used > 0 ? 1 : 0),
    isOver: over > 0,
  };
}

/** 출장 요약: 구분별 사용액·한도·잔액·초과·비율·건수, 총액 */
export function summarize(trip, expenses) {
  const sum = { daily: 0, lodging: 0, taxi: 0 };
  const cnt = { daily: 0, lodging: 0, taxi: 0 };
  for (const e of expenses) {
    if (!(e.category in sum)) continue;
    sum[e.category] += e.amount;
    cnt[e.category] += 1;
  }
  const lim = tripLimits(trip);
  const daily = limited(sum.daily, cnt.daily, lim.daily);
  const lodging = limited(sum.lodging, cnt.lodging, lim.lodging);
  const taxi = taxiSummary(trip, expenses, sum.taxi, cnt.taxi, lim.taxi);
  return {
    days: lim.days,
    nights: lim.nights,
    daily, lodging, taxi,
    total: sum.daily + sum.lodging + sum.taxi,
    count: cnt.daily + cnt.lodging + cnt.taxi,
    isOver: daily.isOver || lodging.isOver || taxi.isOver,
  };
}

/** 출장 기간 밖 영수증 수 */
export function countOutOfRange(trip, expenses) {
  return expenses.filter(e => !isInTrip(e.date, trip)).length;
}

/** 영수증 정렬: 날짜순, 같은 날짜는 생성순 */
export function sortExpenses(list) {
  return [...list].sort((a, b) =>
    a.date < b.date ? -1 : a.date > b.date ? 1 :
    (a.createdAt || '') < (b.createdAt || '') ? -1 : (a.createdAt || '') > (b.createdAt || '') ? 1 : 0);
}

/** PDF 순서: 일비 → 숙박비 → 택시비, 각 묶음 안에서 날짜순 */
export function groupForPdf(expenses) {
  const sorted = sortExpenses(expenses);
  return CATEGORIES
    .map(c => ({ category: c, items: sorted.filter(e => e.category === c) }))
    .filter(g => g.items.length > 0);
}

/** 출장 목록 정렬: 진행중 먼저, 그 다음 시작일 최신순 */
export function sortTrips(trips, today) {
  return [...trips].sort((a, b) => {
    const ao = tripStatus(a, today) === 'ongoing' ? 0 : 1;
    const bo = tripStatus(b, today) === 'ongoing' ? 0 : 1;
    if (ao !== bo) return ao - bo;
    return a.startDate < b.startDate ? 1 : a.startDate > b.startDate ? -1 : 0;
  });
}

// ---------- 검증 ----------
/**
 * 출장 검증. { errors: {필드: 메시지}, warnings: [메시지] }
 * trip: { name, startDate, endDate, nights }
 */
export function validateTrip(trip) {
  const errors = {};
  const warnings = [];
  const name = (trip.name || '').trim();
  if (!name) errors.name = '출장명을 입력하세요';
  else if (name.length > 30) errors.name = '출장명은 30자 이내로 입력하세요';

  if (!isDateStr(trip.startDate)) errors.startDate = '시작일을 입력하세요';
  if (!isDateStr(trip.endDate)) errors.endDate = '종료일을 입력하세요';

  if (!errors.startDate && !errors.endDate) {
    const days = tripDays(trip.startDate, trip.endDate);
    if (days < 1) {
      errors.endDate = '종료일이 시작일보다 빠릅니다';
    } else {
      if (days > MAX_TRIP_DAYS_WARN) warnings.push(`출장 기간이 ${days}일입니다. 기간을 확인하세요`);
      const n = trip.nights;
      if (!Number.isInteger(n) || n < 0) errors.nights = '숙박 일수를 확인하세요';
      else if (n > days - 1) errors.nights = '숙박 일수가 기간보다 깁니다';
    }
  }
  return { errors, warnings, ok: Object.keys(errors).length === 0 };
}

/**
 * 영수증 검증. { errors, warnings, ok }
 * expense: { date, category, amount }, trip: 소속 출장, photoCount: 사진 수
 */
export function validateExpense(expense, trip, photoCount) {
  const errors = {};
  const warnings = [];
  const a = expense.amount;
  if (a == null || a === '') errors.amount = '금액을 입력하세요';
  else if (!Number.isInteger(a) || a < 1 || a > MAX_AMOUNT) errors.amount = '금액을 확인하세요';

  if (!CATEGORIES.includes(expense.category)) errors.category = '구분을 선택하세요';

  if (!isDateStr(expense.date)) errors.date = '날짜를 입력하세요';
  else if (trip && !isInTrip(expense.date, trip)) warnings.push('출장 기간 밖의 날짜입니다');

  if (!(photoCount >= 1)) errors.photos = '영수증 사진을 추가하세요';
  return { errors, warnings, ok: Object.keys(errors).length === 0 };
}
