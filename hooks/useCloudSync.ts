// ===================================================
// 클라우드 동기화 훅 (Vercel Blob)
// ===================================================

'use client';

import { useEffect, useRef, useState } from 'react';
import { useBudgetStore } from '@/lib/store';
import { getSyncKey, setSyncKey, syncKeyHeaders } from '@/lib/syncKey';
import toast from 'react-hot-toast';

let saveTimer: ReturnType<typeof setTimeout> | null = null;

export type SyncStatus = 'idle' | 'loading' | 'saving' | 'ok' | 'error' | 'no-kv' | 'locked';

// 전역으로 상태 공유 (헤더에서 표시용)
let statusListeners: ((s: SyncStatus) => void)[] = [];
let currentStatus: SyncStatus = 'idle';
function setStatus(s: SyncStatus) {
  currentStatus = s;
  statusListeners.forEach((fn) => fn(s));
}
export function useSyncStatus() {
  const [status, setLocalStatus] = useState<SyncStatus>(currentStatus);
  useEffect(() => {
    statusListeners.push(setLocalStatus);
    return () => { statusListeners = statusListeners.filter((f) => f !== setLocalStatus); };
  }, []);
  return status;
}

async function fetchCloud() {
  const res = await fetch('/api/sync', { cache: 'no-store', headers: syncKeyHeaders() });
  const json = await res.json().catch(() => ({}));
  return { res, json };
}

export async function triggerCloudLoad(): Promise<boolean> {
  setStatus('loading');
  try {
    let { res, json } = await fetchCloud();

    // 잠겨 있으면 비밀번호를 물어보고 한 번 더 시도
    if (res.status === 401) {
      const input = window.prompt(
        getSyncKey() ? '비밀번호가 바뀌었거나 틀렸어요. 다시 입력해주세요' : '가계부 동기화 비밀번호를 입력해주세요',
      );
      if (!input?.trim()) { setStatus('locked'); return false; }
      setSyncKey(input.trim());
      ({ res, json } = await fetchCloud());
      if (res.status === 401) {
        setSyncKey('');
        setStatus('locked');
        toast.error('비밀번호가 틀렸어요');
        return false;
      }
      toast.success('비밀번호를 이 기기에 기억해뒀어요', { duration: 2000 });
    }

    if (!res.ok) {
      if (json?.noKv) {
        setStatus('no-kv');
        toast.error('Vercel Blob이 연결되지 않았어요. Vercel 대시보드에서 Blob 설정을 완료해주세요.', { duration: 5000 });
      } else {
        setStatus('error');
        toast.error('☁️ 클라우드 연결 오류: ' + (json?.error ?? '알 수 없는 오류'), { duration: 5000 });
      }
      return false;
    }

    const { data } = json;
    const cloudExp = data?.expenses ?? [];
    const cloudCats = data?.categories ?? [];
    const cloudPers = data?.persons ?? [];
    const cloudCount = cloudExp.length;

    const state = useBudgetStore.getState();
    const localCount = state.expenses.length;

    if (cloudCount === 0) {
      // 클라우드가 비어있고 로컬에 데이터가 있으면 → 업로드
      if (localCount > 0) {
        setStatus('saving');
        const result = await saveToCloud({ expenses: state.expenses, categories: state.categories, persons: state.persons });
        if (result.ok) {
          setStatus('ok');
          toast.success(`☁️ ${localCount}개 항목을 클라우드에 저장했어요!`, { duration: 3000 });
        } else {
          setStatus('error');
          toast.error(`☁️ 저장 실패: ${result.error}`, { duration: 6000 });
        }
      } else {
        setStatus('ok');
        toast('☁️ 클라우드와 로컬 모두 데이터가 없어요', { icon: '💭', duration: 2000 });
      }
      return false;
    }

    if (cloudCount >= localCount) {
      useBudgetStore.getState().replaceAll(cloudExp, cloudCats, cloudPers);
      setStatus('ok');
      toast.success(`☁️ ${cloudCount}개 항목을 클라우드에서 불러왔어요!`, { duration: 3000 });
      return true;
    } else {
      // 로컬이 더 많음 → 클라우드에 업로드
      setStatus('saving');
      const result = await saveToCloud({ expenses: state.expenses, categories: state.categories, persons: state.persons });
      if (result.ok) {
        setStatus('ok');
        toast.success(`☁️ ${localCount}개 항목을 클라우드에 저장했어요!`, { duration: 3000 });
      } else {
        setStatus('error');
        toast.error(`☁️ 저장 실패: ${result.error}`, { duration: 6000 });
      }
      return false;
    }
  } catch (err) {
    console.error('[cloudSync load]', err);
    setStatus('error');
    toast.error('☁️ 클라우드 불러오기 실패');
    return false;
  }
}

