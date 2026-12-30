// 영수증 PDF 생성: 표지 + 구분별(일비 → 숙박비 → 택시비) 영수증 페이지
import { PdfWriter, A4 } from './pdfwriter.js';
import { summarize, groupForPdf, CATEGORY_LABEL, taxiLimitOf } from './calc.js';
import { formatDate, formatDateLong, formatWon, compactDate, safeFileName, today } from './util.js';

export const PER_PAGE_OPTIONS = [1, 2, 4];

// 배치 상수 (pt)
const MM = 72 / 25.4;
const MARGIN = 10 * MM;
const TITLE_H = 26;      // 묶음 제목 줄
const FOOTER_H = 16;     // 쪽 번호 줄
const CAPTION_H = 18;    // 사진 아래 캡션
const GAP = 10;          // 칸 사이 간격
const TEXT_SCALE = 3;    // 글자 이미지 해상도 (pt → px 배율)
const FONT = '-apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", sans-serif';

export function pdfFileName(trip) {
  return `출장영수증_${safeFileName(trip.name)}_${compactDate(trip.startDate)}-${compactDate(trip.endDate)}.pdf`;
}

/** 칸 배치: perPage → 열·행 */
export function gridOf(perPage) {
  if (perPage === 1) return { cols: 1, rows: 1 };
  if (perPage === 2) return { cols: 1, rows: 2 };
  return { cols: 2, rows: 2 };
}

/** 칸 위치 (pt, 왼쪽 위 기준) */
export function cellRects(perPage, page = A4) {
  const { cols, rows } = gridOf(perPage);
  const top = MARGIN + TITLE_H;
  const areaW = page.width - MARGIN * 2;
  const areaH = page.height - top - MARGIN - FOOTER_H;
  const w = (areaW - GAP * (cols - 1)) / cols;
  const h = (areaH - GAP * (rows - 1)) / rows;
  const rects = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) rects.push({ x: MARGIN + c * (w + GAP), y: top + r * (h + GAP), w, h });
  }
  return rects;
}

/** 칸 안에 사진을 비율 유지하며 최대 크기로, 가운데 정렬 */
export function fitImage(imgW, imgH, cell) {
  const boxH = cell.h - CAPTION_H;
  const s = Math.min(cell.w / imgW, boxH / imgH);
  const w = imgW * s, h = imgH * s;
  return { x: cell.x + (cell.w - w) / 2, y: cell.y + (boxH - h) / 2, w, h };
}

/**
 * 페이지 구성 (순수 함수)
 * groups: groupForPdf 결과, photoCounts: Map(expenseId → 사진 수)
 * → [{ category, title, cont, cells: [{ expense, photoIndex, photoCount }] }]
 */
export function layoutPages(groups, photoCounts, perPage) {
  const pages = [];
  for (const g of groups) {
    const cells = [];
    for (const e of g.items) {
      const n = photoCounts.get(e.id) || 0;
      for (let i = 0; i < n; i++) cells.push({ expense: e, photoIndex: i, photoCount: n });
    }
    const total = g.items.reduce((s, e) => s + e.amount, 0);
    for (let i = 0; i < cells.length; i += perPage) {
      pages.push({
        category: g.category,
        title: `${CATEGORY_LABEL[g.category]} ${g.items.length}건 ${formatWon(total)}`,
        cont: i > 0,
        cells: cells.slice(i, i + perPage),
      });
    }
  }
  return pages;
}

export function captionText(cell) {
  const e = cell.expense;
  const parts = [formatDate(e.date), CATEGORY_LABEL[e.category], formatWon(e.amount)];
  if (e.memo) parts.push(e.memo);
  let s = parts.join(' · ');
  if (cell.photoCount > 1) s += ` (${cell.photoIndex + 1}/${cell.photoCount})`;
  return s;
}

// ---------- 글자 → JPEG 이미지 ----------
function canvasPt(wPt, hPt) {
  const c = document.createElement('canvas');
  c.width = Math.round(wPt * TEXT_SCALE);
  c.height = Math.round(hPt * TEXT_SCALE);
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.scale(TEXT_SCALE, TEXT_SCALE);
  g.textBaseline = 'middle';
  g.fillStyle = '#111';
  return { c, g };
}

function canvasJpeg(c) {
  return new Promise((resolve, reject) => c.toBlob(b => {
    c.width = 0; c.height = 0;
    b ? resolve(b) : reject(new Error('이미지 변환 실패'));
  }, 'image/jpeg', 0.92));
}

