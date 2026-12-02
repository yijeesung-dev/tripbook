// 공통 도구: ID, 날짜, 금액 형식. DOM 접근 없음.

// ---------- ID ----------
export function newId() {
  if (globalThis.crypto && crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function now() {
  return new Date().toISOString();
}

// ---------- 날짜 (모두 'YYYY-MM-DD' 문자열, 기기 현지 날짜 기준) ----------
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
const pad2 = n => String(n).padStart(2, '0');

function parts(s) {
  const m = DATE_RE.exec(s || '');
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** Date 객체 → 'YYYY-MM-DD' (현지 날짜) */
export function toDateStr(d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** 오늘 날짜 'YYYY-MM-DD' (현지 날짜, UTC 변환 없음) */
export function today() {
  return toDateStr(new Date());
}

/** 실제로 존재하는 날짜인지 (2026-02-30 같은 값은 거짓) */
export function isDateStr(s) {
  const p = parts(s);
  if (!p) return false;
  const d = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
  return d.getUTCFullYear() === p[0] && d.getUTCMonth() === p[1] - 1 && d.getUTCDate() === p[2];
}

/** 'YYYY-MM-DD' → 현지 정오 Date (잘못된 값이면 null) */
export function parseDate(s) {
  if (!isDateStr(s)) return null;
  const [y, m, d] = parts(s);
  return new Date(y, m - 1, d, 12);
}

/** b − a (일). 시간대·서머타임 영향 없음 */
export function daysBetween(a, b) {
  const pa = parts(a), pb = parts(b);
  if (!pa || !pb) return NaN;
  return Math.round((Date.UTC(pb[0], pb[1] - 1, pb[2]) - Date.UTC(pa[0], pa[1] - 1, pa[2])) / 86400000);
}

/** 날짜에 n일 더하기 */
export function addDays(s, n) {
  const [y, m, d] = parts(s);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${pad2(t.getUTCMonth() + 1)}-${pad2(t.getUTCDate())}`;
}

/** 요일 문자 ('월' 등) */
export function weekday(s) {
  const [y, m, d] = parts(s);
  return WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
}

/** 표시용: '12/1(월)' */
export function formatDate(s) {
  const p = parts(s);
  if (!p) return '';
  return `${p[1]}/${p[2]}(${weekday(s)})`;
}

/** 표시용: '2026.12.1(월)' */
export function formatDateLong(s) {
  const p = parts(s);
  if (!p) return '';
  return `${p[0]}.${p[1]}.${p[2]}(${weekday(s)})`;
}

/** 파일명용: '20261201' */
export function compactDate(s) {
  return (s || '').replace(/-/g, '');
}

// ---------- 금액 ----------
/** 12000 → '12,000' */
export function formatNumber(n) {
  const v = Math.round(Number(n) || 0);
  const sign = v < 0 ? '-' : '';
  return sign + String(Math.abs(v)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** 12000 → '12,000원' */
export function formatWon(n) {
  return formatNumber(n) + '원';
}

// ---------- 글자로 인식된 금액 → 숫자 ----------
const KO_DIGIT = { 영: 0, 공: 0, 일: 1, 이: 2, 삼: 3, 사: 4, 오: 5, 육: 6, 칠: 7, 팔: 8, 구: 9 };
const KO_SMALL = { 십: 10, 백: 100, 천: 1000 };
const KO_BIG = { 만: 10000, 억: 100000000 };

/** '2만3천' / '이만삼천오백' / '1.5만' / '만이천' → 숫자 (해석 못 하면 null) */
export function parseKoreanNumber(token) {
  const s = String(token).replace(/[,\s]/g, '');
  let total = 0, section = 0, num = null;
  for (let i = 0; i < s.length;) {
    const m = /^\d+(?:\.\d+)?/.exec(s.slice(i));
    if (m) { num = Number(m[0]); i += m[0].length; continue; }
    const ch = s[i++];
    if (ch in KO_DIGIT) num = KO_DIGIT[ch];
    else if (ch in KO_SMALL) { section += (num ?? 1) * KO_SMALL[ch]; num = null; }
    else if (ch in KO_BIG) { total += (section + (num ?? 0) || 1) * KO_BIG[ch]; section = 0; num = null; }
    else return null;
  }
  const v = Math.round(total + section + (num ?? 0));
  return Number.isSafeInteger(v) ? v : null;
}

const OCR_FIX = { O: '0', o: '0', D: '0', I: '1', l: '1', '|': '1', S: '5', B: '8' };

/**
 * 사진의 글자 인식(라이브 텍스트)·붙여넣기로 들어온 문자열을 숫자 위주로 정리.
 *  - 전각 숫자 → 반각
 *  - 한글 금액 표현 → 숫자 ('2만 3천원' → '23000원', '이만삼천원' → '23000원')
 *  - 숫자 사이에 섞인 비슷한 글자 → 숫자 ('12,O00' → '12,000', 'l2,000' → '12,000')
 */
export function normalizeAmountText(str) {
  let s = String(str ?? '')
    .replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[，]/g, ',');
  // 한글 단위 사이 공백 제거: '2만 3천' → '2만3천'
  s = s.replace(/([만천백십억])\s+(?=[\d일이삼사오육칠팔구])/g, '$1');
  // 한글 금액 표현: 단위(십백천만억)가 들어 있는 덩어리만 변환 ('이마트', '구매' 같은 낱말은 그대로)
  s = s.replace(/[\d일이삼사오육칠팔구십백천만억][\d.,일이삼사오육칠팔구십백천만억]*/g, tok => {
    if (!/[십백천만억]/.test(tok)) return tok;
    const v = parseKoreanNumber(tok);
    return v == null ? tok : String(v);
  });
  // 숫자와 섞인 비슷한 글자 (숫자가 2개 이상 들어 있는 덩어리만)
  s = s.replace(/[\dOoDIl|SB][\dOoDIl|SB,.]*/g, (tok, offset, whole) => {
    if ((tok.match(/\d/g) || []).length < 2) return tok;
    // 영어 낱말에 붙어 있으면 ('Total12,000') 숫자 앞 글자는 낱말의 일부로 보고 그대로 둠
    const glued = offset > 0 && /[A-Za-z]/.test(whole[offset - 1]);
    const lead = glued ? /^[^\d]*/.exec(tok)[0] : '';
    return lead + tok.slice(lead.length).replace(/[OoDIl|SB]/g, c => OCR_FIX[c]);
  });
  return s;
}

/**
 * 입력 문자열 속 금액 후보들 (나온 순서, 중복 제거).
 *  - 숫자 사이의 쉼표는 자리와 상관없이 무시 ('2,0000' → 20000: 한 자리씩 입력하는 중에 생김)
 *  - 점(.) 뒤 3자리는 천 단위 구분, 1~2자리는 소수점 이하(버림)
 *  '합계 12,000 부가세 1,090' → [12000, 1090]
 */
export function amountCandidates(str) {
  if (str == null) return [];
  const s = normalizeAmountText(str)                                      // 글자로 인식된 금액 정리
    // 천 단위 구분 뒤에 띄어쓰기·줄바꿈이 낀 경우 ('20 000', '20, 000', '20,\n000' — 라이브 텍스트)
    .replace(/(\d)[^\S\n]*[,.]?\s*(?=\d{3}(?!\d))/g, '$1')
    .replace(/(\d),(?=\d)/g, '$1')                                         // 숫자 사이 쉼표
    .replace(/(\d)\.(?=\d{3}(?!\d))/g, '$1')                               // 점 천 단위 구분
    .replace(/(\d)\.\d{1,2}(?!\d)/g, '$1');                                // 소수점 이하 버림
  const out = [];
  for (const g of s.match(/\d+/g) || []) {
    const v = Number(g);
    if (Number.isSafeInteger(v) && !out.includes(v)) out.push(v);
  }
  return out;
}

/**
 * 입력 문자열에서 금액(정수) 추출. 키보드 텍스트 스캔 입력 대응.
 *  '₩12,000' / '12,000원' / '합계 12000' / '2,0000' → 정수
 *  숫자가 없거나, 서로 다른 숫자가 여러 개면 null (예: '합계 12,000 부가세 1,090')
 */
export function parseAmount(str) {
  const c = amountCandidates(str);
  return c.length === 1 ? c[0] : null;
}

// ---------- 기타 ----------
/** HTML 특수문자 이스케이프 (화면 출력용) */
export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

/** 파일명에 쓸 수 없는 문자 제거 */
export function safeFileName(s) {
  return String(s || '').replace(/[\\/:*?"<>|\s]+/g, '').slice(0, 40) || '출장';
}
