// 사진 처리: 회전 정보 반영, 단계적 축소, JPEG 압축, 썸네일 생성. (canvas 만 사용)
export const PHOTO_MAX = 1600;     // 저장본 긴 변
export const PHOTO_QUALITY = 0.8;
export const THUMB_MAX = 300;      // 썸네일 긴 변
export const THUMB_QUALITY = 0.7;
const MAX_CANVAS_AREA = 16_000_000; // iOS canvas 면적 제한(약 16.7M px)보다 작게

export class PhotoError extends Error {
  constructor(message, cause) {
    super(message);
    this.code = 'photo';
    this.cause = cause;
  }
}

const IMAGE_EXT = /\.(jpe?g|png|heic|heif|webp|gif|bmp)$/i;

export function isImageFile(file) {
  return !!file && ((file.type || '').startsWith('image/') || IMAGE_EXT.test(file.name || ''));
}

/** 파일 → 디코딩된 <img> (EXIF 회전은 브라우저가 반영) */
async function loadImage(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    if (!img.naturalWidth || !img.naturalHeight) throw new Error('크기 0');
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

function release(c) {
  if (c && c.width) { c.width = 0; c.height = 0; }
}

function draw(src, w, h) {
  const c = makeCanvas(w, h);
  const g = c.getContext('2d');
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  g.fillStyle = '#fff'; // PNG 투명 영역 → 흰색 (JPEG 는 투명 없음)
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(src, 0, 0, c.width, c.height);
  return c;
}

function toBlob(canvas, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(b => (b ? resolve(b) : reject(new Error('이미지 변환 실패'))), 'image/jpeg', quality);
  });
}

/**
 * 원본 이미지를 긴 변 max 이하로 단계적으로 줄인 canvas 반환.
 * 한 번에 크게 줄이면 글씨가 뭉개지므로 절반씩 줄인 뒤 마지막에 맞춘다.
 */
function downscale(img, max) {
  let w = img.naturalWidth || img.width;
  let h = img.naturalHeight || img.height;
  const scale = Math.min(1, max / Math.max(w, h));
  const tw = Math.round(w * scale);
  const th = Math.round(h * scale);

  let src = img;
  let srcCanvas = null;
  // 절반씩 축소 (목표의 2배보다 클 동안)
  while (w / 2 >= tw && h / 2 >= th && Math.max(w, h) > max * 2) {
    let nw = w / 2, nh = h / 2;
    if (nw * nh > MAX_CANVAS_AREA) {
      const k = Math.sqrt(MAX_CANVAS_AREA / (nw * nh));
      nw *= k; nh *= k;
    }
    const c = draw(src, nw, nh);
    release(srcCanvas);
    srcCanvas = c;
    src = c;
    w = c.width; h = c.height;
  }
  const out = draw(src, tw, th);
  release(srcCanvas);
  return out;
}

/**
 * 사진 1장 처리 → { blob, thumb, width, height }
 */
export async function processPhoto(file) {
  if (!isImageFile(file)) throw new PhotoError('이미지 파일이 아닙니다. 사진을 선택하세요.');
  let img;
  try {
    img = await loadImage(file);
  } catch (e) {
    throw new PhotoError('이 사진은 불러올 수 없습니다. 다른 사진을 선택하세요.', e);
  }
  let main = null;
  let thumbCanvas = null;
  try {
    main = downscale(img, PHOTO_MAX);
    const blob = await toBlob(main, PHOTO_QUALITY);
    thumbCanvas = downscale(main, THUMB_MAX);
    const thumb = await toBlob(thumbCanvas, THUMB_QUALITY);
    return { blob, thumb, width: main.width, height: main.height };
  } catch (e) {
    throw new PhotoError('사진을 처리하지 못했습니다. 다시 시도하세요.', e);
  } finally {
    release(main);
    release(thumbCanvas);
    img.src = '';
  }
}

/**
 * 여러 장을 한 장씩 순서대로 처리 (동시에 처리하면 iOS 에서 메모리 부족으로 앱이 종료될 수 있음)
 * onProgress(done, total). 실패한 사진은 errors 에 모아 반환.
 */
export async function processPhotos(files, onProgress = () => {}) {
  const list = [...files];
  const photos = [];
  const errors = [];
  for (let i = 0; i < list.length; i++) {
    onProgress(i, list.length);
    try {
      photos.push(await processPhoto(list[i]));
    } catch (e) {
      errors.push(e);
    }
  }
  onProgress(list.length, list.length);
  return { photos, errors };
}
