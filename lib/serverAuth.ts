// ===================================================
// API 잠금 비밀번호 확인 (서버 전용)
// Vercel 환경변수 SYNC_PASSWORD와 요청 헤더 x-sync-key를 비교
// ===================================================

import { NextRequest, NextResponse } from 'next/server';
import { createHash, timingSafeEqual } from 'crypto';

export const SYNC_KEY_HEADER = 'x-sync-key';

/** 통과하면 null, 막히면 그대로 돌려줄 에러 응답 */
export function checkSyncKey(req: NextRequest): NextResponse | null {
  const password = process.env.SYNC_PASSWORD;
  if (!password) {
    // 비밀번호를 안 정해두면 열어두지 않고 막음
    return NextResponse.json(
      { noPassword: true, error: 'Vercel 환경변수에 SYNC_PASSWORD를 설정해주세요' },
      { status: 503 },
    );
  }
  const given = req.headers.get(SYNC_KEY_HEADER) ?? '';
  // 길이 차이로 정보가 새지 않도록 해시끼리 비교
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(password).digest();
  if (!timingSafeEqual(a, b)) {
    return NextResponse.json({ locked: true, error: '비밀번호가 필요해요' }, { status: 401 });
  }
  return null;
}