/** 너비에 맞게 말줄임 */
function fitText(g, text, maxW) {
  if (g.measureText(text).width <= maxW) return text;
  let lo = 0, hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (g.measureText(text.slice(0, mid) + '…').width <= maxW) lo = mid; else hi = mid - 1;
  }
  return text.slice(0, lo) + '…';
}

/** 한 줄 글자 이미지 */
async function textImage(text, wPt, hPt, { size = 10, bold = false, align = 'left', color = '#111' } = {}) {
  const { c, g } = canvasPt(wPt, hPt);
  g.font = `${bold ? '700' : '400'} ${size}px ${FONT}`;
  g.fillStyle = color;
  g.textAlign = align;
  const x = align === 'center' ? wPt / 2 : align === 'right' ? wPt : 0;
  g.fillText(fitText(g, text, wPt), x, hPt / 2 + 0.5);
  return canvasJpeg(c);
}

/** 표지 이미지 (A4 전체) */
async function coverImage(trip, s, info) {
  const W = A4.width, H = A4.height;
  const { c, g } = canvasPt(W, H);
  const x0 = MARGIN * 2, x1 = W - MARGIN * 2;
  let y = 90;

  g.font = `700 13px ${FONT}`;
  g.fillStyle = '#2457d6';
  g.fillText('출장 영수증', x0, y);
  y += 32;
  g.font = `800 26px ${FONT}`;
  g.fillStyle = '#111';
  g.fillText(fitText(g, trip.name, x1 - x0), x0, y);
  y += 28;
  g.font = `400 13px ${FONT}`;
  g.fillStyle = '#444';
  g.fillText(`${formatDateLong(trip.startDate)} ~ ${formatDateLong(trip.endDate)} · ${s.days}일 ${s.nights}박`, x0, y);

  // 표
  y += 46;
  const cols = [x0, x0 + 110, x0 + 250, x0 + 370, x1];
  const header = ['구분', '사용액', '한도', '초과'];
  const rowH = 34;
  const line = (yy, wgt = 0.6, col = '#bbb') => { g.fillStyle = col; g.fillRect(x0, yy, x1 - x0, wgt); };
  const cell = (text, i, yy, { bold = false, color = '#111' } = {}) => {
    g.font = `${bold ? '700' : '400'} 13px ${FONT}`;
    g.fillStyle = color;
    if (i === 0) { g.textAlign = 'left'; g.fillText(text, cols[0] + 6, yy); }
    else { g.textAlign = 'right'; g.fillText(text, cols[i + 1] - 6, yy); }
  };
  line(y - rowH / 2, 1.4, '#111');
  header.forEach((t, i) => cell(t, i, y, { bold: true, color: '#555' }));
  line(y + rowH / 2);
  const rows = [
    ['일비', s.daily.used, s.daily.limit, s.daily.over],
    ['숙박비', s.lodging.used, s.lodging.limit, s.lodging.over],
    ['택시비', s.taxi.used, s.taxi.limit, s.taxi.over],
  ];
  for (const [label, used, limit, over] of rows) {
    y += rowH;
    cell(label, 0, y, { bold: true });
    cell(formatWon(used), 1, y);
    cell(limit == null ? '실비' : formatWon(limit), 2, y, { color: '#666' });
    cell(over == null ? '-' : over > 0 ? formatWon(over) : '-', 3, y, { color: over > 0 ? '#c62828' : '#666', bold: over > 0 });
    line(y + rowH / 2);
  }
  y += rowH;
  cell('합계', 0, y, { bold: true });
  cell(formatWon(s.total), 1, y, { bold: true });
  line(y + rowH / 2, 1.4, '#111');

  g.textAlign = 'left';
  y += 50;
  g.font = `400 12px ${FONT}`;
  g.fillStyle = '#555';
  const notes = [
    `영수증 ${s.count}건 · 사진 ${info.photoCount}장 · 영수증 ${info.receiptPages}쪽`,
    `한도 기준: 일비 1일 ${formatWon(trip.dailyLimit)}, 숙박비 1박 ${formatWon(trip.lodgingLimit)}, 택시비 1일 ${formatWon(taxiLimitOf(trip))}(하루 단위)`,
  ];
  if (s.taxi.overDays.length) notes.push(`택시비 1일 한도 초과: ${s.taxi.overDays.map(d => `${formatDate(d.date)} ${formatWon(d.over)}`).join(', ')}`);
  if (info.outOfRange > 0) notes.push(`출장 기간 밖 날짜 영수증 ${info.outOfRange}건 포함`);
  for (const n of notes) { g.fillText(n, x0, y); y += 22; }

  g.font = `400 11px ${FONT}`;
  g.fillStyle = '#888';
  g.fillText(`출력일 ${formatDateLong(info.printedAt)} · tripbook`, x0, H - 60);
  return canvasJpeg(c);
}

