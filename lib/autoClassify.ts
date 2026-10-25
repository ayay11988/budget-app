// ===================================================
// 불러온 지출 자동 분류 (사용목적 + 종류)
// 1단계: 직접 정리해둔 기록에서 "구매처 → 분류" 규칙을 배워 적용
// 2단계: 나머지는 AI 분류
// 내역·구매처·메모는 절대 바꾸지 않고 사용목적·종류만 채움
// ===================================================

import { Category, Expense, Purpose } from './types';
import { categorizeBatch } from './claude';

const PURPOSES: Purpose[] = ['생활용', '사업용', '개인용'];

type ClassifyTarget = Pick<
  Expense,
  'item' | 'place' | 'amount' | 'purpose' | 'category' | 'categoryConfidence' | 'categoryReason'
>;

/** 같은 가게인지 비교하는 키: 구매처 우선, 없으면 내역 (공백·대소문자 무시) */
function storeKey(item: string, place: string): string {
  return (place.trim() || item.trim()).replace(/\s+/g, '').toLowerCase();
}

/**
 * 정리된 기록에서 구매처별 분류 규칙 학습
 * 같은 구매처가 80% 이상 같은 사용목적·종류일 때만 규칙으로 인정
 * (쿠팡처럼 그때그때 다른 곳은 규칙에서 제외)
 */
function learnRules(history: Expense[]): Map<string, { purpose: Purpose; category: string }> {
  const counts = new Map<string, Map<string, number>>();
  for (const e of history) {
    if (!e.category) continue;
    if ((e.categoryConfidence ?? 1) < 0.7) continue; // 확인 안 된 AI 분류는 배우지 않음
    const k = storeKey(e.item, e.place);
    if (!k) continue;
    const label = `${e.purpose}|${e.category}`;
    const m = counts.get(k) ?? new Map<string, number>();
    m.set(label, (m.get(label) ?? 0) + 1);
    counts.set(k, m);
  }

  const rules = new Map<string, { purpose: Purpose; category: string }>();
  counts.forEach((m, k) => {
    let total = 0, best = '', bestN = 0;
    m.forEach((n, label) => {
      total += n;
      if (n > bestN) { best = label; bestN = n; }
    });
    if (bestN / total >= 0.8) {
      const [purpose, category] = best.split('|');
      rules.set(k, { purpose: purpose as Purpose, category });
    }
  });
  return rules;
}

/**
 * 종류가 비어 있는 행만 분류 (이미 종류가 있는 행은 그대로 둠)
 * purposeFixed(i)가 true인 행은 사용목적을 바꾸지 않고 종류만 채움
 */
export async function autoClassify<E extends ClassifyTarget>(
  rows: E[],
  history: Expense[],
  categories: Category[],
  purposeFixed: (i: number) => boolean = () => false,
): Promise<{ rows: E[]; learned: number; byAi: number }> {
  const rules = learnRules(history);
  const hasCategory = (purpose: Purpose, name: string) =>
    categories.some((c) => c.purpose === purpose && c.name === name);

  const out = rows.map((r) => ({ ...r }));
  const needAi: number[] = [];
  let learned = 0;

  // ── 1단계: 내 기록 규칙 ──
  out.forEach((r, i) => {
    if (r.category) return;
    const rule = rules.get(storeKey(r.item, r.place));
    if (rule && (!purposeFixed(i) || rule.purpose === r.purpose) && hasCategory(rule.purpose, rule.category)) {
      r.purpose = rule.purpose;
      r.category = rule.category;
      r.categoryConfidence = 1;
      r.categoryReason = '이전에 정리한 기록 기준';
      learned++;
    } else {
      needAi.push(i);
    }
  });

  // ── 2단계: AI (같은 내역·구매처는 한 번만 물어봄) ──
  let byAi = 0;
  if (needAi.length > 0) {
    const reqKey = (i: number) => `${purposeFixed(i) ? out[i].purpose : ''}|${out[i].item}|${out[i].place}`;
    const uniq = new Map<string, number>(); // reqKey → 대표 행 index
    needAi.forEach((i) => { if (!uniq.has(reqKey(i))) uniq.set(reqKey(i), i); });
    const reps = Array.from(uniq.values());

    const results = await categorizeBatch(
      reps.map((i) => ({
        item: out[i].item,
        place: out[i].place,
        amount: out[i].amount,
        purpose: purposeFixed(i) ? out[i].purpose : undefined,
      })),
      categories,
    );
    const byKey = new Map(reps.map((i, n) => [reqKey(i), results[n]]));

    needAi.forEach((i) => {
      const res = byKey.get(reqKey(i));
      if (!res) return;
      const r = out[i];
      const purpose: Purpose = purposeFixed(i)
        ? r.purpose
        : PURPOSES.includes(res.purpose as Purpose) ? (res.purpose as Purpose) : r.purpose;
      // 확신이 낮거나 목록에 없는 종류면 분류는 비워두고 ⚠️ 표시만
      if (res.category && res.confidence >= 0.5 && hasCategory(purpose, res.category)) {
        r.purpose = purpose;
        r.category = res.category;
        byAi++;
      }
      r.categoryConfidence = res.confidence;
      r.categoryReason = res.reason;
    });
  }

  return { rows: out, learned, byAi };
}