export function useCloudSync() {
  const { expenses, categories, persons } = useBudgetStore();
  const initialLoadDone = useRef(false);
  const lastSavedRef = useRef<string>('');

  // ── 앱 시작 시 서버에서 불러오기 ──────────────────
  useEffect(() => {
    if (initialLoadDone.current) return;
    initialLoadDone.current = true;

    const localCount = useBudgetStore.getState().expenses.length;

    async function loadFromCloud() {
      setStatus('loading');
      try {
        const { res, json } = await fetchCloud();

        if (res.status === 401) {
          setStatus('locked');
          toast('동기화가 잠겨 있어요. 위쪽 구름 버튼을 눌러 비밀번호를 입력해주세요', { duration: 4000 });
          return;
        }
        if (!res.ok) {
          setStatus(json?.noKv ? 'no-kv' : 'error');
          return;
        }

        const { data } = json;
        if (!data) { setStatus('ok'); return; }

        const { expenses: cloudExp, categories: cloudCats, persons: cloudPers } = data;
        const cloudCount = (cloudExp ?? []).length;

        if (cloudCount > localCount) {
          // 클라우드가 더 최신 → 덮어씀
          useBudgetStore.getState().replaceAll(cloudExp ?? [], cloudCats ?? [], cloudPers ?? []);
          setStatus('ok');
          toast.success(`☁️ 클라우드에서 ${cloudCount}개 항목을 불러왔어요`, { duration: 3000 });
          lastSavedRef.current = JSON.stringify({ expenses: cloudExp, categories: cloudCats, persons: cloudPers });
        } else if (localCount > 0) {
          // 로컬이 더 많거나 같음 → 클라우드에 업로드
          const result = await saveToCloud({ expenses, categories, persons });
          setStatus(result.ok ? 'ok' : result.locked ? 'locked' : 'error');
        } else {
          setStatus('ok');
        }
      } catch (err) {
        console.error('[cloudSync]', err);
        setStatus('error');
      }
    }

    loadFromCloud();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── 데이터 변경 시 디바운스 저장 ──────────────────
  useEffect(() => {
    if (!initialLoadDone.current) return;

    const snapshot = JSON.stringify({ expenses, categories, persons });
    if (snapshot === lastSavedRef.current) return;

    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      setStatus('saving');
      const result = await saveToCloud({ expenses, categories, persons });
      if (result.ok) {
        lastSavedRef.current = snapshot;
        setStatus('ok');
      } else {
        // 실패하면 저장 안 된 걸로 두고 다음 변경 때 다시 시도
        setStatus(result.locked ? 'locked' : 'error');
      }
    }, 1500);

    return () => { if (saveTimer) clearTimeout(saveTimer); };
  }, [expenses, categories, persons]);
}

export async function saveToCloud(
  data: { expenses: unknown; categories: unknown; persons: unknown },
): Promise<{ ok: boolean; locked?: boolean; error?: string }> {
  try {
    const res = await fetch('/api/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...syncKeyHeaders() },
      body: JSON.stringify(data),
    });
    if (!res.ok) {
      const json = await res.json().catch(() => ({}));
      const errMsg = json?.error ?? `HTTP ${res.status}`;
      console.error('[saveToCloud] 저장 실패:', errMsg);
      return { ok: false, locked: res.status === 401, error: errMsg };
    }
    return { ok: true };
  } catch (err) {
    console.error('[saveToCloud] 네트워크 오류:', err);
    return { ok: false, error: String(err) };
  }
}