/**
 * PDF 생성
 * loadPhotos(expenseId) → 사진 목록 (db.listPhotos)
 * options: { perPage, cover }, onProgress(done, total)
 * → { blob, fileName, pageCount }
 */
export async function buildTripPdf(trip, expenses, loadPhotos, { perPage = 2, cover = true } = {}, onProgress = () => {}) {
  if (!PER_PAGE_OPTIONS.includes(perPage)) perPage = 2;
  if (!expenses.length) throw new Error('영수증이 없습니다');

  // 사진 목록 (Blob 참조만 모음 — 실제 데이터는 최종 Blob 을 만들 때 읽힘)
  const photosByExpense = new Map();
  for (const e of expenses) photosByExpense.set(e.id, await loadPhotos(e.id));
  const counts = new Map([...photosByExpense].map(([id, list]) => [id, list.length]));
  const groups = groupForPdf(expenses);
  const pages = layoutPages(groups, counts, perPage);
  const s = summarize(trip, expenses);
  const photoTotal = pages.reduce((n, p) => n + p.cells.length, 0);
  const totalPages = pages.length + (cover ? 1 : 0);

  const pdf = new PdfWriter();
  if (cover) {
    const img = await pdf.addJpeg(await coverImage(trip, s, {
      photoCount: photoTotal,
      receiptPages: pages.length,
      outOfRange: expenses.filter(e => e.date < trip.startDate || e.date > trip.endDate).length,
      printedAt: today(),
    }));
    pdf.addPage({ draws: [{ image: img, x: 0, y: 0, w: A4.width, h: A4.height }] });
  }

  const rects = cellRects(perPage);
  const contentW = A4.width - MARGIN * 2;
  let done = 0;
  onProgress(0, photoTotal);
  for (const page of pages) {
    const draws = [];
    const lines = [];
    // 묶음 제목 + 밑줄
    const title = await pdf.addJpeg(await textImage(page.title + (page.cont ? ' (계속)' : ''), contentW, TITLE_H - 8, { size: 12, bold: true }));
    draws.push({ image: title, x: MARGIN, y: MARGIN, w: contentW, h: TITLE_H - 8 });
    lines.push({ x: MARGIN, y: MARGIN + TITLE_H - 6, w: contentW, h: 0.8, gray: 0.2 });

    for (let i = 0; i < page.cells.length; i++) {
      const cell = page.cells[i];
      const r = rects[i];
      const photo = photosByExpense.get(cell.expense.id)[cell.photoIndex];
      const img = await pdf.addJpeg(photo.blob);
      const fit = fitImage(img.width, img.height, r);
      draws.push({ image: img, ...fit });
      // 사진 테두리 (얇은 회색 선)
      lines.push(
        { x: fit.x - 0.5, y: fit.y - 0.5, w: fit.w + 1, h: 0.5, gray: 0.75 },
        { x: fit.x - 0.5, y: fit.y + fit.h, w: fit.w + 1, h: 0.5, gray: 0.75 },
        { x: fit.x - 0.5, y: fit.y, w: 0.5, h: fit.h, gray: 0.75 },
        { x: fit.x + fit.w, y: fit.y, w: 0.5, h: fit.h, gray: 0.75 },
      );
      const capY = r.y + r.h - CAPTION_H + 2;
      const cap = await pdf.addJpeg(await textImage(captionText(cell), r.w, CAPTION_H - 4, { size: 9.5, align: 'center' }));
      draws.push({ image: cap, x: r.x, y: capY, w: r.w, h: CAPTION_H - 4 });
      onProgress(++done, photoTotal);
    }
    // 쪽 번호
    const pageNo = pdf.pageCount + 1;
    const foot = await pdf.addJpeg(await textImage(`${pageNo} / ${totalPages}`, 80, 12, { size: 8.5, align: 'center', color: '#777' }));
    draws.push({ image: foot, x: (A4.width - 80) / 2, y: A4.height - MARGIN - 12, w: 80, h: 12 });
    pdf.addPage({ draws, rects: lines });
  }

  return { blob: pdf.toBlob(), fileName: pdfFileName(trip), pageCount: pdf.pageCount };
}

/** 쪽수 미리 계산 (화면 표시용) */
export function estimatePages(expenses, photoCounts, perPage, cover) {
  return layoutPages(groupForPdf(expenses), photoCounts, perPage).length + (cover ? 1 : 0);
}
