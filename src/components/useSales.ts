"use client";

/**
 * 営業の記録を読み書きする（/api/sales）。画面のどこからでも使えるよう、Context で配る。
 *
 * 全員で共有しているので、ほかの人の書き込みも見えるように
 * 画面に戻ってきたとき（タブ・アプリの切り替え）と、開いている間は5分おきに確かめる。
 * 確かめるのは版の番号だけで、変わっていたときだけ記録を全部読み直す
 * （Vercel・Upstash の使用量と通信量を抑えるため。2026-12-05、ユーザーの指示）。
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { OfficeSales, SalesInput, SalesRecord } from "@/lib/sales";

const BY_KEY = "care-office-map:sales-by";
const REFRESH_MS = 5 * 60_000;

/** 記録の画面を開くときに渡すもの */
export type RecordRequest = {
  targets: { name: string; nos: string[] }[];
  /** 直すときの元の記録 */
  initial?: SalesRecord;
  /** この事業所でこれまでに挨拶した担当者 */
  people?: string[];
};

export type SalesApi = {
  records: SalesRecord[] | null;
  error: string | null;
  /** 事業所 id → まとめ（OfficeMapApp が今の事業所データと突き合わせて作る） */
  byOffice: Map<string, OfficeSales>;
  today: string;
  add: (inputs: SalesInput[]) => Promise<void>;
  update: (id: string, input: SalesInput) => Promise<void>;
  remove: (id: string) => Promise<void>;
  /** この端末で記録する人の名前（覚えておく） */
  by: string;
  setBy: (v: string) => void;
  /** これまでに記録した人の名前（入力の候補） */
  byNames: string[];
  reload: () => void;
  /** 記録の画面（全画面）を開く */
  openRecord: (req: RecordRequest) => void;
};

async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  const r = await fetch(url, {
    method,
    cache: "no-store",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (r.status === 401) {
    // ログインの期限切れ・パスワードの変更。ログイン画面へ
    window.location.assign(new URL("/login", window.location.href));
    throw new Error("ログインし直してください");
  }
  const j = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new Error(j.error ?? `通信に失敗しました（${r.status}）`);
  return j;
}

export function useSalesStore() {
  const [records, setRecords] = useState<SalesRecord[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [by, setByState] = useState("");
  const busy = useRef(false);
  /** 手元の記録がどの版のものか（null はまだ読んでいない） */
  const version = useRef<number | null>(null);

  /** full なら版に関係なく全部読み直す（「読み直す」ボタン） */
  const load = useCallback(async (full = false) => {
    if (busy.current) return;
    busy.current = true;
    try {
      const since = !full && version.current != null ? `?since=${version.current}` : "";
      const j = await call<{ version: number; records?: SalesRecord[] }>("GET", `/api/sales${since}`);
      if (j.records) setRecords(j.records);
      version.current = j.version;
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      busy.current = false;
    }
  }, []);

  useEffect(() => {
    const t0 = setTimeout(() => {
      void load();
      try {
        setByState(localStorage.getItem(BY_KEY) ?? "");
      } catch {
        // 覚えられない端末では毎回入れてもらう
      }
    }, 0);
    const onVis = () => document.visibilityState === "visible" && void load();
    document.addEventListener("visibilitychange", onVis);
    const t = setInterval(() => document.visibilityState === "visible" && void load(), REFRESH_MS);
    return () => {
      clearTimeout(t0);
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [load]);

  /**
   * 自分で書いたあと：版がちょうど1つ進んだだけなら、手元の記録は最新なので版の番号だけ進める。
   * 間にほかの人の書き込みがあれば、版の番号はそのままにして、次の確かめで全部読み直させる。
   */
  const wrote = (v: number) => {
    if (version.current != null && v === version.current + 1) version.current = v;
  };

  const add = useCallback(async (inputs: SalesInput[]) => {
    const j = await call<{ records: SalesRecord[]; version: number }>("POST", "/api/sales", { records: inputs });
    setRecords((cur) => [...(cur ?? []), ...j.records]);
    wrote(j.version);
  }, []);

  const update = useCallback(async (id: string, input: SalesInput) => {
    const j = await call<{ record: SalesRecord; version: number }>("PUT", "/api/sales", { ...input, id });
    setRecords((cur) => (cur ?? []).map((r) => (r.id === id ? j.record : r)));
    wrote(j.version);
  }, []);

  const remove = useCallback(async (id: string) => {
    const j = await call<{ version: number }>("DELETE", `/api/sales?id=${encodeURIComponent(id)}`);
    setRecords((cur) => (cur ?? []).filter((r) => r.id !== id));
    wrote(j.version);
  }, []);

  const setBy = useCallback((v: string) => {
    setByState(v);
    try {
      localStorage.setItem(BY_KEY, v.trim());
    } catch {
      // 覚えられなくても記録はできる
    }
  }, []);

  const byNames = useMemo(() => {
    const count = new Map<string, number>();
    for (const r of records ?? []) if (r.by) count.set(r.by, (count.get(r.by) ?? 0) + 1);
    return [...count.entries()].sort((a, b) => b[1] - a[1]).map(([n]) => n);
  }, [records]);

  const reload = useCallback(() => void load(true), [load]);

  return { records, error, add, update, remove, by, setBy, byNames, reload };
}

export const SalesContext = createContext<SalesApi | null>(null);

export function useSales(): SalesApi | null {
  return useContext(SalesContext);
}
