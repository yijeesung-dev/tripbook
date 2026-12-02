// 파일 내보내기: 공유 시트(iPhone·Android) → 안 되면 다운로드
// 주의: iOS 는 버튼을 누른 직후(사용자 동작 안)에만 공유 시트를 열 수 있다.
//       그래서 파일은 미리 만들어 두고, [공유하기] 버튼에서 바로 shareFile 을 호출한다.

/** 이 기기에서 파일 공유 시트를 쓸 수 있는지 */
export function canShareFiles(file) {
  try {
    return !!(navigator.canShare && navigator.share && navigator.canShare({ files: [file] }));
  } catch {
    return false;
  }
}

/** 다운로드 링크로 저장 (PC 브라우저 등) */
export function downloadBlob(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/**
 * 파일 공유.
 * 반환: 'shared'(공유 완료) | 'cancelled'(사용자가 닫음) | 'downloaded'(다운로드로 대체)
 * 그 밖의 실패는 예외.
 */
export async function shareFile(blob, fileName, type = blob.type || 'application/octet-stream') {
  const file = new File([blob], fileName, { type });
  if (canShareFiles(file)) {
    try {
      await navigator.share({ files: [file] });
      return 'shared';
    } catch (e) {
      if (e && e.name === 'AbortError') return 'cancelled';
      if (e && e.name === 'NotAllowedError') {
        throw new Error('공유 창을 열 수 없습니다. [공유하기] 버튼을 다시 눌러 주세요.');
      }
      throw e;
    }
  }
  downloadBlob(blob, fileName);
  return 'downloaded';
}

/** 파일 크기 표시 */
export function formatBytes(n) {
  if (n < 1024) return `${n}B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)}KB`;
  return `${(n / 1024 / 1024).toFixed(1)}MB`;
}
