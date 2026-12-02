// 화면들이 함께 쓰는 앱 상태와 연결 지점 (순환 import 방지용)
export const app = {
  /** 출장 목록 상단 백업 권유 배너를 만드는 함수 (backup 화면에서 등록). 없으면 null 반환 */
  backupBanner: null,
  /** 출장 상세 화면의 구분 필터 (출장 id → 'all' | 'daily' | 'lodging' | 'taxi') */
  detailFilter: new Map(),
};
