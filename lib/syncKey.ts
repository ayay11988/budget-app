// ===================================================
// API 잠금 비밀번호 (브라우저 쪽)
// 기기마다 한 번 입력하면 이 브라우저에 기억
// ===================================================

const STORAGE_KEY = 'budget-sync-key';

export function getSyncKey(): string {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

export function setSyncKey(key: string) {
  try {
    if (key) localStorage.setItem(STORAGE_KEY, key);
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // 저장 못 해도 이번 요청에는 사용됨
  }
  memoryKey = key;
}

// localStorage를 못 쓰는 환경(사생활 보호 모드 등) 대비
let memoryKey = '';

/** fetch 요청에 붙일 헤더 */
export function syncKeyHeaders(): Record<string, string> {
  return { 'x-sync-key': getSyncKey() || memoryKey };
}
